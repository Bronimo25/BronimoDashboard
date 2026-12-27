// Rack-blæseren: varme vinder altid over tidsrummet, og et stop i data må ikke lade racket stå uden køling.
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const w = globalThis.__w = {}; // den simulerede verden
const from = (table) => ({
  select: () => (table === 'automations' ? Promise.resolve({ data: [structuredClone(w.row)], error: null })
    : { eq: () => ({ maybeSingle: async () => ({ data: table === 'automation_cron' ? { key: 'k' } : w.unifi, error: null }) }) }),
  update: (p) => ({ eq: async () => { Object.assign(w.row, p); return {}; } }),
  insert: async (r) => { w.log.push(r); return {}; },
  delete: () => ({ lt: async () => ({}) }),
});
w.client = { from, rpc: async (n) => ({ data: n === 'is_allowed_user' ? w.allowed : [{ token: 't', cloud_id: 'abc' }], error: null }) };
registerHooks({ resolve: (s, c, next) => (s.startsWith('npm:') ? { url: 'data:text/javascript,export const createClient=()=>globalThis.__w.client', shortCircuit: true } : next(s, c)) });
let handler;
globalThis.Deno = { env: { get: () => 'https://sb.test' }, serve: (h) => { handler = h; } };
globalThis.fetch = async (url, init = {}) => {
  assert.match(String(url), /^https:\/\/abc\.connect\.athom\.com\/api\/manager\/devices\/device\/dev1/);
  if (w.homeyDown) throw new TypeError('timeout');
  if (init.method === 'PUT') { w.on = JSON.parse(init.body).value; w.puts += 1; return new Response('{}'); }
  return new Response(JSON.stringify({ available: true, capabilitiesObj: { onoff: { value: w.on } } }));
};
await import('../supabase/functions/automation/index.ts');
const { inSpan } = await import('../supabase/functions/automation/rules.ts');

const ALL = [1, 2, 3, 4, 5, 6, 7];
const call = (key = 'k') => handler(new Request('https://f/automation', { method: 'POST', headers: key ? { 'x-cron-key': key } : {}, body: '{}' }));
// Dansk tid (vinter). temp = null: konsollen svarer, men uden temperatur
const at = async (t, time, temp) => {
  t.mock.timers.reset(); t.mock.timers.enable({ apis: ['Date'], now: new Date(`${time}+01:00`) });
  w.unifi = { data: temp == null ? {} : { console: { temp } }, updated_at: new Date().toISOString() };
  await call();
};
const reset = (o = {}, row = {}) => Object.assign(w, { on: false, puts: 0, log: [], homeyDown: false, allowed: true }, o, {
  row: { id: 'rack-fan', kind: 'fan', device_id: 'dev1', enabled: true, state: {}, config: { spans: [{ days: ALL, from: '06:00', to: '19:00' }], temp_on: 54, temp_off: 48, run_without_temp: true }, ...row },
});

