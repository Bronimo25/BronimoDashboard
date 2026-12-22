// 🌙 I morgen: står i morgen-checklistens kort på Hjem fra middag, og hele dagen, når der ikke er en morgenliste.
// Aftaler (calendar.js), vejr (weather.js) og hvem der henter børnene (skole.js). Pakkelisten står i Skole-kortet. Tegnes af chores.js.
(() => {
  'use strict';
  const { $, esc, LOCALE, addDays } = window.Dash;
  const FROM_HOUR = 12;
  const MAX_ROWS = 8; // to kolonner a fire
  const BACK_MS = 5 * 60 * 1000; // så længe vises morgenlisten, når man selv har hentet den frem
  let morningUntil = 0;

  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const hm = (d) => d.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
  const tomorrow = (now = new Date()) => { const d = addDays(now, 1); d.setHours(0, 0, 0, 0); return d; };

  const active = (hasList, now = new Date()) => !hasList || (now.getHours() >= FROM_HOUR && now.getTime() >= morningUntil);

  function weather(day) {
    const W = window.Weather; const d = W && W.data && W.data.daily;
    const i = d && d.time ? d.time.indexOf(ymd(day)) : -1;
    if (i < 0) return '';
    const mm = d.precipitation_sum ? d.precipitation_sum[i] : 0;
    const [icon, text] = W.wmo(d.weather_code[i]);
    return `<span class="im-wx">${icon}<b>${Math.round(d.temperature_2m_min[i])}° til ${Math.round(d.temperature_2m_max[i])}°</b><small>${esc(text)}${mm >= 0.1 ? ` · ${esc(mm.toLocaleString(LOCALE, { maximumFractionDigits: 1 }))} mm` : ''}</small></span>`;
  }

  // Dagen som én liste i tidsrækkefølge: hele dage, aftaler og hvornår børnene hentes (Aula)
  function rows(day) {
    const list = (window.Calendar ? window.Calendar.day(1) : []).map(({ e, idx, color }) => ({
      at: e.allDay ? '' : hm(e.s), title: e.title, sub: e.calendar, color, idx,
    }));
    const S = window.Skole;
    if (S) S.children().forEach((c) => {
      const p = S.plan(c, day);
      if (!p || p.is_on_vacation || !p.exit_time) return;
      list.push({ at: String(p.exit_time).slice(0, 5).replace(':', '.'), title: `${S.first(c.name)} hentes`, sub: p.exit_with ? `af ${p.exit_with}` : '', color: S.kidColor(c), idx: -1 });
    });
    return list.sort((a, b) => a.at.localeCompare(b.at));
  }

  function html(hasList) {
    const day = tomorrow(); const list = rows(day);
    const shown = list.length > MAX_ROWS ? list.slice(0, MAX_ROWS - 1) : list;
    const status = window.Calendar && window.Calendar.status;
    const row = (r) => {
      const inner = `<span>${r.at ? esc(r.at) : 'Hele dagen'}</span><b>${esc(r.title)}</b><small>${esc(r.sub)}</small>`;
      return r.idx >= 0 ? `<button type="button" class="im-ev" data-ev="${r.idx}" style="--c:${esc(r.color)}">${inner}</button>` : `<div class="im-ev" style="--c:${esc(r.color)}">${inner}</div>`;
    };
    return `<div class="energy-title mo-title"><span>🌙 I morgen</span><span class="im-date">${esc(day.toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' }))}</span>${weather(day)}${hasList ? '<button type="button" class="pill-btn im-back" data-im="morning" aria-label="Vis morgen-checklisten">🌅</button>' : ''}</div>
      <div class="im-body${list.length > 4 ? ' two' : ''}">${shown.map(row).join('') || `<div class="cal-empty">${esc(status || 'Ingen aftaler i morgen')}</div>`}${list.length > shown.length ? `<button type="button" class="im-more" data-more="calendar">+${list.length - shown.length} mere ›</button>` : ''}</div>`;
  }

  window.IMorgen = { active, html };

  $('#morning').addEventListener('click', (e) => {
    if (e.target.closest('[data-im="morning"]')) { morningUntil = Date.now() + BACK_MS; document.dispatchEvent(new CustomEvent('imorgen:render')); }
  });
})();
