// Pool-varmepumpen (Swim & Fun inverter, serienummer LG…) via Fluidra Pool-skyen (EMEA).
// Fluidra har intet officielt API: login og registre er de samme som i Fluidra Pool-appen og
// følger Home Assistant-integrationen foXaCe/Fluidra-pool ("LG Eco Elyo"-profilen).
// Email og adgangskode indtastes på dashboardet (⚙️) og gemmes krypteret i Supabase Vault via
// fluidra_set_credentials(). Adgangskoden sendes aldrig tilbage til browseren.
// Kun brugere i allowed_users (samme login som dashboardet) får svar.
//
//   GET                      -> { configured, devices: [{ id, name, family, online, heatpump?, raw }] }
//   GET  ?action=status      -> { configured, email }
//   POST { action:'save', email, password }            -> tester login og gemmer
//   POST { action:'clear' }                            -> sletter oplysningerne
//   POST { action:'set', device, what, value }         -> what: 'on' (bool) | 'preset' (0–6) | 'target' (°C)
//   POST { action:'tick' } + header x-cron-key         -> pg_cron hvert 5. min: tidsplanen i fluidra_schedule
//
// Funktionen deployes med verify_jwt = false, fordi pg_cron ikke har et bruger-JWT: cron-kaldet
// godkendes med nøglen i fluidra_cron, alle andre kald med is_allowed_user() på brugerens token.
import { createClient } from 'npm:@supabase/supabase-js@2';

const ALLOWED_ORIGINS = ['https://home.bronimo.dk', 'http://localhost:8000', 'http://localhost:8765'];
const API = 'https://api.fluidra-emea.com';
const COGNITO = 'https://cognito-idp.eu-west-1.amazonaws.com/';
const CLIENT_ID = 'g3njunelkcbtefosqm9bdhhq1'; // Fluidra Pool-appens offentlige Cognito-klient
const UA = 'com.fluidra.iaqualinkplus/1741857021 (Linux; U; Android 14; da_DK; Build/UQ1A.240205.004)';
const CACHE_MS = 60 * 1000;

// LG-varmepumper (Eco Elyo-familien): registre og værdier
const LG = { on: 13, preset: 14, target: 15, water: 19 };
const PRESETS = ['smart_heat', 'smart_cool', 'smart_auto', 'boost_heat', 'silence_heat', 'boost_cool', 'silence_cool'];

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

let session: { key: string; access: string; refresh: string; exp: number } | null = null;
let cache: { at: number; body: string } | null = null;

function cors(req: Request) {
  const origin = req.headers.get('origin') || '';
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    Vary: 'Origin',
  };
}

const mask = (email: string) => email.replace(/^(.{2}).*(@.*)$/, '$1•••$2');

async function credentials(): Promise<{ email: string; pass: string } | null> {
  const { data, error } = await admin.rpc('fluidra_get_credentials');
  if (error) throw new Error('Kunne ikke læse Fluidra-opsætningen');
  const row = Array.isArray(data) ? data[0] : data;
  if (row && row.email && row.password) return { email: row.email, pass: row.password };
  return null;
}

async function cognito(target: string, body: unknown) {
  const r = await fetch(COGNITO, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-amz-json-1.1',
      'X-Amz-Target': `AWSCognitoIdentityProviderService.${target}`,
      'User-Agent': UA,
    },
    body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const type = String(j.__type || '').split('#').pop();
    if (type === 'NotAuthorizedException' || type === 'UserNotFoundException') throw new Error('Forkert email eller adgangskode til Fluidra');
    throw new Error(`Fluidra-login fejlede (${type || r.status})`);
  }
  return j;
}

