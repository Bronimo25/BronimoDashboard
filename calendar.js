// Familiens kalender fra iCloud (CalDAV) via Supabase-funktionen "kalender".
// Apple-ID og app-specifik adgangskode indtastes under ⚙️ og gemmes krypteret i Supabase.
(() => {
  'use strict';
  const { LOCALE, $, esc, sameDay, cap, addDays } = window.Dash;
  const DAYS = 7;
  const HIDDEN_KEY = 'bronimo.calendar.hidden';
  const VIEW_KEY = 'bronimo.calendar.view';
  const PAST_KEY = 'bronimo.calendar.hidePast';
  // Skjul begivenheder, hvis sluttidspunkt er passeret (heldagsbegivenheder vises altid). Standard: til.
  let hidePast = localStorage.getItem(PAST_KEY) !== '0';
  const VIEW_DAYS = { today: 1, three: 3, week: 7 };
  const small = () => window.matchMedia('(max-width: 768px)').matches;
  // Uden et valg under ⚙️: tidslinjen "I dag" på store skærme, ugen som liste på mobil
  const defaultView = () => (VIEW_DAYS[localStorage.getItem(VIEW_KEY)] ? localStorage.getItem(VIEW_KEY) : small() ? 'week' : 'today');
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

  const isOver = (ev, now = new Date()) => !ev.allDay && ev.e <= now;

  function eventsOn(day, meals = false) {
    const next = addDays(day, 1);
    const now = new Date();
    return events.filter((ev) => (meals ? isMeal(ev) : !isMeal(ev) && !isWaste(ev) && !hidden.has(ev.calendar) && !(hidePast && isOver(ev, now))) && (ev.allDay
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
      $('#calendar').classList.remove('cal-cols', 'cal-tl');
      renderMeals(today);
      renderWaste(today);
      document.dispatchEvent(new CustomEvent('dash:update'));
      return;
    }
    const timeline = view === 'today' && !small();
    $('#calendar').classList.toggle('cal-cols', !timeline);
    $('#calendar').classList.toggle('cal-tl', timeline);
    $('#calendar').style.setProperty('--cols', cols.length);
    $('#calendar').innerHTML = timeline ? timelineHtml(cols, today) : cols.map((cal) => {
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
          return `<div class="event" data-ev="${events.indexOf(e)}" style="--c:${esc(colorOf(cal.name))}">
            <span class="event-time">${esc(time)}</span>
            <span class="event-title">${esc(e.title)}${e.location ? `<div class="event-loc">${esc(e.location)}</div>` : ''}</span></div>`;
        }).join('') : `<div class="cal-empty">${i === 0 && hidePast && events.some((e) => e.calendar === cal.name && isOver(e) && sameDay(e.e, d)) ? 'Ingen flere aftaler i dag' : 'Ingen aftaler'}</div>`;
        body += '</div>';
      }
      return `<div class="cal-col"><div class="cal-col-head"><span class="cal-dot" style="background:${esc(colorOf(cal.name))}"></span>${esc(cal.name)}</div>
        <div class="cal-col-body">${body}</div></div>`;
    }).join('');
    renderMeals(today);
    renderWaste(today);
    document.dispatchEvent(new CustomEvent('dash:update')); // mobilens I dag-kort (mobile.js)
  }

  /* ---------- I dag som tidslinje (kun store skærme): én kolonne pr. kalender, rød streg ved nu ---------- */
  const MIN_BLOCK = 60; // minutter: så meget plads får en kort aftale mindst
  const clock = (d) => d.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
  // Placerer en dags aftaler: { from, to } er de viste timer (mindst 7-22), og hver aftale får minutter fra midnat
  // samt en bane, så aftaler på samme tid i samme kalender står ved siden af hinanden.
  function layoutDay(lists, day, now) {
    const next = addDays(day, 1);
    // Klokkeslæt i stedet for forløbne minutter, så dage med sommertidsskift også passer
    const mins = (d) => (d <= day ? 0 : d >= next ? 1440 : d.getHours() * 60 + d.getMinutes());
    const cols = lists.map((list) => {
      const out = list.map((e) => { const s = Math.min(mins(e.s), 1440 - MIN_BLOCK); return { e, s, end: Math.max(mins(e.e), s + MIN_BLOCK) }; }).sort((a, b) => a.s - b.s || b.end - a.end);
      let group = []; let until = -1;
      const close = () => { const n = Math.max(0, ...group.map((x) => x.lane + 1)); group.forEach((x) => { x.lanes = n; }); group = []; };
      out.forEach((x) => {
        if (x.s >= until) close();
        const taken = new Set(group.filter((g) => g.end > x.s).map((g) => g.lane));
        x.lane = 0; while (taken.has(x.lane)) x.lane += 1;
        group.push(x); until = Math.max(until, x.end);
      });
      close();
      return out;
    });
    const all = cols.flat(); const n = mins(now);
    return {
      cols,
      from: Math.floor(Math.min(7 * 60, n, ...all.map((x) => x.s)) / 60),
      to: Math.ceil(Math.max(22 * 60, n, ...all.map((x) => x.end)) / 60),
    };
  }
  const dayEvents = (d, cal) => events.filter((ev) => ev.calendar === cal.name && (ev.allDay
    ? ev.s <= d && (ev.e > d || sameDay(ev.s, d))
    : ev.s < addDays(d, 1) && (ev.e > d || sameDay(ev.s, d))));
  const evAttr = (e) => `data-ev="${events.indexOf(e)}" style="--c:${esc(colorOf(e.calendar))}`;
  let tlRange = null; // { from, to } for den tegnede tidslinje
  const nowPct = (now) => ((now.getHours() * 60 + now.getMinutes()) / 60 - tlRange.from) / (tlRange.to - tlRange.from) * 100;
  function timelineHtml(cols, today) {
    const now = new Date();
    const lists = cols.map((c) => dayEvents(today, c));
    const lay = layoutDay(lists.map((l) => l.filter((e) => !e.allDay)), today, now);
    tlRange = { from: lay.from, to: lay.to };
    const span = (lay.to - lay.from) * 60;
    const pct = (m) => (m / span * 100).toFixed(3);
    const hours = []; for (let h = lay.from + 1; h < lay.to; h++) if (h % 2 === 0 && Math.abs(h * 60 - now.getHours() * 60 - now.getMinutes()) >= 45) hours.push(h);
    const top = nowPct(now).toFixed(3);
    const block = (x) => {
      const time = `${sameDay(x.e.s, today) ? clock(x.e.s) : '…'}–${sameDay(x.e.e, today) ? clock(x.e.e) : '…'}`;
      const long = x.end - x.s >= 80;
      return `<button type="button" class="tl-ev${long ? ' long' : ''}${isOver(x.e, now) ? ' past' : ''}" ${evAttr(x.e)};top:${pct(x.s - lay.from * 60)}%;height:${pct(x.end - x.s)}%;left:${(x.lane / x.lanes * 100).toFixed(2)}%;width:${(100 / x.lanes).toFixed(2)}%">
        <span><b>${esc(x.e.title)}</b> <small>${esc(time)}${long && x.e.location ? ` · ${esc(x.e.location)}` : ''}</small></span></button>`;
    };
    const allDay = lists.map((l) => l.filter((e) => e.allDay));
    // De næste dage med aftaler, så man ikke mister overblikket over ugen
    const coming = [];
    for (let i = 1; i < DAYS && coming.length < 4; i++) {
      const d = addDays(today, i);
      const list = cols.flatMap((c) => dayEvents(d, c)).sort((a, b) => (b.allDay - a.allDay) || (a.s - b.s));
      if (list.length) coming.push({ name: i === 1 ? 'I morgen' : cap(d.toLocaleDateString(LOCALE, { weekday: 'long' })), list, d });
    }
    return `<div class="tl" style="--hours:${lay.to - lay.from}">
      <span></span>${cols.map((c) => `<div class="tl-name"><span class="cal-dot" style="background:${esc(colorOf(c.name))}"></span>${esc(c.name)}</div>`).join('')}
      ${allDay.some((l) => l.length) ? `<span class="tl-all-lbl">Hele dagen</span>${allDay.map((l) => `<div class="tl-all">${l.map((e) => `<button type="button" class="tl-chip" ${evAttr(e)}">${esc(e.title)}</button>`).join('')}</div>`).join('')}` : ''}
      <div class="tl-axis">${hours.map((h) => `<span style="top:${pct((h - lay.from) * 60)}%">${h}</span>`).join('')}<span class="tl-clock" style="top:${top}%">${esc(clock(now))}</span></div>
      ${lay.cols.map((l) => `<div class="tl-col"><i class="tl-now" style="top:${top}%"></i>${l.map(block).join('')}</div>`).join('')}</div>
      ${coming.length ? `<div class="tl-next">${coming.map(({ name, list, d }) => `<div class="tl-day"><b>${esc(name)}</b>${list.slice(0, 3).map((e) => `<button type="button" class="tl-row" ${evAttr(e)}"><i></i><span>${!e.allDay && sameDay(e.s, d) ? `${esc(clock(e.s))} ` : ''}${esc(e.title)}</span></button>`).join('')}${list.length > 3 ? `<button type="button" class="tl-row more" data-more="calendar">+${list.length - 3} mere</button>` : ''}</div>`).join('')}</div>` : ''}`;
  }
  // Flytter kun stregen, så kortet ikke tegnes om hvert minut
  function moveNow() {
    const el = $('#calendar'); if (!el.classList.contains('cal-tl') || !tlRange) return;
    const now = new Date(); const top = `${nowPct(now).toFixed(3)}%`;
    el.querySelectorAll('.tl-now').forEach((n) => { n.style.top = top; });
    const c = el.querySelector('.tl-clock'); if (c) { c.style.top = top; c.textContent = clock(now); }
  }

  // Affald: næste tømning (og den efter) fra tømningskalenderen.
  // Fra kl. 15 dagen før (og til kl. 9 på tømningsdagen) bliver kortet orange med "Sæt ud i aften",
  // og der kommer et banner øverst på Hjem. "Sat ud ✓" gemmes i Supabase (waste_putout), så alle skærme følger med.
  const ALERT_FROM = 15; // kl. dagen før
  const ALERT_UNTIL = 9; // kl. på tømningsdagen
  const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  let putout = new Map(); // 'YYYY-MM-DD' -> { done_by, done_at }
  let putoutLocal = false; // tabellen findes ikke endnu: gem kun på denne skærm
  const LOCAL_PUTOUT = 'bronimo.waste.putout';

  function wasteDays(today) {
    const byDay = new Map();
    events.filter(isWaste).forEach((e) => {
      const d = new Date(e.s); d.setHours(0, 0, 0, 0);
      if (d < today) return;
      const k = d.getTime();
      if (!byDay.has(k)) byDay.set(k, []);
      if (!byDay.get(k).includes(e.title)) byDay.get(k).push(e.title);
    });
    return byDay;
  }

  // Den tømning, der skal sættes ud til nu (eller null).
  function wasteAlert(now = new Date()) {
    const today = new Date(now); today.setHours(0, 0, 0, 0);
    const byDay = wasteDays(today);
    const h = now.getHours();
    for (const [k, types] of byDay) {
      const diff = Math.round((k - today) / 86400000);
      if ((diff === 1 && h >= ALERT_FROM) || (diff === 0 && h < ALERT_UNTIL)) {
        const key = dayKey(new Date(k));
        return { key, types, tonight: diff === 1, done: putout.get(key) || null };
      }
    }
    return null;
  }

  const typesText = (types) => (types.length > 1 ? `${types.slice(0, -1).join(', ')} og ${types[types.length - 1]}` : types[0] || 'Skrald');

  function renderWaste(today) {
    const el = $('#waste');
    const byDay = wasteDays(today);
    const next = [...byDay.keys()].sort((a, b) => a - b).slice(0, 2);
    const alert = wasteAlert();
    renderWasteBanner(alert);
    el.classList.remove('alert', 'putout');
    if (!next.length) { el.hidden = !calendars.some((c) => isWasteName(c.name)); el.classList.remove('soon'); el.innerHTML = '<div class="waste-when">Ingen tømning de næste 30 dage</div>'; return; }
    el.hidden = false;
    const label = (k) => {
      const d = new Date(k); const diff = Math.round((k - today) / 86400000);
      return diff === 0 ? 'I dag' : diff === 1 ? 'I morgen' : cap(d.toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'short' }));
    };
    const soon = Math.round((next[0] - today) / 86400000) <= 1;
    el.classList.toggle('soon', soon && !alert);
    const chips = byDay.get(next[0]).map((t) => `<span class="waste-chip">${esc(t)}</span>`).join('');
    const later = next[1] ? `<div class="waste-later">Derefter ${esc(label(next[1]).toLowerCase())}: ${esc(byDay.get(next[1]).join(', '))}</div>` : '';
    if (alert && alert.done) {
      el.classList.add('putout');
      el.innerHTML = `<div class="waste-icon">✅</div><div class="waste-text">
        <div class="waste-when"><b>Sat ud</b> · tømning ${esc(alert.tonight ? 'i morgen' : 'i dag')}</div>
        <div class="waste-what">${chips}</div>${later}</div>`;
    } else if (alert) {
      el.classList.add('alert');
      el.innerHTML = `<div class="waste-icon">🗑️</div><div class="waste-text">
        <div class="waste-when"><b>${alert.tonight ? 'Sæt ud i aften' : 'Sæt ud nu'}</b> · tømning ${esc(alert.tonight ? 'i morgen' : 'i dag')}</div>
        <div class="waste-what">${chips}</div></div>`;
    } else {
      el.innerHTML = `<div class="waste-icon">🗑️</div><div class="waste-text">
        <div class="waste-when">Næste tømning · <b>${esc(label(next[0]))}</b></div>
        <div class="waste-what">${chips}</div>${later}</div>`;
    }
  }

  function renderWasteBanner(alert) {
    const b = $('#wasteBanner');
    if (!b) return; // ældre index.html i cachen
    const show = !!(alert && !alert.done);
    b.hidden = !show;
    if (!show) { b.innerHTML = ''; return; }
    const what = typesText(alert.types);
    b.dataset.day = alert.key;
    b.innerHTML = `<span class="wb-icon">🗑️</span>
      <span class="wb-text"><b>${alert.tonight ? 'Husk at sætte skraldespanden ud i aften' : 'Skraldespanden skal ud nu'}</b>
      <span class="wb-what">${esc(what)} tømmes ${alert.tonight ? 'i morgen' : 'i dag'}</span></span>
      <button class="wb-btn" data-putout="${esc(alert.key)}">Sat ud ✓</button>`;
  }

  async function loadPutout() {
    const since = new Date(); since.setDate(since.getDate() - 1);
    const { data, error } = await window.sb.from('waste_putout').select('pickup_date, done_by, done_at').gte('pickup_date', dayKey(since));
    if (error) {
      putoutLocal = true;
      putout = new Map(Object.entries(JSON.parse(localStorage.getItem(LOCAL_PUTOUT) || '{}')));
    } else {
      putoutLocal = false;
      putout = new Map(data.map((r) => [r.pickup_date, r]));
    }
    renderWaste(new Date(new Date().setHours(0, 0, 0, 0)));
  }

  async function setPutout(key, done) {
    const me = window.Auth ? window.Auth.user : null;
    if (done) putout.set(key, { done_by: me && me.displayName, done_at: new Date().toISOString() });
    else putout.delete(key);
    renderWaste(new Date(new Date().setHours(0, 0, 0, 0)));
    if (!putoutLocal) {
      const q = window.sb.from('waste_putout');
      const { error } = done
        ? await q.upsert({ pickup_date: key, done_by: me && me.displayName, done_at: new Date().toISOString() })
        : await q.delete().eq('pickup_date', key);
      if (!error) return;
      putoutLocal = true;
    }
    localStorage.setItem(LOCAL_PUTOUT, JSON.stringify(Object.fromEntries(putout)));
  }

  // Madplan: én heldagsbegivenhed pr. dag i kalenderen "Madplan"; titlen er dagens ret.
  let mealsHtml = '';
  function renderMeals(today) {
    const hasMealCal = calendars.some((c) => c.name.trim().toLowerCase() === MEAL_CAL);
    let html = '';
    for (let i = 0; i < 7; i++) {
      const d = addDays(today, i);
      const dish = eventsOn(d, true).map((e) => e.title).join(', ');
      const day = i === 0 ? 'I dag' : i === 1 ? 'I morgen' : cap(d.toLocaleDateString(LOCALE, { weekday: 'long' }));
      // Fra madappen (mad.js): emoji og kcal, når kalenderens ret er den samme som i madplanen
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const info = dish && window.Mad ? window.Mad.info(key) : null;
      const m = info && info.name.trim().toLowerCase() === dish.trim().toLowerCase() ? info : null;
      const kcal = m && m.kcal ? ` · ${esc(Number(m.kcal).toLocaleString(LOCALE))} kcal` : '';
      const cook = i === 0 && m ? cookInfo(m.minutes) : null;
      html += `<div class="meal${i === 0 ? ' today' : ''}" data-more="meals">${m && m.emoji ? `<span class="meal-emo">${esc(m.emoji)}</span>` : ''}
        <div class="meal-txt"><div class="meal-day">${i === 0 ? `I aften <span>${kcal}</span>` : `${esc(day)} <span>${esc(d.toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' }))}</span>`}</div>
        <div class="meal-dish${dish ? '' : ' empty'}">${esc(dish || 'Ikke planlagt')}</div></div>
        ${cook ? `<div class="meal-cook"><b>${esc(cook.main)}</b><span>${esc(cook.sub)}</span></div>` : ''}</div>`;
    }
    if (html !== mealsHtml) { mealsHtml = html; $('#meals').innerHTML = html; }
    $('#mealNote').textContent = calendars.length && !hasMealCal ? 'Fandt ingen kalender ved navn "Madplan"' : 'Fra kalenderen "Madplan"';
  }

  // "Start kl. 17.10" ud fra opskriftens tid og spisetiden (⚙️ → Aftensmad). Efter spisetid vises intet.
  const DINNER_KEY = 'bronimo.dinner';
  const dinnerMins = () => { const v = Number(localStorage.getItem(DINNER_KEY)); return v >= 12 * 60 && v <= 22 * 60 ? v : 18 * 60; };
  const minsText = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}.${String(m % 60).padStart(2, '0')}`;
  function cookInfo(minutes, now = new Date()) {
    const n = now.getHours() * 60 + now.getMinutes(); const eat = dinnerMins(); const len = Number(minutes) || 0;
    if (n >= eat) return null;
    const at = `kl. ${minsText(eat)}`;
    if (!len) return { main: `Spises ${at}`, sub: '' };
    const start = Math.floor((eat - len) / 5) * 5;
    return n < start ? { main: `Start kl. ${minsText(start)}`, sub: `${len} min · spises ${at}` } : { main: `Spises ${at}`, sub: `${len} min i køkkenet` };
  }
  function renderDinner() { const el = $('#dinnerVal'); if (el) el.textContent = minsText(dinnerMins()); }
  [['#dinnerMinus', -15], ['#dinnerPlus', 15]].forEach(([id, step]) => {
    const b = $(id); if (!b) return; // ældre index.html i cachen
    b.addEventListener('click', () => { localStorage.setItem(DINNER_KEY, Math.min(22 * 60, Math.max(12 * 60, dinnerMins() + step))); renderDinner(); window.Calendar.rerender(); });
  });
  renderDinner();

  /* ---------- Detaljer (popup) ---------- */
  const { detail } = window.Dash;
  const fmtTime = (d) => d.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
  const fmtDay = (d) => cap(d.toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' }));
  const dayLabel = (d, today) => {
    const diff = Math.round((d - today) / 86400000);
    return diff === 0 ? 'I dag' : diff === 1 ? 'I morgen' : fmtDay(d);
  };
  const colorOf = (name) => window.People.color(name, (calendars.find((c) => c.name === name) || {}).color);

  function eventDetail(e) {
    let when;
    if (e.allDay) {
      const last = addDays(e.e, -1);
      when = sameDay(e.s, last) || e.e <= e.s ? `${fmtDay(e.s)} · hele dagen` : `${fmtDay(e.s)} – ${fmtDay(last)}`;
    } else if (sameDay(e.s, e.e)) {
      const mins = Math.round((e.e - e.s) / 60000);
      const dur = mins >= 60 ? `${Math.floor(mins / 60)} t${mins % 60 ? ` ${mins % 60} min` : ''}` : `${mins} min`;
      when = `${fmtDay(e.s)} · ${fmtTime(e.s)}–${fmtTime(e.e)} (${dur})`;
    } else when = `${fmtDay(e.s)} ${fmtTime(e.s)} – ${fmtDay(e.e)} ${fmtTime(e.e)}`;
    detail(esc(e.title), `<div class="dt-rows">
      <div class="dt-row"><span>🕒</span><div>${esc(when)}</div></div>
      ${e.location ? `<div class="dt-row"><span>📍</span><div>${esc(e.location)}</div></div>` : ''}
      <div class="dt-row"><span class="cal-dot" style="background:${esc(colorOf(e.calendar))}"></span><div>${esc(e.calendar)}</div></div>
    </div>`);
  }

  // Månedskalender i popuppen (Runes ønske 14. dec): uger som rækker med ugenummer, aftaler som farvede linjer i hver dag,
  // madplanen nederst i dagen og den valgte dags aftaler i en kolonne til højre. ‹ › skifter måned.
  const dkey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const isoWeek = (d) => { const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); const n = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - n); return Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 86400000 + 1) / 7); };
  const monthCache = new Map(); // gridStart -> parsed events
  const mv = { month: null, sel: null, list: [] };
  function onDay(list, day, meals = false) {
    const next = addDays(day, 1);
    return list.filter((ev) => (meals ? isMeal(ev) : !isMeal(ev) && !isWaste(ev) && !hidden.has(ev.calendar)) && (ev.allDay
      ? ev.s <= day && (ev.e > day || sameDay(ev.s, day))
      : ev.s < next && (ev.e > day || sameDay(ev.s, day))))
      .sort((x, y) => (y.allDay - x.allDay) || (x.s - y.s));
  }
  const gridStartOf = (m) => { const first = new Date(m.getFullYear(), m.getMonth(), 1); return addDays(first, -((first.getDay() + 6) % 7)); };
  async function monthEvents(start) {
    const k = dkey(start);
    if (monthCache.has(k)) return monthCache.get(k);
    let list = events;
    try {
      const data = await call({ path: `kalender?from=${k}&days=42` });
      if (data && data.events) {
        list = data.events.map(parse);
        // Ældre udgave af funktionen kender ikke "from": læg de allerede hentede aftaler til, så intet forsvinder.
        const seen = new Set(list.map((e) => `${e.calendar}|${e.title}|${e.start}`));
        list = list.concat(events.filter((e) => !seen.has(`${e.calendar}|${e.title}|${e.start}`)));
      }
    } catch { /* brug det, vi har */ }
    monthCache.set(k, list);
    setTimeout(() => monthCache.delete(k), 10 * 60 * 1000);
    return list;
  }
  function monthHtml(list) {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const m = mv.month; const start = gridStartOf(m);
    const weeks = Math.ceil(((new Date(m.getFullYear(), m.getMonth() + 1, 0) - start) / 86400000 + 1) / 7);
    const MAX = 4;
    mv.list = list;
    let cells = '';
    for (let w = 0; w < weeks; w++) {
      cells += `<div class="mc-wk">${isoWeek(addDays(start, w * 7))}</div>`;
      for (let i = 0; i < 7; i++) {
        const d = addDays(start, w * 7 + i);
        const evs = onDay(list, d);
        const meal = onDay(list, d, true).map((e) => e.title).join(', ');
        const lines = evs.slice(0, MAX).map((e) => `<div class="mc-ev${e.allDay ? ' all' : ''}" style="--c:${esc(colorOf(e.calendar))}">${e.allDay ? '' : `<span class="mc-t">${esc(sameDay(e.s, d) ? fmtTime(e.s) : '…')}</span>`}<span class="mc-n">${esc(e.title)}</span></div>`).join('');
        const more = evs.length > MAX ? `<div class="mc-more">+${evs.length - MAX} mere</div>` : '';
        const cls = ['mc-day', d.getMonth() !== m.getMonth() ? 'out' : '', sameDay(d, today) ? 'today' : '', d < today ? 'past' : '', mv.sel && sameDay(d, mv.sel) ? 'sel' : '', i >= 5 ? 'we' : ''].filter(Boolean).join(' ');
        cells += `<button type="button" class="${cls}" data-mday="${dkey(d)}"><span class="mc-num">${d.getDate()}</span>${lines}${more}${meal ? `<span class="mc-meal">🍽️ ${esc(meal)}</span>` : ''}</button>`;
      }
    }
    const sel = mv.sel || today;
    const sl = onDay(list, sel);
    const selMeal = onDay(list, sel, true).map((e) => e.title).join(', ');
    const side = `<div class="mc-side"><div class="mc-side-h">${esc(cap(sel.toLocaleDateString(LOCALE, { weekday: 'long' })))}<small>${esc(sel.toLocaleDateString(LOCALE, { day: 'numeric', month: 'long' }))}</small></div>
      ${selMeal ? `<div class="mc-side-meal">🍽️ ${esc(selMeal)}</div>` : ''}
      ${sl.length ? sl.map((e) => `<div class="event" data-mev="${list.indexOf(e)}" style="--c:${esc(colorOf(e.calendar))}">
        <span class="event-time">${esc(e.allDay ? 'Hele dagen' : sameDay(e.s, sel) ? `${fmtTime(e.s)}–${fmtTime(e.e)}` : 'Fortsat')}</span>
        <span class="event-title">${esc(e.title)}${e.location ? `<div class="event-loc">${esc(e.location)}</div>` : ''}<div class="event-loc">${esc(e.calendar)}</div></span></div>`).join('') : '<div class="cal-empty">Ingen aftaler.</div>'}</div>`;
    const head = ['Man', 'Tir', 'Ons', 'Tor', 'Fre', 'Lør', 'Søn'].map((n) => `<div class="mc-h">${n}</div>`).join('');
    return `<div class="mc"><div class="mc-grid" style="--weeks:${weeks}"><div class="mc-h"></div>${head}${cells}</div>${side}</div>`;
  }
  async function showMonth() {
    const m = mv.month;
    const nav = `<span class="mc-nav"><button type="button" class="pill-btn" data-mnav="-1" aria-label="Forrige måned">‹</button><b>${esc(cap(m.toLocaleDateString(LOCALE, { month: 'long', year: 'numeric' })))}</b><button type="button" class="pill-btn" data-mnav="1" aria-label="Næste måned">›</button><button type="button" class="pill-btn" data-mnav="0">I dag</button></span>`;
    const title = `📅 Kalender ${nav}`;
    const k = dkey(gridStartOf(m));
    if (!monthCache.has(k)) detail(title, `<div class="mc-wrap">${monthHtml(events)}</div>`);
    const list = await monthEvents(gridStartOf(m));
    if (!$('#detail').open || dkey(gridStartOf(mv.month)) !== k) return;
    detail(title, `<div class="mc-wrap">${monthHtml(list)}</div>`);
  }
  function agendaDetail() {
    const t = new Date(); t.setHours(0, 0, 0, 0);
    mv.month = new Date(t.getFullYear(), t.getMonth(), 1); mv.sel = t;
    $('#detail').classList.add('detail-month');
    showMonth();
  }
  $('#detail').addEventListener('close', () => $('#detail').classList.remove('detail-month'));
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#detail.detail-month')) return;
    const nav = e.target.closest('[data-mnav]');
    if (nav) {
      const n = Number(nav.dataset.mnav);
      const t = new Date(); t.setHours(0, 0, 0, 0);
      mv.month = n ? new Date(mv.month.getFullYear(), mv.month.getMonth() + n, 1) : new Date(t.getFullYear(), t.getMonth(), 1);
      mv.sel = n ? (mv.month.getMonth() === t.getMonth() && mv.month.getFullYear() === t.getFullYear() ? t : mv.month) : t;
      showMonth(); return;
    }
    const ev = e.target.closest('[data-mev]');
    if (ev && mv.list[Number(ev.dataset.mev)]) { $('#detail').classList.remove('detail-month'); eventDetail(mv.list[Number(ev.dataset.mev)]); return; }
    const day = e.target.closest('[data-mday]');
    if (day) { const [y, mo, d] = day.dataset.mday.split('-').map(Number); mv.sel = new Date(y, mo - 1, d); $('#detailBody').innerHTML = `<div class="mc-wrap">${monthHtml(mv.list)}</div>`; }
  });

  function mealsDetail() {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    let html = '<div class="dt-meals">';
    for (let i = 0; i < 31; i++) {
      const d = addDays(today, i);
      const dish = eventsOn(d, true).map((e) => e.title).join(', ');
      if (d.getDay() === 1 && i > 0) html += '<div class="dt-week"></div>';
      html += `<div class="dt-meal${i === 0 ? ' today' : ''}"><span>${esc(dayLabel(d, today))}</span><b class="${dish ? '' : 'empty'}">${esc(dish || 'Ikke planlagt')}</b></div>`;
    }
    detail('🍽️ Madplan · næste 30 dage', `${html}</div>`);
  }

  function wasteDetail() {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const byDay = wasteDays(today);
    const keys = [...byDay.keys()].sort((a, b) => a - b);
    const alert = wasteAlert();
    let top = '';
    if (alert && alert.done) {
      const t = alert.done.done_at ? new Date(alert.done.done_at).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' }) : '';
      top = `<div class="wd-status ok">✅ Sat ud${alert.done.done_by ? ` af ${esc(alert.done.done_by)}` : ''}${t ? ` kl. ${esc(t)}` : ''}
        <button class="pill-btn" data-putout-undo="${esc(alert.key)}">Fortryd</button></div>`;
    } else if (alert) {
      top = `<div class="wd-status">🗑️ ${alert.tonight ? 'Sæt ud i aften' : 'Sæt ud nu'}: ${esc(typesText(alert.types))}
        <button class="wb-btn" data-putout="${esc(alert.key)}">Sat ud ✓</button></div>`;
    }
    detail('🗑️ Tømning · næste 30 dage', top + (keys.length ? `<div class="dt-rows">${keys.map((k) => `<div class="dt-row"><div class="dt-when">${esc(dayLabel(new Date(k), today))}</div><div class="waste-what">${byDay.get(k).map((t) => `<span class="waste-chip">${esc(t)}</span>`).join('')}</div></div>`).join('')}</div>`
      : '<div class="cal-empty">Ingen tømning de næste 30 dage.</div>'));
  }

  document.addEventListener('click', (e) => {
    const po = e.target.closest('[data-putout], [data-putout-undo]');
    if (po) {
      const done = po.hasAttribute('data-putout');
      setPutout(done ? po.dataset.putout : po.dataset.putoutUndo, done);
      if ($('#detail').open && e.target.closest('#detail')) wasteDetail();
      return;
    }
    const ev = e.target.closest('[data-ev]');
    if (ev && events[Number(ev.dataset.ev)]) { eventDetail(events[Number(ev.dataset.ev)]); return; }
    if (e.target.closest('[data-more="calendar"]')) agendaDetail();
    else if (e.target.closest('[data-more="meals"], .card-meals .card-head')) mealsDetail();
    else if (e.target.closest('#waste')) wasteDetail();
  });

  // Ét stille genforsøg ved serverfejl (5xx/netværk), før fejlen vises
  async function call(opts, retry = true) {
    const { data, error } = await window.sb.functions.invoke(opts.path || 'kalender', opts.body
      ? { method: 'POST', body: opts.body } : { method: 'GET' });
    if (error) {
      const st = error.context && error.context.status;
      if (retry && !opts.body && (!st || st >= 500)) {
        await new Promise((r) => setTimeout(r, 2500));
        return call(opts, false);
      }
      let msg = 'Kalenderen svarer ikke';
      try { const j = await error.context.json(); if (j.error) msg = j.error; } catch { /* ignorer */ }
      throw new Error(msg);
    }
    return data;
  }

  // Stemmeassistenten genindlæser efter at have skrevet i kalenderen
  window.Calendar = {
    reload: () => load(), names: () => calendars.map((c) => c.name), rerender: () => { const t = new Date(); t.setHours(0, 0, 0, 0); renderMeals(t); },
    // Til mobilens I dag-kort: kommende aftaler (i dag og i morgen), dagens ret og status
    upcoming(max = 4) {
      const today = new Date(); today.setHours(0, 0, 0, 0);
      const seen = new Set(); const out = [];
      for (let i = 0; i < 2; i++) {
        const d = addDays(today, i);
        eventsOn(d).sort((a, b) => (b.allDay - a.allDay) || (a.s - b.s)).forEach((e) => {
          if (seen.has(e) || (i === 1 && e.s < d)) return;
          seen.add(e); out.push({ e, idx: events.indexOf(e), day: i, color: colorOf(e.calendar) });
        });
      }
      return out.slice(0, max);
    },
    // Næste aftale med klokkeslæt i dag eller i morgen: { e, idx, day, color, mins } (minutter til den starter)
    next() {
      const now = new Date(); const today = new Date(now); today.setHours(0, 0, 0, 0); const end = addDays(today, 2);
      const e = events.filter((x) => !x.allDay && !isMeal(x) && !isWaste(x) && !hidden.has(x.calendar) && x.s > now && x.s < end).sort((a, b) => a.s - b.s)[0];
      return e ? { e, idx: events.indexOf(e), day: sameDay(e.s, now) ? 0 : 1, color: colorOf(e.calendar), mins: Math.ceil((e.s - now) / 60000) } : null;
    },
    layoutDay, cook: cookInfo,
    waste: () => { const a = wasteAlert(); return a && !a.done ? { ...a, text: typesText(a.types) } : null; },
    showWaste: () => wasteDetail(),
    count: () => { const t = new Date(); t.setHours(0, 0, 0, 0); return eventsOn(t).length; },
    meal(offset = 0) { const t = addDays(new Date(new Date().setHours(0, 0, 0, 0)), offset); return eventsOn(t, true).map((e) => e.title).join(', '); },
    open(i) { if (events[i]) eventDetail(events[i]); },
    agenda: () => agendaDetail(),
    get status() { return status; },
  };

  // Sidste gode kalenderdata gemmes lokalt, så skærmen viser aftaler med det samme ved opstart
  // og beholder dem, når iCloud/funktionen hikker. Advarslen vises først, når data er over STALE_MS gamle.
  const CACHE_KEY = 'bronimo.calendar.cache';
  const STALE_MS = 60 * 60 * 1000;
  const RETRY = [30, 60, 120, 300]; // sekunder mellem stille genforsøg
  let goodAt = 0; let tries = 0; let retryTimer = null; let loading = null;
  const hhmm = (t) => new Date(t).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
  const ageText = (t) => (new Date(t).toDateString() === new Date().toDateString() ? `kl. ${hhmm(t)}` : new Date(t).toLocaleString(LOCALE, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }));
  function applyData(data) {
    events = (data.events || []).map(parse);
    calendars = data.calendars || [];
  }
  try {
    const c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
    if (c && c.data && Date.now() - c.at < 7 * 86400000) { applyData(c.data); goodAt = c.at; status = ''; }
  } catch { /* ignorer */ }
  function scheduleRetry() {
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => load({ quiet: true }), RETRY[Math.min(tries, RETRY.length) - 1] * 1000);
  }
  function showStale(errText) {
    const old = !goodAt || Date.now() - goodAt > STALE_MS;
    $('#calNote').textContent = goodAt ? `Opdateret ${ageText(goodAt)}` : '';
    if (old) window.Dash.cardStatus('cal', 'error', goodAt ? `Kalenderen er ikke opdateret siden ${ageText(goodAt)}` : errText, () => load());
    else window.Dash.cardStatus('cal', 'ok');
  }

  function load(opts = {}) {
    // Kører der allerede en hentning: vent på den (et tryk på ↻ eller ny opsætning henter bagefter igen)
    if (loading) return opts.quiet ? loading : loading.then(() => load(opts));
    loading = doLoad(opts).finally(() => { loading = null; });
    return loading;
  }
  async function doLoad({ quiet = false } = {}) {
    if (!quiet && !goodAt) window.Dash.cardStatus('cal', 'loading');
    try {
      const data = await call({ path: 'kalender?days=31' }); // 31 dage, så næste tømning altid er med
      if (!data.configured) {
        events = []; calendars = []; goodAt = 0;
        localStorage.removeItem(CACHE_KEY);
        status = 'Kalenderen er ikke sat op endnu. Tryk på ⚙️ for at forbinde iCloud.';
        window.Dash.cardStatus('cal', 'ok');
        $('#calNote').textContent = '';
      } else {
        const errs = data.errors || [];
        // Nogle kalendere fejlede, og vi har nyere data lokalt: behold dem og prøv igen i baggrunden
        if (errs.length && goodAt && Date.now() - goodAt < STALE_MS) throw new Error(`Kunne ikke hente: ${errs.join(', ')}`);
        applyData(data);
        status = errs.length ? `Kunne ikke hente: ${errs.join(', ')}` : '';
        const at = data.fetchedAt ? Math.min(Date.now(), new Date(data.fetchedAt).getTime()) : Date.now();
        if (!errs.length) {
          goodAt = at; tries = 0; clearTimeout(retryTimer);
          try { localStorage.setItem(CACHE_KEY, JSON.stringify({ at, data: { events: data.events, calendars: data.calendars } })); } catch { /* fuld */ }
          window.Dash.cardStatus('cal', 'ok');
          $('#calNote').textContent = `Opdateret ${hhmm(at)}`;
        } else {
          tries++; scheduleRetry();
          window.Dash.cardStatus('cal', 'error', 'Nogle kalendere kunne ikke hentes', () => load());
          $('#calNote').textContent = '';
        }
      }
    } catch (e) {
      if (!events.length) status = e.message;
      tries++; scheduleRetry();
      showStale('Kalenderen svarer ikke');
    }
    render();
  }

  /* ---------- Indstillinger ---------- */
  const msg = (t, kind = '') => { const m = $('#calMsg'); m.textContent = t || ''; m.className = `settings-status ${kind}`; };

  function renderPicker() {
    $('#calPickerWrap').hidden = !calendars.length;
    $('#calPicker').innerHTML = calendars.filter((c) => !special(c.name)).map((c) => `<label class="pick">
      <input type="checkbox" value="${esc(c.name)}"${hidden.has(c.name) ? '' : ' checked'}>
      <span><span class="cal-dot" style="background:${esc(colorOf(c.name))}"></span>${esc(c.name)}</span></label>`).join('');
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
        if (s.calendars) calendars = s.calendars;
      }
      renderFeeds(s.feeds || []);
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

  /* ---------- Abonnementer (Outlook-arbejdskalendere m.fl. via ICS-link) ---------- */
  // index.html kan være en ældre cachet version uden felterne.
  const feedMsg = (t, kind = '') => { const m = $('#feedMsg'); if (m) { m.textContent = t || ''; m.className = `settings-status ${kind}`; } };
  function renderFeeds(feeds) {
    const el = $('#feedList'); if (!el) return;
    el.innerHTML = feeds.map((f) => `<div class="feed-row${f.on ? '' : ' off'}" data-feed="${esc(f.id)}">
      <span class="cal-dot" style="background:${esc(window.People.color(f.name, f.color))}"></span>
      <span class="feed-name">${esc(f.name)}<span class="feed-host">${esc(f.host)}</span></span>
      <label class="pick"><input type="checkbox" data-feed-on${f.on ? ' checked' : ''}><span>Vis</span></label>
      <button type="button" class="pill-btn ed-del" data-feed-del data-name="${esc(f.name)}">Fjern</button></div>`).join('');
  }
  function askFeed(text, okLabel) {
    const d = $('#choresConfirm');
    if (!d) return Promise.resolve(true);
    return new Promise((resolve) => {
      $('#choresConfirmText').textContent = text; $('#choresConfirmOk').textContent = okLabel;
      const end = (v) => { d.close(); resolve(v); };
      $('#choresConfirmOk').onclick = () => end(true); $('#choresConfirmNo').onclick = () => end(false);
      d.showModal();
    });
  }
  async function feedCall(body, busy) {
    feedMsg(busy);
    try {
      const r = await call({ body });
      renderFeeds(r.feeds || []);
      feedMsg('');
      await load();
      renderPicker();
      return true;
    } catch (e) { feedMsg(e.message, 'err'); return false; }
  }
  if ($('#feedAdd')) {
    $('#feedAdd').addEventListener('click', async () => {
      const url = $('#feedUrl').value.trim();
      const name = $('#feedName').value.trim();
      if (!url) { feedMsg('Indsæt linket til kalenderen.', 'err'); return; }
      if (await feedCall({ action: 'feed_add', url, name }, 'Henter kalenderen…')) {
        $('#feedUrl').value = ''; $('#feedName').value = '';
        feedMsg('Tilføjet ✓', 'ok');
      }
    });
    $('#feedList').addEventListener('change', (e) => {
      const box = e.target.closest('[data-feed-on]'); if (!box) return;
      const id = box.closest('[data-feed]').dataset.feed;
      feedCall({ action: 'feed_update', id, on: box.checked }, box.checked ? 'Slår til…' : 'Slår fra…');
    });
    $('#feedList').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-feed-del]'); if (!b) return;
      const id = b.closest('[data-feed]').dataset.feed;
      if (!(await askFeed(`Fjern "${b.dataset.name}"? Linket slettes, så du skal indsætte det igen for at få kalenderen tilbage.`, 'Fjern'))) return;
      feedCall({ action: 'feed_remove', id }, 'Fjerner…');
    });
  }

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
  window.matchMedia('(max-width: 768px)').addEventListener('change', () => { markDefault(); setView(defaultView()); });

  // Til/fra under ⚙️ (index.html kan være en ældre cachet version uden feltet).
  const pastBox = $('#calHidePast');
  if (pastBox) {
    pastBox.checked = hidePast;
    pastBox.addEventListener('change', () => {
      hidePast = pastBox.checked;
      localStorage.setItem(PAST_KEY, hidePast ? '1' : '0');
      render();
    });
  }

  // Tegn kalenderen igen, når en begivenhed slutter eller dagen skifter, uden at genindlæse.
  const liveKey = () => { const a = wasteAlert(); return `${new Date().toDateString()}|${hidePast ? events.filter((ev) => isOver(ev)).length : ''}|${view === 'today' ? `${events.filter((ev) => isOver(ev)).length}|${new Date().getHours()}` : ''}|${a ? a.key : ''}`; };
  let lastLive = liveKey();
  setInterval(() => {
    const k = liveKey();
    if (k !== lastLive) { lastLive = k; render(); } else { moveNow(); window.Calendar.rerender(); }
  }, 30 * 1000);

  render();
  window.Auth.onReady(() => {
    load();
    loadPutout();
    window.sb.channel('dashboard-waste')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'waste_putout' }, () => loadPutout())
      .subscribe();
    document.addEventListener('visibilitychange', () => { if (!document.hidden) loadPutout(); });
    setInterval(() => { if (!document.hidden) load(); }, 10 * 60 * 1000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
  });
})();
