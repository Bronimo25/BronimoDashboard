// Træk og slip på hele dashboardet: kort, enheder og menupunkter (Runes ønske 1. jan 2027).
// Ét greb overalt: hold fingeren kort, løft, træk og slip. Hold og slip uden at flytte giver en lille menu.
//
// Store skærme: kortene er fliser i et træ af rækker og kolonner, så siden altid er fyldt ud. Træet aflæses af siden, som den
// står, første gang noget flyttes. Indtil da bruges det almindelige layout fra styles.css helt uændret.
// Smalle skærme: kortene er en liste, hvor kun rækkefølgen kan ændres.
// Placeringen skrives i ét stylesheet (#layCss) og ikke på selve kortene, så den overlever, at et kort tegnes om.
// Gemmes i homey_layout (rækkerne 'ui-stor', 'ui-staaende' og 'ui-mobil:<navn>') med en lokal kopi i localStorage.
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clone = (o) => JSON.parse(JSON.stringify(o));

  /* ---------- Træet (rene funktioner, testes i tests/layout.test.mjs) ---------- */
  // Et blad er { id, w }, en gren { d: 'r' (række) | 'c' (kolonne), w, k: [børn] }. w er vægten blandt søskende.
  const leaf = (id, w = 1) => ({ id, w });
  const leaves = (n) => (!n ? [] : n.id ? [n.id] : n.k.flatMap(leaves));
  const sum = (k) => k.reduce((a, q) => a + q.w, 0) || 1;
  // Fjern tomme grene, og løft grene med ét barn eller samme retning op i forælderen
  function tidy(n) {
    if (!n || n.id) return n || null;
    let k = n.k.map(tidy).filter(Boolean);
    if (!k.length) return null;
    if (k.length === 1) return { ...k[0], w: n.w };
    k = k.flatMap((q) => { if (q.id || q.d !== n.d) return [q]; const t = sum(q.k); return q.k.map((z) => ({ ...z, w: z.w / t * q.w })); });
    return { ...n, k };
  }
  const keep = (n, ok) => tidy(!n ? null : n.id ? (ok(n.id) ? n : null) : { ...n, k: n.k.map((q) => keep(q, ok)).filter(Boolean) });
  const without = (n, id) => keep(n, (x) => x !== id);
  const swap = (n, a, b) => (n.id ? { ...n, id: n.id === a ? b : n.id === b ? a : n.id } : { ...n, k: n.k.map((q) => swap(q, a, b)) });
  function insert(n, target, side, id) {
    const d = side === 'l' || side === 'r' ? 'r' : 'c'; const first = side === 'l' || side === 't';
    const go = (q) => (q.id ? (q.id !== target ? q : { d, w: q.w, k: first ? [leaf(id), leaf(target)] : [leaf(target), leaf(id)] }) : { ...q, k: q.k.map(go) });
    return tidy(go(n));
  }
  function atEdge(n, side, id, w = 0.25) {
    if (!n) return leaf(id);
    const a = { ...n, w: 1 - w }; const b = leaf(id, w);
    return tidy({ d: side === 'l' || side === 'r' ? 'r' : 'c', w: 1, k: side === 'l' || side === 't' ? [b, a] : [a, b] });
  }
  // rects: { id: {x, y, w, h} }, cuts: mellemrummene, der kan trækkes i
  function place(n, x, y, w, h, gap, rects = {}, cuts = [], path = []) {
    if (!n) return { rects, cuts };
    if (n.id) { rects[n.id] = { x, y, w, h }; return { rects, cuts }; }
    const row = n.d === 'r'; const t = sum(n.k); const full = (row ? w : h) - gap * (n.k.length - 1);
    let p = row ? x : y;
    n.k.forEach((q, i) => {
      const s = full * q.w / t;
      if (row) place(q, p, y, s, h, gap, rects, cuts, [...path, i]); else place(q, x, p, w, s, gap, rects, cuts, [...path, i]);
      p += s;
      if (i < n.k.length - 1) cuts.push({ row, path, i, full, t });
      p += gap;
    });
    return { rects, cuts };
  }
  // Læs træet ud af kortene, som de står: del i rækker, hvor en vandret streg går fri af alle kort, ellers i kolonner.
  function derive(items) {
    const box = (l) => ({ x: Math.min(...l.map((i) => i.x)), y: Math.min(...l.map((i) => i.y)), r: Math.max(...l.map((i) => i.x + i.w)), b: Math.max(...l.map((i) => i.y + i.h)) });
    const split = (l, a, s) => {
      const o = [...l].sort((p, q) => p[a] - q[a]); const out = [[o[0]]]; let end = o[0][a] + o[0][s];
      o.slice(1).forEach((i) => { if (i[a] >= end - 3) out.push([i]); else out[out.length - 1].push(i); end = Math.max(end, i[a] + i[s]); });
      return out;
    };
    const go = (l, w) => {
      if (l.length === 1) return leaf(l[0].id, w);
      let d = 'c'; let g = split(l, 'y', 'h');
      if (g.length === 1) { d = 'r'; g = split(l, 'x', 'w'); }
      if (g.length === 1) { d = 'r'; g = [...l].sort((p, q) => p.x - q.x).map((i) => [i]); } // overlapper: bare ved siden af hinanden
      return { d, w, k: g.map((q) => { const b = box(q); return go(q, d === 'c' ? b.b - b.y : b.r - b.x); }) };
    };
    return items.length ? tidy(go(items, 1)) : null;
  }
  const edgeOf = (r, x, y) => {
    const u = (x - r.x) / r.w; const v = (y - r.y) / r.h; const m = Math.min(u, 1 - u, v, 1 - v);
    return m > 0.27 ? '' : m === u ? 'l' : m === 1 - u ? 'r' : m === v ? 't' : 'b';
  };
  // Gemt rækkefølge + det, der er kommet til siden: nye punkter sættes ind efter deres nabo i standardrækkefølgen
  function mergeOrder(saved, all) {
    const out = (Array.isArray(saved) ? saved : []).filter((x, i, a) => all.includes(x) && a.indexOf(x) === i);
    all.forEach((x, i) => { if (!out.includes(x)) { const prev = all.slice(0, i).reverse().find((p) => out.includes(p)); out.splice(prev ? out.indexOf(prev) + 1 : 0, 0, x); } });
    return out;
  }
  const tree = { leaf, leaves, tidy, keep, without, swap, insert, atEdge, place, derive, edgeOf, mergeOrder };

  /* ---------- Siderne: hvor kortene findes ---------- */
  // root: rammen. wraps: mellemlag, der opløses, så deres kort kan ligge frit. items: kortene.
  const main = (tab) => ({
    root: `main.grid[data-tab="${tab}"]`, wraps: ['.card-energy-home'],
    items: (r) => [...r.children].flatMap((e) => (e.matches('.card-energy-home') ? [...e.children] : e.matches('.waste-banner, .skole-tab') ? [] : [e])),
  });
  const pane = (id, wraps, sel) => ({ root: `#${id}:not([hidden])`, wraps, items: (r) => $$(sel, r) });
  const SCOPES = {
    indstillinger: { root: '#ingenLayout', wraps: [], items: () => [] }, // kortene her flyttes ikke
    skole: { root: '.grid[data-tab="skole"] > #skoleTab', wraps: [], items: (r) => [...r.children] },
    opgaver: { root: 'main.grid[data-tab="opgaver"] > .card-chores', wraps: ['#chores'], head: true, items: (r) => $$('#chores > section', r) },
    protect: { root: 'main.grid[data-tab="protect"]', wraps: ['.card-cams', '#cams'], headTop: '.card-cams > .card-head', items: (r) => $$('#cams > .cam, .card-unifi', r) },
    smarthome: { root: '.card-home[data-sub="devices"]', wraps: ['#homeOverview', '#home', '.sh-top'], head: true, hint: '#homeNote', items: (r) => (small() ? $$('#home > .sh-sec', r) : $$('#homeOverview > .stat, #home > .sh-sec, .sh-top > *', r)) },
    insight: pane('insightPane', ['.ins-top', '#energy', '#insight', '.ins-side'], '#energy > *, .ins-side > *, #insight > *'),
    pool: pane('poolPane', ['#pool'], '#pool > *'),
    xpeng: pane('xpengPane', ['.xp-grid'], '.xp-grid > *'),
    music: pane('musicPane', ['.mu-grid'], '.mu-grid > *'),
    automation: pane('automationPane', ['.ins-grid'], '.ins-grid > *'),
    printer: pane('printerPane', ['.pr-grid'], '.pr-grid > *'),
  };
  const NAMES = { '#robotSlot': 'Støvsuger', '#mowerSlot': 'Robotklipper', '#energyHome': 'Strømpris', '#morning': 'Morgen-checkliste', '.card-weather': 'Vejr', '.g-kpis': 'Nøgletal', '.card-mtoday': 'I dag', '.xp-hero': 'Bilen' };
  const small = () => window.matchMedia('(max-width: 768px)').matches;
  const tabNow = () => (window.Dash && window.Dash.tab ? window.Dash.tab() : ($('main.grid') || {}).dataset?.tab || 'hjem');
  const scopeOf = (tab) => SCOPES[tab] || main(tab);
  const nameOf = (key, el) => {
    const k = Object.keys(NAMES).find((n) => key.endsWith(n)); if (k) return NAMES[k];
    const h = el && $('h2, h3, .sh-name, .stat-label, .ch-name, .chf-title, .cam-label', el); return (h && h.textContent.replace(/[›\s]+$/, '').trim()) || 'Kort';
  };
  // Nøglen er en CSS-vej fra rammen til kortet. Den skal kunne findes igen, efter at kortet er tegnet om.
  function keyOf(el, root) {
    const parts = [];
    for (let e = el; e && e !== root; e = e.parentElement) {
      if (e.id) { parts.unshift(`#${e.id}`); return parts.join(' > '); }
      const sibs = [...e.parentElement.children].filter((s) => s !== e);
      const attr = ['data-sec', 'data-auto', 'data-person', 'data-cam', 'data-stat'].find((a) => e.hasAttribute(a));
      const cls = [...e.classList].find((c) => !/^(m-folded|st-|hp-|on$|active$)/.test(c) && !sibs.some((s) => s.classList.contains(c)));
      parts.unshift(attr ? `[${attr}="${CSS.escape(e.getAttribute(attr))}"]` : cls ? `.${CSS.escape(cls)}` : `:nth-child(${[...e.parentElement.children].indexOf(e) + 1})`);
    }
    return `> ${parts.join(' > ')}`;
  }

  /* ---------- Det gemte ---------- */
  const blank = () => ({ v: 1, menu: null, hidTabs: [], trees: {}, lists: {}, hid: {}, lock: false });
  const norm = (s) => { const b = blank(); if (!s || typeof s !== 'object') return b; Object.keys(b).forEach((k) => { if (s[k] != null && typeof s[k] === (b[k] === null ? 'object' : typeof b[k])) b[k] = s[k]; }); return b; };
  const user = () => window.Auth && window.Auth.user;
  const kind = () => (small() ? 'mobil' : window.matchMedia('(orientation: portrait)').matches ? 'staaende' : 'stor');
  const rowId = () => { const k = kind(); return k === 'mobil' ? (user() ? `ui-mobil:${user().displayName}` : null) : `ui-${k}`; };
  const localKey = () => `bronimo.ui.${kind()}`;
  const readLocal = () => { try { return norm(JSON.parse(localStorage.getItem(localKey()))); } catch { return blank(); } };
  let S = readLocal(); let kindNow = kind();
  let saveT = null; let dirty = false;
  function save() {
    try { localStorage.setItem(localKey(), JSON.stringify(S)); } catch { /* fuldt eller spærret lager: gælder så kun nu */ }
    const id = rowId(); if (!id || !window.sb || !user()) return;
    dirty = true; clearTimeout(saveT);
    const row = clone(S);
    saveT = setTimeout(async () => {
      const { error } = await window.sb.from('homey_layout').upsert({ id, layout: row, updated_by: user().displayName, updated_at: new Date().toISOString() });
      dirty = false; if (error) console.warn('Layoutet gemmes kun på denne skærm:', error.message);
    }, 500);
  }
  async function fetchRow() {
    const id = rowId(); if (!id || !window.sb) return;
    const { data, error } = await window.sb.from('homey_layout').select('layout').eq('id', id).maybeSingle();
    if (error || !data || dirty || H || sizing || id !== rowId()) return;
    const next = norm(data.layout); if (JSON.stringify(next) === JSON.stringify(S)) return;
    S = next; try { localStorage.setItem(localKey(), JSON.stringify(S)); } catch { /* se ovenfor */ }
    drawMenu(); apply();
  }

  /* ---------- Placering ---------- */
  const css = document.createElement('style'); css.id = 'layCss'; document.head.appendChild(css);
  // Kun når noget er ændret: et nyt stylesheet får browseren til at regne hele siden om
  const setCss = (text) => { if (css.textContent !== text) css.textContent = text; };
  const memo = new Map(); // fane -> { sig, css, rects }: placeringen fra sidste besøg, så et faneskift ikke skal måle forfra
  const shownEl = (e) => { const s = getComputedStyle(e); if (s.display === 'none' || e.hidden) return false; const r = e.getBoundingClientRect(); return r.width > 3 && r.height > 3; };
  // De kort, der er på siden lige nu (uden dem, man selv har skjult)
  function present(tab = tabNow()) {
    const sc = scopeOf(tab); const root = $(sc.root); if (!root) return null;
    const hid = new Set((S.hid[tab] || []).map((h) => h.key));
    const items = sc.items(root).map((el) => ({ el, key: keyOf(el, root) })).filter((i) => !hid.has(i.key) && shownEl(i.el));
    return { tab, sc, root, items, by: Object.fromEntries(items.map((i) => [i.key, i.el])) };
  }
  function area(p) {
    const r = p.root.getBoundingClientRect(); const s = getComputedStyle(p.root); const n = (v) => parseFloat(v) || 0;
    const gap = n(s.columnGap) || 12;
    let y = n(s.paddingTop);
    const heads = p.sc.headTop || (p.sc.head && ':scope > .card-head, :scope > .icon-bar');
    if (heads) $$(heads, p.root).forEach((h) => { const b = h.getBoundingClientRect(); if (b.height) y = Math.max(y, b.bottom - r.top + gap); });
    return { x: n(s.paddingLeft), y, w: p.root.clientWidth - n(s.paddingLeft) - n(s.paddingRight), h: p.root.clientHeight - y - n(s.paddingBottom), gap, ox: r.left, oy: r.top };
  }
  const snap = (p) => derive(p.items.map(({ el, key }) => { const r = el.getBoundingClientRect(); return { id: key, x: r.left, y: r.top, w: r.width, h: r.height }; }));
  // Det gemte træ med netop de kort, der er på siden: forsvundne springes over, nye lægges til højre
  function current(p) {
    const t = S.trees[p.tab]; if (!t) return null;
    let out = keep(t, (k) => !!p.by[k]);
    const have = new Set(leaves(out));
    p.items.forEach((i) => { if (!have.has(i.key)) out = atEdge(out, 'r', i.key, 0.2); });
    return out;
  }
  const listNow = (p) => mergeOrder(S.lists[p.tab], [...p.items].sort((a, b) => a.el.getBoundingClientRect().top - b.el.getBoundingClientRect().top).map((i) => i.key));
  let rects = {}; let sig = '';
  function rules(p, t, order, extra = '') {
    const R = p.sc.root; let out = (S.hid[p.tab] || []).map((h) => `${R} ${h.key}{display:none!important}`).join('\n');
    const wraps = p.sc.wraps.map((w) => `${R} ${w}`).join(',');
    if (t) {
      const a = area(p); rects = place(t, a.x, a.y, a.w, a.h, a.gap).rects;
      out += `\n${R}{display:${p.sc.head ? 'flex' : 'block'}!important;position:relative!important;overflow:clip!important;overflow-clip-margin:14px}`;
      if (wraps) out += `\n${wraps}{display:contents!important}`;
      if (p.sc.hint) out += `\n${R} ${p.sc.hint}{display:none!important}`;
      out += Object.entries(rects).map(([k, r]) => `\n${R} ${k}{position:absolute!important;grid-area:auto!important;margin:0!important;left:${r.x.toFixed(1)}px!important;top:${r.y.toFixed(1)}px!important;width:${r.w.toFixed(1)}px!important;height:${r.h.toFixed(1)}px!important;min-height:0!important;max-height:none!important;min-width:0!important;overflow:hidden auto!important;scrollbar-width:none}`).join('');
    } else rects = {};
    if (order) {
      if (!p.sc.head) { out += `\n${R}{display:flex!important;flex-direction:column!important}`; if (wraps) out += `\n${wraps}{display:contents!important}`; }
      out += order.map((k, i) => `\n${R} ${k}{order:${i + 1}!important}`).join('');
    }
    setCss(out + extra);
  }
  const isTiled = (tab = tabNow()) => !small() && !!S.trees[tab];
  function apply({ anim = false, keepMemo = false } = {}) {
    if (!keepMemo) memo.clear(); // noget er flyttet, eller skærmen har fået ny størrelse
    if (kindNow !== kind()) { kindNow = kind(); S = readLocal(); drawMenu(); fetchRow(); }
    const tab = tabNow();
    document.body.classList.toggle('lay-lock', !!S.lock);
    setCss((S.hid[tab] || []).map((h) => `${scopeOf(tab).root} ${h.key}{display:none!important}`).join('\n'));
    const p = present(tab); if (!p) { handles(); return; }
    if (anim) { document.body.classList.add('lay-anim'); setTimeout(() => document.body.classList.remove('lay-anim'), 360); }
    rules(p, small() ? null : current(p), small() && S.lists[tab] ? listNow(p) : null);
    sig = sigOf(p);
    memo.set(tab, { sig, css: css.textContent, rects });
    watch(p.root);
    window.dispatchEvent(new Event('layout-applied')); // Smarthome måler kortene igen (fitHome i app.js)
    setTimeout(handles, anim ? 340 : 0);
  }
  // Faneskift: er kortene og pladsen som ved sidste besøg, bruges placeringen igen
  function openTab() {
    const tab = tabNow(); const m = kindNow === kind() && memo.get(tab);
    if (m) {
      setCss(m.css); const p = present(tab);
      if (p && sigOf(p) === m.sig) {
        rects = m.rects; sig = m.sig; watch(p.root);
        window.dispatchEvent(new Event('layout-applied')); setTimeout(handles, 0);
        return;
      }
    }
    apply({ keepMemo: true });
  }
  // Efter en ændring tegner graferne sig i deres nye størrelse
  const settle = () => setTimeout(() => window.dispatchEvent(new Event('resize')), 340);
  const sigOf = (p) => `${p.tab}|${p.root.clientWidth}x${p.root.clientHeight}|${p.items.map((i) => i.key).join()}`;
  let mo = null; let watched = null; let moT = null;
  function watch(root) {
    if (watched === root) return;
    if (mo) mo.disconnect();
    watched = root;
    mo = new MutationObserver(() => { clearTimeout(moT); moT = setTimeout(sync, 200); });
    mo.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
  }
  // Kort kan komme og gå af sig selv (fx Skole): ret kun til, når det sker
  function sync() {
    if (H || sizing) return;
    const p = present(); if (!p) return;
    if ((isTiled() || S.lists[p.tab]) && sigOf(p) !== sig) apply(); else handles();
  }

  /* ---------- Mellemrummene: træk for at ændre størrelse ---------- */
  const bars = document.createElement('div'); bars.className = 'lay-bars'; document.body.appendChild(bars);
  let sizing = null; let barSig = '';
  function handles() {
    if (sizing || H) return;
    const p = !small() && !S.lock && !document.body.classList.contains('locked') && !document.body.classList.contains('lay-icons') ? present() : null;
    let html = '';
    if (p && p.items.length > 1) {
      const t = current(p) || snap(p); const view = p.root.getBoundingClientRect();
      const box = (n) => { const l = leaves(n).map((k) => p.by[k].getBoundingClientRect()); return { l: Math.min(...l.map((r) => r.left)), t: Math.min(...l.map((r) => r.top)), r: Math.max(...l.map((r) => r.right)), b: Math.max(...l.map((r) => r.bottom)) }; };
      const go = (n, path) => {
        if (!n || n.id) return;
        const all = box(n); const row = n.d === 'r';
        n.k.forEach((q, i) => {
          go(q, [...path, i]); if (i === n.k.length - 1) return;
          const a = box(q); const b = box(n.k[i + 1]); const c = row ? (a.r + b.l) / 2 : (a.b + b.t) / 2;
          if (!row && (c < view.top || c > view.bottom)) return;
          const [x, y, w, h] = row ? [c - 11, Math.max(all.t, view.top), 22, Math.min(all.b, view.bottom) - Math.max(all.t, view.top)] : [all.l, c - 11, all.r - all.l, 22];
          html += `<div class="lay-bar ${row ? 'x' : 'y'}" data-path="${path.join('.')}" data-i="${i}" style="left:${Math.round(x)}px;top:${Math.round(y)}px;width:${Math.round(w)}px;height:${Math.round(h)}px"><i></i></div>`;
        });
      };
      go(t, []);
    }
    if (html !== barSig) { barSig = html; bars.innerHTML = html; }
  }
  bars.addEventListener('pointerdown', (e) => {
    const el = e.target.closest('.lay-bar'); if (!el || e.button > 0 || H || sizing) return;
    e.preventDefault(); const p = present(); if (!p) return;
    const t = clone(current(p) || snap(p)); let n = t;
    if (el.dataset.path) el.dataset.path.split('.').forEach((i) => { n = n.k[+i]; });
    const i = +el.dataset.i; const row = n.d === 'r'; const ar = area(p);
    const cut = place(t, ar.x, ar.y, ar.w, ar.h, ar.gap).cuts.find((c) => c.path.join('.') === el.dataset.path && c.i === i);
    if (!cut) return;
    const a = n.k[i]; const b = n.k[i + 1];
    sizing = { id: e.pointerId, p, t, a, b, wa: a.w, wb: b.w, row, k: cut.t / cut.full, p0: row ? e.clientX : e.clientY, el, before: clone(S), moved: false };
    el.classList.add('on'); el.setPointerCapture(e.pointerId);
  });
  bars.addEventListener('pointermove', (e) => {
    const z = sizing; if (!z || e.pointerId !== z.id) return;
    const px = (z.row ? e.clientX : e.clientY) - z.p0; if (!z.moved && Math.abs(px) < 6) return;
    z.moved = true;
    const min = Math.min((z.row ? 150 : 64) * z.k, z.wa, z.wb);
    const d = Math.max(min - z.wa, Math.min(z.wb - min, px * z.k));
    z.a.w = z.wa + d; z.b.w = z.wb - d;
    rules(z.p, z.t, null); z.el.style.translate = z.row ? `${d / z.k}px 0` : `0 ${d / z.k}px`;
  });
  const sizeEnd = () => {
    const z = sizing; if (!z) return; sizing = null; z.el.classList.remove('on'); barSig = '';
    if (!z.moved) { handles(); return; }
    S.trees[z.p.tab] = z.t; commit('Størrelsen er ændret', z.before, false);
  };
  bars.addEventListener('pointerup', sizeEnd); bars.addEventListener('pointercancel', sizeEnd);
  document.addEventListener('scroll', () => { if (!sizing && barSig) { clearTimeout(moT); moT = setTimeout(handles, 120); } }, true);

  /* ---------- Besked med Fortryd ---------- */
  const toastEl = document.createElement('div'); toastEl.className = 'sh-undo'; toastEl.setAttribute('role', 'status'); document.body.appendChild(toastEl);
  let toastT = null; let lastUndo = null;
  function toast(text, undo = null) {
    toastEl.innerHTML = `<span>${esc(text)}</span>${undo ? '<button type="button" class="pill-btn">↶ Fortryd</button>' : ''}`;
    toastEl.classList.toggle('plain', !undo); toastEl.classList.add('show');
    clearTimeout(toastT); toastT = setTimeout(() => toastEl.classList.remove('show'), undo ? 7000 : 3000);
    if (undo) { lastUndo = undo; $('button', toastEl).onclick = runUndo; }
  }
  function runUndo() { const u = lastUndo; lastUndo = null; if (!u) { toast('Der er ikke noget at fortryde'); return; } u(); toast('Fortrudt'); }
  function commit(text, before, anim = true) {
    save(); drawMenu(); apply({ anim }); settle();
    const k = kind();
    toast(text, () => { if (k !== kind()) return; S = before; save(); drawMenu(); apply({ anim: true }); settle(); });
  }

  /* ---------- Lille menu ---------- */
  const shade = document.createElement('div'); shade.className = 'lay-shade'; shade.hidden = true;
  const popEl = document.createElement('div'); popEl.className = 'lay-pop'; popEl.hidden = true; popEl.setAttribute('role', 'menu');
  document.body.append(shade, popEl);
  const closePop = () => { popEl.hidden = shade.hidden = true; $('#layBtn')?.classList.remove('on'); };
  shade.addEventListener('click', closePop);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !popEl.hidden) closePop(); });
  // rows: [{ icon, text, note, red, run }] eller { label } eller { chips: [[tekst, funktion]] }
  function pop(title, rows, x, y) {
    const acts = []; const act = (fn) => acts.push(fn) - 1;
    popEl.innerHTML = `<h3>${esc(title)}</h3>${rows.filter(Boolean).map((r) => (r.label ? `<p>${esc(r.label)}</p>`
      : r.chips ? `<div class="lay-chips">${r.chips.map(([t, fn]) => `<button type="button" class="chip" data-i="${act(fn)}">${esc(t)}</button>`).join('')}</div>`
      : `<button type="button" role="menuitem" class="lay-row${r.red ? ' red' : ''}" data-i="${act(r.run)}"><span>${r.icon}</span>${esc(r.text)}${r.note ? `<em>${esc(r.note)}</em>` : ''}</button>`)).join('')}`;
    popEl.hidden = shade.hidden = false;
    const w = popEl.offsetWidth; const h = popEl.offsetHeight;
    popEl.style.left = `${Math.max(10, Math.min(window.innerWidth - w - 10, x - w / 2))}px`;
    popEl.style.top = `${Math.max(10, Math.min(window.innerHeight - h - 10, y + h + 20 > window.innerHeight ? y - h - 14 : y + 14))}px`;
    popEl.onclick = (e) => { const b = e.target.closest('[data-i]'); if (b) { closePop(); acts[+b.dataset.i](); } };
  }

  /* ---------- Menuen i bunden ---------- */
  const allTabs = () => (small() && window.MobileMenu ? window.MobileMenu.all : TABS);
  const TABS = $$('#tabs .tab').map((t) => t.dataset.tab);
  const menu = () => mergeOrder(S.menu, allTabs()).filter((t) => !S.hidTabs.includes(t));
  const tabName = (id) => { const b = $(`#tabs .tab[data-tab="${id}"], [data-mtab="${id}"]`); return b ? ($('.m-lbl', b) || b).textContent.trim() : id; };
  function drawMenu(order = menu()) {
    if (small()) { if (window.MobileMenu) window.MobileMenu.render(order); return; }
    const bar = $('#tabs'); if (!bar) return;
    const by = Object.fromEntries($$('.tab', bar).map((t) => [t.dataset.tab, t]));
    TABS.forEach((t) => { if (by[t]) by[t].hidden = !order.includes(t); });
    order.forEach((t, i) => { const el = by[t]; if (el && bar.children[i] !== el) bar.insertBefore(el, bar.children[i] || null); });
  }

  /* ---------- Hold, løft, træk, slip ---------- */
  const hideZone = document.createElement('div'); hideZone.className = 'lay-hide'; hideZone.innerHTML = '<span>🙈</span>Slip her for at skjule'; document.body.appendChild(hideZone);
  const slot = document.createElement('div'); slot.className = 'lay-slot'; document.body.appendChild(slot);
  const NO = 'input, textarea, select, [contenteditable], .dim-track, [role="slider"], video, dialog, .kb, .hold-btn, .lay-bar, .lay-pop, .rest, .night, .login, .sh-undo, .bsh-toast';
  const TAP = 'button, a, [role="button"], [data-act], [data-more], [data-dev]';
  let H = null; let noClick = 0; let dev = null; // dev: enhederne på Smarthome (app.js)

  function pick(t) {
    if (!(t instanceof Element) || t.closest(NO) || S.lock || document.body.classList.contains('locked') || document.body.classList.contains('lay-icons')) return null;
    const tab = t.closest('#tabs .tab, [data-mtab]:not([data-mtab="more"])');
    if (tab) return { k: 'tab', el: tab, id: tab.dataset.tab || tab.dataset.mtab, wait: 400 };
    const d = t.closest('#home .device'); if (d && dev) return { k: 'dev', el: d, id: d.dataset.id, wait: 400 };
    const p = present(); if (!p) return null;
    const hit = p.items.find((i) => i.el.contains(t));
    return hit ? { k: 'card', el: hit.el, id: hit.key, p, wait: t.closest(TAP) ? 650 : 400 } : null;
  }
  const stop = (e) => { if (H && H.up && e.cancelable) e.preventDefault(); };
  document.addEventListener('touchmove', stop, { passive: false });
  document.addEventListener('pointerdown', (e) => {
    if (H || sizing || e.button > 0 || e.isPrimary === false) return;
    const h = pick(e.target); if (!h) return;
    H = { ...h, pid: e.pointerId, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, target: e.target };
    // Tegnes kortet om under trækket, sendes fingerens hændelser stadig til det gamle element
    e.target.addEventListener('touchmove', stop, { passive: false });
    H.t = setTimeout(lift, h.wait);
  });
  function lift() {
    const h = H; if (!h) return;
    if (!h.el.isConnected) { H = null; return; }
    h.up = true; h.before = clone(S);
    try { navigator.vibrate?.(12); } catch { /* ikke alle kan vibrere */ }
    try { document.documentElement.setPointerCapture(h.pid); } catch { /* musen er allerede sluppet */ }
    const r = h.el.getBoundingClientRect(); h.dx = h.x - r.left; h.dy = h.y - r.top; h.r = r;
    h.g = document.createElement('div'); h.g.className = `lay-ghost sh-ghost ${h.k}${h.el.closest('.card-home, .card-chores, .card-cams') ? ' loose' : ''}`;
    const c = h.el.cloneNode(true); c.removeAttribute('id'); $$('[id]', c).forEach((n) => n.removeAttribute('id'));
    // En kopi af en graf på canvas eller en video er tom; kortets ramme og tekst er nok til at kende det
    Object.assign(c.style, { width: `${r.width}px`, height: `${r.height}px`, margin: 0 });
    h.g.appendChild(c); h.g.style.transformOrigin = `${h.dx}px ${h.dy}px`; h.g.style.width = `${r.width}px`; h.g.style.height = `${r.height}px`;
    document.body.appendChild(h.g); moveGhost(h);
    if (h.k === 'card') { h.css = css.textContent; mark(h); } else h.el.classList.add('lay-src');
    document.body.classList.add('lay-up');
  }
  const moveGhost = (h) => { h.g.style.translate = `${h.x - h.dx}px ${h.y - h.dy}px`; };
  const mark = (h) => { css.textContent += `\n${h.p.sc.root} ${h.id}{opacity:0!important}`; };
  const hideRule = (h) => `\n${h.p.sc.root} ${h.id}{opacity:0!important}`;
  function begin(h) {
    h.moved = true; document.body.classList.add('lay-drag', `lay-${h.k}`); toastEl.classList.remove('show');
    if (h.k === 'tab') { h.order = menu(); if (small() && window.MobileMenu) window.MobileMenu.open(true); }
    if (h.k === 'dev') dev.start();
    if (h.k === 'card' && small()) { h.order = listNow(h.p); h.order0 = h.order.join(); }
    if (h.k === 'card' && !small()) {
      h.base = current(h.p) || snap(h.p); h.g.classList.add('mini');
      document.body.classList.add('lay-anim');
      const a = area(h.p); h.a = a; h.rects = {};
      // Det, man trækker hen over, måles mod det oprindelige layout, så intet hopper frem og tilbage under fingeren
      h.p.items.forEach((i) => { const r = i.el.getBoundingClientRect(); h.rects[i.key] = { x: r.left, y: r.top, w: r.width, h: r.height }; });
    }
  }
  document.addEventListener('pointermove', (e) => {
    const h = H; if (!h || e.pointerId !== h.pid) return;
    h.x = e.clientX; h.y = e.clientY; const far = Math.hypot(h.x - h.x0, h.y - h.y0);
    if (!h.up) { if (far > 10) { clearTimeout(h.t); drop(h); } return; }
    if (!h.moved) { if (far < 8) return; begin(h); }
    moveGhost(h);
    const z = hideZone.getBoundingClientRect(); const pad = 24;
    h.out = h.id !== 'hjem' && h.x > z.left - pad && h.x < z.right + pad && h.y < z.bottom + pad && h.y > z.top - pad;
    hideZone.classList.toggle('hot', h.out); h.g.classList.toggle('out', h.out);
    if (h.k === 'card' && !small()) { overTiles(h); return; }
    if (h.k !== 'tab') autoScroll(h);
    if (!h.out) overList(h);
  }, true);
  function autoScroll(h) {
    clearInterval(h.sc); let n = h.k === 'dev' ? h.el.parentElement : h.p.root;
    while (n && n !== document.body && !(n.scrollHeight > n.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(n).overflowY))) n = n.parentElement;
    const sc = n && n !== document.body ? n : document.scrollingElement; const r = sc === document.scrollingElement ? { top: 0, bottom: window.innerHeight - (small() ? 80 : 0) } : sc.getBoundingClientRect();
    const v = h.out ? 0 : h.y < r.top + 60 ? -10 : h.y > r.bottom - 60 ? 10 : 0;
    if (v) h.sc = setInterval(() => { sc.scrollTop += v; }, 16);
  }
  // FLIP: de andre glider hen på deres nye plads
  function flip(sel, keyFn, fn) {
    const at = new Map(sel().map((e) => [keyFn(e), e.getBoundingClientRect()])); fn();
    sel().forEach((e) => { const o = at.get(keyFn(e)); if (!o) return; const n = e.getBoundingClientRect(); const x = o.left - n.left; const y = o.top - n.top; if ((x || y) && e.animate) e.animate([{ transform: `translate(${x}px,${y}px)` }, { transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.2,.8,.25,1)' }); });
  }
  function overList(h) {
    if (Date.now() < (h.wait2 || 0)) return;
    const u = document.elementFromPoint(h.x, h.y); if (!u) return;
    if (h.k === 'dev') {
      const t = u.closest('#home .device'); let grid = null; let ref = null;
      if (t && t !== h.el) { const r = t.getBoundingClientRect(); grid = t.parentNode; ref = h.x > r.left + r.width / 2 ? t.nextElementSibling : t; if (ref === h.el || (grid === h.el.parentNode && ref === h.el.nextElementSibling)) return; }
      else if (!t) { const s = u.closest('#home .sh-sec'); grid = s && $('.sh-grid', s); if (!grid || grid.contains(h.el)) return; $('.sh-drop', grid)?.remove(); } else return;
      h.wait2 = Date.now() + 160;
      flip(() => $$('#home .device:not(.lay-src)'), (x) => x.dataset.id, () => grid.insertBefore(h.el, ref)); return;
    }
    const t = h.k === 'tab' ? u.closest('#tabs .tab, [data-mtab]:not([data-mtab="more"])') : (h.p.items.find((i) => i.el.contains(u)) || {}).el;
    if (!t) return;
    const id = h.k === 'tab' ? t.dataset.tab || t.dataset.mtab : keyOf(t, h.p.root);
    if (id === h.id || !h.order.includes(id)) return;
    const r = t.getBoundingClientRect(); const after = h.k === 'tab' ? h.x > r.left + r.width / 2 : h.y > r.top + r.height / 2;
    const next = h.order.filter((x) => x !== h.id); next.splice(next.indexOf(id) + (after ? 1 : 0), 0, h.id);
    if (next.join() === h.order.join()) return;
    h.order = next; h.wait2 = Date.now() + 170;
    if (h.k === 'tab') flip(() => $$(small() ? '[data-mtab]:not(.lay-src)' : '#tabs .tab:not(.lay-src)'), (x) => x.dataset.tab || x.dataset.mtab, () => drawMenu(next));
    else { const els = h.p.items.filter((i) => i.key !== h.id).map((i) => i.el); flip(() => els, (x) => x, () => rules(h.p, null, next, hideRule(h))); }
  }
  function overTiles(h) {
    const a = h.a; const x = h.x; const y = h.y; const L = a.ox + a.x; const T = a.oy + a.y; let key = ''; let t = h.base;
    if (h.out) { key = 'ud'; t = without(h.base, h.id); } else {
      const ed = x < L + 16 ? 'l' : x > L + a.w - 16 ? 'r' : y < T + 10 && y > T - 30 ? 't' : y > T + a.h - 10 && y < T + a.h + 30 ? 'b' : '';
      const hit = Object.entries(h.rects).find(([, r]) => x >= r.x - 7 && x <= r.x + r.w + 7 && y >= r.y - 7 && y <= r.y + r.h + 7);
      if (ed && h.p.items.length > 1) { key = `*${ed}`; t = atEdge(without(h.base, h.id), ed, h.id); }
      else if (hit && hit[0] !== h.id) { const s = edgeOf(hit[1], x, y); key = `${hit[0]}|${s}`; t = s ? insert(without(h.base, h.id), hit[0], s, h.id) : swap(h.base, h.id, hit[0]); }
    }
    if (key === h.key) return; h.key = key; h.tree = key && key !== 'ud' ? t : null;
    if (!key) { css.textContent = h.css + hideRule(h); slot.classList.remove('show'); return; } // tilbage, hvor det kom fra
    rules(h.p, t, null, hideRule(h));
    const r = rects[h.id]; slot.classList.toggle('show', !!r);
    if (r) Object.assign(slot.style, { left: `${a.ox + r.x}px`, top: `${a.oy + r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
  }
  function drop(h) { H = null; h.target.removeEventListener('touchmove', stop); clearInterval(h.sc); }
  function end(e) {
    const h = H; if (!h || e.pointerId !== h.pid) return;
    clearTimeout(h.t); drop(h); if (!h.up) return;
    noClick = Date.now() + 250;
    document.body.classList.remove('lay-up', 'lay-drag', 'lay-tab', 'lay-dev', 'lay-card', 'lay-anim'); hideZone.classList.remove('hot'); slot.classList.remove('show');
    const clear = () => { h.g.remove(); h.el.classList.remove('lay-src'); };
    if (!h.moved || e.type === 'pointercancel') {
      clear(); if (h.k === 'dev' && h.moved) dev.cancel(); if (h.k === 'tab' && h.moved) drawMenu(); if (h.k === 'card') apply();
      if (!h.moved && e.type !== 'pointercancel') holdMenu(h);
      return;
    }
    if (h.out) { clear(); if (h.k === 'dev') { dev.cancel(); dev.hide(h.id); } else hide(h.k, h.id, h.el, h.before); return; }
    // Kortet lander på sin plads
    const land = (r) => { if (!r || !h.g.animate) { clear(); return; } h.g.classList.remove('mini', 'out'); h.g.style.transition = 'translate .22s cubic-bezier(.2,.8,.25,1), scale .22s, width .22s, height .22s'; h.g.style.translate = `${r.left}px ${r.top}px`; setTimeout(clear, 220); };
    if (h.k === 'dev') { land(h.el.getBoundingClientRect()); setTimeout(() => dev.drop(h.id), 230); return; }
    if (h.k === 'tab') {
      land(h.el.getBoundingClientRect());
      if (h.order.join() === menu().join()) { drawMenu(); return; }
      S.menu = h.order.concat(S.hidTabs); setTimeout(() => commit('Menuen er ændret', h.before), 225); return;
    }
    if (small()) { land(h.el.isConnected ? h.el.getBoundingClientRect() : null); if (h.order.join() === h.order0) { apply(); return; } S.lists[h.p.tab] = h.order; }
    else if (!h.tree) { clear(); apply(); return; } else { const r = rects[h.id]; clear(); if (r) h.el.classList.add('lay-land'), setTimeout(() => h.el.classList.remove('lay-land'), 320); S.trees[h.p.tab] = h.tree; }
    commit(`${nameOf(h.id, h.el)} er flyttet`, h.before);
  }
  document.addEventListener('pointerup', end, true); document.addEventListener('pointercancel', end, true);
  // Klikket, der følger efter et hold, må ikke tænde en lampe eller skifte fane
  window.addEventListener('click', (e) => { if (Date.now() < noClick) { noClick = 0; e.stopPropagation(); e.preventDefault(); } }, true);

  function hide(k, id, el, before = clone(S)) {
    if (k === 'tab') { const n = tabName(id); S.menu = mergeOrder(S.menu, allTabs()); S.hidTabs = [...new Set([...S.hidTabs, id])]; commit(`${n} er skjult. Find det igen under •••`, before); if (tabNow() === id) window.Dash.showTab('hjem'); return; }
    const p = present(); const name = nameOf(id, el);
    if (!small()) S.trees[p.tab] = without(current(p) || snap(p), id) || undefined;
    (S.hid[p.tab] ||= []).push({ key: id, name });
    commit(`${name} er skjult. Find det igen under •••`, before);
  }
  function holdMenu(h) {
    if (h.k === 'dev') { dev.menu(h.id, h.x, h.y); return; }
    if (h.k === 'tab') { pop(tabName(h.id), [{ label: 'Hold og træk for at flytte.' }, h.id !== 'hjem' && { icon: '🙈', text: 'Skjul i menuen', red: true, run: () => hide('tab', h.id) }], h.x, h.y); return; }
    const sec = h.el.dataset.sec; const only = h.p.items.length < 2;
    pop(nameOf(h.id, h.el), [{ label: only ? 'Der er kun dette kort på siden.' : 'Hold og træk for at flytte.' }, sec && dev && { icon: '✏️', text: 'Navn og ikon', run: () => dev.section(sec) }, !only && { icon: '🙈', text: 'Skjul kortet', red: true, run: () => hide('card', h.id, h.el) }].filter(Boolean), h.x, h.y);
  }

  /* ---------- ••• Tilpas siden ---------- */
  function customize() {
    const b = $('#layBtn'); const r = b.getBoundingClientRect(); const tab = tabNow(); const hid = S.hid[tab] || []; const sh = tab === 'smarthome' && dev;
    b.classList.add('on');
    const back = (fn, text) => () => { const before = clone(S); fn(); commit(text, before); };
    const chips = hid.map((h) => [`＋ ${h.name}`, back(() => { S.hid[tab] = hid.filter((x) => x !== h); if (S.trees[tab]) S.trees[tab] = atEdge(S.trees[tab], 'r', h.key, 0.25); }, `${h.name} vises igen`)])
      .concat(sh ? dev.hidden().map((d) => [`＋ ${d.name}`, () => dev.show(d.id)]) : [])
      .concat(S.hidTabs.map((t) => [`＋ ${tabName(t)} i menuen`, back(() => { S.hidTabs = S.hidTabs.filter((x) => x !== t); }, 'Punktet er tilbage i menuen')]));
    pop('Tilpas siden', [
      { label: S.lock ? 'Layoutet er låst.' : small() ? 'Hold på et kort eller et menupunkt, og træk det.' : 'Hold på et kort eller et menupunkt, og træk det. Træk i mellemrummet for at ændre størrelse.' },
      sh && { icon: '➕', text: 'Ny sektion', run: () => dev.section(null) },
      sh && { icon: '🎨', text: 'Skift flere ikoner', run: () => dev.icons() },
      { icon: '↩️', text: 'Fortryd seneste', run: runUndo },
      { icon: S.lock ? '🔓' : '🔒', text: S.lock ? 'Lås op' : 'Lås layoutet', run: () => { S.lock = !S.lock; save(); apply(); toast(S.lock ? 'Layoutet er låst' : 'Layoutet er låst op'); } },
      { icon: '🔄', text: 'Nulstil siden', run: () => pop('Nulstil siden?', [{ label: sh ? 'Kortene og sektionerne sættes tilbage til standard. Skjulte enheder forbliver skjulte.' : 'Kortene sættes tilbage, som de stod fra starten.' }, { icon: '🔄', text: 'Ja, nulstil', red: true, run: () => { const before = clone(S); delete S.trees[tab]; delete S.lists[tab]; delete S.hid[tab]; const undoDev = sh ? dev.reset() : null; commit('Siden er nulstillet', before); if (undoDev) { const u = lastUndo; lastUndo = () => { undoDev(); u(); }; } } }], r.left, r.bottom) },
      (S.menu || S.hidTabs.length) && { icon: '🔄', text: 'Nulstil menuen', run: back(() => { S.menu = null; S.hidTabs = []; }, 'Menuen er nulstillet') },
      chips.length && { label: 'Skjult. Tryk for at vise igen.' }, chips.length && { chips },
    ], r.left, r.bottom);
  }
  $('#layBtn')?.addEventListener('click', customize);

  /* ---------- Start ---------- */
  let rz = null;
  window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { if (!H && !sizing) apply(); }, 120); });
  document.addEventListener('dash:tab', () => { closePop(); openTab(); });
  window.Layout = {
    tree, toast, pop, apply, handles, tiled: isTiled, menu, drawMenu,
    busy: () => !!(H && H.up) || !!sizing || Date.now() < noClick,
    dragging: () => !!(H && H.moved),
    devices: (api) => { dev = api; },
    start() {
      drawMenu(); apply();
      if (!window.Auth) return;
      window.Auth.onReady(() => {
        S = readLocal(); drawMenu(); apply(); fetchRow();
        window.sb.channel('dashboard-ui-layout').on('postgres_changes', { event: '*', schema: 'public', table: 'homey_layout' }, (m) => { const id = m.new && m.new.id; if (!id || id === rowId()) fetchRow(); }).subscribe();
      });
    },
  };
  window.addEventListener('load', () => window.Layout.start());
})();
