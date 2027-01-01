// Rettelse af kalenderaftaler må kun ændre det, der bliver bedt om.
import test from 'node:test';
import assert from 'node:assert/strict';
import ICAL from 'ical.js';
import { expandIcs } from '../supabase/functions/kalender/expand.ts';
import { deleteEvent, updateEvent } from '../supabase/functions/kalender/write.ts';

const wrap = (lines) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Apple//DA', 'BEGIN:VEVENT', 'UID:u1', 'DTSTAMP:20261201T080000Z', 'SEQUENCE:2', ...lines, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
const TIMED = wrap(['SUMMARY:Tandlæge', 'DTSTART;TZID=Europe/Copenhagen:20261210T140000', 'DTEND;TZID=Europe/Copenhagen:20261210T144500',
  'LOCATION:Gammel vej 1', 'X-APPLE-STRUCTURED-LOCATION;VALUE=URI:geo:55.1,12.1', 'DESCRIPTION:Husk sygesikring\\, og nøgler', 'URL:https://example.com/x',
  'ATTENDEE;CN=Test:mailto:test@example.com', 'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT30M', 'DESCRIPTION:Alarm', 'END:VALARM']);
const allDay = (from, to) => wrap(['SUMMARY:Ferie', `DTSTART;VALUE=DATE:${from}`, ...(to ? [`DTEND;VALUE=DATE:${to}`] : []), 'DESCRIPTION:Note']);

async function update(ics, patch) {
  let out;
  const dav = { find: async () => ({ href: 'https://x/u1.ics', etag: '"1"', ics }), put: async (_u, body, etag) => { assert.equal(etag, '"1"'); out = body; } };
  await updateEvent(ICAL, dav, { url: 'https://x/', name: 'Familie', color: '#000' }, 'u1', patch);
  const ve = new ICAL.Component(ICAL.parse(out)).getFirstSubcomponent('vevent');
  return { ve, v: (p) => ve.getFirstPropertyValue(p)?.toString() ?? null, ics: out };
}
const keepsExtras = ({ ve, v }) => {
  assert.equal(v('description'), 'Husk sygesikring, og nøgler');
  assert.equal(v('url'), 'https://example.com/x');
  assert.ok(ve.getFirstProperty('attendee'));
  assert.equal(ve.getAllSubcomponents('valarm').length, 1);
};

test('ny titel beholder noter, alarm, deltager, link og tid', async () => {
  const r = await update(TIMED, { title: 'Tandlæge, Filippa' });
  keepsExtras(r);
  assert.equal(r.v('summary'), 'Tandlæge, Filippa');
  assert.match(r.ics, /DTSTART;TZID=Europe\/Copenhagen:20261210T140000/);
  assert.ok(r.ve.getFirstProperty('x-apple-structured-location'));
  assert.equal(r.v('sequence'), '3');
});
test('flyttet tid bevarer varighed og resten', async () => {
  const r = await update(TIMED, { start: '2026-12-11T09:00', allDay: false });
  keepsExtras(r);
  assert.equal(r.v('dtstart'), '2026-12-11T08:00:00Z');
  assert.equal(r.v('dtend'), '2026-12-11T08:45:00Z');
  assert.equal(r.ve.getAllProperties('dtstart').length, 1);
});
test('nyt sted fjerner det gamle kortpunkt', async () => {
  const r = await update(TIMED, { location: 'Ny vej 2' });
  keepsExtras(r);
  assert.equal(r.v('location'), 'Ny vej 2');
  assert.equal(r.ve.getFirstProperty('x-apple-structured-location'), null);
});
test('heldagsaftale flyttet tidligere bliver ikke længere', async () => {
  const r = await update(allDay('20261210', '20261211'), { start: '2026-12-08', allDay: true });
  assert.equal(r.v('dtstart'), '2026-12-08'); assert.equal(r.v('dtend'), '2026-12-09');
  assert.match(r.ics, /DTSTART;VALUE=DATE:20261208/); assert.equal(r.v('description'), 'Note');
});
test('flerdagsaftale flyttet senere beholder alle dage', async () => {
  const r = await update(allDay('20261210', '20261213'), { start: '2026-12-30', allDay: true });
  assert.equal(r.v('dtstart'), '2026-12-30'); assert.equal(r.v('dtend'), '2027-01-02');
});
test('heldagsaftale uden slutdato kan flyttes', async () => {
  const r = await update(allDay('20261210'), { start: '2026-12-12', allDay: true });
  assert.equal(r.v('dtend'), '2026-12-13');
});
test('heldag laves om til klokkeslæt', async () => {
  const r = await update(allDay('20261210', '20261211'), { start: '2026-12-10T10:00', allDay: false });
  assert.equal(r.v('dtstart'), '2026-12-10T09:00:00Z'); assert.equal(r.v('dtend'), '2026-12-10T10:00:00Z');
});
test('gentagne aftaler røres ikke', async () => {
  await assert.rejects(update(TIMED.replace('SEQUENCE:2', 'RRULE:FREQ=WEEKLY'), { title: 'x' }), /Gentagne/);
});

