// Rene regler i widgetterne: vejr, todo, tilbud, strømpris, kalender og affald, farver.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, read } from './browser.mjs';

const at = (t, time) => t.mock.timers.enable({ apis: ['Date'], now: new Date(time) }); // dansk tid

test('vejr: "Regn fra", "Regn til" og ingen regn', (t) => {
  at(t, '2026-12-21T10:20');
  const { rainHint } = load(['weather.js']).window.Weather;
  const h = (wet) => ({ time: Array.from({ length: 24 }, (_, i) => `2026-12-21T${String(i).padStart(2, '0')}:00`), precipitation: Array.from({ length: 24 }, (_, i) => (wet(i) ? 0.5 : 0)) });
  assert.equal(rainHint(h((i) => i >= 14)), 'Regn fra kl. 14');
  assert.equal(rainHint(h((i) => i < 13)), 'Regn til kl. 13');
  assert.equal(rainHint(h(() => true)), 'Regn de næste timer');
  assert.equal(rainHint(h((i) => i < 9)), '', 'regn, der er overstået, tæller ikke');
  assert.equal(rainHint(null), '');
});
test('vejr: koder oversættes til dansk', () => {
  const { wmo } = load(['weather.js']).window.Weather;
  assert.deepEqual([0, 3, 45, 53, 81, 75, 96].map((c) => wmo(c)[1]), ['Klart', 'Overskyet', 'Tåge', 'Støvregn', 'Regn', 'Sne', 'Torden']);
});

test('todo: gentagelser rammer rigtig dato', (t) => {
  at(t, '2026-12-21T12:00');
  const { nextDue } = load(['todo-logic.js', 'todo.js']).window.Todo;
  assert.equal(nextDue({ due: '2026-12-21', repeat: 'daily' }), '2026-12-22');
  assert.equal(nextDue({ due: '2026-12-21', repeat: 'weekly', repeat_every: 2 }), '2027-01-04');
  assert.equal(nextDue({ due: '2027-01-31', repeat: 'monthly' }), '2027-02-28');
  assert.equal(nextDue({ due: '2028-02-29', repeat: 'yearly' }), '2029-02-28');
  assert.equal(nextDue({ due: '2026-10-01', repeat: 'weekly' }), '2026-12-24', 'en gammel torsdagsopgave får næste torsdag');
});

// Todo-kortet på Hjem med rigtige rækker fra en attrap af Supabase
async function todoCard(tables) {
  const query = (data) => { const q = { then: (ok) => ok({ data, error: null }) }; for (const k of ['select', 'order', 'or']) q[k] = () => q; return q; };
  const channel = { on: () => channel, subscribe() {} };
  const { $ } = load(['todo-logic.js', 'todo.js'], { win: {
    sb: { from: (t) => query(tables[t] || []), channel: () => channel },
    People: { color: () => '#fff' }, Auth: { onReady: (fn) => fn({ displayName: 'Rune' }) },
  } });
  await new Promise((r) => { setImmediate(r); });
  return $('#todo').innerHTML;
}
const LIST = { id: 'l1', name: 'Huset', emoji: '🏠', kind: 'list', visible: true, position: 0 };
const item = (x) => ({ id: 'i1', list_id: 'l1', title: 'Skolesedler', note: null, due: null, done_at: null, position: 0, ...x });
test('todo: noten står under opgaven', async () => {
  const html = await todoCard({ todo_lists: [LIST], todo_items: [item({ note: 'Skriv på sedlen ved klassen' })] });
  assert.match(html, /Skolesedler.*<span class="td-note">Skriv på sedlen ved klassen<\/span><\/button>/);
});
test('todo: hver sektion er ét kort med sine opgaver', async () => {
  const html = await todoCard({ todo_lists: [LIST, { ...LIST, id: 'l2', name: 'Far' }], todo_items: [item(), item({ id: 'i2' }), item({ id: 'i3', list_id: 'l2' })] });
  const secs = html.split('<div class="ls-sec">').slice(1).map((s) => s.split('class="td-item').length - 1);
  assert.deepEqual(secs, [2, 1]);
});
test('todo: ingen notelinje uden note', async () => {
  const html = await todoCard({ todo_lists: [LIST], todo_items: [item(), item({ id: 'i2', note: ' \n ' })] });
  assert.match(html, /Skolesedler/); assert.doesNotMatch(html, /td-note/);
});
test('todo: årshjulets note vises også', async (t) => {
  at(t, '2026-12-21T12:00');
  const html = await todoCard({ todo_lists: [{ ...LIST, kind: 'aarshjul' }], aarshjul_tasks: [{ id: 'a1', title: 'Tjek røgalarmer', note: '9V i skuffen', active: true, months: [12], years_interval: 1, start_year: 2026 }] });
  assert.match(html, /<span class="td-note">9V i skuffen<\/span>/);
});

