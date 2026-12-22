#!/usr/bin/env python3
"""Tager imod dashboardets ønsker til Aula: nyt MitID-login, "Markér som læst", sygemelding og fravær.

Kører hele tiden på Pi'en (systemd: aula-login.service). Hvert 10. sekund spørger den
Supabase, om der ligger en anmodning (aula_data, key='login_request'). Er der det, starter
den MitID-login med appen og lægger QR-koderne i aula_data (key='login'), så skærmen kan
vise dem. Godkendelsen sker stadig i jeres egen MitID-app. Bagefter hentes Aula-data.

"Markér som læst" lægger en række read:<tråd-id> i aula_data. Tråden markeres i Aula for den
forælder, der er logget ind (som når man åbner den på aula.dk), og rækken slettes. Fejler det,
bliver rækken stående med en fejltekst, som dashboardet viser.

Sygemelding og fravær ligger som rækker absence:<barn>:<tid>. De sendes højst én gang: rækken
får state='sending' før kaldet og derefter 'done' eller 'error'. Er anmodningen over 3 minutter
gammel, sendes den ikke, så ingen bliver meldt syg bag om ryggen på jer.
"""
from __future__ import annotations

import asyncio
import datetime as dt
import logging
import os
import sys
from zoneinfo import ZoneInfo

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import httpx  # noqa: E402
from aula import FileTokenStorage, authenticate_and_create_client  # noqa: E402
from aula.config import DEFAULT_TOKEN_FILE  # noqa: E402
from aula.http import AulaLoginRequiredError, AulaRefreshTokenConflictError  # noqa: E402
from aula.models import PresenceModule, PresenceState  # noqa: E402

import aula_sync  # noqa: E402
from aula_sync import SUPABASE_KEY, SUPABASE_URL, Supabase, env  # noqa: E402
from supabase_live import Live  # noqa: E402 – pi/common, hentes af install.sh

POLL_SECONDS = 10  # kun når Supabase Realtime ikke er forbundet
MAX_REQUEST_AGE = dt.timedelta(minutes=3)
LOGIN_TIMEOUT = 240
MAX_MARK_AGE = dt.timedelta(minutes=10)
MAX_ABSENCE_AGE = dt.timedelta(minutes=3)
TZ = ZoneInfo("Europe/Copenhagen")

log = logging.getLogger("aula-login")


def now_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).isoformat()


def parse_at(value) -> dt.datetime:
    return dt.datetime.fromisoformat(str(value or "1970-01-01T00:00:00+00:00").replace("Z", "+00:00"))


async def send_absence(client, child, data: dict) -> str | None:
    """Send én sygemelding, raskmelding eller ét fravær til Aula. Returnerer en fejltekst eller None."""
    module = PresenceModule.VACATION if data["kind"] == "vacation" else PresenceModule.REPORT_SICK
    if data["kind"] == "vacation" and child.has_custody_or_extended_access is False:
        return "Kun en forælder med forældremyndighed kan melde fravær."
    for config in await client.get_presence_configuration([child.id]):
        if config.child_id == child.id and not config.can_edit(module):
            return "Institutionen har ikke slået det til for forældre. Kontakt dem direkte."
    if data["kind"] == "vacation":
        await client.add_vacation(
            [child.id], dt.date.fromisoformat(data["from"]), dt.date.fromisoformat(data["to"]), data.get("comment") or ""
        )
        return None
    status = PresenceState.SICK if data["kind"] == "sick" else PresenceState.NOT_PRESENT
    if not await client.update_presence_status([child.id], status):
        return "Aula afviste meldingen."
    return None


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

    async def absences(self) -> None:
        r = await self.call("GET", f"{SUPABASE_URL}/rest/v1/aula_data", params={"key": "like.absence:*", "select": "key,data"})
        now = dt.datetime.now(dt.timezone.utc)
        today = dt.datetime.now(TZ).date().isoformat()
        wanted = []
        for row in r.json():
            key, data = row["key"], row.get("data") or {}
            state = data.get("state")
            if state in ("done", "error"):
                # Ryd op: overståede meldinger og gamle fejl
                last = data.get("to") or parse_at(data.get("at")).astimezone(TZ).date().isoformat()
                if last < today:
                    await self.delete(key)
            elif state == "sending":  # tjenesten stoppede midt i et kald
                await self.put(key, {**data, "state": "error", "error": "Usikkert om den blev sendt. Tjek i Aula-appen."})
            elif now - parse_at(data.get("at")) > MAX_ABSENCE_AGE:
                await self.put(key, {**data, "state": "error", "error": "Ikke sendt: Pi'en fik den for sent. Prøv igen."})
            else:
                wanted.append((key, data))
        if not wanted:
            return

        async def fail(rows, text: str) -> None:
            for key, data in rows:
                await self.put(key, {**data, "state": "error", "error": text})

        try:
            client = await authenticate_and_create_client(
                env("AULA_MITID_USERNAME"), FileTokenStorage(DEFAULT_TOKEN_FILE), allow_login=False
            )
        except AulaRefreshTokenConflictError:
            return  # intet er sendt endnu: prøv igen om lidt
        except AulaLoginRequiredError:
            await fail(wanted, "Ikke sendt: log ind på Aula igen (⚙️ → Aula).")
            return
        async with client:
            children = {c.id: c for c in (await client.get_profile()).children}
            for key, data in wanted:
                child = children.get(data.get("child"))
                if not child or data.get("kind") not in ("sick", "unsick", "vacation"):
                    await fail([(key, data)], "Ikke sendt: ukendt barn eller handling.")
                    continue
                await self.put(key, {**data, "state": "sending"})
                try:
                    error = await send_absence(client, child, data)
                except Exception as e:  # noqa: BLE001 – skriv aldrig igen automatisk
                    log.warning("Melding til Aula fejlede: %s", type(e).__name__)
                    error = "Aula svarede med en fejl. Tjek i Aula-appen, om den er kommet frem."
                if error:
                    await fail([(key, data)], error)
                else:
                    await self.put(key, {**data, "state": "done"})

    async def run(self) -> None:
        last = await self.get("login") or {}
        self.handled = last.get("request_id")
        live = Live(SUPABASE_URL, SUPABASE_KEY, env("SUPABASE_EMAIL"), env("SUPABASE_PASSWORD"), "aula_data", log=log.info)
        while True:
            try:
                req = await self.get("login_request")
                if req and req.get("id") and req["id"] != self.handled:
                    self.handled = req["id"]
                    at = dt.datetime.fromisoformat(req.get("at", "1970-01-01T00:00:00+00:00"))
                    if dt.datetime.now(dt.timezone.utc) - at < MAX_REQUEST_AGE:
                        log.info("Login-anmodning fra dashboardet")
                        await self.login(req["id"])
                await self.absences()
                await self.mark_read()
            except Exception as e:  # noqa: BLE001 – netværk m.m.: prøv igen om lidt
                log.warning("Fejl: %s", e)
            await asyncio.to_thread(live.wait, POLL_SECONDS)


async def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)  # ellers logges hvert 10-sekunders-opslag
    async with httpx.AsyncClient(timeout=30) as http:
        await Agent(http).run()


if __name__ == "__main__":
    asyncio.run(main())
