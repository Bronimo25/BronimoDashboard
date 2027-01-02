#!/usr/bin/env python3
"""Læser Bambu Lab-printeren over hjemmenettet (MQTT) og lægger status i Supabase til siden 🖨️ 3D-print.

Kører på Raspberry Pi'en som systemd-tjenesten bambu-sync. Printerens adgangskode ligger kun i
~/.config/bambu-sync/env. Printeren bliver på Bambus sky, så Bambu Handy virker som før. Derfor kan
tjenesten kun læse og styre lyset: resten kræver Bambus godkendelse fra firmware 01.08.05.00.

Brug:  bambu_sync.py          kør hele tiden (tjenesten)
       bambu_sync.py test     tjek forbindelsen og vis, hvad printeren svarer (skriver intet til Supabase)

Kun Pythons standardbibliotek. ffmpeg bruges til slutbilledet.
"""
from __future__ import annotations

import base64
import datetime as dt
import ftplib
import io
import json
import logging
import math
import os
import re
import shutil
import socket
import ssl
import struct
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path
from xml.etree import ElementTree

# Tjenesten startes med python3 -I, som ikke selv leder efter moduler i scriptets mappe
sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from supabase_live import Live  # noqa: E402 – pi/common, hentes af install.sh

SUPABASE_URL = "https://vydqkefzithnugprzreo.supabase.co"
# Offentlig (publishable) nøgle, samme som i config.js. Adgang styres af login + RLS.
SUPABASE_KEY = "sb_publishable_ubP8EKZk5cqaVYPHC4970Q_oTpKVAor"
CONF = Path.home() / ".config" / "bambu-sync"
STATE = CONF / "state.json"
# unifi-sync ejer go2rtc's opsætning og tager ekstra kameraer med herfra
EXTRA_STREAMS = Path.home() / ".config" / "unifi-sync" / "extra-streams.json"
ACTIVE = ("RUNNING", "PAUSE", "PREPARE", "SLICING")
KEEP_MODELS = 30

log = logging.getLogger("bambu-sync")


