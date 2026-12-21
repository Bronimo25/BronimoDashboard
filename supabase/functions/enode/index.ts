// Xpeng G9 (og andre biler linket i Runes Enode-konto) via Enode-API'et.
// Hemmelighederne ligger som Edge Function secrets i Supabase og når aldrig browseren:
//   ENODE_CLIENT_ID, ENODE_CLIENT_SECRET, ENODE_API_URL (fx https://api.enode.com)
//   ENODE_TOKEN_URL (valgfri, "OAuth token URL" fra Enode-dashboardet; ellers gættes den ud fra API-URL'en)
// Kun brugere i allowed_users (samme login som dashboardet) får svar.
//
//   GET                                   -> { configured, vehicles: [Vehicle] }
//   POST { action:'charge', vehicle, start } -> starter/stopper opladning (Enode Action)
//   POST { action:'refresh', vehicle }       -> beder Enode hente friske data (refresh-hint)
//   GET ?action=stats&vehicle=&user=&resolution=HOUR|DAY&start=&end= -> Enodes ladestatistik (kWh pr. periode)
//   GET ?action=sessions&vehicle=&user=&start=&end=                  -> ladesessioner (start, slut, kWh)
//   GET ?action=smart&vehicle=&user=  -> { status, locations } (Enodes smart charging: plan/overvejelser + ladesteder)
//   POST { action:'policy', vehicle, enabled, deadline:'HH:MM', minimum } -> slår smart charging til/fra
//   POST { action:'home', user, latitude, longitude } -> opretter ladestedet "Hjem" (kræves for smart charging)
//   POST { action:'guard' } (+ header x-cron-key fra pg_cron hvert 5. min) -> prisgrænsen i xpeng_cap: stop over grænsen,
//        start igen under den. Bruger Halo25-laderen i Homey (tænd/sluk), ellers Enode (kun ved ladestedet "Hjem").
//        Kan også kaldes af dashboardet.
//
// Funktionen deployes med verify_jwt = false, fordi pg_cron ikke har et bruger-JWT: cron-kaldet godkendes med
// nøglen i xpeng_cron, alle andre kald med is_allowed_user() på brugerens token (som før).
import { createClient } from 'npm:@supabase/supabase-js@2';

const ALLOWED_ORIGINS = ['https://home.bronimo.dk', 'http://localhost:8000', 'http://localhost:8765'];
const CACHE_MS = 60 * 1000;

const ID = (Deno.env.get('ENODE_CLIENT_ID') || '').trim();
const SECRET = (Deno.env.get('ENODE_CLIENT_SECRET') || '').trim();
const API = (Deno.env.get('ENODE_API_URL') || 'https://api.enode.com').trim().replace(/\/+$/, '');
// Ældre konti: enode-api.<miljø>.enode.io -> oauth.<miljø>.enode.io. Nyere: api.enode.com -> oauth.enode.com
const ENV = (API.match(/enode-api\.([a-z0-9-]+)\.enode\.io/) || [])[1] || 'production';
const OAUTH = (Deno.env.get('ENODE_TOKEN_URL') || '').trim()
  || (/enode\.io/.test(API) ? `https://oauth.${ENV}.enode.io/oauth2/token` : 'https://oauth.enode.com/oauth2/token');

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

let token: { access: string; exp: number } | null = null;
let cache: { at: number; body: unknown } | null = null;

function cors(req: Request) {
  const origin = req.headers.get('origin') || '';
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    Vary: 'Origin',
  };
}