test('tilbud: ordmatch', () => {
  const { matches } = load(['tilbud.js']).window.Tilbud;
  const m = (q, name) => matches(q, { name });
  assert.ok(m('mælk', 'Arla letmælk')); assert.ok(m('ost', 'Ost i skiver'));
  assert.ok(!m('ost', 'Leverpostej'), '3 bogstaver skal stå først i ordet');
  assert.ok(!m('øko mælk', 'Letmælk'), 'alle ord skal findes');
  assert.ok(!m('øl', 'Øl'), 'under 3 bogstaver søges der ikke på');
  assert.ok(matches('arla', { name: 'Skyr', brand: 'Arla' }));
});
test('tilbud: priser i kroner', () => {
  const { kr } = load(['tilbud.js']).window.Tilbud;
  assert.equal(kr(1200), '12 kr'); assert.equal(kr(1295), '12,95 kr'); assert.equal(kr(null), '');
});

const RAW = { records: Array.from({ length: 96 }, (_, i) => ({ TimeDK: `2026-12-21T${String(i >> 2).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}:00`, DayAheadPriceDKK: (i >> 2) * 100 })) };
const energy = (costs) => load(['energy.js'], { storage: costs ? { 'bronimo.homey.priceCosts': costs } : {}, globals: { fetch: async () => new Response(JSON.stringify(RAW)) } }).window.Energy;
test('strøm: prisen er spot med Homeys tillæg', async (t) => {
  at(t, '2026-12-21T10:20');
  const E = energy({ expr: '{{([[price]]*1.25)+0.5}}', area: 'DK1' }); await E.loadPrices(true);
  assert.equal(E.priceNow(), 1.75); // 1000 kr/MWh = 1 kr spot
  assert.equal(E.priceNow(new Date('2026-12-21T04:59')), 1);
  assert.equal(E.priceNow(new Date('2026-12-23T04:00')), null);
  const up = E.upcoming();
  assert.equal(up.length, 96 - 41); assert.equal(up[0].mins, 15);
});
test('strøm: en formel med andet end tal og regnetegn køres ikke', async (t) => {
  at(t, '2026-12-21T10:20');
  const E = energy({ expr: '{{globalThis.hacket = 1}}', area: 'DK1' }); await E.loadPrices(true);
  assert.equal(E.priceNow(), 1.43, 'standardtillægget bruges'); assert.equal(globalThis.hacket, undefined);
});

