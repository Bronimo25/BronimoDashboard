// Navimow-appens protokol: signeret login, krypterede kald og oversættelse af svarene.
// Navimow har intet officielt API med havekort. Protokollen følger Home Assistant-projektet NaviMower
// (https://github.com/vahesoo/NaviMower, MIT, Copyright (c) 2026 Roberto Gualandris og NaviMower contributors).
// Nøglerne herunder er appens egne, ens for alle brugere. De er ikke knyttet til jeres konto.
// Ingen netværk eller Supabase i denne fil, så den kan testes for sig (tests/navimow.test.mjs).
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { Buffer } from 'node:buffer';

type Obj = Record<string, unknown>;

/* ---------- Kryptering ---------- */
const SESSION_KEY = Buffer.from('d0db95e2b4b2eeb99af3cfb638386209', 'hex');
const RSA_E = 65537n;
const RSA_N = BigInt('0xd1884aab08c139488d9eafd07e643c1e29619e4d69cc9f67451bcaedf8cea2283bf82ee8b8a7a05d1d7d9d6d380244736924dcf5b40b0e1923df726708906c6ddf1f9a82ce58126a6442ad33118052c3c4ad8a7d9655a3eb52eaf4d1d118af4aa536a0d621b308b83386e79e12935d6652363faf3374f93c49e5836c53791bc1');
const KEY_DATA = { keyDataOne: '4c9239e5377', keyDataTwo: 'c416f9ed', keyDataThree: '230d8ee5', keyDataFour: '53a22?h}' };
const IV = Buffer.alloc(16);

export const APP = { version: '402000003', os: 'Android', osVersion: '13', lang: 'en', clientId: 'mowerbot_app_prod', clientKey: '830247f0-da96-5c21-8cf0-ca09299795f9' };

function rsaWrap(key: Buffer): string {
  const fill = Buffer.from([...randomBytes(128 - 3 - key.length)].map((b) => b || 1));
  let base = BigInt(`0x${Buffer.concat([Buffer.from([0, 2]), fill, Buffer.from([0]), key]).toString('hex')}`);
  let out = 1n;
  for (let e = RSA_E; e > 0n; e >>= 1n) { if (e & 1n) out = (out * base) % RSA_N; base = (base * base) % RSA_N; }
  return Buffer.from(out.toString(16).padStart(256, '0'), 'hex').toString('base64');
}

export function pack(business: Obj, now = Date.now()) {
  const plain = Buffer.from(JSON.stringify({ data: Buffer.from(JSON.stringify(business)).toString('base64'), ...KEY_DATA, platform: 2, timeStamp: Math.floor(now / 1000) }));
  const key = Buffer.from([...randomBytes(16)].map((b) => 0x41 + (b % 26)));
  const c = createCipheriv('aes-128-cbc', key, IV);
  return {
    d: Buffer.concat([c.update(plain), c.final()]).toString('base64'),
    h: createHash('md5').update(plain).digest('hex'),
    k: rsaWrap(key), p: '101', t: '0',
  };
}

export function unpack(j: Obj): Obj {
  if (!j || typeof j !== 'object' || !('r' in j)) return j;
  const d = createDecipheriv('aes-128-cbc', SESSION_KEY, IV);
  const outer = JSON.parse(Buffer.concat([d.update(Buffer.from(String(j.r), 'base64')), d.final()]).toString());
  return JSON.parse(Buffer.from(outer.data, 'base64').toString());
}

/* ---------- Login (Segways fælles kontosystem) ---------- */
export function signedHeaders(path: string, params: Record<string, string>, now = Date.now()): Record<string, string> {
  const base = { app_version: APP.version, os: APP.os, os_language: APP.lang, os_version: APP.osVersion, timestamp: String(now) };
  const all: Record<string, string> = { ...base, clientKey: APP.clientKey, url: path, ...params };
  const sign = createHash('sha256').update(Object.keys(all).sort().map((k) => `${k}=${all[k]}`).join('&')).digest('hex');
  return { ...base, clientId: APP.clientId, sign, 'content-type': 'application/json', 'user-agent': 'Segway_Mowerbot/4.02.0 (android)' };
}