async function access(): Promise<string> {
  if (token && token.exp - 60000 > Date.now()) return token.access;
  const r = await fetch(OAUTH, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Basic ${btoa(`${ID}:${SECRET}`)}` },
    body: 'grant_type=client_credentials',
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) {
    if (r.status === 401 || r.status === 400) throw new Error('Enode afviste client id/secret');
    throw new Error(`Enode-login fejlede (${r.status})`);
  }
  token = { access: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
  return token.access;
}

async function api(path: string, init: RequestInit = {}) {
  const r = await fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${await access()}`, Accept: 'application/json', 'Content-Type': 'application/json' },
  });
  if (r.status === 401) { token = null; throw new Error('Enode afviste adgangen, prøv igen'); }
  const text = await r.text();
  let j: unknown = null; try { j = text ? JSON.parse(text) : null; } catch { /* tomt svar */ }
  if (!r.ok) {
    const msg = j && typeof j === 'object' ? ((j as { detail?: string; title?: string }).detail || (j as { title?: string }).title) : '';
    throw new Error(`Enode svarede ${r.status}${msg ? `: ${msg}` : ''}`);
  }
  return j;
}

// Alle biler på tværs af brugere i kontoen (GET /vehicles er pagineret med pagination.after)
async function vehicles() {
  const out: unknown[] = [];
  let after = '';
  for (let i = 0; i < 10; i++) {
    const j = await api(`/vehicles?pageSize=50${after ? `&after=${encodeURIComponent(after)}` : ''}`) as { data?: unknown[]; pagination?: { after?: string } } | unknown[];
    const list = Array.isArray(j) ? j : (j && j.data) || [];
    out.push(...list);
    after = Array.isArray(j) ? '' : (j && j.pagination && j.pagination.after) || '';
    if (!after || !list.length) break;
  }
  return out;
}

/* ---------- Prisvagt ---------- */
// Homeys tillægsformel, fx "{{([[price]]*1.25)+0.01+0.17}}": kun tal, regnetegn og parenteser tilladt
function costFn(expr: string) {
  const fallback = (p: number) => p * 1.25 + 0.18;
  const body = String(expr || '').replace(/[{}]/g, '').replace(/\[\[price\]\]/g, 'p');
  if (!/^[\dp.+\-*/()\s]+$/.test(body)) return fallback;
  // Lille regnemaskine (+ - * / og parenteser) i stedet for eval
  const calc = (p: number) => {
    const tk = body.match(/\d+(?:\.\d+)?|p|[()+\-*/]/g) || []; let i = 0;
    const atom = (): number => {
      const t = tk[i++];
      if (t === '(') { const v = sum(); i++; return v; }
      if (t === '-') return -atom();
      if (t === 'p') return p;
      const n = Number(t); if (!isFinite(n)) throw new Error('formel'); return n;
    };
    const prod = (): number => { let v = atom(); while (tk[i] === '*' || tk[i] === '/') { const o = tk[i++]; const b = atom(); v = o === '*' ? v * b : v / b; } return v; };
    const sum = (): number => { let v = prod(); while (tk[i] === '+' || tk[i] === '-') { const o = tk[i++]; const b = prod(); v = o === '+' ? v + b : v - b; } return v; };
    const v = sum(); if (i !== tk.length || !isFinite(v)) throw new Error('formel'); return v;
  };
  try { calc(1); return calc; } catch { return fallback; }
}
let spot: { at: number; area: string; rows: { t: number; mins: number; dkk: number }[] } | null = null;
async function spotNow(area: string): Promise<number | null> {
  if (!spot || spot.area !== area || Date.now() - spot.at > 30 * 60000) {
    const ymd = (d: Date) => d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Copenhagen' });
    const d0 = new Date(Date.now() - 86400000); const d2 = new Date(Date.now() + 2 * 86400000);
    const u = 'https://api.energidataservice.dk/dataset/DayAheadPrices?' + new URLSearchParams({
      start: ymd(d0), end: ymd(d2), filter: JSON.stringify({ PriceArea: [area] }), sort: 'TimeUTC asc', limit: '800',
    });
    const r = await fetch(u);
    if (!r.ok) throw new Error(`Energinet svarede ${r.status}`);
    const j = await r.json();
    const pts = (j.records || []).map((x: { TimeUTC: string; DayAheadPriceDKK: number }) => ({ t: new Date(`${x.TimeUTC}Z`).getTime(), dkk: Number(x.DayAheadPriceDKK) }))
      .filter((x: { t: number; dkk: number }) => isFinite(x.t) && isFinite(x.dkk));
    const step = pts.length > 1 ? Math.max(15, Math.min(60, Math.round((pts[1].t - pts[0].t) / 60000))) : 60;
    spot = { at: Date.now(), area, rows: pts.map((x: { t: number; dkk: number }) => ({ ...x, mins: step })) };
  }
  const now = Date.now();
  const p = spot.rows.find((x) => x.t <= now && now < x.t + x.mins * 60000);
  return p ? p.dkk / 1000 : null;
}
const metres = (a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) => {
  const R = 6371000, rad = Math.PI / 180;
  const dLa = (b.latitude - a.latitude) * rad, dLo = (b.longitude - a.longitude) * rad;
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};
type Veh = { id: string; userId: string; isReachable?: boolean; information?: { brand?: string }; location?: { latitude?: number; longitude?: number };
  chargeState?: { isPluggedIn?: boolean; isCharging?: boolean; isFullyCharged?: boolean; batteryLevel?: number; chargeLimit?: number };
  smartChargingPolicy?: { isEnabled?: boolean } };
