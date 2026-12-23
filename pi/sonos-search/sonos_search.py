#!/usr/bin/env python3
"""Søgning i Apple Music til Sonos-fanen på dashboardet (kører på Raspberry Pi'en).

Sonos' officielle API og Homey kan ikke søge. Denne lille tjeneste:
  1. søger i Apple Musics katalog med Apples gratis iTunes Search API (ingen konto eller nøgle),
  2. starter det valgte nummer/album direkte på Sonos via højttalernes lokale UPnP-API (port 1400),
     med jeres Apple Music-konto, som allerede er lagt ind i Sonos-appen.

Tjenesten lytter kun på http://localhost:8768 (køkkenskærmen). Telefoner og pc'er (også hjemmefra) beder i stedet om
afspilning gennem Supabase: dashboardet skriver nøglen 'sonos_request' i tabellen unifi_data (kun allowed_users må),
tjenesten kigger efter den hvert 2. sekund og lægger svaret i 'sonos_result'. Søgningen sker i browseren selv.
Kun Python-standardbiblioteket. Kommandoer: sonos_search.py [serve|test|rooms|search <tekst>]
"""
import json
import os
import re
import socket
import sys
import threading
import time
import urllib.parse
import urllib.request
from html import unescape
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from xml.sax.saxutils import escape

# Tjenesten startes med python3 -I, som ikke selv leder efter moduler i scriptets mappe
sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from supabase_live import Live  # noqa: E402 – pi/common, hentes af install.sh

PORT = int(os.environ.get('SONOS_SEARCH_PORT', '8768'))
COUNTRY = os.environ.get('SONOS_SEARCH_COUNTRY', 'DK')
ORIGINS = [o.strip() for o in os.environ.get('SONOS_SEARCH_ORIGINS', 'https://home.bronimo.dk').split(',') if o.strip()]
STATIC_IPS = [ip.strip() for ip in os.environ.get('SONOS_IPS', '').split(',') if ip.strip()]
APPLE_SID = os.environ.get('SONOS_APPLE_SID', '204')
APPLE_SN = os.environ.get('SONOS_APPLE_SN', '')  # findes selv ud fra jeres Sonos-favoritter
SERVICE_TYPE = str(int(APPLE_SID) * 256 + 7)  # 204 -> 52231
UA = 'BronimoDashboard/1.0'
SUPABASE_URL = 'https://vydqkefzithnugprzreo.supabase.co'
SUPABASE_KEY = 'sb_publishable_ubP8EKZk5cqaVYPHC4970Q_oTpKVAor'
RELAY_EVERY = float(os.environ.get('SONOS_RELAY_SECONDS', '2'))


def env_file(path):
    out = {}
    try:
        with open(os.path.expanduser(path), encoding='utf-8') as f:
            for line in f:
                if '=' in line and not line.lstrip().startswith('#'):
                    k, v = line.split('=', 1)
                    out[k.strip()] = v.strip().strip('"').strip("'")
    except OSError:
        pass
    return out


def supabase_login_info():
    """Egen env først, ellers samme konto som unifi-sync allerede bruger."""
    e, p = os.environ.get('SUPABASE_EMAIL', '').strip(), os.environ.get('SUPABASE_PASSWORD', '').strip()
    if e and p:
        return e, p
    u = env_file('~/.config/unifi-sync/env')
    return u.get('SUPABASE_EMAIL', ''), u.get('SUPABASE_PASSWORD', '')


def log(*a):
    print(time.strftime('%H:%M:%S'), *a, flush=True)


def http_get(url, timeout=8):
    req = urllib.request.Request(url, headers={'User-Agent': UA})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


# ---------------------------------------------------------------- Apple Music-søgning (iTunes Search API)

def art(url):
    return (url or '').replace('100x100bb', '400x400bb').replace('60x60bb', '400x400bb')


def itunes(path, params):
    params = {**params, 'country': COUNTRY}
    data = json.loads(http_get(f'https://itunes.apple.com/{path}?{urllib.parse.urlencode(params)}'))
    return data.get('results', [])


