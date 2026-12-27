// Automationer på Smarthome → 🔁 Automation. Kører her i Supabase, så de virker, selv om ingen skærm er tændt.
// pg_cron kalder funktionen hvert minut. Reglerne ligger i tabellen automations (ændres på dashboardet), og hvert
// skifte skrives i automation_log. Enhederne styres via Homeys sky med nøglen fra Vault (som prisvagten i "enode").
//
//   POST {} + header x-cron-key   -> pg_cron
//   POST {} med brugerens login   -> "kør nu", så en ændring på dashboardet virker med det samme
//
// Typer (automations.kind):
//   'fan'  tænder i tidsrummene og altid, når UniFi-konsollens CPU er for varm (unifi_data fra pi/unifi-sync)
//
// Funktionen deployes med verify_jwt = false, fordi pg_cron ikke har et bruger-JWT: cron-kaldet godkendes med
// nøglen i automation_cron, alle andre kald med is_allowed_user() på brugerens token.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { decideFan, mustSet, type FanConfig, type FanState } from './rules.ts';

const ALLOWED_ORIGINS = ['https://home.bronimo.dk', 'http://localhost:8000', 'http://localhost:8765'];
const LOG_DAYS = 60;
const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

function cors(req: Request) {
  const origin = req.headers.get('origin') || '';
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
}

/* ---------- Homey ---------- */
let homey: { base: string; token: string } | null = null;
async function homeyApi(path: string, init: RequestInit = {}) {
  if (!homey) {
    const { data } = await admin.rpc('xpeng_homey_secrets');
    const row = Array.isArray(data) ? data[0] : data;
    if (!row || !row.token || !row.cloud_id) throw new Error('Homey er ikke sat op');
    homey = { base: `https://${String(row.cloud_id).trim()}.connect.athom.com`, token: String(row.token).trim() };
  }
  let r: Response;
  try {
    r = await fetch(`${homey.base}${path}`, { ...init, signal: AbortSignal.timeout(12000), headers: { Authorization: `Bearer ${homey.token}`, 'Content-Type': 'application/json' } });
  } catch { throw new Error('Homey svarer ikke'); }
  if (!r.ok) { if (r.status === 401) homey = null; throw new Error(r.status === 404 ? 'Enheden findes ikke i Homey' : `Homey svarede ${r.status}`); }
  const t = await r.text(); return t ? JSON.parse(t) : null;
}

/* ---------- UniFi-konsollens temperatur ---------- */
async function consoleTemp(): Promise<{ temp: number; at: string } | null> {
  const { data, error } = await admin.from('unifi_data').select('data, updated_at').eq('key', 'protect').maybeSingle();
  if (error || !data) return null;
  const t = data.data && data.data.console && data.data.console.temp;
  return typeof t === 'number' && isFinite(t) ? { temp: t, at: data.updated_at } : null;
}

/* ---------- Kørsel ---------- */
type Row = { id: string; kind: string; device_id: string; enabled: boolean; config: FanConfig; state: FanState & Record<string, unknown> };

async function runFan(a: Row, now: Date) {
  const d = decideFan(a.config, a.state || {}, await consoleTemp(), now);
  const state: Record<string, unknown> = { ...a.state, ...d, at: now.toISOString(), error: null, want: a.state?.want ?? null };
  try {
    const path = `/api/manager/devices/device/${encodeURIComponent(a.device_id)}`;
    const dev = await homeyApi(path);
    if (dev && dev.available === false) throw new Error('Stikket har ingen forbindelse til Homey');
    let on = !!dev?.capabilitiesObj?.onoff?.value;
    if (mustSet(d.want, d.reason, a.state?.want, on)) {
      await homeyApi(`${path}/capability/onoff`, { method: 'PUT', body: JSON.stringify({ value: d.want }) });
      on = d.want;
      await admin.from('automation_log').insert({ automation_id: a.id, turned_on: on, reason: d.reason, temp: d.fresh ? d.temp : null });
      await admin.from('automation_log').delete().lt('at', new Date(now.getTime() - LOG_DAYS * 86400000).toISOString());
    }
    state.want = d.want; // først når Homey har svaret, så et mislykket skifte prøves igen om et minut
    state.on = on;
  } catch (e) { state.error = (e as Error).message; }
  return state;
}

async function runAll() {
  const { data, error } = await admin.from('automations').select('*');
  if (error) throw new Error('Kunne ikke læse automationerne');
  const now = new Date();
  for (const a of (data || []) as Row[]) {
    // Slået fra: rør ikke enheden, og glem det sidste svar, så reglen slår igennem, når den slås til igen
    if (!a.enabled) { if (a.state?.want != null || a.state?.hot) await admin.from('automations').update({ state: { ...a.state, want: null, hot: false } }).eq('id', a.id); continue; }
    if (a.kind === 'fan') await admin.from('automations').update({ state: await runFan(a, now) }).eq('id', a.id);
  }
}

Deno.serve(async (req) => {
  const headers = { ...cors(req), 'Content-Type': 'application/json' };
  if (req.method === 'OPTIONS') return new Response('ok', { headers });
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
  const cronKey = req.headers.get('x-cron-key');
  if (cronKey) {
    const { data: k } = await admin.from('automation_cron').select('key').eq('id', 1).maybeSingle();
    if (!k || !k.key || k.key !== cronKey) return reply({ error: 'Ingen adgang' }, 403);
  } else {
    const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: req.headers.get('Authorization') || '' } },
    });
    const { data: allowed, error } = await sb.rpc('is_allowed_user');
    if (error || allowed !== true) return reply({ error: 'Ingen adgang' }, 403);
  }
  if (req.method !== 'POST') return reply({ error: 'Ukendt handling' }, 405);
  try { await runAll(); return reply({ ok: true }); } catch (e) { return reply({ error: (e as Error).message }, 502); }
});
