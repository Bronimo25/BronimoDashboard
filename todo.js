// ☑️ Todo på Hjem: åbne opgaver fra todo-appen (todo.bronimo.dk) i de lister, der er slået til,
// plus månedens opgaver fra årshjulet. En note står som én grå linje under opgaven.
// Tryk på cirklen = klaret, tryk på teksten = læs hele noten og ret, ＋ = ny.
// Tabeller: todo_lists, todo_sections, todo_items (+ aarshjul_tasks/aarshjul_done). Live via Realtime.
(() => {
  'use strict';
  const { $, esc } = window.Dash;
  const sb = () => window.sb;
  const ORDER = ['Rune', 'Lærke', 'Filippa', 'William'];
  // Gentagelse og smart skrivning: todo-logic.js, samme fil som i todo-appen
  const { MONTHS, iso, fromIso, today0, nextDue, repeatPatch, parse } = window.TodoLogic;
  const REPEATS = [['daily', 'Dagligt', 'dag'], ['weekly', 'Ugentligt', 'uge'], ['monthly', 'Månedligt', 'måned'], ['yearly', 'Årligt', 'år']];
  const repeatTxt = (rep, n) => { const r = REPEATS.find((x) => x[0] === rep); return !r ? '' : n > 1 ? `hver ${n}. ${r[2]}` : r[1].toLowerCase(); };
  const DAYS = ['søn', 'man', 'tir', 'ons', 'tor', 'fre', 'lør'];
  const card = $('#todoCard'); if (!card) return;

  let lists = []; let sections = []; let items = []; let people = []; let aarTasks = []; let aarDone = [];
  let me = null; let ready = false; let status = 'Henter todo…';
  const justDone = new Set();

  /* ---------- Datoer ---------- */
  const plus = (n) => { const d = today0(); d.setDate(d.getDate() + n); return iso(d); };
  const todayIso = () => iso(new Date());
  window.Todo = {
    nextDue, // bruges også af stemmeassistenten
    // Åbne opgaver med frist på en dato, fra de lister der vises på Hjem (I morgen-kortet)
    dueOn(date) {
      const ids = new Set(lists.filter((l) => l.visible && l.kind === 'list').map((l) => l.id));
      return items.filter((i) => ids.has(i.list_id) && !i.done_at && i.due === date).sort(sortIt);
    },
  };
  function dueTxt(due) {
    const diff = Math.round((fromIso(due) - today0()) / 86400000); const d = fromIso(due);
    const text = diff === 0 ? 'i dag' : diff === 1 ? 'i morgen' : diff === -1 ? 'i går' : diff < 0 ? `${-diff} dage` : diff < 7 ? DAYS[d.getDay()] : `${d.getDate()}/${d.getMonth() + 1}`;
    return { text, cls: diff < 0 ? 'late' : diff === 0 ? 'today' : '' };
  }

  /* ---------- Personer ---------- */
  const person = (n) => people.find((p) => p.name === n);
  const avatar = (n) => (n
    ? `<span class="td-av" style="background:${esc(window.People.color(n, (person(n) || {}).color || '#b4bbc8'))}" title="${esc(n)}">${esc(n.slice(0, 1))}</span>`
    : '<span class="td-av all" title="Fælles">👪</span>');

  /* ---------- Årshjulet ---------- */
  const occursIn = (t, y) => (t.years_interval === 0 ? y === t.start_year : y >= t.start_year && (y - t.start_year) % (t.years_interval || 1) === 0);
  function aarItems() {
    const now = new Date(); const out = [];
    for (let back = 2; back >= 0; back--) {
      const d = new Date(now.getFullYear(), now.getMonth() - back, 1); const y = d.getFullYear(); const m = d.getMonth() + 1;
      for (const t of aarTasks) {
        if (!t.active || !(t.months || []).includes(m) || !occursIn(t, y)) continue;
        const dn = aarDone.find((x) => x.task_id === t.id && x.year === y && x.month === m);
        if (back > 0 && (dn || (t.created_at && new Date(t.created_at) >= new Date(y, m, 1)))) continue;
        out.push({ id: `aar:${t.id}:${y}:${m}`, aar: true, late: back > 0, month: m, title: `${t.emoji || ''} ${t.title}`.trim(), note: t.note, assignee: t.assignee || null, done_at: dn ? dn.created_at : null });
      }
    }
    return out;
  }

  /* ---------- Data ---------- */
  async function load() {
    window.Dash.cardStatus('todo', 'loading');
    const [l, s, i, k, at, ad] = await Promise.all([
      sb().from('todo_lists').select('*').order('position').order('created_at'),
      sb().from('todo_sections').select('*').order('position'),
      sb().from('todo_items').select('*').or(`done_at.is.null,done_at.gt.${new Date(Date.now() - 60000).toISOString()}`).order('position'),
      sb().from('chores_kids').select('name,color,position').order('position'),
      sb().from('aarshjul_tasks').select('*').order('position'),
      sb().from('aarshjul_done').select('*'),
    ]);
    if (l.error || i.error) {
      const msg = (l.error || i.error).message;
      status = /exist|schema cache|relation/i.test(msg) ? 'Todo er ikke sat op i databasen endnu.' : 'Kunne ikke hente todo.';
      window.Dash.cardStatus('todo', 'error', status, load); render(); return;
    }
    lists = l.data; sections = s.data || []; items = i.data; aarTasks = at.data || []; aarDone = ad.data || [];
    people = (k.data || []).sort((a, b) => ((ORDER.indexOf(a.name) + 1 || 99) - (ORDER.indexOf(b.name) + 1 || 99)) || a.position - b.position);
    ready = true; status = '';
    window.Dash.cardStatus('todo', 'ok');
    render();
  }
  let timer = null;
  const reload = () => { clearTimeout(timer); timer = setTimeout(load, 400); };

  /* ---------- Visning ---------- */
  const sortIt = (a, b) => (a.due && b.due ? a.due.localeCompare(b.due) : a.due ? -1 : b.due ? 1 : 0) || a.position - b.position;
  function row(it) {
    const done = !!it.done_at;
    const d = !done && !it.aar && it.due ? dueTxt(it.due) : null;
    const sub = it.aar && it.late ? `<span class="td-sub">fra ${MONTHS[it.month - 1]}</span>` : it.repeat ? '<span class="td-sub">🔁</span>' : '';
    const note = (it.note || '').trim();
    return `<div class="td-item${done ? ' done' : ''}" data-id="${esc(it.id)}">
      <button type="button" class="td-cb" data-act="check" aria-label="Klaret"></button>
      <button type="button" class="td-t" data-act="edit">${esc(it.title)}${sub}${note ? `<span class="td-note">${esc(note)}</span>` : ''}</button>
      ${d ? `<span class="td-due ${d.cls}">${esc(d.text)}</span>` : ''}${avatar(it.assignee)}</div>`;
  }
  // Hver sektion er ét gråt kort, som i Indkøb (.ls-sec i styles.css)
  const secHtml = (title, its, cls = '') => `<div class="ls-sec"><div class="td-sec${cls}">${title}</div>${its.map(row).join('')}</div>`;
  function render() {
    const el = $('#todo');
    if (!ready) { el.innerHTML = `<div class="cal-empty">${esc(status)}</div>`; return; }
    const shown = lists.filter((l) => l.visible && l.kind !== 'template');
    const ids = new Set(shown.filter((l) => l.kind === 'list').map((l) => l.id));
    const open = items.filter((i) => ids.has(i.list_id) && (!i.done_at || justDone.has(i.id)));
    const aarOn = shown.some((l) => l.kind === 'aarshjul');
    const aar = aarOn ? aarItems() : [];
    const t = todayIso();
    const late = [...open.filter((i) => i.due && i.due < t), ...aar.filter((i) => i.late)];
    const now = open.filter((i) => i.due === t);
    const used = new Set([...late, ...now].map((i) => i.id));
    let html = '';
    if (late.length) html += secHtml('Forsinket', late, ' late');
    if (now.length) html += secHtml('I dag', now.sort(sortIt));
    for (const l of shown) {
      const rest = l.kind === 'aarshjul'
        ? aar.filter((i) => !i.late && (!i.done_at || justDone.has(i.id)))
        : open.filter((i) => i.list_id === l.id && !used.has(i.id)).sort((a, b) => secPos(a) - secPos(b) || sortIt(a, b));
      if (!rest.length) continue;
      html += secHtml(`${esc(l.emoji)} ${esc(l.name)}${l.kind === 'aarshjul' ? ` · ${MONTHS[new Date().getMonth()]}` : ''}`, rest);
    }
    el.innerHTML = html || '<div class="cal-empty">Intet på listerne 🎉<br>Tryk ＋ for at tilføje.</div>';
    document.dispatchEvent(new CustomEvent('imorgen:render')); // opgaver med frist i morgen (imorgen.js)
  }
  const secPos = (it) => { const s = sections.find((x) => x.id === it.section_id); return s ? s.position + 1 : 0; };

  /* ---------- Afkrydsning ---------- */
  async function check(id) {
    const by = me && me.displayName;
    if (id.startsWith('aar:')) {
      const [, taskId, y, m] = id.split(':');
      const ex = aarDone.find((d) => d.task_id === taskId && d.year === +y && d.month === +m);
      if (ex) aarDone = aarDone.filter((d) => d !== ex);
      else { aarDone.push({ task_id: taskId, year: +y, month: +m, done_by: by, created_at: new Date().toISOString() }); hold(id); }
      render();
      const r = ex ? await sb().from('aarshjul_done').delete().eq('task_id', taskId).eq('year', +y).eq('month', +m)
        : await sb().from('aarshjul_done').insert({ task_id: taskId, year: +y, month: +m, done_by: by });
      if (r.error) reload();
      return;
    }
    const it = items.find((i) => i.id === id); if (!it) return;
    let patch;
    if (it.done_at) patch = { done_at: null, done_by: null };
    else if (it.repeat) patch = { ...repeatPatch(it), done_by: by };
    else { patch = { done_at: new Date().toISOString(), done_by: by }; hold(id); }
    Object.assign(it, patch); render();
    const { error } = await sb().from('todo_items').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id);
    if (error) reload();
  }
  // Det afkrydsede bliver stående et øjeblik (overstreget), så man kan fortryde
  function hold(id) { justDone.add(id); setTimeout(() => { justDone.delete(id); render(); }, 4000); }

  /* ---------- Tilføj / ret ---------- */
  const dlg = $('#todoDialog');
  // Notefeltet laves her, så det også er der, når skærmen har en ældre index.html i cachen
  const noteEl = document.createElement('textarea');
  noteEl.id = 'todoNote'; noteEl.className = 'td-note-in'; noteEl.rows = 1; noteEl.setAttribute('aria-label', 'Note');
  $('#todoText').after(noteEl);
  const fitNote = () => { noteEl.style.height = 'auto'; noteEl.style.height = `${noteEl.scrollHeight + noteEl.offsetHeight - noteEl.clientHeight}px`; }; // hele noten kan læses
  noteEl.addEventListener('input', fitNote);
  let edit = null; // { id?, title, note, assignee, due, list_id, section_id, aar }
  const plainLists = () => lists.filter((l) => l.kind === 'list');
  function openEditor(id) {
    if (id && id.startsWith('aar:')) {
      const t = aarTasks.find((x) => x.id === id.split(':')[1]); if (!t) return;
      edit = { aar: t.id, title: `${t.emoji || ''} ${t.title}`.trim(), note: t.note, assignee: t.assignee || null };
    } else if (id) {
      const it = items.find((i) => i.id === id); if (!it) return;
      edit = { id, title: it.title, note: it.note, assignee: it.assignee, due: it.due, list_id: it.list_id, section_id: it.section_id, repeat: it.repeat, repeat_every: it.repeat_every };
    } else {
      const last = localStorage.getItem('bronimo.todo.list');
      const l = plainLists().find((x) => x.id === last) || plainLists().find((x) => x.visible) || plainLists()[0];
      if (!l) { status = 'Opret først en liste i todo-appen.'; render(); return; }
      edit = { title: '', note: null, assignee: null, due: null, list_id: l.id, section_id: null, repeat: null, repeat_every: 1 };
    }
    $('#todoDlgTitle').textContent = edit.aar ? '📆 Årshjulsopgave' : edit.id ? '✏️ Ret opgave' : '📋 Ny opgave';
    $('#todoText').value = edit.title; $('#todoText').disabled = !!edit.aar;
    // Årshjulets note kan læses her, men rettes under Årshjul
    noteEl.value = edit.note || ''; noteEl.readOnly = !!edit.aar; noteEl.hidden = !!edit.aar && !edit.note;
    noteEl.placeholder = 'Note, fx hvor tingene ligger';
    $('#todoDel').hidden = !edit.id; $('#todoDel').textContent = 'Slet'; delete $('#todoDel').dataset.sure;
    // Luk = gem (fælles regel): en eksisterende opgave gemmes, når dialogen lukkes. En ny kræver "Tilføj" (eller Enter).
    $('#todoSave').hidden = !!(edit.id || edit.aar);
    edit.orig = edit.aar ? { assignee: edit.assignee } : edit.id ? { title: edit.title, note: edit.note, assignee: edit.assignee, due: edit.due, list_id: edit.list_id, section_id: edit.section_id, repeat: edit.repeat, repeat_every: edit.repeat_every } : null;
    drawEditor(); hint();
    dlg.showModal(); fitNote();
    if (!edit.id && !edit.aar) setTimeout(() => $('#todoText').focus(), 50);
  }
  function chips(key, opts) {
    return opts.map(([v, label]) => `<button type="button" class="chip${(edit[key] ?? '') === (v ?? '') ? ' active' : ''}" data-k="${key}" data-v="${esc(v ?? '')}">${label}</button>`).join('');
  }
  function drawEditor() {
    const who = chips('assignee', [[null, '👪 Fælles'], ...people.map((p) => [p.name, `<span class="td-dot" style="background:${esc(window.People.color(p.name, p.color))}"></span>${esc(p.name)}`])]);
    let html = `<div class="td-lbl">Ansvarlig</div><div class="chips">${who}</div>`;
    if (!edit.aar) {
      const sat = (() => { const d = today0(); d.setDate(d.getDate() + ((6 - d.getDay() + 7) % 7 || 7)); return iso(d); })();
      const dueOpts = [[null, 'Ingen dato'], [plus(0), 'I dag'], [plus(1), 'I morgen'], [sat, 'Lørdag'], [plus(7), 'Om en uge']];
      if (edit.due && !dueOpts.some(([v]) => v === edit.due)) dueOpts.push([edit.due, dueTxt(edit.due).text]);
      html += `<div class="td-lbl">Hvornår</div><div class="chips">${chips('due', dueOpts)}</div>`;
      html += `<div class="td-lbl">Gentag</div><div class="chips">${chips('repeat', [[null, 'Aldrig'], ...REPEATS.map(([v, label]) => [v, v === edit.repeat && edit.repeat_every > 1 ? repeatTxt(v, edit.repeat_every) : label])])}</div>`;
      html += `<div class="td-lbl">Liste</div><div class="chips">${chips('list_id', plainLists().map((l) => [l.id, `${esc(l.emoji)} ${esc(l.name)}`]))}</div>`;
      const secs = sections.filter((s) => s.list_id === edit.list_id);
      if (secs.length) html += `<div class="td-lbl">Sektion</div><div class="chips">${chips('section_id', [[null, 'Ingen'], ...secs.map((s) => [s.id, esc(s.name)])])}</div>`;
    } else html += '<p class="hint">Ansvarlig gælder opgaven hele året. Resten rettes under 📆 Årshjul → ✏️ Rediger.</p>';
    $('#todoOpts').innerHTML = html;
  }
  $('#todoOpts').addEventListener('click', (e) => {
    const b = e.target.closest('[data-k]'); if (!b) return;
    edit.title = $('#todoText').value;
    const was = edit[b.dataset.k];
    edit[b.dataset.k] = b.dataset.v || null;
    if (b.dataset.k === 'repeat') { if (was !== edit.repeat) edit.repeat_every = 1; if (edit.repeat && !edit.due) edit.due = todayIso(); }
    if (b.dataset.k === 'list_id') edit.section_id = null;
    drawEditor(); hint();
  });
  // Nye opgaver forstår samme skrivemåde som appen: "Rive blade på lørdag @William". Det skrevne vinder over knapperne.
  const read = (text) => parse(text, { people: people.map((p) => p.name), lists: plainLists(), sections, listId: edit.list_id });
  function hint() {
    const text = $('#todoText').value.trim(); let msg = '';
    if (edit && !edit.id && !edit.aar) {
      const p = text ? read(text) : null; const bits = [];
      if (p) {
        if (p.due) bits.push(`📅 ${p.dues.map((d) => dueTxt(d).text).join(' + ')}`);
        if (p.repeat) bits.push(`🔁 ${repeatTxt(p.repeat, p.every)}`);
        if (p.assignee !== undefined) bits.push(`👤 ${p.assignee || 'Fælles'}`);
        const l = lists.find((x) => x.id === p.listId); const s = sections.find((x) => x.id === p.sectionId);
        if (p.listId !== edit.list_id && l) bits.push(`${l.emoji} ${l.name}`);
        if (s) bits.push(`📂 ${s.name}`);
      }
      msg = bits.length ? `Forstået: "${p.title}" · ${bits.join(' · ')}` : 'Tip: skriv fx "Rive blade på lørdag @William" eller "Vask sengetøj hver 2. uge".';
    }
    $('#todoMsg').textContent = msg;
  }
  $('#todoText').addEventListener('input', hint);
  async function save() {
    const title = $('#todoText').value.trim();
    const orig = edit.orig;
    let r, undo = null;
    if (edit.aar) {
      if (orig && orig.assignee === edit.assignee) { dlg.close(); return; }
      const aid = edit.aar;
      undo = async () => { const t = aarTasks.find((x) => x.id === aid); if (t) t.assignee = orig.assignee; const u = await sb().from('aarshjul_tasks').update({ assignee: orig.assignee }).eq('id', aid); if (u.error) throw u.error; load(); };
      const t = aarTasks.find((x) => x.id === edit.aar); if (t) t.assignee = edit.assignee;
      r = await sb().from('aarshjul_tasks').update({ assignee: edit.assignee }).eq('id', edit.aar);
    } else {
      if (!title && !edit.id) { dlg.close(); return; } // tomt ark tilføjer ingenting
      const row = { title: title || orig.title, note: noteEl.value.trim() || null, assignee: edit.assignee, due: edit.due, list_id: edit.list_id, section_id: edit.section_id, repeat: edit.repeat, repeat_every: edit.repeat_every || 1 };
      if (orig && Object.keys(row).every((k) => (row[k] ?? null) === (orig[k] ?? null))) { dlg.close(); return; }
      if (orig) { const iid = edit.id; undo = async () => { const u = await sb().from('todo_items').update({ ...orig, updated_at: new Date().toISOString() }).eq('id', iid); if (u.error) throw u.error; load(); }; }
      localStorage.setItem('bronimo.todo.list', edit.list_id);
      const src = items.find((i) => i.id === edit.id);
      if (src && 'repeat_day' in src && (row.due !== orig.due || row.repeat !== orig.repeat)) row.repeat_day = null; // ny dato: glem den gamle dag i måneden
      if (edit.id) r = await sb().from('todo_items').update({ ...row, updated_at: new Date().toISOString() }).eq('id', edit.id);
      else {
        const p = read(title); const dues = p.dues.length ? p.dues : [edit.due];
        Object.assign(row, { title: p.title, list_id: p.listId });
        if (p.listId !== edit.list_id) row.section_id = null; else if (p.sectionId !== undefined) row.section_id = p.sectionId;
        if (p.assignee !== undefined) row.assignee = p.assignee;
        if (p.repeat) Object.assign(row, { repeat: p.repeat, repeat_every: p.every });
        const pos = Math.max(0, ...items.filter((i) => i.list_id === row.list_id).map((i) => i.position)) + 1;
        r = await sb().from('todo_items').insert(dues.map((due, i) => ({ ...row, due, position: pos + i, created_by: me && me.displayName })));
      }
    }
    if (r.error) { $('#todoMsg').textContent = `Kunne ikke gemme: ${r.error.message}`; return; }
    if (document.activeElement) document.activeElement.blur();
    dlg.close(); load();
    if (undo && window.BronimoSheet) BronimoSheet.saved(undo);
  }
  $('#todoSave').addEventListener('click', save);
  $('#todoText').addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
  // Luk, Esc og tryk udenfor gemmer (luk = gem). En ny opgave uden tekst kasseres.
  const closeTodo = () => { if (document.activeElement) document.activeElement.blur(); if (edit && (edit.id || edit.aar || $('#todoText').value.trim())) save(); else dlg.close(); };
  $('#todoClose').addEventListener('click', closeTodo);
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); closeTodo(); });
  dlg.addEventListener('click', (e) => { if (e.target === dlg) closeTodo(); });
  $('#todoDel').addEventListener('click', async (e) => {
    const b = e.currentTarget;
    if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Tryk igen for at slette'; return; }
    const { error } = await sb().from('todo_items').delete().eq('id', edit.id);
    if (error) { $('#todoMsg').textContent = `Kunne ikke slette: ${error.message}`; return; }
    items = items.filter((i) => i.id !== edit.id); dlg.close(); render();
  });

  $('#todo').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const id = b.closest('.td-item').dataset.id;
    if (b.dataset.act === 'check') check(id); else openEditor(id);
  });
  $('#todoAdd').addEventListener('click', () => { if (ready) openEditor(null); });

  render();
  window.Auth.onReady((user) => {
    me = user;
    load();
    const ch = sb().channel('dashboard-todo');
    ['todo_lists', 'todo_sections', 'todo_items', 'aarshjul_tasks', 'aarshjul_done'].forEach((t) => ch.on('postgres_changes', { event: '*', schema: 'public', table: t }, reload));
    ch.subscribe((s) => { if (s === 'SUBSCRIBED' && ready) reload(); });
    setInterval(() => { if (ready) render(); }, 30 * 60 * 1000); // datoskift
  });
})();
