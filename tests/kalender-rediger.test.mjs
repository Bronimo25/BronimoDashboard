// Felterne i "Ret aftale": kun det ændrede sendes, og datoer og tider regnes rigtigt.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './browser.mjs';

const { fromEvent, moveStart, problem, diff, blank } = load(['kalender-rediger.js'], { win: { BronimoSheet: { drag() {} } } }).window.CalEdit.pure;
const EV = { title: 'Tandlæge', calendar: 'William', allDay: false, s: new Date('2027-01-05T14:00'), e: new Date('2027-01-05T14:45') };
const F = fromEvent(EV);

test('en aftale læses ind i dansk tid', () => {
  assert.deepEqual(F, { title: 'Tandlæge', location: '', cal: 'William', allDay: false, d1: '2027-01-05', t1: '14:00', d2: '2027-01-05', t2: '14:45' });
  const h = fromEvent({ title: 'Ferie', calendar: 'F', allDay: true, s: new Date(2027, 1, 8), e: new Date(2027, 1, 13) });
  assert.deepEqual([h.d1, h.d2], ['2027-02-08', '2027-02-12'], 'sidste dag er med');
});
test('uden ændringer sendes ingenting', () => {
  assert.deepEqual(diff(F, { ...F }), {}); assert.deepEqual(diff(F, { ...F, title: 'Tandlæge ' }), {});
});
test('kun det ændrede sendes, og et tømt sted fjernes', () => {
  assert.deepEqual(diff(F, { ...F, title: 'Læge' }), { title: 'Læge' });
  assert.deepEqual(diff({ ...F, location: 'Byen' }, F), { location: null });
  assert.deepEqual(diff(F, { ...F, t2: '15:00' }), { start: '2027-01-05T14:00', end: '2027-01-05T15:00', allDay: false });
  assert.deepEqual(diff(F, { ...F, allDay: true }), { start: '2027-01-05', end: '2027-01-05', allDay: true });
});
test('hele serien får kun klokkeslæt, aldrig en dato', () => {
  assert.deepEqual(diff(F, { ...F, d1: '2027-01-06', d2: '2027-01-06', t1: '15:00', t2: '15:45' }, 'all'), { start: '15:00', end: '15:45' });
});
test('ny start tager slutningen med, også over midnat', () => {
  const a = moveStart(F, '2027-01-08', '23:30'); assert.deepEqual([a.d2, a.t2], ['2027-01-09', '00:15']);
  const b = moveStart({ ...F, allDay: true, d2: '2027-01-07' }, '2027-02-27', F.t1); assert.equal(b.d2, '2027-03-01');
});
test('fejl fanges, før der gemmes', () => {
  assert.equal(problem(F), ''); assert.match(problem({ ...F, title: ' ' }), /hedder/);
  assert.match(problem({ ...F, t2: '13:00' }), /før den starter/); assert.match(problem({ ...F, allDay: true, d2: '2027-01-04' }), /Sidste dag/);
});
test('ny aftale: næste hele time i dag, ellers kl. 10', () => {
  const now = new Date('2027-01-05T14:20');
  assert.deepEqual([blank(null, 'F', now).t1, blank(new Date(2027, 0, 9), 'F', now).t1, blank(null, 'F', new Date('2027-01-05T23:40')).t2], ['15:00', '10:00', '23:00']);
});
