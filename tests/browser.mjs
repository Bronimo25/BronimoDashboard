// Indlæser dashboardets browserfiler i Node, så deres rene funktioner kan testes uden browser og uden ombygning.
// Siden er en attrap: ethvert element findes, husker det, der sættes på det, og gør ellers ingenting.
import { readFileSync } from 'node:fs';

process.env.TZ = 'Europe/Copenhagen'; // samme tidszone som køkkenskærmen, også når testene kører et andet sted
const root = new URL('../', import.meta.url);
export const read = (file) => readFileSync(new URL(file, root), 'utf8');

function fakeEl() {
  const props = { style: { setProperty() {}, removeProperty() {} }, dataset: {}, innerHTML: '', textContent: '', value: '', checked: false, open: false, children: [] };
  const el = new Proxy(function () {}, {
    get(_t, k) {
      if (k in props) return props[k];
      if (k === Symbol.iterator) return [][Symbol.iterator].bind([]);
      if (k === Symbol.toPrimitive) return () => 0;
      if (k === 'then') return undefined;
      if (k === 'querySelectorAll') return () => [];
      return el;
    },
    set(_t, k, v) { props[k] = v; return true; },
    apply: () => el,
  });
  return el;
}

// load(['weather.js'], { storage: { nøgle: værdi }, globals: { fetch }, win: { sb } }) -> { window, $ }
export function load(files, { storage = {}, globals = {}, win = {} } = {}) {
  const els = new Map();
  const $ = (sel) => { if (!els.has(sel)) els.set(sel, fakeEl()); return els.get(sel); };
  const store = new Map(Object.entries(storage).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
  const localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  const document = { querySelector: $, getElementById: (id) => $(`#${id}`), querySelectorAll: () => [], createElement: fakeEl, addEventListener() {}, dispatchEvent() {}, body: fakeEl(), documentElement: fakeEl(), readyState: 'complete', hidden: false };
  const window = { addEventListener() {}, dispatchEvent() {}, innerWidth: 2560, matchMedia: () => ({ matches: false, addEventListener() {} }), Auth: { onReady() {} } };
  window.Dash = {
    LOCALE: 'da-DK', $, esc: String, cardStatus() {}, detail() {}, renderWhenIdle() {},
    sameDay: (a, b) => a.toDateString() === b.toDateString(),
    cap: (s) => s.charAt(0).toUpperCase() + s.slice(1),
    addDays: (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; },
  };
  Object.assign(window, win);
  const env = {
    window, document, localStorage, setInterval: () => 0, requestAnimationFrame: () => 0,
    fetch: async () => { throw new Error('intet net i testene'); }, console: { ...console, warn() {} }, ...globals,
  };
  for (const f of files) new Function(...Object.keys(env), `${read(f)}\n//# sourceURL=${f}`)(...Object.values(env));
  return { window, $, localStorage };
}