async function login(c: { email: string; pass: string }) {
  const key = `${c.email}:${c.pass.length}:${c.pass.slice(-3)}`;
  const now = Date.now();
  if (session && session.key === key && session.exp - 60000 > now) return session.access;
  if (session && session.key === key && session.refresh) {
    try {
      const j = await cognito('InitiateAuth', { AuthFlow: 'REFRESH_TOKEN_AUTH', ClientId: CLIENT_ID, AuthParameters: { REFRESH_TOKEN: session.refresh } });
      const a = j.AuthenticationResult;
      if (a && a.AccessToken) {
        session = { key, access: a.AccessToken, refresh: a.RefreshToken || session.refresh, exp: now + (a.ExpiresIn || 3600) * 1000 };
        return session.access;
      }
    } catch { /* fuldt login nedenfor */ }
  }
  const j = await cognito('InitiateAuth', { AuthFlow: 'USER_PASSWORD_AUTH', ClientId: CLIENT_ID, AuthParameters: { USERNAME: c.email, PASSWORD: c.pass } });
  const a = j.AuthenticationResult;
  if (!a || !a.AccessToken) {
    if (j.ChallengeName) throw new Error('Fluidra-kontoen kræver to-trins-login, det understøttes ikke endnu');
    throw new Error('Fluidra-login gav intet svar');
  }
  session = { key, access: a.AccessToken, refresh: a.RefreshToken || '', exp: now + (a.ExpiresIn || 3600) * 1000 };
  return session.access;
}

async function api(token: string, path: string, init: RequestInit = {}) {
  const r = await fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': UA },
  });
  if (r.status === 401 || r.status === 403) { session = null; throw new Error('Fluidra afviste adgangen, prøv igen'); }
  if (!r.ok) throw new Error(`Fluidra svarede ${r.status}`);
  return r.json().catch(() => null);
}

type Comp = { id: number; reportedValue?: unknown; desiredValue?: unknown; ts?: unknown };

function parseComps(data: unknown): Record<string, Comp> {
  const out: Record<string, Comp> = {};
  const list = Array.isArray(data) ? data : data && Array.isArray((data as { components?: unknown }).components)
    ? (data as { components: unknown[] }).components : null;
  if (list) {
    for (const c of list as Comp[]) if (c && c.id != null) out[String(c.id)] = { id: Number(c.id), reportedValue: c.reportedValue, desiredValue: c.desiredValue, ts: c.ts };
  } else if (data && typeof data === 'object') {
    for (const [k, v] of Object.entries(data as Record<string, Comp>)) if (/^\d+$/.test(k) && v && typeof v === 'object') out[k] = { id: Number(k), reportedValue: v.reportedValue, desiredValue: v.desiredValue, ts: v.ts };
  }
  return out;
}

const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v)) ? Number(v) : null);
const tenths = (v: unknown) => { const n = num(v); return n == null ? null : n / 10; };
const isHeatPump = (d: { id: string; family: string; name: string }) => /^LG/i.test(d.id) || /heat|elyo|varme|bomba|pompe|inverter/i.test(`${d.family} ${d.name}`);

function decodeLg(comps: Record<string, Comp>) {
  const rv = (n: number) => comps[String(n)]?.reportedValue;
  const dv = (n: number) => comps[String(n)]?.desiredValue;
  const preset = num(rv(LG.preset));
  const desiredPreset = num(dv(LG.preset));
  return {
    profile: 'lg',
    on: num(rv(LG.on)) == null ? null : num(rv(LG.on)) === 1,
    desiredOn: num(dv(LG.on)) == null ? null : num(dv(LG.on)) === 1,
    preset: preset != null ? PRESETS[preset] || `ukendt_${preset}` : null,
    presetValue: preset,
    desiredPresetValue: desiredPreset,
    target: tenths(rv(LG.target)),
    desiredTarget: tenths(dv(LG.target)),
    water: tenths(rv(LG.water)),
  };
}

async function writeComp(token: string, id: string, comp: number, value: number) {
  return api(token, `/generic/devices/${encodeURIComponent(id)}/components/${comp}?deviceType=connected`, {
    method: 'PUT', body: JSON.stringify({ desiredValue: value }),
  });
}

