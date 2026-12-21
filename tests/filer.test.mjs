// Fanger glemte filer: alt, index.html og service workeren peger på, skal findes, og alle scripts skal med i offline-cachen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { Script } from 'node:vm';
import { read } from './browser.mjs';

const has = (f) => existsSync(new URL(`../${f}`, import.meta.url));
const assets = [...read('sw.js').match(/ASSETS = \[(.*?)\]/s)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
const html = read('index.html');
const local = [...html.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)="([^"]+)"/g)].map((m) => m[1]).filter((u) => !/^https?:/.test(u));

test('service workerens filer findes og står der kun én gang', () => {
  assert.ok(assets.length > 30);
  assert.deepEqual(assets.filter((f) => f !== './' && !has(f)), []);
  assert.equal(new Set(assets).size, assets.length);
});
test('index.html peger kun på filer, der findes', () => {
  assert.ok(local.length > 30);
  assert.deepEqual(local.filter((f) => !has(f)), []);
});
test('alle scripts og stylesheets i index.html er med i offline-cachen', () => {
  assert.deepEqual(local.filter((f) => /\.(js|css)$/.test(f) && !assets.includes(f)), []);
});
test('alle js-filer i roden kan læses', () => {
  for (const f of readdirSync(new URL('../', import.meta.url)).filter((n) => n.endsWith('.js'))) assert.doesNotThrow(() => new Script(read(f), { filename: f }), f);
});
test('id\'er i index.html er unikke', () => {
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), []);
});
