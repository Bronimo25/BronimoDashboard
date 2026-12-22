#!/usr/bin/env python3
"""Tager imod dashboardets ønsker til Aula: nyt MitID-login og "Markér som læst".

Kører hele tiden på Pi'en (systemd: aula-login.service). Hvert 10. sekund spørger den
Supabase, om der ligger en anmodning (aula_data, key='login_request'). Er der det, starter
den MitID-login med appen og lægger QR-koderne i aula_data (key='login'), så skærmen kan
vise dem. Godkendelsen sker stadig i jeres egen MitID-app. Bagefter hentes Aula-data.

"Markér som læst" lægger en række read:<tråd-id> i aula_data. Tråden markeres i Aula for den
forælder, der er logget ind (som når man åbner den på aula.dk), og rækken slettes. Fejler det,
bliver rækken stående med en fejltekst, som dashboardet viser.
"""
from __future__ import annotations

import asyncio
import datetime as dt
import logging
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import httpx  # noqa: E402
from aula import FileTokenStorage, authenticate_and_create_client  # noqa: E402
from aula.config import DEFAULT_TOKEN_FILE  # noqa: E402
from aula.http import AulaLoginRequiredError, AulaRefreshTokenConflictError  # noqa: E402

import aula_sync  # noqa: E402
from aula_sync import SUPABASE_URL, Supabase, env  # noqa: E402

POLL_SECONDS = 10
MAX_REQUEST_AGE = dt.timedelta(minutes=3)
LOGIN_TIMEOUT = 240
MAX_MARK_AGE = dt.timedelta(minutes=10)

log = logging.getLogger("aula-login")


def now_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).isoformat()


def matrix(qr) -> list[str]:
    """QR-kode som rækker af 0/1, som skærmen tegner som SVG."""
    return ["".join("1" if c else "0" for c in row) for row in qr.get_matrix()]


