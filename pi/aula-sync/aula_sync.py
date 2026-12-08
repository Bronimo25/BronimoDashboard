#!/usr/bin/env python3
"""Henter børnenes Aula-data og lægger dem i Supabase (tabellen aula_data).

Kører på Raspberry Pi'en via en systemd-timer. Logger ind i Aula med det
MitID-login, der er gemt af `aula login` (refresh-token i ~/.config/aula/tokens.json).
Starter aldrig selv et MitID-login: er sessionen udløbet, skriver den
needs_mitid=true i Supabase, så dashboardet kan sige det.

Indstillinger læses fra miljøet (se env.example):
  AULA_MITID_USERNAME, SUPABASE_EMAIL, SUPABASE_PASSWORD
"""
from __future__ import annotations

import asyncio
import datetime as dt
import json
import logging
import os
import sys
from zoneinfo import ZoneInfo

import httpx
from aula import FileTokenStorage, authenticate_and_create_client
from aula.config import DEFAULT_TOKEN_FILE
from aula.http import AulaLoginRequiredError, AulaRefreshTokenConflictError
from aula.utils.json import _default as aula_json_default
from aula.cli.daily_summary import build_daily_summary, daily_summary_json
from aula.cli.weekly_summary import (
    WeeklySummaryProvider,
    build_weekly_summary,
    weekly_summary_json,
)

SUPABASE_URL = "https://vydqkefzithnugprzreo.supabase.co"
# Offentlig (publishable) nøgle, samme som i config.js. Adgang styres af login + RLS.
SUPABASE_KEY = "sb_publishable_ubP8EKZk5cqaVYPHC4970Q_oTpKVAor"
TZ = ZoneInfo("Europe/Copenhagen")

log = logging.getLogger("aula-sync")