/* ---------- Gentagne aftaler ---------- */
const VTZ = ['BEGIN:VTIMEZONE', 'TZID:Europe/Copenhagen', 'BEGIN:DAYLIGHT', 'TZOFFSETFROM:+0100', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU', 'DTSTART:19810329T020000', 'TZNAME:CEST', 'TZOFFSETTO:+0200', 'END:DAYLIGHT',
  'BEGIN:STANDARD', 'TZOFFSETFROM:+0200', 'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU', 'DTSTART:19961027T030000', 'TZNAME:CET', 'TZOFFSETTO:+0100', 'END:STANDARD', 'END:VTIMEZONE'];
const TZS = 'TZID=Europe/Copenhagen';
const cal2 = (...evs) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Apple//DA', ...VTZ, ...evs.flatMap((e) => ['BEGIN:VEVENT', 'UID:s1', 'DTSTAMP:20270101T080000Z', ...e, 'END:VEVENT']), 'END:VCALENDAR'].join('\r\n');
// Hver tirsdag 16-17 hen over skiftet til sommertid; 9. marts er slettet, og 16. marts er flyttet til kl. 18
const SWIM = ['SUMMARY:Svømning', `DTSTART;${TZS}:20270302T160000`, `DTEND;${TZS}:20270302T170000`, 'RRULE:FREQ=WEEKLY;UNTIL=20270413T140000Z', `EXDATE;${TZS}:20270309T160000`, 'DESCRIPTION:Husk briller'];
const MOVED = ['SUMMARY:Svømning', `RECURRENCE-ID;${TZS}:20270316T160000`, `DTSTART;${TZS}:20270316T180000`, `DTEND;${TZS}:20270316T190000`];
const SERIES = cal2(SWIM, MOVED);
const DAYS = cal2(['SUMMARY:Ferie', 'DTSTART;VALUE=DATE:20270301', 'DTEND;VALUE=DATE:20270302', 'RRULE:FREQ=DAILY;COUNT=4']);
const at = (e) => (e.allDay ? e.start : new Date(e.start).toLocaleString('sv-SE', { timeZone: 'Europe/Copenhagen' }).slice(5, 16)) + (e.title === 'Svømning' || e.title === 'Ferie' ? '' : ` ${e.title}`);
const list = (ics) => expandIcs(ICAL, ics, new Date('2027-02-01'), new Date('2027-06-01'), 'F', '#000');
const A = { url: 'https://x/a/', name: 'A', color: '#000' }; const B = { url: 'https://x/b/', name: 'B', color: '#000' };
function server(ics, failRemove = false) {
  const store = new Map([['https://x/a/1.ics', ics]]);
  return { store, find: async () => ({ href: 'https://x/a/1.ics', etag: '"1"', ics }), put: async (u, body) => { store.set(u, body); }, remove: async (u) => { if (failRemove && u.includes('/a/')) throw new Error('nede'); store.delete(u); } };
}
async function change(ics, fn) { const s = server(ics); const r = await fn(s); const out = [...s.store.values()][0]; return { r, out, days: out ? list(out).map(at) : [] }; }
const ALL = ['03-02 16:00', '03-16 18:00', '03-23 16:00', '03-30 16:00', '04-06 16:00', '04-13 16:00'];