// Halo25-laderen i Homey (via Homey-skyen med nøglen fra Vault): den ved med det samme, om bilen er sat i og lader,
// mens bilens egne data i Enode kan være mange minutter forsinkede. Findes den ikke, bruges Enode som før.
type Halo = { id: string; plugged: boolean; charging: boolean; on: boolean; kw: number; status: string };
let homey: { base: string; token: string } | null = null;
async function homeyApi(path: string, init: RequestInit = {}) {
  if (!homey) {
    const { data } = await admin.rpc('xpeng_homey_secrets');
    const row = Array.isArray(data) ? data[0] : data;
    if (!row || !row.token || !row.cloud_id) throw new Error('Homey er ikke sat op');
    homey = { base: `https://${String(row.cloud_id).trim()}.connect.athom.com`, token: String(row.token).trim() };
  }
  const r = await fetch(`${homey.base}${path}`, { ...init, headers: { Authorization: `Bearer ${homey.token}`, 'Content-Type': 'application/json' } });
  if (!r.ok) { if (r.status === 401) homey = null; throw new Error(`Homey svarede ${r.status}`); }
  const t = await r.text(); return t ? JSON.parse(t) : null;
}
async function halo(): Promise<Halo | null> {
  const devs = await homeyApi('/api/manager/devices/device/') as Record<string, { id: string; capabilitiesObj?: Record<string, { value: unknown }> }>;
  const d = Object.values(devs || {}).find((x) => x.capabilitiesObj && (x.capabilitiesObj.haloCarConnected || x.capabilitiesObj.measure_halo));
  if (!d) return null;
  const c = d.capabilitiesObj || {};
  const status = String((c.haloCarConnected && c.haloCarConnected.value) || '');
  const kw = Number((c.measure_halo && c.measure_halo.value) || 0);
  const plugged = /charg|connect|suspend|pause|finish|full|wait/i.test(status) && !/not|dis|available|unplug/i.test(status);
  const on = !(c.onoff && c.onoff.value === false);
  // Slukket lader lader ikke, selv om Homey stadig viser den sidste effekt (measure_halo opdateres ikke, når den er slukket)
  return { id: d.id, plugged: on && (plugged || kw > 0.5), charging: on && (kw > 0.5 || /^charging$/i.test(status)), on, kw, status };
}
const haloSet = (h: Halo, on: boolean) => homeyApi(`/api/manager/devices/device/${encodeURIComponent(h.id)}/capability/onoff`, { method: 'PUT', body: JSON.stringify({ value: on }) });

