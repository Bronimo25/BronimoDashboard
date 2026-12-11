"""Vækkeord til stemmeassistenten på køkkenskærmen (Raspberry Pi).

Lytter lokalt på mikrofonen med openWakeWord. Ingen lyd forlader Pi'en herfra: tjenesten sender kun
beskeden "wake" til dashboardet i Chromium (Server-Sent Events på http://localhost:8767/events).
Derefter åbner dashboardet selv samtalen med assistenten.

  GET  /events        -> SSE-strøm med "wake"-hændelser
  GET  /status        -> {"ok": true, "model": ..., "busy": ...}
  POST /busy?on=1|0   -> dashboardet fortæller, at en samtale er i gang (så pauser vi lytningen)

Kør `wakeword test` for at se scoren live, mens du siger vækkeordet.
"""
import json
import os
import queue
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

import numpy as np
from openwakeword.model import Model

MODEL = os.environ.get("WAKEWORD_MODEL", "hey_jarvis").strip()
THRESHOLD = float(os.environ.get("WAKEWORD_THRESHOLD", "0.5"))
DEVICE = os.environ.get("WAKEWORD_DEVICE", "default").strip()
PORT = int(os.environ.get("WAKEWORD_PORT", "8767"))
ORIGINS = {"https://home.bronimo.dk", "http://localhost:8000", "http://localhost:8765"}
CHUNK = 1280  # 80 ms ved 16 kHz

clients: list[queue.Queue] = []
clients_lock = threading.Lock()
state = {"busy": False, "busy_at": 0.0, "last_wake": 0.0, "listening": False, "error": ""}


def broadcast(event: str, data: dict) -> None:
    msg = f"event: {event}\ndata: {json.dumps(data)}\n\n".encode()
    with clients_lock:
        for q in list(clients):
            q.put(msg)


def load_model() -> Model:
    # Indbygget navn (fx hey_jarvis) eller stien til en egen .onnx-model
    return Model(wakeword_models=[MODEL], inference_framework="onnx")


def listen(test: bool = False) -> None:
    model = load_model()
    print(f"Lytter efter '{MODEL}' (tærskel {THRESHOLD}) på lydenhed '{DEVICE}'", flush=True)
    while True:
        cmd = ["arecord", "-q", "-D", DEVICE, "-f", "S16_LE", "-r", "16000", "-c", "1", "-t", "raw"]
        try:
            proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        except FileNotFoundError:
            state["error"] = "arecord mangler (sudo apt install alsa-utils)"
            print(state["error"], flush=True)
            time.sleep(30)
            continue
        state["listening"] = True
        state["error"] = ""
        last_print = 0.0
        while True:
            raw = proc.stdout.read(CHUNK * 2)
            if not raw or len(raw) < CHUNK * 2:
                break
            # En samtale bruger mikrofonen nu: lyt ikke (sikring: højst 6 min.)
            if state["busy"] and time.time() - state["busy_at"] < 360:
                continue
            scores = model.predict(np.frombuffer(raw, dtype=np.int16))
            score = max(scores.values()) if scores else 0.0
            now = time.time()
            if test and (score > 0.1 or now - last_print > 2):
                print(f"score {score:.2f}", flush=True)
                last_print = now
            if score >= THRESHOLD and now - state["last_wake"] > 3:
                state["last_wake"] = now
                print(f"Vækkeord hørt (score {score:.2f})", flush=True)
                broadcast("wake", {"score": round(float(score), 2), "at": now})
                model.reset()
        state["listening"] = False
        err = proc.stderr.read().decode(errors="replace").strip() if proc.stderr else ""
        proc.kill()
        state["error"] = err or "Mikrofonen stoppede"
        print(f"Mikrofonen stoppede: {state['error']}. Prøver igen om 10 sek.", flush=True)
        time.sleep(10)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):  # ingen støj i loggen
        pass

    def cors(self):
        origin = self.headers.get("Origin", "")
        if origin in ORIGINS:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Private-Network", "true")

    def do_OPTIONS(self):
        self.send_response(204)
        self.cors()
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "content-type")
        self.end_headers()

    def json(self, body, status=200):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.cors()
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        path = urlparse(self.path).path
        if path == "/status":
            return self.json({"ok": state["listening"], "model": MODEL, "threshold": THRESHOLD, "busy": state["busy"], "error": state["error"]})
        if path != "/events":
            return self.json({"error": "ukendt"}, 404)
        self.send_response(200)
        self.cors()
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        q: queue.Queue = queue.Queue()
        with clients_lock:
            clients.append(q)
        try:
            self.wfile.write(b": hej\n\n")
            self.wfile.flush()
            while True:
                try:
                    msg = q.get(timeout=15)
                except queue.Empty:
                    msg = b": ping\n\n"
                self.wfile.write(msg)
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass
        finally:
            with clients_lock:
                if q in clients:
                    clients.remove(q)

    def do_POST(self):
        u = urlparse(self.path)
        if u.path != "/busy":
            return self.json({"error": "ukendt"}, 404)
        on = parse_qs(u.query).get("on", ["0"])[0] == "1"
        state["busy"] = on
        state["busy_at"] = time.time()
        return self.json({"busy": on})


def main() -> None:
    if len(sys.argv) > 1 and sys.argv[1] == "test":
        print("Sig vækkeordet et par gange. Ctrl+C for at stoppe.")
        listen(test=True)
        return
    threading.Thread(target=listen, daemon=True).start()
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    server.daemon_threads = True
    print(f"Vækkeord-tjenesten kører på http://localhost:{PORT}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
