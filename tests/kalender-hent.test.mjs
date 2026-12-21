// Læsning af kalendere: Outlook-links, udfoldning af gentagelser, cache ved fejl og nye aftaler.
import test from 'node:test';
import assert from 'node:assert/strict';
import ICAL from 'ical.js';
import { calName, nextColor, normalizeUrl, publicFeed, trimIcs } from '../supabase/functions/kalender/feeds.ts';
import { expandIcs } from '../supabase/functions/kalender/expand.ts';
import { overlaps, resetCache, snapshot } from '../supabase/functions/kalender/cache.ts';
import { buildIcs, fromLocal, validate } from '../supabase/functions/kalender/write.ts';

const cal = (...evs) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:x', 'X-WR-CALNAME:Rune\\, arbejde', ...evs.flatMap((e, i) => ['BEGIN:VEVENT', `UID:u${i}`, ...e, 'END:VEVENT']), 'END:VCALENDAR', ''].join('\r\n');
const FROM = new Date('2026-12-01T00:00:00Z'); const TO = new Date('2027-01-01T00:00:00Z');
const expand = (ics) => expandIcs(ICAL, ics, FROM, TO, 'Familie', '#000');

test('links: webcal og http bliver til https, interne adresser afvises', () => {
  assert.equal(normalizeUrl(' webcal://outlook.office365.com/a.ics '), 'https://outlook.office365.com/a.ics');
  assert.equal(normalizeUrl('http://example.com/a.ics'), 'https://example.com/a.ics');
  for (const u of ['https://localhost/a', 'https://192.168.1.50/a', 'https://[::1]/a', 'https://homey.local/a', 'ftp://example.com/a', 'hej', '']) assert.throws(() => normalizeUrl(u), undefined, u);
});
test('links: browseren får aldrig selve det hemmelige link', () => {
  const p = publicFeed({ id: '1', name: 'Rune', url: 'https://outlook.office365.com/hemmelig/a.ics', color: '#000', on: true });
  assert.equal(p.host, 'outlook.office365.com'); assert.doesNotMatch(JSON.stringify(p), /hemmelig/);
});
test('links: navn fra kalenderen og en farve, der ikke er i brug', () => {
  assert.equal(calName(cal()), 'Rune, arbejde'); assert.equal(calName('x'), '');
  const first = nextColor([]); assert.notEqual(nextColor([{ color: first }]), first);
});
test('gamle aftaler skæres fra, men gentagelser, der stadig kører, beholdes', () => {
  const s = trimIcs(cal(
    ['SUMMARY:Gammel', 'DTSTART;TZID=Romance Standard Time:20200101T100000', 'DTEND;TZID=Romance Standard Time:20200101T110000'], ['SUMMARY:Nu', 'DTSTART;TZID=Romance Standard Time:20261210T100000', 'DTEND;TZID=Romance Standard Time:20261210T110000'],
    ['SUMMARY:Ugentlig', 'DTSTART;TZID=Romance Standard Time:20200101T100000', 'RRULE:FREQ=WEEKLY'], ['SUMMARY:Stoppet', 'DTSTART;TZID=Romance Standard Time:20200101T100000', 'RRULE:FREQ=WEEKLY;UNTIL=20210101T000000Z'],
    ['SUMMARY:Gammel UTC', 'DTSTART:20200101T100000Z', 'DTEND:20200101T110000Z'], ['SUMMARY:Nu UTC', 'DTSTART:20261211T100000Z', 'DTEND:20261211T110000Z'],
    ['SUMMARY:Flyttet hertil', 'RECURRENCE-ID:20200101T100000Z', 'DTSTART:20261212T100000Z'], ['SUMMARY:Flyttet herfra', 'RECURRENCE-ID:20261212T100000Z', 'DTSTART:20280101T100000Z'],
    ['SUMMARY:Lang', 'DTSTART;VALUE=DATE:20261101', 'DTEND;VALUE=DATE:20261215']), FROM, TO);
  assert.deepEqual([...s.matchAll(/SUMMARY:(.*)\r/g)].map((m) => m[1]), ['Nu', 'Ugentlig', 'Nu UTC', 'Flyttet hertil', 'Flyttet herfra', 'Lang']);
  assert.match(s, /END:VCALENDAR/);
});
test('gentagelser foldes ud, aflyste og slettede forekomster er væk', () => {
  const r = expand(cal(['SUMMARY:Svømning', 'DTSTART:20261202T160000Z', 'DTEND:20261202T170000Z', 'RRULE:FREQ=WEEKLY;COUNT=4', 'EXDATE:20261209T160000Z'],
    ['SUMMARY:Aflyst', 'STATUS:CANCELLED', 'DTSTART:20261203T160000Z', 'DTEND:20261203T170000Z']));
  assert.deepEqual(r.map((e) => e.start.slice(0, 10)), ['2026-12-02', '2026-12-16', '2026-12-23']);
  assert.ok(r.every((e) => e.title === 'Svømning' && e.recurring));
});
test('heldagsaftaler beholder deres datoer', () => {
  const [e] = expand(cal(['SUMMARY:Jul', 'DTSTART;VALUE=DATE:20261224', 'DTEND;VALUE=DATE:20261227']));
  assert.deepEqual([e.allDay, e.start, e.end], [true, '2026-12-24', '2026-12-27']);
  assert.ok(overlaps(e, new Date('2026-12-26T00:00:00Z'), TO)); assert.ok(!overlaps(e, new Date('2026-12-27T00:00:00Z'), TO));
});