// Klokken i Danmark lige nu: dato (YYYY-MM-DD), ISO-ugedag (1–7) og minutter efter midnat
function localNow(at = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Copenhagen', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23',
  }).formatToParts(at).map((p) => [p.type, p.value]));
  const wd = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(parts.weekday) + 1;
  return { date: `${parts.year}-${parts.month}-${parts.day}`, wd, min: Number(parts.hour) * 60 + Number(parts.minute) };
}
const toMin = (t: string) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };
const WINDOW = 30; // minutter: et skifte udføres kun lige efter tidspunktet, så en ny regel ikke fyrer for sent

// pg_cron: tænd/sluk ved tidsplanens skift. Manuelle ændringer får lov at stå til næste skifte.
async function tick() {
  const creds = await credentials();
  if (!creds) return { skipped: 'ikke sat op' };
  const { data: rules, error } = await admin.from('fluidra_schedule').select('*').eq('enabled', true);
  if (error) throw new Error('Kunne ikke læse tidsplanen');
  const now = localNow();
  const prevWd = now.wd === 1 ? 7 : now.wd - 1;
  const due: { id: string; kind: 'start' | 'stop'; target: number | null }[] = [];
  for (const r of rules || []) {
    const days: number[] = r.days || [];
    const s = toMin(r.start_time), e = toMin(r.stop_time);
    const inWin = (t: number) => now.min >= t && now.min < t + WINDOW;
    if (days.includes(now.wd) && inWin(s) && r.last_start !== now.date) due.push({ id: r.id, kind: 'start', target: r.target == null ? null : Number(r.target) });
    // Slut før start = slukker næste dag (fx 22:00–06:00)
    const stopDay = e > s ? days.includes(now.wd) : days.includes(prevWd);
    if (stopDay && inWin(e) && r.last_stop !== now.date) due.push({ id: r.id, kind: 'stop', target: null });
  }
  if (!due.length) return { done: [] };
  const token = await login(creds);
  const devs = (await devices(token)) as { id: string; heatpump: unknown }[];
  const hp = devs.find((d) => d.heatpump);
  if (!hp) return { skipped: 'ingen varmepumpe' };
  const done: string[] = [];
  for (const d of due) {
    if (d.kind === 'start') {
      if (d.target != null && d.target >= 10 && d.target <= 40) await writeComp(token, hp.id, LG.target, Math.round(d.target * 10));
      await writeComp(token, hp.id, LG.on, 1);
      await admin.from('fluidra_schedule').update({ last_start: now.date }).eq('id', d.id);
    } else {
      await writeComp(token, hp.id, LG.on, 0);
      await admin.from('fluidra_schedule').update({ last_stop: now.date }).eq('id', d.id);
    }
    done.push(d.kind);
  }
  cache = null;
  return { done };
}

async function devices(token: string) {
  const pools = await api(token, '/generic/users/me/pools');
  const poolList: { id: string; name?: string }[] = Array.isArray(pools) ? pools : (pools && pools.pools) || [];
  const out: unknown[] = [];
  for (const p of poolList) {
    if (!p || !p.id) continue;
    const tree = await api(token, `/generic/devices?poolId=${encodeURIComponent(p.id)}&format=tree`);
    const list: Record<string, unknown>[] = Array.isArray(tree) ? tree : (tree && tree.devices) || [];
    const flat: Record<string, unknown>[] = [];
    for (const d of list) {
      flat.push(d);
      if (Array.isArray(d.devices)) flat.push(...(d.devices as Record<string, unknown>[]));
    }
    for (const d of flat) {
      const info = (d.info || {}) as Record<string, unknown>;
      const dev = { id: String(d.id || ''), name: String(info.name || d.id || ''), family: String(info.family || ''), type: String(d.type || '') };
      if (!dev.id) continue;
      let comps: Record<string, Comp> = {};
      try { comps = parseComps(await api(token, `/generic/devices/${encodeURIComponent(dev.id)}/components?deviceType=connected&details=true`)); } catch { /* vises som offline */ }
      out.push({
        ...dev,
        pool: p.name || p.id,
        online: dev.type === 'connected' ? true : dev.type === 'disconnected' ? false : null,
        heatpump: isHeatPump(dev) ? decodeLg(comps) : null,
        raw: Object.fromEntries(Object.entries(comps).map(([k, c]) => [k, { r: c.reportedValue, d: c.desiredValue }])),
      });
    }
  }
  return out;
}