def search(q, kind='song', limit=30):
    entity = {'song': 'song', 'album': 'album', 'artist': 'musicArtist'}.get(kind, 'song')
    rows = itunes('search', {'term': q, 'media': 'music', 'entity': entity, 'limit': max(1, min(int(limit), 50))})
    out = []
    for r in rows:
        if entity == 'song' and r.get('wrapperType') == 'track':
            out.append({'kind': 'song', 'id': str(r['trackId']), 'name': r.get('trackName', ''), 'artist': r.get('artistName', ''),
                        'album': r.get('collectionName', ''), 'albumId': str(r.get('collectionId', '')), 'artwork': art(r.get('artworkUrl100')),
                        'duration': round((r.get('trackTimeMillis') or 0) / 1000)})
        elif entity == 'album' and r.get('wrapperType') == 'collection':
            out.append({'kind': 'album', 'id': str(r['collectionId']), 'name': r.get('collectionName', ''), 'artist': r.get('artistName', ''),
                        'artwork': art(r.get('artworkUrl100')), 'year': (r.get('releaseDate') or '')[:4]})
        elif entity == 'musicArtist' and r.get('wrapperType') == 'artist':
            out.append({'kind': 'artist', 'id': str(r['artistId']), 'name': r.get('artistName', ''), 'artist': r.get('primaryGenreName', '')})
    return out


def artist_albums(artist_id):
    rows = itunes('lookup', {'id': artist_id, 'entity': 'album', 'limit': 50})
    out = [{'kind': 'album', 'id': str(r['collectionId']), 'name': r.get('collectionName', ''), 'artist': r.get('artistName', ''),
            'artwork': art(r.get('artworkUrl100')), 'year': (r.get('releaseDate') or '')[:4]}
           for r in rows if r.get('wrapperType') == 'collection']
    out.sort(key=lambda a: a['year'], reverse=True)
    return out


# ---------------------------------------------------------------- Sonos lokalt (UPnP)

SERVICES = {
    'AVTransport': '/MediaRenderer/AVTransport/Control',
    'ContentDirectory': '/MediaServer/ContentDirectory/Control',
    'ZoneGroupTopology': '/ZoneGroupTopology/Control',
}


def soap(ip, service, action, args=()):
    body = ''.join(f'<{k}>{escape(str(v))}</{k}>' for k, v in args)
    env = ('<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" '
           's:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body>'
           f'<u:{action} xmlns:u="urn:schemas-upnp-org:service:{service}:1">{body}</u:{action}></s:Body></s:Envelope>')
    req = urllib.request.Request(f'http://{ip}:1400{SERVICES[service]}', data=env.encode(), method='POST', headers={
        'Content-Type': 'text/xml; charset="utf-8"', 'SOAPACTION': f'"urn:schemas-upnp-org:service:{service}:1#{action}"'})
    try:
        with urllib.request.urlopen(req, timeout=8) as r:
            xml = r.read().decode('utf-8', 'replace')
    except urllib.error.HTTPError as e:
        txt = e.read().decode('utf-8', 'replace')
        code = re.search(r'<errorCode>(\d+)</errorCode>', txt)
        raise RuntimeError(f'Sonos afviste {action} (fejl {code.group(1) if code else e.code})') from None
    return {m.group(1): unescape(m.group(2)) for m in re.finditer(r'<(\w+)>(.*?)</\1>', xml, re.S)}


def discover(timeout=2.5):
    if STATIC_IPS:
        return STATIC_IPS
    msg = ('M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 1\r\n'
           'ST: urn:schemas-upnp-org:device:ZonePlayer:1\r\n\r\n').encode()
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
    s.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, 2)
    s.settimeout(0.5)
    ips = set()
    try:
        for _ in range(2):
            s.sendto(msg, ('239.255.255.250', 1900))
        end = time.time() + timeout
        while time.time() < end:
            try:
                data, addr = s.recvfrom(2048)
            except socket.timeout:
                continue
            if b'Sonos' in data or b'ZonePlayer' in data:
                ips.add(addr[0])
    finally:
        s.close()
    return sorted(ips)


_cache = {'at': 0, 'groups': [], 'ips': []}
_lock = threading.Lock()


