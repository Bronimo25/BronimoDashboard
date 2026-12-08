// Skole (Aula): skema, lektier, ugeplaner og ulæste beskeder for børnene.
// Data hentes af tjenesten pi/aula-sync på Raspberry Pi'en og ligger i tabellen aula_data
// (én række pr. nøgle: children, today, messages, status, week:<år>-W<uge>). Kortet vises
// først, når tjenesten har skrevet data. Alt fra Aula er tekst og escapes, også ugeplanernes HTML.
(() => {
  'use strict';
  const { $, esc, LOCALE, sameDay, addDays, cap } = window.Dash;
  const sb = () => window.sb;
  const COLORS = ['#e0559b', '#2f6fe4', '#22a55a', '#c27c00'];

  let rows = {}; let kidColors = {}; let loaded = false;
  const card = () => $('#schoolCard');

  /* ---------- Hjælpere ---------- */
  const first = (name) => String(name || '').trim().split(/\s+/)[0];
  const hm = (d) => d.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
  const dayStart = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
  // Datoer fra Aula kommer som ISO-tid, ISO-dato eller dd-mm-åååå
  function parseDay(v) {
    if (!v) return null;
    const s = String(v);
    let m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
    m = s.match(/^(\d{1,2})[-./](\d{1,2})[-./](\d{4})/);
    if (m) return new Date(+m[3], +m[2] - 1, +m[1]);
    const d = new Date(s);
    return isNaN(d) ? null : dayStart(d);
  }
  // Ugeplan-HTML → ren tekst (DOMParser kører ingen scripts). Vises escaped med pre-line.
  function htmlText(html) {
    const marked = String(html || '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h\d|tr)>/gi, '\n');
    const txt = new DOMParser().parseFromString(marked, 'text/html').body.textContent || '';
    return txt.replace(/ /g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  const weeks = () => Object.keys(rows).filter((k) => k.startsWith('week:')).sort().map((k) => rows[k] || {});
  const children = () => (Array.isArray(rows.children) ? rows.children : []);
  const kidColor = (c, i) => kidColors[first(c.name).toLowerCase()] || COLORS[i % COLORS.length];
  const belongs = (c, r) => r.child_id === c.id || (c.user_id && r.unilogin === c.user_id)
    || (!r.child_id && !r.unilogin && first(r.student_name || r.name).toLowerCase() === first(c.name).toLowerCase())
    || (r.unilogin && !c.user_id && first(r.student_name || r.name).toLowerCase() === first(c.name).toLowerCase());

  /* ---------- Udtræk ---------- */
  function events(c) {
    const seen = new Set(); const out = [];
    for (const w of weeks()) {
      for (const e of w.calendar_events || []) {
        if (!(e.belongs_to_profiles || [e.belongs_to]).includes(c.id)) continue;
        const k = `${e.title}|${e.start_datetime}`; if (seen.has(k)) continue; seen.add(k);
        out.push({ title: e.title || 'Aftale', start: new Date(e.start_datetime), end: new Date(e.end_datetime), lesson: e.event_type === 'lesson', sub: e.has_substitute, loc: e.location });
      }
      // EasyIQ-skema, hvis skolen bruger det i stedet for Aulas kalender
      for (const a of w.easyiq_weekplan || []) {
        if (!belongs(c, a)) continue;
        const k = `${a.courses || a.event_title}|${a.start}`; if (seen.has(k)) continue; seen.add(k);
        const s = new Date(a.start); if (isNaN(s)) continue;
        out.push({ title: a.courses || a.event_title || a.activities || 'Lektion', start: s, end: new Date(a.end), lesson: !a.is_notice, allDay: a.is_all_day });
      }
    }
    return out.sort((a, b) => a.start - b.start);
  }
  function homework(c) {
    const out = []; const seen = new Set();
    const add = (h) => { const k = `${h.title}|${h.due && h.due.toDateString()}`; if (!seen.has(k)) { seen.add(k); out.push(h); } };
    for (const w of weeks()) {
      for (const t of w.mu_tasks || []) {
        if (!belongs(c, t) || t.is_completed) continue;
        const subj = (t.classes && t.classes[0] && t.classes[0].subject_name) || (t.course && t.course.name) || '';
        add({ title: t.title, subject: subj, due: parseDay(t.due_date) });
      }
      for (const t of w.easyiq_homework || []) {
        if (!belongs(c, t) || t.is_completed) continue;
        add({ title: t.title, subject: t.subject, due: parseDay(t.due_date), text: t.description });
      }
      for (const p of w.meebook_weekplan || []) {
        if (!belongs(c, p)) continue;
        for (const d of p.week_plan || []) for (const t of d.tasks || []) {
          if (!/lekt|homework/i.test(`${t.type} ${t.pill}`)) continue;
          add({ title: t.title || htmlText(t.content).slice(0, 80), subject: t.pill, due: parseDay(d.date), text: htmlText(t.content) });
        }
      }
    }
    return out;
  }
  function weekplans(c) {
    const out = [];
    for (const w of weeks()) {
      for (const p of w.mu_ugeplan || []) {
        if (!belongs(c, p)) continue;
        for (const inst of p.institutions || []) for (const l of inst.letters || []) out.push({ head: `Uge ${l.week_number} · ${l.group_name}`, text: htmlText(l.content_html) });
      }
      for (const p of w.docendo_weekplan || []) {
        if (!belongs(c, p)) continue;
        const lessons = (p.lessons || []).map((l) => `${l.title}${l.description ? `: ${htmlText(l.description)}` : ''}`).join('\n');
        out.push({ head: p.name || 'Ugeplan', text: [htmlText(p.note), lessons].filter(Boolean).join('\n\n') });
      }
      for (const p of w.meebook_weekplan || []) {
        if (!belongs(c, p)) continue;
        const txt = (p.week_plan || []).map((d) => (d.tasks || []).filter((t) => !/lekt|homework/i.test(`${t.type} ${t.pill}`)).map((t) => `${t.title}${t.content ? `: ${htmlText(t.content)}` : ''}`).join('\n')).filter(Boolean).join('\n');
        if (txt) out.push({ head: 'Ugeplan (Meebook)', text: txt });
      }
    }
    return out.filter((p) => p.text);
  }
  // Dagen kortet handler om: i dag indtil sidste time er slut, ellers næste skoledag
  function focusDay(evs) {
    const now = new Date(); const t0 = dayStart(now);
    const todays = evs.filter((e) => sameDay(e.start, t0) && e.lesson);
    if (todays.length && now < todays[todays.length - 1].end) return t0;
    for (let i = 1; i <= 10; i++) { const d = addDays(t0, i); if (evs.some((e) => sameDay(e.start, d) && e.lesson)) return d; }
    for (let i = 1; i <= 7; i++) { const d = addDays(t0, i); if (d.getDay() % 6) return d; }
    return addDays(t0, 1);
  }
  const dayName = (d) => { const t0 = dayStart(new Date()); if (sameDay(d, t0)) return 'I dag'; if (sameDay(d, addDays(t0, 1))) return 'I morgen'; return cap(d.toLocaleDateString(LOCALE, { weekday: 'long' })); };

  /* ---------- Kortet ---------- */
  function render() {
    const kids = children(); const st = rows.status || {};
    card().hidden = !loaded || (!kids.length && !st.needs_mitid);
    if (card().hidden) return;
    const msgs = Array.isArray(rows.messages) ? rows.messages : [];
    $('#schoolMsgs').hidden = !msgs.length;
    $('#schoolMsgs').innerHTML = `✉️ <b>${msgs.length}</b> ulæst${msgs.length === 1 ? '' : 'e'}`;

    let html = '';
    if (st.needs_mitid) html += '<div class="sk-warn">⚠️ Aula skal godkendes med MitID igen. Kør <b>aula-sync login</b> på Pi\'en.</div>';
    html += kids.map((c, i) => {
      const evs = events(c); const day = focusDay(evs);
      const lessons = evs.filter((e) => e.lesson && sameDay(e.start, day));
      const other = evs.filter((e) => !e.lesson && sameDay(e.start, day));
      const hw = homework(c).filter((h) => h.due && sameDay(h.due, day));
      const span = lessons.length ? `${hm(lessons[0].start)}–${hm(lessons[lessons.length - 1].end)}` : 'Ingen timer';
      const subs = lessons.some((e) => e.sub) ? ' · <span class="sk-sub">vikar</span>' : '';
      const items = [
        ...other.map((e) => `<span class="sk-item ev">📌 ${esc(e.title)}</span>`),
        ...hw.map((h) => `<span class="sk-item">📘 ${h.subject ? `<b>${esc(h.subject)}:</b> ` : ''}${esc(h.title)}</span>`),
      ];
      return `<button type="button" class="sk-kid" data-kid="${i}" style="--c:${esc(kidColor(c, i))}">
        <span class="sk-name">${esc(first(c.name))}</span>
        <span class="sk-day">${esc(dayName(day))} <b>${esc(span)}</b>${subs}</span>
        <span class="sk-items">${items.length ? items.join('') : `<span class="sk-none">${lessons.length ? 'Ingen lektier' : ''}</span>`}</span>
      </button>`;
    }).join('');
    $('#school').innerHTML = html;

    const last = st.last_sync ? new Date(st.last_sync) : null;
    const old = !last || Date.now() - last > 3 * 3600e3;
    if (st.error && !st.needs_mitid) window.Dash.cardStatus('school', 'error', 'Aula kunne ikke hentes', load);
    else if (old && last && new Date().getHours() >= 7 && new Date().getHours() < 22) window.Dash.cardStatus('school', 'error', `Ikke opdateret siden ${last.toLocaleString(LOCALE, { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`, load);
    else window.Dash.cardStatus('school', 'ok');
  }

  /* ---------- Popups ---------- */
  function kidDetail(i) {
    const c = children()[i]; if (!c) return;
    const evs = events(c); const hw = homework(c);
    const start = (() => { const d = dayStart(new Date()); const wd = d.getDay(); return wd === 0 || wd === 6 ? addDays(d, wd === 6 ? 2 : 1) : addDays(d, 1 - wd); })();
    let html = '<div class="sk-week">';
    for (let n = 0; n < 5; n++) {
      const d = addDays(start, n);
      const ds = evs.filter((e) => sameDay(e.start, d)); const hs = hw.filter((h) => h.due && sameDay(h.due, d));
      const today = sameDay(d, new Date());
      html += `<div class="sk-wd${today ? ' today' : ''}"><div class="sk-wd-h">${esc(cap(d.toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'short' })))}</div>
        ${ds.map((e) => `<div class="sk-l${e.lesson ? '' : ' ev'}"><span>${e.allDay ? 'Hele dagen' : esc(hm(e.start))}</span>${esc(e.title)}${e.sub ? ' <em>vikar</em>' : ''}</div>`).join('') || '<div class="cal-empty">Ingen timer</div>'}
        ${hs.map((h) => `<div class="sk-hw">📘 ${h.subject ? `<b>${esc(h.subject)}:</b> ` : ''}${esc(h.title)}${h.text && h.text !== h.title ? `<div class="sk-txt">${esc(h.text)}</div>` : ''}</div>`).join('')}
      </div>`;
    }
    html += '</div>';
    const plans = weekplans(c);
    if (plans.length) html += plans.map((p) => `<h3 class="sk-ph">${esc(p.head)}</h3><div class="sk-txt">${esc(p.text)}</div>`).join('');
    window.Dash.detail(`🎒 ${esc(first(c.name))} · ${esc(c.institution_name || 'Skole')}`, html);
  }
  function msgDetail() {
    const msgs = Array.isArray(rows.messages) ? rows.messages : [];
    const html = msgs.length ? `<div class="dt-rows">${msgs.map((m) => {
      const when = m.last_updated ? new Date(m.last_updated).toLocaleString(LOCALE, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
      const who = (m.regarding_children || []).map((k) => first(k.display_name)).join(', ');
      return `<div class="dt-row"><span>✉️</span><div><b>${esc(m.is_sensitive ? 'Følsom besked' : m.subject || '(uden emne)')}</b><div class="sk-meta">${esc([who, when].filter(Boolean).join(' · '))}</div></div></div>`;
    }).join('')}</div><p class="sk-meta">Læs og svar i Aula-appen.</p>` : '<div class="cal-empty">Ingen ulæste beskeder.</div>';
    window.Dash.detail('✉️ Ulæste beskeder i Aula', html);
  }

  /* ---------- Data ---------- */
  async function load() {
    const { data, error } = await sb().from('aula_data').select('key,data,updated_at');
    loaded = true;
    if (error) { rows = {}; card().hidden = true; return; } // Tabellen findes ikke endnu: kortet holdes skjult
    rows = Object.fromEntries(data.map((r) => [r.key, r.data]));
    render();
  }
  async function loadColors() {
    const { data } = await sb().from('chores_kids').select('name,color');
    kidColors = Object.fromEntries((data || []).map((k) => [first(k.name).toLowerCase(), k.color]));
    if (loaded) render();
  }
  let t = null; const reload = () => { clearTimeout(t); t = setTimeout(load, 400); };

  $('#school').addEventListener('click', (e) => { const k = e.target.closest('.sk-kid'); if (k) kidDetail(+k.dataset.kid); });
  $('#schoolMsgs').addEventListener('click', msgDetail);

  window.Auth.onReady(() => {
    load(); loadColors();
    sb().channel('dashboard-aula')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'aula_data' }, reload)
      .subscribe((s) => { if (s === 'SUBSCRIBED' && loaded) load(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
    // Skift fra "i dag" til "i morgen" når skoledagen er slut
    setInterval(render, 5 * 60 * 1000);
  });
})();
