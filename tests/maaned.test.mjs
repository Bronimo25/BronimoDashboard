// Månedspopuppen på Familiens kalender skal åbne ved hvert tryk, også når måneden allerede er hentet.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './browser.mjs';

test('måneden åbner igen, efter popuppen er lukket', async () => {
  let open = false; let fetched = 0;
  const sb = { functions: { invoke: async () => { fetched += 1; return { data: { events: [], calendars: [] } }; } } };
  const { window, $ } = load(['theme.js'], { win: { sb } });
  $('#detail').matches = () => open;
  window.Dash.detail = () => { open = true; };
  const again = load(['theme.js', 'calendar.js'], { win: { sb, Dash: { ...window.Dash, $ } }, globals: { setTimeout: () => 0 } });
  for (const nr of [1, 2, 3]) {
    again.window.Calendar.agenda();
    await new Promise((r) => setImmediate(r));
    assert.ok(open, `tryk nr. ${nr} åbnede ikke popuppen`);
    open = false; // luk
  }
  assert.equal(fetched, 1, 'måneden hentes kun én gang');
});
