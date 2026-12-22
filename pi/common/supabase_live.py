"""Giver besked, når en række ændrer sig i Supabase, så Pi'ens tjenester ikke skal spørge hele tiden.

Lille klient til Supabase Realtime uden ekstra pakker (https://supabase.com/docs/guides/realtime/protocol).
Den henter ikke data; den vækker kun tjenesten, som så læser rækken som før. Er forbindelsen nede,
spørger tjenesten bare lige så ofte som tidligere. Installeres ved siden af hver tjeneste af dens install.sh.

    live = Live(URL, KEY, email, password, 'unifi_data', 'key=eq.sonos_request', log=print)
    while True:
        ...læs rækken og gør arbejdet...
        live.wait(2)   # vågner ved en ændring; ellers efter 60 s (forbundet) eller 2 s (ikke forbundet)
"""

import base64
import json
import os
import socket
import ssl
import struct
import threading
import time
import urllib.parse
import urllib.request

SAFETY = 60        # så ofte læses rækken alligevel, mens der er forbindelse
HEARTBEAT = 25
RENEW = 50 * 60    # ny forbindelse med ny nøgle, før den gamle udløber efter en time
RETRY = 60
MAX_FRAME = 8 * 1024 * 1024


class Live:
    def __init__(self, url, key, email, password, table, row_filter=None, log=print):
        self.url, self.key, self.email, self.password = url, key, email, password
        self.change = {'event': '*', 'schema': 'public', 'table': table}
        if row_filter:
            self.change['filter'] = row_filter
        self.log = log
        self.connected = False
        self._event = threading.Event()
        self._told = None
        threading.Thread(target=self._run, daemon=True).start()

    def wait(self, fallback, limit=None):
        """Vent til noget ændrer sig, dog højst `fallback` sekunder uden forbindelse og højst `limit` i alt."""
        end = time.monotonic() + (SAFETY if limit is None else max(0, min(limit, SAFETY)))
        start = time.monotonic()
        while True:
            stop = end if self.connected else min(end, start + fallback)
            left = stop - time.monotonic()
            # Vågn hvert sekund, så et tab af forbindelsen opdages, mens der ventes
            if left <= 0 or self._event.wait(min(left, 1)):
                break
        self._event.clear()

    # ---------- forbindelsen ----------
    def _run(self):
        while True:
            try:
                self._session()
                pause = 0
            except Exception as e:  # noqa: BLE001 – netværk m.m.: tjenesten spørger selv imens
                if self._told != 'nede':
                    self.log(f'Supabase Realtime er ikke forbundet, spørger selv imens: {e}')
                    self._told = 'nede'
                pause = RETRY
            self.connected = False
            time.sleep(pause)

    def _token(self):
        req = urllib.request.Request(
            f'{self.url}/auth/v1/token?grant_type=password', method='POST',
            data=json.dumps({'email': self.email, 'password': self.password}).encode(),
            headers={'apikey': self.key, 'Content-Type': 'application/json'})
        with urllib.request.urlopen(req, timeout=15) as r:
            return json.loads(r.read())['access_token']

    def _session(self):
        token = self._token()
        ws = _Socket(self.url, '/realtime/v1/websocket?' + urllib.parse.urlencode({'apikey': self.key, 'vsn': '1.0.0'}))
        try:
            ws.send({'topic': 'realtime:pi', 'event': 'phx_join', 'ref': '1', 'join_ref': '1', 'payload': {
                'config': {'broadcast': {'self': False}, 'presence': {'key': ''}, 'postgres_changes': [self.change], 'private': False},
                'access_token': token}})
            started = beat = heard = time.monotonic()
            while time.monotonic() - started < RENEW:
                now = time.monotonic()
                if now - heard > HEARTBEAT * 2 + 10:
                    raise ConnectionError('intet svar fra serveren')
                if not self.connected and now - started > 30:
                    raise ConnectionError('tilmeldingen blev ikke bekræftet')
                if now - beat >= HEARTBEAT:
                    ws.send({'topic': 'phoenix', 'event': 'heartbeat', 'payload': {}, 'ref': 'hb'})
                    beat = now
                msg = ws.receive(1)
                if msg is None:
                    continue
                heard = time.monotonic()
                self._handle(msg)
        finally:
            ws.close()

    def _handle(self, msg):
        event, payload = msg.get('event'), msg.get('payload') or {}
        if event == 'postgres_changes':
            self._event.set()
        elif event == 'system' and payload.get('extension') == 'postgres_changes' and payload.get('status') == 'ok':
            self.connected = True
            self._event.set()  # noget kan være ændret, mens der ikke var forbindelse
            if self._told != 'oppe':
                self.log('Supabase Realtime er forbundet: får besked i stedet for at spørge')
                self._told = 'oppe'
        elif event in ('phx_error', 'phx_close') or payload.get('status') in ('error', 'timeout'):
            raise ConnectionError(str(payload)[:200])


