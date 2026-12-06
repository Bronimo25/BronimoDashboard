// Familiens kalender fra iCloud (CalDAV) via Supabase-funktionen "kalender".
// Apple-ID og app-specifik adgangskode indtastes under ⚙️ og gemmes krypteret i Supabase.
(() => {
  'use strict';
  const { LOCALE, $, esc, sameDay, cap, addDays } = window.Dash;
  const DAYS = 7;
  const HIDDEN_KEY = 'bronimo.calendar.hidden';
  const VIEW_KEY = 'bronimo.calendar.view';
  const VIEW_DAYS = { today: 1, three: 3, week: 7 };
  const defaultView = () => (VIEW_DAYS[localStorage.getItem(VIEW_KEY)] ? localStorage.getItem(VIEW_KEY) : 'week');
  let view = defaultView();
  let events = [];
  let calendars = [];
  let status = 'Henter kalender…';
  let hidden = new Set(JSON.parse(localStorage.getItem(HIDDEN_KEY) || '[]'));

  const parse = (e) => {
    if (e.allDay) {
      const [y, m, d] = e.start.split('-').map(Number);
      const [y2, m2, d2] = e.end.split('-').map(Number);
      return { ...e, s: new Date(y, m - 1, d), e: new Date(y2, m2 - 1, d2) };
    }
    return { ...e, s: new Date(e.start), e: new Date(e.end) };
  };

  const MEAL_CAL = 'madplan';
  const isMeal = (ev) => ev.calendar.trim().toLowerCase() === MEAL_CAL;
  // Kalendere med "tømning" eller "skrald" i navnet vises kun i affaldswidgetten.
  const isWasteName = (n) => /tømning|skrald|affald/i.test(n);
  const isWaste = (ev) => isWasteName(ev.calendar);
  const special = (n) => n.trim().toLowerCase() === MEAL_CAL || isWasteName(n);

  function eventsOn(day, meals = false) {
    const next = addDays(day, 1);
    return events.filter((ev) => (meals ? isMeal(ev) : !isMeal(ev) && !isWaste(ev) && !hidden.has(ev.calendar)) && (ev.allDay
      ? ev.s <= day && (ev.e > day || sameDay(ev.s, day))
      : ev.s < next && (ev.e > day || sameDay(ev.s, day))));
  }

  // Én kolonne pr. kalender ved siden af hinanden; hver kolonne viser dagene lodret.
  function render() {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const days = VIEW_DAYS[view] || DAYS;
    const cols = calendars.filter((c) => !special(c.name) && !hidden.has(c.name));
    if (status || !cols.length) {
      $('#calendar').innerHTML = `<div class="cal-empty">${esc(status || 'Ingen kalendere valgt. Tryk på ⚙️.')}</div>`;
      $('#calendar').classList.remove('cal-cols');
      renderMeals(today);
      return;
    }
    $('#calendar').classList.add('cal-cols');
    $('#calendar').style.setProperty('--cols', cols.length);
    $('#calendar').innerHTML = cols.map((cal) => {
      let body = '';
      for (let i = 0; i < days; i++) {
        const d = addDays(today, i);
        const list = eventsOn(d).filter((e) => e.calendar === cal.name).sort((a, b) => (b.allDay - a.allDay) || (a.s - b.s));
        if (!list.length && i > 0) continue;
        const name = i === 0 ? 'I dag' : i === 1 ? 'I morgen'
          : cap(d.toLocaleDateString(LOCALE, { weekday: 'short', day: 'numeric', month: 'short' }));
        body += `<div class="cal-day${i === 0 ? ' today' : ''}"><div class="cal-day-name">${esc(name)}</div>`;
        body += list.length ? list.map((e) => {
          const time = e.allDay ? 'Hele dagen'
            : sameDay(e.s, d) ? e.s.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' }) : 'Fortsat';
          return `<div class="event" style="--c:${esc(cal.color)}">
            <span class="event-time">${esc(time)}</span>
            <span class="event-title">${esc(e.title)}${e.location ? `<div class="event-loc">${esc(e.location)}</div>` : ''}</span></div>`;
        }).join('') : '<div class="cal-empty">Ingen aftaler</div>';
        body += '</div>';
      }
      return `<div class="cal-col"><div class="cal-col-head"><span class="cal-dot" style="background:${esc(cal.color)}"></span>${esc(cal.name)}</div>
        <div class="cal-col-body">${body}</div></div>`;
    }).join('');
    renderMeals(today);
    renderWaste(today);
  }

  // Affald: næste tømning (og den efter) fra tømningskalenderen.
  function renderWaste(today) {
    const el = $('#waste');
    const byDay = new Map();
    events.filter(isWaste).forEach((e) => {
      const d = new Date(e.s); d.setHours(0, 0, 0, 0);
      if (d < today) return;
      const k = d.getTime();
      if (!byDay.has(k)) byDay.set(k, []);
      byDay.get(k).push(e.title);
    });
    const next = [...byDay.keys()].sort((a, b) => a - b).slice(0, 2);
    if (!next.length) { el.hidden = !calendars.some((c) => isWasteName(c.name)); el.innerHTML = '<div class="waste-when">Ingen tømning de næste 30 dage</div>'; return; }
    el.hidden = false;
    const label = (k) => {
      const d = new Date(k); const diff = Math.round((k - today) / 86400000);
      return diff === 0 ? 'I dag' : diff === 1 ? 'I morgen' : cap(d.toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'short' }));
    };
    const soon = Math.round((next[0] - today) / 86400000) <= 1;
    el.classList.toggle('soon', soon);
    el.innerHTML = `<div class="waste-icon">🗑️</div><div class="waste-text">
        <div class="waste-when">Næste tømning · <b>${esc(label(next[0]))}</b></div>
        <div class="waste-what">${byDay.get(next[0]).map((t) => `<span class="waste-chip">${esc(t)}</span>`).join('')}</div>
        ${next[1] ? `<div class="waste-later">Derefter ${esc(label(next[1]).toLowerCase())}: ${esc(byDay.get(next[1]).join(', '))}</div>` : ''}
      </div>`;
  }

  // Madplan: én heldagsbegivenhed pr. dag i kalenderen "Madplan"; titlen er dagens ret.
  function renderMeals(today) {
    const hasMealCal = calendars.some((c) => c.name.trim().toLowerCase() === MEAL_CAL);
    let html = '';
    for (let i = 0; i < 7; i++) {
      const d = addDays(today, i);
      const dish = eventsOn(d, true).map((e) => e.title).join(', ');
      const day = i === 0 ? 'I dag' : i === 1 ? 'I morgen' : cap(d.toLocaleDateString(LOCALE, { weekday: 'long' }));
      html += `<div class="meal${i === 0 ? ' today' : ''}">
        <div class="meal-day">${esc(day)} <span>${esc(d.toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' }))}</span></div>
        <div class="meal-dish${dish ? '' : ' empty'}">${esc(dish || 'Ikke planlagt')}</div></div>`;
    }
    $('#meals').innerHTML = html;
    $('#mealNote').textContent = calendars.length && !hasMealCal ? 'Fandt ingen kalender ved navn "Madplan"' : 'Fra kalenderen "Madplan"';
  }

  async function call(opts) {
    const { data, error } = await window.sb.functions.invoke(opts.path || 'kalender', opts.body
      ? { method: 'POST', body: opts.body } : { method: 'GET' });
    if (error) {
      let msg = 'Kalenderen svarer ikke';
      try { const j = await error.context.json(); if (j.error) msg = j.error; } catch { /* ignorer */ }
      throw new Error(msg);
    }
    return data;
  }

  async function load() {
    window.Dash.cardStatus('cal', 'loading');
    try {
      const data = await call({ path: 'kalender?days=31' }); // 31 dage, så næste tømning altid er med
      if (!data.configured) {
        events = []; calendars = [];
        status = 'Kalenderen er ikke sat op endnu. Tryk på ⚙️ for at forbinde iCloud.';
        window.Dash.cardStatus('cal', 'ok');
        $('#calNote').textContent = '';
      } else {
        events = (data.events || []).map(parse);
        calendars = data.calendars || [];
        status = data.errors && data.errors.length ? `Kunne ikke hente: ${data.errors.join(', ')}` : '';
        window.Dash.cardStatus('cal', data.errors && data.errors.length ? 'error' : 'ok', data.errors && data.errors.length ? 'Nogle kalendere kunne ikke hentes' : '', load);
        $('#calNote').textContent = `Opdateret ${new Date().toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' })}`;
      }
    } catch (e) {
      if (!events.length) status = e.message;
      $('#calNote').textContent = '';
      window.Dash.cardStatus('cal', 'error', 'Kalenderen svarer ikke', load);
    }
    render();
  }

  /* ---------- Indstillinger ---------- */
  const msg = (t, kind = '') => { const m = $('#calMsg'); m.textContent = t || ''; m.className = `settings-status ${kind}`; };

  function renderPicker() {
    $('#calPickerWrap').hidden = !calendars.length;
    $('#calPicker').innerHTML = calendars.filter((c) => !special(c.name)).map((c) => `<label class="pick">
      <input type="checkbox" value="${esc(c.name)}"${hidden.has(c.name) ? '' : ' checked'}>
      <span><span class="cal-dot" style="background:${esc(c.color)}"></span>${esc(c.name)}</span></label>`).join('');
  }

  async function openSettings() {
    $('#calPass').value = '';
    renderPicker();
    msg('Henter status…');
    try {
      const s = await call({ path: 'kalender?action=status' });
      if (s.configured) {
        calendars = s.calendars || calendars;
        $('#calUser').value = '';
        $('#calUser').placeholder = s.appleId;
        msg(`Forbundet som ${s.appleId} · ${calendars.length} kalendere`, 'ok');
      } else {
        msg('Ikke forbundet endnu.');
      }
      renderPicker();
    } catch (e) { msg(e.message, 'err'); }
  }

  $('#settingsBtn').addEventListener('click', () => { if (window.Auth.user) openSettings(); });

  $('#calSave').addEventListener('click', async () => {
    const appleId = $('#calUser').value.trim();
    const password = $('#calPass').value.trim();
    if (!appleId || !password) { msg('Udfyld Apple-ID og app-specifik adgangskode.', 'err'); return; }
    msg('Forbinder til iCloud…');
    try {
      const r = await call({ body: { action: 'save', appleId, password } });
      calendars = r.calendars || [];
      $('#calPass').value = '';
      $('#calUser').value = '';
      $('#calUser').placeholder = r.appleId;
      msg(`Forbundet som ${r.appleId} · ${calendars.length} kalendere`, 'ok');
      renderPicker();
      load();
    } catch (e) { msg(e.message, 'err'); }
  });

  $('#calClear').addEventListener('click', async () => {
    try {
      await call({ body: { action: 'clear' } });
      calendars = []; events = [];
      $('#calUser').placeholder = 'navn@icloud.com';
      msg('Apple-kalenderen er fjernet.');
      renderPicker();
      load();
    } catch (e) { msg(e.message, 'err'); }
  });

  $('#calPicker').addEventListener('change', () => {
    const shown = new Set([...$('#calPicker').querySelectorAll('input:checked')].map((i) => i.value));
    hidden = new Set(calendars.map((c) => c.name).filter((n) => !shown.has(n)));
    localStorage.setItem(HIDDEN_KEY, JSON.stringify([...hidden]));
    render();
  });

  // Visning: I dag / 3 dage / Uge. Standard vælges under ⚙️, og kortet vender tilbage til den efter 5 min.
  const calSegs = () => document.querySelectorAll('.card-calendar .seg-btn');
  function setView(v) {
    view = v;
    calSegs().forEach((b) => b.classList.toggle('active', b.dataset.view === v));
    render();
  }
  let viewTimer = null;
  calSegs().forEach((btn) => btn.addEventListener('click', () => {
    setView(btn.dataset.view);
    clearTimeout(viewTimer);
    viewTimer = setTimeout(() => setView(defaultView()), 5 * 60 * 1000);
  }));
  const markDefault = () => document.querySelectorAll('#calDefaultSeg .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.view === defaultView()));
  $('#calDefaultSeg').addEventListener('click', (e) => {
    const b = e.target.closest('.seg-btn'); if (!b) return;
    localStorage.setItem(VIEW_KEY, b.dataset.view);
    markDefault(); setView(b.dataset.view);
  });
  markDefault(); setView(view);

  render();
  window.Auth.onReady(() => {
    load();
    setInterval(() => { if (!document.hidden) load(); }, 10 * 60 * 1000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
  });
})();
