// Portioner og dagsmål (samme fil bruges i madappen).
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './browser.mjs';

const { MadMaal: M } = load(['mad-maal.js']).window;
const people = [{ name: 'Rune', adult: true, kcal: 2400, protein: 150 }];
const row = (day, meal, kcal, protein, x = {}) => ({ person: 'Rune', day, meal, kcal, protein, ...x });
const ctx = (log = [], sessions = []) => ({ people, today: '2026-12-21', data: { log, people: [{ name: 'Rune', user_id: 'u1' }], sessions } });

test('uden madlog er aftensmaden en tredjedel af dagsmålet', () => {
  const d = M.target(ctx(), 'Rune').dinner('2026-12-21');
  assert.deepEqual(d, { kcal: 800, protein: 50, train: false });
});
test('med 3 dages madlog er aftensmaden det, der er tilbage, men højst halvdelen', () => {
  const log = (kcal, protein) => ['2026-12-18', '2026-12-19', '2026-12-20'].map((d) => row(d, 'frokost', kcal, protein));
  assert.deepEqual(M.target(ctx(log(1500, 90)), 'Rune').dinner('2026-12-21'), { kcal: 900, protein: 60, train: false });
  assert.equal(M.target(ctx(log(500, 90)), 'Rune').dinner('2026-12-21').kcal, 1200);
  assert.equal(M.target(ctx(log(1500, 90).slice(1)), 'Rune').dinner('2026-12-21').kcal, 800, '2 dage er for lidt');
});
test('to træninger på samme ugedag gør ugedagen til træningsdag', () => {
  const t = M.target(ctx([], [{ user_id: 'u1', started_at: '2026-12-07T17:00:00Z' }, { user_id: 'u1', started_at: '2026-12-14T17:00:00Z' }, { user_id: 'anden', started_at: '2026-12-16T17:00:00Z' }]), 'Rune');
  assert.deepEqual(t.trainDays, [1]);
  assert.deepEqual(t.day('2026-12-21'), { kcal: 2550, protein: 160, train: true });
  assert.equal(t.day('2026-12-16').train, false, 'en andens træning tæller ikke');
});
test('portionen rundes til kvarte og holdes mellem ½ og 2', () => {
  const p = (kcal) => M.portion(ctx(), 'Rune', '2026-12-21', { kcal });
  assert.equal(p(650), 1.25); assert.equal(p(5000), 0.5); assert.equal(p(100), 2);
  assert.equal(p(0), null); assert.equal(M.portion(ctx(), 'Ukendt', '2026-12-21', { kcal: 600 }), null);
  assert.deepEqual([0.5, 1, 1.25, 1.75, 2].map(M.fmtPortion), ['½', '1', '1¼', '1¾', '2']);
});
test('dagens plan: aftensmaden ligger fast, resten fordeles på de måltider, der mangler', () => {
  const c = { ...ctx(), plan: new Map([['2026-12-21', { recipe_id: 'r' }]]), recipes: new Map([['r', { kcal: 800, protein: 50 }]]) };
  const p = M.dayPlan(c, 'Rune', '2026-12-21', [row('2026-12-21', 'morgenmad', 600, 40)]);
  const m = Object.fromEntries(p.meals.map((x) => [x.key, x]));
  assert.deepEqual(m.aftensmad.fixed, { kcal: 800, protein: 50 });
  assert.equal(m.morgenmad.target, undefined);
  assert.deepEqual([m.frokost.target.kcal, m.snack.target.kcal], [750, 250]);
});
test('forslag: højst 3, uden dubletter, og egne favoritter kommer med', () => {
  const log = ['2026-12-18', '2026-12-19'].map((d) => row(d, 'frokost', 500, 40, { title: 'Kyllingesalat', emoji: '🥗' }));
  const r = M.ideas(ctx(log), 'Rune', 'frokost', { kcal: 500, protein: 40 });
  assert.equal(r.length, 3); assert.equal(r[0].title, 'Kyllingesalat'); assert.equal(r[0].fav, true);
  assert.equal(new Set(r.map((x) => x.title)).size, 3);
});
test('næste måltid følger klokken', () => {
  assert.deepEqual([9, 10, 13, 15, 18, 22].map(M.mealNow), ['morgenmad', 'frokost', 'frokost', 'snack', 'aftensmad', 'snack']);
});
