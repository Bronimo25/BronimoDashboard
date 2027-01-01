// Tilbud fra prej.dk (https://prej.dk/api). Henter dagens tilbud for de valgte kæder én gang i døgnet
// (pg_cron, job "tilbud-nightly") og gemmer dem i tilbud_offers, som dashboard og indkøbsapp læser.
// Gratisnøglen giver 25 kald pr. døgn (nulstilles ved midnat UTC), så funktionen holder selv regnskab
// og stopper ved DAILY_MAX. Rå svar gemmes i tilbud_raw (2 dage), så samme data aldrig hentes to gange.
// Nøglen ligger som edge-function-secret "prej_api_key" og sendes aldrig til browseren.
//
//   POST { action:'refresh', force? }  -> henter, hvis dagens data mangler (cron eller allowed user)
//   POST { action:'retry' }            -> henter kun de kæder, der var tomme i dag (pg_cron, job "tilbud-retry")
//   POST { action:'reparse' }          -> bygger tilbud_offers igen ud fra dagens rå svar (0 kald)
//   POST { action:'status' }           -> status og dagens forbrug af kald
//   POST { action:'probe', path, params } -> ét enkelt kald til /offers eller /products (kun cron-nøgle), svar i tilbud_raw
import { createClient } from 'npm:@supabase/supabase-js@2';

const API = 'https://api.prej.app/v1';
const DAILY_MAX = 24; // af 25, så prej aldrig svarer 429
const ALLOWED_ORIGINS = ['https://home.bronimo.dk', 'https://dosmor.bronimo.dk', 'http://localhost:8000', 'http://localhost:8765'];
const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

const danishDay = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Copenhagen' });
const utcDay = () => new Date().toISOString().slice(0, 10);

function cors(req: Request) {
  const origin = req.headers.get('origin') || '';
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-key',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
}

async function callsUsed() {
  const { data } = await admin.from('tilbud_calls').select('used').eq('day', utcDay()).maybeSingle();
  return data?.used ?? 0;
}

async function prej(key: string, path: string, params: Record<string, string>) {
  const day = utcDay();
  const used = await callsUsed();
  if (used >= DAILY_MAX) throw new Error(`Dagens kvote er brugt (${used} kald)`);
  await admin.from('tilbud_calls').upsert({ day, used: used + 1 });
  const u = new URL(API + path);
  Object.entries(params).forEach(([k, v]) => u.searchParams.set(k, v));
  const res = await fetch(u, { headers: { Authorization: `Bearer ${key}` } });
  const remaining = Number(res.headers.get('x-ratelimit-remaining-day'));
  if (Number.isFinite(remaining)) await admin.from('tilbud_calls').upsert({ day, used: Math.max(used + 1, 25 - remaining) });
  const body = await res.json().catch(() => ({}));
  await admin.from('tilbud_raw').insert({ path, params, status: res.status, body });
  if (res.status === 401) throw new Error('prej.dk afviste nøglen');
  if (res.status === 429) { await admin.from('tilbud_calls').upsert({ day, used: 25 }); throw new Error('prej.dk: dagens kvote er brugt'); }
  if (!res.ok) throw new Error(`prej.dk svarede ${res.status}${body?.error ? `: ${body.error}` : ''}`);
  return body;
}

const toRow = (o: any, asOf: string | null) => ({
  chain_slug: o.chain_slug, chain_name: o.chain_name || o.chain_slug, product_id: o.product_id ?? null,
  name: o.name, brand: o.brand ?? null, price: o.price ?? null, normal_price: o.normal_price ?? null,
  discount_pct: o.discount_pct ?? null, multi_buy: o.multi_buy ?? null, quantity_label: o.quantity_label ?? null,
  unit_price_label: o.unit_price_label ?? null, image_url: o.image_url ?? null,
  gtins: Array.isArray(o.gtins) ? o.gtins.map(String) : null, source: o.source ?? null,
  offer_starts: o.offer_starts || null, offer_ends: o.offer_ends || null, as_of: asOf, category: o.category ?? null,
});

