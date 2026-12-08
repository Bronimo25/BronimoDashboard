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
  // Aula sender kun skolens fagforkortelser. De almindelige skrives ud; ukendte vises som de er.
  const SUBJECTS = {
    BHK: 'Børnehaveklasse', 'STØ': 'Støtte', IDR: 'Idræt', DA: 'Dansk', DAN: 'Dansk', MA: 'Matematik', MAT: 'Matematik',
    EN: 'Engelsk', ENG: 'Engelsk', TY: 'Tysk', TYS: 'Tysk', FR: 'Fransk', NT: 'Natur/teknologi', NAT: 'Natur/teknologi',
    BIL: 'Billedkunst', BK: 'Billedkunst', MU: 'Musik', MUS: 'Musik', KR: 'Kristendom', KRI: 'Kristendom',
    HI: 'Historie', HIS: 'Historie', SAM: 'Samfundsfag', GE: 'Geografi', GEO: 'Geografi', BI: 'Biologi', BIO: 'Biologi',
    FY: 'Fysik/kemi', FYS: 'Fysik/kemi', HDS: 'Håndværk og design', HD: 'Håndværk og design', MAD: 'Madkundskab',
    MK: 'Madkundskab', KLT: 'Klassens tid', KL: 'Klassens tid', UUV: 'Understøttende undervisning', UU: 'Understøttende undervisning',
    SVØ: 'Svømning', VAL: 'Valgfag', LEK: 'Lektiecafé', BEV: 'Bevægelse',
  };
  const subject = (t) => String(t || '').replace(/^([A-ZÆØÅ]{2,4})(?![A-Za-zÆØÅæøå])/, (m) => SUBJECTS[m] || m);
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
  // Samme rækkefølge som under Opgaver (chores_kids.position: Filippa før William)
  let kidOrder = [];
  const children = () => {
    const list = Array.isArray(rows.children) ? rows.children.slice() : [];
    const pos = (c) => { const i = kidOrder.indexOf(first(c.name).toLowerCase()); return i < 0 ? 99 : i; };
    return list.sort((a, b) => pos(a) - pos(b));
  };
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
        out.push({ title: subject(e.title) || 'Aftale', start: new Date(e.start_datetime), end: new Date(e.end_datetime), lesson: e.event_type === 'lesson', sub: e.has_substitute, loc: e.location });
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
  // Komme-/gå-tider: planlagt (presence) pr. dato og dagens faktiske (today.status[].overview)
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  function plan(c, d) {
    const p = (Array.isArray(rows.presence) ? rows.presence : []).find((x) => x.child_id === c.id);
    return p ? (p.days || []).find((t) => String(t.by_date || '').slice(0, 10) === ymd(d)) || null : null;
  }
  function overview(c) {
    const t = rows.today || {};
    if (!t.date || t.date !== ymd(new Date())) return null;
    const s = (t.status || []).find((x) => x.child && x.child.id === c.id);
    return s ? s.overview || null : null;
  }
  const hhmm = (v) => (v ? String(v).slice(0, 5).replace(':', '.') : '');
  const atTime = (d, v) => { const [h, m] = String(v).split(':'); const x = new Date(d); x.setHours(+h, +m || 0, 0, 0); return x; };
  // Dagen kortet handler om: i dag indtil skoledagen/institutionsdagen er slut, ellers næste hverdag
  function focusDay(c, evs) {
    const now = new Date(); const t0 = dayStart(now);
    const ov = overview(c); const pl = plan(c, t0);
    const todays = evs.filter((e) => sameDay(e.start, t0) && e.lesson);
    const ends = todays.map((e) => e.end);
    const exit = (ov && ov.exit_time) || (pl && pl.exit_time);
    if (exit) ends.push(atTime(t0, exit));
    const busyToday = t0.getDay() % 6 && !(pl && pl.is_on_vacation) && !(ov && ov.check_out_time) && (todays.length || ov);
    if (busyToday && ends.length && now < new Date(Math.max(...ends))) return t0;
    if (busyToday && !ends.length && now.getHours() < 16) return t0;
    for (let i = 1; i <= 10; i++) {
      const d = addDays(t0, i);
      if (evs.some((e) => sameDay(e.start, d) && e.lesson) || (d.getDay() % 6 && !(plan(c, d) || {}).is_on_vacation)) return d;
    }
    return addDays(t0, 1);
  }
  // Tekst om aflevering/afhentning for dagen
  function presenceText(c, d) {
    const pl = plan(c, d); const ov = sameDay(d, new Date()) ? overview(c) : null;
    if (pl && pl.is_on_vacation) return 'Fri';
    const parts = [];
    if (ov && ov.check_out_time) parts.push(`hentet ${hhmm(ov.check_out_time)}`);
    else {
      if (ov && ov.check_in_time) parts.push(`kom ${hhmm(ov.check_in_time)}`);
      const exit = (ov && ov.exit_time) || (pl && pl.exit_time);
      const by = (ov && ov.exit_with) || (pl && pl.exit_with);
      if (exit || by) parts.push(`hentes${exit ? ` ${hhmm(exit)}` : ''}${by ? ` af ${by}` : ''}`);
    }
    const sta = pl && pl.spare_time_activity;
    if (sta && (sta.start_time || sta.comment)) parts.push(`${sta.comment || 'fritid'}${sta.start_time ? ` ${hhmm(sta.start_time)}` : ''}`);
    if (pl && pl.comment) parts.push(pl.comment);
    return parts.join(' · ');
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
    if (st.needs_mitid) html += '<button type="button" class="sk-warn" id="aulaWarn">⚠️ Aula skal godkendes med MitID igen. <b>Tryk her for at logge ind.</b></button>';
    html += kids.map((c, i) => {
      const evs = events(c); const day = focusDay(c, evs);
      const lessons = evs.filter((e) => e.lesson && sameDay(e.start, day) && !/bortfald|aflyst/i.test(e.title));
      const other = evs.filter((e) => !e.lesson && sameDay(e.start, day));
      const hw = homework(c).filter((h) => h.due && sameDay(h.due, day));
      const span = lessons.length ? `${hm(lessons[0].start)}–${hm(new Date(Math.max(...lessons.map((e) => e.end))))}` : '';
      const pres = presenceText(c, day);
      const subs = (lessons.some((e) => e.sub) ? ' · <span class="sk-sub">vikar</span>' : '') + (pres ? ` · ${esc(pres)}` : '');
      const items = [
        ...other.map((e) => `<span class="sk-item ev">📌 ${esc(e.title)}</span>`),
        ...hw.map((h) => `<span class="sk-item">📘 ${h.subject ? `<b>${esc(h.subject)}:</b> ` : ''}${esc(h.title)}</span>`),
      ];
      const kidMsgs = msgs.filter((m) => (m.regarding_children || []).some((k) => k.profile_id === c.profile_id || first(k.display_name).toLowerCase() === first(c.name).toLowerCase()));
      return `<div class="sk-kid" data-kid="${i}" role="button" tabindex="0" style="--c:${esc(kidColor(c, i))}">
        <span class="sk-name">${esc(first(c.name))}</span>
        <span class="sk-day">${esc(dayName(day))}${span ? ` <b>${esc(span)}</b>` : ''}${subs}</span>
        <span class="sk-items">${items.length ? items.join('') : `<span class="sk-none"></span>`}</span>
        ${kidMsgs.length ? `<div class="sk-msgs-k">${kidMsgs.map(msgLine).join('')}</div>` : ''}
      </div>`;
    }).join('');
    const others = msgs.filter((m) => !kids.some((c) => (m.regarding_children || []).some((k) => k.profile_id === c.profile_id || first(k.display_name).toLowerCase() === first(c.name).toLowerCase())));
    if (others.length) html += `<div class="sk-other"><div class="sk-other-h">Andre beskeder</div>${others.map(msgLine).join('')}</div>`;
    $('#school').innerHTML = html;

    const last = st.last_sync ? new Date(st.last_sync) : null;
    const old = !last || Date.now() - last > 3 * 3600e3;
    if (st.error && !st.needs_mitid) window.Dash.cardStatus('school', 'error', 'Aula kunne ikke hentes', load);
    else if (old && last && new Date().getHours() >= 7 && new Date().getHours() < 22) window.Dash.cardStatus('school', 'error', `Ikke opdateret siden ${last.toLocaleString(LOCALE, { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`, load);
    else window.Dash.cardStatus('school', 'ok');
    renderSettings();
  }

  /* ---------- MitID-login fra dashboardet ---------- */
  // Skærmen lægger en anmodning i aula_data (login_request). Pi'ens aula-login-tjeneste ser den
  // inden for 10 sek., starter MitID og skriver QR-koderne i aula_data (login), som tegnes her.
  let loginId = null; let loginAsked = 0; let qrTimer = null; let qrFrame = 0; let lastQr = '';
  function renderSettings() {
    const el = $('#aulaSetStatus'); if (!el) return;
    const st = rows.status || {};
    const last = st.last_sync ? new Date(st.last_sync).toLocaleString(LOCALE, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : null;
    el.textContent = st.needs_mitid ? '⚠️ Login er udløbet' : last ? `✅ Sidst hentet ${last}` : 'Ikke sat op endnu';
  }
  function qrSvg(m) {
    const n = m.length; let d = '';
    m.forEach((row, y) => { for (let x = 0; x < row.length; x++) if (row[x] === '1') d += `M${x} ${y}h1v1h-1z`; });
    return `<svg class="sk-qr" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges"><rect width="${n}" height="${n}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
  }
  function stopQr() { clearTimeout(qrTimer); qrTimer = null; lastQr = ''; }
  // De to QR-halvdele skiftes i samme felt som på mitid.dk: første 2 sek., derefter 1 sek.
  function showQr(pair) {
    const key = pair.map((m) => m.join('')).join('|');
    if (key === lastQr) return;
    lastQr = key; clearTimeout(qrTimer); qrFrame = 0;
    const tick = () => {
      const box = $('#aulaQr'); if (!box || !$('#detail').open) { stopQr(); return; }
      box.innerHTML = qrSvg(pair[qrFrame % 2]);
      $('#aulaQrPart').textContent = `Del ${qrFrame % 2 + 1} af 2`;
      qrTimer = setTimeout(tick, qrFrame++ === 0 ? 2000 : 1000);
    };
    tick();
  }
  function renderLogin() {
    if (!loginId) return;
    const l = rows.login && rows.login.request_id === loginId ? rows.login : null;
    const state = l ? l.state : 'waiting';
    if (state !== 'qr') stopQr();
    if (state === 'qr' && $('#aulaQr')) { showQr(l.qr); return; }
    let body;
    if (state === 'waiting') {
      body = Date.now() - loginAsked > 30000
        ? '<p>⚠️ Pi\'en svarer ikke. Tjek at den er tændt, eller log ind via PowerShell med <b>aula-sync login</b>.</p>'
        : '<p class="sk-lstate"><i class="spin"></i> Venter på Pi\'en…</p>';
    } else if (state === 'starting') body = '<p class="sk-lstate"><i class="spin"></i> Starter MitID…</p>';
    else if (state === 'qr') {
      body = `<p>Åbn MitID-appen, vælg <b>Scan QR-kode</b> og hold telefonen stille, til begge dele er læst.</p><div class="sk-qrbox"><div id="aulaQr"></div><div class="sk-meta" id="aulaQrPart"></div></div>`;
    } else if (state === 'otp') body = `<p>Skriv denne kode i MitID-appen:</p><p class="sk-otp">${esc(l.otp || '')}</p>`;
    else if (state === 'approve') body = '<p class="sk-lstate">📱 Koden er læst. Godkend nu login i MitID-appen.</p>';
    else if (state === 'done') { body = '<p class="sk-lstate">✅ Logget ind. Aula-data hentes nu.</p>'; loginId = null; setTimeout(() => { if ($('#detail').open && $('#detailTitle').textContent.includes('Aula')) $('#detail').close(); }, 4000); }
    else { body = `<p>⚠️ ${esc(l.error || 'Login mislykkedes.')}</p><button type="button" class="add-btn wide" id="aulaRetry">Prøv igen</button>`; loginId = null; }
    window.Dash.detail('🔐 Log ind på Aula', body);
    if (state === 'qr') showQr(l.qr);
  }
  async function startLogin() {
    const id = (crypto.randomUUID && crypto.randomUUID()) || String(Date.now());
    loginId = id; loginAsked = Date.now(); stopQr();
    renderLogin();
    const { error } = await sb().from('aula_data').upsert({ key: 'login_request', data: { id, at: new Date().toISOString() }, updated_at: new Date().toISOString() });
    if (error) { loginId = null; window.Dash.detail('🔐 Log ind på Aula', `<p>⚠️ Kunne ikke sende anmodningen: ${esc(error.message)}</p>`); return; }
    const check = setInterval(() => { if (!loginId || !$('#detail').open) { clearInterval(check); return; } if (!rows.login || rows.login.request_id !== loginId) renderLogin(); }, 5000);
  }

  // Én ulæst besked som linje: ✉️ emne · dato. Tryk åbner listen over ulæste.
  function msgLine(m) {
    const d = m.last_updated ? new Date(m.last_updated) : null;
    const when = !d ? '' : sameDay(d, new Date()) ? hm(d) : d.toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
    return `<button type="button" class="sk-msg"><i>✉️</i><b>${esc(m.is_sensitive ? 'Følsom besked' : m.subject || '(uden emne)')}</b><span>${esc(when)}</span></button>`;
  }

  /* ---------- Popups ---------- */
  // Timer på samme tidspunkt (fx klasse + støttetime) vises på én linje: "BHK / STØ"
  function mergeSlots(list) {
    const out = [];
    for (const e of list) {
      const same = out.find((o) => o.lesson && e.lesson && +o.start === +e.start);
      if (same) { if (!same.title.split(' / ').includes(e.title)) same.title += ` / ${e.title}`; same.sub = same.sub || e.sub; }
      else out.push({ ...e, cancelled: /bortfald|aflyst/i.test(e.title) });
    }
    return out;
  }
  function kidDetail(i) {
    const c = children()[i]; if (!c) return;
    const evs = events(c); const hw = homework(c);
    const start = (() => { const d = dayStart(new Date()); const wd = d.getDay(); return wd === 0 || wd === 6 ? addDays(d, wd === 6 ? 2 : 1) : addDays(d, 1 - wd); })();
    let html = '<div class="sk-week">';
    for (let n = 0; n < 5; n++) {
      const d = addDays(start, n);
      const ds = evs.filter((e) => sameDay(e.start, d)); const hs = hw.filter((h) => h.due && sameDay(h.due, d));
      const today = sameDay(d, new Date());
      const pres = presenceText(c, d);
      html += `<div class="sk-wd${today ? ' today' : ''}"><div class="sk-wd-h">${esc(cap(d.toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'short' })))}</div>
        ${pres ? `<div class="sk-pres">${esc(cap(pres))}</div>` : ''}
        ${mergeSlots(ds).map((e) => `<div class="sk-l${e.lesson ? '' : ' ev'}${e.cancelled ? ' off' : ''}"><span>${e.allDay ? 'Hele dagen' : esc(hm(e.start))}</span>${esc(e.title)}${e.sub ? ' <em>vikar</em>' : ''}</div>`).join('') || (pres ? '' : '<div class="cal-empty">–</div>')}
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
    if (error) { rows = {}; card().hidden = true; renderSettings(); return; } // Tabellen findes ikke endnu: kortet holdes skjult
    rows = Object.fromEntries(data.map((r) => [r.key, r.data]));
    render(); renderSettings();
    renderLogin();
  }
  async function loadColors() {
    const { data } = await sb().from('chores_kids').select('name,color,position').order('position');
    kidOrder = (data || []).map((k) => first(k.name).toLowerCase());
    kidColors = Object.fromEntries((data || []).map((k) => [first(k.name).toLowerCase(), k.color]));
    if (loaded) render();
  }
  let t = null; const reload = () => { clearTimeout(t); t = setTimeout(load, loginId ? 50 : 400); };

  $('#school').addEventListener('click', (e) => {
    if (e.target.closest('.sk-msg')) { msgDetail(); return; }
    const k = e.target.closest('.sk-kid'); if (k) kidDetail(+k.dataset.kid);
  });
  $('#schoolMsgs').addEventListener('click', msgDetail);
  $('#aulaLogin').addEventListener('click', startLogin);
  document.addEventListener('click', (e) => { if (e.target.closest('#aulaWarn, #aulaRetry')) startLogin(); });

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
