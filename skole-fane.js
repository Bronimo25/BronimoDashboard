// 🎒 Skole-fanen: en kolonne pr. barn, beskeder og opslag (foldet sammen), forslag til godkendelse,
// pakkeliste og kommende datoer. Forslagene laves af Supabase-funktionen `skole` og ligger som
// rækker 'sug:…' i aula_data. Godkendte aftaler oprettes i kalenderen, opgaver i todo.
// Skema, komme-/gå-tider og hjælpere kommer fra skole.js (window.Skole).
(() => {
  'use strict';
  const { $, esc, LOCALE, sameDay, addDays, cap } = window.Dash;
  const sb = () => window.sb;
  const S = window.Skole;
  const CAL_KEY = 'bronimo.skole.kalender';
  const LIST_KEY = 'bronimo.todo.list';
  const open = new Set(); // udfoldede beskeder
  const busy = new Set(); // forslag, der er ved at blive gemt

  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const fromIso = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const today = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
  const shortDay = (s) => cap(fromIso(s).toLocaleDateString(LOCALE, { weekday: 'short', day: 'numeric', month: 'short' }));
  const hm = (d) => d.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
  const clock = (v) => (v ? String(v).slice(0, 5).replace(':', '.') : '');
  const kid = (name) => S.children().find((c) => S.first(c.name) === S.first(name));
  const color = (name) => { const c = kid(name); return c ? S.kidColor(c) : 'var(--p-boern)'; };
  const dot = (name) => `<span class="sf-dot" style="--c:${esc(color(name))}"></span>`;

  /* ---------- Forslag ---------- */
  const all = () => Object.entries(S.rows()).filter(([k]) => k.startsWith('sug:')).map(([key, data]) => ({ key, ...data }));
  const byDate = (a, b) => (a.date || '9999').localeCompare(b.date || '9999') || a.title.localeCompare(b.title);
  // Venter på svar. En opgave med overskredet frist bliver stående; en aftale, der er overstået, gør ikke.
  const pending = () => all().filter((s) => s.status === 'venter' && s.kind !== 'pak' && (s.kind === 'todo' || s.date >= iso(today()))).sort(byDate);

  async function update(key, patch) {
    const data = { ...S.rows()[key], ...patch };
    const { error } = await sb().from('aula_data').update({ data, updated_at: new Date().toISOString() }).eq('key', key);
    if (error) throw error;
    S.rows()[key] = data; S.render();
  }

  async function calWrite(body) {
    const { data, error } = await sb().functions.invoke('kalender', { method: 'POST', body });
    if (error) {
      let m = 'Kalenderen svarer ikke.';
      try { const j = await error.context.json(); if (j.error) m = j.error; } catch { /* ignorer */ }
      throw new Error(m);
    }
    if (window.Calendar && window.Calendar.reload) setTimeout(() => window.Calendar.reload(), 500);
    return data;
  }
  const calendars = () => (window.Calendar && window.Calendar.writable ? window.Calendar.writable() : []);
  function defaultCalendar() {
    const names = calendars(); const last = localStorage.getItem(CAL_KEY);
    if (names.includes(last)) return last;
    return names.find((n) => /børn/i.test(n)) || names.find((n) => /famil|fælles/i.test(n)) || '';
  }
  async function todoLists() {
    const { data, error } = await sb().from('todo_lists').select('id,name,emoji,kind,visible').order('position');
    if (error) throw error;
    return (data || []).filter((l) => l.kind === 'list');
  }

  const title = (s) => (s.child ? `${s.title} (${S.first(s.child)})` : s.title);
  function eventOf(f) {
    const allDay = !f.time;
    const start = allDay ? f.date : `${f.date}T${f.time}`;
    const end = !allDay && f.end_time > f.time ? `${f.date}T${f.end_time}` : undefined;
    return { title: f.title, start, end, allDay };
  }

  // Opretter i kalender eller todo og viser "Fortryd". f er forslaget, evt. rettet i arket.
  async function approve(key, f) {
    if (busy.has(key)) return false;
    busy.add(key);
    try {
      let undo; let where;
      if (f.kind === 'aftale') {
        const calendar = f.calendar;
        const r = await calWrite({ action: 'create', calendar, event: eventOf(f) });
        localStorage.setItem(CAL_KEY, calendar);
        where = `kalenderen ${calendar}`;
        undo = () => calWrite({ action: 'delete', calendar, uid: r.uid });
      } else {
        const lists = await todoLists();
        const l = lists.find((x) => x.id === f.list_id) || lists.find((x) => x.id === localStorage.getItem(LIST_KEY)) || lists.find((x) => x.visible) || lists[0];
        if (!l) throw new Error('Opret først en liste i todo-appen.');
        const me = window.Auth.user || {};
        const { data, error } = await sb().from('todo_items').insert({
          list_id: l.id, title: f.title, note: f.note || null, assignee: f.assignee || null, due: f.date || null,
          position: Date.now() / 1e10, created_by: me.displayName || null,
        }).select('id').single();
        if (error) throw error;
        where = `todo (${l.name})`;
        undo = async () => { const u = await sb().from('todo_items').delete().eq('id', data.id); if (u.error) throw u.error; };
      }
      await update(key, { status: 'godkendt', title: f.shown || f.title, date: f.date, time: f.time || '', end_time: f.end_time || '' });
      window.BronimoSheet.saved(async () => { await undo(); await update(key, { status: 'venter' }); }, `Lagt i ${where} ✓`);
      return true;
    } catch (e) {
      window.BronimoSheet.toast(`Kunne ikke gemme: ${e.message}`, 5000);
      return false;
    } finally { busy.delete(key); }
  }

  // Ét tryk på forslaget: aftaler går i den senest brugte kalender. Kendes ingen, åbnes arket.
  function quick(key) {
    const s = all().find((x) => x.key === key); if (!s) return;
    const calendar = defaultCalendar();
    if (s.kind === 'aftale' && !calendar) { edit(key); return; }
    approve(key, { ...s, shown: s.title, title: title(s), calendar });
  }

  async function edit(key) {
    const s = all().find((x) => x.key === key); if (!s) return;
    const isEvent = s.kind === 'aftale';
    let lists = [];
    if (!isEvent) { try { lists = await todoLists(); } catch { /* vises som fejl ved Tilføj */ } }
    const f = { ...s, title: title(s), calendar: defaultCalendar() || calendars()[0] || '', list_id: localStorage.getItem(LIST_KEY) || (lists[0] || {}).id, assignee: '' };
    const chips = (k, opts) => `<div class="chips">${opts.map(([v, label]) => `<button type="button" class="chip${f[k] === v ? ' active' : ''}" data-k="${k}" data-v="${esc(v)}">${esc(label)}</button>`).join('')}</div>`;
    window.Dash.detail(isEvent ? '📅 Læg i kalenderen' : '✅ Læg i todo', `<div class="sf-form">
      <label>Titel<input type="text" id="sfTitle" value="${esc(f.title)}" maxlength="200" autocomplete="off"></label>
      <div class="sf-row"><label>${isEvent ? 'Dato' : 'Frist'}<input type="date" id="sfDate"${isEvent ? '' : ' data-optional'} value="${esc(f.date)}"></label>
      ${isEvent ? `<label>Fra<input type="time" id="sfTime" value="${esc(f.time)}"></label><label>Til<input type="time" id="sfEnd" value="${esc(f.end_time)}"></label>` : ''}</div>
      ${isEvent ? `<div class="td-lbl">Kalender</div>${chips('calendar', calendars().map((n) => [n, n]))}`
        : `<div class="td-lbl">Liste</div>${chips('list_id', lists.map((l) => [l.id, `${l.emoji} ${l.name}`]))}
           <div class="td-lbl">Ansvarlig</div>${chips('assignee', [['', '👪 Fælles'], ['Rune', 'Rune'], ['Lærke', 'Lærke']])}`}
      ${s.note ? `<p class="sk-meta">${esc(s.note)}</p>` : ''}
      <p class="sk-meta">Fra ${esc(s.from || 'Aula')}: ${esc(s.source || '')}</p>
      <div class="sf-actions"><button type="button" class="add-btn wide" id="sfAdd">Tilføj</button></div></div>`);
    $('#detailBody .sf-form').addEventListener('click', async (e) => {
      const c = e.target.closest('[data-k]');
      if (c) {
        f[c.dataset.k] = c.dataset.v;
        c.parentElement.querySelectorAll('.chip').forEach((x) => x.classList.toggle('active', x === c));
        return;
      }
      if (!e.target.closest('#sfAdd')) return;
      f.title = $('#sfTitle').value.trim(); f.date = $('#sfDate').value;
      f.time = isEvent ? $('#sfTime').value : ''; f.end_time = isEvent ? $('#sfEnd').value : '';
      if (!f.title || (isEvent && (!f.date || !f.calendar))) { window.BronimoSheet.toast(isEvent ? 'Udfyld titel, dato og kalender' : 'Udfyld titlen'); return; }
      if (await approve(key, f)) $('#detail').close();
    });
  }

  async function dismiss(key) {
    try {
      await update(key, { status: 'afvist' });
      window.BronimoSheet.saved(() => update(key, { status: 'venter' }), 'Fjernet');
    } catch (e) { window.BronimoSheet.toast(`Kunne ikke gemme: ${e.message}`, 5000); }
  }

  const when = (s) => (s.date ? `${s.kind === 'todo' ? 'senest ' : ''}${shortDay(s.date)}${s.time ? ` ${clock(s.time)}` : ''}` : '');
  const sugCard = (s) => `<div class="sf-box sf-sug">
      <b>${esc(s.title)}</b>
      <div class="sf-meta">${s.child ? `${dot(s.child)}${esc(S.first(s.child))} · ` : ''}${esc([when(s), s.source].filter(Boolean).join(' · '))}</div>
      <div class="sf-acts">
        <button type="button" class="sf-yes" data-sug="ok" data-key="${esc(s.key)}">${s.kind === 'aftale' ? '📅 I kalender' : '✅ Som todo'}</button>
        <button type="button" class="sf-btn" data-sug="edit" data-key="${esc(s.key)}">Ret</button>
        <button type="button" class="sf-btn sf-no" data-sug="no" data-key="${esc(s.key)}" aria-label="Afvis">✕</button>
      </div></div>`;

  // Vises øverst i Skole-kortet på Hjem (skole.js)
  function homeHtml() {
    const list = pending(); if (!list.length) return '';
    return `<div class="sf-home">${list.slice(0, 2).map(sugCard).join('')}${list.length > 2 ? `<button type="button" class="sf-more" data-sug="all">+ ${list.length - 2} forslag mere</button>` : ''}</div>`;
  }

  function click(e) {
    const p = e.target.closest('[data-pack]');
    if (p) { togglePack(p.dataset.pack); return true; }
    const b = e.target.closest('[data-sug]'); if (!b) return false;
    const { sug, key } = b.dataset;
    if (sug === 'all') window.Dash.showTab('skole');
    else if (sug === 'ok') quick(key);
    else if (sug === 'edit') edit(key);
    else dismiss(key);
    return true;
  }

  async function togglePack(key) {
    try { await update(key, { done: !S.rows()[key].done }); } catch (e) { window.BronimoSheet.toast(`Kunne ikke gemme: ${e.message}`, 5000); }
  }

  /* ---------- Sygemelding og fravær ---------- */
  // Rækker 'absence:<barn>:<tid>' i aula_data, som Pi'en sender til Aula og svarer på i samme række
  const absences = (c) => Object.entries(S.rows()).filter(([k]) => k.startsWith(`absence:${c.id}:`))
    .map(([key, data]) => ({ key, ...data })).sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const range = (a) => (a.from === a.to ? shortDay(a.from).toLowerCase() : `${shortDay(a.from).toLowerCase()} – ${shortDay(a.to).toLowerCase()}`);
  function absenceHtml(c) {
    const t = iso(today());
    const list = absences(c);
    const day = (a) => iso(new Date(a.at));
    const health = list.filter((a) => a.kind !== 'vacation' && a.state === 'done' && day(a) === t).pop();
    const sick = !!health && health.kind === 'sick';
    const waiting = list.filter((a) => !a.state || a.state === 'sending');
    const lines = [];
    if (sick) lines.push('<div class="sf-abs-on">🤒 Meldt syg i dag</div>');
    for (const a of list) {
      if (a.kind === 'vacation' && a.state === 'done' && a.to >= t) lines.push(`<div class="sf-abs-on">📅 Fravær meldt ${esc(range(a))}</div>`);
      if (a.state === 'error') lines.push(`<div class="sf-abs-err"><span>⚠️ ${esc(a.error)}</span><button type="button" class="sf-btn" data-abs="clear" data-key="${esc(a.key)}">OK</button></div>`);
    }
    for (const a of waiting) {
      const late = !a.state && Date.now() - Date.parse(a.at) > 60000;
      lines.push(late ? `<div class="sf-abs-err"><span>⚠️ Pi'en svarer ikke.</span><button type="button" class="sf-btn" data-abs="clear" data-key="${esc(a.key)}">Annullér</button></div>`
        : '<div class="sf-meta"><i class="spin"></i> Sender til Aula…</div>');
    }
    const off = waiting.length ? ' disabled' : '';
    return `<div class="sf-abs">${lines.join('')}<div class="sf-acts">
      <button type="button" class="sf-btn" data-abs="${sick ? 'unsick' : 'sick'}" data-child="${esc(c.id)}"${off}>${sick ? '🙂 Meld rask' : '🤒 Meld syg'}</button>
      <button type="button" class="sf-btn" data-abs="vacation" data-child="${esc(c.id)}"${off}>📅 Meld fravær</button></div></div>`;
  }
  async function sendAbsence(row) {
    const at = new Date().toISOString();
    const key = `absence:${row.child}:${Date.now()}`;
    const data = { ...row, at };
    const { error } = await sb().from('aula_data').insert({ key, data, updated_at: at });
    if (error) { window.BronimoSheet.toast(`Kunne ikke sende: ${error.message}`, 5000); return false; }
    S.rows()[key] = data; S.render();
    setTimeout(render, 65000); // viser "Pi'en svarer ikke", hvis intet er sket
    return true;
  }
  // Altid et ark med en bekræft-knap: meldingen går direkte til institutionen
  function absenceSheet(kind, childId) {
    const c = S.children().find((x) => String(x.id) === childId); if (!c) return;
    const name = S.first(c.name);
    const t = iso(today());
    const head = { sick: `🤒 Meld ${name} syg`, unsick: `🙂 Meld ${name} rask`, vacation: `📅 Meld fravær for ${name}` }[kind];
    const body = kind === 'vacation'
      ? `<div class="sf-row"><label>Første dag<input type="date" id="sfFrom" min="${t}" value="${t}"></label><label>Sidste dag<input type="date" id="sfTo" min="${t}" value="${t}"></label></div>
         <label>Besked til institutionen (valgfri)<input type="text" id="sfNote" maxlength="250" autocomplete="off"></label>
         <p class="sk-meta">Sendes til ${esc(c.institution_name || 'institutionen')}. Skal det ændres eller trækkes tilbage, sker det i Aula-appen.</p>`
      : `<p class="sf-confirm">${kind === 'sick' ? `${esc(name)} meldes syg <b>i dag</b>.` : `Sygemeldingen for ${esc(name)} trækkes tilbage.`} ${esc(c.institution_name || 'Institutionen')} får besked med det samme.</p>`;
    window.Dash.detail(esc(head), `<div class="sf-form">${body}<div class="sf-actions"><button type="button" class="add-btn wide" id="sfSend">${kind === 'vacation' ? 'Meld fravær' : kind === 'sick' ? 'Meld syg' : 'Meld rask'}</button></div></div>`);
    const btn = $('#sfSend');
    btn.addEventListener('click', async () => {
      const row = { kind, child: c.id };
      if (kind === 'vacation') {
        Object.assign(row, { from: $('#sfFrom').value, to: $('#sfTo').value, comment: $('#sfNote').value.trim() });
        if (!row.from || !row.to || row.from < iso(today()) || row.to < row.from) { window.BronimoSheet.toast('Tjek datoerne: fra i dag og frem, og sidste dag efter første'); return; }
      }
      btn.disabled = true;
      if (await sendAbsence(row)) $('#detail').close(); else btn.disabled = false;
    });
  }
  async function absenceClick(b) {
    const { abs, key, child } = b.dataset;
    if (abs !== 'clear') { absenceSheet(abs, child); return; }
    const { error } = await sb().from('aula_data').delete().eq('key', key);
    if (error) { window.BronimoSheet.toast(`Kunne ikke fjerne: ${error.message}`, 5000); return; }
    delete S.rows()[key]; S.render();
  }

  /* ---------- Børnenes kolonner ---------- */
  function dayInfo(c, evs, d) {
    const pl = S.plan(c, d);
    const lessons = evs.filter((e) => e.lesson && sameDay(e.start, d) && !/bortfald|aflyst/i.test(e.title));
    const ov = sameDay(d, today()) ? S.overview(c) : null;
    const exit = (ov && ov.exit_time) || (pl && pl.exit_time);
    const by = (ov && ov.exit_with) || (pl && pl.exit_with);
    const span = lessons.length ? `${hm(lessons[0].start)}–${hm(new Date(Math.max(...lessons.map((e) => e.end))))}`
      : pl && pl.entry_time && pl.exit_time ? `${clock(pl.entry_time)}–${clock(pl.exit_time)}` : '';
    const notes = [...evs.filter((e) => !e.lesson && sameDay(e.start, d)).map((e) => e.title), pl && pl.comment].filter(Boolean);
    return { vacation: !!(pl && pl.is_on_vacation), span, exit: clock(exit), by: by || '', sub: lessons.some((e) => e.sub), notes };
  }
  function kidColumn(c, i) {
    const evs = S.events(c); const focus = S.focusDay(c, evs); const f = dayInfo(c, evs, focus);
    const who = f.vacation ? '' : f.exit || f.by ? `Hentes${f.exit ? ` kl. ${f.exit}` : ''}${f.by ? ` af ${f.by}` : ''}` : '';
    const monday = addDays(focus, -((focus.getDay() + 6) % 7));
    let week = '';
    for (let n = 0; n < 5; n++) {
      const d = addDays(monday, n); const x = dayInfo(c, evs, d);
      const note = [[x.by, x.exit].filter(Boolean).join(' '), ...x.notes].filter(Boolean).join(' · ');
      week += `<div class="sf-box sf-day${sameDay(d, today()) ? ' now' : ''}"><b>${esc(cap(d.toLocaleDateString(LOCALE, { weekday: 'long' })))}</b><span>${esc(x.vacation ? 'Fri' : x.span || '–')}</span><em>${esc(note)}</em></div>`;
    }
    const extra = [...(f.sub ? ['Vikar'] : []), ...f.notes];
    return `<section class="card sf-kid" style="--c:${esc(S.kidColor(c))}">
      <div class="sf-head"><h2>${esc(S.first(c.name))}</h2><span class="sf-sub">${esc(c.institution_name || '')}</span></div>
      <div class="sf-scroll">
        <button type="button" class="sf-box sf-hero" data-kid="${i}">
          <span class="sf-when">${esc(S.dayName(focus))}</span>
          <span class="sf-time">${esc(f.vacation ? 'Fri' : f.span.replace('–', ' – ') || '–')}</span>
          ${who ? `<span class="sf-who">${esc(who)}</span>` : ''}
          ${extra.length ? `<span class="sf-meta">${esc(extra.join(' · '))}</span>` : ''}
        </button>
        ${absenceHtml(c)}
        <div class="sf-h3">Ugen</div>${week}
      </div></section>`;
  }

  /* ---------- Beskeder og opslag ---------- */
  function items() {
    const rows = S.rows();
    if (!Array.isArray(rows.threads)) { // Pi'en henter endnu kun emner på ulæste beskeder
      return (rows.messages || []).map((m) => ({ id: `t${m.thread_id}`, type: 'Besked', title: m.is_sensitive ? 'Følsom besked' : m.subject, date: m.last_updated, unread: true, children: (m.regarding_children || []).map((k) => k.display_name), from: '', body: [] }));
    }
    const threads = rows.threads.map((t) => ({
      id: `t${t.id}`, thread: t.id, type: 'Besked', title: t.subject, date: t.date, unread: t.unread, children: t.children || [], sensitive: t.sensitive,
      from: ((t.messages || []).slice(-1)[0] || {}).sender || '',
      body: (t.messages || []).map((m) => ({ head: t.messages.length > 1 ? m.sender : '', text: m.text, files: m.attachments })),
    }));
    const posts = (rows.posts || []).map((p) => ({ id: `p${p.id}`, type: 'Opslag', title: p.title, date: p.date, children: p.children || [], from: p.author || p.institution, body: [{ text: p.text, files: p.attachments }] }));
    return [...threads, ...posts].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  }
  function stamp(v) {
    if (!v) return '';
    const d = new Date(v);
    if (sameDay(d, today())) return `i dag ${hm(d)}`;
    if (sameDay(d, addDays(today(), -1))) return 'i går';
    return d.toLocaleDateString(LOCALE, { weekday: 'short', day: 'numeric', month: 'short' });
  }
  // "Markér som læst": Pi'en udfører det i Aula og sletter anmodningen (rækken read:<tråd>)
  function readButton(m) {
    if (!m.thread || !m.unread || m.sensitive) return '';
    const r = S.rows()[`read:${m.thread}`];
    const age = r ? Date.now() - Date.parse(r.at) : 0;
    const note = r && r.error ? r.error : r && age > 60000 ? "Pi'en svarer ikke." : '';
    if (r && !note) return '<div class="sf-meta sf-read"><i class="spin"></i> Markerer som læst…</div>';
    return `<div class="sf-read">${note ? `<span class="sf-meta">⚠️ ${esc(note)}</span>` : ''}<button type="button" class="sf-btn" data-read="${esc(m.thread)}">✓ Markér som læst</button></div>`;
  }
  async function markRead(thread) {
    const key = `read:${thread}`;
    const data = { at: new Date().toISOString() };
    const { error } = await sb().from('aula_data').upsert({ key, data, updated_at: data.at });
    if (error) { window.BronimoSheet.toast(`Kunne ikke gemme: ${error.message}`, 5000); return; }
    S.rows()[key] = data; render();
    setTimeout(render, 65000); // viser "Pi'en svarer ikke", hvis intet er sket
  }

  // Åbnede opslag gemmes i aula_data, så de er tonet ned på alle skærme. Intet sendes til Aula
  const openedPosts = () => (Array.isArray(S.rows().posts_opened) ? S.rows().posts_opened : []);
  async function seePost(id) {
    if (!id.startsWith('p') || openedPosts().includes(id)) return;
    const data = [...openedPosts(), id].slice(-200);
    S.rows().posts_opened = data;
    const { error } = await sb().from('aula_data').upsert({ key: 'posts_opened', data, updated_at: new Date().toISOString() });
    if (error) console.warn('Kunne ikke huske det åbnede opslag:', error.message);
  }
  function messageCard(m) {
    const isOpen = open.has(m.id);
    // Læste beskeder tones ned. Aula siger ikke, om et opslag er læst, så vi husker selv, hvilke der er
    // åbnet. Uåbnede opslag tones ned efter en uge
    const read = m.type === 'Opslag' ? openedPosts().includes(m.id) || Date.now() - Date.parse(m.date) > 7 * 86400000 : !m.unread;
    let body = '';
    if (isOpen) {
      const parts = m.body.filter((b) => b.text || b.files).map((b) => `<div class="sf-part">${b.head ? `<b>${esc(b.head)}</b>` : ''}${esc(b.text || '')}${b.files ? `<div class="sf-meta">📎 ${b.files} vedhæftet (se i Aula)</div>` : ''}</div>`).join('');
      body = `<div class="sf-body">${parts || `<span class="sf-meta">${m.sensitive ? 'Følsomme beskeder læses i Aula-appen.' : 'Læs beskeden i Aula-appen.'}</span>`}${readButton(m)}</div>`;
    }
    return `<div class="sf-box sf-msg${isOpen ? ' open' : ''}${read ? ' read' : ''}">
      <button type="button" class="sf-mt" data-msg="${esc(m.id)}" aria-expanded="${isOpen}">${m.children.map(dot).join('')}<b>${esc(m.title || '(uden emne)')}</b>${m.unread ? '<span class="sf-new">ny</span>' : ''}<span class="sf-chev">${isOpen ? '▴' : '▾'}</span></button>
      <div class="sf-meta">${esc([m.type, m.from, stamp(m.date)].filter(Boolean).join(' · '))}</div>${body}</div>`;
  }

  /* ---------- Huskelisten (pakkeliste) ---------- */
  // Tingene til den næste dag, der har nogen: i morgen eller senere, ellers i dag
  function packHtml() {
    const t = iso(today());
    const tomorrow = iso(addDays(today(), 1));
    const packs = all().filter((s) => s.kind === 'pak' && s.status !== 'afvist' && s.date >= t).sort(byDate);
    const packDay = (packs.find((p) => p.date >= tomorrow) || packs[0] || {}).date;
    if (!packDay) return '';
    const day = packDay === t ? 'i dag' : packDay === tomorrow ? 'i morgen' : shortDay(packDay).toLowerCase();
    return `<div class="sf-h3">🎒 Pak til ${esc(day)}</div><div class="sf-box">${packs.filter((p) => p.date === packDay).map((p) => `<button type="button" class="sf-check${p.done ? ' on' : ''}" data-pack="${esc(p.key)}" aria-pressed="${!!p.done}"><i>${p.done ? '✓' : ''}</i><span>${esc(p.title)}</span>${p.child ? dot(p.child) : ''}</button>`).join('')}</div>`;
  }
  // Nederst i Skole-kortet på Hjem (skole.js)
  const homePackHtml = () => { const h = packHtml(); return h ? `<div class="sf-home-pack">${h}</div>` : ''; };

  /* ---------- Højre kolonne: forslag, huskeliste, kommende ---------- */
  function sideColumn() {
    const list = pending();
    const t = iso(today());
    const upcoming = all().filter((s) => s.kind === 'aftale' && s.status !== 'afvist' && s.date >= t)
      .map((s) => ({ date: s.date, who: s.child ? S.first(s.child) : 'Begge', title: s.title }));
    for (const c of S.children()) {
      for (const e of S.events(c)) if (!e.lesson && iso(e.start) >= t) upcoming.push({ date: iso(e.start), who: S.first(c.name), title: e.title });
    }
    upcoming.sort((a, b) => a.date.localeCompare(b.date));
    return `<section class="card sf-side">
      <div class="sf-head"><h2>✨ Forslag</h2>${list.length ? `<span class="sf-pill">${list.length} venter</span>` : ''}</div>
      <div class="sf-scroll">
        ${list.map(sugCard).join('') || '<div class="cal-empty">Ingen forslag lige nu.</div>'}
        ${packHtml()}
        ${upcoming.length ? `<div class="sf-h3">🗓️ Kommende</div>${upcoming.slice(0, 6).map((u) => `<div class="sf-box sf-day"><b>${esc(shortDay(u.date))}</b><span>${esc(u.who)}</span><em>${esc(u.title)}</em></div>`).join('')}` : ''}
      </div></section>`;
  }

  function render() {
    const el = $('#skoleTab'); if (!el) return;
    const tops = [...el.querySelectorAll('.sf-scroll')].map((x) => x.scrollTop);
    const kids = S.children(); const st = S.rows().status || {};
    if (!kids.length) {
      el.innerHTML = `<section class="card"><div class="cal-empty">Der er ingen Aula-data endnu.</div>${st.needs_mitid ? '<button type="button" class="sk-warn" id="aulaWarn">⚠️ Aula skal godkendes med MitID igen. <b>Tryk her for at logge ind.</b></button>' : ''}</section>`;
      return;
    }
    const msgs = items(); const unread = msgs.filter((m) => m.unread).length;
    el.innerHTML = kids.map(kidColumn).join('')
      + `<section class="card sf-msgs"><div class="sf-head"><h2>✉️ Beskeder og opslag</h2>${unread ? `<span class="sf-pill">${unread} ${unread === 1 ? 'ny' : 'nye'}</span>` : ''}</div>
        <div class="sf-scroll">${st.needs_mitid ? '<button type="button" class="sk-warn" id="aulaWarn">⚠️ Aula skal godkendes med MitID igen. <b>Tryk her for at logge ind.</b></button>' : ''}${msgs.map(messageCard).join('') || '<div class="cal-empty">Ingen beskeder.</div>'}</div></section>`
      + sideColumn();
    el.querySelectorAll('.sf-scroll').forEach((x, i) => { x.scrollTop = tops[i] || 0; });
  }

  $('#skoleTab').addEventListener('click', async (e) => {
    if (click(e)) return;
    const a = e.target.closest('[data-abs]');
    if (a) { absenceClick(a); return; }
    const r = e.target.closest('[data-read]');
    if (r) { markRead(r.dataset.read); return; }
    const m = e.target.closest('[data-msg]');
    if (m) { const id = m.dataset.msg; if (!open.delete(id)) { open.add(id); seePost(id); } render(); return; }
    const k = e.target.closest('[data-kid]'); if (k) S.kidDetail(+k.dataset.kid);
  });
  // Fuld beskedtekst må ikke blive stående på køkkenskærmen, når man går væk fra fanen
  document.addEventListener('dash:tab', (e) => { if (e.detail !== 'skole') open.clear(); render(); });
  document.addEventListener('skole:render', render);

  window.SkoleFane = { homeHtml, homePackHtml, click, show: (id) => { if (id) { open.add(id); seePost(id); } window.Dash.showTab('skole'); } };
  // skole.js kan have hentet data, før denne fil var indlæst: tegn kortet igen, så forslagene kommer med
  S.render();
})();
