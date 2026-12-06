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
      ${it.qty ? `<span class="shop-qty">${esc(it.qty)}</span>` : ''}</li>`;

  async function loadAll() {
    const [l, i, c] = await Promise.all([
      sb().from('shopping_lists').select('id,name,icon,position').order('position'),
      sb().from('shopping_items').select('*'),
      sb().from('shopping_categories').select('name,emoji,position').order('position'),
    ]);
    if (l.error || i.error) { status = 'Kunne ikke hente indkøbslisten.'; render(); return; }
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

  $('#addForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = $('#addInput');
    const name = input.value.trim().replace(/^\p{Ll}/u, (c) => c.toUpperCase());
    if (!name || !listId) return;
    input.value = '';
    input.blur();
    const key = name.toLowerCase();
    const existing = items.find((x) => x.list_id === listId && !x.checked && x.name.toLowerCase() === key);
    if (existing) { flash(existing.id); return; }
    const { data: known } = await sb().from('shopping_catalog').select('name,category,last_store,default_qty').eq('name_key', key).maybeSingle();
    const row = {
      id: crypto.randomUUID(), list_id: listId, name: (known && known.name) || name,
      qty: (known && known.default_qty) || '', category: (known && known.category) || 'Andet',
      store: (known && known.last_store) || null, urgent: false, checked: false,
      added_by: me ? me.displayName : null,
    };
    items.push(row);
    recent.set(row.id, Date.now());
    render();
    const { error } = await sb().from('shopping_items').insert(row);
    if (error) { items = items.filter((x) => x.id !== row.id); status = ''; render(); alertRow('Kunne ikke tilføje varen.'); }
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
  window.Auth.onReady((user) => {
    me = user;
    loadAll();
    sb().channel('dashboard-shopping')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'shopping_items' }, onChange)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'shopping_lists' }, onChange)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'shopping_categories' }, onChange)
      .subscribe((s) => { if (s === 'SUBSCRIBED') loadAll(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) loadAll(); });
    window.addEventListener('online', loadAll);
    setInterval(render, 60 * 1000); // så "købt i dag" forsvinder efter midnat
  });
})();