async function guard() {
  const { data: cap, error } = await admin.from('xpeng_cap').select('*').eq('id', 1).maybeSingle();
  if (error || !cap) throw new Error('Mangler tabellen xpeng_cap');
  const save = async (patch: Record<string, unknown>) => { await admin.from('xpeng_cap').update({ ...patch, last_tick: new Date().toISOString() }).eq('id', 1); return { ...cap, ...patch }; };
  // Laderen: Halo25 via Homey (sikker på "hjemme", da laderen står hjemme). Ellers bilen via Enode.
  let h: Halo | null = null;
  let homeyDown = false;
  try { h = await halo(); } catch (e) { homeyDown = true; console.warn('Homey:', (e as Error).message); }
  // Svarer Homey ikke, kan Halo25 stadig være slukket af vagten. Så huskes pausen (og "uanset pris"),
  // til Homey svarer igen og laderen kan tændes, også selv om bilen imens er forsøgt startet via Enode.
  const hold = homeyDown && !!cap.paused_by_guard;
  const done = { paused_by_guard: hold };
  const reset = { paused_by_guard: hold, override: hold && !!cap.override };
  let v: Veh | undefined;
  if (!h) {
    const list = (await vehicles()) as Veh[];
    v = list.find((x) => /xpeng/i.test((x.information && x.information.brand) || '')) || list[0];
    if (!v) return save({ last_status: 'Fandt hverken Halo25 i Homey eller bilen i Enode' });
  }
  const act = async (start: boolean, price: number | null = null) => {
    if (h) {
      await haloSet(h, start);
      // Laderen var allerede tændt: så blev pausen lavet via Enode, mens Homey var nede, og bilen skal også startes dér
      if (start && h.on && cap.paused_by_guard && !h.charging) {
        try {
          const list = (await vehicles()) as Veh[];
          const car = list.find((x) => /xpeng/i.test((x.information && x.information.brand) || '')) || list[0];
          if (car) await api(`/vehicles/${encodeURIComponent(car.id)}/charging`, { method: 'POST', body: JSON.stringify({ action: 'START' }) });
        } catch (e) { console.warn('Enode:', (e as Error).message); }
      }
    }
    else await api(`/vehicles/${encodeURIComponent(v!.id)}/charging`, { method: 'POST', body: JSON.stringify({ action: start ? 'START' : 'STOP' }) });
    cache = null;
    await admin.from('xpeng_guard_log').insert({ action: start ? 'START' : 'STOP', price, limit_kr: cap.limit_kr });
    return { last_action: start ? 'START' : 'STOP', last_action_at: new Date().toISOString() };
  };
  const cs = h ? { isPluggedIn: h.plugged || (!h.on && cap.paused_by_guard), isCharging: h.charging, isFullyCharged: false } : (v!.chargeState || {});
  const src = h ? 'Halo25' : 'Enode';
  // Slået fra: har vagten selv sat opladningen på pause, startes den igen
  if (!cap.enabled) {
    if (cap.paused_by_guard) return save({ ...(await act(true)), ...reset, last_status: 'Prisgrænsen er slået fra, laderen er tændt igen' });
    return save({ ...reset, last_status: 'Slået fra' });
  }
  if (!cs.isPluggedIn) {
    // Stikket er taget ud: tænd laderen igen, så den er klar næste gang
    if (cap.paused_by_guard && h) return save({ ...(await act(true)), ...reset, last_status: 'Bilen er ikke sat i (laderen er tændt igen)' });
    return save({ ...reset, last_status: `Bilen er ikke sat i (${src})` });
  }
  if (!h) {
    // Kun Enode: kun derhjemme, ladestedet "Hjem" inden for 300 m
    const locs = await api(`/users/${encodeURIComponent(v!.userId)}/locations`).catch(() => null) as { data?: { name?: string; latitude: number; longitude: number }[] } | { name?: string; latitude: number; longitude: number }[] | null;
    const arr = Array.isArray(locs) ? locs : (locs && locs.data) || [];
    const home = arr.find((l) => /hjem|home/i.test(l.name || '')) || arr[0];
    const loc = v!.location || {};
    if (!home) return save({ last_status: 'Mangler ladestedet Hjem: tryk "Bilen holder hjemme nu" på dashboardet' });
    if (loc.latitude != null && loc.longitude != null && metres(home, loc as { latitude: number; longitude: number }) > 300) return save({ last_status: 'Bilen er sat i ude: prisgrænsen gælder kun hjemme' });
  }
  const sp = await spotNow(cap.area);
  if (sp == null) return save({ last_status: 'Ingen spotpris lige nu' });
  const price = Math.round(costFn(cap.cost_expr)(sp) * 1000) / 1000;
  const over = price > Number(cap.limit_kr);
  const recent = cap.last_action_at && Date.now() - new Date(cap.last_action_at).getTime() < 10 * 60000;
  const smartOn = !h && !!(v!.smartChargingPolicy && v!.smartChargingPolicy.isEnabled);
  if (cap.override) {
    if (cap.paused_by_guard) return save({ ...(await act(true, price)), ...done, last_price: price, last_status: 'Lader uanset pris' });
    return save({ ...done, last_price: price, last_status: 'Lader uanset pris, til stikket tages ud' });
  }
  if (over) {
    if (cs.isCharging && !(recent && cap.last_action === 'STOP')) return save({ ...(await act(false, price)), paused_by_guard: true, last_price: price, last_status: `Over grænsen: opladningen er stoppet (${src})` });
    return save({ last_price: price, last_status: cs.isCharging ? 'Over grænsen: venter på at laderen stopper' : 'Over grænsen: holder pause' });
  }
  // Under grænsen: start igen, hvis det var os der stoppede (med smart opladning bestemmer Enode selv, hvornår der lades)
  if (cap.paused_by_guard && !cs.isCharging) {
    if (smartOn) return save({ ...done, last_price: price, last_status: 'Under grænsen: smart opladning bestemmer' });
    if (!(recent && cap.last_action === 'START')) return save({ ...(await act(true, price)), ...done, last_price: price, last_status: `Under grænsen: opladningen er startet igen (${src})` });
  }
  return save({ ...(cs.isCharging ? done : {}), last_price: price, last_status: cs.isCharging ? `Under grænsen: lader (${src})` : `Under grænsen (${src})` });
}