const ok = (name) => ({ title: name, start: '2026-12-21T10:00:00Z', end: '2026-12-21T11:00:00Z', allDay: false, calendar: name, color: '#000' });
const raw = (names, failed = []) => ({ events: names.map(ok), errors: failed.map((n) => `${n}: nede`), failed: new Set(failed), icloudFailed: false, cals: ['Familie', 'Skole'].map((name) => ({ name, color: '#000', url: 'x' })), feedNames: [] });
test('cache: samtidige kald deler én hentning, og svaret genbruges', async () => {
  resetCache(); let n = 0; const get = async () => { n++; return raw(['Familie', 'Skole']); };
  await Promise.all([snapshot('a', get), snapshot('a', get)]); await snapshot('a', get);
  assert.equal(n, 1); await snapshot('b', get); assert.equal(n, 2, 'nye indstillinger henter igen');
});
test('cache: fejler én kalender, vises dens sidste gode aftaler', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-21T10:00:00Z') }); resetCache();
  await snapshot('a', async () => raw(['Familie', 'Skole'])); t.mock.timers.tick(6 * 60000);
  const s = await snapshot('a', async () => raw(['Familie'], ['Skole']));
  assert.deepEqual(s.events.map((e) => e.title).sort(), ['Familie', 'Skole']); assert.deepEqual(s.stale, ['Skole']); assert.deepEqual(s.errors, []);
  t.mock.timers.tick(25 * 3600000);
  const old = await snapshot('a', async () => raw(['Familie'], ['Skole']));
  assert.deepEqual(old.events.map((e) => e.title), ['Familie'], 'efter et døgn er de for gamle'); assert.deepEqual(old.errors, ['Skole: nede']);
});

test('dansk tid tager højde for sommertid', () => {
  assert.equal(fromLocal('2026-12-12T16:00').toISOString(), '2026-12-12T15:00:00.000Z');
  assert.equal(fromLocal('2026-07-12T16:00').toISOString(), '2026-07-12T14:00:00.000Z');
});
test('nye aftaler tjekkes, før de gemmes', () => {
  assert.equal(validate({ title: 'Tandlæge', start: '2026-12-12T16:00' }), null);
  assert.ok(validate({ title: ' ', start: '2026-12-12T16:00' })); assert.ok(validate({ title: 'x', start: 'i morgen' })); assert.ok(validate({ title: 'x', start: '2026-12-12T16:00', allDay: true }));
});
test('en ny aftale kan læses igen med samme indhold', () => {
  const title = 'Møde; Rune, Lærke og en meget lang titel med æøå, der skal foldes over flere linjer';
  const [e] = expand(buildIcs('u1', { title, start: '2026-12-12T16:00', location: 'Skolen, lokale 2' }));
  assert.deepEqual([e.title, e.location, e.start, e.end], [title, 'Skolen, lokale 2', '2026-12-12T15:00:00.000Z', '2026-12-12T16:00:00.000Z']);
  const [d] = expand(buildIcs('u2', { title: 'Ferie', start: '2026-12-12', end: '2026-12-14', allDay: true }));
  assert.deepEqual([d.start, d.end], ['2026-12-12', '2026-12-15']);
});
