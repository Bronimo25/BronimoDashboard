// Datovælgerens kalender: altid seks hele uger fra mandag, og rigtige ugenumre.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './browser.mjs';

const { grid, week } = load(['datovaelger.js']).window.DatePicker;
test('måneden vises fra mandag i seks uger, også hen over sommertid', () => {
  for (let m = 0; m < 24; m++) {
    const g = grid(2027, m);
    assert.equal(g.length, 42); assert.equal(g[0].getDay(), 1);
    assert.ok(g.some((d) => d.getDate() === 1 && d.getMonth() === m % 12));
    assert.equal(new Set(g.map((d) => d.toDateString())).size, 42);
  }
});
test('ugenumre følger dansk kalender ved årsskiftet', () => {
  assert.deepEqual([week(new Date(2026, 11, 28)), week(new Date(2027, 0, 3)), week(new Date(2027, 0, 4))], [53, 53, 1]);
});