async function replaceChain(slug: string, offers: any[], asOf: string | null) {
  // Samme vare kan stå flere gange (flere butikker); behold én pr. produkt/navn og pris
  const seen = new Set<string>();
  const rows = offers.filter((o) => o?.name && o.chain_slug === slug).filter((o) => {
    const k = `${o.product_id ?? o.name}|${o.price}`; if (seen.has(k)) return false; seen.add(k); return true;
  }).map((o) => toRow(o, asOf));
  const { error: delErr } = await admin.from('tilbud_offers').delete().eq('chain_slug', slug);
  if (delErr) throw new Error('Kunne ikke rydde gamle tilbud');
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await admin.from('tilbud_offers').insert(rows.slice(i, i + 500));
    if (error) throw new Error('Kunne ikke gemme tilbud: ' + error.message);
  }
  return rows.length;
}

// Svarer prej med nul tilbud, kan det være et hul hos dem (fx Netto 19.-27. dec 2026). Så beholdes de
// tilbud, der stadig gælder ifølge deres egen slutdato, og resten ryddes. Returnerer antallet, der blev beholdt.
async function keepValid(slug: string) {
  const { error } = await admin.from('tilbud_offers').delete().eq('chain_slug', slug).or(`offer_ends.is.null,offer_ends.lt.${danishDay()}`);
  if (error) throw new Error('Kunne ikke rydde gamle tilbud');
  const { count } = await admin.from('tilbud_offers').select('id', { count: 'exact', head: true }).eq('chain_slug', slug);
  return count ?? 0;
}

async function getMeta() {
  const { data, error } = await admin.from('tilbud_meta').select('*').eq('id', 1).single();
  if (error) throw new Error('Kunne ikke læse tilbudsopsætningen');
  return data as { chains: string[]; categories: Record<string, string[]>; max_pages: number; fetched_at: string | null; as_of: string | null; counts: any; last_error: string | null };
}

// Med retry hentes kun de kæder, prej ikke havde tilbud for ved dagens hentning. Det koster ét kald pr. tom kæde.
async function refresh(force: boolean, retry = false) {
  const meta = await getMeta();
  const fetchedToday = !!meta.fetched_at && meta.fetched_at.slice(0, 10) === utcDay();
  const chains = retry ? meta.chains.filter((c) => meta.counts?.[c]?.total === 0 && !meta.counts[c].error) : meta.chains;
  if (retry && (!fetchedToday || !chains.length)) return { skipped: 'Ingen tomme kæder at prøve igen' };
  if (!retry && !force && fetchedToday && !meta.last_error) return { skipped: 'Allerede hentet i dag' };
  const key = Deno.env.get('prej_api_key') || Deno.env.get('PREJ_API_KEY');
  if (!key) return { error: 'Ingen API-nøgle (secret prej_api_key mangler)' };
  const counts: Record<string, any> = { ...(meta.counts || {}) };
  let asOf: string | null = null;
  let lastError: string | null = null;
  // Kæderne hentes i den valgte rækkefølge. En kæde med kategorier (fx bilkatogo) hentes kun i de kategorier.
  for (const slug of chains) {
    const offers: any[] = [];
    const cats: (string | null)[] = Array.isArray(meta.categories?.[slug]) && meta.categories[slug].length ? meta.categories[slug] : [null];
    let total = 0;
    let partial = false;
    try {
      for (const cat of cats) {
        let catTotal: number | null = null;
        let got = 0;
        for (let page = 1; page <= Math.max(1, meta.max_pages); page++) {
          const params: Record<string, string> = { chain: slug, limit: '100', page: String(page) };
          if (cat) params.category = cat;
          const b = await prej(key, '/offers', params);
          const list = (Array.isArray(b?.offers) ? b.offers : []).map((o: any) => ({ ...o, category: cat }));
          offers.push(...list);
          got += list.length;
          catTotal = typeof b?.total === 'number' ? b.total : catTotal;
          asOf = b?.as_of || asOf;
          if (list.length < 100 || (catTotal !== null && got >= catTotal)) break;
        }
        total += catTotal ?? got;
        if (catTotal !== null && got < catTotal) partial = true;
      }
      counts[slug] = { total, got: offers.length ? await replaceChain(slug, offers, asOf) : await keepValid(slug), ...(partial ? { partial: true } : {}) };
    } catch (e) {
      lastError = `${slug}: ${(e as Error).message}`;
      // Gem det, vi nåede, hvis der kom noget; ellers behold gårsdagens tilbud for kæden
      if (offers.length) counts[slug] = { total, got: await replaceChain(slug, offers, asOf), partial: true };
      counts[slug] = { ...(counts[slug] || { total, got: 0 }), error: (e as Error).message };
      if (/kvote|nøglen/.test((e as Error).message)) break;
    }
  }
  if (retry) {
    // fetched_at flyttes kun, når der kom noget nyt, så skærmene ikke henter alt igen uden grund
    const found = chains.some((c) => counts[c]?.total > 0);
    await admin.from('tilbud_meta').update({ counts, ...(found ? { fetched_at: new Date().toISOString(), as_of: asOf } : {}) }).eq('id', 1);
    return { retried: chains, found, counts, last_error: lastError, calls_used: await callsUsed() };
  }
  // Kæder, der ikke længere er valgt, ryddes
  if (meta.chains.length) await admin.from('tilbud_offers').delete().not('chain_slug', 'in', `(${meta.chains.map((c) => `"${c}"`).join(',')})`);
  for (const k of Object.keys(counts)) if (!meta.chains.includes(k)) delete counts[k];
  await admin.from('tilbud_meta').update({ fetched_at: new Date().toISOString(), as_of: asOf, counts, last_error: lastError }).eq('id', 1);
  await admin.from('tilbud_raw').delete().lt('fetched_at', new Date(Date.now() - 2 * 864e5).toISOString());
  return { refreshed: true, counts, last_error: lastError, calls_used: await callsUsed() };
}