class Agent:
    def __init__(self, http: httpx.AsyncClient):
        self.sb = Supabase(http)
        self.http = http
        self.handled: str | None = None
        self.pending: set[asyncio.Task] = set()

    async def call(self, method: str, url: str, **kw) -> httpx.Response:
        """Supabase-kald, der logger ind igen, når adgangstokenet er udløbet."""
        if not self.sb.token:
            await self.sb.login()
        extra = kw.pop("headers", None)
        r = await self.http.request(method, url, headers=self.sb._headers(extra), **kw)
        if r.status_code == 401:
            await self.sb.login()
            r = await self.http.request(method, url, headers=self.sb._headers(extra), **kw)
        r.raise_for_status()
        return r

    async def get(self, key: str) -> dict | None:
        r = await self.call("GET", f"{SUPABASE_URL}/rest/v1/aula_data", params={"key": f"eq.{key}", "select": "data"})
        rows = r.json()
        return rows[0]["data"] if rows else None

    async def put(self, key: str, data: dict) -> None:
        await self.call(
            "POST", f"{SUPABASE_URL}/rest/v1/aula_data",
            headers={"Prefer": "resolution=merge-duplicates,return=minimal"},
            json=[{"key": key, "data": data, "updated_at": now_iso()}],
        )

    def put_soon(self, key: str, data: dict) -> None:
        """Fra MitID-pakkens synkrone callbacks: skriv uden at blokere login-flowet."""
        task = asyncio.get_running_loop().create_task(self.put(key, data))
        self.pending.add(task)
        task.add_done_callback(self.pending.discard)

    async def login(self, req_id: str) -> None:
        base = {"request_id": req_id}
        self.put_soon("login", {**base, "state": "starting", "at": now_iso()})

        def on_qr(qr1, qr2) -> None:
            self.put_soon("login", {**base, "state": "qr", "at": now_iso(), "qr": [matrix(qr1), matrix(qr2)]})

        def on_qr_done() -> None:
            self.put_soon("login", {**base, "state": "approve", "at": now_iso()})

        def on_otp(code: str) -> None:
            self.put_soon("login", {**base, "state": "otp", "at": now_iso(), "otp": code})

        async def on_identity(identities: list[str]) -> int:
            wanted = int(os.environ.get("AULA_MITID_IDENTITY") or 1)
            return min(max(wanted, 1), len(identities)) - 1

        try:
            client = await asyncio.wait_for(
                authenticate_and_create_client(
                    env("AULA_MITID_USERNAME"), FileTokenStorage(DEFAULT_TOKEN_FILE),
                    on_qr_codes=on_qr, on_qr_done=on_qr_done, on_otp_code=on_otp,
                    on_identity_selected=on_identity, force_login=True,
                ),
                LOGIN_TIMEOUT,
            )
            await client.close()
        except TimeoutError:
            await asyncio.gather(*self.pending, return_exceptions=True)
            await self.put("login", {**base, "state": "error", "at": now_iso(), "error": "Login blev ikke godkendt i tide. Prøv igen."})
            return
        except Exception as e:  # noqa: BLE001
            log.exception("MitID-login fejlede")
            await asyncio.gather(*self.pending, return_exceptions=True)
            await self.put("login", {**base, "state": "error", "at": now_iso(), "error": f"{type(e).__name__}: {e}"[:300]})
            return
        await asyncio.gather(*self.pending, return_exceptions=True)
        await self.put("login", {**base, "state": "done", "at": now_iso()})
        log.info("MitID-login OK, henter Aula-data")
        await aula_sync.main()

    async def delete(self, key: str) -> None:
        await self.call("DELETE", f"{SUPABASE_URL}/rest/v1/aula_data", params={"key": f"eq.{key}"})

    async def mark_read(self) -> None:
        r = await self.call("GET", f"{SUPABASE_URL}/rest/v1/aula_data", params={"key": "like.read:*", "select": "key,data"})
        now = dt.datetime.now(dt.timezone.utc)
        wanted = []
        for row in r.json():
            data = row.get("data") or {}
            if data.get("error"):
                continue  # vises på dashboardet, indtil der trykkes igen
            at = dt.datetime.fromisoformat(str(data.get("at") or "1970-01-01T00:00:00+00:00").replace("Z", "+00:00"))
            if now - at > MAX_MARK_AGE:
                await self.delete(row["key"])  # gammelt tryk, fx fra dengang Pi'en var slukket
                continue
            wanted.append((row["key"], data))
        if not wanted:
            return
        done: list[str] = []
        try:
            client = await authenticate_and_create_client(
                env("AULA_MITID_USERNAME"), FileTokenStorage(DEFAULT_TOKEN_FILE), allow_login=False
            )
            async with client:
                for key, data in wanted:
                    thread_id = key.removeprefix("read:")
                    try:
                        await client.mark_thread_read(thread_id)
                    except AulaRefreshTokenConflictError:
                        raise
                    except Exception as e:  # noqa: BLE001 – én tråd må ikke vælte resten
                        log.warning("Kunne ikke markere en tråd som læst: %s", type(e).__name__)
                        await self.put(key, {**data, "error": "Aula afviste markeringen."})
                        continue
                    done.append(thread_id)
        except AulaRefreshTokenConflictError:
            pass  # hentningen bruger token-filen lige nu: prøv igen om lidt
        except AulaLoginRequiredError:
            for key, data in wanted:
                await self.put(key, {**data, "error": "Log ind på Aula igen (⚙️ → Aula)."})
            return
        if done:
            await self.show_read(done)

    async def show_read(self, ids: list[str]) -> None:
        """Ret de gemte data med det samme, så skærmen ikke venter på næste hentning."""
        threads = await self.get("threads")
        if isinstance(threads, list):
            await self.put("threads", [{**t, "unread": False} if str(t.get("id")) in ids else t for t in threads])
        messages = await self.get("messages")
        if isinstance(messages, list):
            await self.put("messages", [m for m in messages if str(m.get("thread_id")) not in ids])
        for thread_id in ids:
            await self.delete(f"read:{thread_id}")

    async def run(self) -> None:
        last = await self.get("login") or {}
        self.handled = last.get("request_id")
        while True:
            try:
                req = await self.get("login_request")
                if req and req.get("id") and req["id"] != self.handled:
                    self.handled = req["id"]
                    at = dt.datetime.fromisoformat(req.get("at", "1970-01-01T00:00:00+00:00"))
                    if dt.datetime.now(dt.timezone.utc) - at < MAX_REQUEST_AGE:
                        log.info("Login-anmodning fra dashboardet")
                        await self.login(req["id"])
                await self.mark_read()
            except Exception as e:  # noqa: BLE001 – netværk m.m.: prøv igen om lidt
                log.warning("Fejl: %s", e)
            await asyncio.sleep(POLL_SECONDS)


async def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)  # ellers logges hvert 10-sekunders-opslag
    async with httpx.AsyncClient(timeout=30) as http:
        await Agent(http).run()


if __name__ == "__main__":
    asyncio.run(main())
