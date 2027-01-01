// Træk og slip (layout.js): træet af rækker og kolonner. Filen køres med en lille attrap af siden.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const any = new Proxy(function () {}, {
  get: (_, k) => (k === Symbol.toPrimitive ? () => '' : k === Symbol.iterator ? function* () {} : k === 'length' ? 0 : any),
  set: () => true, apply: () => any, construct: () => any,
});
function load() {
  const window = { addEventListener() {}, matchMedia: () => ({ matches: false }), innerWidth: 1000, innerHeight: 800 };
  const document = { createElement: () => any, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, head: any, body: any, documentElement: any };
  const ctx = vm.createContext({ window, document, localStorage: { getItem: () => null, setItem() {} }, navigator: {}, Event: class {}, CSS: { escape: String }, Element: class {}, MutationObserver: class { observe() {} disconnect() {} }, setTimeout: () => 0, clearTimeout() {}, clearInterval() {}, console });
  vm.runInContext(readFileSync(new URL('../layout.js', import.meta.url), 'utf8'), ctx);
  return window.Layout.tree;
}
const T = load();
const plain = (x) => JSON.parse(JSON.stringify(x));
// Kalender til venstre, todo over indkøb til højre
const start = () => T.derive([{ id: 'kal', x: 0, y: 0, w: 600, h: 400 }, { id: 'todo', x: 612, y: 0, w: 388, h: 194 }, { id: 'ind', x: 612, y: 206, w: 388, h: 194 }]);

test('derive læser rækker og kolonner fra skærmen', () => {
  const t = plain(start());
  assert.equal(t.d, 'r'); assert.equal(t.k[0].id, 'kal'); assert.equal(t.k[1].d, 'c');
  assert.deepEqual(plain(T.leaves(t)), ['kal', 'todo', 'ind']);
});

test('place fylder hele fladen uden huller og overlap', () => {
  const { rects } = T.place(start(), 0, 0, 1000, 400, 12);
  const sum = Object.values(rects).reduce((n, r) => n + r.w * r.h, 0);
  assert.ok(Math.abs(sum + 12 * 400 + 12 * rects.todo.w - 1000 * 400) < 1);
  assert.ok(Math.abs(rects.todo.x - (rects.kal.w + 12)) < 0.1);
});

test('byt, flyt og skjul bevarer de andre kort', () => {
  assert.deepEqual(plain(T.leaves(T.swap(start(), 'kal', 'ind'))), ['ind', 'todo', 'kal']);
  const moved = T.insert(T.without(start(), 'ind'), 'kal', 'l', 'ind');
  assert.deepEqual(plain(T.leaves(moved)), ['ind', 'kal', 'todo']);
  assert.deepEqual(plain(T.leaves(T.without(start(), 'todo'))), ['kal', 'ind']);
  assert.deepEqual(plain(T.leaves(start())), ['kal', 'todo', 'ind']);
});

test('edgeOf: midten bytter, kanten lægger ved siden af', () => {
  const r = { x: 0, y: 0, w: 100, h: 100 };
  assert.equal(T.edgeOf(r, 50, 50), ''); assert.equal(T.edgeOf(r, 5, 50), 'l'); assert.equal(T.edgeOf(r, 50, 97), 'b');
});

test('mergeOrder: nye menupunkter kommer ind efter deres nabo, forsvundne ryger ud', () => {
  assert.deepEqual(plain(T.mergeOrder(['mad', 'hjem', 'gammel'], ['hjem', 'mad', 'tilbud'])), ['mad', 'tilbud', 'hjem']);
  assert.deepEqual(plain(T.mergeOrder(null, ['hjem', 'mad'])), ['hjem', 'mad']);
});
