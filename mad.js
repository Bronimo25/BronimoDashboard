// 🍽️ Mad: ugens madplan fra madappen (mad.bronimo.dk). Samme tabeller (meal_*) og samme edge-funktion "madplan",
// så forslag kan godkendes og retter byttes direkte fra køkkenskærmen. Godkendte retter ligger i iCloud-kalenderen
// "Madplan", som madplan-rækken på Hjem allerede viser; den får emoji og kcal herfra via window.Mad.info().
(() => {
  'use strict';
  const { $, esc, detail } = window.Dash;
  const sb = () => window.sb;
  const DAY_SHORT = ['Søn', 'Man', 'Tir', 'Ons', 'Tor', 'Fre', 'Lør'];
  const DAY_LONG = ['søndag', 'mandag', 'tirsdag', 'onsdag', 'torsdag', 'fredag', 'lørdag'];
  const CATEGORIES = ['Frugt & grønt', 'Kød & fisk', 'Mejeri & æg', 'Brød & bageri', 'Kolonial', 'Bagning & krydderier', 'Frost', 'Pålæg', 'Drikkevarer', 'Andet'];
  const WISHES = ['Hurtig', 'Fisk', 'Vegetar', 'Børnefavorit', 'Rester', 'Hyggemad'];

  let prefs = {}; let recipes = new Map(); let plan = new Map(); let lists = []; let tdata = null;
  let week = null; let sel = null; let loaded = false; let missing = false; let busyMsg = '';
  let servings = null; const doneSteps = new Set();

  /* ---------- Hjælpere ---------- */
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const fromIso = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const monday = (d) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
  const isoWeek = (d) => { const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7)); return Math.ceil(((t - new Date(Date.UTC(t.getUTCFullYear(), 0, 1))) / 864e5 + 1) / 7); };
  const todayIso = () => iso(new Date());
  const weekDays = () => Array.from({ length: 7 }, (_, i) => iso(addDays(week, i)));
  const fmtDay = (s) => { const d = fromIso(s); return `${DAY_LONG[d.getDay()]} ${d.getDate()}/${d.getMonth() + 1}`; };
  const num = (n, dec = 0) => (n == null || n === '' || !Number.isFinite(Number(n)) ? '' : Number(n).toLocaleString('da-DK', { maximumFractionDigits: dec }));
  const recipeOn = (d) => { const p = plan.get(d); return p ? recipes.get(p.recipe_id) : null; };
  function fmtQty(qty, unit) {
    if (qty == null || !Number(qty)) return unit || '';
    let q = Number(qty); let u = (unit || '').trim();
    if (u === 'g' && q >= 1000) { q /= 1000; u = 'kg'; }
    if (u === 'ml' && q >= 1000) { q /= 1000; u = 'l'; }
    if (u === 'g' && q >= 100) q = Math.round(q / 10) * 10;
    return `${num(q, q >= 100 ? 0 : q >= 10 ? (Number.isInteger(q) ? 0 : 1) : 2)}${u ? ` ${u}` : ''}`;
  }
  const isMadTab = () => $('main.grid').dataset.tab === 'mad';
  const M = () => window.MadMaal;
  const mctx = () => ({ people: prefs.people || [], data: tdata, plan, recipes });
  const adults = () => (prefs.people || []).filter((p) => p.adult);
  const portions = (d, r) => (M() && r ? adults().map((a) => { const x = M().portion(mctx(), a.name, d, r); return x ? `${a.name} ${M().fmtPortion(x)}${M().target(mctx(), a.name).isTrain(d) ? ' 💪' : ''}` : ''; }).filter(Boolean) : []);

  async function fn(body) {
    const { data, error } = await sb().functions.invoke('madplan', { body });
    if (error) {
      let msg = error.message;
      try { const j = await error.context.json(); if (j && j.error) msg = j.error; } catch { /* ingen JSON */ }
      throw new Error(msg);
    }
    if (data && data.error) throw new Error(data.error);
    return data;
  }

  /* ---------- Data ---------- */
  async function load() {
    if (!week) { const now = new Date(); week = monday(now); }
    const cur = monday(new Date());
    const from = iso(addDays(week < cur ? week : cur, -7)); const to = iso(addDays(week > cur ? week : cur, 27));
    const [p, r, m, l] = await Promise.all([
      sb().from('meal_prefs').select('data').eq('id', 1).maybeSingle(),
      sb().from('meal_recipes').select('*').order('name').limit(1000),
      sb().from('meal_plan').select('*').gte('day', from).lte('day', to),
      sb().from('shopping_lists').select('id,name,icon,position').order('position'),
    ]);
    const err = p.error || r.error || m.error;
    if (err) { missing = /meal_|relation|schema cache/i.test(err.message || ''); throw new Error(err.message); }
    missing = false;
    prefs = (p.data && p.data.data) || {};
    recipes = new Map((r.data || []).map((x) => [x.id, x]));
    plan = new Map((m.data || []).map((x) => [x.day, x]));
    lists = l.data || [];
    loaded = true;
    // Madlog og træning til dagens status pr. voksen (fælles regler i mad-maal.js)
    if (window.MadMaal) { try { tdata = await window.MadMaal.load(sb()); } catch { /* status vises uden */ } }
  }
  let reloadTimer = 0;
  function reload() {
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(async () => { try { await load(); } catch { /* vis gamle data */ } render(); }, 300);
  }

  /* ---------- Hjem: emoji og kcal på madplan-rækken + "forslag venter" ---------- */
  window.Mad = {
    info(day) {
      const r = recipeOn(day); if (!r) return null;
      return { name: r.name, emoji: r.emoji, kcal: r.kcal, protein: r.protein, minutes: r.minutes, status: plan.get(day).status };
    },
  };
  function renderHome() {
    const pending = [...plan.values()].filter((p) => p.status === 'forslag' && p.day >= todayIso()).length;
    const b = $('#mealPending');
    if (b) { b.hidden = !pending; b.textContent = `✨ ${pending === 1 ? '1 forslag venter' : `${pending} forslag venter`}`; }
    window.Mad.pending = pending; // vises blandt beskederne i toppen (beskeder.js)
    if (window.Calendar && window.Calendar.rerender) window.Calendar.rerender();
    document.dispatchEvent(new CustomEvent('dash:beskeder'));
  }

  /* ---------- Fanen ---------- */
  function render() {
    renderHome();
    if (!isMadTab()) return;
    if (missing) { $('#madWeek').innerHTML = '<div class="g-empty">Madplanens tabeller er ikke oprettet endnu.</div>'; return; }
    if (!loaded) { $('#madWeek').innerHTML = '<div class="g-empty">Henter madplanen…</div>'; return; }
    const days = weekDays(); const today = todayIso();
    if (!sel || !days.includes(sel)) sel = days.includes(today) ? today : (days.find((d) => plan.get(d)) || days[0]);
    const end = addDays(week, 6);
    $('#madTitle').textContent = `🍽️ Uge ${isoWeek(week)}`;
    $('#madRange').textContent = `${week.getDate()}/${week.getMonth() + 1} – ${end.getDate()}/${end.getMonth() + 1}`;

    const pending = days.filter((d) => plan.get(d)?.status === 'forslag');
    const open = days.filter((d) => d >= today && plan.get(d)?.status !== 'godkendt');
    const planned = days.filter((d) => plan.get(d) && d >= today);
    $('#madActions').innerHTML = `
      ${open.length ? `<button type="button" class="pill-btn" data-act="suggest">✨ ${pending.length ? 'Nyt forslag' : `Foreslå ${open.length === 7 ? 'ugen' : `${open.length} dage`}`}</button>` : ''}
      ${planned.length ? '<button type="button" class="pill-btn" data-act="shop">🛒 Indkøb til ugen</button>' : ''}
      ${pending.length ? `<button type="button" class="add-btn wide" data-act="approve">✓ Godkend ${pending.length === 1 ? '1 ret' : `${pending.length} retter`}</button>` : ''}`;

    $('#madWeek').innerHTML = (busyMsg ? `<div class="md-busy"><span class="md-spark">✨</span>${esc(busyMsg)}</div>` : '') + days.map((d) => {
      const p = plan.get(d); const r = recipeOn(d); const dt = fromIso(d);
      const tags = [];
      if (p) tags.push(p.status === 'godkendt' ? '<span class="md-tag ok">I kalenderen</span>' : '<span class="md-tag new">Forslag</span>');
      if (r && r.minutes && r.minutes <= 25) tags.push(`<span class="md-tag fast">⏱ ${r.minutes} min</span>`);
      const meta = r ? [r.kcal ? `${num(r.kcal)} kcal` : '', r.protein ? `${num(r.protein)} g protein` : '', ...portions(d, r)].filter(Boolean).join(' · ') : '';
      return `<div class="md-day${d === sel ? ' sel' : ''}${d === today ? ' today' : ''}${d < today ? ' past' : ''}" data-day="${d}">
        <div class="md-date">${DAY_SHORT[dt.getDay()]}<b>${dt.getDate()}</b></div>
        <div class="md-emoji">${r ? esc(r.emoji) : ''}</div>
        <div class="md-main"><div class="md-dish${r ? '' : ' empty'}">${r ? esc(r.name) : 'Ikke planlagt'}</div>
          ${p ? `<div class="md-meta">${tags.join('')}${esc(meta)}</div>` : ''}</div>
        <button type="button" class="md-swap" data-swap="${d}" aria-label="Byt ret">⟳</button>
      </div>`;
    }).join('');
    renderRecipe();
    renderNutrition(days);
  }

  function renderRecipe() {
    const r = recipeOn(sel); const p = plan.get(sel);
    if (!r) {
      $('#madRecTitle').textContent = `Opskrift · ${fmtDay(sel)}`;
      $('#madRec').innerHTML = `<div class="g-empty big"><div>🍽️</div><p>Ingen ret ${sel === todayIso() ? 'i dag' : `på ${esc(fmtDay(sel))}`}.</p><button type="button" class="pill-btn" data-swap="${sel}">⟳ Find en ret</button></div>`;
      return;
    }
    const base = r.servings || 4; const sv = servings || Number(prefs.servings) || base; const f = sv / base;
    $('#madRecTitle').textContent = sel === todayIso() ? 'I dag' : fmtDay(sel)[0].toUpperCase() + fmtDay(sel).slice(1);
    const pantry = pantryWords();
    $('#madRec').innerHTML = `
      <div class="md-rhead"><span class="md-remoji">${esc(r.emoji)}</span><div><h3>${esc(r.name)}</h3>
        ${p && p.note ? `<div class="md-note">✨ ${esc(p.note)}</div>` : ''}</div>
        <button type="button" class="${window.Dash.kept() ? 'add-btn wide on' : 'pill-btn'} md-cook" data-act="cook" aria-pressed="${window.Dash.kept()}">👩‍🍳 ${window.Dash.kept() ? 'Laver mad · tryk når du er færdig' : 'Jeg laver mad'}</button></div>
      <div class="md-kpis">
        <div><b>${r.kcal ? num(r.kcal) : '–'}</b><span>kcal/voksen</span></div>
        <div><b>${r.protein ? `${num(r.protein)} g` : '–'}</b><span>protein</span></div>
        <div><b>${r.veg != null ? num(r.veg, 1) : '–'}</b><span>grønt</span></div>
        <div><b>${r.minutes || '–'}</b><span>minutter</span></div>
      </div>
      ${portions(sel, r).length ? `<div class="md-por">🍽️ Portion pr. voksen: <b>${esc(portions(sel, r).join(' · '))}</b></div>` : ''}
      <div class="md-cols">
        <div><div class="md-sub">Ingredienser <span class="md-step"><button type="button" data-sv="-1">−</button>${sv} pers.<button type="button" data-sv="1">+</button></span></div>
          ${(r.ingredients || []).map((i) => `<div class="md-ing${isPantry(i.name, pantry) ? ' home' : ''}"><span>${esc(i.name)}</span><span>${esc(fmtQty(i.qty * f, i.unit))}</span></div>`).join('')}
          <div class="md-rbtns"><button type="button" class="pill-btn" data-act="shopone">🛒 På indkøbslisten</button><button type="button" class="pill-btn" data-swap="${sel}">⟳ Byt</button><button type="button" class="pill-btn md-remove" data-act="remove">Fjern fra madplanen</button></div>
        </div>
        <div><div class="md-sub">Sådan gør du <span class="muted-s">tryk på et trin, når det er klaret</span></div>
          <ol class="md-steps">${(r.steps || []).map((s, i) => `<li data-step="${i}" class="${doneSteps.has(`${r.id}:${i}`) ? 'done' : ''}">${esc(s)}</li>`).join('')}</ol></div>
      </div>`;
  }

  // 🎯 I dag pr. voksen (fra madloggen) + ugens retter mod aftensmålene
  function renderNutrition(days) {
    const today = todayIso(); const ad = adults().filter((p) => p.kcal || p.protein);
    const ring = (v, g, color) => {
      const pct = g ? Math.min(1, v / g) : 0; const C = 2 * Math.PI * 26;
      return `<svg viewBox="0 0 64 64" class="md-ring"><circle cx="32" cy="32" r="26" class="bg"/><circle cx="32" cy="32" r="26" class="fg ${color}" stroke-dasharray="${(pct * C).toFixed(1)} ${C.toFixed(1)}"/></svg>`;
    };
    const people = M() && tdata ? ad.map((a) => {
      const log = tdata.log.filter((r) => r.person === a.name && r.day === today);
      const dp = M().dayPlan(mctx(), a.name, today, log);
      const t = dp.total; const leftK = Math.round(dp.g.kcal - t.kcal); const leftP = Math.round(dp.g.protein - t.protein);
      const nowKey = M().mealNow();
      const order = ['morgenmad', 'frokost', 'aftensmad', 'snack'];
      const next = dp.meals.find((m) => m.key === nowKey && !m.logged) || dp.meals.filter((m) => !m.logged && order.indexOf(m.key) > order.indexOf(nowKey))[0] || dp.meals.find((m) => m.key === 'snack' && leftP > 10);
      let nextHtml = '';
      if (next && next.fixed) nextHtml = `<div class="md-next"><span>${esc(next.label)}</span><b>${esc(dp.recipe.emoji)} ${M().fmtPortion(dp.portion)} ${dp.portion > 1 ? 'portioner' : 'portion'} ${esc(dp.recipe.name)}</b><small>${num(next.fixed.kcal)} kcal · ${num(next.fixed.protein)} g protein</small></div>`;
      else if (next && next.target) { const i = M().ideas(mctx(), a.name, next.key, next.target)[0]; nextHtml = `<div class="md-next"><span>Næste: ${esc(next.label)} · ca. ${num(next.target.kcal)} kcal · ${num(next.target.protein)} g protein</span>${i ? `<b>${esc(i.emoji)} ${esc(i.title)}</b><small>${num(i.kcal)} kcal · ${num(i.protein)} g protein${i.fav ? ' · favorit' : ''}</small>` : ''}</div>`; }
      return `<div class="md-person">
        <div class="md-ph"><b>${esc(a.name)}</b>${dp.g.train ? '<span class="md-tag fast">💪 Træningsdag</span>' : ''}</div>
        <div class="md-rings">
          <div>${ring(t.kcal, dp.g.kcal, leftK < 0 ? 'over' : 'k')}<div class="md-rv"><b>${num(Math.abs(leftK))}</b><span>kcal ${leftK >= 0 ? 'tilbage' : 'over'}</span></div></div>
          <div>${ring(t.protein, dp.g.protein, 'p')}<div class="md-rv"><b>${leftP > 0 ? `${num(leftP)} g` : '✓'}</b><span>${leftP > 0 ? 'protein mangler' : 'protein nået'}</span></div></div>
        </div>
        ${nextHtml}
      </div>`;
    }).join('') : '';
    // Ugens aftensmad pr. voksen: portion × ret mod aftensmålet
    const rs = days.map(recipeOn).filter(Boolean);
    const veg = rs.reduce((a, r) => a + (Number(r.veg) || 0), 0);
    const per = M() ? ad.map((a) => {
      const xs = days.filter((d) => recipeOn(d)).map((d) => { const r = recipeOn(d); const f = M().portion(mctx(), a.name, d, r) || 1; return { got: f * (Number(r.protein) || 0), goal: M().target(mctx(), a.name).dinner(d).protein }; });
      if (!xs.length) return '';
      const got = xs.reduce((s2, x) => s2 + x.got, 0) / xs.length; const goal = xs.reduce((s2, x) => s2 + x.goal, 0) / xs.length;
      return `${esc(a.name)} <b>${num(got)}${goal ? `/${num(goal)}` : ''} g</b>`;
    }).filter(Boolean).join(' · ') : '';
    $('#madNut').innerHTML = (people ? `<div class="md-people">${people}</div>` : '<div class="placeholder-note">Sæt kcal- og proteinmål under Familie i madappen (🧮 Beregn mål).</div>')
      + (rs.length ? `<div class="md-weekline">Ugens aftensmad, protein i snit pr. aften: ${per || '–'} · <b>${num(veg, 1)}</b> portioner grønt</div>` : '');
  }

  /* ---------- Handlinger ---------- */
  async function run(msg, job) {
    busyMsg = msg; render();
    try { await job(); await load(); } catch (e) { detail('🍽️ Madplan', `<p>Det gik galt: ${esc(e.message)}</p>`); } finally { busyMsg = ''; render(); }
  }
  const suggest = (days, wish = '') => run(days.length === 1 ? `Claude finder en ret til ${fmtDay(days[0])}…` : `Claude planlægger ${days.length} dage… (20-60 sek.)`, () => fn({ action: 'suggest', days, wish }));

  function openSwap(day) {
    const cur = recipeOn(day);
    const saved = [...recipes.values()].sort((a, b) => (b.favorite - a.favorite) || a.name.localeCompare(b.name, 'da')).slice(0, 40);
    detail(`⟳ ${esc(fmtDay(day)[0].toUpperCase() + fmtDay(day).slice(1))}`, `
      <div class="md-swapbox">
        <div class="placeholder-note">${cur ? `Nu: ${esc(cur.emoji)} ${esc(cur.name)}` : 'Ingen ret endnu'}</div>
        <div class="md-sub">Ønske til Claude (valgfrit)</div>
        <input type="text" class="md-wish" id="madWish" placeholder="Skriv selv, fx noget med oksekød" aria-label="Ønske til Claude" autocomplete="off" enterkeyhint="go" maxlength="200">
        <div class="md-chips">${WISHES.map((w) => `<button type="button" class="pill-btn" data-wish="${w}">${w}</button>`).join('')}</div>
        <button type="button" class="add-btn wide" id="madAsk">✨ Ny ret fra Claude</button>
        ${saved.length ? `<div class="md-sub">Eller vælg en gemt ret</div><div class="md-saved">${saved.map((r) => `<button type="button" class="md-pick" data-pick="${r.id}"><span>${esc(r.emoji)}</span><b>${esc(r.name)}</b>${r.favorite ? '<i>★</i>' : ''}</button>`).join('')}</div>` : ''}
        ${plan.get(day) ? '<button type="button" class="pill-btn md-clear" id="madClear">Fjern retten fra dagen</button>' : ''}
      </div>`);
    const box = $('#detailBody');
    box.querySelectorAll('[data-wish]').forEach((b) => b.addEventListener('click', () => b.classList.toggle('on')));
    const ask = () => {
      const wish = [$('#madWish').value.trim(), ...[...box.querySelectorAll('[data-wish].on')].map((b) => b.dataset.wish.toLowerCase())].filter(Boolean).join(', ');
      $('#detail').close(); suggest([day], wish);
    };
    // Behold fokus i feltet: ellers lukker skærmtastaturet midt i et museklik, vinduet hopper, og klikket rammer forbi
    box.querySelectorAll('button').forEach((b) => b.addEventListener('mousedown', (e) => e.preventDefault()));
    $('#madAsk').addEventListener('click', ask);
    $('#madWish').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); ask(); } });
    box.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', () => { $('#detail').close(); run('Gemmer…', () => fn({ action: 'set', day, recipe_id: b.dataset.pick })); }));
    if ($('#madClear')) $('#madClear').addEventListener('click', () => { $('#detail').close(); run('Fjerner…', () => fn({ action: 'clear', day })); });
  }

  /* ---------- Indkøb (samme regler som madappen) ---------- */
  const pantryWords = () => String(prefs.pantry || '').split(/[,;\n]/).map((s) => s.trim().toLowerCase()).filter(Boolean);
  function isPantry(name, words) {
    // Kun hele ord, så "peber" ikke rammer peberfrugt (samme regel som i Mad-appen).
    // Få faste endelser er stadig samme vare: bouillonterning, hvidløgsfed.
    const n = String(name || '').toLowerCase();
    const parts = n.split(/[^a-zæøåéü0-9]+/).filter(Boolean).map((x) => x.replace(/s?(terning(er)?|fed)$/, '') || x);
    return words.some((w) => n === w || parts.includes(w) || (/[^a-zæøåéü0-9]/.test(w) && ` ${n} `.includes(` ${w} `)));
  }
  const looseKey = (s) => String(s || '').toLowerCase().replace(/[^a-zæøå0-9 ]+/g, ' ').replace(/(^|\s)øko(logiske?)?(?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim();
  function shopQty(it) {
    const u = it.unit; const q = it.qty;
    if (!q) return '';
    if (['stk', 'ds', 'bundt', 'pk', 'fed', ''].includes(u)) { const c = Math.ceil(q - 0.05); return u === 'stk' || !u ? String(c) : `${c} ${u}`; }
    if (['spsk', 'tsk'].includes(u)) return '';
    return fmtQty(q, u);
  }
  async function openShop(entries) {
    if (!entries.length) return;
    const map = new Map();
    for (const { recipe, factor, day } of entries) {
      for (const i of recipe.ingredients || []) {
        let unit = (i.unit || '').trim().toLowerCase(); let qty = Number(i.qty) * factor;
        if (unit === 'kg') { unit = 'g'; qty *= 1000; } if (unit === 'l') { unit = 'dl'; qty *= 10; } if (unit === 'ml') { unit = 'dl'; qty /= 100; }
        const key = `${looseKey(i.name)}|${unit}`;
        const cur = map.get(key) || { name: i.name.trim(), unit, qty: 0, category: i.category, days: new Set() };
        cur.qty += Number.isFinite(qty) ? qty : 0; if (day) cur.days.add(day); map.set(key, cur);
      }
    }
    const items = [...map.values()];
    const { data: cat } = await sb().from('shopping_catalog').select('name_key,name,category,last_store').order('use_count', { ascending: false }).limit(1000);
    const exact = new Map(); const loose = new Map();
    for (const c of cat || []) { if (!exact.has(c.name_key)) exact.set(c.name_key, c); const k = looseKey(c.name); if (k && !loose.has(k)) loose.set(k, c); }
    const pantry = pantryWords();
    items.forEach((i) => {
      const c = exact.get(i.name.toLowerCase()) || loose.get(looseKey(i.name));
      if (c) { i.name = c.name || i.name; i.category = c.category || i.category; i.store = c.last_store || null; }
      i.on = !isPantry(i.name, pantry);
    });
    const list = lists.find((l) => l.name === (prefs.list || 'Indkøb')) || lists[0];
    const groups = CATEGORIES.concat([...new Set(items.map((i) => i.category))].filter((c) => !CATEGORIES.includes(c)));
    const CAT_EMOJI = { 'Frugt & grønt': '🥦', 'Kød & fisk': '🥩', 'Mejeri & æg': '🥚', 'Brød & bageri': '🍞', 'Kolonial': '🥫', 'Bagning & krydderier': '🧂', 'Frost': '🧊', 'Pålæg': '🧀', 'Drikkevarer': '🧃', 'Andet': '🛍️' };
    const goText = () => { const n = items.filter((i) => i.on).length; return [n, `Læg ${n} ${n === 1 ? 'vare' : 'varer'} på listen`]; };
    const [n0, t0] = goText();
    detail(`🛒 Til ${esc(list ? list.name : 'indkøbslisten')}`, `<div class="md-shop">
      <div class="placeholder-note">${entries.length === 1 ? esc(entries[0].recipe.name) : `${entries.length} retter`} · tryk på det, I har hjemme, for at fjerne det.</div>
      ${groups.filter((g) => items.some((i) => i.category === g)).map((g) => `<div class="md-sub">${CAT_EMOJI[g] || '🛍️'} ${esc(g)}</div>
      <div class="md-shopgrid">${items.map((it, ix) => (it.category !== g ? '' : `
        <button type="button" class="md-shopt${it.on ? ' on' : ''}" data-ix="${ix}" aria-pressed="${it.on}"><span class="md-shopc" aria-hidden="true"></span>
          <span class="md-shopx"><b>${esc(it.name)}</b><small>${esc(shopQty(it) || fmtQty(it.qty, it.unit))}${it.on ? '' : ' · har vi'}${it.store ? ` · ${esc(it.store)}` : ''}</small></span></button>`)).join('')}</div>`).join('')}
      <button type="button" class="add-btn wide" id="madShopGo"${n0 ? '' : ' disabled'}>${t0}</button></div>`);
    $('#detailBody').querySelectorAll('[data-ix]').forEach((t) => t.addEventListener('click', () => {
      const it = items[t.dataset.ix]; it.on = !it.on;
      t.classList.toggle('on', it.on); t.setAttribute('aria-pressed', it.on);
      const [n, txt] = goText(); $('#madShopGo').textContent = txt; $('#madShopGo').disabled = !n;
    }));
    $('#madShopGo').addEventListener('click', async () => {
      if (!list) return;
      $('#madShopGo').disabled = true;
      const { data: existing } = await sb().from('shopping_items').select('name').eq('list_id', list.id).eq('checked', false);
      const have = new Set((existing || []).map((e) => looseKey(e.name)));
      const { data: me } = await sb().rpc('my_display_name');
      const chosen = items.filter((i) => i.on);
      const rows = chosen.filter((i) => !have.has(looseKey(i.name))).map((i) => ({
        list_id: list.id, name: i.name, qty: shopQty(i) || null, category: i.category || 'Andet', store: i.store || null,
        note: entries.length === 1 ? `🍽️ ${entries[0].recipe.name}` : `🍽️ ${[...i.days].sort().map((d) => DAY_SHORT[fromIso(d).getDay()]).join(', ') || 'Madplan'}`,
        added_by: me || 'Køkkenskærmen', checked: false, urgent: false,
      }));
      const { error } = rows.length ? await sb().from('shopping_items').insert(rows) : { error: null };
      const skipped = chosen.length - rows.length;
      detail('🛒 Indkøb', error ? `<p>Det gik galt: ${esc(error.message)}</p>` : `<p>${rows.length} ${rows.length === 1 ? 'vare' : 'varer'} lagt på ${esc(list.name)}${skipped ? ` (${skipped} stod der allerede)` : ''}.</p>`);
    });
  }

  /* ---------- Klik ---------- */
  $('main.grid').addEventListener('click', (e) => {
    if (!isMadTab()) return;
    const t = e.target;
    const sw = t.closest('[data-swap]'); if (sw) { openSwap(sw.dataset.swap); return; }
    const act = t.closest('[data-act]');
    if (act) {
      const days = weekDays(); const today = todayIso();
      if (act.dataset.act === 'suggest') suggest(days.filter((d) => d >= today && plan.get(d)?.status !== 'godkendt'));
      if (act.dataset.act === 'approve') run('Lægger retterne i kalenderen…', async () => { const r = await fn({ action: 'approve', days: days.filter((d) => plan.get(d)?.status === 'forslag') }); if (r.errors && r.errors.length) throw new Error(r.errors.join('; ')); if (window.Calendar) window.Calendar.reload(); });
      if (act.dataset.act === 'shop') openShop(days.filter((d) => d >= today && recipeOn(d)).map((d) => { const r = recipeOn(d); return { recipe: r, factor: (Number(prefs.servings) || r.servings || 4) / (r.servings || 4), day: d }; }));
      if (act.dataset.act === 'shopone') { const r = recipeOn(sel); const base = r.servings || 4; openShop([{ recipe: r, factor: (servings || Number(prefs.servings) || base) / base, day: sel }]); }
      if (act.dataset.act === 'remove') {
        // Rød knap, der spørger: første tryk beder om bekræftelse, andet tryk fjerner (også fra iCloud-kalenderen)
        if (!act.classList.contains('confirm')) {
          act.classList.add('confirm'); act.textContent = 'Tryk igen for at fjerne';
          setTimeout(() => { if (act.isConnected) { act.classList.remove('confirm'); act.textContent = 'Fjern fra madplanen'; } }, 4000);
          return;
        }
        const day = sel;
        run('Fjerner retten…', async () => { await fn({ action: 'clear', day }); if (window.Calendar) window.Calendar.reload(); });
        return;
      }
      if (act.dataset.act === 'cook') { window.Dash.keepOpen(!window.Dash.kept()); renderRecipe(); return; } // skærmen bliver på opskriften
      if (act.dataset.act === 'prev' || act.dataset.act === 'next') { week = addDays(week, act.dataset.act === 'prev' ? -7 : 7); sel = null; reload(); render(); }
      return;
    }
    const sv = t.closest('[data-sv]'); if (sv) { const r = recipeOn(sel); servings = Math.min(20, Math.max(1, (servings || Number(prefs.servings) || (r && r.servings) || 4) + Number(sv.dataset.sv))); renderRecipe(); return; }
    const st = t.closest('[data-step]'); if (st) { const r = recipeOn(sel); const k = `${r.id}:${st.dataset.step}`; if (doneSteps.has(k)) doneSteps.delete(k); else doneSteps.add(k); st.classList.toggle('done'); return; }
    const day = t.closest('.md-day'); if (day) { sel = day.dataset.day; servings = null; render(); }
  });
  $('#mealPending').addEventListener('click', (e) => {
    e.stopPropagation();
    const first = [...plan.values()].filter((p) => p.status === 'forslag' && p.day >= todayIso()).sort((a, b) => a.day.localeCompare(b.day))[0];
    if (first) { week = monday(fromIso(first.day)); sel = first.day; }
    const tab = document.querySelector('.tab[data-tab="mad"]'); if (tab) tab.click();
  });
  // Fanen vises: tegn den (og hent igen, hvis det er længe siden)
  new MutationObserver(() => { if (isMadTab()) render(); }).observe($('main.grid'), { attributes: true, attributeFilter: ['data-tab'] });

  window.Auth.onReady(async () => {
    try { await load(); } catch { /* vist i fanen */ }
    render();
    sb().channel('dashboard-mad')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'meal_plan' }, reload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'meal_recipes' }, reload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'meal_prefs' }, reload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'food_log' }, reload)
      .subscribe();
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reload(); });
    setInterval(() => { if (isMadTab()) reload(); }, 5 * 60 * 1000); // madloggen fra telefonerne
    setInterval(() => { if (iso(monday(new Date())) !== iso(monday(addDays(week, 0))) && !isMadTab()) week = monday(new Date()); reload(); }, 30 * 60 * 1000);
  });
})();
