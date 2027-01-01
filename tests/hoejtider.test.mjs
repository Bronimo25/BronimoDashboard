// Højtidstemaerne: datoer (også skæve år), og at teksten kan læses på temaets knapper og kort.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, read } from './browser.mjs';

const { window } = load(['hoejtider.js']);
const H = window.Hoejtider;
const on = (s, b) => H.idag(new Date(`${s}T12:00`), b);

test('påskedag og de temaer, der følger den', () => {
  const ymd = (d) => d.toLocaleDateString('sv');
  assert.deepEqual([2026, 2027, 2028, 2038].map((y) => ymd(H.paaske(y))), ['2026-04-05', '2027-03-28', '2028-04-16', '2038-04-25']);
  assert.equal(on('2027-02-01'), 'fastelavn'); assert.equal(on('2027-02-07'), 'fastelavn'); assert.equal(on('2027-02-08'), 'standard');
  assert.equal(on('2027-03-21'), 'paaske'); assert.equal(on('2027-03-29'), 'paaske'); assert.equal(on('2027-03-30'), 'standard');
  assert.equal(on('2029-02-10'), 'fastelavn'); // falder sammen med Valentinsdag i 2029
  assert.equal(on('2029-02-12'), 'valentin');
});

test('faste højtider, årsskiftet og fødselsdag', () => {
  for (const [d, k] of [['2026-12-01', 'jul'], ['2026-12-26', 'jul'], ['2026-12-27', 'nytaar'], ['2027-01-02', 'nytaar'], ['2027-01-03', 'standard'], ['2027-06-23', 'sommer'], ['2027-08-08', 'sommer'], ['2027-10-31', 'halloween'], ['2027-11-01', 'standard']]) assert.equal(on(d), k, d);
  assert.equal(on('2026-12-24', true), 'foedselsdag');
  assert.equal(H.periodeTekst('nytaar', new Date('2027-01-01T12:00')), '27. dec – 2. jan');
});

test('alle figurer og hatte, temaerne bruger, findes', () => {
  for (const [k, t] of Object.entries(H.T)) {
    for (const f of [...(t.vis || []), ...(t.scene || []).map((s) => s[0])]) assert.ok(H.F[f], `${k}: ${f}`);
    if (t.hat) assert.ok(H.H[t.hat], `${k}: ${t.hat}`);
    for (const w of [390, 2560]) if (k !== 'standard') assert.ok(!/undefined|NaN/.test(H.kaede(t, w) + H.scene(t) + H.fald(t, 16)), k);
  }
});

test('tekst kan læses på knapper og kort i alle temaer', () => {
  const t = load(['hoejtider.js', 'theme.js']).window;
  for (const k of Object.keys(H.T)) for (const dark of [false, true]) {
    const v = t.Holiday.vars(k, dark), c = t.Theme.contrast;
    for (const [a, b] of [['--on-accent', '--accent-fill'], ['--accent', '--card'], ['--text', '--card'], ['--muted', '--card'], ['--on-bg', '--bg']]) assert.ok(c(v[a], v[b]) >= 4.5, `${k} ${dark ? 'mørk' : 'lys'} ${a}`);
  }
});

test('hver indstilling på siden hører til en fane, og ingen felter mangler', () => {
  const html = read('index.html'); const page = html.slice(html.indexOf('id="settings" data-side'), html.indexOf('</main>'));
  const tabs = new Set([...page.matchAll(/role="tab"[^>]*data-side="(\w+)"/g)].map((m) => m[1]));
  const cards = [...page.matchAll(/class="set-(?:card|themes)[^"]*" data-side="(\w+)"/g)].map((m) => m[1]);
  assert.equal(tabs.size, 7); assert.deepEqual(new Set(cards), tabs);
  for (const id of ['homeyToken', 'calPass', 'feedUrl', 'aulaLogin', 'fluidraSave', 'navimowSave', 'nightOn', 'restOn', 'dinnerVal', 'shopListPick', 'scaleRange', 'themePresets', 'asstOn', 'devicePicker', 'insideTempPick']) assert.ok(page.includes(`id="${id}"`), id);
});
