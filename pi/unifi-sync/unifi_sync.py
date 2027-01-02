#!/usr/bin/env python3
"""Henter status fra UniFi OS-konsollen (Protect + Network) og lægger den i Supabase
(tabellen unifi_data), og holder go2rtc's kamera-streams opdateret til live view.

Kører på Raspberry Pi'en som systemd-tjenesten unifi-sync (hvert minut).
API-nøglen ligger kun i ~/.config/unifi-sync/env på Pi'en, aldrig i repoet.

Brug:  unifi_sync.py          kør hele tiden (tjenesten)
       unifi_sync.py once     kør én gang
       unifi_sync.py test     tjek forbindelsen og vis hvad API'et svarer (skriver intet til Supabase)

Kun Pythons standardbibliotek, så der skal ikke installeres noget.
"""
from __future__ import annotations

import datetime as dt
import json
import logging
import os
import re
import secrets
import socket
import ssl
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

# Tjenesten startes med python3 -I, som ikke selv leder efter moduler i scriptets mappe
sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from supabase_live import Live  # noqa: E402 – pi/common, hentes af install.sh

SUPABASE_URL = "https://vydqkefzithnugprzreo.supabase.co"
# Offentlig (publishable) nøgle, samme som i config.js. Adgang styres af login + RLS.
SUPABASE_KEY = "sb_publishable_ubP8EKZk5cqaVYPHC4970Q_oTpKVAor"
CONF = Path.home() / ".config" / "unifi-sync"
GO2RTC_YAML = CONF / "go2rtc.yaml"
EXTRA_STREAMS = Path.home() / ".config" / "unifi-sync" / "extra-streams.json"
INTERVAL = 60
GO2RTC_PORT = 1984
GO2RTC_USER = "bronimo"
GO2RTC_PASS_FILE = CONF / "go2rtc-password"

log = logging.getLogger("unifi-sync")


def env(name: str, default: str | None = None) -> str:
    value = os.environ.get(name, "").strip() or (default or "")
    if not value:
        sys.exit(f"Mangler {name} (se ~/.config/unifi-sync/env)")
    return value


# ---------- HTTP ----------
# Konsollen har et selvsigneret certifikat på hjemmenettet, så det tjekkes ikke dér.
INSECURE = ssl.create_default_context()
INSECURE.check_hostname = False
INSECURE.verify_mode = ssl.CERT_NONE


class HttpError(Exception):
    def __init__(self, status: int, body: str):
        super().__init__(f"HTTP {status}: {body[:200]}")
        self.status = status


def request(method: str, url: str, headers: dict | None = None, body=None, ctx=None, timeout=15):
    data = None
    headers = dict(headers or {})
    if body is not None:
        data = json.dumps(body).encode()
        headers.setdefault("Content-Type", "application/json")
    req = urllib.request.Request(url, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, context=ctx, timeout=timeout) as r:
            raw = r.read()
            if not raw:
                return None
            return json.loads(raw) if "json" in (r.headers.get("Content-Type") or "") else raw
    except urllib.error.HTTPError as e:
        raise HttpError(e.code, e.read().decode(errors="replace")) from None


class Unifi:
    def __init__(self):
        self.host = env("UNIFI_HOST", "192.168.1.27")
        self.key = env("UNIFI_API_KEY")

    def get(self, app: str, path: str, **params):
        url = f"https://{self.host}/proxy/{app}/integration{path}"
        if params:
            url += "?" + urllib.parse.urlencode(params)
        return request("GET", url, {"X-API-KEY": self.key, "Accept": "application/json"}, ctx=INSECURE)

    def post(self, app: str, path: str, body):
        url = f"https://{self.host}/proxy/{app}/integration{path}"
        return request("POST", url, {"X-API-KEY": self.key, "Accept": "application/json"}, body, ctx=INSECURE)

    def all(self, app: str, path: str) -> list:
        """Network-API'et er sideopdelt (offset/limit, data/totalCount)."""
        out, offset = [], 0
        while True:
            page = self.get(app, path, offset=offset, limit=200)
            if isinstance(page, list):
                return page
            items = (page or {}).get("data") or []
            out += items
            offset += len(items)
            if not items or offset >= (page.get("totalCount") or 0):
                return out


