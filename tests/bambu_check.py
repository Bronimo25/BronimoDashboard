"""pi/bambu-sync mod en lille efterligning af printeren: MQTT, printfil og rækkefølgen start -> slut."""
import io
import json
import math
import socket
import struct
import sys
import tempfile
import threading
import zipfile
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT / "pi/common"), str(ROOT / "pi/bambu-sync")]
import bambu_sync as B  # noqa: E402

# ----- MQTT: login, abonnement, en rapport delt over to TCP-pakker, og en kommando -----
REPORT = {"print": {"gcode_state": "RUNNING", "subtask_name": "Krus", "mc_percent": 63, "mc_remaining_time": 84, "layer_num": 142, "total_layer_num": 225,
                    "nozzle_temper": 219.9, "bed_temper": 55, "cooling_fan_speed": "15", "big_fan1_speed": "6", "home_flag": 0x00800100, "wifi_signal": "-48dBm",
                    "lights_report": [{"node": "chamber_light", "mode": "on"}], "ipcam": {"rtsp_url": "rtsps://x"}, "device": {"ctc": {"info": {"temp": 34}}}, "hms": [{"attr": 50331904, "code": 65543}],
                    "ams": {"tray_now": "1", "ams": [{"id": "0", "temp": "24.3", "humidity": "4", "humidity_raw": "19", "tray": [
                        {"id": "0", "tray_type": "PLA", "tray_color": "98D6B1FF", "remain": 71, "tag_uid": "A1B2"}, {"id": "1", "tray_type": "PETG", "tray_color": "FFFFFFFF", "remain": 50, "tag_uid": "0000"}, {"id": "2"}]}]}}}
got = []


def broker(srv):
    c, _ = srv.accept()

    def packet():
        head = c.recv(1)[0]
        n = shift = 0
        while True:
            b = c.recv(1)[0]
            n |= (b & 127) << shift
            shift += 7
            if not b & 128:
                break
        data = b""
        while len(data) < n:
            data += c.recv(n - len(data))
        return head, data
    got.append(packet())
    c.sendall(b"\x20\x02\0\0")
    got.append(packet())
    body = B._str("device/SN/report") + json.dumps(REPORT).encode()
    raw = b"\x90\x03\0\x01\0" + b"\x30" + B._len(len(body)) + body
    c.sendall(raw[:40])
    c.sendall(raw[40:])
    got.append(packet())
    c.close()


srv = socket.create_server(("127.0.0.1", 0))
th = threading.Thread(target=broker, args=(srv,), daemon=True)
th.start()
mq = B.Mqtt("127.0.0.1", "12345678", "SN", srv.getsockname()[1], tls=False)
msg = None
for _ in range(5):
    msg = msg or mq.receive(2)
mq.publish({"pushing": {"command": "pushall"}})
th.join(5)
assert msg == REPORT
assert b"bblp" in got[0][1] and b"12345678" in got[0][1] and b"device/SN/report" in got[1][1] and b"device/SN/request" in got[2][1]

s = B.normalize(REPORT["print"])
assert (s["nozzle"], s["chamber"], s["light"], s["door"], s["sd"], s["wifi"], s["camera"]) == (219.9, 34, True, True, "ok", -48, True), s
assert s["fans"] == {"part": 100, "aux": 40, "chamber": None} and s["hms"] == ["0300010000010007"], s
t = s["ams"][0]["trays"]
assert t[0]["remain"] == 71 and t[0]["color"] == "#98d6b1" and not t[0]["active"]
assert "remain" not in t[1] and t[1]["active"] and t[2]["empty"]  # uden Bambu-chip ved printeren ikke, hvor meget der er tilbage
assert B.normalize({"gcode_state": "IDLE"})["percent"] == 0

# Delvise opdateringer: kun det sendte ændres, og en tømt plads bliver tom
raw = json.loads(json.dumps(REPORT["print"]))
B.merge(raw, {"mc_percent": 64, "ams": {"ams": [{"id": "0", "tray": [{"id": "0"}, {"id": "1", "tray_type": "PETG", "remain": 49}]}]}})
t = B.normalize(raw)["ams"][0]["trays"]
assert raw["mc_percent"] == 64 and raw["layer_num"] == 142 and t[0]["empty"] and t[1]["color"] == "#ffffff"
assert B.slots([1, 256, 0xFFFF]) == [1, 4, None]


# ----- Printfilen -----
def ring(r, n=120):
    return [(128 + r * math.cos(2 * math.pi * i / n), 128 + r * math.sin(2 * math.pi * i / n)) for i in range(n + 1)]


