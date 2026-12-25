// Robotklipperen: Navimows svar oversættes rigtigt, login gemmes uden adgangskode, og klipperen startes aldrig ved en fejl.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv } from 'node:crypto';
import { registerHooks } from 'node:module';
import { load } from './browser.mjs';

const w = globalThis.__n = {}; // den simulerede verden
const table = (name) => ({
  select: () => ({ eq: (_c, key) => ({ maybeSingle: async () => ({ data: name === 'navimow_cron' ? { key: 'k' } : w.data[key] || null, error: null }) }) }),
  upsert: async (r) => { w.data[r.key] = { data: structuredClone(r.data), updated_at: r.updated_at }; return {}; },
  delete: () => ({ neq: async () => { w.data = {}; return {}; } }),
});
w.client = {
  from: table,
  rpc: async (fn, a) => {
    if (fn === 'is_allowed_user') return { data: w.allowed };
    if (fn === 'navimow_set_session') w.secret = a.p_session;
    return { data: w.secret, error: null };
  },
};
registerHooks({ resolve: (s, c, next) => (s.startsWith('npm:') ? { url: 'data:text/javascript,export const createClient=()=>globalThis.__n.client', shortCircuit: true } : next(s, c)) });
let handler;
globalThis.Deno = { env: { get: () => 'x' }, serve: (h) => { handler = h; } };
const P = await import('../supabase/functions/navimow/protocol.ts');

const SQUARE = [[0, 0, 1], [10, 0, 1], [10, 10, 1], [0, 10, 1]];
const MAP = { map_detail: JSON.stringify({ sub_maps: [{ id: 1, name: 'For', area: 100, elements: [{ type: 'BOUNDARY', points: SQUARE }, { type: 'CHARGING_PILE', position: [1, 2] }] }, { id: 258, name: '', area: 50, elements: [{ type: 'BOUNDARY', points: SQUARE.map(([x, y]) => [x + 20, y]) }] }], obstacles: [{ points: SQUARE }], tunnels: [{ points: [[10, 5], [20, 5]] }] }) };
// Navimow svarer krypteret; kaldene selv kan ikke læses igen, så de fanges, før de pakkes
const sealed = (o) => {
  const c = createCipheriv('aes-128-cbc', Buffer.from('d0db95e2b4b2eeb99af3cfb638386209', 'hex'), Buffer.alloc(16));
  return { r: Buffer.concat([c.update(JSON.stringify({ data: Buffer.from(JSON.stringify(o)).toString('base64') })), c.final()]).toString('base64') };
};
const realStringify = JSON.stringify;
JSON.stringify = (v, ...r) => { if (v && v.client_ver && v.platform === 'and') w.last = v; return realStringify(v, ...r); };
globalThis.fetch = async (url) => {
  const u = String(url), body = w.last;
  const json = (o) => new Response(realStringify(o));
  if (u.includes('/v3/region')) return json({ resultCode: '90000', data: { region: w.region } });
  if (u.endsWith('/v3/user/login')) { w.logins++; return json(w.badPassword ? { resultCode: '1' } : { resultCode: '90000', data: { access_token: 'a1', refresh_token: 'r1', uuid: 'u' } }); }
  if (u.endsWith('/v3/user/refresh')) { w.refreshes++; return json(w.refreshFails ? { resultCode: '90016' } : { resultCode: '90000', data: { access_token: 'a2', refresh_token: 'r2' } }); }
  const path = new URL(u).pathname;
  w.calls.push([path, body]);
  if (path === '/user/user/login') return json(sealed({ code: 1, data: { uid: '7' } }));
  if (w.expired && body.access_token === w.expired) return json(sealed({ code: 1005 }));
  const answers = {
    '/vehicle/vehicle/auth-list': w.vehicles, '/vehicle/vehicle/index2': { vehicle_state: w.state, soc: 64, network_status: 1 },
    '/vehicle/vehicle/get-location': { posture_x: 5, posture_y: 5, posture_theta: 1, report_time: Math.floor(Date.now() / 1000), map_id: '0', map_base_id: '0' },
    '/vehicle/trail/get-path-info-time': [{ partitionId: 1, area: 100, finishedArea: 25, partitionPercentage: 25 }], '/vehicle/vehicle/set-list': { plan_v2: [] },
    '/map/index/map-list': [{ map_id: 'm', map_base_id: 'b' }], '/map/index/map-detail': MAP, '/vehicle/set/send': {},
  };
  return json(sealed({ code: 1, data: answers[path] }));
};
await import('../supabase/functions/navimow/index.ts');
const SESSION = { deviceId: 'd', access: 'a1', refresh: 'r1', uuid: 'u', region: 'fra', uid: '7', email: 'rune@test.dk', sn: 'SN', type: 1, name: 'Klipper' };
const reset = (o = {}) => Object.assign(w, { data: {}, secret: realStringify(SESSION), allowed: true, calls: [], logins: 0, refreshes: 0, region: 'fra', state: '0210', expired: '', refreshFails: false, badPassword: false, vehicles: [{ vehicle_sn: 'SN', vehicle_type: 5, selfDefinedName: 'Klipper' }] }, o);
const post = async (body, headers = {}) => { const r = await handler(new Request('https://f/navimow', { method: 'POST', body: realStringify(body), headers })); return [r.status, await r.json()]; };
const get = async (q = '') => { const r = await handler(new Request(`https://f/navimow${q}`)); return [r.status, await r.json()]; };
const sent = () => w.calls.filter(([p]) => p === '/vehicle/set/send').map(([, b]) => [b.cmdCode, b.data]);

