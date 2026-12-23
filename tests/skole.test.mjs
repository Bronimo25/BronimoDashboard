import test from 'node:test';
import assert from 'node:assert/strict';
import { newSources, suggestionKey, toRows } from '../supabase/functions/skole/forslag.ts';

const thread = { id: '1', subject: 'Tur', date: '2027-01-12T13:00:00', children: ['Filippa'], messages: [{ sender: 'Mette', text: 'Husk støvler' }] };
const post = { id: 7, title: 'Skovdag', date: '2027-01-11T10:00:00', children: ['William'], text: 'I morgen' };

test('skole: kun nye kilder, og aldrig følsomme beskeder', () => {
  const secret = { ...thread, id: '2', sensitive: true };
  const all = newSources([thread, secret], [post], []);
  assert.deepEqual(all.map((s) => s.title), ['Tur', 'Skovdag']);
  assert.equal(newSources([thread], [post], all.map((s) => s.key)).length, 0);
  assert.deepEqual(newSources([thread], [post], [], '2027-01-12').map((s) => s.title), ['Tur']);
  // Et nyt svar i tråden giver den en ny nøgle
  assert.equal(newSources([{ ...thread, date: '2027-01-13T08:00:00' }], [], [all[0].key]).length, 1);
});

test('skole: ugyldige og overståede forslag smides væk', () => {
  const sources = newSources([thread], [post], []);
  const s = { kind: 'aftale', child: 'Ukendt', title: 'Forældremøde', date: '2027-01-21', time: '17:00', end_time: '16:00', note: '', source: 0 };
  const rows = toRows([s, s, { ...s, date: '2027-01-01' }, { ...s, date: '' }, { ...s, title: ' ' }, { ...s, source: 9 },
    { ...s, kind: 'todo', title: 'Aflever seddel', date: 'torsdag', source: 1 }], sources, '2027-01-12', 'nu');
  assert.equal(rows.length, 2);
  assert.deepEqual([rows[0].data.child, rows[0].data.end_time, rows[0].data.status], ['Filippa', '', 'venter']);
  assert.deepEqual([rows[1].data.date, rows[1].data.child], ['', 'William']);
  assert.equal(rows[0].key, suggestionKey({ kind: 'aftale', child: 'Filippa', title: 'forældremøde!', date: '2027-01-21' }));
});
