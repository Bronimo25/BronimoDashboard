// Tilbud fra prej.dk (https://prej.dk/api). Henter dagens tilbud for de valgte kæder højst én gang
// i døgnet og gemmer dem i tilbud_offers, som alle skærme læser. Gratisnøglen giver 25 kald pr. døgn,
// så funktionen holder selv regnskab og stopper ved BUDGET kald.
// API-nøglen ligger i Vault (prej_set_key/prej_get_key) og sendes aldrig til browseren.
//
//   GET                          -> opdaterer hvis dagens data mangler, svarer med status
//   GET  ?force=1                -> henter igen (bruger af dagens kald)
//   GET  ?action=chains          -> kæder fra prej.dk (cache 7 dage)
//   POST { action:'chains', chains:[slug,...] } -> gem valgte kæder
import { createClient } from 'npm:@supabase/supabase-js@2';

const API = 'https://api.prej.app/v1';
const BUDGET = 20; // af 25 gratis kald pr. døgn
const ALLOWED_ORIGINS = ['https://home.bronimo.dk', 'https://dosmor.bronimo.dk', 'https://bronimo25.github.io', 'http://localhost:8000', 'http://localhost:8765'];
const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

function cors(req: Request) {
  const origin = req.headers.get('origin') || '';
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    Vary: 'Origin',
  };
}

const cphDate = (d = new Date()) => d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Copenhagen' });
const cphHour = (d = new Date()) => Number(d.toLocaleString('en-GB', { timeZone: 'Europe/Copenhagen', hour: '2-digit', hour12: false }));

type Meta = { chains: string[]; chain_list: any; chain_list_at: string | null; fetched_at: string | null; calls_day: string | null; calls_used: number; last_error: string | null };

async function getMeta(): Promise<Meta> {
  const { data, error } = await admin.from('tilbud_meta').select('*').eq('id', 1).single();
  if (error) throw new Error('Kunne ikke læse tilbudsopsætningen');
  return data as Meta;
}

class Prej {
  used: number;
  constructor(private key: string, used: number) { this.used = used; }
  async get(path: string, params: Record<string, string> = {}) {
    if (this.used >= BUDGET) throw new Error(`Dagens kvote er brugt (${BUDGET} kald)`);
    this.used += 1;
    const u = new URL(API + path);
    Object.entries(params).forEach(([k, v]) => u.searchParams.set(k, v));
    const res = await fetch(u, { headers: { Authorization: `Bearer ${this.key}` } });
    const body = await res.json().catch(() => ({}));
    if (res.status === 401) throw new Error('prej.dk afviste nøglen (tjek den under ⚙️)');
    if (res.status === 429) { this.used = BUDGET; throw new Error('prej.dk: dagens kvote er brugt'); }
    if (!res.ok) throw new Error(`prej.dk svarede ${res.status}${body.error ? `: ${body.error}` : ''}`);
    return body;
  }
}

const listOf = (b: any, key: string) => (Array.isArray(b) ? b : Array.isArray(b?.[key]) ? b[key] : Array.isArray(b?.data) ? b.data : []);

async function chainList(prej: Prej, meta: Meta, force = false) {
  const fresh = meta.chain_list_at && Date.now() - new Date(meta.chain_list_at).getTime() < 7 * 864e5;
  if (meta.chain_list && fresh && !force) return meta.chain_list as { slug: string; name: string }[];
  const list = listOf(await prej.get('/chains'), 'chains').map((c: any) => ({ slug: c.slug, name: c.name || c.slug }));
  await admin.from('tilbud_meta').update({ chain_list: list, chain_list_at: new Date().toISOString() }).eq('id', 1);
  return list;
}

// "superbrugsen", "SuperBrugsen" eller "super-brugsen" -> kædens slug fra prej.dk
function resolve(wanted: string[], list: { slug: string; name: string }[]) {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-zæøå0-9]/g, '');
  return wanted.map((w) => list.find((c) => c.slug === w) || list.find((c) => norm(c.name) === norm(w) || norm(c.slug) === norm(w))).filter(Boolean) as { slug: string; name: string }[];
}