test('serie: hver gang har sit eget id', () => {
  assert.deepEqual(list(SERIES).map(at), ALL);
  assert.deepEqual(list(SERIES).slice(0, 2).map((e) => e.rid), ['2027-03-02T16:00:00', '2027-03-16T16:00:00']);
});
test('serie: uden valgt omfang røres den ikke', async () => {
  await assert.rejects(updateEvent(ICAL, server(SERIES), A, 's1', { title: 'x' }), /Gentagne/);
  await assert.rejects(deleteEvent(ICAL, server(SERIES), A, 's1'), /Gentagne/);
});
test('serie: kun én gang flyttes til en anden dag', async () => {
  const x = await change(SERIES, (s) => updateEvent(ICAL, s, A, 's1', { title: 'Stævne', start: '2027-04-07T10:00', end: '2027-04-07T12:30' }, { scope: 'one', rid: '2027-04-06T16:00:00' }));
  assert.deepEqual(x.days, ['03-02 16:00', '03-16 18:00', '03-23 16:00', '03-30 16:00', '04-07 10:00 Stævne', '04-13 16:00']);
  assert.match(x.out, /RECURRENCE-ID;TZID=Europe\/Copenhagen:20270406T160000/);
  assert.equal(x.out.match(/Husk briller/g).length, 2, 'noten følger med');
  // Fortryd: samme gang tilbage på plads
  const y = await change(x.out, (s) => updateEvent(ICAL, s, A, 's1', { title: 'Svømning', start: '2027-04-06T16:00', end: '2027-04-06T17:00' }, { scope: 'one', rid: '2027-04-06T16:00:00' }));
  assert.deepEqual(y.days, ALL); assert.equal(y.out.match(/RECURRENCE-ID/g).length, 2);
});
test('serie: kun titlen på én gang, tiden står', async () => {
  const x = await change(SERIES, (s) => updateEvent(ICAL, s, A, 's1', { title: 'Prøve' }, { scope: 'one', rid: '2027-04-13T16:00:00' }));
  assert.equal(x.days.at(-1), '04-13 16:00 Prøve'); assert.equal(x.days.length, 6);
});
test('serie: en gang, der allerede er flyttet, rettes uden at blive dobbelt', async () => {
  const x = await change(SERIES, (s) => updateEvent(ICAL, s, A, 's1', { start: '2027-03-16T19:00', end: '2027-03-16T20:00' }, { scope: 'one', rid: '2027-03-16T16:00:00' }));
  assert.deepEqual(x.days, ALL.with(1, '03-16 19:00'));
});
test('serie: nyt klokkeslæt for alle, også efter sommertid; slettede og flyttede gange bevares', async () => {
  const x = await change(SERIES, (s) => updateEvent(ICAL, s, A, 's1', { title: 'Vandpolo', location: 'Hallen', start: '17:30', end: '19:00' }, { scope: 'all', rid: '2027-03-30T16:00:00' }));
  assert.deepEqual(x.days, ['03-02 17:30 Vandpolo', '03-16 18:00 Vandpolo', '03-23 17:30 Vandpolo', '03-30 17:30 Vandpolo', '04-06 17:30 Vandpolo', '04-13 17:30 Vandpolo']);
  const e = list(x.out)[0]; assert.equal(new Date(e.end) - new Date(e.start), 90 * 60000); assert.equal(e.location, 'Hallen');
  assert.equal(x.r.rid, '2027-03-30T17:30:00');
  const y = await change(x.out, (s) => updateEvent(ICAL, s, A, 's1', { title: 'Svømning', location: null, start: '16:00', end: '17:00' }, { scope: 'all', rid: x.r.rid }));
  assert.deepEqual(y.days, ALL); assert.equal(list(y.out)[0].location, undefined);
});
test('serie: slet én gang, denne og følgende, eller alle', async () => {
  const del = (ics, scope, rid) => change(ics, (s) => deleteEvent(ICAL, s, A, 's1', { scope, rid }));
  assert.deepEqual((await del(SERIES, 'one', '2027-03-23T16:00:00')).days, ALL.toSpliced(2, 1));
  assert.deepEqual((await del(SERIES, 'one', '2027-03-16T16:00:00')).days, ALL.toSpliced(1, 1), 'den flyttede gang');
  assert.deepEqual((await del(SERIES, 'following', '2027-03-30T16:00:00')).days, ALL.slice(0, 3));
  assert.equal((await del(SERIES, 'following', '2027-03-02T16:00:00')).out, undefined, 'fra den første gang = det hele');
  assert.equal((await del(SERIES, 'all')).out, undefined);
  assert.deepEqual((await del(DAYS, 'one', '2027-03-02')).days, ['2027-03-01', '2027-03-03', '2027-03-04']);
  assert.deepEqual((await del(DAYS, 'following', '2027-03-03')).days, ['2027-03-01', '2027-03-02']);
  await assert.rejects(del(SERIES, 'one', '2027-03-24T16:00:00'), /Fandt ikke den dag/);
});
test('serie: én heldag flyttes', async () => {
  const x = await change(DAYS, (s) => updateEvent(ICAL, s, A, 's1', { start: '2027-03-10', end: '2027-03-11' }, { scope: 'one', rid: '2027-03-04' }));
  assert.deepEqual(x.days, ['2027-03-01', '2027-03-02', '2027-03-03', '2027-03-10']); assert.equal(list(x.out).at(-1).end, '2027-03-12');
});
test('flyt til en anden kalender: kopi først, så slettes originalen', async () => {
  const s = server(SERIES); const r = await updateEvent(ICAL, s, A, 's1', {}, { scope: 'all', rid: '2027-03-02T16:00:00', to: B });
  assert.equal(s.store.size, 1); const [[url, ics]] = s.store; assert.match(url, /^https:\/\/x\/b\//);
  assert.deepEqual(list(ics).map(at), ALL); assert.notEqual(r.uid, 's1'); assert.ok(list(ics).every((e) => e.uid === r.uid));
  const bad = server(SERIES, true); await assert.rejects(updateEvent(ICAL, bad, A, 's1', {}, { scope: 'all', rid: '2027-03-02T16:00:00', to: B }), /nede/);
  assert.deepEqual([...bad.store.keys()], ['https://x/a/1.ics'], 'fejler sletningen, findes aftalen kun ét sted');
  await assert.rejects(updateEvent(ICAL, server(TIMED), A, 'u1', {}, { to: B }), /inviterede/);
});
test('stedet kan fjernes', async () => {
  const r = await update(TIMED, { location: null }); keepsExtras(r);
  assert.equal(r.v('location'), null); assert.equal(r.ve.getFirstProperty('x-apple-structured-location'), null);
});
