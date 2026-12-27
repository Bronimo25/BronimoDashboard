// 🌙 I morgen: står i morgen-checklistens kort på Hjem fra middag, og hele dagen, når der ikke er en morgenliste.
// Viser det, kalenderen ovenover ikke viser: vejret hen over dagen (weather.js), aftensmad og affald (calendar.js), hvem der
// henter børnene (skole.js) og opgaver med frist (todo.js). Aftalerne står kun i kalenderen (Runes valg 27. dec), og
// pakkelisten i Skole-kortet. Tegnes af chores.js.
(() => {
  'use strict';
  const { $, esc, LOCALE, addDays } = window.Dash;
  const FROM_HOUR = 12;
  const BACK_MS = 5 * 60 * 1000; // så længe vises morgenlisten, når man selv har hentet den frem
  let morningUntil = 0;

  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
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

  // Vejret hen over dagen: temperatur og regn i fire bidder. Regner det, vises ikonet for den vådeste time
  const PARTS = [['Morgen', 6, 10, 8], ['Middag', 10, 14, 12], ['Eftermiddag', 14, 18, 16], ['Aften', 18, 23, 20]]; // navn, fra, til, temperatur kl.
  function parts(day) {
    const W = window.Weather; const h = W && W.data && W.data.hourly;
    if (!h || !h.time) return [];
    const at = (hour) => h.time.indexOf(`${ymd(day)}T${String(hour).padStart(2, '0')}:00`);
    return PARTS.map(([name, from, to, hour]) => {
      const i = at(hour); if (i < 0) return null;
      const hours = Array.from({ length: to - from }, (_, k) => at(from + k)).filter((k) => k >= 0);
      const rain = hours.reduce((sum, k) => sum + (h.precipitation[k] || 0), 0);
      const wettest = hours.reduce((m, k) => (h.precipitation[k] > h.precipitation[m] ? k : m), i);
      const code = h.weather_code[rain >= 0.1 ? wettest : i];
      return { name, temp: Math.round(h.temperature_2m[i]), rain, icon: W.wmo(code, !h.is_day || h.is_day[i] !== 0)[0] };
    }).filter(Boolean);
  }

  function dinner(day) {
    const C = window.Calendar; const title = C ? C.meal(1) : '';
    const info = title && window.Mad && window.Mad.info ? window.Mad.info(ymd(day)) : null;
    const emoji = info && info.name.trim().toLowerCase() === title.trim().toLowerCase() && info.emoji;
    return { icon: emoji || '🍽️', title: title || (C && C.status) || 'Ikke planlagt', sub: 'Aftensmad', color: 'var(--p-faelles)', more: 'meals', empty: !title };
  }

  // Det, der skal huskes: affald, hvornår børnene hentes, og todo-opgaver med frist i morgen
  function remember(day) {
    const list = []; const C = window.Calendar; const S = window.Skole; const T = window.Todo;
    const waste = C ? C.wasteOn(1) : null;
    if (waste) list.push({ icon: waste.done ? '✅' : '🗑️', title: waste.text, sub: waste.done ? 'Sat ud' : 'Tømmes', color: waste.done ? 'var(--green-fill)' : 'var(--amber-fill)', act: 'waste' });
    if (S) S.children().forEach((c) => {
      const p = S.plan(c, day);
      if (!p || p.is_on_vacation || !p.exit_time) return;
      list.push({ icon: '🎒', title: `${S.first(c.name)} hentes ${String(p.exit_time).slice(0, 5).replace(':', '.')}`, sub: p.exit_with ? `af ${p.exit_with}` : '', color: S.kidColor(c) });
    });
    (T && T.dueOn ? T.dueOn(ymd(day)) : []).forEach((t) => list.push({ icon: '☑️', title: t.title, sub: t.assignee || '', color: t.assignee ? window.People.color(t.assignee, '#b4bbc8') : 'var(--accent-fill)' }));
    return list;
  }

  function row(r) {
    const inner = `<span>${esc(r.icon)}</span><b>${esc(r.title)}</b><small>${esc(r.sub)}</small>`;
    const attrs = `class="im-row${r.empty ? ' empty' : ''}" style="--c:${esc(r.color)}"`;
    return r.more || r.act ? `<button type="button" ${attrs} ${r.more ? `data-more="${r.more}"` : `data-im="${r.act}"`}>${inner}</button>` : `<div ${attrs}>${inner}</div>`;
  }

  function html(hasList) {
    const day = tomorrow(); const wx = parts(day); const list = remember(day);
    const mm = (n) => `${n.toLocaleString(LOCALE, { maximumFractionDigits: 1 })} mm`;
    return `<div class="energy-title mo-title"><span>🌙 I morgen</span><span class="im-date">${esc(day.toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' }))}</span>${weather(day)}${hasList ? '<button type="button" class="pill-btn im-back" data-im="morning" aria-label="Vis morgen-checklisten">🌅</button>' : ''}</div>
      ${wx.length ? `<div class="im-parts">${wx.map((p) => `<div class="im-part"><span>${esc(p.name)}</span><div>${p.icon}<b>${p.temp}°</b></div><small>${p.rain >= 0.1 ? esc(mm(p.rain)) : ''}</small></div>`).join('')}</div>` : ''}
      <div class="im-body${list.length > 2 ? ' two' : ''}">${row(dinner(day))}${list.map(row).join('') || '<div class="im-none">Intet særligt at huske</div>'}</div>`;
  }

  window.IMorgen = { active, html };

  $('#morning').addEventListener('click', (e) => {
    if (e.target.closest('[data-im="waste"]')) window.Calendar.showWaste();
    else if (e.target.closest('[data-im="morning"]')) { morningUntil = Date.now() + BACK_MS; document.dispatchEvent(new CustomEvent('imorgen:render')); }
  });
})();