class Supabase:
    def __init__(self):
        self.token = None
        self.expires = 0.0

    def login(self):
        r = request(
            "POST", f"{SUPABASE_URL}/auth/v1/token?grant_type=password", {"apikey": SUPABASE_KEY},
            {"email": env("SUPABASE_EMAIL"), "password": env("SUPABASE_PASSWORD")},
        )
        self.token = r["access_token"]
        self.expires = time.time() + int(r.get("expires_in", 3600)) - 300

    def upsert(self, rows: list[dict]):
        if not self.token or time.time() > self.expires:
            self.login()
        request(
            "POST", f"{SUPABASE_URL}/rest/v1/unifi_data",
            {"apikey": SUPABASE_KEY, "Authorization": f"Bearer {self.token}",
             "Prefer": "resolution=merge-duplicates,return=minimal"},
            rows,
        )


    def get(self, key: str):
        if not self.token or time.time() > self.expires:
            self.login()
        rows = request(
            "GET", f"{SUPABASE_URL}/rest/v1/unifi_data?key=eq.{urllib.parse.quote(key)}&select=data",
            {"apikey": SUPABASE_KEY, "Authorization": f"Bearer {self.token}", "Accept": "application/json"},
        ) or []
        return rows[0]["data"] if rows else None


# ---------- Protect ----------
def collect_protect(u: Unifi, errors: list) -> tuple[dict, dict]:
    """Returnerer (data til dashboardet, streams til go2rtc)."""
    out: dict = {}
    streams: dict = {}
    try:
        out["version"] = (u.get("protect", "/v1/meta/info") or {}).get("applicationVersion")
    except Exception as e:  # noqa: BLE001
        errors.append(f"Protect: {e}")
        return out, streams
    try:
        nvrs = u.get("protect", "/v1/nvrs")
        nvr = nvrs[0] if isinstance(nvrs, list) and nvrs else nvrs or {}
        out["nvr"] = {"name": nvr.get("name"), "model": nvr.get("modelKey")}
    except Exception as e:  # noqa: BLE001
        errors.append(f"Protect NVR: {e}")
    cams = []
    try:
        for c in u.get("protect", "/v1/cameras") or []:
            ff = c.get("featureFlags") or {}
            cam = {
                "id": c.get("id"), "name": c.get("name") or "Kamera", "state": c.get("state"),
                "model": c.get("modelKey") if c.get("modelKey") != "camera" else None,
                "video_mode": c.get("videoMode"), "hdr": c.get("hdrType"),
                "mic": c.get("isMicEnabled"), "has_speaker": ff.get("hasSpeaker"),
                "smart": ff.get("smartDetectTypes") or [],
                "live": False, "live_hq": False,
            }
            if cam["state"] == "CONNECTED":
                urls = rtsps_urls(u, cam["id"], errors)
                lo = urls.get("medium") or urls.get("low") or urls.get("high")
                hi = urls.get("high") or lo
                if lo:
                    streams[cam["id"]] = to_go2rtc(lo)
                    cam["live"] = True
                if hi:
                    streams[f'{cam["id"]}_hq'] = to_go2rtc(hi)
                    cam["live_hq"] = True
            cams.append(cam)
    except Exception as e:  # noqa: BLE001
        errors.append(f"Protect kameraer: {e}")
    out["cameras"] = cams
    try:
        out["console"] = console_info(u)
    except Exception as e:  # noqa: BLE001
        log.info("Ingen konsol-status: %s", e)
    for kind in ("sensors", "lights", "chimes"):
        try:
            items = u.get("protect", f"/v1/{kind}") or []
            out[kind] = [{"name": i.get("name"), "state": i.get("state")} for i in items]
        except Exception:  # noqa: BLE001  (findes ikke på alle konsoller)
            pass
    return out, streams


def rtsps_urls(u: Unifi, cam_id: str, errors: list) -> dict:
    """Hent kameraets RTSPS-adresser. Findes der ingen, oprettes medium + high (som at slå
    RTSP til under kameraets indstillinger i Protect)."""
    try:
        urls = u.get("protect", f"/v1/cameras/{cam_id}/rtsps-stream") or {}
        if not (urls.get("medium") and urls.get("high")):
            want = [q for q in ("high", "medium") if not urls.get(q)]
            try:
                urls.update({k: v for k, v in (u.post("protect", f"/v1/cameras/{cam_id}/rtsps-stream", {"qualities": want}) or {}).items() if v})
            except HttpError:
                # Kameraet har måske ikke medium. Prøv kun high.
                if not urls.get("high"):
                    urls.update(u.post("protect", f"/v1/cameras/{cam_id}/rtsps-stream", {"qualities": ["high"]}) or {})
        return urls
    except Exception as e:  # noqa: BLE001
        errors.append(f"RTSPS for kamera {cam_id}: {e}")
        return {}


