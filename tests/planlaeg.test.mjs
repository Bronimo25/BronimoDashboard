// Planlæg: ugetavlen, tegnet med rigtige rækker fra en attrap af Supabase og kalender-funktionen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './browser.mjs';

const timed = (calendar, title, start, end, location = '') => ({ uid: title, calendar, title, start, end, allDay: false, location });
const day = (calendar, title, start, end) => ({ uid: title, calendar, title, start, end, allDay: true });
const CONFLICT = [timed('Rune arbejde', 'Kundebesøg', '2027-01-06T11:00', '2027-01-06T14:00', 'Aarhus'), timed('Lærke arbejde', 'Kursus', '2027-01-06T09:00', '2027-01-06T16:00', 'Odense')];

async function plan(t, events, { tables = {}, storage = {} } = {}) {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2027-01-05T10:20') }); // tirsdag i uge 1
  const query = (data) => { const q = { then: (ok) => ok({ data, error: null }) }; for (const k of ['select', 'order', 'gte', 'eq', 'maybeSingle']) q[k] = () => q; return q; };
  const channel = { on: () => channel, subscribe() {} };
  const calendars = [...new Set(events.map((e) => e.calendar))].map((name) => ({ name, color: '#88aabb', feed: /arbejde/.test(name) }));
  const sb = { from: (n) => query(n === 'plan_settings' ? null : tables[n] || []), channel: () => channel, functions: { invoke: async () => ({ data: { configured: true, maxDays: 200, calendars, events } }) } };
  const colors = ['Rune', 'Lærke', 'Filippa', 'William', 'Fælles', 'Børn'];
  const hit = (n) => colors.find((c) => String(n).includes(c));
  const { $, window } = load(['planlaeg.js'], { storage, win: { sb, People: { is: (n) => !!hit(n), color: (n) => hit(n) || 'grå' }, Auth: { onReady: (fn) => fn() } } });
  await new Promise((r) => setImmediate(r));
  return { body: $('#planBody').innerHTML, alerts: $('#planAlerts').innerHTML, year: $('#freeYear').innerHTML, list: $('#freeBody').innerHTML, P: window.Planlaeg };
}

test('planlæg: børnenes og de fælles aftaler og aftensmaden er med i ugen', async (t) => {
  const { body, P } = await plan(t, [timed('Filippa', 'Svømning', '2027-01-05T16:00', '2027-01-05T17:00'), timed('Familie', 'Hos mormor', '2027-01-09T17:00', '2027-01-09T20:00'), day('Madplan', 'Tacos', '2027-01-06', '2027-01-07')]);
  for (const x of ['Svømning', '16.00–17.00', 'Hos mormor', 'Tacos']) assert.ok(body.includes(x), x);
  assert.equal(P.kidOf({ calendar: 'Familie', title: 'William til fodbold' }), 'William');
  assert.equal(P.kidOf({ calendar: 'Familie', title: 'Hos mormor' }), 'Fælles');
});
test('planlæg: kalendere slået fra på Hjem vises heller ikke her', async (t) => {
  const { body } = await plan(t, [timed('Naboer', 'Gadefest', '2027-01-09T17:00', '2027-01-09T20:00')], { storage: { 'bronimo.calendar.hidden': ['Naboer'] } });
  assert.ok(!body.includes('Gadefest'));
});
test('planlæg: bil-konflikt spørger én gang, også når bilen er fast, og tier når I har valgt', async (t) => {
  assert.equal((await plan(t, CONFLICT)).alerts.match(/Hvem tager bilen/g).length, 1);
  t.mock.timers.reset();
  assert.match((await plan(t, CONFLICT, { tables: { plan_car_weekly: [{ weekday: 3, driver: 'Rune' }] } })).alerts, /Hvem tager bilen/);
  t.mock.timers.reset();
  assert.equal((await plan(t, CONFLICT, { tables: { plan_car: [{ day: '2027-01-06', driver: 'Rune' }] } })).alerts, '');
});
test('planlæg: en konflikt på en dag der er gået, kræver ikke svar', async (t) => {
  const old = CONFLICT.map((e) => ({ ...e, start: e.start.replace('-06T', '-04T'), end: e.end.replace('-06T', '-04T') }));
  assert.equal((await plan(t, old)).alerts, '');
});
test('planlæg: ferie vises som bånd, og aftaler over midnat får rigtige klokkeslæt', async (t) => {
  const { year, P } = await plan(t, [day('Rune arbejde', 'Ferie', '2027-02-12', '2027-02-19'), day('Lærke arbejde', 'Ferie', '2027-02-12', '2027-02-19')]);
  assert.match(year, /Næste ferie sammen/); assert.match(year, /12\.–1[48]\.|12\.–\d+\. feb/);
  const e = { s: new Date('2027-01-05T22:00'), e: new Date('2027-01-06T02:00') };
  assert.equal(P.timeTxt(e, new Date('2027-01-05T00:00')), '22.00–');
  assert.equal(P.timeTxt(e, new Date('2027-01-06T00:00')), '–02.00');
});

test('fri og ferie: hver ferie kan trykkes på, Outlook er låst, og sammenlagte husker alle deres aftaler', async (t) => {
  const { year, list } = await plan(t, [day('Filippa', 'Påskeferie', '2027-03-22', '2027-03-23'), day('Rune arbejde', 'Vacation', '2027-03-08', '2027-03-11'), day('Lærke', 'Ferie', '2027-02-01', '2027-02-06'), day('Lærke arbejde', 'Ferie', '2027-02-03', '2027-02-08')]);
  const parts = (html) => [...html.matchAll(/data-parts="(\[.*?\])"/g)].map((m) => JSON.parse(m[1])); // attrappens esc ændrer ikke anførselstegn
  assert.deepEqual(parts(list).map((p) => p.length), [2, 1, 1]);
  assert.equal(parts(year).length, 3);
  const row = (x) => list.split('<button').find((r) => r.includes(x));
  assert.ok(row('Vacation').includes('rettes i Outlook'));
  for (const x of ['Påskeferie', 'Lærke: Ferie']) assert.ok(!row(x).includes('rettes i Outlook'), x);
});