def topology(force=False):
    """[{coordinator: {uuid, ip, name}, members: [{uuid, ip, name}]}]"""
    with _lock:
        if not force and _cache['groups'] and time.time() - _cache['at'] < 120:
            return _cache['groups']
        ips = _cache['ips'] if _cache['ips'] and not force else discover()
        last = None
        for ip in ips:
            try:
                state = soap(ip, 'ZoneGroupTopology', 'GetZoneGroupState').get('ZoneGroupState', '')
                break
            except Exception as e:  # noqa: BLE001
                last = e
        else:
            raise RuntimeError(f'Fandt ingen Sonos-højttalere på netværket{f" ({last})" if last else ""}. Sæt evt. SONOS_IPS i env.')
        groups = []
        for g in re.finditer(r'<ZoneGroup\b([^>]*)>(.*?)</ZoneGroup>', state, re.S):
            coord = re.search(r'Coordinator="([^"]+)"', g.group(1)).group(1)
            members = []
            for m in re.finditer(r'<ZoneGroupMember\b([^>]*?)/?>', g.group(2)):
                a = dict(re.findall(r'(\w+)="([^"]*)"', m.group(1)))
                if a.get('Invisible') == '1':
                    continue
                ip = re.search(r'//([\d.]+):', a.get('Location', ''))
                members.append({'uuid': a.get('UUID'), 'name': unescape(a.get('ZoneName', '')), 'ip': ip.group(1) if ip else None})
            c = next((m for m in members if m['uuid'] == coord), None)
            if c:
                groups.append({'coordinator': c, 'members': members})
        _cache.update(at=time.time(), groups=groups, ips=sorted({m['ip'] for g in groups for m in g['members'] if m['ip']}) or ips)
        return groups


def coordinator_for(room):
    want = (room or '').strip().casefold()
    for force in (False, True):
        for g in topology(force):
            if any(m['name'].casefold() == want for m in g['members']):
                return g['coordinator']
    names = ', '.join(sorted({m['name'] for g in topology() for m in g['members']}))
    raise RuntimeError(f'Fandt ikke rummet "{room}" i Sonos. Rum: {names}')


_account = {'sn': APPLE_SN, 'desc': '', 'at': 0}


def apple_account(ip):
    """Apple Music-kontoens serienummer (sn) og token-beskrivelse, aflæst fra jeres Sonos-favoritter."""
    if _account['sn'] and (_account['desc'] or APPLE_SN) and time.time() - _account['at'] < 3600:
        return _account
    try:
        res = soap(ip, 'ContentDirectory', 'Browse', [('ObjectID', 'FV:2'), ('BrowseFlag', 'BrowseDirectChildren'), ('Filter', '*'),
                                                       ('StartingIndex', 0), ('RequestedCount', 200), ('SortCriteria', '')]).get('Result', '')
        res = unescape(res)
        if not APPLE_SN:
            m = re.search(rf'sid={APPLE_SID}&(?:amp;)?flags=\d+&(?:amp;)?sn=(\d+)', res) or re.search(rf'sid={APPLE_SID}[^"<]*?sn=(\d+)', res)
            if m:
                _account['sn'] = m.group(1)
        d = re.search(rf'(SA_RINCON{SERVICE_TYPE}_[^<"]*)', res)
        if d:
            _account['desc'] = d.group(1)
    except Exception as e:  # noqa: BLE001
        log('Kunne ikke læse favoritter:', e)
    _account['sn'] = _account['sn'] or '1'
    _account['desc'] = _account['desc'] or f'SA_RINCON{SERVICE_TYPE}_X_#Svc{SERVICE_TYPE}-0-Token'
    _account['at'] = time.time()
    return _account


def didl(item_id, parent, title, cls, desc, container=False):
    tag = 'container' if container else 'item'
    return ('<DIDL-Lite xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/" '
            'xmlns:r="urn:schemas-rinconnetworks-com:metadata-1-0/" xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/">'
            f'<{tag} id="{escape(item_id)}" parentID="{escape(parent)}" restricted="true"><dc:title>{escape(title)}</dc:title>'
            f'<upnp:class>{cls}</upnp:class><desc id="cdudn" nameSpace="urn:schemas-rinconnetworks-com:metadata-1-0/">{escape(desc)}</desc>'
            f'</{tag}></DIDL-Lite>')


def uri_and_meta(kind, item_id, title, album_id, acc):
    sid, sn, desc = APPLE_SID, acc['sn'], acc['desc']
    if kind == 'album':
        oid = f'1004206calbum%3a{item_id}'
        return (f'x-rincon-cpcontainer:{oid}?sid={sid}&flags=8300&sn={sn}',
                didl(oid, '', title, 'object.container.album.musicAlbum', desc, container=True))
    oid = f'10032020song%3a{item_id}'
    parent = f'1004206calbum%3a{album_id}' if album_id else ''
    return (f'x-sonos-http:song%3a{item_id}.mp4?sid={sid}&flags=8224&sn={sn}',
            didl(oid, parent, title, 'object.item.audioItem.musicTrack', desc))


