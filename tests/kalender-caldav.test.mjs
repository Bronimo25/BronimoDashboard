// Opslaget før ret og slet: iCloud svarede 412 på opslag på UID (1. jan 2027), så der må kun hentes på tid.
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
registerHooks({ resolve: (s, c, next) => (s.startsWith('npm:') ? { url: 'data:text/javascript,export class XMLParser{parse(s){return JSON.parse(s)}}', shortCircuit: true } : next(s, c)) });
const { CalDav } = await import('../supabase/functions/kalender/caldav.ts');

const cal = { url: 'https://p1.icloud.test/1/cal/', name: 'Filippa', color: '#000' };
const ics = (uid) => ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'SUMMARY:UID:snyd', `UID:${uid}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
// items: [uid-linje, dag]. Svarer som iCloud: 412 på prop-filter, ellers det der ligger i tidsrummet
function icloud(items) {
  const asked = [];
  const fetchFn = async (_u, { body }) => {
    asked.push(body);
    if (body.includes('prop-filter name')) return { status: 412, ok: false };
    const [, a, b] = body.match(/start="(\d{8})T\d{6}Z" end="(\d{8})/);
    const response = items.filter(([, d]) => d >= a && d <= b).map(([uid], i) => ({ href: `/1/cal/${i}.ics`, propstat: { status: 'HTTP/1.1 200 OK', prop: { getetag: `"e${i}"`, 'calendar-data': ics(uid) } } }));
    return { status: 207, ok: true, text: async () => JSON.stringify({ multistatus: { response } }) };
  };
  return { asked, dav: new CalDav('u', 'p', undefined, fetchFn) };
}
const days = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const flat = (s) => s.replaceAll('-', '');

test('find: den rigtige aftale blandt flere samme dag, med etag og adresse', async () => {
  const d = days(80); const { dav, asked } = icloud([['A-1', flat(d)], ['A-12', flat(d)], ['B', flat(days(10))]]);
  const r = await dav.find(cal, 'A-12', d);
  assert.deepEqual([r.href, r.etag], ['https://p1.icloud.test/1/cal/1.ics', '"e1"']);
  assert.equal(asked.length, 1);
});
test('find: er aftalen flyttet imens, eller mangler tiden, ledes der bredt', async () => {
  const { dav, asked } = icloud([['B', flat(days(200))]]);
  assert.ok(await dav.find(cal, 'B', days(10))); assert.equal(asked.length, 2);
  assert.ok(await dav.find(cal, 'B')); assert.equal(asked.length, 3);
  assert.equal(await dav.find(cal, 'findes-ikke'), null);
  assert.equal(await dav.find(cal, 'snyd'), null);
});
test('find: foldede linjer og tegn med skråstreg i UID', async () => {
  const d = days(1); const { dav } = icloud([['lang\r\n -del\\,2', flat(d)]]);
  assert.ok(await dav.find(cal, 'lang-del,2', d));
});
