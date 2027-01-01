// Indkøbslisten, live-synkroniseret med indkøbsappen (Supabase-tabellerne shopping_*).
(() => {
  'use strict';
  const { LOCALE, $, esc, sameDay } = window.Dash;
  const LIST_KEY = 'bronimo.shopping.list';
  let lists = [];
  let items = [];
  let cats = [];
  let listId = localStorage.getItem(LIST_KEY);
  // Lister, der er fravalgt under ⚙️ (gemmes lokalt på skærmen; nye lister vises automatisk)
  const HIDDEN_KEY = 'bronimo.shop.hiddenLists';
  let hiddenLists = new Set((() => { try { return JSON.parse(localStorage.getItem(HIDDEN_KEY)) || []; } catch { return []; } })());
  const shownLists = () => { const v = lists.filter((l) => !hiddenLists.has(l.id)); return v.length ? v : lists; };
  const fixListId = () => { const v = shownLists(); if (!v.some((x) => x.id === listId)) listId = v[0] && v[0].id; };
  let me = null;
  let status = 'Henter indkøbsliste…';
  const recent = new Map(); // egne ændringer, der ignoreres når de kommer retur via Realtime

  const sb = () => window.sb;
  const catOf = (name) => cats.find((c) => c.name === name);
  const catPos = (name) => { const c = catOf(name); return c ? c.position : 999; };

  function visibleItems() {
    const today = new Date();
    return items.filter((it) => it.list_id === listId && (!it.checked || (it.checked_at && sameDay(new Date(it.checked_at), today))));
  }

  function renderListPick() {
    const el = document.getElementById('shopListPick');
    if (!el) return;
    el.innerHTML = lists.map((l) => `<button type="button" class="chip${hiddenLists.has(l.id) ? '' : ' active'}" data-id="${esc(l.id)}">${hiddenLists.has(l.id) ? '' : '✓ '}${esc(l.icon || '🛒')} ${esc(l.name)}</button>`).join('') || '<span class="hint">Ingen lister endnu.</span>';
  }

  function renderTabs() {
    fixListId();
    renderListPick();
    $('#shopLists').innerHTML = shownLists().map((l) => {
      const n = items.filter((it) => it.list_id === l.id && !it.checked).length;
      return `<button class="chip${l.id === listId ? ' active' : ''}" data-id="${esc(l.id)}">${esc(l.icon || '🛒')} ${esc(l.name)}${n ? ` <b>${n}</b>` : ''}</button>`;
    }).join('');
  }

  function render() {
    renderTabs();
    const list = $('#shopping');
    if (status) { list.innerHTML = `<li class="shop-empty">${esc(status)}</li>`; return; }
    const vis = visibleItems();
    const open = vis.filter((x) => !x.checked);
    const done = vis.filter((x) => x.checked).sort((a, b) => (b.checked_at || '').localeCompare(a.checked_at || ''));
    if (!vis.length) { list.innerHTML = '<li class="shop-empty">Listen er tom 🎉</li>'; return; }
    const groups = {};
    open.forEach((it) => { (groups[it.category || 'Andet'] ||= []).push(it); });
    let html = '';
    Object.keys(groups).sort((a, b) => catPos(a) - catPos(b)).forEach((g) => {
      const c = catOf(g);
      html += secHtml(`${esc(c ? c.emoji : '📦')} ${esc(g)}`, groups[g].sort((a, b) => (b.urgent - a.urgent) || a.name.localeCompare(b.name, LOCALE)));
    });
    if (done.length) html += secHtml('✓ Købt i dag', done);
    list.innerHTML = html;
    if (window.Tilbud && window.Tilbud.refreshCart) window.Tilbud.refreshCart();
  }

  // Hver sektion er ét gråt kort, som i Todo (.ls-sec i styles.css)
  const secHtml = (title, its) => `<li class="ls-sec"><div class="shop-group">${title}</div><ul>${its.map(itemHtml).join('')}</ul></li>`;
  const itemHtml = (it) => `<li class="shop-item${it.checked ? ' done' : ''}${it.urgent ? ' urgent' : ''}" data-id="${esc(it.id)}">
      <span class="check">${it.checked ? '✓' : ''}</span>
      <span class="shop-name">${it.urgent && !it.checked ? '❗ ' : ''}${qtyHtml(it.qty)}${esc(it.name)}</span>
      ${window.Tilbud ? window.Tilbud.badge(it) : ''}
      ${it.store ? `<span class="shop-store" title="Handles i ${esc(it.store)}">${storeIcon(it.store)} ${esc(it.store)}</span>` : ''}</li>`;
  // Antal står foran varen: et rent tal vises som "2 x" (1 vises ikke), andet som "500 g" skrives som det er.
  const qtyHtml = (qty) => {
    const q = String(qty ?? '').trim();
    if (!q || /^1([.,]0+)?$/.test(q)) return '';
    return `<span class="shop-qty">${esc(/^\d+([.,]\d+)?$/.test(q) ? `${q} x` : q)}</span> `;
  };
  // Butikslogoer som i indkøbsappen: de kendte ligger i icons/stores (virker offline), andre hentes som favicon
  // fra butikkens domæne. Kan logoet ikke hentes, vises butikkens emoji.
  const BUNDLED_LOGOS = ['rema1000.dk', 'netto.dk', 'superbrugsen.dk', 'lidl.dk', 'foetex.dk', 'bilka.dk', 'jysk.dk', 'harald-nyborg.dk'];
  const cleanDomain = (d) => String(d || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
  const logoSrc = (domain) => {
    const d = cleanDomain(domain); if (!d) return '';
    return BUNDLED_LOGOS.includes(d) ? `icons/stores/${d}.png` : `https://www.google.com/s2/favicons?domain=${encodeURIComponent(d)}&sz=64`;
  };
  function storeIcon(name) {
    const st = stores.find((x) => x.name === name);
    const emoji = (st && st.emoji) || '🏪';
    const src = st ? logoSrc(st.domain) : '';
    return src ? `<img class="slogo" src="${esc(src)}" alt="" loading="lazy" data-emoji="${esc(emoji)}">` : `<span class="semoji">${esc(emoji)}</span>`;
  }
  const logoFail = (img) => { const sp = document.createElement('span'); sp.className = 'semoji'; sp.textContent = img.dataset.emoji || '🏪'; img.replaceWith(sp); };
  document.addEventListener('error', (e) => { if (e.target.matches && e.target.matches('img.slogo')) logoFail(e.target); }, true);
  // Google sender en lille standard-globus, når en side ikke har et logo: vis emoji i stedet
  document.addEventListener('load', (e) => { const t = e.target; if (t.matches && t.matches('img.slogo') && t.src.includes('s2/favicons') && t.naturalWidth <= 16) logoFail(t); }, true);

  async function loadAll() {
    window.Dash.cardStatus('shop', 'loading');
    const [l, i, c] = await Promise.all([
      sb().from('shopping_lists').select('id,name,icon,position').order('position'),
      sb().from('shopping_items').select('*'),
      sb().from('shopping_categories').select('name,emoji,position').order('position'),
    ]);
    if (l.error || i.error) {
      if (!items.length) status = 'Kunne ikke hente indkøbslisten.';
      window.Dash.cardStatus('shop', 'error', 'Indkøbslisten svarer ikke', loadAll); render(); return;
    }
    window.Dash.cardStatus('shop', 'ok');
    lists = l.data || [];
    items = i.data || [];
    cats = c.data || [];
    fixListId();
    status = lists.length ? '' : 'Ingen lister endnu.';
    render();
  }

  function onChange(payload) {
    const row = payload.new && payload.new.id ? payload.new : payload.old;
    if (!row) return;
    const mine = recent.get(row.id);
    if (mine && Date.now() - mine < 4000) return;
    if (payload.table === 'shopping_items') {
      items = items.filter((x) => x.id !== row.id);
      if (payload.eventType !== 'DELETE') items.push(payload.new);
    } else if (payload.table === 'shopping_lists') {
      lists = lists.filter((x) => x.id !== row.id);
      if (payload.eventType !== 'DELETE') lists.push(payload.new);
      lists.sort((a, b) => a.position - b.position);
    } else if (payload.table === 'shopping_categories') {
      loadAll(); return;
    }
    render();
  }

  const pickEl = document.getElementById('shopListPick');
  if (pickEl) pickEl.addEventListener('click', (e) => {
    const b = e.target.closest('.chip');
    if (!b) return;
    const id = b.dataset.id;
    if (hiddenLists.has(id)) hiddenLists.delete(id);
    else if (lists.filter((l) => !hiddenLists.has(l.id)).length > 1) hiddenLists.add(id); // mindst én liste skal vises
    localStorage.setItem(HIDDEN_KEY, JSON.stringify([...hiddenLists]));
    render();
  });

  $('#shopLists').addEventListener('click', (e) => {
    const b = e.target.closest('.chip');
    if (!b) return;
    listId = b.dataset.id;
    localStorage.setItem(LIST_KEY, listId);
    render();
  });

  // Tryk på checkboxen krydser af; tryk på resten af linjen åbner et lille vindue, hvor antallet kan rettes
  let qtyEdit = null; let qtyN = 1;
  const qtyNum = (q) => { const m = String(q || '').trim().match(/^(\d+)$/); return m ? Number(m[1]) : 1; };
  const setEditQty = (n) => { qtyN = Math.max(1, Math.min(99, n)); $('#qtyVal').textContent = qtyN; };
  function openQty(it) {
    qtyEdit = it; $('#qtyName').textContent = it.name; setEditQty(qtyNum(it.qty));
    showAsk(false);
    $('#qtyDialog').showModal();
  }
  // Slet vare (fælles regel: Slet er rød og spørger først; bagefter "Slettet ✓ Fortryd")
  const showAsk = (on) => { $('#qtyEditView').hidden = on; $('#qtyAskView').hidden = !on; };
  $('#qtyDel').addEventListener('click', () => { if (!qtyEdit) return; $('#qtyAskName').textContent = qtyEdit.name; showAsk(true); });
  $('#qtyAskNo').addEventListener('click', () => showAsk(false));
  $('#qtyAskYes').addEventListener('click', async () => {
    const it = qtyEdit; qtyEdit = null;
    $('#qtyDialog').close(); showAsk(false);
    if (it) await deleteItem(it);
  });
  async function deleteItem(it) {
    items = items.filter((x) => x !== it);
    recent.set(it.id, Date.now()); render();
    const { error } = await sb().from('shopping_items').delete().eq('id', it.id);
    if (error) { items.push(it); render(); alertRow('Kunne ikke slette varen.'); return; }
    const back = async () => {
      const row = { ...it };
      items.push(row); recent.set(row.id, Date.now()); render();
      const r = await sb().from('shopping_items').insert(row);
      if (r.error) { items = items.filter((x) => x !== row); render(); throw r.error; }
    };
    if (window.BronimoSheet) BronimoSheet.saved(back, `Slettet: ${it.name}`);
  }
  $('#qtyStep').addEventListener('click', (e) => { const b = e.target.closest('.qty-btn'); if (b) setEditQty(qtyN + Number(b.dataset.d)); });
  // Luk = gem (fælles regel): Luk, Esc og tryk udenfor gemmer antallet. Bagefter "Gemt ✓ Fortryd".
  const qtyDlg = $('#qtyDialog');
  // Står "Slet …?" fremme, lukker Esc/tryk udenfor kun spørgsmålet (intet slettes)
  const qtyLeave = () => { if (!$('#qtyAskView').hidden) showAsk(false); else $('#qtyOk').click(); };
  qtyDlg.addEventListener('cancel', (e) => { e.preventDefault(); qtyLeave(); });
  qtyDlg.addEventListener('click', (e) => { if (e.target === qtyDlg) qtyLeave(); });
  $('#qtyOk').addEventListener('click', async () => {
    if (!qtyDlg.open) return;
    qtyDlg.close();
    const it = qtyEdit; if (!it) return;
    const qty = qtyN > 1 ? String(qtyN) : '';
    // Uændret, eller fx "500 g" som ikke blev rørt: lad det stå
    if (qty === (it.qty || '') || qtyN === qtyNum(it.qty)) return;
    const old = it.qty; it.qty = qty; recent.set(it.id, Date.now()); render();
    const { error } = await sb().from('shopping_items').update({ qty }).eq('id', it.id);
    if (error) { it.qty = old; render(); alertRow('Kunne ikke rette antallet.'); return; }
    if (window.BronimoSheet) BronimoSheet.saved(async () => {
      it.qty = old; render();
      const r = await sb().from('shopping_items').update({ qty: old }).eq('id', it.id); if (r.error) throw r.error;
    });
  });

  // Et træk/scroll med fingeren må aldrig tælle som et tryk: flyttede fingeren sig mere end 10 px,
  // eller scrollede listen imens, ignoreres trykket.
  let touchStart = null;
  $('#shopping').addEventListener('pointerdown', (e) => { touchStart = { x: e.clientX, y: e.clientY, top: $('#shopping').scrollTop, moved: false }; });
  $('#shopping').addEventListener('pointermove', (e) => {
    if (touchStart && Math.hypot(e.clientX - touchStart.x, e.clientY - touchStart.y) > 10) touchStart.moved = true;
  });
  $('#shopping').addEventListener('scroll', () => { if (touchStart) touchStart.moved = true; }, { passive: true });
  $('#shopping').addEventListener('click', async (e) => {
    const li = e.target.closest('.shop-item');
    if (!li) return;
    const t = touchStart; touchStart = null;
    if (t && (t.moved || Math.abs($('#shopping').scrollTop - t.top) > 2)) return;
    const it = items.find((x) => x.id === li.dataset.id);
    if (!it) return;
    if (!e.target.closest('.check') && !it.checked) { openQty(it); return; }
    const checked = !it.checked;
    const patch = { checked, checked_at: checked ? new Date().toISOString() : null };
    Object.assign(it, patch);
    recent.set(it.id, Date.now());
    render();
    const { error } = await sb().from('shopping_items').update(patch).eq('id', it.id);
    if (error) { it.checked = !checked; render(); }
  });

  // Tilføj en vare som appen gør: slå op i kataloget, undgå dubletter, sæt added_by.
  async function addItem(rawName, opts = {}) {
    const name = rawName.trim().replace(/^\p{Ll}/u, (c) => c.toUpperCase());
    if (!name || !listId) return null;
    const key = name.toLowerCase();
    const existing = items.find((x) => x.list_id === listId && !x.checked && x.name.toLowerCase() === key);
    if (existing) {
      // Valgt antal på en vare der allerede står på listen: ret antallet i stedet
      if (opts.qty && opts.qty !== existing.qty) {
        const old = existing.qty; existing.qty = opts.qty; render();
        const { error } = await sb().from('shopping_items').update({ qty: opts.qty }).eq('id', existing.id);
        if (error) { existing.qty = old; render(); alertRow('Kunne ikke rette antallet.'); return null; }
        return { updated: true, item: existing };
      }
      return { dup: true, item: existing };
    }
    const known = catalog.find((c) => c.name_key === key);
    const row = {
      id: crypto.randomUUID(), list_id: listId, name: (known && known.name) || name,
      qty: opts.qty ?? ((known && (known.default_qty || '')) || ''),
      category: opts.category || (known && known.category) || 'Andet',
      store: opts.store !== undefined ? opts.store : null, urgent: false, checked: false,
      ...(opts.price != null ? { price: opts.price } : {}),
      added_by: me ? me.displayName : null,
    };
    items.push(row);
    recent.set(row.id, Date.now());
    render();
    const { error } = await sb().from('shopping_items').insert(row);
    if (error) { items = items.filter((x) => x.id !== row.id); render(); alertRow('Kunne ikke tilføje varen.'); return null; }
    return { item: row };
  }

  // 🏷️ ved en vare -> et tilbud valgt (Rune 1. jan): tilbuddet erstatter den vare, man trykkede på, i stedet for at
  // lægge en ny på. Samme række rettes, så antal og ❗ følger med. Egen kategori og note beholdes; kun "Andet" og
  // noten om et tidligere tilbud (🏷️ fra Dosmor) skiftes.
  async function replaceItem(id, o) {
    const it = items.find((x) => x.id === id && !x.checked);
    if (!it) return { gone: true };
    const other = items.find((x) => x !== it && x.list_id === it.list_id && !x.checked && x.name.toLowerCase() === o.name.toLowerCase());
    if (other) return { dup: true, item: other };
    const write = async (patch) => {
      const row = items.find((x) => x.id === id) || it; // Realtime kan have skiftet rækken ud imens
      const old = Object.fromEntries(Object.keys(patch).map((k) => [k, row[k] ?? null]));
      Object.assign(row, patch); recent.set(id, Date.now()); render();
      const { error } = await sb().from('shopping_items').update(patch).eq('id', id);
      if (error) { Object.assign(row, old); render(); throw error; }
      return old;
    };
    const keepCat = it.category && it.category !== 'Andet';
    const from = it.name;
    try {
      const old = await write({
        name: o.name, store: o.store, price: o.price ?? null, category: keepCat ? it.category : (o.category || 'Andet'),
        note: String(it.note || '').startsWith('🏷️') ? null : (it.note ?? null),
      });
      if (window.BronimoSheet) BronimoSheet.saved(() => write(old), `${from} → ${from.toLowerCase() === o.name.toLowerCase() ? '' : `${o.name}, `}${o.store || 'tilbud'} ✓`);
      return { item: it };
    } catch { return null; }
  }
  const openItem = (id) => items.find((x) => x.id === id && !x.checked) || null;

  /* ---------- Tilføj-popup (uden fysisk tastatur) ---------- */
  let catalog = [];
  let stores = [];
  let query = '';
  let pickCat = 'ofte';
  let pickStore = null; // null = ingen bestemt butik
  let offerLimit = 0; // antal tilbud i toppen af arket (sættes ved åbning; "Vis flere" lægger til)
  const offerStart = () => (window.matchMedia('(max-width: 768px)').matches ? 4 : 12);
  let pickQty = 1; // antal til næste vare; nulstilles til 1 efter hver tilføjelse
  const setQty = (n) => { pickQty = Math.max(1, Math.min(99, n)); $('#addQtyVal').textContent = pickQty; $('#addQty').classList.toggle('active', pickQty > 1); };
  const qtyOpt = () => (pickQty > 1 ? String(pickQty) : undefined);
  const addedMsg = (r) => (r.updated ? `Antal rettet: ${r.item.qty} x ${r.item.name}` : r.dup ? `${r.item.name} står allerede på listen`
    : `Tilføjet: ${r.item.qty && r.item.qty !== '1' ? `${r.item.qty}${/^\d+$/.test(r.item.qty) ? ' x' : ''} ` : ''}${r.item.name}${pickStore ? ` (${pickStore})` : ''}`);
  $('#addQty').addEventListener('click', (e) => { const b = e.target.closest('.qty-btn'); if (b) setQty(pickQty + Number(b.dataset.d)); });
  const dlg = $('#addDialog');

  function renderStores() {
    const st = stores.find((x) => x.name === pickStore);
    $('#addStoreNote').innerHTML = st ? ` · handles i <b>${storeIcon(st.name)} ${esc(st.name)}</b>` : '';
    $('#addStores').innerHTML = `<span class="chips-label">Handles i:</span><button class="chip${pickStore === null ? ' active' : ''}" data-store="">Ingen bestemt</button>` +
      stores.map((st) => `<button class="chip${pickStore === st.name ? ' active' : ''}" data-store="${esc(st.name)}">${storeIcon(st.name)} ${esc(st.name)}</button>`).join('');
  }
  function renderCats() {
    const base = [['ofte', '⭐ Ofte købt'], ['alle', 'Alle']];
    $('#addCats').innerHTML = base.concat(cats.map((c) => [c.name, `${c.emoji} ${c.name}`]))
      .map(([k, label]) => `<button class="chip${pickCat === k ? ' active' : ''}" data-cat="${esc(k)}">${esc(label)}</button>`).join('');
  }
  // Sortering under "Ofte købt" og "Alle": mest købt, A–Å eller grupperet efter kategori (huskes på skærmen)
  const SORT_KEY = 'bronimo.shop.sort';
  let sortMode = localStorage.getItem(SORT_KEY) || 'mest';
  const SORTS = [['mest', '🔥 Mest købt'], ['az', '🔤 A–Å'], ['kat', '🗂️ Kategori']];
  function renderSort(show) {
    const el = $('#addSort');
    el.hidden = !show;
    if (show) el.innerHTML = '<span class="chips-label">Sortér:</span>' + SORTS.map(([k, l]) => `<button class="chip${sortMode === k ? ' active' : ''}" data-sort="${k}">${l}</button>`).join('');
  }
  $('#addSort').addEventListener('click', (e) => {
    const b = e.target.closest('[data-sort]'); if (!b) return;
    sortMode = b.dataset.sort; localStorage.setItem(SORT_KEY, sortMode); renderGrid();
    $('#addGrid').scrollTop = 0;
  });

  function renderGrid() {
    const q = query.trim().toLowerCase();
    $('#addQuery').textContent = query;
    const inp = $('#addInput'); if (inp && inp.value !== query) inp.value = query;
    $('#addPh').hidden = !!query;
    const onList = new Set(items.filter((x) => x.list_id === listId && !x.checked).map((x) => x.name.toLowerCase()));
    let list = catalog;
    if (q) list = list.filter((c) => c.name_key.includes(q));
    else if (pickCat === 'ofte') list = list.filter((c) => c.favorite || (c.use_count || 0) > 0);
    else if (pickCat !== 'alle') list = list.filter((c) => c.category === pickCat);
    // Varer der plejer at købes i den valgte butik kommer først
    const inStore = (c) => (pickStore && ((c.store_counts && c.store_counts[pickStore]) || c.last_store === pickStore) ? 1 : 0);
    const sortable = !q && (pickCat === 'ofte' || pickCat === 'alle');
    renderSort(sortable);
    const mode = sortable ? sortMode : 'mest';
    const byUse = (a, b) => (inStore(b) - inStore(a)) || (b.favorite - a.favorite) || ((b.use_count || 0) - (a.use_count || 0)) || a.name.localeCompare(b.name, LOCALE);
    const byName = (a, b) => a.name.localeCompare(b.name, LOCALE);
    list = [...list].sort(mode === 'az' ? byName : mode === 'kat' ? (a, b) => (catPos(a.category || 'Andet') - catPos(b.category || 'Andet')) || (a.category || 'Andet').localeCompare(b.category || 'Andet', LOCALE) || byUse(a, b) : byUse)
      .slice(0, mode === 'mest' ? 120 : 400);
    // 🏷️ Tilbud øverst (fra tilbud.js), også før man skriver noget (Runes ønske 19. dec); varerne nedenunder.
    // Ét tryk lægger tilbudsvaren på listen med butik, pris og kategori. "Handles i" og kategorien filtrerer begge dele.
    let html = '';
    if (window.Tilbud && window.Tilbud.addTiles) {
      const usual = [...catalog].filter((c) => c.favorite || (c.use_count || 0) > 0).sort((a, b) => (b.favorite - a.favorite) || ((b.use_count || 0) - (a.use_count || 0))).map((c) => c.name);
      html = window.Tilbud.addTiles({ q: query, store: pickStore, cat: q ? null : pickCat, usual }, (n) => onList.has(n.toLowerCase()), offerLimit);
      if (html) html += '<div class="add-head">🛒 Varer</div>';
    }
    if (q && !catalog.some((c) => c.name_key === q)) {
      html += `<button class="prod new" data-new="1"><span class="prod-name">＋ Tilføj "${esc(query.trim())}"</span><span class="prod-cat">Ny vare${cats.some((c) => c.name === pickCat) ? ` · ${esc(pickCat)}` : ' · vælg evt. kategori først'}</span></button>`;
    }
    let lastHead = null;
    html += list.map((c) => {
      const cat = catOf(c.category);
      const has = onList.has(c.name_key);
      // Overskrift: kategori (Kategori) eller forbogstav (A–Å)
      const headKey = mode === 'kat' ? (c.category || 'Andet') : mode === 'az' ? (c.name[0] || '#').toLocaleUpperCase(LOCALE) : null;
      let head = '';
      if (headKey !== null && headKey !== lastHead) {
        lastHead = headKey;
        head = `<div class="add-head">${mode === 'kat' ? `${esc(cat ? cat.emoji : '📦')} ${esc(headKey)}` : esc(headKey)}</div>`;
      }
      return head + `<button class="prod${has ? ' has' : ''}" data-key="${esc(c.name_key)}">
        <span class="prod-name">${esc(c.name)}</span>
        <span class="prod-cat">${has ? '✓ På listen' : `${esc(cat ? cat.emoji : '📦')} ${esc(c.category || 'Andet')}`}</span></button>`;
    }).join('');
    if (!html) html = '<div class="cal-empty">Ingen varer her endnu.</div>';
    $('#addGrid').innerHTML = html;
  }
  function toast(t, undo = null) {
    const el = $('#addToast');
    el.innerHTML = `<span>${esc(t)}</span>${undo ? '<button type="button" class="toast-undo">Fortryd</button>' : ''}`;
    el.classList.toggle('has-undo', !!undo);
    el.classList.add('show');
    toast.undo = undo;
    clearTimeout(toast.t); toast.t = setTimeout(() => { el.classList.remove('show'); toast.undo = null; }, undo ? 5000 : 1800);
  }
  $('#addToast').addEventListener('click', async (e) => {
    if (!e.target.closest('.toast-undo') || !toast.undo) return;
    const fn = toast.undo; toast.undo = null;
    $('#addToast').classList.remove('show');
    await fn();
  });

  // Fjern en vare, der står på listen (fx hvis man trykkede forkert). Kan fortrydes.
  async function removeItem(it) {
    items = items.filter((x) => x !== it);
    recent.set(it.id, Date.now());
    render(); renderGrid();
    const { error } = await sb().from('shopping_items').delete().eq('id', it.id);
    if (error) { items.push(it); render(); renderGrid(); toast('Kunne ikke fjerne varen'); return; }
    toast(`Fjernet: ${it.name}`, async () => {
      const row = { ...it };
      items.push(row); recent.set(row.id, Date.now()); render(); renderGrid();
      const { error: err } = await sb().from('shopping_items').insert(row);
      if (err) { items = items.filter((x) => x !== row); render(); renderGrid(); toast('Kunne ikke lægge varen tilbage'); return; }
      toast(`${row.name} er tilbage på listen`);
    });
  }

  async function loadCatalog() {
    const [c, s] = await Promise.all([
      sb().from('shopping_catalog').select('name_key,name,category,use_count,favorite,last_store,default_qty,store_counts'),
      sb().from('shopping_stores').select('name,emoji,position,domain').order('position'),
    ]);
    if (!c.error) catalog = c.data || [];
    if (!s.error) { stores = s.data || []; render(); }
  }

  $('#addOpen').addEventListener('click', () => {
    const l = lists.find((x) => x.id === listId);
    $('#addListName').textContent = l ? l.name : 'listen';
    query = ''; pickCat = 'ofte'; setQty(1); offerLimit = offerStart();
    // På telefon: rigtigt tekstfelt med telefonens eget tastatur i stedet for skærmtastaturet
    const nat = !!(window.KB && window.KB.native() && $('#addInput'));
    $('#addSearch').classList.toggle('native', nat);
    $('#addInput').hidden = !nat;
    $('#kbToggle').hidden = nat;
    if (nat) $('#kb').hidden = true;
    fitViewport();
    renderStores(); renderCats(); renderGrid();
    dlg.showModal();
  });
  // iOS: når telefonens tastatur er åbent, skal arket kun fylde den synlige del af skærmen,
  // så varerne kan rulles frem over tastaturet, og toppen ikke skubbes ud af syne.
  function fitViewport() {
    const vv = window.visualViewport;
    if (!vv || !$('#addSearch').classList.contains('native') || !dlg.open) { dlg.style.height = ''; dlg.style.maxHeight = ''; dlg.style.top = ''; return; }
    dlg.style.height = `${vv.height}px`; dlg.style.maxHeight = `${vv.height}px`; dlg.style.top = `${vv.offsetTop}px`;
  }
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', fitViewport);
    window.visualViewport.addEventListener('scroll', fitViewport);
  }
  dlg.addEventListener('close', fitViewport);
  $('#addClose').addEventListener('click', () => { dlg.close(); $('#kb').hidden = true; });
  $('#addStores').addEventListener('click', (e) => {
    const b = e.target.closest('.chip'); if (!b) return;
    pickStore = b.dataset.store || null; offerLimit = offerStart(); renderStores(); renderGrid();
  });
  $('#addCats').addEventListener('click', (e) => {
    const b = e.target.closest('.chip'); if (!b) return;
    pickCat = b.dataset.cat; offerLimit = offerStart(); renderCats(); renderGrid();
  });
  $('#addGrid').addEventListener('click', async (e) => {
    if (e.target.closest('[data-offers-more]')) { offerLimit += offerStart() * 2; renderGrid(); return; }
    // Tilbud: tryk på kortet = se tilbuddet før det lægges på (Rune 20. dec), 🛒 = med det samme
    const peek = e.target.closest('[data-offer-peek]');
    if (peek && !e.target.closest('[data-offer]')) {
      window.Tilbud.peek(peek.dataset.offerPeek, { qty: qtyOpt(), after: (r, o) => {
        toast(r.dup || r.updated ? addedMsg(r) : `Tilføjet: ${r.item.name}${o && window.Tilbud.offerFor(o.id) && window.Tilbud.offerFor(o.id).store ? ` (${window.Tilbud.offerFor(o.id).store})` : ''}`);
        setQty(1); renderGrid();
      } });
      return;
    }
    const b = e.target.closest('[data-offer], .prod'); if (!b) return;
    if (b.dataset.offer) {
      const o = window.Tilbud && window.Tilbud.offerFor(b.dataset.offer); if (!o) return;
      const existing = items.find((x) => x.list_id === listId && !x.checked && x.name.toLowerCase() === o.name.toLowerCase());
      if (existing && pickQty === 1) { removeItem(existing); return; }
      const r = await addItem(o.name, { store: o.store, price: o.price, category: o.category, qty: qtyOpt() });
      if (!r) return;
      toast(r.dup ? addedMsg(r) : `Tilføjet: ${r.item.name}${o.store ? ` (${o.store})` : ''}`); setQty(1);
      renderGrid(); return;
    }
    const name = b.dataset.new ? query : (catalog.find((c) => c.name_key === b.dataset.key) || {}).name;
    if (!name) return;
    if (!b.dataset.new) {
      const existing = items.find((x) => x.list_id === listId && !x.checked && x.name.toLowerCase() === b.dataset.key);
      if (existing && pickQty === 1) { removeItem(existing); return; }
    }
    const newCat = b.dataset.new && cats.some((c) => c.name === pickCat) ? pickCat : undefined;
    const r = await addItem(name, { store: pickStore, category: newCat, qty: qtyOpt() });
    if (!r) return;
    toast(addedMsg(r)); setQty(1);
    if (b.dataset.new) { query = ''; }
    renderGrid();
  });

  // Skærmtastatur (dansk)
  const ROWS = [['1','2','3','4','5','6','7','8','9','0'], ['q','w','e','r','t','y','u','i','o','p','å'], ['a','s','d','f','g','h','j','k','l','æ','ø'], ['z','x','c','v','b','n','m','-','⌫']];
  $('#kb').innerHTML = ROWS.map((r) => `<div class="kb-row">${r.map((k) => `<button class="kb-key${k === '⌫' ? ' wide' : ''}" data-k="${k}">${k}</button>`).join('')}</div>`).join('') +
    '<div class="kb-row"><button class="kb-key clear" data-k="clear">Ryd</button><button class="kb-key space" data-k=" ">mellemrum</button><button class="kb-key ok" data-k="ok">Tilføj</button></div>';
  $('#kbToggle').addEventListener('click', () => { $('#kb').hidden = !$('#kb').hidden; });
  $('#addSearch').addEventListener('click', () => {
    if ($('#addSearch').classList.contains('native')) { $('#addInput').focus(); return; }
    $('#kb').hidden = false;
  });
  if ($('#addInput')) $('#addInput').addEventListener('input', (e) => { query = e.target.value; renderGrid(); });
  $('#addGrid').addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-offer-peek]')) { e.preventDefault(); e.target.click(); } });
  if ($('#addInput')) $('#addInput').addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (!query.trim()) { e.target.blur(); return; }
    const newCat = cats.some((c) => c.name === pickCat) ? pickCat : undefined;
    const r = await addItem(query, { store: pickStore, category: newCat, qty: qtyOpt() });
    if (r) { toast(addedMsg(r)); setQty(1); }
    query = ''; renderGrid();
  });
  $('#kb').addEventListener('click', async (e) => {
    const b = e.target.closest('.kb-key'); if (!b) return;
    const k = b.dataset.k;
    if (k === '⌫') query = query.slice(0, -1);
    else if (k === 'clear') query = '';
    else if (k === 'ok') {
      if (!query.trim()) return;
      const newCat = cats.some((c) => c.name === pickCat) ? pickCat : undefined;
      const r = await addItem(query, { store: pickStore, category: newCat, qty: qtyOpt() });
      if (r) { toast(addedMsg(r)); setQty(1); }
      query = '';
    } else query += k;
    renderGrid();
  });

  function flash(id) {
    const el = document.querySelector(`.shop-item[data-id="${CSS.escape(id)}"]`);
    if (!el) return;
    el.scrollIntoView({ block: 'nearest' });
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 1200);
  }
  function alertRow(t) { $('#shopNote').textContent = t; setTimeout(() => { $('#shopNote').textContent = ''; }, 5000); }

  // Til stemmeassistenten
  // Står varen (ukrydset) på den viste liste? Bruges af kurven på tilbudskortene.
  const has = (name) => items.some((x) => x.list_id === listId && !x.checked && x.name.toLowerCase() === String(name).trim().toLowerCase());
  window.Shopping = { addItem, replaceItem, openItem, has, render: () => render() };

  render();
  window.Auth.onReady((user) => {
    me = user;
    loadAll();
    loadCatalog();
    sb().channel('dashboard-shopping')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'shopping_items' }, onChange)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'shopping_lists' }, onChange)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'shopping_categories' }, onChange)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'shopping_catalog' }, () => loadCatalog())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'shopping_stores' }, () => loadCatalog())
      .subscribe((s) => { if (s === 'SUBSCRIBED') loadAll(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) loadAll(); });
    window.addEventListener('online', loadAll);
    setInterval(render, 60 * 1000); // så "købt i dag" forsvinder efter midnat
  });
})();