async function refresh(meta: Meta) {
  const key = (await admin.rpc('prej_get_key')).data as string | null;
  if (!key) return { error: 'Ingen API-nøgle. Indtast den under ⚙️ → Tilbud.' };
  const today = cphDate();
  const prej = new Prej(key, meta.calls_day === today ? meta.calls_used : 0);
  const save = (patch: Record<string, unknown>) => admin.from('tilbud_meta').update({ calls_day: today, calls_used: prej.used, ...patch }).eq('id', 1);
  try {
    const chains = resolve(meta.chains, await chainList(prej, meta));
    if (!chains.length) throw new Error('Ingen af de valgte kæder findes hos prej.dk');
    let total = 0;
    for (const ch of chains) {
      const rows: any[] = [];
      for (let page = 1; page <= 10; page++) {
        const b = await prej.get('/offers', { chain: ch.slug, limit: '100', page: String(page), sort: 'ends' });
        const offers = listOf(b, 'offers');
        rows.push(...offers);
        const all = typeof b.total === 'number' ? b.total : null;
        if (offers.length < 100 || (all !== null && rows.length >= all)) break;
      }
      await admin.from('tilbud_offers').delete().eq('chain_slug', ch.slug);
      if (rows.length) {
        const { error } = await admin.from('tilbud_offers').insert(rows.map((o) => ({
          chain_slug: ch.slug, chain_name: o.chain_name || ch.name, product_id: o.product_id ?? null,
          name: o.name, brand: o.brand ?? null, price: o.price ?? null, normal_price: o.normal_price ?? null,
          discount_pct: o.discount_pct ?? null, unit_price_label: o.unit_price_label ?? null,
          offer_starts: o.offer_starts || null, offer_ends: o.offer_ends || null,
        })));
        if (error) throw new Error('Kunne ikke gemme tilbud');
      }
      total += rows.length;
    }
    // Kæder, der ikke længere er valgt, ryddes
    await admin.from('tilbud_offers').delete().not('chain_slug', 'in', `(${chains.map((c) => `"${c.slug}"`).join(',')})`);
    await save({ fetched_at: new Date().toISOString(), last_error: null });
    return { refreshed: true, offers: total, calls_used: prej.used };
  } catch (e) {
    await save({ last_error: (e as Error).message });
    return { error: (e as Error).message, calls_used: prej.used };
  }
}

Deno.serve(async (req) => {
  const headers = { ...cors(req), 'Content-Type': 'application/json' };
  if (req.method === 'OPTIONS') return new Response('ok', { headers });
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });

  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') || '' } },
  });
  const { data: allowed, error: authErr } = await sb.rpc('is_allowed_user');
  if (authErr || allowed !== true) return reply({ error: 'Ingen adgang' }, 403);

  try {
    const url = new URL(req.url);
    let meta = await getMeta();
    if (req.method === 'POST') {
      const body = await req.json().catch(() => ({}));
      if (body.action === 'chains' && Array.isArray(body.chains)) {
        const chains = body.chains.map(String).filter(Boolean).slice(0, 6);
        await admin.from('tilbud_meta').update({ chains, fetched_at: null }).eq('id', 1);
        meta = await getMeta();
        return reply({ ok: true, chains, ...(await refresh(meta)) });
      }
      return reply({ error: 'Ukendt handling' }, 400);
    }
    if (url.searchParams.get('action') === 'chains') {
      const key = (await admin.rpc('prej_get_key')).data as string | null;
      if (!key) return reply({ error: 'Ingen API-nøgle' }, 400);
      const today = cphDate();
      const prej = new Prej(key, meta.calls_day === today ? meta.calls_used : 0);
      const list = await chainList(prej, meta);
      await admin.from('tilbud_meta').update({ calls_day: today, calls_used: prej.used }).eq('id', 1);
      return reply({ chains: list, selected: meta.chains });
    }
    // Opdater højst én gang i døgnet, efter kl. 5 (prej.dk opdaterer om natten)
    const stale = !meta.fetched_at || cphDate(new Date(meta.fetched_at)) !== cphDate();
    const force = url.searchParams.get('force') === '1';
    let result: Record<string, unknown> = {};
    if (force || (stale && cphHour() >= 5 && !(meta.last_error && meta.calls_day === cphDate()))) result = await refresh(meta);
    meta = await getMeta();
    return reply({ ...result, fetched_at: meta.fetched_at, chains: meta.chains, calls_used: meta.calls_day === cphDate() ? meta.calls_used : 0, last_error: meta.last_error });
  } catch (e) {
    return reply({ error: (e as Error).message }, 500);
  }
});