def env(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        sys.exit(f"Mangler {name} (se ~/.config/bambu-sync/env)")
    return value


def now() -> str:
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")


def insecure() -> ssl.SSLContext:
    """Printeren har et selvsigneret certifikat på hjemmenettet, så det tjekkes ikke."""
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    return ctx


# ---------- MQTT (det mindste af 3.1.1, der skal til) ----------
def _len(n: int) -> bytes:
    out = b""
    while True:
        n, b = divmod(n, 128)
        out += bytes([b | (128 if n else 0)])
        if not n:
            return out


def _str(s: str) -> bytes:
    b = s.encode()
    return struct.pack(">H", len(b)) + b


class Mqtt:
    def __init__(self, host: str, code: str, serial: str, port: int = 8883, tls: bool = True):
        self.serial, self.buf, self.beat = serial, b"", time.monotonic()
        self.heard = time.monotonic()
        self.sock = socket.create_connection((host, port), timeout=10)
        try:
            if tls:
                self.sock = insecure().wrap_socket(self.sock, server_hostname=serial)
            body = _str("MQTT") + bytes([4, 0xC2]) + struct.pack(">H", 60) + _str(f"bronimo-{os.getpid()}") + _str("bblp") + _str(code)
            self._send(0x10, body)
            kind, data = self._packet(10) or (0, b"")
            if kind >> 4 != 2 or len(data) < 2:
                raise ConnectionError("printeren svarede ikke på MQTT")
            if data[1]:
                raise PermissionError("forkert Access Code" if data[1] in (4, 5) else f"printeren afviste forbindelsen ({data[1]})")
            self._send(0x82, struct.pack(">H", 1) + _str(f"device/{serial}/report") + b"\0")
        except BaseException:
            self.close()
            raise

    def _send(self, head: int, body: bytes):
        self.sock.settimeout(10)
        self.sock.sendall(bytes([head]) + _len(len(body)) + body)

    def publish(self, obj: dict):
        self._send(0x30, _str(f"device/{self.serial}/request") + json.dumps(obj).encode())

    def _parse(self):
        n, shift, at = 0, 0, 1
        while True:
            if at >= len(self.buf):
                return None
            b = self.buf[at]
            n |= (b & 127) << shift
            at, shift = at + 1, shift + 7
            if not b & 128:
                break
            if shift > 21:
                raise ConnectionError("ugyldig MQTT-pakke")
        if len(self.buf) < at + n:
            return None
        kind, data, self.buf = self.buf[0], self.buf[at:at + n], self.buf[at + n:]
        return kind, data

    def _packet(self, timeout: float):
        end = time.monotonic() + timeout
        while True:
            p = self._parse() if self.buf else None
            if p:
                return p
            left = end - time.monotonic()
            if left <= 0:
                return None
            self.sock.settimeout(left)
            try:
                data = self.sock.recv(65536)
            except (socket.timeout, ssl.SSLWantReadError):
                return None
            if not data:
                raise ConnectionError("printeren lukkede forbindelsen")
            self.buf += data
            self.heard = time.monotonic()

    def receive(self, timeout: float):
        """Næste rapport fra printeren, eller None."""
        if time.monotonic() - self.beat > 25:
            self._send(0xC0, b"")
            self.beat = time.monotonic()
        if time.monotonic() - self.heard > 90:
            raise ConnectionError("intet svar fra printeren")
        p = self._packet(timeout)
        if not p or p[0] >> 4 != 3:
            return None
        kind, data = p
        at = 2 + struct.unpack(">H", data[:2])[0] + (2 if kind & 6 else 0)
        try:
            return json.loads(data[at:])
        except ValueError:
            return None

    def close(self):
        try:
            self.sock.close()
        except OSError:
            pass


# ---------- Printerens tal ----------
def merge(old: dict, new: dict) -> None:
    """Printeren sender ofte kun det, der er ændret. Lister (AMS, fejl) kommer samlet."""
    for k, v in new.items():
        if isinstance(v, dict) and isinstance(old.get(k), dict):
            merge(old[k], v)
        elif k == "ams" and isinstance(v, list) and isinstance(old.get(k), list):
            by_id = {a.get("id"): a for a in old[k]}
            for a in v:
                merge(by_id.setdefault(a.get("id"), {}), a)
            old[k] = list(by_id.values())
        elif k == "tray" and isinstance(v, list) and isinstance(old.get(k), list):
            # En tømt plads sendes kun med sit id, så hele pladsen skiftes ud
            by_id = {t.get("id"): t for t in old[k]}
            for t in v:
                by_id[t.get("id")] = {**by_id.get(t.get("id"), {}), **t} if len(t) > 2 else t
            old[k] = list(by_id.values())
        else:
            old[k] = v


def num(v, default=None):
    try:
        f = float(v)
        return default if math.isnan(f) else (int(f) if f == int(f) else round(f, 1))
    except (TypeError, ValueError, OverflowError):
        return default


def fan(v):
    """Blæserne meldes som 0-15."""
    n = num(v)
    return None if n is None else min(100, math.ceil(n / 15 * 10) * 10)


def tray_info(t: dict, index: int) -> dict:
    kind = (t.get("tray_type") or "").strip()
    if not kind:
        return {"i": index, "empty": True}
    color = str(t.get("tray_color") or "")[:6]
    out = {"i": index, "type": kind, "name": t.get("tray_sub_brands") or "",
           "color": f"#{color.lower()}" if re.fullmatch(r"[0-9a-fA-F]{6}", color) else "#9aa3b2"}
    # Kun ruller med Bambus chip ved selv, hvor meget der er tilbage
    remain = num(t.get("remain"), -1)
    if remain >= 0 and str(t.get("tag_uid") or "").strip("0"):
        out["remain"] = min(100, int(remain))
    return out


def normalize(p: dict) -> dict:
    """Fra printerens rå svar til det, dashboardet viser."""
    flag = num(p.get("home_flag"), 0) or 0
    chamber = p.get("chamber_temper")
    if chamber is None:  # nyere firmware: temperaturen ligger i de nederste 16 bit
        raw = (((p.get("device") or {}).get("ctc") or {}).get("info") or {}).get("temp")
        chamber = raw & 0xFFFF if isinstance(raw, int) else None
    ams = p.get("ams") or {}
    now_tray = num(ams.get("tray_now"), 255)
    units = []
    for a in ams.get("ams") or []:
        aid = num(a.get("id"), 0)
        units.append({"id": aid, "temp": num(a.get("temp")), "humidity": num(a.get("humidity_raw")), "level": num(a.get("humidity")),
                      "trays": [{**tray_info(t, aid * 4 + num(t.get("id"), 0)), "active": aid * 4 + num(t.get("id"), 0) == now_tray}
                                for t in a.get("tray") or []]})
    light = next((x.get("mode") for x in p.get("lights_report") or [] if x.get("node") == "chamber_light"), None)
    out = {
        "state": p.get("gcode_state") or "UNKNOWN", "stage": num(p.get("stg_cur"), -1),
        "name": p.get("subtask_name") or Path(str(p.get("gcode_file") or "")).name,
        "percent": num(p.get("mc_percent"), 0), "left": num(p.get("mc_remaining_time")),
        "layer": num(p.get("layer_num")), "layers": num(p.get("total_layer_num")), "speed": num(p.get("spd_lvl")),
        "nozzle": num(p.get("nozzle_temper")), "nozzle_target": num(p.get("nozzle_target_temper")),
        "bed": num(p.get("bed_temper")), "bed_target": num(p.get("bed_target_temper")), "chamber": num(chamber),
        "fans": {"part": fan(p.get("cooling_fan_speed")), "aux": fan(p.get("big_fan1_speed")), "chamber": fan(p.get("big_fan2_speed"))},
        "light": None if light is None else light == "on",
        "door": bool(flag & 0x00800000), "sd": "error" if flag & 0x200 else "ok" if flag & 0x100 else "none",
        "wifi": num(str(p.get("wifi_signal") or "").replace("dBm", "")),
        "nozzle_size": p.get("nozzle_diameter"), "nozzle_type": p.get("nozzle_type"),
        "error": num(p.get("print_error"), 0) or 0,
        "hms": [f"{int(h['attr']):08X}{int(h['code']):08X}" for h in p.get("hms") or [] if "attr" in h and "code" in h],
        "camera": (p.get("ipcam") or {}).get("rtsp_url") not in (None, "", "disable"),
        "ams": units,
    }
    if now_tray == 254:
        out["external"] = {**tray_info(p.get("vt_tray") or {}, 254), "active": True}
    return out


# ---------- Printfilen ----------
class Ftps(ftplib.FTP_TLS):
    """FTPS på port 990, hvor forbindelsen er krypteret fra start, og datakanalen genbruger sessionen."""
    _sock = None

    @property
    def sock(self):
        return self._sock

    @sock.setter
    def sock(self, value):
        if value is not None and not isinstance(value, ssl.SSLSocket):
            value = self.context.wrap_socket(value)
        self._sock = value

    def ntransfercmd(self, cmd, rest=None):
        conn, size = ftplib.FTP.ntransfercmd(self, cmd, rest)
        return self.context.wrap_socket(conn, server_hostname=self.host, session=self.sock.session), size


def stem(name: str) -> str:
    """Navnet uden mappe, endelse og tegn, som printeren kan have skiftet ud."""
    name = re.sub(r"(\.gcode)?\.3mf$|\.gcode$", "", name.rsplit("/", 1)[-1], flags=re.I)
    return re.sub(r"[\W_]+", "", name.lower())


def fetch_file(host: str, code: str, name: str, target) -> str | None:
    """Hent printets .3mf fra SD-kortet til filen target. Kun når navnet passer: hellere intet end et forkert print."""
    want = stem(name)
    if not want:
        return None
    ftp = Ftps(context=insecure(), timeout=30)
    try:
        ftp.connect(host, 990)
        ftp.login("bblp", code)
        ftp.prot_p()
        for folder in ("/", "/cache", "/model"):
            try:
                names = ftp.nlst(folder)
            except ftplib.Error:
                continue
            for n in names:
                base = n.rsplit("/", 1)[-1]
                if base.lower().endswith(".3mf") and stem(base) == want:
                    path = f"{folder.rstrip('/')}/{base}"
                    ftp.voidcmd("TYPE I")
                    with ftp.transfercmd(f"RETR {path}") as conn:
                        while chunk := conn.recv(65536):
                            target.write(chunk)
                    target.flush()
                    return path
        return None
    finally:
        ftp.close()


def parse_3mf(f, plate: int | None = None) -> dict:
    """Gram pr. filament, forhåndsbillede og lag ud af printfilen."""
    out: dict = {"grams": None, "filaments": [], "cover": None, "model": None}
    with zipfile.ZipFile(f) as z:
        names = set(z.namelist())
        index = plate
        if "Metadata/slice_info.config" in names:
            plates = ElementTree.fromstring(z.read("Metadata/slice_info.config")).findall("plate")
            meta = [({m.get("key"): m.get("value") for m in p.findall("metadata")}, p) for p in plates]
            hit = next((m for m in meta if plate and m[0].get("index") == str(plate)), meta[0] if meta else None)
            if hit:
                index = num(hit[0].get("index"), plate)
                out["grams"] = num(hit[0].get("weight"))
                for x in hit[1].findall("filament"):
                    c = (x.get("color") or "")[:7]
                    try:
                        g = round(float(x.get("used_g") or 0), 2)
                    except ValueError:
                        continue
                    out["filaments"].append({"id": num(x.get("id"), 1), "type": x.get("type") or "?", "g": g,
                                             "color": c.lower() if re.fullmatch(r"#[0-9a-fA-F]{6}", c) else "#9aa3b2"})
                if out["filaments"]:
                    out["grams"] = round(sum(x["g"] for x in out["filaments"]), 2)
        gcodes = sorted(n for n in names if re.fullmatch(r"Metadata/plate_\d+\.gcode", n))
        gcode = f"Metadata/plate_{index}.gcode" if f"Metadata/plate_{index}.gcode" in names else gcodes[0] if gcodes else None
        cover = f"Metadata/plate_{index or 1}.png"
        if cover in names and z.getinfo(cover).file_size < 600_000:
            out["cover"] = "data:image/png;base64," + base64.b64encode(z.read(cover)).decode()
        if gcode:
            with z.open(gcode) as g:
                out["model"] = parse_gcode(io.TextIOWrapper(g, errors="replace"))
    return out


def simplify(pts: list, tol: float) -> list:
    """Fjern punkter, der ligger på en næsten lige linje (Douglas-Peucker uden rekursion)."""
    if len(pts) < 3:
        return pts
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        (x1, y1), (x2, y2) = pts[a], pts[b]
        dx, dy = x2 - x1, y2 - y1
        n = math.hypot(dx, dy)
        best, at = tol, None
        for i in range(a + 1, b):
            x, y = pts[i]
            d = abs(dx * (y1 - y) - dy * (x1 - x)) / n if n > 1e-6 else math.hypot(x - x1, y - y1)
            if d > best:
                best, at = d, i
        if at is not None:
            keep[at] = True
            stack += [(a, at), (at, b)]
    return [p for p, k in zip(pts, keep) if k]


def arc(x, y, nx, ny, i, j, cw) -> list:
    """G2/G3: buen som korte linjestykker."""
    cx, cy = x + i, y + j
    r = math.hypot(i, j)
    a0, a1 = math.atan2(y - cy, x - cx), math.atan2(ny - cy, nx - cx)
    sweep = (a0 - a1 if cw else a1 - a0) % (2 * math.pi) or 2 * math.pi
    n = max(2, min(64, math.ceil(sweep / 0.25)))
    s = -1 if cw else 1
    return [(cx + r * math.cos(a0 + s * sweep * k / n), cy + r * math.sin(a0 + s * sweep * k / n)) for k in range(1, n)] + [(nx, ny)]


WORD = re.compile(r"([XYEIJ])(-?\d*\.?\d+)")


def parse_gcode(lines, max_layers: int = 140, max_points: int = 16000) -> dict | None:
    """Ydervæggene lag for lag, så dashboardet kan tegne modellen i 3D. Alt i tiendedele millimeter."""
    layers: list = []  # [z, [linjer]]
    z, x, y, outer, line = 0.0, 0.0, 0.0, False, []

    def end_line():
        nonlocal line
        if len(line) > 2 and layers:
            layers[-1][1].append(simplify(line, 0.12))
        line = []

    for raw in lines:
        if raw[0] == ";":
            if raw.startswith("; CHANGE_LAYER"):
                end_line()
                layers.append([z, []])
            elif raw.startswith("; Z_HEIGHT:"):
                z = num(raw.split(":")[1], z)
                if layers:
                    layers[-1][0] = float(raw.split(":")[1])
            elif raw.startswith("; FEATURE:"):
                end_line()
                outer = raw[10:].strip().lower() in ("outer wall", "overhang wall")
            continue
        if raw[:2] not in ("G0", "G1", "G2", "G3") or raw[2:3] not in (" ",):
            continue
        w = dict(WORD.findall(raw.split(";")[0]))
        if "X" not in w and "Y" not in w and not (raw[1] in "23" and "I" in w):
            continue
        nx, ny = float(w.get("X", x)), float(w.get("Y", y))
        if outer and float(w.get("E", 0)) > 0:
            if not line:
                line = [(x, y)]
            line += arc(x, y, nx, ny, float(w.get("I", 0)), float(w.get("J", 0)), raw[1] == "2") if raw[1] in "23" else [(nx, ny)]
        else:
            end_line()
        x, y = nx, ny
    end_line()
    total = len(layers)
    layers = [la for la in layers if la[1]]
    if not layers:
        return None
    step = max(1, math.ceil(len(layers) / max_layers))
    picked = layers[::step]
    if picked[-1] is not layers[-1]:
        picked.append(layers[-1])
    tol = 0.12
    while sum(len(p) for la in picked for p in la[1]) > max_points and tol < 5:
        tol *= 1.7
        picked = [[la[0], [q for p in la[1] if len(q := simplify(p, tol)) > 2]] for la in picked]
    flat = [p for la in picked for l in la[1] for p in l]
    if not flat:
        return None
    x0, x1 = min(p[0] for p in flat), max(p[0] for p in flat)
    y0, y1 = min(p[1] for p in flat), max(p[1] for p in flat)
    mx, my = (x0 + x1) / 2, (y0 + y1) / 2
    return {"n": total, "size": [round(x1 - x0, 1), round(y1 - y0, 1), round(layers[-1][0], 1)],
            "layers": [[round(la[0] * 10), [[v for px, py in p for v in (round((px - mx) * 10), round((py - my) * 10))] for p in la[1]]] for la in picked]}


# ---------- Supabase ----------
class Supabase:
    def __init__(self):
        self.token, self.expires, self.lock = None, 0.0, threading.Lock()

    def _http(self, method, url, headers, body=None):
        req = urllib.request.Request(url, method=method, headers={"apikey": SUPABASE_KEY, "Content-Type": "application/json", **headers},
                                     data=None if body is None else json.dumps(body).encode())
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                raw = r.read()
                return json.loads(raw) if raw else None
        except urllib.error.HTTPError as e:
            if e.code == 401:
                self.token = None
            raise RuntimeError(f"Supabase HTTP {e.code}: {e.read().decode(errors='replace')[:200]}") from None

    def rest(self, method, path, body=None, prefer="return=minimal"):
        with self.lock:
            if not self.token or time.time() > self.expires:
                r = self._http("POST", f"{SUPABASE_URL}/auth/v1/token?grant_type=password", {},
                               {"email": env("SUPABASE_EMAIL"), "password": env("SUPABASE_PASSWORD")})
                self.token, self.expires = r["access_token"], time.time() + int(r.get("expires_in", 3600)) - 300
            token = self.token
        return self._http(method, f"{SUPABASE_URL}/rest/v1/{path}", {"Authorization": f"Bearer {token}", "Prefer": prefer}, body)

    def put(self, key, data):
        self.rest("POST", "bambu_data", [{"key": key, "data": data}], "resolution=merge-duplicates,return=minimal")

    def get(self, key):
        rows = self.rest("GET", f"bambu_data?key=eq.{key}&select=data") or []
        return rows[0]["data"] if rows else None

    def image(self, print_id, kind, data):
        self.rest("POST", "bambu_images", [{"print_id": print_id, "kind": kind, "data": data}], "resolution=merge-duplicates,return=minimal")


# ---------- Hvert print ----------
def slots(mapping) -> list:
    """print.mapping fra printeren (AMS << 8 | plads) til samme nummer som i normalize()."""
    return [(v >> 8) * 4 + (v & 255) if isinstance(v, int) and v >> 8 < 4 and v & 255 < 4 else None for v in mapping or []]


class Jobs:
    """Opretter en række, når et print går i gang, og lukker den, når det er slut. Husker printet over en genstart."""

    def __init__(self, sb, on_start, on_finish, path=STATE):
        self.sb, self.on_start, self.on_finish, self.path = sb, on_start, on_finish, path
        try:
            self.cur = json.loads(path.read_text())
        except (OSError, ValueError):
            self.cur = None

    def _save(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.cur))
        tmp.replace(self.path)

    def _close(self, state, percent):
        cur = self.cur
        self.sb.rest("PATCH", f"bambu_prints?id=eq.{cur['id']}", {"state": state, "percent": percent, "ended_at": now()})
        self.cur = None
        self._save()
        return cur["id"]

    def update(self, raw: dict, s: dict):
        state = s["state"]
        sig = [str(raw.get(k) or "") for k in ("subtask_name", "gcode_file", "task_id", "subtask_id", "gcode_start_time")]
        cur = self.cur
        if state in ("RUNNING", "PAUSE"):
            # Nogle felter kommer først et øjeblik inde i printet, så kun to kendte værdier kan være uenige
            if cur and any(a != b for a, b in zip(cur["sig"], sig) if a not in ("", "0") and b not in ("", "0")):
                self._close("unknown", cur["percent"])  # det gamle sluttede, mens Pi'en var væk
                cur = None
            if not cur:
                start = num(raw.get("gcode_start_time"), 0)
                at = dt.datetime.fromtimestamp(start, dt.timezone.utc).isoformat() if 0 < time.time() - start < 14 * 86400 else now()
                row = self.sb.rest("POST", "bambu_prints", {"name": s["name"] or "Print", "percent": s["percent"], "started_at": at}, "return=representation")[0]
                self.cur = {"id": row["id"], "sig": sig, "percent": s["percent"]}
                self._save()
                self.on_start(row["id"], raw, s)
            elif s["percent"] != cur["percent"] or sig != cur["sig"]:
                cur.update(percent=s["percent"], sig=[b if b not in ("", "0") else a for a, b in zip(cur["sig"], sig)])
                self._save()
        elif cur and state in ("FINISH", "FAILED", "IDLE"):
            done = {"FINISH": "finish", "FAILED": "failed"}.get(state, "unknown")
            self.on_finish(self._close(done, 100 if done == "finish" else cur["percent"]), done, s)
        s["print_id"] = self.cur["id"] if self.cur else None


