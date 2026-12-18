// Særskilt mobil-layout (kun skærme op til 768 px brede): fanebjælke i bunden, "I dag"-kort øverst på Hjem,
// Indkøb som egen fane og kort på Hjem, der kan foldes sammen (huskes pr. telefon).
// Køkkenskærmen og andre store skærme rører denne fil ikke: intet bygges, medmindre skærmen er smal.
(() => {
  'use strict';
  const mq = window.matchMedia('(max-width: 768px)');
  const { $, esc, LOCALE } = window.Dash;
  const FOLD_KEY = 'bronimo.m.folded';
  const MAIN = [
    ['hjem', '🏠', 'Hjem'], ['mad', '🍽️', 'Mad'], ['indkob', '🛒', 'Indkøb'], ['smarthome', '💡', 'Smarthome'],
  ];
  const MORE = [
    ['tilbud', '🏷️', 'Tilbud'], ['planlaeg', '🗓️', 'Planlæg'], ['aarshjul', '📆', 'Årshjul'],
    ['opgaver', '⭐', 'Opgaver'], ['goals', '🎯', 'Goals'], ['protect', '📹', 'Protect'],
  ];
  const FOLDABLE = ['card-calendar', 'card-chores-mini', 'card-todo', 'card-school'];
  let built = false;
  let folded = new Set();
  try { folded = new Set(JSON.parse(localStorage.getItem(FOLD_KEY) || '[]')); } catch { /* ignorer */ }

  const grid = () => $('main.grid');

  function build() {
    if (built) return;
    built = true;
    document.body.classList.add('m-layout');

    // Bundbjælke
    const nav = document.createElement('nav');
    nav.className = 'm-nav'; nav.id = 'mNav'; nav.setAttribute('aria-label', 'Faner');
    nav.innerHTML = MAIN.map(([t, i, n]) => `<button type="button" class="m-tab" data-mtab="${t}"><span class="m-ico">${i}</span><span class="m-lbl">${n}</span>${t === 'indkob' ? '<b class="m-badge" id="mShopBadge" hidden></b>' : ''}</button>`).join('')
      + '<button type="button" class="m-tab" data-mtab="more"><span class="m-ico m-dots">•••</span><span class="m-lbl">Mere</span></button>';
    document.body.appendChild(nav);

    // "Mere": de øvrige faner + indstillinger
    const more = document.createElement('div');
    more.className = 'm-more'; more.id = 'mMore'; more.hidden = true;
    more.innerHTML = `<div class="m-more-sheet" role="dialog" aria-label="Flere faner"><div class="m-grab"></div>
      <div class="m-more-grid">${MORE.map(([t, i, n]) => `<button type="button" class="m-more-btn" data-mtab="${t}"><span>${i}</span>${n}</button>`).join('')}
      <button type="button" class="m-more-btn" data-mact="settings"><span>⚙️</span>Indstillinger</button></div></div>`;
    document.body.appendChild(more);

    // "I dag"-kort øverst på Hjem
    const today = document.createElement('section');
    today.className = 'card card-mtoday'; today.id = 'mToday'; today.setAttribute('aria-label', 'I dag');
    grid().insertBefore(today, grid().firstElementChild);

    // Fold-knapper på kortene på Hjem
    FOLDABLE.forEach((cls) => {
      const card = document.querySelector(`main.grid > .${cls}`);
      const head = card && card.querySelector('.card-head');
      if (!head) return;
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'm-fold'; b.dataset.fold = cls;
      head.appendChild(b);
      setFold(card, folded.has(cls));
    });

    nav.addEventListener('click', (e) => {
      const b = e.target.closest('[data-mtab]'); if (!b) return;
      if (b.dataset.mtab === 'more') { more.hidden = !more.hidden; markActive(); return; }
      go(b.dataset.mtab);
    });
    more.addEventListener('click', (e) => {
      const b = e.target.closest('[data-mtab], [data-mact]');
      if (b && b.dataset.mtab) go(b.dataset.mtab);
      else if (b && b.dataset.mact === 'settings') { more.hidden = true; markActive(); $('#settingsBtn').click(); }
      else if (!e.target.closest('.m-more-sheet')) { more.hidden = true; markActive(); }
    });
    document.addEventListener('click', (e) => {
      const f = e.target.closest('.m-fold');
      if (f) { e.stopPropagation(); toggleFold(f.dataset.fold); return; }
      const t = e.target.closest('#mToday [data-mt]');
      if (!t) return;
      const a = t.dataset.mt;
      if (a === 'wx' && window.Weather && window.Weather.showDetail) window.Weather.showDetail();
      else if (a === 'ev' && window.Calendar && window.Calendar.open) window.Calendar.open(Number(t.dataset.idx));
      else if (a === 'agenda' && window.Calendar && window.Calendar.agenda) window.Calendar.agenda();
    }, true);

    document.addEventListener('dash:update', renderToday);
    document.addEventListener('dash:tab', markActive);
    const shop = $('#shopping');
    if (shop) new MutationObserver(shopBadge).observe(shop, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    setInterval(renderToday, 60 * 1000);
    renderToday(); shopBadge(); markActive();
  }

  function go(tab) {
    $('#mMore').hidden = true;
    grid().classList.remove('from-left', 'from-right');
    if (window.Dash.showTab) window.Dash.showTab(tab);
    else { const t = document.querySelector(`.tab[data-tab="${tab}"]`); if (t) t.click(); else grid().dataset.tab = tab; markActive(); } // ældre app.js i cache
    window.scrollTo({ top: 0 });
  }
  function markActive() {
    const cur = grid().dataset.tab;
    const moreOpen = !$('#mMore').hidden;
    document.querySelectorAll('#mNav [data-mtab]').forEach((b) => {
      const t = b.dataset.mtab;
      b.classList.toggle('active', t === 'more' ? moreOpen || MORE.some(([m]) => m === cur) : !moreOpen && t === cur);
    });
    document.querySelectorAll('#mMore [data-mtab]').forEach((b) => b.classList.toggle('active', b.dataset.mtab === cur));
  }

  function setFold(card, on) {
    card.classList.toggle('m-folded', on);
    const b = card.querySelector('.m-fold');
    if (b) { b.textContent = on ? '▾' : '▴'; b.setAttribute('aria-label', on ? 'Fold ud' : 'Fold sammen'); b.setAttribute('aria-expanded', String(!on)); }
  }
  function toggleFold(cls) {
    const card = document.querySelector(`main.grid > .${cls}`); if (!card) return;
    const on = !card.classList.contains('m-folded');
    setFold(card, on);
    if (on) folded.add(cls); else folded.delete(cls);
    localStorage.setItem(FOLD_KEY, JSON.stringify([...folded]));
  }

  function shopBadge() {
    const el = $('#mShopBadge'); if (!el) return;
    const n = document.querySelectorAll('#shopping .shop-item:not(.done)').length;
    el.hidden = !n; el.textContent = n > 99 ? '99+' : String(n);
  }

  const time = (d) => d.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
  function renderToday() {
    const el = $('#mToday'); if (!el) return;
    const W = window.Weather; const C = window.Calendar;
    // Vejr
    let wx = '';
    const d = W && W.data;
    if (d && d.current) {
      const [icon, text] = W.wmo(d.current.weather_code, d.current.is_day !== 0);
      const hi = d.daily && d.daily.temperature_2m_max ? Math.round(d.daily.temperature_2m_max[0]) : null;
      const lo = d.daily && d.daily.temperature_2m_min ? Math.round(d.daily.temperature_2m_min[0]) : null;
      const rain = W.rainHint ? W.rainHint(d.hourly, d.current) : '';
      wx = `<button type="button" class="mt-wx" data-mt="wx"><span class="mt-wx-ico">${icon}</span><b class="mt-temp">${Math.round(d.current.temperature_2m)}°</b>
        <span class="mt-wx-txt"><span>${esc(text)}</span><small>${hi != null ? `H ${hi}° · L ${lo}°` : ''}${rain ? ` · <em>${esc(rain)}</em>` : ''}</small></span></button>`;
    } else {
      wx = `<button type="button" class="mt-wx" data-mt="wx"><span class="mt-wx-txt"><small>${W && W.place ? 'Henter vejret…' : 'Vælg by under ⚙️ → Vejr'}</small></span></button>`;
    }
    // Mad i dag og i morgen
    const dish = (o) => {
      const t = C && C.meal ? C.meal(o) : '';
      if (!t) return '';
      const day = new Date(); day.setHours(0, 0, 0, 0); day.setDate(day.getDate() + o);
      const key = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
      const info = window.Mad && window.Mad.info ? window.Mad.info(key) : null;
      const e = info && info.name.trim().toLowerCase() === t.trim().toLowerCase() ? `${info.emoji} ` : '';
      return `${e}${t}`;
    };
    const m0 = dish(0); const m1 = dish(1);
    const meal = `<button type="button" class="mt-meal" data-more="meals"><span class="mt-k">🍽️ Aftensmad</span>
      <span class="mt-dish${m0 ? '' : ' empty'}">${esc(m0 || 'Ikke planlagt')}</span>${m1 ? `<span class="mt-next">I morgen: ${esc(m1)}</span>` : ''}<span class="mt-go">›</span></button>`;
    // Kommende aftaler
    const list = C && C.upcoming ? C.upcoming(4) : [];
    let evs;
    if (list.length) {
      let lastDay = 0;
      evs = list.map(({ e, idx, day, color }) => {
        const sep = day !== lastDay ? '<div class="mt-sep">I morgen</div>' : '';
        lastDay = day;
        return `${sep}<button type="button" class="mt-ev" data-mt="ev" data-idx="${idx}" style="--c:${esc(color)}">
        <span class="mt-when">${e.allDay ? 'Hele dagen' : time(e.s)}</span>
        <span class="mt-title">${esc(e.title)}</span><span class="mt-cal">${esc(e.calendar)}</span></button>`;
      }).join('');
    } else {
      evs = `<div class="mt-none">${C && C.status ? esc(C.status) : 'Ingen flere aftaler i dag eller i morgen'}</div>`;
    }
    el.innerHTML = `<div class="mt-head"><h2>☀️ I dag</h2><button type="button" class="mt-all" data-mt="agenda">Kalender ›</button></div>
      ${wx}${meal}<div class="mt-evs">${evs}</div>`;
  }

  // Byg kun på smalle skærme. Bliver skærmen smal senere (fx en telefon drejes), bygges det da.
  if (mq.matches) build();
  mq.addEventListener('change', (e) => { if (e.matches) build(); });
})();
