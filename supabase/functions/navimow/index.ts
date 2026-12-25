// Robotklipperen (Navimow H1500E) via Navimow-appens sky: status, position, havekort og styring.
// Protokollen står i protocol.ts. Den er uofficiel og kan holde op med at virke, hvis Navimow ændrer appen.
// Email og adgangskode indtastes på dashboardet (⚙️). Adgangskoden bruges kun til login og gemmes ikke; det gør
// kun login-nøglen, krypteret i Supabase Vault (navimow_set_session). Den sendes aldrig til browseren.
//
//   GET  ?rev=<kortets rev>   -> { configured, name, …status, next, trail, rev, map? }  (map kun hvis rev er ny)
//   GET  ?action=status       -> { configured, email }
//   POST { action:'save', email, password, serial? } -> logger ind, finder klipperen og gemmer login-nøglen
//   POST { action:'clear' }                          -> sletter login og kort
//   POST { action:'start', zones?: number[] } | { action:'pause' | 'resume' | 'dock' }
//   POST {} + header x-cron-key -> pg_cron hvert minut: følger klippesporet, mens klipperen kører
//
// Deployes med verify_jwt = false: cron-kaldet godkendes med nøglen i navimow_cron, alle andre med is_allowed_user().
import { createClient } from 'npm:@supabase/supabase-js@2';
import { addToTrail, APP, mapIds, nextMow, pack, parseMap, parseStatus, signedHeaders, unpack, withCheckcode, zoneHex } from './protocol.ts';

type Obj = Record<string, unknown>;
type Session = { deviceId: string; access: string; refresh: string; uuid: string; region: string; uid: string; email: string; sn: string; type: number; name: string };

const ALLOWED_ORIGINS = ['https://home.bronimo.dk', 'http://localhost:8000', 'http://localhost:8765'];
const PASSPORT = 'https://api-passport-fra.willand.com'; // europæiske konti
const HOST = 'https://navimow-fra.ninebot.com';
const H1500_TYPE = 20000002;
const AUTH_CODES = new Set([90015, 90016, 401900, 401901, 401902, 401903, 401905, 1005]);
const ACTIVE = new Set(['mowing', 'returning']);
const FRESH_ACTIVE = 8000, FRESH_IDLE = 60000, FRESH_SLOW = 10 * 60000;
const RELOGIN = 'Navimow har logget dashboardet ud. Log ind igen under ⚙️';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

function cors(req: Request) {
  const origin = req.headers.get('origin') || '';
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', Vary: 'Origin',
  };
}
const mask = (email: string) => email.replace(/^(.{2}).*(@.*)$/, '$1•••$2');

/* ---------- Gemt login og data ---------- */
async function loadSession(): Promise<Session | null> {
  const { data, error } = await admin.rpc('navimow_get_session');
  if (error) throw new Error('Kunne ikke læse Navimow-opsætningen');
  return data ? JSON.parse(data) : null;
}
async function saveSession(s: Session | null) {
  const { error } = await admin.rpc('navimow_set_session', { p_session: s ? JSON.stringify(s) : null });
  if (error) throw new Error('Kunne ikke gemme Navimow-opsætningen');
}
async function getData(key: string): Promise<{ data: any; at: number } | null> {
  const { data, error } = await admin.from('navimow_data').select('data, updated_at').eq('key', key).maybeSingle();
  if (error) throw new Error('Kunne ikke læse klipperens data');
  return data ? { data: data.data, at: new Date(data.updated_at).getTime() } : null;
}
async function putData(key: string, value: unknown) {
  const { error } = await admin.from('navimow_data').upsert({ key, data: value, updated_at: new Date().toISOString() });
  if (error) throw new Error('Kunne ikke gemme klipperens data');
}

/* ---------- Navimow ---------- */
class AuthError extends Error {}