def to_go2rtc(url: str) -> str:
    """rtsps://… ?enableSrtp → rtspx://… (go2rtc: TLS uden certifikat-tjek, uden SRTP)."""
    url = url.split("?")[0]
    return "rtspx://" + url.split("://", 1)[1] if url.startswith("rtsps://") else url


# ---------- Temperatur (kun i UniFi's ældre API) ----------
def legacy_get(u: Unifi, path: str):
    """UniFi's ældre (uofficielle) API. Først med API-nøglen, ellers med en lokal UniFi-bruger
    (UNIFI_USERNAME/UNIFI_PASSWORD i env, fx en bruger med rollen "Kun visning")."""
    url = f"https://{u.host}{path}"
    try:
        return request("GET", url, {"X-API-KEY": u.key, "Accept": "application/json"}, ctx=INSECURE)
    except HttpError as e:
        user = os.environ.get("UNIFI_USERNAME", "").strip()
        pw = os.environ.get("UNIFI_PASSWORD", "").strip()
        if e.status not in (401, 403) or not (user and pw):
            raise
        import http.cookiejar
        jar = http.cookiejar.CookieJar()
        op = urllib.request.build_opener(urllib.request.HTTPSHandler(context=INSECURE), urllib.request.HTTPCookieProcessor(jar))
        login = urllib.request.Request(f"https://{u.host}/api/auth/login", data=json.dumps({"username": user, "password": pw}).encode(),
                                       headers={"Content-Type": "application/json"}, method="POST")
        with op.open(login, timeout=15) as r:
            csrf = r.headers.get("X-CSRF-Token") or r.headers.get("X-Updated-CSRF-Token") or ""
        with op.open(urllib.request.Request(url, headers={"X-CSRF-Token": csrf}), timeout=15) as r:
            return json.loads(r.read())


def console_info(u: Unifi) -> dict:
    """Konsollens egen status (temperatur, CPU, RAM, disk) fra Protects ældre NVR-endepunkt.
    Protect kører på selve konsollen, så det er konsollens tal."""
    nvr = legacy_get(u, "/proxy/protect/api/nvr") or {}
    si = nvr.get("systemInfo") or {}
    cpu = si.get("cpu") or {}
    mem = si.get("memory") or {}
    sto = si.get("storage") or {}
    out = {
        "name": nvr.get("name"), "model": nvr.get("marketName") or nvr.get("type"),
        "firmware": nvr.get("firmwareVersion"), "host": nvr.get("host"),
        "temp": cpu.get("temperature"), "load": cpu.get("averageLoad"),
    }
    if mem.get("total"):
        out["mem"] = round(100 * (1 - (mem.get("available") or mem.get("free") or 0) / mem["total"]), 1)
    size = sto.get("size") or sto.get("totalSize")
    if size and sto.get("used") is not None:
        out["disk"] = round(100 * sto["used"] / size, 1)
    up = nvr.get("uptime")
    if isinstance(up, (int, float)):
        out["uptime"] = int(up / 1000) if up > 10**8 else int(up)
    return {k: v for k, v in out.items() if v is not None}


def legacy_temps(u: Unifi) -> dict:
    """Temperatur findes ikke i det officielle integrations-API, kun i det ældre stat/device."""
    res = legacy_get(u, "/proxy/network/api/s/default/stat/device")
    temps = {}
    for d in (res or {}).get("data") or []:
        lst = [{"name": t.get("name"), "type": t.get("type"), "value": t.get("value")}
               for t in d.get("temperatures") or [] if isinstance(t.get("value"), (int, float))]
        general = d.get("general_temperature")
        if lst or isinstance(general, (int, float)):
            temps[(d.get("mac") or "").lower()] = {"general": general, "list": lst}
    return temps