test('login-signaturen er den samme som i appen', () => {
  assert.equal(P.signedHeaders('/v3/region', { account: 'a@b.dk', device: 'ANDROID' }, 1700000000000).sign, '149e6129b995a61fd3f04d2e96f246c356a50fd378839cc58356c6ac9a28cf71');
});
test('positionen: gammel er ikke ny, og halve koordinater bruges ikke', () => {
  assert.deepEqual(P.parsePose({ data: { posture_x: '1.5', posture_y: 2, posture_theta: 0, report_time: 1700000000 } }), { x: 1.5, y: 2, heading: 0, current: true, at: 1700000000000 });
  assert.equal(P.parsePose({ last_posture_x: 1, last_posture_y: 2 }).current, false);
  assert.equal(P.parsePose({ posture_x: 1, posture_y: -99999 }), null);
  assert.equal(P.parsePose(null), null);
});
test('kortet: områder, forbudte zoner, kørevej og ladestation', () => {
  const m = P.parseMap(MAP);
  assert.deepEqual(m.zones.map((z) => [z.id, z.name, z.points.length]), [[1, 'For', 4], [258, '', 4]]);
  assert.deepEqual([m.blocked.length, m.paths.length, m.dock], [1, 1, { x: 1, y: 2 }]);
  assert.equal(P.parseMap({ map_detail: 'ikke json' }), null);
  assert.equal(P.zoneHex([1, 258]), '01000201');
});
test('næste klipning: senere i dag, ellers næste dag i planen', () => {
  const plan = { plan_v2: [{ day: 2, open: 1, period: [{ start_time: 40, end_time: 60 }] }, { day: 4, open: 1, period: [[36, 50]] }, { day: 3, open: 0, period: [[36, 50]] }] };
  assert.deepEqual(P.nextMow(plan, 2, 500), { days: 0, min: 600 });
  assert.deepEqual(P.nextMow(plan, 2, 700), { days: 2, min: 540 });
  assert.equal(P.nextMow({ ...plan, startPlan: 0 }, 2, 500), null);
});
test('klippesporet vokser kun under klipning og begynder forfra ved en ny', () => {
  const s = (x, finished, activity = 'mowing') => ({ activity, finished, pose: { x, y: 0, current: true } });
  let t = P.addToTrail(null, s(0, 10)); t = P.addToTrail(t, s(1, 12)); t = P.addToTrail(t, s(1.1, 12));
  assert.deepEqual(t.points, [[0, 0], [1, 0]]);
  assert.equal(P.addToTrail(t, s(5, 12, 'returning')), t);
  assert.deepEqual(P.addToTrail(t, s(3, 0)).points, [[3, 0]]);
});