export function withCheckcode(body: Obj, now = Date.now()): Obj {
  const b: Obj = { ...body, serviceTime: now, nonce: randomBytes(16).toString('hex') };
  return { ...b, checkcode: createHash('md5').update(JSON.stringify(b)).digest('hex').toUpperCase() };
}

/* ---------- Oversættelse af svar ---------- */
export const num = (v: unknown): number | null => {
  if (v == null || typeof v === 'boolean' || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n !== -99999 ? n : null;
};
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : []);
const xy = (points: unknown): number[][] => (Array.isArray(points) ? points : [])
  .map((p) => (Array.isArray(p) ? [num(p[0]), num(p[1])] : [null, null])).filter((p): p is number[] => p[0] != null && p[1] != null)
  .map((p) => p.map((n) => Math.round(n * 100) / 100));

export type Activity = 'docked' | 'charging' | 'idle' | 'mowing' | 'paused' | 'returning' | 'error' | 'editing' | 'unknown';
const STATES: Record<string, Activity> = {
  '0101': 'docked', '0102': 'charging', '0103': 'idle', '0202': 'editing', '0258': 'editing',
  '0210': 'mowing', '0212': 'mowing', '0211': 'paused', '0220': 'returning', '0301': 'error', '0302': 'error',
};

const ms = (v: unknown): number | null => { const n = num(v); return n == null || n <= 0 ? null : n > 1e11 ? n : n * 1000; };

// Positionen i meter i havens eget koordinatsystem. En "sidst kendt" position får aldrig et nyt tidspunkt.
export function parsePose(location: unknown) {
  const rows: Obj[] = [];
  const visit = (o: unknown) => { if (isObj(o)) { rows.push(o); ['data', 'location', 'position'].forEach((k) => visit(o[k])); } };
  visit(location);
  const kinds: [boolean, string, string, string, string][] = [
    [true, 'posture_x', 'posture_y', 'posture_theta', 'report_time'], [true, 'postureX', 'postureY', 'postureTheta', 'reportTime'],
    [false, 'last_posture_x', 'last_posture_y', 'last_posture_theta', 'last_report_time'],
  ];
  for (const [current, kx, ky, kt, ktime] of kinds) {
    for (const r of rows) {
      const x = num(r[kx]), y = num(r[ky]);
      if (x != null && y != null) return { x, y, heading: num(r[kt]), current, at: ms(r[ktime]) };
    }
  }
  return null;
}

export function parseStatus(index: Obj, location: unknown, coverage: unknown) {
  const code = String(index.vehicle_state || '');
  const errs = Array.isArray(index.error_data) ? index.error_data : [];
  const e = errs.find(isObj);
  const error = e ? String(e.title || e.content || e.desc || e.message || e.error_code || e.code || 'Fejl') : code === '0302' ? 'Klipperen er løftet' : null;
  const zones = list(coverage).map((z) => ({ id: num(z.partitionId), area: num(z.area), finished: num(z.finishedArea), pct: num(z.partitionPercentage) }));
  const area = zones.reduce((a, z) => a + (z.area || 0), 0), finished = zones.reduce((a, z) => a + (z.finished || 0), 0);
  const net = num(index.network_status);
  return {
    activity: (error ? 'error' : STATES[code] || 'unknown') as Activity, code, error,
    battery: num(index.soc), online: net == null ? null : net === 1, pose: parsePose(location),
    zones, area: Math.round(area), finished: Math.round(finished), pct: area > 0 ? Math.round((100 * finished) / area) : null,
  };
}