# ---------- Network ----------
def collect_network(u: Unifi, errors: list) -> dict:
    out: dict = {}
    try:
        out["version"] = (u.get("network", "/v1/info") or {}).get("applicationVersion")
    except Exception as e:  # noqa: BLE001
        errors.append(f"Network: {e}")
        return out
    try:
        sites = u.all("network", "/v1/sites")
    except Exception as e:  # noqa: BLE001
        errors.append(f"Network sites: {e}")
        return out
    if not sites:
        return out
    site = sites[0]
    sid = site.get("id")
    u.site_id = sid
    out["site"] = site.get("name")

    names: dict = {}
    devices = []
    try:
        for d in u.all("network", f"/v1/sites/{sid}/devices"):
            names[d.get("id")] = d.get("name")
            dev = {
                "id": d.get("id"), "name": d.get("name") or d.get("model"), "model": d.get("model"),
                "ip": d.get("ipAddress"), "state": d.get("state"),
                "firmware": d.get("firmwareVersion"), "update": d.get("firmwareUpdatable"),
                "features": d.get("features") or [],
                "mac": (d.get("macAddress") or "").lower(),
            }
            try:
                s = u.get("network", f"/v1/sites/{sid}/devices/{d.get('id')}/statistics/latest") or {}
                up = s.get("uplink") or {}
                dev.update({
                    "uptime": s.get("uptimeSec"), "cpu": s.get("cpuUtilizationPct"),
                    "mem": s.get("memoryUtilizationPct"), "load": s.get("loadAverage1Min"),
                    "tx": up.get("txRateBps"), "rx": up.get("rxRateBps"),
                })
            except Exception:  # noqa: BLE001
                pass
            devices.append(dev)
    except Exception as e:  # noqa: BLE001
        errors.append(f"Network enheder: {e}")
    try:
        temps = legacy_temps(u)
        for dev in devices:
            t = temps.get(dev["mac"])
            if t:
                vals = [x["value"] for x in t["list"]]
                dev["temp"] = t["general"] if isinstance(t["general"], (int, float)) else max(vals)
                dev["temps"] = t["list"]
        out["temps_ok"] = True
    except Exception as e:  # noqa: BLE001
        out["temps_ok"] = False
        log.info("Ingen temperatur: %s", e)
    for dev in devices:
        dev.pop("mac", None)
    out["devices"] = devices

    try:
        clients = u.all("network", f"/v1/sites/{sid}/clients")
        lst = []
        for c in clients:
            lst.append({
                "name": c.get("name") or c.get("hostname") or c.get("macAddress"),
                "type": c.get("type"), "ip": c.get("ipAddress"),
                "since": c.get("connectedAt"), "via": names.get(c.get("uplinkDeviceId")),
            })
        out["clients"] = lst
    except Exception as e:  # noqa: BLE001
        errors.append(f"Network klienter: {e}")

    for path in ("/v1/sites/{sid}/wifi/broadcasts", "/v1/sites/{sid}/wifi"):
        try:
            wl = u.all("network", path.format(sid=sid))
            out["wifi"] = [{
                "name": w.get("name") or w.get("ssid"), "enabled": w.get("enabled", True),
                "security": (w.get("securityConfiguration") or {}).get("type") if isinstance(w.get("securityConfiguration"), dict) else w.get("security"),
                "bands": w.get("broadcastingFrequenciesGHz") or w.get("frequencies") or [],
                "network": (w.get("network") or {}).get("name") if isinstance(w.get("network"), dict) else None,
                "hotspot": bool(w.get("hotspotConfiguration") or w.get("hotspot")),
                "guest": bool(w.get("hotspotConfiguration") or w.get("hotspot") or w.get("isGuest")
                              or (isinstance(w.get("network"), dict) and str(w["network"].get("type", "")).lower() == "guest")),
            } for w in wl]
            if os.environ.get("UNIFI_DEBUG"):
                print("  wifi-felter:", [sorted(w.keys()) for w in wl[:1]])
            break
        except Exception:  # noqa: BLE001  (endepunktet findes kun i nyere Network-versioner)
            continue
    try:
        vs = u.all("network", f"/v1/sites/{sid}/hotspot/vouchers")
        out["vouchers"] = [{
            "code": v.get("code"), "name": v.get("name"), "created": v.get("createdAt"),
            "minutes": v.get("timeLimitMinutes"), "guests": v.get("authorizedGuestLimit"),
            "used": v.get("authorizedGuestCount"), "activated": v.get("activatedAt"),
            "expires": v.get("expiresAt"), "expired": v.get("expired"),
        } for v in vs if not v.get("expired")][:20]
    except Exception as e:  # noqa: BLE001
        log.info("Ingen vouchers: %s", e)
    return out