def play(room, kind, item_id, title='', album_id='', mode='now'):
    if kind not in ('song', 'album') or not re.fullmatch(r'\d+', str(item_id)) or (album_id and not re.fullmatch(r'\d+', str(album_id))):
        raise ValueError('Ugyldigt nummer eller album')
    c = coordinator_for(room)
    ip = c['ip']
    acc = apple_account(ip)
    uri, meta = uri_and_meta(kind, item_id, title or 'Apple Music', album_id, acc)
    if mode == 'now':
        soap(ip, 'AVTransport', 'RemoveAllTracksFromQueue', [('InstanceID', 0)])
        soap(ip, 'AVTransport', 'AddURIToQueue', [('InstanceID', 0), ('EnqueuedURI', uri), ('EnqueuedURIMetaData', meta),
                                                   ('DesiredFirstTrackNumberEnqueued', 0), ('EnqueueAsNext', 0)])
        soap(ip, 'AVTransport', 'SetAVTransportURI', [('InstanceID', 0), ('CurrentURI', f'x-rincon-queue:{c["uuid"]}#0'), ('CurrentURIMetaData', '')])
        soap(ip, 'AVTransport', 'Seek', [('InstanceID', 0), ('Unit', 'TRACK_NR'), ('Target', 1)])
        soap(ip, 'AVTransport', 'Play', [('InstanceID', 0), ('Speed', 1)])
    else:
        nxt = 0
        if mode == 'next':
            try:
                media = soap(ip, 'AVTransport', 'GetMediaInfo', [('InstanceID', 0)]).get('CurrentURI', '')
                if media.startswith('x-rincon-queue:'):
                    nxt = int(soap(ip, 'AVTransport', 'GetPositionInfo', [('InstanceID', 0)]).get('Track') or 0) + 1
            except Exception:  # noqa: BLE001
                nxt = 0
        soap(ip, 'AVTransport', 'AddURIToQueue', [('InstanceID', 0), ('EnqueuedURI', uri), ('EnqueuedURIMetaData', meta),
                                                   ('DesiredFirstTrackNumberEnqueued', nxt), ('EnqueueAsNext', 1 if nxt else 0)])
    log(f'{mode}: {kind} {item_id} "{title}" i {c["name"]}')
    return {'ok': True, 'room': c['name']}


# ---------------------------------------------------------------- Afspilning bestilt fra andre enheder (via Supabase)

class Relay:
    def __init__(self, email, password):
        self.email, self.password = email, password
        self.token, self.expires = None, 0.0

    def call(self, method, path, body=None, prefer=None):
        if not self.token or time.time() > self.expires:
            r = self._req('POST', '/auth/v1/token?grant_type=password', {'email': self.email, 'password': self.password}, auth=False)
            self.token = r['access_token']
            self.expires = time.time() + int(r.get('expires_in', 3600)) - 300
        return self._req(method, path, body, prefer=prefer)

    def _req(self, method, path, body=None, auth=True, prefer=None):
        h = {'apikey': SUPABASE_KEY, 'Accept': 'application/json', 'User-Agent': UA}
        if auth:
            h['Authorization'] = f'Bearer {self.token}'
        if prefer:
            h['Prefer'] = prefer
        data = None
        if body is not None:
            data = json.dumps(body).encode()
            h['Content-Type'] = 'application/json'
        req = urllib.request.Request(SUPABASE_URL + path, data=data, method=method, headers=h)
        with urllib.request.urlopen(req, timeout=15) as r:
            raw = r.read()
            return json.loads(raw) if raw else None

    def run(self):
        done = set()
        live = Live(SUPABASE_URL, SUPABASE_KEY, self.email, self.password, 'unifi_data', 'key=eq.sonos_request', log=log)
        log('Tager imod afspilning fra andre enheder via Supabase')
        while True:
            try:
                rows = self.call('GET', '/rest/v1/unifi_data?key=eq.sonos_request&select=data') or []
                req = rows[0]['data'] if rows else None
                rid = (req or {}).get('id')
                if rid and rid not in done:
                    done.add(rid)
                    fresh = time.time() - float(req.get('at', 0)) / 1000 < 60
                    if fresh:
                        try:
                            res = play(req.get('room'), req.get('kind'), str(req.get('id_item', '')), str(req.get('title', ''))[:200],
                                       str(req.get('albumId', '') or ''), req.get('mode') if req.get('mode') in ('now', 'next', 'queue') else 'now')
                            out = {'id': rid, **res}
                        except Exception as e:  # noqa: BLE001
                            log('Fejl ved afspilning:', e)
                            out = {'id': rid, 'ok': False, 'error': str(e)}
                        self.call('POST', '/rest/v1/unifi_data', [{'key': 'sonos_result', 'data': out}], prefer='resolution=merge-duplicates,return=minimal')
            except Exception as e:  # noqa: BLE001
                log('Supabase:', e)
                self.token = None
                time.sleep(20)
            live.wait(RELAY_EVERY)