def gcode(layers=60):
    out = ["; HEADER", "M104 S220", "G1 X5 Y5 E3 ; rens dysen"]
    for k in range(layers):
        out += ["; CHANGE_LAYER", f"; Z_HEIGHT: {0.2 * (k + 1):.2f}"]
        for name, r in (("Outer wall", 20), ("Inner wall", 19), ("Outer wall", 17)):
            pts = ring(r)
            out += [f"; FEATURE: {name}", f"G1 X{pts[0][0]:.3f} Y{pts[0][1]:.3f} F30000"] + [f"G1 X{x:.3f} Y{y:.3f} E.02" for x, y in pts[1:]]
    return "\n".join(out) + "\n"


SLICE = """<config><plate><metadata key="index" value="1"/><metadata key="weight" value="9"/></plate>
<plate><metadata key="index" value="2"/><metadata key="weight" value="27.3"/><filament id="2" type="PLA" color="#98D6B1" used_g="20.1"/><filament id="3" type="PLA" color="#FFFFFF" used_g="7.2"/></plate></config>"""
buf = io.BytesIO()
with zipfile.ZipFile(buf, "w") as z:
    z.writestr("Metadata/slice_info.config", SLICE)
    z.writestr("Metadata/plate_2.gcode", gcode())
    z.writestr("Metadata/plate_2.png", b"png")
info = B.parse_3mf(buf, 2)
assert info["grams"] == 27.3 and [f["g"] for f in info["filaments"]] == [20.1, 7.2] and info["cover"].startswith("data:image/png")
m = info["model"]
assert m["n"] == 60 and m["size"] == [40, 40, 12.0], m["size"]
assert len(m["layers"][0][1]) == 2 and m["layers"][-1][0] == 120  # yder- og inderside, men ikke indervæggen
assert 20 < len(m["layers"][0][1][0]) < 120  # forenklet
big = B.parse_gcode(gcode(900).splitlines(True), max_points=4000)
assert big["n"] == 900 and len(big["layers"]) <= 141 and sum(len(p) // 2 for la in big["layers"] for p in la[1]) <= 4000
# En hel cirkel som én bue (G2 med I/J)
a = B.parse_gcode(["; CHANGE_LAYER\n", "; Z_HEIGHT: 0.2\n", "; FEATURE: Outer wall\n", "G1 X10 Y0\n", "G2 X10 Y0 I-10 J0 E1\n"])
assert a["size"][0] > 19.5 and a["size"][1] > 19.5, a["size"]
assert B.parse_gcode(["G1 X1 Y1 E1\n"]) is None
assert B.stem("/cache/Krus med hank.gcode.3mf") == B.stem("Krus_med_hank")


# ----- Ét print fra start til slut, med genstart undervejs -----
class Sb:
    def __init__(self):
        self.calls = []

    def rest(self, method, path, body=None, prefer=""):
        self.calls.append((method, path, body))
        return [{"id": f"p{len(self.calls)}"}]


sb, started, done = Sb(), [], []
path = Path(tempfile.mkdtemp()) / "state.json"


def jobs():
    return B.Jobs(sb, lambda pid, *_: started.append(pid), lambda pid, state, s: done.append((pid, state)), path)


def step(j, state, pct, **k):
    raw = {"subtask_name": "Krus", "gcode_state": state, "mc_percent": pct, **k}
    s = B.normalize(raw)
    j.update(raw, s)
    return s


j = jobs()
step(j, "FINISH", 100)  # et gammelt print må ikke give en række
assert not sb.calls
assert step(j, "RUNNING", 0)["print_id"] == "p1"
step(j, "RUNNING", 5, task_id="77")  # id'et kommer først senere: stadig samme print
j = jobs()  # Pi'en genstarter
step(j, "PAUSE", 40, task_id="77")
step(j, "FAILED", 0, task_id="77")
assert started == ["p1"] and done == [("p1", "failed")] and sb.calls[-1][2]["percent"] == 40
step(j, "RUNNING", 1, task_id="78")
step(j, "RUNNING", 1, task_id="79")  # et nyt print uden at det gamle blev set færdigt
assert len(started) == 3 and "unknown" in str(sb.calls)
step(j, "FINISH", 100, task_id="79")
assert done[-1][1] == "finish" and not json.loads(path.read_text())
if len(sys.argv) > 1:  # bruges til skærmbilleder
    Path(sys.argv[1]).write_text(json.dumps(m))
print("ok")