// Bygger tilbud_offers ud fra dagens rå svar uden nye kald
async function reparse() {
  const meta = await getMeta();
  const since = utcDay() + 'T00:00:00Z';
  const { data, error } = await admin.from('tilbud_raw').select('params, body').eq('path', '/offers').eq('status', 200).gte('fetched_at', since).order('id');
  if (error) throw new Error('Kunne ikke læse rå svar');
  const by: Record<string, { offers: any[]; total: number | null; asOf: string | null }> = {};
  for (const r of data || []) {
    const slug = (r.params as any)?.chain; if (!slug || !meta.chains.includes(slug)) continue;
    const b = r.body as any; const e = (by[slug] ||= { offers: [], total: null, asOf: null });
    e.offers.push(...(b?.offers || []).map((o: any) => ({ ...o, category: (r.params as any)?.category ?? null }))); e.total = b?.total ?? e.total; e.asOf = b?.as_of ?? e.asOf;
  }
  const counts: Record<string, unknown> = { ...(meta.counts || {}) };
  for (const [slug, e] of Object.entries(by)) {
    const got = e.offers.length ? await replaceChain(slug, e.offers, e.asOf) : await keepValid(slug);
    counts[slug] = { total: e.total, got, ...(e.total !== null && e.offers.length < e.total ? { partial: true } : {}) };
  }
  await admin.from('tilbud_meta').update({ counts }).eq('id', 1);
  return { reparsed: Object.keys(by), counts };
}

Deno.serve(async (req) => {
  const headers = { ...cors(req), 'Content-Type': 'application/json' };
  if (req.method === 'OPTIONS') return new Response('ok', { headers });
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });

  // Adgang: pg_cron med x-cron-key, eller en bruger i allowed_users
  const { data: c } = await admin.from('tilbud_cron').select('key').eq('id', 1).single();
  const isCron = !!c && req.headers.get('x-cron-key') === c.key;
  let ok = isCron;
  if (!ok && req.headers.get('Authorization')) {
    const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: req.headers.get('Authorization')! } },
    });
    const { data: allowed } = await sb.rpc('is_allowed_user');
    ok = allowed === true;
  }
  if (!ok) return reply({ error: 'Ingen adgang' }, 403);

  try {
    const body = await req.json().catch(() => ({}));
    if (body.action === 'refresh') return reply(await refresh(body.force === true));
    if (body.action === 'retry') return reply(await refresh(false, true));
    if (body.action === 'reparse') return reply(await reparse());
    if (body.action === 'probe' && isCron && ['/offers', '/products'].includes(body.path)) {
      const key = Deno.env.get('prej_api_key') || Deno.env.get('PREJ_API_KEY');
      if (!key) return reply({ error: 'Ingen API-nøgle' }, 400);
      const b = await prej(key, body.path, Object.fromEntries(Object.entries(body.params || {}).map(([k, v]) => [k, String(v)])));
      return reply({ total: b?.total ?? null, calls_used: await callsUsed() });
    }
    const meta = await getMeta();
    return reply({ ...meta, calls_used: await callsUsed(), calls_max: DAILY_MAX });
  } catch (e) {
    return reply({ error: (e as Error).message }, 500);
  }
});
