// Tilbud fra prej.dk. Edge-funktionen "tilbud" henter dagens tilbud kl. 6 (pg_cron) til tabellen
// tilbud_offers. Her læses de og bruges tre steder:
//  1. 🏷️-mærker ved varerne på indkøbslisten (shopping.js kalder Tilbud.badge)
//  2. Overvågede varer (tabel tilbud_watch): vises kun i fanen (ikke på Hjem, Runes ønske 19. dec)
//  3. Fanen 🏷️ Tilbud med søgning, kæder, sortering og "Tilføj til liste"
//  4. Tilbud i "Tilføj vare": når man skriver en vare, vises matchende tilbud (shopping.js kalder Tilbud.addTiles)
// Matchreglen er den samme som i SQL-funktionen tilbud_match. Data fra Prej (prej.dk).
(() => {
  'use strict';
  const { LOCALE, $, esc } = window.Dash;
  const sb = () => window.sb;

  // Kæder hos prej -> butik på indkøbslisten (shopping_stores.name) og logo i icons/stores
  const CHAINS = {
    rema1000: { name: 'Rema 1000', store: 'Rema 1000', logo: 'rema1000.dk' },
    netto: { name: 'Netto', store: 'Netto', logo: 'netto.dk' },
    superbrugsen: { name: 'SuperBrugsen', store: 'SuperBrugsen', logo: 'superbrugsen.dk' },
    bilkatogo: { name: 'Bilka', store: 'Bilka', logo: 'bilka.dk' },
    bilka: { name: 'Bilka', store: 'Bilka', logo: 'bilka.dk' },
    fotex: { name: 'Føtex', store: 'Føtex', logo: 'foetex.dk' },
    lidl: { name: 'Lidl', store: 'Lidl', logo: 'lidl.dk' },
  };
  const chainOf = (slug) => CHAINS[slug] || { name: slug, store: null, logo: null };
  const logo = (slug, cls = 'tb-logo') => { const c = chainOf(slug); return c.logo ? `<img class="${cls}" src="icons/stores/${esc(c.logo)}.png" alt="${esc(c.name)}">` : ''; };
  const CATS = { 'mejeri-og-koel': 'Mejeri & køl', 'koed-og-fisk': 'Kød & fisk', 'frugt-og-groent': 'Frugt & grønt', 'broed-og-kager': 'Brød & kager', kolonial: 'Kolonial', frost: 'Frost', drikkevarer: 'Drikkevarer' };

  let offers = [];
  let watch = [];
  let meta = null;
  let me = null;
  const subs = [];

  /* ---------- Hjælpere ---------- */
  const kr = (ore) => (ore == null ? '' : `${(ore / 100).toLocaleString(LOCALE, { minimumFractionDigits: ore % 100 ? 2 : 0, maximumFractionDigits: 2 })} kr`);
  const todayIso = () => new Date().toLocaleDateString('sv-SE');
  const until = (d) => {
    if (!d) return '';
    if (d === todayIso()) return 'slutter i dag';
    const t = new Date(); t.setDate(t.getDate() + 1);
    if (d === t.toLocaleDateString('sv-SE')) return 'til i morgen';
    return `til ${new Date(`${d}T12:00`).toLocaleDateString(LOCALE, { weekday: 'short', day: 'numeric', month: 'short' })}`;
  };
  const endsToday = (o) => o.offer_ends === todayIso();
  const saving = (o) => (o.normal_price && o.price != null && o.normal_price > o.price ? o.normal_price - o.price : 0);
  const pct = (o) => o.discount_pct || (saving(o) ? Math.round((saving(o) / o.normal_price) * 100) : 0);
  const multi = (o) => (o.multi_buy && o.multi_buy.quantity ? `${o.multi_buy.quantity} for ${kr(o.multi_buy.price)}` : '');
  const text = (o) => `${o.name} ${o.brand || ''}`.toLowerCase();

  // Hvert ord i søgningen (mindst 3 tegn) skal findes. 4+ tegn må stå inde i et ord ("mælk" i
  // "letmælk"), 3 tegn skal stå i starten af et ord ("ost" matcher ikke "leverpostej").
  // score: 3 = helt ord ("mælk"), 2 = sidst i et sammensat ord ("sødmælk"), 1 = først ("kyllingefilet"), 0 = inde i.
  const wordsOf = (q) => String(q || '').toLowerCase().split(/[^a-zæøåäöé0-9]+/).filter((w) => w.length >= 3);
  function score(q, o) {
    const words = wordsOf(q);
    if (!words.length) return -1;
    const toks = text(o).split(/[^a-zæøåäöé0-9]+/).filter(Boolean);
    let min = 3;
    for (const w of words) {
      let best = -1;
      for (const t of toks) {
        if (t === w) { best = 3; break; }
        if (w.length >= 4 && t.endsWith(w)) best = Math.max(best, 2);
        else if (t.startsWith(w)) best = Math.max(best, 1);
        else if (w.length >= 4 && t.includes(w)) best = Math.max(best, 0);
      }
      if (best < 0) return -1;
      min = Math.min(min, best);
    }
    return min;
  }
  const matches = (q, o) => score(q, o) >= 0;
  const chainForStore = (store) => {
    if (!store) return null;
    const n = store.toLowerCase().replace(/\s/g, '');
    const hit = Object.entries(CHAINS).find(([, c]) => c.store && c.store.toLowerCase().replace(/\s/g, '') === n);
    return hit ? hit[0] : null;
  };
  // Tilbud på en vare: bedste ordmatch først, så butikkens egne (hvis varen har en butik), så billigste.
  // minScore 2 bruges til mærket på indkøbslisten, så "Mælk" ikke peger på mælkechokolade.
  function match(q, store = null, limit = 30, minScore = 0) {
    const chain = chainForStore(store);
    const same = (o) => !!chain && chainOf(o.chain_slug).store === chainOf(chain).store;
    return offers.map((o) => [o, score(q, o)]).filter(([, sc]) => sc >= minScore)
      .sort(([a, sa], [b, sb2]) => (sb2 - sa) || (same(b) - same(a)) || ((a.price ?? 1e9) - (b.price ?? 1e9)))
      .slice(0, limit).map(([o]) => o);
  }

  /* ---------- 1. Mærke på indkøbslisten ---------- */
  function badge(it) {
    if (!it || it.checked) return '';
    const o = match(it.name, it.store, 1, 2)[0];
    if (!o) return '';
    const p = pct(o);
    return `<button type="button" class="shop-offer${endsToday(o) ? ' ends' : ''}" data-tb-item="${esc(it.name)}" data-tb-id="${esc(it.id)}" data-tb-store="${esc(it.store || '')}" title="${esc(o.name)}">🏷️ ${esc(chainOf(o.chain_slug).name)} ${esc(kr(o.price))}${p ? ` <b>−${p}%</b>` : ''}</button>`;
  }

  function priceHtml(o) {
    const before = saving(o) ? `<s>${esc(kr(o.normal_price))}</s>` : '';
    return `<span class="tb-price">${esc(kr(o.price))}</span>${before}`;
  }
  function rowHtml(o) {
    const p = pct(o);
    return `<button type="button" class="tb-row" data-tb-offer="${esc(o.id)}">
      ${o.image_url ? `<img class="tb-rimg" src="${esc(o.image_url)}" alt="" loading="lazy">` : '<span class="tb-rimg none">🏷️</span>'}
      <span class="tb-rmain"><b>${esc(o.name)}</b><span class="hint">${logo(o.chain_slug, 'tb-logo sm')} ${esc(chainOf(o.chain_slug).name)}${o.quantity_label ? ` · ${esc(o.quantity_label)}` : ''}${o.offer_ends ? ` · ${esc(until(o.offer_ends))}` : ''}</span></span>
      <span class="tb-rprice">${priceHtml(o)}${p ? `<span class="tb-pct">−${p}%</span>` : ''}${multi(o) ? `<span class="tb-multi">${esc(multi(o))}</span>` : ''}</span></button>`;
  }

  // Knap på hver linje: skift varen med ét tryk uden at åbne tilbuddet først
  const swapBtn = (o, id) => {
    const old = window.Shopping && window.Shopping.openItem(id);
    const on = old && isChosen(old, o);
    return `<button type="button" class="pill-btn tb-swap${on ? ' on' : ''}" data-tb-swap="${esc(o.id)}"${on ? ' disabled' : ''} aria-label="${on ? 'Står på listen' : `Erstat med ${esc(o.name)}`}">${on ? '✓ Valgt' : '🔄 Erstat'}</button>`;
  };
  // id = varen på listen, man trykkede på: vælger man et tilbud, erstatter det den vare (Rune 1. jan)
  function showItem(name, store, id = null) {
    peekCtx = id ? { replace: id } : null;
    const list = match(name, store, 40);
    if (peekCtx && list.length === 1) { showOffer(list[0].id, peekCtx); return; } // kun ét tilbud: spring listen over (Rune 1. jan)
    const row = (o) => (peekCtx ? `<div class="tb-swaprow">${rowHtml(o)}${swapBtn(o, id)}</div>` : rowHtml(o));
    window.Dash.detail(`🏷️ Tilbud på ${esc(name)}`, list.length
      ? `<div class="tb-rows">${list.map(row).join('')}</div><p class="hint tb-credit">Data fra Prej (prej.dk) · hentet ${esc(fetchedLabel())}</p>${peekCtx ? '<div class="settings-status" id="tbOneMsg"></div>' : ''}`
      : '<div class="cal-empty">Ingen tilbud lige nu.</div>');
  }

  /* ---------- Én vare: detaljer, Tilføj til liste, Overvåg ---------- */
  // ctx (fra "Tilføj til Indkøb", Rune 20. dec): se tilbuddet før det lægges på. { qty, after(r) }
  // Intet lægges på, før man trykker "Læg på listen"; lukker man popuppen, sker der ingenting.
  let peekCtx = null;
  function showOffer(id, ctx = null) {
    const o = offers.find((x) => String(x.id) === String(id)); if (!o) return;
    peekCtx = ctx;
    const old = ctx && ctx.replace && window.Shopping ? window.Shopping.openItem(ctx.replace) : null;
    const peek = ctx && !ctx.replace ? ctx : null;
    const c = chainOf(o.chain_slug);
    const p = pct(o);
    const others = offers.filter((x) => x.id !== o.id && ((o.product_id && x.product_id === o.product_id) || x.name === o.name)).sort((a, b) => (a.price ?? 1e9) - (b.price ?? 1e9));
    window.Dash.detail(`${logo(o.chain_slug)} ${esc(c.name)}`, `<div class="tb-one">
      ${o.image_url ? `<img class="tb-oimg" src="${esc(o.image_url)}" alt="">` : ''}
      <div class="tb-oinfo">
        <h3>${esc(o.name)}</h3>
        <div class="hint">${[o.brand, o.quantity_label, o.unit_price_label].filter(Boolean).map(esc).join(' · ')}</div>
        <div class="tb-obig">${priceHtml(o)}${p ? `<span class="tb-pct big">−${p}%</span>` : ''}</div>
        ${saving(o) ? `<div class="tb-save">Du sparer ${esc(kr(saving(o)))}</div>` : ''}
        ${multi(o) ? `<div class="tb-multi">${esc(multi(o))}</div>` : ''}
        <div class="hint">${o.offer_starts ? `Fra ${esc(new Date(`${o.offer_starts}T12:00`).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' }))} · ` : ''}${esc(until(o.offer_ends) || 'Ingen slutdato')}${o.category && CATS[o.category] ? ` · ${esc(CATS[o.category])}` : ''}</div>
        ${peek ? `<div class="tb-peek"><span class="hint">Sådan kommer den på listen</span><b>${peek.qty ? `${esc(peek.qty)} × ` : ''}${esc(o.name)}</b><span>${logo(o.chain_slug, 'tb-logo sm')} ${esc(c.store || c.name)} · ${esc(kr(o.price))}${onList(o) ? ' · står allerede på listen' : ''}</span></div>` : ''}
        ${old ? `<div class="tb-peek"><span class="hint">${isChosen(old, o) ? 'Står på listen' : 'Erstatter på listen'}</span><b>${esc(old.name)}</b>${old.store ? `<span>${esc(old.store)}</span>` : ''}</div>` : ''}
        <div class="tb-oacts">
          <button type="button" class="add-btn wide" data-tb-add="${esc(o.id)}">${old ? (isChosen(old, o) ? '✓ Står på listen' : `🔄 Erstat på listen${c.store ? ` (${esc(c.store)})` : ''}`) : peek ? (onList(o) ? (peek.qty ? '✓ Ret antal på listen' : '✓ Står på listen') : '🛒 Læg på listen') : `🛒 Tilføj til listen${c.store ? ` (${esc(c.store)})` : ''}`}</button>
          ${watchBtn(o)}
        </div>
        <div class="settings-status" id="tbOneMsg"></div>
      </div></div>
      ${others.length ? `<h3 class="tb-h3">Også på tilbud</h3><div class="tb-rows">${others.map(rowHtml).join('')}</div>` : ''}`);
  }
  const isChosen = (it, o) => it.name.toLowerCase() === o.name.toLowerCase() && it.store === chainOf(o.chain_slug).store && (o.price == null || Number(it.price) === o.price / 100);
  // Søgeord til overvågning: navnet uden mængder og tal ("Kærgården Smørbar Original" -> "Kærgården Smørbar")
  const watchTermFor = (o) => {
    const q = view.q.trim(); // har man søgt (fx "kaffe"), er søgeordet det man søgte på
    if (wordsOf(q).length && matches(q, o)) return q;
    const t = String(o.name).replace(/\d+([.,]\d+)?\s*(g|kg|ml|cl|l|stk|pk)\b/gi, '').replace(/\s+/g, ' ').trim().split(' ').slice(0, 2).join(' ');
    return wordsOf(t).length && matches(t, o) ? t : String(o.name).trim();
  };

  // 🔔 Overvåg med ét tryk (Runes ønske 19. dec): ingen ny skærm. Søgeordet kan rettes bagefter med ✏️ i fanen.
  const watchOf = (o) => watch.find((w) => matches(w.term, o));
  const watchBtn = (o) => { const w = watchOf(o); return `<button type="button" class="pill-btn tb-watchbtn${w ? ' on' : ''}" id="tbOneWatch" data-tb-watchone="${esc(o.id)}">${w ? '🔔 Overvåget ✓' : '🔔 Overvåg'}</button>`; };
  const refreshWatchBtn = () => {
    const b = $('#tbOneWatch'); if (!b) return;
    const o = offers.find((x) => String(x.id) === b.dataset.tbWatchone); if (o) b.outerHTML = watchBtn(o);
  };
  async function insertWatch(term) {
    const { data, error } = await sb().from('tilbud_watch').insert({ term, added_by: me ? me.displayName : null }).select().single();
    if (error) return null;
    watch.push(data); watch.sort((a, b) => a.term.localeCompare(b.term, LOCALE));
    update(); return data;
  }
  async function deleteWatch(id) {
    const { error } = await sb().from('tilbud_watch').delete().eq('id', id);
    if (error) return false;
    watch = watch.filter((x) => x.id !== id); update(); return true;
  }
  // Beskeden skal kunne trykkes på, også mens tilbudsvinduet er åbent: et åbent <dialog> ligger øverst
  // og dækker resten af siden, så beskeden flyttes ind i vinduet (og ud igen, når det lukkes).
  const placeToast = () => { const t = document.querySelector('.bsh-toast'), d = $('#detail'); if (t) (d && d.open ? d : document.body).appendChild(t); };
  $('#detail').addEventListener('close', () => { if (!$('#detail').open) peekCtx = null; }); // antal og valg gælder kun, mens vinduet er åbent
  $('#detail').addEventListener('close', placeToast);
  const toast = (t, undo) => { if (!window.BronimoSheet) return; if (undo) window.BronimoSheet.saved(undo, t); else window.BronimoSheet.toast(t); placeToast(); };
  async function toggleWatch(btn) {
    const o = offers.find((x) => String(x.id) === btn.dataset.tbWatchone); if (!o || btn.disabled) return;
    btn.disabled = true;
    const w = watchOf(o);
    if (w) {
      if (await deleteWatch(w.id)) toast(`Overvåger ikke ${w.term} længere`, async () => { await insertWatch(w.term); });
      else toast('Kunne ikke fjerne overvågningen');
    } else {
      const term = watchTermFor(o);
      const d = await insertWatch(term);
      if (d) toast(`Overvåger ${term} ✓`, async () => { await deleteWatch(d.id); });
      else toast('Kunne ikke gemme');
    }
    refreshWatchBtn();
  }

  // ✏️ Ret søgeordet på en overvåget vare. Luk = gem (fælles regel), bagefter "Gemt ✓ Fortryd".
  function editWatch(id) {
    const w = watch.find((x) => x.id === id); if (!w) return;
    window.Dash.detail('🔔 Ret søgeord', `<div class="lm">
      <p class="hint">Fx "kaffe", "Lurpak" eller "kyllingebryst". Gemmes, når du lukker.</p>
      <label>Søgeord <input id="tbWatchInput" type="text" value="${esc(w.term)}" autocomplete="off" spellcheck="false"></label>
      <div id="tbWatchPreview" class="hint"></div></div>`);
    const inp = $('#tbWatchInput');
    const prev = () => { const n = inp.value.trim().length >= 3 ? match(inp.value, null, 999).length : 0; $('#tbWatchPreview').textContent = inp.value.trim().length >= 3 ? `${n} på tilbud i dag` : 'Mindst 3 tegn'; };
    inp.addEventListener('input', prev); prev();
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#detail').close(); });
    $('#detail').addEventListener('close', async () => {
      const term = inp.value.trim();
      if (term.length < 3 || term === w.term) return;
      if (watch.some((x) => x.id !== w.id && x.term.toLowerCase() === term.toLowerCase())) { await deleteWatch(w.id); return; }
      if (!(await deleteWatch(w.id))) { toast('Kunne ikke gemme'); return; }
      const d = await insertWatch(term);
      if (!d) { await insertWatch(w.term); toast('Kunne ikke gemme'); return; }
      toast('Gemt ✓', async () => { await deleteWatch(d.id); await insertWatch(w.term); });
    }, { once: true });
  }

  async function addToList(id) {
    const o = offers.find((x) => String(x.id) === String(id)); if (!o) return;
    const msg = $('#tbOneMsg');
    if (!window.Shopping) return;
    const ctx = peekCtx;
    if (ctx && ctx.replace) {
      const old = window.Shopping.openItem(ctx.replace);
      if (old && isChosen(old, o)) { $('#detail').close(); return; }
      const r = await window.Shopping.replaceItem(ctx.replace, { name: o.name, ...itemOpts(o) });
      if (r && r.item && !r.dup) { $('#detail').close(); placeToast(); return; }
      if (msg) {
        msg.textContent = !r ? 'Kunne ikke erstatte varen.' : r.dup ? `${r.item.name} står allerede på listen som en anden vare` : 'Varen står ikke længere på listen.';
        msg.className = 'settings-status err';
      }
      return;
    }
    if (ctx && onList(o) && !ctx.qty) { $('#detail').close(); return; }
    const r = await window.Shopping.addItem(o.name, { ...itemOpts(o), ...(ctx && ctx.qty ? { qty: ctx.qty } : {}) });
    if (ctx) { if (!r) { if (msg) { msg.textContent = 'Kunne ikke tilføje varen.'; msg.className = 'settings-status err'; } return; } $('#detail').close(); if (ctx.after) ctx.after(r, o); return; }
    if (msg) {
      if (!r) { msg.textContent = 'Kunne ikke tilføje varen.'; msg.className = 'settings-status err'; return; }
      msg.textContent = r.dup ? `${r.item.name} står allerede på listen` : `✓ Tilføjet: ${r.item.name}`;
      msg.className = 'settings-status ok';
    }
  }

  /* ---------- 2. Overvågede varer ---------- */
  function openWatchAdd(prefill = '') {
    window.Dash.detail('🔔 Overvåg en vare', `<div class="lm">
      <p class="hint">Skriv et søgeord, fx "kaffe", "Lurpak" eller "kyllingebryst". Når en vare med ordet er på tilbud, lyser den op på Hjem.</p>
      <label>Søgeord <input id="tbWatchInput" type="text" value="${esc(prefill)}" autocomplete="off" spellcheck="false"></label>
      <div id="tbWatchPreview" class="hint"></div>
      <div class="settings-actions"><button type="button" class="add-btn wide" id="tbWatchSave">Tilføj</button></div>
      <div class="settings-status" id="tbWatchMsg"></div></div>`);
    const inp = $('#tbWatchInput');
    const prev = () => { const n = inp.value.trim().length >= 3 ? match(inp.value, null, 999).length : 0; $('#tbWatchPreview').textContent = inp.value.trim().length >= 3 ? `${n} på tilbud i dag` : ''; };
    inp.addEventListener('input', prev); prev();
    setTimeout(() => inp.focus(), 50);
    $('#tbWatchSave').addEventListener('click', async () => {
      const term = inp.value.trim();
      if (term.length < 3) { $('#tbWatchMsg').textContent = 'Mindst 3 tegn.'; $('#tbWatchMsg').className = 'settings-status err'; return; }
      if (watch.some((w) => w.term.toLowerCase() === term.toLowerCase())) { $('#detail').close(); return; }
      const { data, error } = await sb().from('tilbud_watch').insert({ term, added_by: me ? me.displayName : null }).select().single();
      if (error) { $('#tbWatchMsg').textContent = 'Kunne ikke gemme.'; $('#tbWatchMsg').className = 'settings-status err'; return; }
      watch.push(data); watch.sort((a, b) => a.term.localeCompare(b.term, LOCALE));
      $('#detail').close(); update();
    });
  }
  function confirmWatchRemove(id) {
    const w = watch.find((x) => x.id === id); if (!w) return;
    window.Dash.detail('Fjern overvågning?', `<div class="lm"><p>"${esc(w.term)}" overvåges ikke længere.</p>
      <div class="settings-actions"><button type="button" class="add-btn wide danger" id="tbWatchDel">Fjern</button><button type="button" class="pill-btn" id="tbWatchKeep">Behold</button></div></div>`);
    $('#tbWatchKeep').addEventListener('click', () => $('#detail').close());
    $('#tbWatchDel').addEventListener('click', async () => {
      const { error } = await sb().from('tilbud_watch').delete().eq('id', id);
      if (!error) { watch = watch.filter((x) => x.id !== id); update(); }
      $('#detail').close();
    });
  }

  /* ---------- 3. Fanen 🏷️ Tilbud ---------- */
  // 🔔 Overvågede i fanens store visning (view.watch = true)
  // Flervalg (Runes ønske 19. dec): flere butikker og flere kategorier på én gang, fx Mejeri + Kød + Frugt.
  // Tom mængde = alle. Butikker og kategorier kombineres (og søgningen oveni). Valget huskes på enheden.
  const FKEY = 'tb-filter';
  const saved = (() => { try { return JSON.parse(localStorage.getItem(FKEY)) || {}; } catch { return {}; } })();
  const view = { q: '', chains: new Set(saved.chains || []), cats: new Set(saved.cats || []), sort: 'rabat', limit: 60, watch: false, wopen: new Set() };
  const WATCH_SHOW = 12;
  const saveFilter = () => { try { localStorage.setItem(FKEY, JSON.stringify({ chains: [...view.chains], cats: [...view.cats] })); } catch { /* privat tilstand */ } };
  const SORTS = [['rabat', 'Største rabat'], ['billigst', 'Billigst'], ['slutter', 'Slutter snart']];
  const storeOf = (o) => chainOf(o.chain_slug).store;
  const inChains = (o) => !view.chains.size || view.chains.has(storeOf(o));
  const inCats = (o) => !view.cats.size || view.cats.has(o.category);
  function bySearch(list) {
    if (view.q.trim().length >= 3) return list.filter((o) => matches(view.q, o));
    if (view.q.trim()) { const q = view.q.trim().toLowerCase(); return list.filter((o) => text(o).includes(q)); }
    return list;
  }
  const toggle = (set, k) => { if (set.has(k)) set.delete(k); else set.add(k); };

  function filtered() {
    const list = bySearch(offers.filter((o) => inChains(o) && inCats(o)));
    const by = {
      rabat: (a, b) => (pct(b) - pct(a)) || (saving(b) - saving(a)),
      billigst: (a, b) => (a.price ?? 1e9) - (b.price ?? 1e9),
      slutter: (a, b) => String(a.offer_ends || '9999').localeCompare(String(b.offer_ends || '9999')) || (pct(b) - pct(a)),
    }[view.sort];
    return [...list].sort(by);
  }

  // 🛒 på kortet: læg tilbuddet på indkøbslisten med ét tryk (Runes ønske 18. dec). ✓ når det står der.
  const onList = (o) => !!(window.Shopping && window.Shopping.has && window.Shopping.has(o.name));
  const cartBtn = (o) => `<button type="button" class="tb-cart${onList(o) ? ' on' : ''}" data-tb-quick="${esc(o.id)}" aria-label="Læg ${esc(o.name)} på indkøbslisten">${onList(o) ? '✓' : '🛒'}</button>`;
  function refreshCart() {
    document.querySelectorAll('.tb-cart').forEach((b) => {
      const o = offers.find((x) => String(x.id) === b.dataset.tbQuick); if (!o) return;
      const on = onList(o); b.classList.toggle('on', on); b.textContent = on ? '✓' : '🛒';
    });
  }
  async function quickAdd(btn) {
    const o = offers.find((x) => String(x.id) === btn.dataset.tbQuick); if (!o || !window.Shopping) return;
    if (onList(o)) { btn.classList.add('bump'); setTimeout(() => btn.classList.remove('bump'), 400); return; }
    btn.classList.add('on', 'bump'); btn.textContent = '✓';
    const r = await window.Shopping.addItem(o.name, itemOpts(o));
    setTimeout(() => btn.classList.remove('bump'), 400);
    if (!r) { btn.classList.remove('on'); btn.textContent = '🛒'; }
  }

  // w = { term, n }: kortet står i det store overblik over overvågede varer (søgeord øverst, "N tilbud ›" i bunden)
  function cardHtml(o) {
    const p = pct(o);
    return `<div class="tb-card${endsToday(o) ? ' ends' : ''}" role="button" tabindex="0" data-tb-offer="${esc(o.id)}">
      <span class="tb-img">${o.image_url ? `<img src="${esc(o.image_url)}" alt="" loading="lazy">` : '<span class="tb-noimg">🏷️</span>'}
        ${p ? `<span class="tb-pct">−${p}%</span>` : ''}${logo(o.chain_slug, 'tb-logo corner')}</span>
      <span class="tb-name">${esc(o.name)}</span>
      <span class="tb-sub">${esc([o.brand, o.quantity_label].filter(Boolean).join(' · '))}</span>
      <span class="tb-prices">${priceHtml(o)}${cartBtn(o)}</span>
      <span class="tb-foot">${multi(o) ? `<span class="tb-multi">${esc(multi(o))}</span>` : ''}<span class="tb-ends">${esc(until(o.offer_ends))}</span></span></div>`;
  }

  function fetchedLabel() {
    if (!meta || !meta.fetched_at) return 'endnu ikke';
    return new Date(meta.fetched_at).toLocaleString(LOCALE, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
  }

  function renderTab() {
    const grid = $('#tbGrid'); if (!grid) return;
    // Én knap pr. butik (bilkatogo og bilka er begge "Bilka"), i fast rækkefølge
    const chains = [];
    Object.keys(CHAINS).forEach((slug) => {
      if (offers.some((o) => o.chain_slug === slug) && !chains.some(([s2]) => CHAINS[s2].store === CHAINS[slug].store)) chains.push([slug, CHAINS[slug]]);
    });
    // Tallene på chippene tager højde for de andre filtre: butikstal = med de valgte kategorier og omvendt
    const forChains = bySearch(offers.filter(inCats));
    const forCats = bySearch(offers.filter(inChains));
    const count = (slug) => forChains.filter((o) => storeOf(o) === CHAINS[slug].store).length;
    const on = (b) => (b ? ' active' : '');
    const tick = (b) => (b ? '<span class="tb-tick">✓</span>' : '');
    const nHits = watchHits().length;
    $('#tbChains').innerHTML = `<button type="button" class="chip tb-wchip${on(view.watch)}" data-tb-chain="watch">🔔 Overvågede${watch.length ? ` <b>${nHits}/${watch.length}</b>` : ''}</button>`
      + `<button type="button" class="chip${on(!view.watch && !view.chains.size)}" data-tb-chain="alle" aria-pressed="${!view.chains.size}">Alle butikker <b>${forChains.length}</b></button>`
      + chains.map(([slug, c]) => { const a = !view.watch && view.chains.has(c.store); const n = count(slug);
        return `<button type="button" class="chip tb-chainchip${on(a)}${!a && !n ? ' none' : ''}" data-tb-chain="${esc(slug)}" aria-pressed="${a}">${tick(a)}${logo(slug, 'tb-logo sm')} ${esc(c.name)} <b>${n}</b></button>`; }).join('');
    const cats = Object.keys(CATS).filter((k) => offers.some((o) => o.category === k));
    const tbRow2 = $('#tbCats').closest('.tb-row2');
    if (tbRow2) tbRow2.hidden = view.watch;
    if (view.watch) { renderWatchBig(grid); return; }
    $('#tbCats').hidden = !cats.length;
    $('#tbCats').innerHTML = cats.length ? `<button type="button" class="chip${on(!view.cats.size)}" data-tb-cat="alle" aria-pressed="${!view.cats.size}">Alle varer</button>`
      + cats.map((k) => { const a = view.cats.has(k); const n = forCats.filter((o) => o.category === k).length;
        return `<button type="button" class="chip${on(a)}${!a && !n ? ' none' : ''}" data-tb-cat="${esc(k)}" aria-pressed="${a}">${tick(a)}${esc(CATS[k])} <b>${n}</b></button>`; }).join('')
      + (view.cats.size || view.chains.size ? '<button type="button" class="chip tb-reset" data-tb-reset="1">✕ Nulstil filtre</button>' : '') : '';
    $('#tbSort').innerHTML = SORTS.map(([k, l]) => `<button type="button" class="seg-btn${view.sort === k ? ' active' : ''}" data-tb-sort="${k}">${l}</button>`).join('');
    const list = filtered();
    const picked = [view.cats.size ? [...view.cats].map((k) => CATS[k]).join(' + ') : '', [...view.chains].join(' + ')].filter(Boolean).join(' · ');
    $('#tbCount').textContent = offers.length ? `${list.length} tilbud${picked ? ` · ${picked}` : ''} · hentet ${fetchedLabel()}` : '';
    if (!offers.length) { grid.innerHTML = `<div class="cal-empty">${meta && meta.last_error ? `Tilbud kunne ikke hentes: ${esc(meta.last_error)}` : 'Ingen tilbud endnu. De hentes hver morgen kl. 6.'}</div>`; return; }
    grid.innerHTML = list.length ? list.slice(0, view.limit).map((o) => cardHtml(o)).join('')
      + (list.length > view.limit ? `<button type="button" class="pill-btn tb-moreall" data-tb-more="1">Vis flere (${list.length - view.limit})</button>` : '')
      : `<div class="cal-empty">${view.q.trim() ? `Ingen tilbud matcher "${esc(view.q)}"` : 'Ingen tilbud'}${view.cats.size || view.chains.size ? ' med de valgte filtre. <button type="button" class="pill-btn" data-tb-reset="1">✕ Nulstil filtre</button>' : '.'}</div>`;
  }

  // Overvågede varer, der er på tilbud i dag, med bedste tilbud først
  const watchHits = () => watch.map((w) => ({ w, list: match(w.term, null, 50) })).filter((x) => x.list.length);
  const watchHitRow = ({ w, list }) => { const o = list[0]; return `<div class="tb-wrow hit">
      <button type="button" class="tb-wmain" data-tb-term="${esc(w.term)}">${wimg(o)}<span class="tb-wtxt">
        <b>${esc(w.term)}</b>
        <span class="hint">${logo(o.chain_slug, 'tb-logo sm')} ${esc(chainOf(o.chain_slug).name)} ${esc(kr(o.price))}${pct(o) ? ` · −${pct(o)}%` : ''}${list.length > 1 ? ` · ${list.length} tilbud` : ''}</span></span>
      </button>${cartBtn(o)}</div>`; };

  // 🔔-knap i Indkøb-kortet (også mobilens Indkøb-fane): kun når noget overvåget er på tilbud.
  // Ét tryk åbner listen, hvor 🛒 lægger hver vare på indkøbslisten (Runes ønske 19. dec). Ingen fast række.
  function renderWatchOpen() {
    const b = $('#tbWatchOpen'); if (!b) return;
    const n = watchHits().length;
    b.hidden = !n; b.innerHTML = `🔔 ${n}<span class="tb-wo-txt"> på tilbud</span>`;
    b.setAttribute('aria-label', `${n} overvågede varer er på tilbud`);
  }
  function openWatchHits() {
    const hits = watchHits();
    window.Dash.detail('🔔 Overvågede varer på tilbud', hits.length
      ? `<p class="hint">Tryk 🛒 for at lægge varen på indkøbslisten. Tryk på navnet for at se alle tilbud.</p><div class="tb-whits">${hits.map(watchHitRow).join('')}</div>
         <div class="settings-actions"><button type="button" class="pill-btn" id="tbWatchBig2">🔔 Stort overblik over alle overvågede</button></div>`
      : '<div class="cal-empty">Ingen overvågede varer er på tilbud i dag.</div>');
  }

  // Alle overvågede varer med deres tilbud: på tilbud først (flest tilbud øverst), resten dæmpet nederst
  const watchAll = () => watch.map((w) => ({ w, list: match(w.term, null, 50) }))
    .sort((a, b) => (!!b.list.length - !!a.list.length) || a.w.term.localeCompare(b.w.term, LOCALE));

  // Det store overblik (Runes ønske 19. dec): chippen 🔔 Overvågede i fanens store visning (eller tryk på
  // overskriften "🔔 Overvågede varer"). Hver overvåget vare får en overskrift og sine tilbud som store kort
  // med 🛒; varer, der ikke er på tilbud i dag, står dæmpet nederst.
  function renderWatchBig(grid) {
    const all = watchAll(); const hits = all.filter((x) => x.list.length); const off = all.filter((x) => !x.list.length);
    $('#tbCount').textContent = watch.length ? `${hits.length} af ${watch.length} overvågede på tilbud · hentet ${fetchedLabel()}` : '';
    if (!watch.length) { grid.innerHTML = '<div class="cal-empty">Ingen overvågede varer endnu. Tryk 🔔 Overvåg på et tilbud, eller ＋ Tilføj under 🔔 Overvågede varer.</div>'; return; }
    // Rune 19. dec: tilbuddene må ikke samles til ét kort pr. søgeord (man tror, den vare man tænkte på,
    // er på tilbud). Hvert tilbud får sit eget kort under søgeordet som overskrift. Har et søgeord rigtig
    // mange tilbud, vises de første WATCH_SHOW og "Vis N flere" folder resten ud på stedet.
    grid.innerHTML = hits.map(({ w, list }) => {
      const open = view.wopen.has(String(w.id)); const shown = open ? list : list.slice(0, WATCH_SHOW);
      return `<div class="tb-whead"><b>🔔 ${esc(w.term)}</b><span class="hint">${list.length} tilbud</span>`
        + `<button type="button" class="tb-wdel" data-tb-wedit="${esc(w.id)}" aria-label="Ret søgeord for ${esc(w.term)}">✏️</button></div>`
        + shown.map((o) => cardHtml(o)).join('')
        + (list.length > shown.length ? `<button type="button" class="pill-btn tb-wmoreall" data-tb-wopen="${esc(w.id)}">Vis ${list.length - shown.length} flere tilbud på ${esc(w.term)}</button>` : '');
    }).join('')
      + (off.length ? `<div class="tb-wsec off"><b>Ikke på tilbud i dag</b></div><div class="tb-woffs">${off.map(({ w }) => `<span class="tb-woff">🔔 ${esc(w.term)}<button type="button" class="tb-wdel" data-tb-wedit="${esc(w.id)}" aria-label="Ret søgeord for ${esc(w.term)}">✏️</button></span>`).join('')}</div>` : '');
  }
  function openWatchBig() {
    view.watch = true; view.q = ''; const inp = $('#tbSearch'); if (inp) inp.value = '';
    const tab = document.querySelector('.tab[data-tab="tilbud"]'); if (tab && !tab.classList.contains('active')) tab.click();
    renderTab(); const g = $('#tbGrid'); if (g) g.scrollTop = 0;
    const card = document.querySelector('.card-tbrowse'); if (card && window.matchMedia('(max-width: 768px)').matches) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // Lille produktbillede i listen til højre (mindre end kortene i den store visning)
  const wimg = (o) => (o && o.image_url ? `<img class="tb-wimg" src="${esc(o.image_url)}" alt="" loading="lazy">` : `<span class="tb-wimg none">${o ? '🏷️' : '🔔'}</span>`);

  function renderWatch() {
    renderWatchOpen();
    const el = $('#tbWatch'); if (!el) return;
    if (!watch.length) { el.innerHTML = '<div class="cal-empty">Ingen overvågede varer endnu. Tryk ＋ Tilføj, eller 🔔 Overvåg på et tilbud.</div>'; return; }
    el.innerHTML = watchAll().map(({ w, list }) => {
      const o = list[0];
      return `<div class="tb-wrow${o ? ' hit' : ' off'}">
        <button type="button" class="tb-wmain" data-tb-term="${esc(w.term)}">${wimg(o)}<span class="tb-wtxt">
          <b>${esc(w.term)}</b>
          <span class="hint">${o ? `${logo(o.chain_slug, 'tb-logo sm')} ${esc(chainOf(o.chain_slug).name)} ${esc(kr(o.price))}${pct(o) ? ` · −${pct(o)}%` : ''}${list.length > 1 ? ` · ${list.length} tilbud` : ''}` : 'Ikke på tilbud i dag'}</span></span>
        </button>
        ${o ? cartBtn(o) : ''}
        <button type="button" class="tb-wdel" data-tb-wedit="${esc(w.id)}" aria-label="Ret søgeord for ${esc(w.term)}">✏️</button>
        <button type="button" class="tb-wdel" data-tb-wdel="${esc(w.id)}" aria-label="Fjern ${esc(w.term)}">✕</button></div>`;
    }).join('');
  }

  function update() { renderTab(); renderWatch(); refreshWatchBtn(); if (window.Shopping && window.Shopping.render) window.Shopping.render(); subs.forEach((fn) => fn()); }

  function gotoTerm(term) {
    view.q = term; view.watch = false; view.chains.clear(); view.cats.clear(); saveFilter(); view.limit = 60;
    const inp = $('#tbSearch'); if (inp) inp.value = term;
    const tab = document.querySelector('.tab[data-tab="tilbud"]'); if (tab) tab.click();
    renderTab();
  }

  /* ---------- Klik ---------- */
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-tb-swap],[data-tb-quick],[data-tb-offer],[data-tb-item],[data-tb-add],[data-tb-watchone],[data-tb-wedit],[data-tb-term],[data-tb-wdel],[data-tb-chain],[data-tb-cat],[data-tb-reset],[data-tb-sort],[data-tb-more],[data-tb-wopen],#tbWatchAdd,#tbWatchOpen,#tbWatchBig,#tbWatchBig2,#tbClear');
    if (!t) return;
    const d = t.dataset;
    if (d.tbSwap) { addToList(d.tbSwap); return; }
    if (d.tbQuick) { e.stopPropagation(); quickAdd(t); return; }
    if (d.tbItem !== undefined) { e.stopPropagation(); showItem(d.tbItem, d.tbStore || null, d.tbId || null); return; }
    if (d.tbOffer) { showOffer(d.tbOffer, $('#detail').open ? peekCtx : null); return; }
    if (d.tbAdd) { addToList(d.tbAdd); return; }
    if (d.tbWatchone) { toggleWatch(t); return; }
    if (d.tbWedit) { editWatch(d.tbWedit); return; }
    if (d.tbTerm) { if ($('#detail').open) $('#detail').close(); gotoTerm(d.tbTerm); return; }
    if (d.tbWdel) { confirmWatchRemove(d.tbWdel); return; }
    if (d.tbChain === 'watch') { openWatchBig(); return; }
    // Tryk tænder/slukker en butik eller kategori; "Alle" nulstiller rækken
    const refilter = () => { view.watch = false; saveFilter(); view.limit = 60; renderTab(); $('#tbGrid').scrollTop = 0; };
    if (d.tbChain) { if (d.tbChain === 'alle') view.chains.clear(); else toggle(view.chains, chainOf(d.tbChain).store); refilter(); return; }
    if (d.tbCat) { if (d.tbCat === 'alle') view.cats.clear(); else toggle(view.cats, d.tbCat); refilter(); return; }
    if (d.tbReset) { view.chains.clear(); view.cats.clear(); refilter(); return; }
    if (d.tbSort) { view.sort = d.tbSort; renderTab(); $('#tbGrid').scrollTop = 0; return; }
    if (d.tbMore) { view.limit += 60; renderTab(); return; }
    if (d.tbWopen) { view.wopen.add(d.tbWopen); renderTab(); return; }
    if (t.id === 'tbWatchAdd') { openWatchAdd(''); return; }
    if (t.id === 'tbWatchOpen') { openWatchHits(); return; }
    if (t.id === 'tbWatchBig' || t.id === 'tbWatchBig2') { if ($('#detail').open) $('#detail').close(); openWatchBig(); return; }
    if (t.id === 'tbClear') { view.q = ''; $('#tbSearch').value = ''; renderTab(); }
  }, true);
  // Produktbilleder hostes af kæderne; virker et billede ikke, vises et 🏷️ i stedet
  document.addEventListener('error', (e) => {
    const img = e.target;
    if (!img.matches || !img.matches('.tb-img img:not(.tb-logo), img.tb-rimg, img.tb-oimg, img.tb-wimg, .tb-addimg img')) return;
    const sp = document.createElement('span');
    sp.className = img.closest('.tb-addimg') ? 'tb-noimg' : img.classList.contains('tb-rimg') ? 'tb-rimg none' : img.classList.contains('tb-wimg') ? 'tb-wimg none' : 'tb-noimg';
    sp.textContent = '🏷️';
    if (img.classList.contains('tb-oimg')) img.remove(); else img.replaceWith(sp);
  }, true);
  const search = $('#tbSearch');
  if (search) search.addEventListener('input', () => { view.watch = false; view.q = search.value; view.limit = 60; renderTab(); });

  /* ---------- Data ---------- */
  // Tilbuddene skifter én gang i døgnet. De gemmes på skærmen og hentes kun igen, når serveren har nye, eller datoen skifter.
  const CACHE_KEY = 'bronimo.tilbud.cache';
  const stamp = () => (meta && meta.fetched_at ? `${meta.fetched_at}|${todayIso()}` : '');
  function fromCache() {
    try {
      const c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
      if (!c || !c.stamp || c.stamp !== stamp() || !Array.isArray(c.offers) || !c.offers.length) return false;
      if (loadedStamp !== c.stamp) { loadedStamp = c.stamp; offers = c.offers; update(); }
      return true;
    } catch { return false; }
  }
  let loadedStamp = '';
  // Hent tidspunktet for sidste hentning først, og så kun tilbuddene, hvis de er nyere end dem på skærmen
  async function refresh() {
    await loadMeta();
    if (!stamp() || (loadedStamp !== stamp() && !fromCache())) await load();
  }
  async function load() {
    const at = stamp();
    const all = [];
    for (let from = 0; from < 20000; from += 1000) {
      const { data, error } = await sb().from('tilbud_current')
        .select('id,chain_slug,chain_name,product_id,name,brand,price,normal_price,discount_pct,multi_buy,quantity_label,unit_price_label,image_url,category,offer_starts,offer_ends')
        .order('id').range(from, from + 999);
      if (error) return;
      all.push(...data);
      if (data.length < 1000) break;
    }
    offers = all; loadedStamp = at;
    try { if (at && all.length) localStorage.setItem(CACHE_KEY, JSON.stringify({ stamp: at, offers: all })); } catch { localStorage.removeItem(CACHE_KEY); /* ikke plads: hentes hver gang */ }
    update();
  }
  async function loadWatch() {
    const { data, error } = await sb().from('tilbud_watch').select('*').order('term');
    if (!error) { watch = data || []; update(); }
  }
  async function loadMeta() {
    const { data } = await sb().from('tilbud_meta').select('fetched_at,as_of,counts,last_error').eq('id', 1).maybeSingle();
    meta = data || null; renderTab();
  }

  /* ---------- 4. Tilbud i "Tilføj vare" ---------- */
  // Rune 19. dec: tilbuddene skal stå først i "Tilføj til Indkøb", også før man skriver noget, med de
  // almindelige varer nedenunder. Bruger kun de hentede tilbud (ingen ekstra kald til prej).
  //  - Uden søgning: overvågede varers tilbud, så tilbud på det I plejer at købe, så resten efter rabat.
  //  - Med søgning: de bedste ordmatch (den valgte butiks egne foran).
  // "Handles i" og varekategorien i arket filtrerer også tilbuddene. Et tilbud vælges aldrig automatisk.
  const SHOP_CAT = { 'Frugt & grønt': 'frugt-og-groent', 'Brød & bageri': 'broed-og-kager', 'Kød & fisk': 'koed-og-fisk', 'Mejeri & æg': 'mejeri-og-koel', Pålæg: 'mejeri-og-koel', Frost: 'frost', Kolonial: 'kolonial', Drikkevarer: 'drikkevarer' };
  const CAT_SHOP = { 'frugt-og-groent': 'Frugt & grønt', 'broed-og-kager': 'Brød & bageri', 'koed-og-fisk': 'Kød & fisk', 'mejeri-og-koel': 'Mejeri & æg', frost: 'Frost', kolonial: 'Kolonial', drikkevarer: 'Drikkevarer' };
  // Det der lægges på listen ved ét tryk: tilbudsnavnet, kædens butik, prisen og kategorien
  const itemOpts = (o) => ({ store: chainOf(o.chain_slug).store, price: o.price != null ? o.price / 100 : null, category: CAT_SHOP[o.category] });
  let usualCache = { key: '', ids: new Map() };
  // Tilbud, der matcher de varer, I oftest køber (katalogets top 60). Regnes én gang pr. datasæt.
  function usualIds(usual) {
    const key = `${offers.length}:${usual.length}:${usual[0] || ''}`;
    if (usualCache.key !== key) {
      const ids = new Map();
      usual.slice(0, 60).forEach((name, i) => match(name, null, 4, 2).forEach((o) => { if (!ids.has(o.id)) ids.set(o.id, i); }));
      usualCache = { key, ids };
    }
    return usualCache.ids;
  }
  function addOffers({ q = '', store = null, cat = null, usual = [] } = {}) {
    if (cat && !(cat in SHOP_CAT) && cat !== 'ofte' && cat !== 'alle') return [];
    const slug = SHOP_CAT[cat] || null;
    const st = chainForStore(store);
    const ok = (o) => (!slug || o.category === slug) && (!st || chainOf(o.chain_slug).store === chainOf(st).store);
    if (q.trim()) return match(q, store, 200, 1).filter(ok).map((o) => ({ o, why: watchOf(o) ? 'watch' : '' }));
    const today = todayIso();
    const live = offers.filter((o) => ok(o) && (!o.offer_ends || o.offer_ends >= today));
    const usualMap = usualIds(usual);
    const rank = (o) => (watchOf(o) ? 0 : usualMap.has(o.id) ? 1 : 2);
    return live.map((o) => ({ o, r: rank(o), u: usualMap.get(o.id) ?? 999 }))
      .sort((a, b) => (a.r - b.r) || (a.u - b.u) || (pct(b.o) - pct(a.o)) || ((a.o.price ?? 1e9) - (b.o.price ?? 1e9)))
      .map(({ o, r }) => ({ o, why: r === 0 ? 'watch' : r === 1 ? 'usual' : '' }));
  }
  function addTiles(opts, has, limit) {
    const list = addOffers(opts);
    if (!list.length) return '';
    const n = list.length;
    return `<div class="add-head tb-addhead">🏷️ På tilbud <span class="tb-addn">${n}</span></div>` + list.slice(0, limit).map(({ o, why }) => {
      const c = chainOf(o.chain_slug); const p = pct(o); const on = has(o.name);
      // Tryk på kortet = se tilbuddet først (Rune 20. dec). 🛒 = på listen med det samme.
      return `<div role="button" tabindex="0" class="prod offer${on ? ' has' : ''}${endsToday(o) ? ' ends' : ''}" data-offer-peek="${esc(o.id)}" aria-label="Se ${esc(o.name)}">
        <span class="tb-addimg">${o.image_url ? `<img src="${esc(o.image_url)}" alt="" loading="lazy">` : '<span class="tb-noimg">🏷️</span>'}${p ? `<span class="tb-pct">−${p}%</span>` : ''}${why === 'watch' ? '<span class="tb-addwhy">🔔</span>' : ''}</span>
        <span class="prod-name">${esc(o.name)}</span>
        <span class="prod-cat">${on ? '✓ På listen' : `${logo(o.chain_slug, 'tb-logo sm')} ${esc(c.name)}${o.quantity_label ? ` · ${esc(o.quantity_label)}` : ''}`}</span>
        <span class="tb-addprice"><b>${esc(kr(o.price))}</b>${saving(o) ? `<s>${esc(kr(o.normal_price))}</s>` : ''}<button type="button" class="tb-addcart" data-offer="${esc(o.id)}" aria-label="${on ? `Fjern ${esc(o.name)} fra listen` : `Læg ${esc(o.name)} på listen med det samme`}">${on ? '✓' : '🛒'}</button></span></div>`;
    }).join('') + (n > limit ? `<button type="button" class="pill-btn tb-addmore" data-offers-more="1">Vis flere tilbud (${n - limit})</button>` : '');
  }
  const offerFor = (id) => { const o = offers.find((x) => String(x.id) === String(id)); return o ? { name: o.name, ...itemOpts(o) } : null; };

  window.Tilbud = {
    get offers() { return offers; }, match, matches, badge, showItem, kr, refreshCart, addTiles, offerFor, peek: showOffer,
    onUpdate(fn) { subs.push(fn); },
  };

  window.Auth.onReady(async (user) => {
    me = user;
    await Promise.all([refresh(), loadWatch()]);
    let t = null;
    const later = () => { clearTimeout(t); t = setTimeout(refresh, 3000); };
    sb().channel('dashboard-tilbud')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tilbud_meta' }, later)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tilbud_watch' }, () => loadWatch())
      .subscribe();
    // Tilbud skifter kun én gang i døgnet; spørg hver time, om der er nye, og hent igen efter midnat, så udløbne forsvinder
    setInterval(refresh, 60 * 60 * 1000);
  });
})();
