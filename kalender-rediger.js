// Ret, opret og slet kalenderaftaler fra dashboardet (Runes ønske 1. jan 2027).
// Aftalerne skrives i iCloud af Supabase-funktionen "kalender". Abonnementer (Outlook), madplan og affald kan ikke rettes her.
// Gemmereglen fra bronimo-sheet.js gælder: luk = gem med Fortryd, nye aftaler har "Tilføj", Slet er rød og spørger.
// Gentagne aftaler: man vælger "Kun denne gang" eller "Alle gange". For alle gange kan datoen ikke ændres, kun klokkeslættet.
(() => {
  'use strict';
  const { $, esc, addDays, cap, LOCALE } = window.Dash;
  const TZ = 'Europe/Copenhagen';
  const LAST_KEY = 'bronimo.calendar.last';
  const P = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${P(d.getMonth() + 1)}-${P(d.getDate())}`;
  // Funktionen regner i dansk tid, også når telefonen er i en anden tidszone
  const dk = (d) => d.toLocaleString('sv-SE', { timeZone: TZ }).slice(0, 16).split(' ');

  /* ---------- Rene funktioner (testes i tests/kalender-rediger.test.mjs) ---------- */
  // Felterne i vinduet: { title, location, cal, allDay, d1, t1, d2, t2 }. d2 er sidste dag, også for heldagsaftaler.
  function fromEvent(e) {
    const f = { title: e.title, location: e.location || '', cal: e.calendar, allDay: !!e.allDay };
    if (e.allDay) {
      const last = e.e > e.s ? addDays(e.e, -1) : e.s;
      return { ...f, d1: ymd(e.s), t1: '', d2: ymd(last), t2: '' };
    }
    const [d1, t1] = dk(e.s); const [d2, t2] = dk(e.e);
    return { ...f, d1, t1, d2, t2 };
  }
  const stamp = (d, t) => Date.parse(`${d}T${t || '00:00'}:00Z`); // kun til at regne med
  const unstamp = (ms) => { const s = new Date(ms).toISOString(); return [s.slice(0, 10), s.slice(11, 16)]; };
  // Ny start flytter slutningen med, så aftalen varer lige så længe som før
  function moveStart(f, d1, t1) {
    const len = Math.max(0, stamp(f.d2, f.t2) - stamp(f.d1, f.t1));
    const [d2, t2] = unstamp(stamp(d1, t1) + len);
    return { ...f, d1, t1, d2, t2: f.allDay ? f.t2 : t2 };
  }
  function problem(f, scope) {
    if (!f.title.trim()) return 'Skriv, hvad aftalen hedder.';
    if (scope === 'all') return f.allDay || f.t1 !== f.t2 ? '' : 'Aftalen slutter, når den starter.';
    if (!f.d1 || !f.d2) return 'Vælg en dato.';
    if (f.allDay) return f.d2 < f.d1 ? 'Sidste dag ligger før første dag.' : '';
    return stamp(f.d2, f.t2) <= stamp(f.d1, f.t1) ? 'Aftalen slutter, før den starter.' : '';
  }
  // Kun det, der er ændret fra a til b, så noter, alarmer og resten af aftalen aldrig røres
  function diff(a, b, scope) {
    const p = {};
    if (b.title.trim() !== a.title.trim()) p.title = b.title.trim();
    if (b.location.trim() !== a.location.trim()) p.location = b.location.trim() || null;
    if (scope === 'all') {
      if (!b.allDay && (a.t1 !== b.t1 || a.t2 !== b.t2)) { p.start = b.t1; p.end = b.t2; }
    } else if (a.allDay !== b.allDay || a.d1 !== b.d1 || a.d2 !== b.d2 || (!b.allDay && (a.t1 !== b.t1 || a.t2 !== b.t2))) Object.assign(p, times(b));
    return p;
  }
  const times = (f) => (f.allDay ? { start: f.d1, end: f.d2, allDay: true } : { start: `${f.d1}T${f.t1}`, end: `${f.d2}T${f.t2}`, allDay: false });
  // Ny aftale: næste hele time i dag, ellers kl. 10
  function blank(day, cal, now = new Date()) {
    const d = ymd(day || now); const h = d === ymd(now) ? Math.min(22, now.getHours() + 1) : 10;
    return { title: '', location: '', cal, allDay: false, d1: d, t1: `${P(h)}:00`, d2: d, t2: `${P(h + 1)}:00` };
  }

  /* ---------- Vinduet ---------- */
  // Bygges her og ikke i index.html, som kan være en ældre udgave i cachen
  const mk = (id, cls, html) => { const d = document.createElement('dialog'); d.id = id; d.className = `settings ${cls}`; d.innerHTML = `<div class="settings-inner">${html}</div>`; document.body.appendChild(d); return d; };
  const dlg = mk('evDialog', 'td-dialog ev-dialog', `
    <div class="card-head"><h2 id="evHead" tabindex="-1" autofocus></h2><button type="button" class="pill-btn" id="evClose">Luk</button></div>
    <div id="evScope"></div>
    <input type="text" id="evTitle" placeholder="Hvad skal I?" aria-label="Aftale" autocomplete="off" maxlength="200">
    <div id="evCals"></div>
    <div id="evTimes"></div>
    <input type="text" id="evPlace" placeholder="Sted (valgfrit)" aria-label="Sted" autocomplete="off" maxlength="200">
    <p class="settings-status" id="evMsg" role="status"></p>
    <p class="hint" id="evHint">Luk eller træk ned for at gemme.</p>
    <div class="settings-actions">
      <button type="button" class="pill-btn ed-del" id="evDel">Slet</button>
      <button type="button" class="pill-btn" id="evDrop" hidden>Fortryd ændringer</button>
      <button type="button" class="add-btn wide" id="evAdd">Tilføj</button>
    </div>`);
  const askDlg = mk('evAsk', 'confirm ev-ask', '<p id="evAskText"></p><div class="ev-ask-btns" id="evAskBtns"></div>');
  let S = null; // { ev, orig, f, scope, busy, pick }

  const writable = () => window.Calendar.writable();
  const canEdit = (e) => !!e.uid && writable().includes(e.calendar) && (!e.recurring || !!e.rid);
  const dot = (n) => `<span class="cal-dot" style="background:${esc(window.Calendar.color(n))}"></span>`;
  const say = (t, kind = 'err') => { $('#evMsg').textContent = t || ''; $('#evMsg').className = `settings-status ${kind}`; };
  const dayText = (d) => { const [y, m, n] = d.split('-').map(Number); return cap(new Date(y, m - 1, n).toLocaleDateString(LOCALE, { weekday: 'short', day: 'numeric', month: 'short', year: y === new Date().getFullYear() ? undefined : 'numeric' })); };

  function open(ev, f, scope) {
    S = { ev, orig: { ...f }, f: { ...f }, scope, busy: false, pick: null };
    $('#evHead').textContent = ev ? '✏️ Ret aftale' : '📅 Ny aftale';
    $('#evTitle').value = f.title; $('#evPlace').value = f.location;
    $('#evDel').hidden = !ev; $('#evAdd').hidden = !!ev; $('#evHint').hidden = !ev; $('#evDrop').hidden = true;
    say(''); draw();
    if (!dlg.open) dlg.showModal();
  }
  function edit(ev) {
    if ($('#detail').open) $('#detail').close();
    open(ev, fromEvent(ev), ev.recurring ? 'one' : undefined);
  }
  function create(day) {
    const cals = writable();
    if (!cals.length) { window.BronimoSheet.toast('Kalenderen er ikke klar endnu. Prøv igen om lidt.'); return; }
    if ($('#detail').open) $('#detail').close();
    const last = localStorage.getItem(LAST_KEY);
    open(null, blank(day, cals.includes(last) ? last : cals.find((c) => /famil|fælles/i.test(c)) || cals[0]));
  }

  const own = () => !window.KB || !window.KB.native(); // køkkenskærmen: egen tidsvælger med store knapper
  function draw() {
    const { f, ev, scope } = S;
    $('#evScope').innerHTML = scope ? `<div class="seg ev-seg"><button type="button" class="seg-btn${scope === 'one' ? ' active' : ''}" data-scope="one">Kun denne gang</button><button type="button" class="seg-btn${scope === 'all' ? ' active' : ''}" data-scope="all">Alle gange</button></div>
      <p class="hint">${scope === 'one' ? `Retter kun ${esc(dayText(S.orig.d1).toLowerCase().replace(/\.$/, ''))}. Resten af gentagelsen bliver, som den er.` : 'Retter alle gange, også dem der har været. Datoen kan kun flyttes for én gang ad gangen.'}</p>` : '';
    $('#evCals').innerHTML = scope === 'one' ? '' : `<div class="td-lbl">Kalender</div><div class="chips wrap">${writable().map((n) => `<button type="button" class="chip${n === f.cal ? ' active' : ''}" data-cal="${esc(n)}" aria-pressed="${n === f.cal}">${dot(n)}${esc(n)}</button>`).join('')}</div>`;
    const time = (k, lbl) => (own() ? `<button type="button" class="ev-time${S.pick === k ? ' on' : ''}" data-pick="${k}" aria-label="${lbl}">${f[k].replace(':', '.')}</button>` : `<input type="time" class="ev-time" data-time="${k}" value="${f[k]}" aria-label="${lbl}">`);
    const date = (k, lbl) => (scope === 'all' ? '' : `<label class="ev-date"><span>${esc(f[k] ? dayText(f[k]) : 'Vælg dato')}</span><input type="date" data-date="${k}" value="${f[k]}" aria-label="${lbl}"></label>`);
    const row = (lbl, d, t) => `<div class="ev-row"><b>${lbl}</b>${date(d, `${lbl}, dato`)}${f.allDay ? '' : time(t, `${lbl}, klokkeslæt`)}</div>${S.pick === t && !f.allDay ? picker(t) : ''}`;
    $('#evTimes').innerHTML = (scope ? '' : `<label class="car-row"><span>Hele dagen</span><input type="checkbox" id="evAll"${f.allDay ? ' checked' : ''}></label>`)
      + (scope === 'all' && f.allDay ? '' : row(f.allDay ? 'Første dag' : 'Starter', 'd1', 't1') + row(f.allDay ? 'Sidste dag' : 'Slutter', 'd2', 't2'));
    dlg.querySelectorAll('button, input').forEach((b) => { b.disabled = S.busy; });
  }
  function picker(k) {
    const [h, m] = S.f[k].split(':').map(Number);
    const btn = (kind, v, on) => `<button type="button" class="${on ? 'on' : ''}" data-${kind}="${v}">${P(v)}</button>`;
    return `<div class="ev-pick"><div class="ev-h">${Array.from({ length: 24 }, (_, i) => btn('h', i, i === h)).join('')}</div><div class="ev-m">${Array.from({ length: 12 }, (_, i) => btn('m', i * 5, i * 5 === m)).join('')}</div></div>`;
  }
  function setTime(k, v) {
    if (!/^\d\d:\d\d$/.test(v)) return;
    S.f = k === 't1' ? moveStart(S.f, S.f.d1, v) : { ...S.f, t2: v };
  }
  const changed = () => { say(problem(S.f, S.scope)); draw(); };

  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) { close(); return; }
    if (!S || S.busy) return;
    const d = e.target.closest('.ev-date'); // kun telefoner og tablets; ellers tager datovaelger.js trykket
    if (d) { const i = d.querySelector('input'); if (e.target !== i) e.preventDefault(); try { i.showPicker(); } catch { i.focus(); } return; }
    const b = e.target.closest('button'); if (!b) return;
    const x = b.dataset;
    if (x.scope && x.scope !== S.scope) { S.scope = x.scope; S.f = { ...S.orig, title: S.f.title, location: S.f.location }; S.pick = null; changed(); }
    else if (x.cal) { S.f.cal = x.cal; draw(); }
    else if (x.pick) { S.pick = S.pick === x.pick ? null : x.pick; draw(); }
    else if (x.h) { setTime(S.pick, `${P(x.h)}:${S.f[S.pick].slice(3)}`); changed(); }
    else if (x.m) { setTime(S.pick, `${S.f[S.pick].slice(0, 3)}${P(x.m)}`); S.pick = null; changed(); }
  });
  dlg.addEventListener('change', (e) => {
    const t = e.target; if (!S || S.busy) return;
    if (t.id === 'evAll') {
      S.f.allDay = t.checked; S.pick = null;
      if (!t.checked && !S.f.t1) { const n = blank(null, ''); S.f.t1 = n.t1; S.f.t2 = n.t2; }
      changed();
    } else if (t.dataset.date) {
      if (t.value) S.f = t.dataset.date === 'd1' ? moveStart(S.f, t.value, S.f.t1) : { ...S.f, d2: t.value };
      changed();
    } else if (t.dataset.time) { setTime(t.dataset.time, t.value); say(problem(S.f, S.scope)); if (t.dataset.time === 't1') draw(); }
  });
  $('#evTitle').addEventListener('input', (e) => { S.f.title = e.target.value; if (S.f.title.trim()) say(''); });
  $('#evPlace').addEventListener('input', (e) => { S.f.location = e.target.value; });

  /* ---------- Gem ---------- */
  async function call(body) {
    const { data, error } = await window.sb.functions.invoke('kalender', { method: 'POST', body });
    if (!error && !(data && data.error)) return data || {};
    let msg = (data && data.error) || 'Kalenderen svarer ikke. Prøv igen.';
    try { const j = await error.context.json(); if (j.error) msg = j.error; } catch { /* ignorer */ }
    throw new Error(msg);
  }
  const refresh = () => { window.Calendar.changed(); if (window.Planlaeg) window.Planlaeg.reload(true); };
  // Vis kvitteringen oven på et vindue, der stadig er åbent (dagen i Planlæg)
  function saved(undo, text) {
    window.BronimoSheet.saved(undo, text);
    const el = document.querySelector('.bsh-toast'); const top = [...document.querySelectorAll('dialog[open]')].pop();
    if (!el || !top) return;
    top.appendChild(el); top.addEventListener('close', () => document.body.appendChild(el), { once: true });
  }
  async function busy(text, fn) {
    S.busy = true; say(text, ''); draw();
    try { await fn(); S.busy = false; dlg.close(); return true; } catch (e) {
      S.busy = false; draw(); say(e.message); $('#evDrop').hidden = !S.ev;
      return false;
    }
  }
  async function close() {
    if (!S || S.busy) return;
    if (document.activeElement && dlg.contains(document.activeElement)) document.activeElement.blur();
    const { ev, orig, f, scope } = S;
    if (!ev) { dlg.close(); return; } // ny aftale uden "Tilføj" = ingenting
    const event = diff(orig, f, scope); const to = f.cal !== orig.cal ? f.cal : undefined;
    if (!Object.keys(event).length && !to) { dlg.close(); return; }
    const bad = problem(f, scope);
    if (bad) { say(bad); $('#evDrop').hidden = false; return; }
    let r;
    const ok = await busy('Gemmer i kalenderen…', async () => { r = await call({ action: 'update', calendar: orig.cal, uid: ev.uid, at: ev.start, event, to, scope, rid: ev.rid }); });
    if (!ok) return;
    refresh();
    saved(async () => {
      await call({ action: 'update', calendar: f.cal, uid: r.uid || ev.uid, at: f.d1, event: diff(f, orig, scope), to: to ? orig.cal : undefined, scope, rid: r.rid || ev.rid });
      refresh();
    }, 'Gemt ✓');
  }
  $('#evClose').addEventListener('click', close);
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  window.BronimoSheet.drag(dlg, close);
  $('#evDrop').addEventListener('click', () => { if (!S.busy) dlg.close(); });
  $('#evAdd').addEventListener('click', async () => {
    if (S.busy) return;
    const { f } = S; const bad = problem(f);
    if (bad) { say(bad); return; }
    let r;
    const event = { title: f.title.trim(), location: f.location.trim() || undefined, ...times(f) };
    if (!(await busy('Lægger aftalen i kalenderen…', async () => { r = await call({ action: 'create', calendar: f.cal, event }); }))) return;
    localStorage.setItem(LAST_KEY, f.cal);
    refresh();
    saved(async () => { await call({ action: 'delete', calendar: f.cal, uid: r.uid, at: f.d1 }); refresh(); }, 'Tilføjet ✓');
  });

  /* ---------- Slet ---------- */
  function ask(text, opts) {
    $('#evAskText').textContent = text;
    $('#evAskBtns').innerHTML = opts.map(([v, l]) => `<button type="button" class="pill-btn ed-del" data-v="${v}">${l}</button>`).join('') + '<button type="button" class="pill-btn" data-v="">Behold aftalen</button>';
    return new Promise((done) => {
      const end = (v) => { askDlg.onclick = null; askDlg.oncancel = null; askDlg.close(); done(v); };
      askDlg.onclick = (e) => { const b = e.target.closest('[data-v]'); if (b) end(b.dataset.v); else if (e.target === askDlg) end(''); };
      askDlg.oncancel = (e) => { e.preventDefault(); end(''); };
      askDlg.showModal();
    });
  }
  $('#evDel').addEventListener('click', async () => {
    if (S.busy) return;
    const { ev, orig } = S; const when = dayText(orig.d1).toLowerCase();
    const v = await ask(ev.recurring ? `"${ev.title}" gentages. Hvad skal slettes?` : `Slet "${ev.title}" ${when}?`,
      ev.recurring ? [['one', `Kun ${esc(when)}`], ['following', 'Denne og alle følgende'], ['all', 'Alle gange']] : [['x', 'Slet']]);
    if (!v) return;
    const body = { action: 'delete', calendar: orig.cal, uid: ev.uid, at: ev.start, ...(ev.recurring ? { scope: v, rid: ev.rid } : {}) };
    if (await busy('Sletter…', () => call(body))) { refresh(); saved(null, 'Slettet'); }
  });

  // Nederst i aftalens popup: knappen Ret, eller hvorfor den ikke kan rettes her
  function footer(ev) {
    if (canEdit(ev)) return '<div class="settings-actions ev-foot"><button type="button" class="add-btn wide" data-ev-edit>✏️ Ret aftale</button></div>';
    const why = window.Calendar.isFeed(ev.calendar) ? 'Aftalen kommer fra en arbejdskalender (Outlook) og kan kun rettes dér.' : ev.recurring ? 'Den her gentagelse kan kun rettes i Apples kalender.' : '';
    return why ? `<p class="hint">${why}</p>` : '';
  }
  window.CalEdit = { edit, create, footer, canEdit, saved, pure: { fromEvent, moveStart, problem, diff, blank } };
  const add = $('#calAdd'); if (add) add.addEventListener('click', () => create());
})();