class _Socket:
    """Det mindste af WebSocket (RFC 6455), der skal til: tekst ud, tekst ind, ping og luk."""

    def __init__(self, url, path):
        u = urllib.parse.urlparse(url)
        tls = u.scheme == 'https'
        self.buf = b''
        self.parts = b''
        self.sock = socket.create_connection((u.hostname, u.port or (443 if tls else 80)), timeout=15)
        try:
            if tls:
                self.sock = ssl.create_default_context().wrap_socket(self.sock, server_hostname=u.hostname)
            nonce = base64.b64encode(os.urandom(16)).decode()
            self.sock.sendall((f'GET {path} HTTP/1.1\r\nHost: {u.netloc}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
                               f'Sec-WebSocket-Key: {nonce}\r\nSec-WebSocket-Version: 13\r\n\r\n').encode())
            while b'\r\n\r\n' not in self.buf:
                self._fill()
            head, self.buf = self.buf.split(b'\r\n\r\n', 1)
            if b' 101 ' not in head.split(b'\r\n')[0] + b' ':
                raise ConnectionError(head.split(b'\r\n')[0].decode(errors='replace'))
        except BaseException:
            self.close()
            raise

    def _fill(self):
        data = self.sock.recv(65536)
        if not data:
            raise ConnectionError('forbindelsen blev lukket')
        self.buf += data

    def _frame(self, op, data):
        n = len(data)
        head = bytes([0x80 | op]) + (bytes([0x80 | n]) if n < 126 else b'\xfe' + struct.pack('>H', n) if n < 65536 else b'\xff' + struct.pack('>Q', n))
        mask = os.urandom(4)
        self.sock.settimeout(15)
        self.sock.sendall(head + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(data)))

    def send(self, obj):
        self._frame(1, json.dumps(obj).encode())

    def _parse(self):
        """Tag én hel ramme ud af bufferen, eller None hvis den ikke er kommet endnu."""
        b = self.buf
        if len(b) < 2:
            return None
        n, at = b[1] & 0x7f, 2
        if n == 126:
            if len(b) < 4:
                return None
            n, at = struct.unpack('>H', b[2:4])[0], 4
        elif n == 127:
            if len(b) < 10:
                return None
            n, at = struct.unpack('>Q', b[2:10])[0], 10
        if n > MAX_FRAME:
            raise ConnectionError('for stor besked')
        if len(b) < at + n:
            return None
        self.buf = b[at + n:]
        return b[0] & 0x80, b[0] & 0x0f, b[at:at + n]

    def receive(self, timeout):
        """Næste besked som JSON, eller None hvis der ikke kom en inden `timeout`."""
        end = time.monotonic() + timeout
        while True:
            frame = self._parse()
            if frame is None:
                left = end - time.monotonic()
                if left <= 0:
                    return None
                self.sock.settimeout(left)
                try:
                    self._fill()
                except (socket.timeout, ssl.SSLWantReadError):
                    return None
                continue
            fin, op, data = frame
            if op == 8:
                raise ConnectionError('serveren lukkede forbindelsen')
            if op == 9:
                self._frame(10, data)
            elif op in (0, 1):
                self.parts += data
                if len(self.parts) > MAX_FRAME:
                    raise ConnectionError('for stor besked')
                if fin:
                    text, self.parts = self.parts, b''
                    return json.loads(text)

    def close(self):
        try:
            self.sock.close()
        except OSError:
            pass