// Gamle H-modeller kan svare med id 0 i get-location, selv om map-list har det rigtige kort.
export function mapIds(location: unknown, maps: unknown) {
  const m = isObj(maps) ? maps : {};
  for (const r of [location, ...(Array.isArray(maps) ? maps : [maps, ...['list', 'maps', 'data'].flatMap((k) => list(m[k]))])]) {
    if (!isObj(r)) continue;
    const id = String(r.map_id ?? r.mapId ?? '').trim(), base = String(r.map_base_id ?? r.mapBaseId ?? '').trim();
    if (id && id !== '0' && base && base !== '0') return { id, base, rev: `${id}|${base}|${r.map_edit_time ?? r.edittime ?? r.editTime ?? ''}` };
  }
  return null;
}

export function parseMap(data: unknown) {
  let g: unknown = data;
  try { if (typeof g === 'string') g = JSON.parse(g); if (isObj(g) && 'map_detail' in g) g = typeof g.map_detail === 'string' ? JSON.parse(g.map_detail) : g.map_detail; } catch { return null; }
  if (!isObj(g) || !Array.isArray(g.sub_maps)) return null;
  let dock: { x: number; y: number } | null = null;
  const zones = list(g.sub_maps).map((s) => {
    let points: number[][] = [];
    for (const el of list(s.elements)) {
      if (el.type === 'BOUNDARY' && !points.length) points = xy(el.points);
      if (el.type === 'CHARGING_PILE' && !dock) { const [p] = xy([el.position]); if (p) dock = { x: p[0], y: p[1] }; }
    }
    return { id: num(s.id), name: String(s.name || ''), area: num(s.area), points };
  }).filter((z) => z.id != null && z.points.length > 2);
  if (!zones.length) return null;
  const shapes = (v: unknown, min: number) => list(v).map((o) => xy(o.points)).filter((p) => p.length >= min);
  return { zones, blocked: shapes(g.obstacles, 3), paths: shapes(g.tunnels, 2), dock };
}

// Næste planlagte klipning inden for en uge, som { days: 0 = i dag, min: minutter efter midnat }.
// Navimows ugedage er 1 = søndag … 7 = lørdag, og tiderne er kvarterer efter midnat.
export function nextMow(settings: unknown, today: number, nowMin: number) {
  if (!isObj(settings)) return null;
  const off = (v: unknown) => v != null && ['0', '00', 'false'].includes(String(v));
  if (off(settings.startPlan ?? settings.start_plan)) return null;
  const plan = list(settings.plan_v2 || settings.workPlanV2 || settings.plan);
  for (let days = 0; days <= 7; days++) {
    const day = ((today - 1 + days) % 7) + 1;
    const starts = plan.filter((p) => num(p.day) === day && p.open != null && !off(p.open))
      .flatMap((p) => (Array.isArray(p.period) ? p.period : []))
      .map((p) => num(Array.isArray(p) ? p[0] : isObj(p) ? p.start_time : null))
      .filter((s): s is number => s != null).map((s) => s * 15).filter((m) => days > 0 || m > nowMin);
    if (starts.length) return { days, min: Math.min(...starts) };
  }
  return null;
}

// Områder som hex: to bytes pr. id, mindste byte først
export const zoneHex = (ids: number[]) => ids.map((i) => [i & 255, (i >> 8) & 255].map((b) => b.toString(16).padStart(2, '0')).join('')).join('');

// Klippesporet: punkter [x, y] fra den igangværende klipning. Ny klipning = det klippede areal er faldet.
export type Trail = { points: number[][]; finished: number; at: number };
export function addToTrail(trail: Trail | null, s: ReturnType<typeof parseStatus>, now = Date.now()): Trail {
  let t: Trail = trail && Array.isArray(trail.points) ? trail : { points: [], finished: 0, at: 0 };
  if (s.activity !== 'mowing') return t;
  if (s.finished < t.finished - 5 || now - t.at > 3 * 86400000) t = { points: [], finished: 0, at: now };
  const p = s.pose, last = t.points[t.points.length - 1];
  const moved = p && p.current && (!last || Math.hypot(p.x - last[0], p.y - last[1]) >= 0.3);
  return { points: moved ? [...t.points, [Math.round(p.x * 100) / 100, Math.round(p.y * 100) / 100]].slice(-4000) : t.points, finished: s.finished, at: now };
}
