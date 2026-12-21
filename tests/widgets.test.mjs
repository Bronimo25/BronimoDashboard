// Rene regler i widgetterne: vejr, todo, tilbud, strømpris, kalender og affald, farver.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './browser.mjs';

const at = (t, time) => t.mock.timers.enable({ apis: ['Date'], now: new Date(time) }); // dansk tid

test('vejr: "Regn fra", "Regn til" og ingen regn', (t) => {
  at(t, '2026-12-21T10:20');
  const { rainHint } = load(['weather.js']).window.Weather;
  const h = (wet) => ({ time: Array.from({ length: 24 }, (_, i) => `2026-12-21T${String(i).padStart(2, '0')}:00`), precipitation: Array.from({ length: 24 }, (_, i) => (wet(i) ? 0.5 : 0)) });
  assert.equal(rainHint(h((i) => i >= 14)), 'Regn fra kl. 14');
  assert.equal(rainHint(h((i) => i < 13)), 'Regn til kl. 13');
  assert.equal(rainHint(h(() => true)), 'Regn de næste timer');
  assert.equal(rainHint(h((i) => i < 9)), '', 'regn, der er overstået, tæller ikke');
  assert.equal(rainHint(null), '');
});
test('vejr: koder oversættes til dansk', () => {
  const { wmo } = load(['weather.js']).window.Weather;
  assert.deepEqual([0, 3, 45, 53, 81, 75, 96].map((c) => wmo(c)[1]), ['Klart', 'Overskyet', 'Tåge', 'Støvregn', 'Regn', 'Sne', 'Torden']);
});

test('todo: gentagelser rammer rigtig dato', (t) => {
  at(t, '2026-12-21T12:00');
  const { nextDue } = load(['todo.js']).window.Todo;
  assert.equal(nextDue({ due: '2026-12-21', repeat: 'daily' }), '2026-12-22');
  assert.equal(nextDue({ due: '2026-12-21', repeat: 'weekly', repeat_every: 2 }), '2027-01-04');
  assert.equal(nextDue({ due: '2027-01-31', repeat: 'monthly' }), '2027-02-28');
  assert.equal(nextDue({ due: '2028-02-29', repeat: 'yearly' }), '2029-02-28');
  assert.equal(nextDue({ due: '2026-10-01', repeat: 'weekly' }), '2026-12-28', 'en gammel opgave får en dato i fremtiden');
});

test('tilbud: ordmatch', () => {
  const { matches } = load(['tilbud.js']).window.Tilbud;
  const m = (q, name) => matches(q, { name });
  assert.ok(m('mælk', 'Arla letmælk')); assert.ok(m('ost', 'Ost i skiver'));
  assert.ok(!m('ost', 'Leverpostej'), '3 bogstaver skal stå først i ordet');
  assert.ok(!m('øko mælk', 'Letmælk'), 'alle ord skal findes');
  assert.ok(!m('øl', 'Øl'), 'under 3 bogstaver søges der ikke på');
  assert.ok(matches('arla', { name: 'Skyr', brand: 'Arla' }));
});
test('tilbud: priser i kroner', () => {
  const { kr } = load(['tilbud.js']).window.Tilbud;
  assert.equal(kr(1200), '12 kr'); assert.equal(kr(1295), '12,95 kr'); assert.equal(kr(null), '');
});

const RAW = { records: Array.from({ length: 96 }, (_, i) => ({ TimeDK: `2026-12-21T${String(i >> 2).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}:00`, DayAheadPriceDKK: (i >> 2) * 100 })) };
const energy = (costs) => load(['energy.js'], { storage: costs ? { 'bronimo.homey.priceCosts': costs } : {}, globals: { fetch: async () => new Response(JSON.stringify(RAW)) } }).window.Energy;
test('strøm: prisen er spot med Homeys tillæg', async (t) => {
  at(t, '2026-12-21T10:20');
  const E = energy({ expr: '{{([[price]]*1.25)+0.5}}', area: 'DK1' }); await E.loadPrices(true);
  assert.equal(E.priceNow(), 1.75); // 1000 kr/MWh = 1 kr spot
  assert.equal(E.priceNow(new Date('2026-12-21T04:59')), 1);
  assert.equal(E.priceNow(new Date('2026-12-23T04:00')), null);
  const up = E.upcoming();
  assert.equal(up.length, 96 - 41); assert.equal(up[0].mins, 15);
});
test('strøm: en formel med andet end tal og regnetegn køres ikke', async (t) => {
  at(t, '2026-12-21T10:20');
  const E = energy({ expr: '{{globalThis.hacket = 1}}', area: 'DK1' }); await E.loadPrices(true);
  assert.equal(E.priceNow(), 1.43, 'standardtillægget bruges'); assert.equal(globalThis.hacket, undefined);
});

const ev = (title, start, end, calendar = 'Familie') => ({ title, start, end, allDay: start.length === 10, calendar });
const calendar = (events) => load(['calendar.js'], { storage: { 'bronimo.calendar.cache': { at: Date.now(), data: { events, calendars: [{ name: 'Familie', color: '#123456' }] } } } });
test('kalender: I dag-kortet viser kommende aftaler, ikke overståede, madplan eller affald', (t) => {
  at(t, '2026-12-21T12:00');
  const { Calendar: C } = calendar([
    ev('Overstået', '2026-12-21T08:00', '2026-12-21T09:00'), ev('Svømning', '2026-12-21T16:00', '2026-12-21T17:00'),
    ev('Ferie', '2026-12-20', '2026-12-23'), ev('Tandlæge', '2026-12-22T09:00', '2026-12-22T10:00'), ev('Senere', '2026-12-24T09:00', '2026-12-24T10:00'),
    ev('Lasagne', '2026-12-21', '2026-12-22', 'Madplan'), ev('Papir', '2026-12-22', '2026-12-23', 'Tømning'),
  ]).window;
  assert.deepEqual(C.upcoming().map((x) => [x.e.title, x.day]), [['Ferie', 0], ['Svømning', 0], ['Tandlæge', 1]]);
  assert.equal(C.upcoming()[1].color, '#123456');
  assert.equal(C.meal(0), 'Lasagne'); assert.equal(C.meal(1), '', 'heldag slutter dagen før slutdatoen');
});
for (const [time, want] of [['2026-12-21T14:59', false], ['2026-12-21T15:00', true], ['2026-12-22T08:59', true], ['2026-12-22T09:00', false]]) {
  test(`affald: banneret er ${want ? 'fremme' : 'skjult'} ${time.slice(8).replace('T', '. kl. ')}, når der tømmes den 22.`, (t) => {
    at(t, time);
    const banner = calendar([ev('Papir', '2026-12-22', '2026-12-23', 'Tømning')]).$('#wasteBanner');
    assert.equal(banner.hidden, !want);
  });
}

test('farver: kontrasten regnes efter WCAG', () => {
  const { contrast } = load(['theme.js']).window.Theme;
  assert.equal(Math.round(contrast('#000000', '#ffffff')), 21); assert.equal(contrast('#123456', '#123456'), 1);
});
