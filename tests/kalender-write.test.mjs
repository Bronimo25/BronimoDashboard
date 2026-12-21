// Rettelse af kalenderaftaler må kun ændre det, der bliver bedt om.
import test from 'node:test';
import assert from 'node:assert/strict';
import ICAL from 'ical.js';
import { updateEvent } from '../supabase/functions/kalender/write.ts';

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