class Service:
    def __init__(self):
        self.host, self.code, self.serial = env("BAMBU_HOST"), env("BAMBU_ACCESS_CODE"), env("BAMBU_SERIAL").upper()
        self.sb, self.mq, self.raw = Supabase(), None, {}
        self.jobs = Jobs(self.sb, self.started, self.finished)
        self.temps: list = []
        self.mapping: list = []
        self.last_light = None
        self.sent, self.sent_at, self.temp_at = None, 0.0, 0.0
        self.mq_lock = threading.Lock()

    @property
    def rtsp(self):
        return f"{self.host}:322/streaming/live/1"

    def publish(self, obj):
        with self.mq_lock:
            self.mq.publish(obj)

    def light(self, on: bool):
        self.publish({"system": {"sequence_id": "0", "command": "ledctrl", "led_node": "chamber_light", "led_mode": "on" if on else "off",
                                 "led_on_time": 500, "led_off_time": 500, "loop_times": 0, "interval_time": 0}})

    def write_stream(self):
        """Giv kameraet til go2rtc via unifi-sync. Koden bliver på Pi'en."""
        if not EXTRA_STREAMS.parent.exists():
            return
        text = json.dumps({"bambu": f"rtspx://bblp:{urllib.parse.quote(self.code, safe='')}@{self.rtsp}"})
        if EXTRA_STREAMS.exists() and EXTRA_STREAMS.read_text() == text:
            return
        fd = os.open(EXTRA_STREAMS, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f:
            f.write(text)

    # ----- ved start og slut -----
    def background(self, fn, *args):
        def run():
            try:
                fn(*args)
            except Exception as e:  # noqa: BLE001 – et manglende billede må ikke stoppe tjenesten
                log.warning("%s: %s", fn.__name__, e)
        threading.Thread(target=run, daemon=True).start()

    def started(self, pid, raw, s):
        log.info("Nyt print: %s", s["name"])
        trays = {t["i"]: t for u in s["ams"] for t in u["trays"] if not t.get("empty")}
        self.background(self.read_file, pid, s["name"], raw.get("gcode_file") or "", trays, list(self.mapping) or slots(raw.get("mapping")))

    def read_file(self, pid, name, gcode_file, trays, mapping):
        m = re.search(r"plate_(\d+)\.gcode", gcode_file)
        with tempfile.NamedTemporaryFile(suffix=".3mf") as f:
            path = fetch_file(self.host, self.code, name, f) or (fetch_file(self.host, self.code, gcode_file, f) if not m else None)
            if not path:
                log.warning("Fandt ikke printfilen til '%s' på SD-kortet. Gram, billede og 3D-model mangler.", name)
                return
            info = parse_3mf(f.name, int(m.group(1)) if m else None)
        # Den rulle, der faktisk sidder i AMS'en, vinder over farven i Bambu Studio
        for x in info["filaments"]:
            slot = mapping[x["id"] - 1] if 0 < x["id"] <= len(mapping) else None
            if slot in trays:
                x.update(type=trays[slot]["type"], color=trays[slot]["color"])
            del x["id"]
        self.sb.rest("PATCH", f"bambu_prints?id=eq.{pid}", {"grams": info["grams"], "filaments": info["filaments"]})
        for kind in ("cover", "model"):
            if info[kind]:
                self.sb.image(pid, kind, info[kind])
        log.info("Læste %s: %s g, 3D-model: %s", path, info["grams"], "ja" if info["model"] else "nej")
        old = self.sb.rest("GET", f"bambu_prints?select=id&order=started_at.desc&offset={KEEP_MODELS}&limit=20") or []
        if old:  # modellerne fylder mest, så kun de nyeste gemmes
            self.sb.rest("DELETE", f"bambu_images?kind=eq.model&print_id=in.({','.join(r['id'] for r in old)})")

    def finished(self, pid, state, s):
        log.info("Printet er slut: %s", state)
        if state != "unknown" and s["camera"]:
            self.background(self.photo, pid, s["light"])

    def photo(self, pid, light_was_on):
        if light_was_on is False:
            self.light(True)
            time.sleep(4)
        try:
            r = subprocess.run(["ffmpeg", "-loglevel", "error", "-rtsp_transport", "tcp", "-i", f"rtsps://bblp:{urllib.parse.quote(self.code, safe='')}@{self.rtsp}",
                                "-frames:v", "1", "-vf", "scale=960:-2", "-q:v", "5", "-f", "image2", "-c:v", "mjpeg", "pipe:1"], capture_output=True, timeout=40)
            if not r.stdout:
                raise RuntimeError("intet billede fra kameraet")  # ffmpegs fejltekst rummer adgangskoden
            self.sb.image(pid, "photo", "data:image/jpeg;base64," + base64.b64encode(r.stdout).decode())
            self.sb.put("photo", {"print_id": pid, "at": now()})  # så dashboardet henter det nye billede
        except subprocess.TimeoutExpired:
            raise RuntimeError("kameraet svarede ikke") from None
        finally:
            if light_was_on is False:
                self.light(False)

    # ----- løkken -----
    def handle_light(self):
        req = self.sb.get("light_request")
        if not req or req.get("id") == self.last_light:
            return
        self.last_light = req.get("id")
        try:
            age = time.time() - dt.datetime.fromisoformat(str(req.get("at")).replace("Z", "+00:00")).timestamp()
        except ValueError:
            return
        if age < 60 and self.mq:  # en gammel anmodning skal ikke tænde lyset efter en genstart
            self.light(bool(req.get("on")))

    def light_loop(self):
        live = Live(SUPABASE_URL, SUPABASE_KEY, env("SUPABASE_EMAIL"), env("SUPABASE_PASSWORD"), "bambu_data", "key=eq.light_request", log=log.info)
        while True:
            try:
                self.handle_light()
            except Exception as e:  # noqa: BLE001
                log.warning("Lys: %s", e)
            live.wait(3)

    def send(self, force=False):
        s = normalize(self.raw)
        self.jobs.update(self.raw, s)
        t = time.monotonic()
        important = {k: s[k] for k in ("state", "stage", "light", "door", "print_id", "hms", "ams")}
        changed = self.sent is None or important != {k: self.sent[k] for k in important}
        if force or (changed and t - self.sent_at > 1) or (s != self.sent and t - self.sent_at > 10) or t - self.sent_at > 60:
            self.sb.put("status", {**s, "online": True, "at": now()})
            self.sent, self.sent_at = s, t
        if t - self.temp_at > 60 and s["nozzle"] is not None:
            self.temps = (self.temps + [[int(time.time()), s["nozzle"], s["bed"], s["chamber"]]])[-120:]
            self.temp_at = t
            self.sb.put("temps", {"points": self.temps})

    def session(self):
        self.mq, self.raw = Mqtt(self.host, self.code, self.serial), {}
        log.info("Forbundet til printeren")
        try:
            self.publish({"pushing": {"sequence_id": "0", "command": "pushall"}})
            full = time.monotonic()
            while True:
                msg = self.mq.receive(5)
                p = (msg or {}).get("print") if isinstance(msg, dict) else None
                if isinstance(p, dict):
                    if p.get("command") == "project_file" and isinstance(p.get("ams_mapping"), list):
                        self.mapping = p["ams_mapping"]
                    elif p.get("command", "push_status") == "push_status":
                        merge(self.raw, p)
                if time.monotonic() - full > 300:
                    self.publish({"pushing": {"sequence_id": "0", "command": "pushall"}})
                    full = time.monotonic()
                if "gcode_state" in self.raw:
                    try:
                        self.send()
                    except (RuntimeError, OSError) as e:  # Supabase er nede: bliv på printeren og prøv igen
                        log.warning("Kunne ikke gemme: %s", e)
                        time.sleep(5)
        finally:
            self.mq.close()
            self.mq = None

    def run(self):
        self.write_stream()
        try:
            self.temps = (self.sb.get("temps") or {}).get("points") or []
            self.last_light = (self.sb.get("light_request") or {}).get("id")
        except Exception as e:  # noqa: BLE001
            log.warning("Supabase: %s", e)
        threading.Thread(target=self.light_loop, daemon=True).start()
        told = None
        while True:
            try:
                self.session()
            except Exception as e:  # noqa: BLE001 – slukket printer er normalt
                text = "Forkert Access Code" if isinstance(e, PermissionError) and "Access" in str(e) else "Printeren svarer ikke"
                if str(e) != told:
                    log.warning("%s: %s", text, e)
                    told = str(e)
                try:
                    self.sb.put("status", {**(self.sent or {}), "online": False, "reason": text, "at": now()})
                except Exception:  # noqa: BLE001
                    pass
                self.sent = None
                time.sleep(30)


def test():
    svc = Service()
    print(f"Forbinder til {svc.host} …")
    mq = Mqtt(svc.host, svc.code, svc.serial)
    mq.publish({"pushing": {"sequence_id": "0", "command": "pushall"}})
    raw: dict = {}
    end = time.monotonic() + 15
    while time.monotonic() < end and "ams" not in raw:
        p = (mq.receive(2) or {}).get("print") or {}
        merge(raw, p)
    mq.close()
    if "gcode_state" not in raw:
        sys.exit("⚠️ Forbundet, men printeren sender intet. Tjek serienummeret (BAMBU_SERIAL).")
    s = normalize(raw)
    print(f"✅ Printer: {s['state']} {s['percent']}% '{s['name']}' dyse {s['nozzle']}° plade {s['bed']}° kammer {s['chamber']}°")
    for u in s["ams"]:
        print(f"  AMS {u['id']}: {u['temp']}° fugt {u['humidity']}% ·", ", ".join("tom" if t.get("empty") else f"{t['type']} {t['color']} {t.get('remain', '?')}%" for t in u["trays"]))
    print("  SD-kort:", {"ok": "✅ sidder i", "none": "⚠️ mangler (ingen gram, billede eller 3D-model)", "error": "⚠️ fejl"}[s["sd"]])
    print("  Kamera:", "✅ slået til" if s["camera"] else "⚠️ slå 'LAN Only Liveview' til på printerens skærm")
    try:
        ftp = Ftps(context=insecure(), timeout=15)
        ftp.connect(svc.host, 990)
        ftp.login("bblp", svc.code)
        ftp.prot_p()
        print(f"  Filer: ✅ {len([n for n in ftp.nlst('/') if n.lower().endswith('.3mf')])} printfiler i roden af SD-kortet")
        ftp.close()
    except Exception as e:  # noqa: BLE001
        print(f"  Filer: ⚠️ kan ikke læses ({e})")
    print("  ffmpeg:", "✅" if shutil.which("ffmpeg") else "⚠️ mangler (intet slutbillede)")


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    if sys.argv[1:] == ["test"]:
        test()
    else:
        Service().run()