# ---------- Hotspot-vouchers ----------
def create_voucher(u: Unifi, minutes: int, guests: int) -> dict:
    """Lav én voucher til gæste-wifi'ens hotspot-portal (officielt Network-API)."""
    if not getattr(u, "site_id", None):
        u.site_id = (u.all("network", "/v1/sites") or [{}])[0].get("id")
    res = u.post("network", f"/v1/sites/{u.site_id}/hotspot/vouchers", {
        "count": 1, "name": "Dashboard", "authorizedGuestLimit": guests, "timeLimitMinutes": minutes,
    })
    lst = (res or {}).get("vouchers") or (res or {}).get("data") or (res if isinstance(res, list) else [])
    if not lst or not lst[0].get("code"):
        raise RuntimeError(f"Uventet svar: {str(res)[:200]}")
    v = lst[0]
    return {"code": v["code"], "minutes": v.get("timeLimitMinutes", minutes),
            "guests": v.get("authorizedGuestLimit", guests), "created": v.get("createdAt")}


def handle_voucher_request(sb: "Supabase", u: Unifi, state: dict) -> None:
    """Dashboardet skriver voucher_request i unifi_data. Svaret lægges i nøglen voucher."""
    req = sb.get("voucher_request")
    if not req or req.get("id") == state.get("last"):
        return
    state["last"] = req.get("id")
    try:
        at = dt.datetime.fromisoformat(str(req.get("at")).replace("Z", "+00:00"))
        if (dt.datetime.now(dt.timezone.utc) - at).total_seconds() > 120:
            return  # gammel anmodning (fx fra før en genstart)
    except ValueError:
        return
    minutes = max(30, min(int(req.get("minutes") or 1440), 60 * 24 * 365))
    guests = max(1, min(int(req.get("guests") or 1), 20))
    try:
        v = create_voucher(u, minutes, guests)
        sb.upsert([{"key": "voucher", "data": {"id": req["id"], **v}}])
        log.info("Voucher lavet (%d min, %d enheder)", minutes, guests)
    except Exception as e:  # noqa: BLE001
        sb.upsert([{"key": "voucher", "data": {"id": req["id"], "error": str(e)[:300]}}])
        log.warning("Voucher fejlede: %s", e)