# ---------------------------------------------------------------- HTTP

class Handler(BaseHTTPRequestHandler):
    server_version = 'SonosSearch/1.0'

    def log_message(self, *a):  # stille
        pass

    def cors(self):
        origin = self.headers.get('Origin', '')
        if origin in ORIGINS or origin.startswith('http://localhost'):
            self.send_header('Access-Control-Allow-Origin', origin)
            self.send_header('Vary', 'Origin')
        self.send_header('Access-Control-Allow-Private-Network', 'true')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')

    def reply(self, code, obj):
        data = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.cors()
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self):
        self.send_response(204)
        self.cors()
        self.end_headers()

    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        q = {k: v[0] for k, v in urllib.parse.parse_qs(u.query).items()}
        try:
            if u.path == '/health':
                return self.reply(200, {'ok': True})
            if u.path == '/rooms':
                return self.reply(200, {'groups': topology(True)})
            if u.path == '/search':
                text = q.get('q', '').strip()[:120]
                return self.reply(200, {'results': search(text, q.get('type', 'song'), q.get('limit', 30)) if text else []})
            if u.path == '/artist':
                return self.reply(200, {'results': artist_albums(re.sub(r'\D', '', q.get('id', '')))})
            return self.reply(404, {'error': 'Ukendt adresse'})
        except Exception as e:  # noqa: BLE001
            log('Fejl:', e)
            return self.reply(502, {'error': str(e)})

    def do_POST(self):
        if urllib.parse.urlparse(self.path).path != '/play':
            return self.reply(404, {'error': 'Ukendt adresse'})
        origin = self.headers.get('Origin', '')
        if origin and origin not in ORIGINS and not origin.startswith('http://localhost'):
            return self.reply(403, {'error': 'Ikke tilladt'})
        try:
            n = min(int(self.headers.get('Content-Length') or 0), 10000)
            b = json.loads(self.rfile.read(n) or b'{}')
            return self.reply(200, play(b.get('room'), b.get('kind'), str(b.get('id', '')), str(b.get('title', ''))[:200],
                                        str(b.get('albumId', '') or ''), b.get('mode', 'now') if b.get('mode') in ('now', 'next', 'queue') else 'now'))
        except Exception as e:  # noqa: BLE001
            log('Fejl ved afspilning:', e)
            return self.reply(502, {'error': str(e)})


def main():
    cmd = sys.argv[1] if len(sys.argv) > 1 else 'serve'
    if cmd == 'rooms' or cmd == 'test':
        groups = topology(True)
        for g in groups:
            print(f"• {' + '.join(m['name'] for m in g['members'])}  (styres af {g['coordinator']['name']}, {g['coordinator']['ip']})")
        acc = apple_account(groups[0]['coordinator']['ip'])
        print(f"Apple Music-konto: sn={acc['sn']}  {acc['desc']}")
        if cmd == 'test':
            hits = search('Kygo', 'song', 3)
            print('Søgning virker:', ', '.join(f"{h['name']} – {h['artist']}" for h in hits) or 'ingen resultater')
        return
    if cmd == 'search':
        for h in search(' '.join(sys.argv[2:]) or 'Kygo', 'song', 10):
            print(f"{h['id']}  {h['name']} – {h['artist']} ({h['album']})")
        return
    email, password = supabase_login_info()
    if email and password:
        threading.Thread(target=Relay(email, password).run, daemon=True).start()
    else:
        log('Ingen Supabase-konto (SUPABASE_EMAIL/PASSWORD): kun køkkenskærmen kan starte musik')
    srv = ThreadingHTTPServer(('127.0.0.1', PORT), Handler)
    log(f'Lytter på http://localhost:{PORT}')
    srv.serve_forever()


if __name__ == '__main__':
    main()
