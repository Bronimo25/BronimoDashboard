// Familiens kalender fra iCloud via Supabase-funktionen "kalender" (som holder ICS-linkene hemmelige).
(() => {
  'use strict';
  const { LOCALE, $, esc, sameDay, cap, addDays } = window.Dash;
  const DAYS = 7;
  let view = 'week';
  let events = [];
  let status = 'Henter kalender…';

  const parse = (e) => {
    if (e.allDay) {
      const [y, m, d] = e.start.split('-').map(Number);
      const [y2, m2, d2] = e.end.split('-').map(Number);
      return { ...e, s: new Date(y, m - 1, d), e: new Date(y2, m2 - 1, d2) };
    }
    return { ...e, s: new Date(e.start), e: new Date(e.end) };
  };

  function eventsOn(day) {
    const next = addDays(day, 1);
    return events.filter((ev) => ev.allDay
      ? ev.s <= day && (ev.e > day || (sameDay(ev.s, day)))
      : ev.s < next && (ev.e > day || sameDay(ev.s, day)));
  }

  function render() {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const days = view === 'today' ? 1 : DAYS;
    let html = status ? `<div class="cal-empty">${esc(status)}</div>` : '';
    for (let i = 0; i < days; i++) {
      const d = addDays(today, i);
      const list = eventsOn(d).sort((a, b) => (b.allDay - a.allDay) || (a.s - b.s));
      const name = i === 0 ? 'I dag' : i === 1 ? 'I morgen'
        : cap(d.toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'short' }));
      html += `<div class="cal-day${i === 0 ? ' today' : ''}"><div class="cal-day-name">${esc(name)}</div>`;
      html += list.length ? list.map((e) => {
        const time = e.allDay ? 'Hele dagen'
          : sameDay(e.s, d) ? e.s.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' }) : 'Fortsat';
        return `<div class="event" style="--c:${esc(e.color)}">
          <span class="event-time">${esc(time)}</span>
          <span class="event-title">${esc(e.title)}${e.location ? `<div class="event-loc">${esc(e.location)}</div>` : ''}</span>
          <span class="event-who">${esc(e.calendar)}</span></div>`;
      }).join('') : '<div class="cal-empty">Ingen aftaler</div>';
      html += '</div>';
    }
    $('#calendar').innerHTML = html;
  }

  async function load() {
    try {
      const { data, error } = await window.sb.functions.invoke(`kalender?days=${DAYS + 1}`, { method: 'GET' });
      if (error) throw error;
      events = (data.events || []).map(parse);
      status = data.errors && data.errors.length ? `Kunne ikke hente: ${data.errors.join(', ')}` : '';
      $('#calNote').textContent = `Opdateret ${new Date().toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' })}`;
    } catch (e) {
      status = events.length ? '' : 'Kalenderen kunne ikke hentes lige nu.';
      $('#calNote').textContent = 'Kalenderen kunne ikke opdateres';
    }
    render();
  }

  document.querySelectorAll('.seg-btn').forEach((btn) => btn.addEventListener('click', () => {
    document.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
    view = btn.dataset.view;
    render();
  }));

  render();
  window.Auth.onReady(() => {
    load();
    setInterval(() => { if (!document.hidden) load(); }, 10 * 60 * 1000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
  });
})();