# ---------- go2rtc ----------
def go2rtc_password() -> str:
    """Adgangskoden til live video fra andre enheder. Laves første gang og ligger kun på Pi'en
    og i unifi_data (som kun familiens konti kan læse), så dashboardet selv kan bruge den."""
    if GO2RTC_PASS_FILE.exists():
        value = GO2RTC_PASS_FILE.read_text().strip()
        if value:
            return value
    value = secrets.token_hex(12)
    fd = os.open(GO2RTC_PASS_FILE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(value + "\n")
    return value


def extra_streams() -> dict:
    """Kameraer fra andre Pi-tjenester (3D-printeren, pi/bambu-sync)."""
    try:
        found = json.loads(EXTRA_STREAMS.read_text())
        return {k: v for k, v in found.items() if re.fullmatch(r"[a-z0-9_-]+", k) and isinstance(v, str)}
    except (OSError, ValueError, AttributeError):
        return {}


def write_go2rtc(streams: dict) -> bool:
    """Skriv go2rtc.yaml. Genstart go2rtc kun hvis noget er ændret."""
    streams = {**streams, **extra_streams()}
    lines = [
        "# Laves automatisk af unifi-sync. Ret ikke i hånden.",
        "api:",
        f'  listen: ":{GO2RTC_PORT}"',
        # dashboardet (home.bronimo.dk) er en anden adresse end Pi'en
        '  origin: "*"',
        # Køkkenskærmen (localhost) slipper for login; alle andre på nettet skal bruge adgangskoden
        f"  username: {json.dumps(GO2RTC_USER)}",
        f"  password: {json.dumps(go2rtc_password())}",
        # Kun afspilning: styringen (opsætning, nye streams, genstart, log) er lukket for alle
        '  allow_paths: ["/", "/api", "/api/ws"]',
        "rtsp:",
        '  listen: ""',
        "log:",
        "  level: warn",
        "streams:",
    ]
    for name in sorted(streams):
        lines.append(f"  {name}: {json.dumps(streams[name])}")
    text = "\n".join(lines) + "\n"
    old = GO2RTC_YAML.read_text() if GO2RTC_YAML.exists() else ""
    if text == old:
        return False
    GO2RTC_YAML.touch(mode=0o600)
    GO2RTC_YAML.chmod(0o600)
    GO2RTC_YAML.write_text(text)
    subprocess.run(["systemctl", "--user", "restart", "go2rtc.service"], check=False)
    log.info("go2rtc opdateret med %d streams", len(streams))
    return True


def go2rtc_ok() -> bool:
    try:
        request("GET", f"http://127.0.0.1:{GO2RTC_PORT}/api", timeout=3)
        return True
    except Exception:  # noqa: BLE001
        return False


def local_ip() -> str | None:
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect((env("UNIFI_HOST", "192.168.1.27"), 443))
            return s.getsockname()[0]
    except Exception:  # noqa: BLE001
        return None


# ---------- Kørsel ----------
def run_once(sb: Supabase | None, u: Unifi) -> dict:
    errors: list = []
    protect, streams = collect_protect(u, errors)
    network = collect_network(u, errors)
    if sb and streams:
        write_go2rtc(streams)
    status = {
        "at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "errors": errors,
        "go2rtc": {"ok": go2rtc_ok(), "port": GO2RTC_PORT,
                   "host": socket.gethostname().lower() + ".local", "ip": local_ip(),
                   **({"user": GO2RTC_USER, "pass": go2rtc_password()} if sb else {})},
    }
    if sb:
        sb.upsert([
            {"key": "protect", "data": protect},
            {"key": "network", "data": network},
            {"key": "status", "data": status},
        ])
    for e in errors:
        log.warning(e)
    return {"protect": protect, "network": network, "status": status}


def main():
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    mode = sys.argv[1] if len(sys.argv) > 1 else "loop"
    u = Unifi()
    if mode == "test":
        res = run_once(None, u)
        p, n = res["protect"], res["network"]
        print(f"Protect {p.get('version')} · NVR {p.get('nvr')}")
        print(f"  🖥 Konsol: {p.get('console') or 'ingen adgang til konsollens status (prøv UNIFI_USERNAME/UNIFI_PASSWORD)'}")
        for c in p.get("cameras", []):
            print(f"  📹 {c['name']} ({c['state']}) live={c['live']} hq={c['live_hq']}")
        print(f"Network {n.get('version')} · site {n.get('site')}")
        for d in n.get("devices", []):
            print(f"  📡 {d['name']} {d.get('model')} {d.get('state')} oppe={d.get('uptime')}s cpu={d.get('cpu')} temp={d.get('temp')}")
        if not n.get("temps_ok"):
            print("  ℹ️ Temperatur: ikke adgang med API-nøglen. Sæt UNIFI_USERNAME/UNIFI_PASSWORD i env (lokal bruger, Kun visning).")
        print(f"  Klienter: {len(n.get('clients', []))} · Wifi: {[(w['name'], w.get('security'), 'hotspot' if w.get('hotspot') else '') for w in n.get('wifi', [])]}")
        print(f"  Vouchers: {len(n['vouchers']) if 'vouchers' in n else 'ingen adgang'}")
        for e in res["status"]["errors"]:
            print("  ⚠️", e)
        print("✅ Test færdig" if not res["status"]["errors"] else "⚠️ Test færdig med fejl (se ovenfor)")
        return
    sb = Supabase()
    if mode == "once":
        run_once(sb, u)
        return
    live = Live(SUPABASE_URL, SUPABASE_KEY, env("SUPABASE_EMAIL"), env("SUPABASE_PASSWORD"),
                "unifi_data", "key=eq.voucher_request", log=log.info)
    voucher_state: dict = {}
    try:  # en anmodning, der allerede er besvaret, skal ikke laves igen efter en genstart
        voucher_state["last"] = (sb.get("voucher") or {}).get("id")
    except Exception:  # noqa: BLE001
        pass
    while True:
        try:
            run_once(sb, u)
        except Exception as e:  # noqa: BLE001
            log.error("Fejl: %s", e)
            sb.token = None
        # Vent på voucher-anmodninger fra dashboardet indtil næste runde (hvert 3. sekund uden Realtime)
        end = time.time() + INTERVAL
        while time.time() < end:
            try:
                handle_voucher_request(sb, u, voucher_state)
            except Exception as e:  # noqa: BLE001
                log.debug("Voucher-tjek: %s", e)
            live.wait(3, end - time.time())


if __name__ == "__main__":
    main()