const okId = (s: unknown) => typeof s === 'string' && /^[A-Za-z0-9-]{6,64}$/.test(s);

Deno.serve(async (req) => {
  const headers = { ...cors(req), 'Content-Type': 'application/json' };
  if (req.method === 'OPTIONS') return new Response('ok', { headers });
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });

  // pg_cron (prisvagten) med nøglen fra xpeng_cron
  const cronKey = req.headers.get('x-cron-key');
  if (cronKey) {
    const { data: k } = await admin.from('xpeng_cron').select('key').eq('id', 1).maybeSingle();
    if (!k || !k.key || k.key !== cronKey) return reply({ error: 'Ingen adgang' }, 403);
    if (!ID || !SECRET) return reply({ configured: false });
    try { return reply(await guard()); } catch (e) { await admin.from('xpeng_cap').update({ last_tick: new Date().toISOString(), last_status: `Fejl: ${(e as Error).message}` }).eq('id', 1); return reply({ error: (e as Error).message }, 502); }
  }

  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') || '' } },
  });
  const { data: allowed, error: authErr } = await sb.rpc('is_allowed_user');
  if (authErr || allowed !== true) return reply({ error: 'Ingen adgang' }, 403);

  if (!ID || !SECRET) return reply({ configured: false, vehicles: [] });

  const url = new URL(req.url);
  try {
    if (req.method === 'POST') {
      const body = await req.json().catch(() => ({}));
      if (body.action === 'home') {
        const la = Number(body.latitude), lo = Number(body.longitude);
        if (!okId(body.user) || !Number.isFinite(la) || !Number.isFinite(lo) || Math.abs(la) > 90 || Math.abs(lo) > 180) return reply({ error: 'Ugyldig placering' }, 400);
        const loc = await api(`/users/${encodeURIComponent(body.user)}/locations`, { method: 'POST', body: JSON.stringify({ name: 'Hjem', latitude: la, longitude: lo, timezoneName: 'Europe/Copenhagen' }) });
        cache = null;
        return reply({ ok: true, location: loc });
      }
      if (body.action === 'guard') return reply(await guard());
      if (!okId(body.vehicle)) return reply({ error: 'Ukendt bil' }, 400);
      const v = encodeURIComponent(body.vehicle);
      if (body.action === 'policy') {
        const p: Record<string, unknown> = { isEnabled: !!body.enabled };
        if (body.deadline != null) {
          if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(body.deadline))) return reply({ error: 'Ugyldigt klokkeslæt' }, 400);
          p.deadline = String(body.deadline);
        }
        if (body.minimum != null) {
          const m = Number(body.minimum);
          if (!Number.isInteger(m) || m < 0 || m > 100) return reply({ error: 'Minimum skal være 0–100 %' }, 400);
          p.minimumChargeLimit = m;
        }
        const res = await api(`/vehicles/${v}/smart-charging-policy`, { method: 'PUT', body: JSON.stringify(p) });
        cache = null;
        return reply({ ok: true, policy: res });
      }
      if (body.action === 'charge') {
        const res = await api(`/vehicles/${v}/charging`, { method: 'POST', body: JSON.stringify({ action: body.start ? 'START' : 'STOP' }) });
        cache = null;
        return reply({ ok: true, action: res });
      }
      if (body.action === 'refresh') {
        await api(`/vehicles/${v}/refresh-hint`, { method: 'POST' });
        cache = null;
        return reply({ ok: true });
      }
      return reply({ error: 'Ukendt handling' }, 400);
    }
    const action = url.searchParams.get('action');
    if (action === 'stats' || action === 'sessions') {
      const veh = url.searchParams.get('vehicle'); const user = url.searchParams.get('user');
      if (!okId(veh) || !okId(user)) return reply({ error: 'Ukendt bil' }, 400);
      const iso = (k: string) => { const d = new Date(url.searchParams.get(k) || ''); return isNaN(d.getTime()) ? null : d.toISOString(); };
      const start = iso('start'); const end = iso('end') || new Date().toISOString();
      if (!start) return reply({ error: 'Mangler startdato' }, 400);
      const q = new URLSearchParams({ type: 'vehicle', id: veh as string, startDate: start, endDate: end });
      if (action === 'stats') {
        const res = url.searchParams.get('resolution') || 'DAY';
        if (!['HOUR', 'DAY', 'WEEK', 'MONTH'].includes(res)) return reply({ error: 'Ukendt opløsning' }, 400);
        q.set('resolution', res);
        return reply({ stats: await api(`/users/${encodeURIComponent(user as string)}/statistics/charging?${q}`) });
      }
      return reply({ sessions: await api(`/users/${encodeURIComponent(user as string)}/statistics/charging/sessions?${q}`) });
    }
    if (action === 'smart') {
      const veh = url.searchParams.get('vehicle'); const user = url.searchParams.get('user');
      if (!okId(veh) || !okId(user)) return reply({ error: 'Ukendt bil' }, 400);
      const [status, locations] = await Promise.all([
        api(`/vehicles/${encodeURIComponent(veh as string)}/smart-charging-status`).catch((e) => ({ error: (e as Error).message })),
        api(`/users/${encodeURIComponent(user as string)}/locations`).catch(() => null),
      ]);
      const locs = Array.isArray(locations) ? locations : (locations && (locations as { data?: unknown[] }).data) || [];
      return reply({ status, locations: locs });
    }
    if (cache && Date.now() - cache.at < CACHE_MS) return reply(cache.body);
    const body = { configured: true, env: ENV, vehicles: await vehicles() };
    cache = { at: Date.now(), body };
    return reply(body);
  } catch (e) {
    return reply({ configured: true, error: (e as Error).message }, 502);
  }
});
