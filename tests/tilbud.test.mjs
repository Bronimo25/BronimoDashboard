// Tilbud: kæder, prej midlertidigt ikke har tilbud for, prøves igen og forsvinder ikke bare fra siden.
import test from 'node:test';
import assert from 'node:assert/strict';
import { stripTypeScriptTypes } from 'node:module';
import { load, read } from './browser.mjs';

// Kører edge-funktionen mod en lille database i hukommelsen og en attrap af prej
async function server({ meta, offers = [], prej }) {
  const db = { tilbud_meta: [{ id: 1, chains: ['rema1000', 'netto'], categories: {}, max_pages: 3, last_error: null, ...meta }], tilbud_offers: offers, tilbud_cron: [{ id: 1, key: 'k' }], tilbud_calls: [], tilbud_raw: [] };
  const from = (t) => {
    const fs = []; let op = 'select'; let val;
    const q = {
      select: () => q, order: () => q,
      delete: () => { op = 'delete'; return q; }, update: (v) => { op = 'update'; val = v; return q; },
      insert: (v) => { op = 'insert'; val = v; return q; }, upsert: (v) => { op = 'upsert'; val = v; return q; },
      eq: (c, v) => { fs.push((r) => r[c] === v); return q; }, lt: (c, v) => { fs.push((r) => r[c] < v); return q; },
      not: (c, _o, v) => { fs.push((r) => !v.includes(`"${r[c]}"`)); return q; },
      or: (s) => { const day = s.split('offer_ends.lt.')[1]; fs.push((r) => !r.offer_ends || r.offer_ends < day); return q; },
      single: async () => ({ data: run()[0], error: null }), maybeSingle: async () => ({ data: run()[0] || null, error: null }),
      then: (ok) => { const data = run(); return ok({ data, count: data.length, error: null }); },
    };
    const run = () => {
      const hit = db[t].filter((r) => fs.every((f) => f(r)));
      if (op === 'delete') db[t] = db[t].filter((r) => !hit.includes(r));
      if (op === 'update') hit.forEach((r) => Object.assign(r, val));
      if (op === 'insert') db[t].push(...[val].flat());
      if (op === 'upsert') db[t] = [val];
      return hit;
    };
    return q;
  };
  const asked = []; let handler;
  const env = {
    createClient: () => ({ from }), Deno: { env: { get: () => 'x' }, serve: (h) => { handler = h; } },
    fetch: async (u) => { const c = u.searchParams.get('chain'); asked.push(c); const list = prej[c] || []; return new Response(JSON.stringify({ offers: list, total: list.length, as_of: '2027-01-02' }), { headers: { 'x-ratelimit-remaining-day': '20' } }); },
  };
  const src = stripTypeScriptTypes(read('supabase/functions/tilbud/index.ts').replace(/^import .*$/m, ''));
  new Function(...Object.keys(env), src)(...Object.values(env));
  const call = async (action) => (await handler(new Request('https://x/', { method: 'POST', headers: { 'x-cron-key': 'k' }, body: JSON.stringify({ action }) }))).json();
  return { db, asked, call };
}
const offer = (chain_slug, name, offer_ends) => ({ chain_slug, name, price: 1000, offer_ends });
const clock = (t) => t.mock.timers.enable({ apis: ['Date'], now: new Date('2027-01-02T09:00') });
const EARLIER = '2027-01-02T05:00:09Z';

test('hentning: nul tilbud fra prej rydder ikke dem, der stadig gælder', async (t) => {
  clock(t);
  const s = await server({ meta: { fetched_at: null }, offers: [offer('netto', 'Gælder', '2027-01-05'), offer('netto', 'Udløbet', '2026-12-31')], prej: { rema1000: [offer('rema1000', 'Mælk', '2027-01-06')] } });
  await s.call('refresh');
  assert.deepEqual(s.db.tilbud_offers.map((o) => o.name), ['Gælder', 'Mælk']);
  assert.deepEqual(s.db.tilbud_meta[0].counts.netto, { total: 0, got: 1 });
});
test('prøv igen: kun den tomme kæde hentes, og de andre røres ikke', async (t) => {
  clock(t);
  const s = await server({ meta: { fetched_at: EARLIER, counts: { rema1000: { total: 1, got: 1 }, netto: { total: 0, got: 0 } } }, offers: [offer('rema1000', 'Mælk', '2027-01-06')], prej: { netto: [offer('netto', 'Ost', '2027-01-08')] } });
  assert.equal((await s.call('retry')).found, true);
  assert.deepEqual(s.asked, ['netto']);
  assert.deepEqual(s.db.tilbud_offers.map((o) => o.name), ['Mælk', 'Ost']);
  assert.notEqual(s.db.tilbud_meta[0].fetched_at, EARLIER, 'skærmene skal opdage de nye');
  await s.call('retry');
  assert.equal(s.asked.length, 1, 'når Netto er hentet, bruges der ikke flere kald');
});
test('prøv igen: stadig tom koster ét kald og får ikke skærmene til at hente igen', async (t) => {
  clock(t);
  const s = await server({ meta: { fetched_at: EARLIER, counts: { netto: { total: 0, got: 0 } } }, prej: {} });
  assert.equal((await s.call('retry')).found, false);
  assert.equal(s.asked.length, 1);
  assert.equal(s.db.tilbud_meta[0].fetched_at, EARLIER);
});

test('siden: en butik uden tilbud bliver stående med 0 og en forklaring', async (t) => {
  clock(t);
  const rows = { tilbud_current: [{ id: 1, ...offer('rema1000', 'Mælk', '2027-01-06') }], tilbud_watch: [] };
  const meta = { fetched_at: EARLIER, counts: { rema1000: { total: 1, got: 1 }, netto: { total: 0, got: 0 } } };
  const sb = { from: (tab) => { const q = { then: (ok) => ok({ data: rows[tab] || [], error: null }), maybeSingle: async () => ({ data: meta }) }; for (const k of ['select', 'order', 'range', 'eq']) q[k] = () => q; return q; }, channel: () => { const c = { on: () => c, subscribe() {} }; return c; } };
  const open = async (chains) => {
    const { $ } = load(['tilbud.js'], { storage: { 'tb-filter': { chains, cats: [] } }, win: { sb, Auth: { onReady: (fn) => fn({ displayName: 'Rune' }) } } });
    for (let i = 0; i < 5; i++) await new Promise((r) => { setImmediate(r); });
    return $;
  };
  let $ = await open([]);
  assert.match($('#tbChains').innerHTML, /none" data-tb-chain="netto"[^>]*>.*Netto <b>0<\/b>/);
  assert.match($('#tbCount').textContent, /ingen fra Netto lige nu/);
  $ = await open(['Netto']);
  assert.match($('#tbGrid').innerHTML, /Netto har ingen tilbud hos Prej lige nu/);
});