test('følger tidsrummet, når der ikke er varmt', async (t) => {
  reset();
  await at(t, '2026-12-28T05:59', 45); assert.equal(w.on, false);
  await at(t, '2026-12-28T06:00', 45); assert.equal(w.on, true);
  await at(t, '2026-12-28T18:59', 45); assert.equal(w.on, true);
  await at(t, '2026-12-28T19:00', 45); assert.equal(w.on, false);
  assert.deepEqual(w.log.map((l) => [l.turned_on, l.reason]), [[true, 'span'], [false, 'none']]);
});
test('starter altid over grænsen og stopper først ved den lave', async (t) => {
  reset();
  await at(t, '2026-12-28T23:00', 53.9); assert.equal(w.on, false);
  await at(t, '2026-12-28T23:01', 54); assert.equal(w.on, true);
  await at(t, '2026-12-28T23:02', 50); assert.equal(w.on, true, 'må ikke stoppe mellem 48 og 54');
  await at(t, '2026-12-28T23:03', 48); assert.equal(w.on, false);
  await at(t, '2026-12-28T23:04', 50); assert.equal(w.on, false, 'starter først igen ved 54');
});
test('varm, når tidsrummet slutter: bliver ved med at køre', async (t) => {
  reset();
  await at(t, '2026-12-28T18:59', 56); await at(t, '2026-12-28T19:00', 56);
  assert.equal(w.on, true);
});
test('slukkes den manuelt, får det lov at stå, men ikke når der er for varmt', async (t) => {
  reset();
  await at(t, '2026-12-28T12:00', 45); w.on = false;
  await at(t, '2026-12-28T12:01', 45); assert.equal(w.on, false);
  await at(t, '2026-12-28T12:02', 55); assert.equal(w.on, true);
});
test('temperaturen mangler: først efter 10 minutter kører den for en sikkerheds skyld', async (t) => {
  reset();
  await at(t, '2026-12-28T23:00', 45);
  await at(t, '2026-12-28T23:10', null); assert.equal(w.on, false);
  await at(t, '2026-12-28T23:11', null); assert.equal(w.on, true); assert.equal(w.row.state.reason, 'notemp');
  w.on = false; await at(t, '2026-12-28T23:11:30', null); assert.equal(w.on, true, 'slukkes den, mens temperaturen mangler, tændes den igen');
  await at(t, '2026-12-28T23:12', 45); assert.equal(w.on, false);
  w.row.config.run_without_temp = false;
  await at(t, '2026-12-28T23:40', null); assert.equal(w.on, false);
});
test('Homey væk ved skiftet: prøver igen, til det lykkes', async (t) => {
  reset({ homeyDown: true });
  await at(t, '2026-12-28T06:00', 45); assert.equal(w.row.state.error, 'Homey svarer ikke');
  w.homeyDown = false; await at(t, '2026-12-28T06:01', 45);
  assert.equal(w.on, true); assert.equal(w.row.state.error, null);
});
test('slået fra rører den ikke stikket, og slået til igen slår den igennem', async (t) => {
  reset({ on: true }, { enabled: false, state: { want: false } });
  await at(t, '2026-12-28T23:00', 60); assert.equal(w.puts, 0);
  w.row.enabled = true; await at(t, '2026-12-28T23:01', 45); assert.equal(w.on, false);
});
test('tidsrum over midnat hører til startdagen, og sommertid følger dansk tid', () => {
  const fri = [{ days: [5], from: '22:00', to: '06:00' }]; // fredag
  assert.equal(inSpan(fri, new Date('2027-01-01T23:00+01:00')), true);
  assert.equal(inSpan(fri, new Date('2027-01-02T05:00+01:00')), true);
  assert.equal(inSpan(fri, new Date('2027-01-01T05:00+01:00')), false);
  assert.equal(inSpan([{ days: ALL, from: '06:00', to: '19:00' }], new Date('2027-07-01T04:30Z')), true);
});
test('kun cron-nøglen eller en tilladt bruger får adgang', async () => {
  reset({ allowed: false });
  assert.equal((await call('forkert')).status, 403);
  assert.equal((await call('')).status, 403);
});

test('advarsel på Hjem: kun når temperaturen mangler, og med den rigtige årsag', async () => {
  const { load } = await import('./browser.mjs');
  const A = load(['automation.js']).window.Automation;
  const now = Date.parse('2026-12-28T12:00:00Z'); const ago = (m) => new Date(now - m * 6e4).toISOString();
  const row = (state, o = {}) => [{ kind: 'fan', enabled: true, state: { at: ago(1), temp_at: ago(12), on: true, fresh: false, ...state }, ...o }];
  assert.equal(A.outage(row({}), now).id, ago(12));
  assert.equal(A.outage(row({ fresh: true }), now), null);
  assert.equal(A.outage(row({}, { enabled: false }), now), null);
  assert.equal(A.outage(row({ at: ago(9) }), now), null, 'kører automationen ikke, ved vi intet om temperaturen');
  assert.equal(A.cause({ at: ago(1), errors: ['Protect: HTTP 500'] }, now)[0], 'Protect er ikke online');
  assert.match(A.cause({ at: ago(12), errors: ['Protect: HTTP 500'] }, now)[1], /Raspberry Pi'en/);
  assert.match(A.cause({ at: ago(1), errors: ['RTSPS for kamera x: y'] }, now)[1], /online, men/);
});
