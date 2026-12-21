// Prisvagten må aldrig efterlade Halo25-laderen slukket, fordi Homey eller Enode var væk et øjeblik.
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const w = globalThis.__w = {}; // den simulerede verden
const from = (table) => ({
  select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: table === 'xpeng_cron' ? { key: 'k' } : { ...w.cap }, error: null }) }) }),
  update: (p) => ({ eq: async () => { Object.assign(w.cap, p); return {}; } }),
  insert: async () => ({}),
});
w.client = { from, rpc: async () => ({ data: [{ token: 't', cloud_id: 'abc' }] }) };
registerHooks({ resolve: (s, c, next) => (s.startsWith('npm:') ? { url: 'data:text/javascript,export const createClient=()=>globalThis.__w.client', shortCircuit: true } : next(s, c)) });
let handler;
globalThis.Deno = { env: { get: (k) => ({ ENODE_CLIENT_ID: 'i', ENODE_CLIENT_SECRET: 's', SUPABASE_URL: 'https://sb.test', SUPABASE_SERVICE_ROLE_KEY: 'x' }[k]) }, serve: (h) => { handler = h; } };
const json = (b, status = 200) => new Response(JSON.stringify(b), { status });
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.includes('connect.athom.com')) {
    if (w.homeyDown) throw new TypeError('timeout');
    if (init.method === 'PUT') { w.haloOn = JSON.parse(init.body).value; return json({}); }
    const kw = w.haloOn && w.plugged && !w.enodeStopped ? 6.6 : 0;
    return json({ h: { id: 'halo', capabilitiesObj: { onoff: { value: w.haloOn }, measure_halo: { value: kw }, haloCarConnected: { value: !w.plugged ? 'Available' : kw ? 'Charging' : 'SuspendedEV' } } } });
  }
  if (u.includes('oauth')) return json({ access_token: 'a', expires_in: 3600 });
  if (u.includes('energidataservice')) return json({ records: [-1, 0, 1].map((h) => ({ TimeUTC: new Date(Math.floor(Date.now() / 36e5) * 36e5 + h * 36e5).toISOString().slice(0, 19), DayAheadPriceDKK: 100 })) });
  if (u.endsWith('/charging')) { const a = JSON.parse(init.body).action; w.enode.push(a); if (a === 'START' && !w.haloOn) return json({ detail: 'ikke sat i' }, 400); w.enodeStopped = a === 'STOP'; return json({}); }
  if (u.includes('/locations')) return json({ data: [{ name: 'Hjem', latitude: 55, longitude: 12 }] });
  if (u.includes('/vehicles')) return json({ data: [{ id: 'veh-123', userId: 'user-123', information: { brand: 'XPENG' }, chargeState: { isPluggedIn: w.plugged && w.haloOn, isCharging: w.plugged && w.haloOn && !w.enodeStopped } }] });
  throw new Error(`uventet kald ${u}`);
};
await import('../supabase/functions/enode/index.ts');
const reset = (o = {}, cap = {}) => Object.assign(w, { homeyDown: false, haloOn: true, plugged: true, enodeStopped: false, enode: [] }, o, { cap: { id: 1, enabled: true, limit_kr: 2, override: false, area: 'DK1', cost_expr: '{{([[price]]*1.25)+0.18}}', paused_by_guard: false, last_action: null, last_action_at: null, ...cap } });
const tick = async () => { if (w.cap.last_action_at) w.cap.last_action_at = new Date(Date.now() - 36e5).toISOString(); await handler(new Request('https://f/enode', { method: 'POST', headers: { 'x-cron-key': 'k' }, body: '{}' })); };

test('stopper over grænsen og starter igen under den', async () => {
  reset({}, { limit_kr: 0.1 });
  await tick(); assert.equal(w.haloOn, false); assert.equal(w.cap.paused_by_guard, true);
  w.cap.limit_kr = 2; await tick();
  assert.equal(w.haloOn, true); assert.equal(w.cap.paused_by_guard, false);
});
for (const [name, cap] of [['prisen er faldet', {}], ['vagten slås fra', { enabled: false }], ['"lad uanset pris"', { override: true }]]) {
  test(`Homey væk under pausen: laderen tændes bagefter (${name})`, async () => {
    reset({ haloOn: false, homeyDown: true }, { paused_by_guard: true, last_action: 'STOP', ...cap });
    await tick(); await tick();
    assert.equal(w.cap.paused_by_guard, true, 'pausen må ikke glemmes');
    assert.equal(w.cap.override, !!cap.override);
    w.homeyDown = false; await tick();
    assert.equal(w.haloOn, true); assert.equal(w.cap.paused_by_guard, false);
  });
}
test('pause lavet via Enode, mens Homey var væk, ophæves også via Enode', async () => {
  reset({ homeyDown: true }, { limit_kr: 0.1 });
  await tick(); assert.deepEqual(w.enode, ['STOP']);
  w.homeyDown = false; w.cap.limit_kr = 2; await tick();
  assert.deepEqual(w.enode, ['STOP', 'START']); assert.equal(w.cap.paused_by_guard, false);
});
test('Homey væk længe: bilen startes via Enode, og pausen ryddes, når Homey er tilbage', async () => {
  reset({ homeyDown: true, enodeStopped: true }, { paused_by_guard: true, last_action: 'STOP' });
  await tick(); assert.equal(w.enodeStopped, false); assert.equal(w.cap.paused_by_guard, true);
  w.homeyDown = false; await tick(); assert.equal(w.cap.paused_by_guard, false);
});