async function passport(path: string, params: Record<string, string>, method: 'GET' | 'POST'): Promise<Obj> {
  const r = await fetch(`${PASSPORT}${path}${method === 'GET' ? `?${new URLSearchParams(params)}` : ''}`, {
    method, headers: signedHeaders(path, params), body: method === 'POST' ? JSON.stringify(params) : undefined, signal: AbortSignal.timeout(15000),
  });
  const j = await r.json().catch(() => null);
  if (!j) throw new Error(`Navimows login svarede ${r.status}`);
  return j;
}
const tokens = (d: Obj, old: Partial<Session>) => ({
  access: String(d.access_token || ''), refresh: String(d.refresh_token || old.refresh || ''), uuid: String(d.uuid || old.uuid || ''), region: String(d.region || old.region || 'fra'),
});

async function send(path: string, body: Obj): Promise<Obj> {
  const r = await fetch(`${HOST}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'text/html', 'ninebot-version': '1' }, body: JSON.stringify(pack(body)), signal: AbortSignal.timeout(20000),
  });
  const j = await r.json().catch(() => null);
  if (!j) throw new Error(`Navimow svarede ${r.status}`);
  return unpack(j) || {};
}
const common = (s: Session, access: string) => ({
  manufacturer: 'samsung_samsung_SM-G930F', systemVersion: APP.osVersion, platform: 'and', uid: s.uid, device_id: s.deviceId,
  client_ver: APP.version, language: APP.lang, access_token: access,
});

// Registrerer dashboardet hos Navimow og finder brugerens id
async function mowerLogin(s: Session) {
  const body = { uuid: s.uuid, token: s.access, refresh_token: s.refresh, region: s.region, ...common({ ...s, uid: '' }, '') };
  for (const b of [body, withCheckcode(body)]) {
    const uid = ((await send('/user/user/login', b)).data as Obj | null)?.uid;
    if (uid) { s.uid = String(uid); return; }
  }
  // Konti, der kun har fået klipperen delt, har deres id i listen over klippere
  const l = (await send('/vehicle/vehicle/auth-list', body)).data as any;
  const uid = (Array.isArray(l) ? l : l?.list || [])[0]?.auth_uid;
  if (!uid) throw new AuthError('Navimow godkendte ikke kontoen');
  s.uid = String(uid);
}

async function renew(s: Session) {
  // Et andet kald kan lige have fornyet nøglen: brug i så fald den
  const saved = await loadSession();
  if (saved && saved.deviceId === s.deviceId && saved.access !== s.access) { Object.assign(s, saved); return; }
  const j = await passport('/v3/user/refresh', { access_token: s.access, refresh_token: s.refresh, device: 'ANDROID' }, 'POST');
  if (String(j.resultCode) !== '90000') throw new AuthError(RELOGIN);
  Object.assign(s, tokens((j.data || {}) as Obj, s));
  await mowerLogin(s);
  await saveSession(s);
}

async function call(s: Session, path: string, extra: Obj = {}, retry = true): Promise<any> {
  const j = await send(path, { ...common(s, s.access), ...extra });
  if (Number(j.code) === 1) return j.data;
  if (AUTH_CODES.has(Number(j.code))) {
    if (!retry) throw new AuthError(RELOGIN);
    await renew(s);
    return call(s, path, extra, false);
  }
  throw new Error(`Navimow afviste kaldet${j.desc ? `: ${j.desc}` : ` (${j.code})`}`);
}

async function login(email: string, password: string, serial: string): Promise<Session> {
  const region = await passport('/v3/region', { account: email, device: 'ANDROID' }, 'GET');
  if (String(region.resultCode) === '00002') throw new Error('Kontoen findes ikke hos Navimow i Europa');
  const where = String((region.data as Obj | null)?.region || 'fra').toLowerCase();
  if (!['fra', 'eu'].includes(where)) throw new Error('Kontoen er ikke oprettet i Europa, og det understøttes ikke'); // send aldrig koden til den forkerte region
  const j = await passport('/v3/user/login', { username: email, password, device: 'ANDROID' }, 'POST');
  if (String(j.resultCode) !== '90000') throw new Error('Forkert email eller adgangskode til Navimow');
  const old = await loadSession().catch(() => null);
  const s: Session = { deviceId: old?.deviceId || crypto.randomUUID().replaceAll('-', ''), uid: '', email, sn: '', type: H1500_TYPE, name: 'Robotklipper', ...tokens((j.data || {}) as Obj, {}) };
  await mowerLogin(s);
  const l = await call(s, '/vehicle/vehicle/auth-list', {}, false);
  const all: Obj[] = Array.isArray(l) ? l : l?.list || [];
  const v = serial ? all.find((x) => String(x.vehicle_sn) === serial) : all[0];
  if (!v && !serial) throw new Error('Login virker, men kontoen har ingen klipper. Del klipperen med kontoen i Navimow-appen, eller skriv serienummeret');
  s.sn = String(v?.vehicle_sn || serial);
  const idx: Obj = v ? {} : (await call(s, '/vehicle/vehicle/index2', { vehicle_sn: s.sn }, false)) || {}; // fejler ved forkert serienummer
  s.type = Number(v?.vehicle_type || idx.vehicle_type) || H1500_TYPE;
  s.name = String(v?.selfDefinedName || v?.vehicle_name || 'Robotklipper');
  return s;
}

function localNow() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Copenhagen', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { day: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) + 1, min: Number(p.hour) * 60 + Number(p.minute) };
}

// Status fra Navimow, højst så ofte som nødvendigt. Alle skærme deler det, der er gemt i navimow_data.
async function refresh(s: Session, force = false) {
  const saved = await getData('state');
  if (!force && saved && Date.now() - saved.at < (ACTIVE.has(saved.data.activity) ? FRESH_ACTIVE : FRESH_IDLE)) return { ...saved.data, at: saved.at };
  const sn = { vehicle_sn: s.sn };
  const index = (await call(s, '/vehicle/vehicle/index2', sn)) || {}; // først, så et udløbet login kun fornyes én gang
  const [location, coverage] = await Promise.all([
    call(s, '/vehicle/vehicle/get-location', { ...sn, vehicle_type: s.type, need_precise_location: 2 }),
    call(s, '/vehicle/trail/get-path-info-time', sn).catch(() => []),
  ]);
  const status = parseStatus(index, location, coverage);
  const slow = await getData('slow');
  if (!slow || Date.now() - slow.at > FRESH_SLOW) {
    const settings = await call(s, '/vehicle/vehicle/set-list', sn).catch(() => null);
    await loadMap(s, location).catch((e) => console.warn('navimow kort:', (e as Error).message));
    await putData('slow', { plan: settings && { startPlan: settings.startPlan ?? settings.start_plan, plan_v2: settings.plan_v2 || settings.workPlanV2 || settings.plan } });
  }
  if (status.activity === 'mowing') {
    const t = await getData('trail');
    await putData('trail', addToTrail(t && t.data, status));
  }
  await putData('state', status);
  return { ...status, at: Date.now() };
}

async function loadMap(s: Session, location: unknown) {
  const ids = mapIds(location, await call(s, '/map/index/map-list', { vehicle_sn: s.sn }));
  if (!ids) return;
  const old = await getData('map');
  if (old && old.data.rev === ids.rev) return;
  const map = parseMap(await call(s, '/map/index/map-detail', { vehicle_sn: s.sn, map_id: ids.id, map_base_id: ids.base }));
  if (map) await putData('map', { rev: ids.rev, ...map });
}

async function answer(s: Session, rev: string | null, force = false) {
  const status = await refresh(s, force);
  const [map, trail, slow] = await Promise.all([getData('map'), getData('trail'), getData('slow')]);
  const { day, min } = localNow();
  return {
    configured: true, name: s.name, ...status, next: nextMow(slow?.data.plan, day, min), trail: trail?.data.points || [],
    rev: map?.data.rev || null, ...(map && map.data.rev !== rev ? { map: map.data } : {}),
  };
}

async function command(s: Session, body: Obj) {
  const behavior = { pause: 1, dock: 2, resume: 3 }[String(body.action)];
  if (behavior) {
    await call(s, '/vehicle/set/send', { vehicle_sn: s.sn, cmdCode: 'c:behavior', type: String(behavior), data: { type: behavior } });
  } else {
    const known: number[] = ((await getData('map'))?.data.zones || []).map((z: { id: number }) => z.id);
    if (!known.length) throw new Error('Kortet er ikke hentet endnu, så klipperen kan ikke startes herfra');
    const wanted = Array.isArray(body.zones) ? body.zones.map(Number) : [];
    if (wanted.some((z) => !known.includes(z))) throw new Error('Ukendt område');
    const now = parseStatus((await call(s, '/vehicle/vehicle/index2', { vehicle_sn: s.sn })) || {}, null, null);
    if (ACTIVE.has(now.activity) || now.activity === 'paused' || now.activity === 'error') throw new Error('Klipperen kan ikke starte en ny klipning lige nu');
    // 0x21: ny klipning, klipperen vælger selv rækkefølgen (H1500E kan ikke få en bestemt)
    await call(s, '/vehicle/set/send', { vehicle_sn: s.sn, cmdCode: 's:mower', data: { partitionSetup: 0x21, partitionIds: zoneHex(wanted.length ? wanted : known) } });
  }
}

Deno.serve(async (req) => {
  const headers = { ...cors(req), 'Content-Type': 'application/json' };
  if (req.method === 'OPTIONS') return new Response('ok', { headers });
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });

  const cronKey = req.headers.get('x-cron-key');
  if (cronKey) {
    const { data: k } = await admin.from('navimow_cron').select('key').eq('id', 1).maybeSingle();
    if (!k || !k.key || k.key !== cronKey) return reply({ error: 'Ingen adgang' }, 403);
    try {
      const s = await loadSession();
      if (!s) return reply({ skipped: 'ikke sat op' });
      const saved = await getData('state');
      // Holder klipperen stille, er det nok at kigge hvert 10. minut
      if (saved && !ACTIVE.has(saved.data.activity) && Date.now() - saved.at < FRESH_SLOW - 5000) return reply({ skipped: 'holder stille' });
      return reply({ activity: (await refresh(s)).activity });
    } catch (e) { return reply({ error: (e as Error).message }, 502); }
  }

  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') || '' } } });
  const { data: allowed, error: authErr } = await sb.rpc('is_allowed_user');
  if (authErr || allowed !== true) return reply({ error: 'Ingen adgang' }, 403);

  const url = new URL(req.url);
  try {
    if (req.method === 'POST') {
      const body = await req.json().catch(() => ({}));
      if (body.action === 'clear' || body.action === 'save') {
        let s: Session | null = null;
        if (body.action === 'save') {
          const email = String(body.email || '').trim(), password = String(body.password || '');
          if (!email || !password) return reply({ error: 'Udfyld email og adgangskode' }, 400);
          s = await login(email, password, String(body.serial || '').trim());
        }
        await saveSession(s);
        const { error } = await admin.from('navimow_data').delete().neq('key', '');
        if (error) throw new Error('Kunne ikke rydde klipperens gamle data');
        return reply(s ? { email: mask(s.email), ...(await answer(s, null, true)) } : { configured: false });
      }
      if (!['start', 'pause', 'resume', 'dock'].includes(body.action)) return reply({ error: 'Ukendt handling' }, 400);
      const s = await loadSession();
      if (!s) return reply({ error: 'Navimow er ikke sat op' }, 400);
      await command(s, body);
      return reply({ ok: true });
    }
    const s = await loadSession();
    if (!s) return reply({ configured: false });
    if (url.searchParams.get('action') === 'status') return reply({ configured: true, email: mask(s.email) });
    return reply(await answer(s, url.searchParams.get('rev'), url.searchParams.get('fresh') === '1'));
  } catch (e) {
    return reply({ error: (e as Error).message, relogin: e instanceof AuthError }, 502);
  }
});
