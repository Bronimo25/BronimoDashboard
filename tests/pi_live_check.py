"""Kører Live mod en lokal efterligning af Supabase (login + WebSocket). Køres af pi-live.test.mjs."""
import json
import pathlib
import socket
import struct
import sys
import threading
import time

sys.dont_write_bytecode = True
sys.path.insert(0, str(pathlib.Path(__file__).parents[1] / 'pi' / 'common'))
import supabase_live as sl  # noqa: E402

sl.RETRY = 1
joins, clients = [], []
srv = socket.create_server(('127.0.0.1', 0))


def exact(c, n):
    b = b''
    while len(b) < n:
        d = c.recv(n - len(b))
        if not d:
            raise ConnectionError
        b += d
    return b


def read(c):
    h = exact(c, 2)
    assert h[1] & 0x80, 'klienten skal maskere'
    n = h[1] & 0x7f
    if n == 126:
        n = struct.unpack('>H', exact(c, 2))[0]
    m = exact(c, 4)
    return h[0] & 15, bytes(b ^ m[i % 4] for i, b in enumerate(exact(c, n)))


def frame(data, op=1, fin=True):
    n = len(data)
    return bytes([(0x80 if fin else 0) | op]) + (bytes([n]) if n < 126 else b'\x7e' + struct.pack('>H', n)) + data


def serve(c):
    try:
        head = b''
        while b'\r\n\r\n' not in head:
            head += c.recv(65536)
        if head.startswith(b'POST /auth'):
            body = b'{"access_token":"tok"}'
            c.sendall(b'HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: %d\r\n\r\n' % len(body) + body)
            c.close()
            return
        c.sendall(b'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n\r\n')
        joins.append(json.loads(read(c)[1]))
        c.sendall(frame(json.dumps({'event': 'phx_reply', 'payload': {'status': 'ok', 'response': {}}}).encode()))
        c.sendall(frame(json.dumps({'event': 'system', 'payload': {'extension': 'postgres_changes', 'status': 'ok'}}).encode()))
        clients.append(c)
        while True:
            read(c)
    except (ConnectionError, OSError):
        pass


def accept():
    while True:
        threading.Thread(target=serve, args=(srv.accept()[0],), daemon=True).start()


def until(check, what, timeout=10):
    end = time.monotonic() + timeout
    while not check():
        assert time.monotonic() < end, what
        time.sleep(.02)


def timed(*a):
    t = time.monotonic()
    live.wait(*a)
    return time.monotonic() - t


threading.Thread(target=accept, daemon=True).start()
live = sl.Live(f'http://127.0.0.1:{srv.getsockname()[1]}', 'k', 'e', 'p', 'unifi_data', 'key=eq.x', log=lambda *_: None)
until(lambda: live.connected, 'forbinder ikke')
p = joins[0]['payload']
assert p['access_token'] == 'tok' and p['config']['postgres_changes'][0]['filter'] == 'key=eq.x', p
assert timed(5) < 1, 'skal vågne lige efter forbindelsen'
assert 1.9 < timed(.2, 2) < 3, 'skal vente roligt, mens der er forbindelse'

# En ændring delt over to rammer med et ping imellem
msg = json.dumps({'event': 'postgres_changes', 'payload': {'data': 'æ' * 200}}, ensure_ascii=False).encode()
threading.Timer(.3, lambda: clients[0].sendall(frame(msg[:50], fin=False) + frame(b'hej', 9) + frame(msg[50:], 0))).start()
assert .2 < timed(5) < 1.5, 'skal vågne ved en ændring'

# Forbindelsen ryger: kort ventetid imens, og derefter forbundet igen
clients[0].shutdown(socket.SHUT_RDWR)
until(lambda: not live.connected, 'opdager ikke tabet')
assert timed(.2) < .6, 'skal spørge selv uden forbindelse'
until(lambda: live.connected and len(joins) == 2, 'forbinder ikke igen')
print('ok')