const ev = (title, start, end, calendar = 'Familie') => ({ title, start, end, allDay: start.length === 10, calendar });
const calendar = (events) => load(['theme.js', 'calendar.js'], { storage: { 'bronimo.calendar.cache': { at: Date.now(), data: { events, calendars: [{ name: 'Familie', color: '#123456' }] } } } });
test('kalender: I dag-kortet viser kommende aftaler, ikke overståede, madplan eller affald', (t) => {
  at(t, '2026-12-21T12:00');
  const { Calendar: C } = calendar([
    ev('Overstået', '2026-12-21T08:00', '2026-12-21T09:00'), ev('Svømning', '2026-12-21T16:00', '2026-12-21T17:00'),
    ev('Ferie', '2026-12-20', '2026-12-23'), ev('Tandlæge', '2026-12-22T09:00', '2026-12-22T10:00'), ev('Senere', '2026-12-24T09:00', '2026-12-24T10:00'),
    ev('Lasagne', '2026-12-21', '2026-12-22', 'Madplan'), ev('Papir', '2026-12-22', '2026-12-23', 'Tømning'),
  ]).window;
  assert.deepEqual(C.upcoming().map((x) => [x.e.title, x.day]), [['Ferie', 0], ['Svømning', 0], ['Tandlæge', 1]]);
  assert.match(C.upcoming()[1].color, /^#[0-9a-f]{6}$/);
  assert.equal(C.meal(0), 'Lasagne'); assert.equal(C.meal(1), '', 'heldag slutter dagen før slutdatoen');
});
for (const [time, want] of [['2026-12-21T14:59', false], ['2026-12-21T15:00', true], ['2026-12-22T08:59', true], ['2026-12-22T09:00', false]]) {
  test(`affald: banneret er ${want ? 'fremme' : 'skjult'} ${time.slice(8).replace('T', '. kl. ')}, når der tømmes den 22.`, (t) => {
    at(t, time);
    const banner = calendar([ev('Papir', '2026-12-22', '2026-12-23', 'Tømning')]).$('#wasteBanner');
    assert.equal(banner.hidden, !want);
  });
}

test('affald: kortet viser korte navne for næste tømning, og ukendte titler som de er', (t) => {
  at(t, '2027-01-01T19:00');
  const day = (d, ...titles) => titles.map((x) => ev(x, `2027-01-${d}`, `2027-01-${d + 1}`, 'Tømning'));
  const html = calendar([...day(13, 'Rest-/madaffald', 'Papir/småt pap og glas/metal', 'Juletræer'), ...day(27, 'Rest-/madaffald', 'Plast/fødevarekarton')]).$('#waste').innerHTML;
  for (const s of ['Onsdag 13. jan.', 'om 12 dage', 'Rest og mad<', 'Papir, glas og metal<', '>Juletræer<']) assert.ok(html.includes(s), s);
  assert.ok(!html.includes('Plast'), 'den næste igen står kun i popuppen');
});

test('farver: kontrasten regnes efter WCAG', () => {
  const { contrast } = load(['theme.js']).window.Theme;
  assert.equal(Math.round(contrast('#000000', '#ffffff')), 21); assert.equal(contrast('#123456', '#123456'), 1);
});

test('personfarver: samme person har samme farve, uanset hvor navnet kommer fra', () => {
  const { People } = load(['theme.js']).window;
  for (const n of ['Rune', "Rune's Kalender", 'Runes kalender', 'Rune arbejde']) assert.equal(People.color(n, '#ff0000'), 'var(--p-rune)', n);
  assert.equal(People.color('Lærkes kalender', '#ff2968'), 'var(--p-laerke)'); assert.equal(People.color('Filippa'), 'var(--p-filippa)');
  assert.equal(People.is('Rune og Lærke'), false, 'to navne er ikke én person'); assert.equal(People.is('Prunella'), false);
});
test('personfarver: andre farver gøres lyse nok til mørk tekst, og kuløren bevares', () => {
  const { window: { People, Theme } } = load(['theme.js']);
  for (const c of ['#ff0000', '#123456', '#000000', '#1068bfff', '#7c4dd9']) assert.ok(Theme.contrast('#1c2333', People.pastel(c)) >= 4.5, c);
  const [r, g, b] = People.pastel('#1068bf').match(/\w\w/g).map((x) => parseInt(x, 16)); assert.ok(b > g && g > r);
});
// Kontrast på farverne i styles.css (lyst tema): tekst mindst 4,5:1 på kort og på dens egen flade
test('farver: tekst kan læses på kort, toner og pastelflader', () => {
  const { contrast } = load(['theme.js']).window.Theme;
  const v = Object.fromEntries([...read('styles.css').split('}')[0].matchAll(/(--[\w-]+): (#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]));
  const ok = (a, b) => assert.ok(contrast(v[a], v[b]) >= 4.5, `${a} på ${b}: ${contrast(v[a], v[b]).toFixed(2)}`);
  for (const c of ['accent', 'green', 'amber', 'red']) { ok(`--${c}`, '--card'); ok(`--${c}`, '--card-2'); ok(`--${c}`, `--tint-${c === 'accent' ? 'blue' : c}`); ok(`--on-${c}`, `--${c}-fill`); }
  ok('--amber', '--tint-amber-2'); ok('--teal', '--tint-teal'); ok('--muted', '--card-2'); ok('--offer', '--card');
  for (const p of ['rune', 'laerke', 'filippa', 'william', 'faelles', 'boern']) ok('--on-person', `--p-${p}`);
  for (const n of [1, 2, 3, 4, 5]) ok(`--price-${n}`, '--card-2');
});

test('i morgen: kortet overtager fra middag, og hele dagen uden morgenliste', () => {
  const { active } = load(['imorgen.js']).window.IMorgen;
  assert.equal(active(true, new Date('2026-12-22T11:59')), false);
  assert.equal(active(true, new Date('2026-12-22T12:00')), true);
  assert.equal(active(false, new Date('2026-12-26T08:00')), true);
});

test('i morgen: viser vejr, aftensmad og det, der skal huskes, men ingen aftaler', (t) => {
  at(t, '2026-12-27T20:00');
  const { window } = load(['imorgen.js']);
  const time = Array.from({ length: 24 }, (_, i) => `2026-12-28T${String(i).padStart(2, '0')}:00`);
  window.Weather = { wmo: (c) => [`<ikon${c}>`, 'Regn'], data: {
    daily: { time: ['2026-12-27', '2026-12-28'], weather_code: [3, 61], temperature_2m_min: [1, 5], temperature_2m_max: [4, 8], precipitation_sum: [0, 4] },
    hourly: { time, temperature_2m: time.map((_, i) => i), weather_code: time.map((_, i) => (i === 15 ? 61 : 3)), precipitation: time.map((_, i) => (i === 15 ? 4 : 0)) },
  } };
  let waste = { text: 'Restaffald', done: false };
  window.Calendar = { day: () => [{ e: { title: 'IT status meeting', allDay: true, calendar: 'Rune arbejde' }, idx: 0, color: '#fff' }], meal: (o) => (o === 1 ? 'Lasagne' : 'Suppe'), wasteOn: () => waste, status: '' };
  window.Todo = { dueOn: (d) => (d === '2026-12-28' ? [{ title: 'Ring til VVS', assignee: null }] : []) };
  const html = window.IMorgen.html(true);
  assert.ok(!html.includes('IT status meeting'), 'aftaler står kun i kalenderen');
  for (const s of ['Lasagne', 'Restaffald', 'Ring til VVS', '<ikon61><b>16°</b></div><small>4 mm', '<ikon3><b>8°</b></div><small></small>']) assert.ok(html.includes(s), s);
  waste = null; window.Todo = null;
  assert.ok(window.IMorgen.html(true).includes('Intet særligt at huske'));
});

test('indkøb: basisvarer matcher kun hele ord', () => {
  const src = read('mad.js').match(/function isPantry[\s\S]*?\n {2}}\n/)[0];
  const isPantry = new Function(`${src}; return isPantry;`)();
  const words = ['salt', 'peber', 'olie', 'smør', 'sukker', 'hvidløg', 'bouillon', 'soja sauce'];
  for (const n of ['Peber', 'Friskkværnet peber', 'Salt, groft', 'Hvidløgsfed', 'Bouillonterninger', 'Mørk soja sauce']) assert.ok(isPantry(n, words), n);
  for (const n of ['Peberfrugt', 'Rød peberfrugt', 'Sukkerærter', 'Peanutsmør', 'Pebermynte']) assert.ok(!isPantry(n, words), n);
});

test('smarthome: beskeden "Ingen forbindelse" må ikke ramme kort for enheder uden forbindelse', () => {
  // Kortene har klassen "offline" (.device.offline). En løs .offline-regel flytter dem ud af gitteret.
  assert.doesNotMatch(read('styles.css'), /(^|[\s,{}(])\.offline\b/m);
});

// Indkøbslisten med en attrap af Supabase; updates samler det, der skrives til databasen
async function shopList(items, error = null) {
  const updates = []; let undo = null;
  const query = (data) => { const q = { then: (ok) => ok({ data, error: null }) }; for (const k of ['select', 'order']) q[k] = () => q; return q; };
  const tables = { shopping_lists: [{ id: 'l1', name: 'Indkøb', position: 0 }], shopping_items: items.map((x) => ({ list_id: 'l1', qty: '', checked: false, category: 'Andet', note: null, ...x })) };
  const channel = { on: () => channel, subscribe() {} };
  const { window, $ } = load(['shopping.js'], { win: {
    sb: { from: (t) => Object.assign(query(tables[t] || []), { update: (patch) => ({ eq: async (_k, id) => { updates.push({ id, ...patch }); return { error }; } }) }), channel: () => channel },
    BronimoSheet: { saved: (fn) => { undo = fn; } }, Auth: { onReady: (fn) => fn({ displayName: 'Rune' }) },
  }, globals: { BronimoSheet: { saved: (fn) => { undo = fn; } }, setTimeout: () => 0 } });
  await new Promise((r) => { setImmediate(r); });
  return { S: window.Shopping, updates, html: () => $('#shopping').innerHTML, undo: () => undo() };
}
const RUGBROED = { name: 'Bagernes Bedste Rugbrød', store: 'Rema 1000', price: 12, category: 'Brød & bageri' };
test('indkøb: et tilbud erstatter varen, også når navnet er det samme, og kan fortrydes', async () => {
  const L = await shopList([{ id: 'a', name: 'Bagernes Bedste Rugbrød', store: 'Netto', price: 15, qty: '2' }]);
  assert.ok((await L.S.replaceItem('a', RUGBROED)).item);
  assert.deepEqual(L.updates, [{ id: 'a', ...RUGBROED, note: null }], 'samme række rettes, og antallet røres ikke');
  assert.match(L.html(), /Rema 1000/); assert.doesNotMatch(L.html(), /Netto/); assert.match(L.html(), /2 x/);
  await L.undo();
  assert.match(L.html(), /Netto/); assert.equal(L.updates[1].price, 15);
});
test('indkøb: egen kategori og note beholdes, når et tilbud erstatter varen', async () => {
  const L = await shopList([{ id: 'a', name: 'Leverpostej', category: 'Pålæg', note: 'den grove' }, { id: 'b', name: 'Ost', note: '🏷️ Gammel ost · 400 g' }]);
  await L.S.replaceItem('a', { name: 'Stryhns', store: 'Netto', price: 10, category: 'Mejeri & æg' });
  assert.equal(L.updates[0].category, 'Pålæg'); assert.equal(L.updates[0].note, 'den grove'); assert.equal(L.updates[0].name, 'Stryhns');
  await L.S.replaceItem('b', { name: 'Klovborg', store: 'Netto', price: 30 });
  assert.equal(L.updates[1].note, null, 'noten om det gamle tilbud passer ikke længere');
});
test('indkøb: erstatning giver ikke dubletter, og en fejl ruller tilbage', async () => {
  const L = await shopList([{ id: 'a', name: 'Rugbrød', store: 'Netto' }, { id: 'b', name: RUGBROED.name }]);
  assert.ok((await L.S.replaceItem('a', RUGBROED)).dup); assert.equal(L.updates.length, 0);
  const F = await shopList([{ id: 'a', name: 'Rugbrød', store: 'Netto' }], { message: 'nej' });
  assert.equal(await F.S.replaceItem('a', RUGBROED), null); assert.match(F.html(), /Netto/);
});

// Goals-fanen med rigtige rækker fra en attrap af Supabase
async function goalsTab(goals) {
  const rows = { goals_people: [{ id: 'p1', name: 'Rune', position: 0 }], goals };
  const query = (data) => { const q = { then: (ok) => ok({ data, error: null }) }; for (const k of ['select', 'order', 'gte', 'range']) q[k] = () => q; return q; };
  const channel = { on: () => channel, subscribe() {} };
  const { $ } = load(['goals.js'], { globals: { ResizeObserver: class { observe() {} } }, win: {
    sb: { from: (t) => query(rows[t] || []), rpc: () => query(null), channel: () => channel },
    People: { color: () => '#fff', is: () => true }, Auth: { onReady: (fn) => fn({}) },
  } });
  $('main.grid').classList = { toggle() {} }; $('#gTrend').clientWidth = 400; $('#gTrend').clientHeight = 200;
  for (let i = 0; i < 5; i++) await new Promise((r) => { setImmediate(r); });
  return { list: $('#gList').innerHTML, main: $('#gMain').innerHTML, family: $('#gFamily').innerHTML };
}
const CHECK_GOAL = { id: 'g1', person_id: 'p1', kind: 'check', title: 'Passe mine <jeans>', target: 1, period: 'goal', start_date: '2027-01-01', deadline: null, done_on: null, is_main: true, position: 0 };
test('goals: et mål uden tal vises med cirkel og uden tal', async () => {
  const { list, main } = await goalsTab([CHECK_GOAL]);
  assert.match(list, /data-gcheck="g1" aria-pressed="false"/); assert.match(list, /Passe mine/);
  assert.doesNotMatch(list, /g-bar|g-gv|nået 🎉/); assert.match(main, /g-bigcheck/); assert.doesNotMatch(main, /g-gauge/);
});
test('goals: et nået mål uden tal viser kryds og dato', async (t) => {
  at(t, '2027-01-05T12:00');
  const { list, family } = await goalsTab([{ ...CHECK_GOAL, done_on: '2027-01-02' }, { ...CHECK_GOAL, id: 'g2', person_id: null }]);
  assert.match(list, /g-chk done/); assert.match(list, /nået 2\. jan/); assert.match(list, /aria-pressed="true"/);
  assert.match(family, /data-gcheck="g2" aria-pressed="false"/);
});
