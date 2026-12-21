// Homey-adresser og skiftet mellem lokalt netværk og Homeys cloud.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './browser.mjs';

const CFG = { address: '192.168.1.50', cloudId: 'abc123', token: 't' };
const LOCAL = 'https://192-168-1-50.homey.homeylocal.com'; const CLOUD = 'https://abc123.connect.athom.com';
function homey(answer) {
  const calls = [];
  const fetch = async (url) => { const base = new URL(url).origin; calls.push(base); return answer(base); };
  return { H: load(['homey.js'], { globals: { fetch } }).window.Homey, calls };
}
const ok = () => new Response('{"d1":{}}');

test('IP-adresse og Homey-ID bliver til de rigtige adresser', () => {
  const { H } = homey(ok);
  assert.equal(H.baseUrl(' 192.168.1.50/ '), LOCAL);
  assert.equal(H.baseUrl('https://homey.example/'), 'https://homey.example');
  assert.equal(H.cloudUrl('abc123'), CLOUD);
  assert.equal(H.baseUrl(''), ''); assert.equal(H.cloudUrl(null), '');
});
test('lokalt bruges først, når det virker', async () => {
  const { H, calls } = homey(ok);
  assert.deepEqual(await H.getDevices(CFG), { d1: {} });
  assert.deepEqual(calls, [LOCAL]); assert.equal(H.currentRoute(), 'local');
});
test('er Homey ikke på netværket, bruges cloud, og næste kald går direkte dertil', async () => {
  const { H, calls } = homey((base) => { if (base === LOCAL) throw new TypeError('net'); return ok(); });
  await H.getDevices(CFG); await H.getDevices(CFG);
  assert.deepEqual(calls, [LOCAL, CLOUD, CLOUD]); assert.equal(H.currentRoute(), 'cloud');
});
test('en afvist nøgle prøves ikke igen via cloud', async () => {
  const { H, calls } = homey(() => new Response('', { status: 401 }));
  await assert.rejects(H.getDevices(CFG), /afvist/); assert.deepEqual(calls, [LOCAL]);
});
test('svarer ingen af vejene, er fejlen forståelig', async () => {
  const { H } = homey(() => { throw new TypeError('net'); });
  await assert.rejects(H.getDevices(CFG), /hverken lokalt eller via cloud/);
  await assert.rejects(H.getDevices({}), /ikke sat op/);
});
