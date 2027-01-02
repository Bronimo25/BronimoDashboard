// 🖨️ 3D-print: pris pr. print, rullevalg, beskeder på Hjem og Pi-tjenesten bambu-sync.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { load } from './browser.mjs';

const P = load(['printer.js'], { win: { PrinterArt: {} } }).window.Printer;
const roll = (type, color, price, grams = 1000, created_at = '2027-01-01') => ({ type, color, price, grams, created_at });

test('pi: bambu-sync læser printeren, printfilen og følger et print', () => {
  const r = spawnSync('python3', [fileURLToPath(new URL('./bambu_check.py', import.meta.url))], { encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('filament: samme materiale, nærmeste farve, og den nyeste af to ens', () => {
  const list = [roll('PLA', '#98d6b1', 109), roll('PLA', '#000000', 99), roll('PETG', '#98d6b1', 129), roll('PLA', '#000000', 89, 1000, '2027-02-01')];
  assert.equal(P.rollFor(list, { type: 'PLA', color: '#90d0a8' }).price, 109);
  assert.equal(P.rollFor(list, { type: 'PLA Basic', color: '#111111' }).price, 89);
  assert.equal(P.rollFor(list, { type: 'TPU', color: '#000000' }), null);
});

test('filament: prisen følger grammene, og et afbrudt print tæller kun det printede', () => {
  const list = [roll('PLA', '#98d6b1', 109)];
  const p = { state: 'finish', percent: 100, filaments: [{ type: 'PLA', color: '#98d6b1', g: 27.3 }] };
  assert.equal(P.filamentCost(p, list), 2.98);
  assert.equal(P.filamentCost({ ...p, state: 'failed', percent: 40 }, list), 1.19);
  assert.equal(P.filamentCost({ ...p, filaments: [] }, list), null, 'ukendt forbrug må ikke blive til 0 kr');
  assert.equal(P.filamentCost({ ...p, filaments: [...p.filaments, { type: 'PETG', color: '#ffffff', g: 1 }] }, list), null, 'mangler én rulle, er prisen ikke kendt');
});

test('strøm: hver time får sin egen pris', async () => {
  const at = (h, m) => new Date(2027, 0, 2, h, m).getTime();
  const r = await P.powerCost(at(16, 30), at(18, 15), 100, async (d) => ({ 16: 1, 17: 2, 18: 4 })[d.getHours()]);
  assert.deepEqual(r, { kwh: 0.175, cost: 0.35 }); // 0,05×1 + 0,1×2 + 0,025×4
  assert.equal(await P.powerCost(at(16, 0), at(17, 30), 100, async (d) => (d.getHours() === 17 ? null : 1)), null);
});

test('farver får danske navne', () => {
  for (const [hex, name] of [['#ffffff', 'hvid'], ['#1c1c1e', 'sort'], ['#8e9199', 'grå'], ['#d6323a', 'rød'], ['#f2803a', 'orange'], ['#f5c83b', 'gul'], ['#98d6b1', 'grøn'], ['#2f6fd0', 'blå'], ['#8a5a36', 'brun'], ['#ef8fb3', 'lyserød']]) assert.equal(P.colorName(hex), name, hex);
});

test('beskeder: færdigt og stoppet print vises på Hjem i 12 timer', async () => {
  const now = Date.now(); const ago = (h) => new Date(now - h * 3600000).toISOString();
  const tables = {
    bambu_data: [{ key: 'status', data: { online: true, state: 'FINISH' }, updated_at: ago(0) }], bambu_rolls: [], bambu_wishes: [],
    bambu_prints: [{ id: 'a', name: 'Krus', state: 'finish', percent: 100, started_at: ago(3), ended_at: ago(1), cost_filament: 2.98, cost_power: 0.36, filaments: [] }],
  };
  const q = (t) => { const r = { data: tables[t], error: null }; const o = { select: () => o, in: () => o, order: () => o, limit: () => o, then: (f) => f(r) }; return o; };
  const ch = { on: () => ch, subscribe: () => ch };
  let go; const { window } = load(['printer.js'], { globals: { CustomEvent: class {} }, win: { PrinterArt: {}, sb: { from: q, channel: () => ch }, Auth: { onReady: (f) => { go = f; } } } });
  go(); await new Promise((r) => setTimeout(r, 10));
  const [m] = window.Printer.messages(now);
  assert.equal(m.title, 'Printet er færdigt'); assert.match(m.sub, /Krus · 3,34 kr/);
  assert.equal(window.Printer.messages(now + 12 * 3600000).length, 0);
  tables.bambu_prints[0].state = 'failed';
  assert.equal(window.Printer.messages(now)[0].title, 'Printet stoppede');
});