def env(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        sys.exit(f"Mangler {name} (se ~/.config/aula-sync/env)")
    return value


def jsonable(data):
    """Kør data gennem JSON, så datoer m.m. bliver til tekst."""
    return json.loads(json.dumps(data, default=aula_json_default, ensure_ascii=False))


def strip_messages(threads: list[dict]) -> list[dict]:
    """Kun emne, tid og hvilket barn det gælder. Selve beskedteksten gemmes ikke."""
    out = []
    for t in threads:
        out.append({
            "thread_id": t.get("thread_id"),
            "subject": t.get("subject"),
            "last_updated": t.get("last_updated"),
            "is_sensitive": t.get("is_sensitive"),
            "regarding_children": [
                {"profile_id": c.get("profile_id"), "display_name": c.get("display_name")}
                for c in t.get("regarding_children") or []
            ],
        })
    return out


class Supabase:
    def __init__(self, http: httpx.AsyncClient):
        self.http = http
        self.token: str | None = None

    async def login(self) -> None:
        r = await self.http.post(
            f"{SUPABASE_URL}/auth/v1/token?grant_type=password",
            headers={"apikey": SUPABASE_KEY},
            json={"email": env("SUPABASE_EMAIL"), "password": env("SUPABASE_PASSWORD")},
        )
        r.raise_for_status()
        self.token = r.json()["access_token"]

    def _headers(self, extra: dict | None = None) -> dict:
        h = {"apikey": SUPABASE_KEY, "Authorization": f"Bearer {self.token}"}
        h.update(extra or {})
        return h

    async def upsert(self, rows: list[dict]) -> None:
        r = await self.http.post(
            f"{SUPABASE_URL}/rest/v1/aula_data",
            headers=self._headers({"Prefer": "resolution=merge-duplicates,return=minimal"}),
            json=rows,
        )
        r.raise_for_status()

    async def delete_old_weeks(self, keep: list[str]) -> None:
        keep_list = ",".join(f'"{k}"' for k in keep)
        r = await self.http.delete(
            f"{SUPABASE_URL}/rest/v1/aula_data",
            params=[("key", "like.week:*"), ("key", f"not.in.({keep_list})")],
            headers=self._headers(),
        )
        r.raise_for_status()


def iso_week(day: dt.date) -> str:
    y, w, _ = day.isocalendar()
    return f"{y}-W{w}"


async def fetch_aula() -> list[dict]:
    """Hent profil, i dag og denne + næste uge. Returnerer rækker til aula_data."""
    storage = FileTokenStorage(DEFAULT_TOKEN_FILE)
    client = await authenticate_and_create_client(
        env("AULA_MITID_USERNAME"), storage, allow_login=False
    )
    now = dt.datetime.now(TZ)
    today = now.replace(hour=0, minute=0, second=0, microsecond=0)
    rows: list[dict] = []
    async with client:
        prof = await client.get_profile()
        children = list(prof.children)
        rows.append({"key": "children", "data": jsonable([dict(c) for c in children])})

        daily = await build_daily_summary(
            client, prof, children, today,
            is_today=True, only_selected_children=False, with_thread_messages=False,
        )
        day_json = jsonable(daily_summary_json(daily, today, now))
        unread = strip_messages(day_json.pop("unread_messages", []))
        rows.append({"key": "today", "data": day_json})
        rows.append({"key": "messages", "data": unread})

        # Planlagt aflevering/afhentning (komme-/gå-tider) for de næste to uger
        try:
            templates = await client.get_presence_templates(
                [c.id for c in children], today.date(), today.date() + dt.timedelta(days=13)
            )
            presence = [
                {"child_id": t.institution_profile.id if t.institution_profile else None,
                 "days": [dict(d) for d in t.day_templates]}
                for t in templates
            ]
            rows.append({"key": "presence", "data": jsonable(presence)})
        except Exception as e:  # noqa: BLE001 – komme-/gå-tider er ekstra; resten skal stadig gemmes
            log.warning("Kunne ikke hente komme-/gå-tider: %s", e)

        # Denne uge og næste. I weekenden er "næste" den vigtige.
        weeks = [iso_week(today.date()), iso_week(today.date() + dt.timedelta(days=7))]
        for week in weeks:
            summary = await build_weekly_summary(
                client, prof, children, week, set(WeeklySummaryProvider),
                only_selected_children=False, with_thread_messages=False,
            )
            data = jsonable(weekly_summary_json(summary, week, now))
            data.pop("unread_messages", None)
            rows.append({"key": f"week:{week}", "data": data})
    return rows


async def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    now = dt.datetime.now(dt.timezone.utc).isoformat()
    status = {"ok": False, "needs_mitid": False, "error": None, "last_try": now}
    rows: list[dict] = []
    try:
        rows = await fetch_aula()
        status.update(ok=True, last_sync=now)
    except AulaLoginRequiredError:
        status.update(needs_mitid=True, error="MitID-login er udløbet. Kør: aula-sync login")
    except AulaRefreshTokenConflictError:
        status.update(error="Token-filen bruges af en anden proces lige nu")
    except Exception as e:  # noqa: BLE001 – alt andet skal også meldes til dashboardet
        log.exception("Aula-hentning fejlede")
        status.update(error=f"{type(e).__name__}: {e}"[:500])

    async with httpx.AsyncClient(timeout=30) as http:
        sb = Supabase(http)
        await sb.login()
        if not status["ok"]:
            # Behold sidste gode last_sync, så dashboardet kan vise hvor gamle data er.
            r = await http.get(
                f"{SUPABASE_URL}/rest/v1/aula_data",
                params={"key": "eq.status", "select": "data"},
                headers=sb._headers(),
            )
            found = r.json() if r.is_success else []
            old = (found[0].get("data") or {}) if found else {}
            status["last_sync"] = old.get("last_sync")
        rows.append({"key": "status", "data": status})
        for row in rows:
            row["updated_at"] = now
        await sb.upsert(rows)
        if status["ok"]:
            await sb.delete_old_weeks([r["key"] for r in rows if r["key"].startswith("week:")])
    log.info("Aula: %s", "ok" if status["ok"] else status["error"])
    return 0 if status["ok"] else 1


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