Deno.serve(async (req) => {
  const headers = { ...cors(req), 'Content-Type': 'application/json' };
  if (req.method === 'OPTIONS') return new Response('ok', { headers });
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });

  // pg_cron (tidsplanen) med nøglen fra fluidra_cron
  const cronKey = req.headers.get('x-cron-key');
  if (cronKey) {
    const { data: k } = await admin.from('fluidra_cron').select('key').eq('id', 1).maybeSingle();
    if (!k || !k.key || k.key !== cronKey) return reply({ error: 'Ingen adgang' }, 403);
    try { return reply(await tick()); } catch (e) { return reply({ error: (e as Error).message }, 502); }
  }

  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') || '' } },
  });
  const { data: allowed, error: authErr } = await sb.rpc('is_allowed_user');
  if (authErr || allowed !== true) return reply({ error: 'Ingen adgang' }, 403);

  const url = new URL(req.url);
  try {
    if (req.method === 'POST') {
      const body = await req.json().catch(() => ({}));
      if (body.action === 'clear') {
        const { error } = await admin.rpc('fluidra_set_credentials', { p_email: null, p_password: null });
        if (error) throw new Error('Kunne ikke slette oplysningerne');
        session = null; cache = null;
        return reply({ configured: false });
      }
      if (body.action === 'save') {
        const email = String(body.email || '').trim();
        const pass = String(body.password || '');
        if (!email || !pass) return reply({ error: 'Udfyld email og adgangskode' }, 400);
        session = null;
        const token = await login({ email, pass }); // fejler ved forkert login
        const { error } = await admin.rpc('fluidra_set_credentials', { p_email: email, p_password: pass });
        if (error) throw new Error('Kunne ikke gemme oplysningerne');
        cache = null;
        const devs = await devices(token);
        cache = { at: Date.now(), body: JSON.stringify({ configured: true, devices: devs }) };
        return reply({ configured: true, email: mask(email), devices: devs });
      }
      if (body.action === 'set') {
        const creds = await credentials();
        if (!creds) return reply({ error: 'Fluidra er ikke sat op' }, 400);
        const id = String(body.device || '');
        if (!/^[A-Za-z0-9._-]+$/.test(id)) return reply({ error: 'Ukendt enhed' }, 400);
        let comp: number; let value: number;
        if (body.what === 'on') { comp = LG.on; value = body.value ? 1 : 0; }
        else if (body.what === 'preset') {
          value = Number(body.value);
          if (!Number.isInteger(value) || value < 0 || value >= PRESETS.length) return reply({ error: 'Ukendt tilstand' }, 400);
          comp = LG.preset;
        } else if (body.what === 'target') {
          const t = Number(body.value);
          if (!Number.isFinite(t) || t < 10 || t > 40) return reply({ error: 'Temperaturen skal være mellem 10 og 40 °C' }, 400);
          comp = LG.target; value = Math.round(t * 10);
        } else return reply({ error: 'Ukendt handling' }, 400);
        const token = await login(creds);
        const res = await writeComp(token, id, comp, value);
        cache = null;
        return reply({ ok: true, component: comp, value, result: res });
      }
      return reply({ error: 'Ukendt handling' }, 400);
    }

    const creds = await credentials();
    if (url.searchParams.get('action') === 'status') {
      return reply(creds ? { configured: true, email: mask(creds.email) } : { configured: false });
    }
    if (!creds) return reply({ configured: false, devices: [] });
    if (cache && Date.now() - cache.at < CACHE_MS && url.searchParams.get('fresh') !== '1') return new Response(cache.body, { headers });
    const token = await login(creds);
    const body = JSON.stringify({ configured: true, devices: await devices(token) });
    cache = { at: Date.now(), body };
    return new Response(body, { headers });
  } catch (e) {
    return reply({ error: (e as Error).message }, 502);
  }
});
