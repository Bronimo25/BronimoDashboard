// Indkøbslisten, live-synkroniseret med indkøbsappen (Supabase-tabellerne shopping_*).
(() => {
  'use strict';
  const { LOCALE, $, esc, sameDay } = window.Dash;
  const LIST_KEY = 'bronimo.shopping.list';
  let lists = [];
  let items = [];
  let cats = [];
  let listId = localStorage.getItem(LIST_KEY);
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

  function renderTabs() {
    $('#shopLists').innerHTML = lists.map((l) => {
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
      html += `<li class="shop-group">${esc(c ? c.emoji : '📦')} ${esc(g)}</li>`;
      groups[g].sort((a, b) => (b.urgent - a.urgent) || a.name.localeCompare(b.name, LOCALE))
        .forEach((it) => { html += itemHtml(it); });
    });
    if (done.length) html += '<li class="shop-group">✓ Købt i dag</li>' + done.map(itemHtml).join('');
    list.innerHTML = html;
  }

  const itemHtml = (it) => `<li class="shop-item${it.checked ? ' done' : ''}${it.urgent ? ' urgent' : ''}" data-id="${esc(it.id)}">
      <span class="check">${it.checked ? '✓' : ''}</span>
      <span class="shop-name">${it.urgent && !it.checked ? '❗ ' : ''}${esc(it.name)}</span>
      ${it.store ? `<span class="shop-store" title="Handles i ${esc(it.store)}">${esc(storeEmoji(it.store))} ${esc(it.store)}</span>` : ''}
      ${offerBadge(it)}
      ${it.qty ? `<span class="shop-qty">${esc(it.qty)}</span>` : ''}</li>`;
  // Tilbudsmærke fra prej.dk (tilbud.js). Tryk viser alle tilbud på varen.
  function offerBadge(it) {
    if (it.checked || !window.Tilbud) return '';
    const o = window.Tilbud.match(it.name, it.store, 1)[0];
    return o ? `<button type="button" class="shop-offer" data-name="${esc(it.name)}" data-store="${esc(it.store || '')}" title="${esc(o.name)}">🏷️ ${esc(window.Tilbud.label(o))}</button>` : '';
  }
  const storeEmoji = (name) => { const st = stores.find((x) => x.name === name); return (st && st.emoji) || '🏪'; };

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
    if (!lists.some((x) => x.id === listId)) listId = lists[0] && lists[0].id;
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

  $('#shopLists').addEventListener('click', (e) => {
    const b = e.target.closest('.chip');
    if (!b) return;
    listId = b.dataset.id;
    localStorage.setItem(LIST_KEY, listId);
    render();
  });

  $('#shopping').addEventListener('click', async (e) => {
    const ob = e.target.closest('.shop-offer');
    if (ob) { window.Tilbud.detail(ob.dataset.name, ob.dataset.store || null); return; }
    const li = e.target.closest('.shop-item');
    if (!li) return;
    const it = items.find((x) => x.id === li.dataset.id);
    if (!it) return;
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
    if (existing) return { dup: true, item: existing };
    const known = catalog.find((c) => c.name_key === key);
    const row = {
      id: crypto.randomUUID(), list_id: listId, name: (known && known.name) || name,
      qty: opts.qty ?? ((known && (known.default_qty || '')) || ''),
      category: opts.category || (known && known.category) || 'Andet',
      store: opts.store !== undefined ? opts.store : null, urgent: false, checked: false,
      added_by: me ? me.displayName : null,
    };
    items.push(row);
    recent.set(row.id, Date.now());
    render();
    const { error } = await sb().from('shopping_items').insert(row);
    if (error) { items = items.filter((x) => x.id !== row.id); render(); alertRow('Kunne ikke tilføje varen.'); return null; }
    return { item: row };
  }

  /* ---------- Tilføj-popup (uden fysisk tastatur) ---------- */
  let catalog = [];
  let stores = [];
  let query = '';
  let pickCat = 'ofte';
  let pickStore = null; // null = ingen bestemt butik
  const dlg = $('#addDialog');

  function renderStores() {
    const st = stores.find((x) => x.name === pickStore);
    $('#addStoreNote').innerHTML = st ? ` · handles i <b>${esc(st.emoji || '🏪')} ${esc(st.name)}</b>` : '';
    $('#addStores').innerHTML = `<span class="chips-label">Handles i:</span><button class="chip${pickStore === null ? ' active' : ''}" data-store="">Ingen bestemt</button>` +
      stores.map((st) => `<button class="chip${pickStore === st.name ? ' active' : ''}" data-store="${esc(st.name)}">${esc(st.emoji || '🏪')} ${esc(st.name)}</button>`).join('');
  }
  function renderCats() {
    const base = [['ofte', '⭐ Ofte købt']];
    if (window.Tilbud && window.Tilbud.offers.length) base.push(['tilbud', '🏷️ Tilbud']);
    base.push(['alle', 'Alle']);
    $('#addCats').innerHTML = base.concat(cats.map((c) => [c.name, `${c.emoji} ${c.name}`]))
      .map(([k, label]) => `<button class="chip${pickCat === k ? ' active' : ''}" data-cat="${esc(k)}">${esc(label)}</button>`).join('');
  }
  function renderGrid() {
    const q = query.trim().toLowerCase();
    $('#addQuery').textContent = query;
    $('#addPh').hidden = !!query;
    const onList = new Set(items.filter((x) => x.list_id === listId && !x.checked).map((x) => x.name.toLowerCase()));
    if (pickCat === 'tilbud' && window.Tilbud) { $('#addGrid').innerHTML = offerGrid(q, onList); return; }
    let list = catalog;
    if (q) list = list.filter((c) => c.name_key.includes(q));
    else if (pickCat === 'ofte') list = list.filter((c) => c.favorite || (c.use_count || 0) > 0);
    else if (pickCat !== 'alle') list = list.filter((c) => c.category === pickCat);
    // Varer der plejer at købes i den valgte butik kommer først
    const inStore = (c) => (pickStore && ((c.store_counts && c.store_counts[pickStore]) || c.last_store === pickStore) ? 1 : 0);
    list = [...list].sort((a, b) => (inStore(b) - inStore(a)) || (b.favorite - a.favorite) || ((b.use_count || 0) - (a.use_count || 0)) || a.name.localeCompare(b.name, LOCALE)).slice(0, 120);
    let html = '';
    if (q && !catalog.some((c) => c.name_key === q)) {
      html += `<button class="prod new" data-new="1"><span class="prod-name">＋ Tilføj "${esc(query.trim())}"</span><span class="prod-cat">Ny vare${cats.some((c) => c.name === pickCat) ? ` · ${esc(pickCat)}` : ' · vælg evt. kategori først'}</span></button>`;
    }
    html += list.map((c) => {
      const cat = catOf(c.category);
      const has = onList.has(c.name_key);
      const o = !has && window.Tilbud ? window.Tilbud.match(c.name, pickStore, 1)[0] : null;
      return `<button class="prod${has ? ' has' : ''}" data-key="${esc(c.name_key)}">
        <span class="prod-name">${esc(c.name)}</span>
        <span class="prod-cat">${has ? '✓ På listen' : `${esc(cat ? cat.emoji : '📦')} ${esc(c.category || 'Andet')}`}</span>
        ${o ? `<span class="prod-offer">🏷️ ${esc(window.Tilbud.kr(o.price))} · ${esc(o.chain_name)}</span>` : ''}</button>`;
    }).join('');
    if (!html) html = '<div class="cal-empty">Ingen varer her endnu.</div>';
    $('#addGrid').innerHTML = html;
  }
  // Fanen "🏷️ Tilbud": dagens tilbud, filtreret på søgning og valgt butik. Tryk lægger varen på listen.
  const storeForChain = (o) => { const st = stores.find((x) => window.Tilbud.chainFor(x.name) === o.chain_slug); return st ? st.name : null; };
  function offerGrid(q, onList) {
    const T = window.Tilbud;
    const chain = T.chainFor(pickStore);
    let list = T.offers;
    if (chain) list = list.filter((o) => o.chain_slug === chain);
    if (q) list = list.filter((o) => `${o.name} ${o.brand || ''}`.toLowerCase().includes(q));
    list = [...list].sort((a, b) => ((b.discount_pct || 0) - (a.discount_pct || 0)) || a.name.localeCompare(b.name, LOCALE)).slice(0, 120);
    const note = pickStore && !chain ? `<div class="cal-empty offer-note">prej.dk har ingen tilbud fra ${esc(pickStore)}. Viser alle kæder.</div>` : '';
    if (!list.length) return note + '<div class="cal-empty">Ingen tilbud her.</div>';
    return note + list.map((o) => {
      const has = onList.has(o.name.toLowerCase());
      return `<button class="prod offer${has ? ' has' : ''}" data-offer="${esc(o.id)}">
        <span class="prod-name">${esc(o.name)}</span>
        <span class="prod-cat">${has ? '✓ På listen' : `${esc(o.chain_name)}${o.unit_price_label ? ` · ${esc(o.unit_price_label)}` : ''}`}</span>
        <span class="prod-offer">🏷️ ${esc(T.kr(o.price))}${o.discount_pct ? ` · −${esc(o.discount_pct)}%` : ''}${o.offer_ends ? ` · til ${esc(T.until(o.offer_ends))}` : ''}</span></button>`;
    }).join('');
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
      sb().from('shopping_stores').select('name,emoji,position').order('position'),
    ]);
    if (!c.error) catalog = c.data || [];
    if (!s.error) stores = s.data || [];
  }

  $('#addOpen').addEventListener('click', () => {
    const l = lists.find((x) => x.id === listId);
    $('#addListName').textContent = l ? l.name : 'listen';
    query = ''; pickCat = 'ofte';
    renderStores(); renderCats(); renderGrid();
    dlg.showModal();
  });
  $('#addClose').addEventListener('click', () => { dlg.close(); $('#kb').hidden = true; });
  $('#addStores').addEventListener('click', (e) => {
    const b = e.target.closest('.chip'); if (!b) return;
    pickStore = b.dataset.store || null; renderStores(); renderGrid();
  });
  $('#addCats').addEventListener('click', (e) => {
    const b = e.target.closest('.chip'); if (!b) return;
    pickCat = b.dataset.cat; renderCats(); renderGrid();
  });
  $('#addGrid').addEventListener('click', async (e) => {
    const b = e.target.closest('.prod'); if (!b) return;
    if (b.dataset.offer) {
      const o = window.Tilbud.offers.find((x) => String(x.id) === b.dataset.offer); if (!o) return;
      const existing = items.find((x) => x.list_id === listId && !x.checked && x.name.toLowerCase() === o.name.toLowerCase());
      if (existing) { removeItem(existing); return; }
      const store = pickStore || storeForChain(o);
      const r = await addItem(o.name, { store });
      if (r) toast(r.dup ? `${r.item.name} står allerede på listen` : `Tilføjet: ${r.item.name}${store ? ` (${store})` : ''}`);
      renderGrid(); return;
    }
    const name = b.dataset.new ? query : (catalog.find((c) => c.name_key === b.dataset.key) || {}).name;
    if (!name) return;
    if (!b.dataset.new) {
      const existing = items.find((x) => x.list_id === listId && !x.checked && x.name.toLowerCase() === b.dataset.key);
      if (existing) { removeItem(existing); return; }
    }
    const newCat = b.dataset.new && cats.some((c) => c.name === pickCat) ? pickCat : undefined;
    const r = await addItem(name, { store: pickStore, category: newCat });
    if (!r) return;
    toast(r.dup ? `${r.item.name} står allerede på listen` : `Tilføjet: ${r.item.name}${pickStore ? ` (${pickStore})` : ''}`);
    if (b.dataset.new) { query = ''; }
    renderGrid();
  });

  // Skærmtastatur (dansk)
  const ROWS = [['1','2','3','4','5','6','7','8','9','0'], ['q','w','e','r','t','y','u','i','o','p','å'], ['a','s','d','f','g','h','j','k','l','æ','ø'], ['z','x','c','v','b','n','m','-','⌫']];
  $('#kb').innerHTML = ROWS.map((r) => `<div class="kb-row">${r.map((k) => `<button class="kb-key${k === '⌫' ? ' wide' : ''}" data-k="${k}">${k}</button>`).join('')}</div>`).join('') +
    '<div class="kb-row"><button class="kb-key clear" data-k="clear">Ryd</button><button class="kb-key space" data-k=" ">mellemrum</button><button class="kb-key ok" data-k="ok">Tilføj</button></div>';
  $('#kbToggle').addEventListener('click', () => { $('#kb').hidden = !$('#kb').hidden; });
  $('#addSearch').addEventListener('click', () => { $('#kb').hidden = false; });
  $('#kb').addEventListener('click', async (e) => {
    const b = e.target.closest('.kb-key'); if (!b) return;
    const k = b.dataset.k;
    if (k === '⌫') query = query.slice(0, -1);
    else if (k === 'clear') query = '';
    else if (k === 'ok') {
      if (!query.trim()) return;
      const newCat = cats.some((c) => c.name === pickCat) ? pickCat : undefined;
      const r = await addItem(query, { store: pickStore, category: newCat });
      if (r) toast(r.dup ? `${r.item.name} står allerede på listen` : `Tilføjet: ${r.item.name}`);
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

  render();
  if (window.Tilbud) window.Tilbud.onUpdate(() => { render(); if (dlg.open) { renderCats(); renderGrid(); } });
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