test('login gemmer nøglen, men aldrig adgangskoden, og henter kortet', async () => {
  reset({ secret: null });
  const [status, r] = await post({ action: 'save', email: 'rune@test.dk', password: 'hemmelig' });
  assert.equal(status, 200); assert.equal(r.email, 'ru•••@test.dk'); assert.equal(r.map.zones.length, 2);
  assert.ok(!w.secret.includes('hemmelig')); assert.equal(JSON.parse(w.secret).sn, 'SN');
  assert.ok(!realStringify(r).includes('a1'), 'login-nøglen må ikke nå browseren');
});
test('login: forkert kode og konto uden for Europa', async () => {
  reset({ badPassword: true }); assert.match((await post({ action: 'save', email: 'a@b.dk', password: 'x' }))[1].error, /Forkert/);
  assert.equal(JSON.parse(w.secret).access, 'a1', 'det gamle login bliver stående');
  reset({ region: 'ore' }); await post({ action: 'save', email: 'a@b.dk', password: 'x' });
  assert.equal(w.logins, 0, 'koden sendes ikke');
});
test('andre end familien får intet', async () => {
  reset({ allowed: false });
  assert.equal((await get())[0], 403); assert.equal((await post({ action: 'start' }))[0], 403);
  assert.equal((await post({}, { 'x-cron-key': 'forkert' }))[0], 403); assert.equal(w.calls.length, 0);
});
test('status: position, dækning og kortet kun når det er nyt; to skærme giver ét kald', async () => {
  reset();
  const [, a] = await get();
  assert.deepEqual([a.activity, a.battery, a.pct, a.pose.x, a.trail.length], ['mowing', 64, 25, 5, 1]);
  const n = w.calls.length; const [, b] = await get(`?rev=${encodeURIComponent(a.rev)}`);
  assert.equal(b.map, undefined); assert.equal(w.calls.length, n);
});
test('udløbet login fornyes én gang; går det ikke, siges det', async () => {
  reset({ expired: 'a1' }); assert.equal((await get())[1].activity, 'mowing');
  assert.equal(w.refreshes, 1); assert.equal(JSON.parse(w.secret).access, 'a2');
  reset({ expired: 'a1', refreshFails: true }); const [s, r] = await get();
  assert.equal(s, 502); assert.match(r.error, /Log ind igen/);
});
test('start: hele haven, valgte områder og aldrig oveni en klipning', async () => {
  reset({ state: '0101' }); await get();
  await post({ action: 'start', zones: [] }); await post({ action: 'start', zones: [258] });
  assert.deepEqual(sent(), [['s:mower', { partitionSetup: 0x21, partitionIds: '01000201' }], ['s:mower', { partitionSetup: 0x21, partitionIds: '0201' }]]);
  w.calls = []; assert.equal((await post({ action: 'start', zones: [99] }))[0], 502);
  for (const state of ['0210', '0211', '0220', '0301', '0302']) { w.state = state; assert.equal((await post({ action: 'start' }))[0], 502); }
  assert.deepEqual(sent(), []);
  await post({ action: 'pause' }); await post({ action: 'dock' }); await post({ action: 'resume' });
  assert.deepEqual(sent().map(([c, d]) => [c, d.type]), [['c:behavior', 1], ['c:behavior', 2], ['c:behavior', 3]]);
});
test('cron: spørger kun Navimow hvert 10. minut, når klipperen holder stille', async () => {
  reset({ state: '0101' }); const tick = () => post({}, { 'x-cron-key': 'k' });
  await tick(); const n = w.calls.length; assert.ok(n > 0);
  await tick(); assert.equal(w.calls.length, n);
  w.data.state.updated_at = new Date(Date.now() - 11 * 60000).toISOString(); await tick(); assert.ok(w.calls.length > n);
  reset({ secret: null }); assert.deepEqual((await tick())[1], { skipped: 'ikke sat op' });
});

test('kortet på siden: tekst og placering', () => {
  const M = load(['mower.js']).window.Mower;
  assert.equal(M.ago(0, 40000), '40 sek. siden'); assert.equal(M.ago(0, 5 * 60000), '5 min. siden');
  assert.equal(M.nextText({ days: 1, min: 605 }), 'I morgen kl. 10.05'); assert.equal(M.nextText(null), '');
  const sq = [[0, 0], [10, 0], [10, 10], [0, 10]];
  assert.ok(M.inside([5, 5], sq)); assert.ok(!M.inside([11, 5], sq));
  assert.deepEqual(M.labelSpot(sq), [5, 5, 5]);
  assert.ok(M.labelSpot(sq, [[[4, 4], [6, 4], [6, 6], [4, 6]]])[2] < 5, 'navnet undviger forbudte zoner');
  const f = M.frame({ zones: [{ points: sq }], paths: [], dock: null });
  assert.deepEqual(f.at(0, 10), [0, 0], 'nord er opad');
  assert.equal(M.trailPath(f, [[0, 0], [1, 0], [10, 10]]).match(/M/g).length, 2, 'lange huller i sporet tegnes ikke som en streg');
});
