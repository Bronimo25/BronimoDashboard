// Xpeng G9 (og andre biler linket i Runes Enode-konto) via Enode-API'et.
// Hemmelighederne ligger som Edge Function secrets i Supabase og når aldrig browseren:
//   ENODE_CLIENT_ID, ENODE_CLIENT_SECRET, ENODE_API_URL (fx https://api.enode.com)
//   ENODE_TOKEN_URL (valgfri, "OAuth token URL" fra Enode-dashboardet; ellers gættes den ud fra API-URL'en)
// Kun brugere i allowed_users (samme login som dashboardet) får svar.
//
//   GET                                   -> { configured, vehicles: [Vehicle] }
//   POST { action:'charge', vehicle, start } -> starter/stopper opladning (Enode Action)
//   POST { action:'refresh', vehicle }       -> beder Enode hente friske data (refresh-hint)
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

const okId = (s: unknown) => typeof s === 'string' && /^[A-Za-z0-9-]{6,64}$/.test(s);

Deno.serve(async (req) => {
  const headers = { ...cors(req), 'Content-Type': 'application/json' };
  if (req.method === 'OPTIONS') return new Response('ok', { headers });
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });

  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') || '' } },
  });
  const { data: allowed, error: authErr } = await sb.rpc('is_allowed_user');
  if (authErr || allowed !== true) return reply({ error: 'Ingen adgang' }, 403);

  if (!ID || !SECRET) return reply({ configured: false, vehicles: [] });

  try {
    if (req.method === 'POST') {
      const body = await req.json().catch(() => ({}));
      if (!okId(body.vehicle)) return reply({ error: 'Ukendt bil' }, 400);
      const v = encodeURIComponent(body.vehicle);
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
    if (cache && Date.now() - cache.at < CACHE_MS) return reply(cache.body);
    const body = { configured: true, env: ENV, vehicles: await vehicles() };
    cache = { at: Date.now(), body };
    return reply(body);
  } catch (e) {
    return reply({ configured: true, error: (e as Error).message }, 502);
  }
});
