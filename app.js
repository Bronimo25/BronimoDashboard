(() => {
  'use strict';

  const LOCALE = 'da-DK';
  const $ = (sel) => document.querySelector(sel);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sameDay = (a, b) => a.toDateString() === b.toDateString();
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

  /* ---------- Ur og dato ---------- */
  function tick() {
    const now = new Date();
    $('#time').textContent = now.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
    $('#date').textContent = cap(now.toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' }));
  }
  tick();
  setInterval(tick, 1000);

  /* ---------- Kalender (pladsholderdata) ---------- */
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const sampleEvents = [
    { day: 0, start: '07:30', title: 'Aflevering i skole', who: 'Far', color: '#6ea8fe' },
    { day: 0, start: '16:00', title: 'Fodbold', who: 'Børn', color: '#4ade80' },
    { day: 1, start: '17:30', title: 'Tandlæge', who: 'Mor', color: '#f472b6' },
    { day: 2, start: 'Hele dagen', title: 'Bedstemor på besøg', who: 'Alle', color: '#fbbf24' },
    { day: 3, start: '19:00', title: 'Forældremøde', who: 'Mor og far', color: '#a78bfa' },
    { day: 5, start: '10:00', title: 'Svømning', who: 'Børn', color: '#4ade80' },
  ].map((e) => ({ ...e, date: addDays(today, e.day) }));

  let calView = 'week';
  function renderCalendar() {
    const days = calView === 'today' ? 1 : 7;
    let html = '';
    for (let i = 0; i < days; i++) {
      const d = addDays(today, i);
      const events = sampleEvents.filter((e) => sameDay(e.date, d));
      const name = i === 0 ? 'I dag' : i === 1 ? 'I morgen'
        : cap(d.toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'short' }));
      html += `<div class="cal-day${i === 0 ? ' today' : ''}"><div class="cal-day-name">${esc(name)}</div>`;
      html += events.length
        ? events.map((e) => `<div class="event" style="--c:${e.color}">
            <span class="event-time">${esc(e.start)}</span>
            <span class="event-title">${esc(e.title)}</span>
            <span class="event-who">${esc(e.who)}</span></div>`).join('')
        : '<div class="cal-empty">Ingen aftaler</div>';
      html += '</div>';
    }
    $('#calendar').innerHTML = html;
  }
  document.querySelectorAll('.seg-btn').forEach((btn) => btn.addEventListener('click', () => {
    document.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
    calView = btn.dataset.view;
    renderCalendar();
  }));

  /* ---------- Madplan (pladsholderdata) ---------- */
  const sampleMeals = ['Lasagne', 'Fiskefrikadeller', 'Tacos', 'Kylling i karry', 'Pizza', 'Frikadeller', 'Suppe'];
  function renderMeals() {
    // Mandag til søndag i indeværende uge
    const monday = addDays(today, -((today.getDay() + 6) % 7));
    $('#meals').innerHTML = sampleMeals.map((dish, i) => {
      const d = addDays(monday, i);
      const day = cap(d.toLocaleDateString(LOCALE, { weekday: 'short' }).replace('.', ''));
      return `<div class="meal${sameDay(d, today) ? ' today' : ''}">
        <span class="meal-day">${esc(day)}</span><span class="meal-dish">${esc(dish)}</span></div>`;
    }).join('');
    $('#meals .meal.today')?.scrollIntoView({ block: 'nearest' });
  }

  /* ---------- Indkøb (localStorage indtil Supabase) ---------- */
  const SHOP_KEY = 'bronimo.shopping.v1';
  let shopping;
  try { shopping = JSON.parse(localStorage.getItem(SHOP_KEY)); } catch { shopping = null; }
  if (!Array.isArray(shopping)) {
    shopping = ['Mælk', 'Rugbrød', 'Æg', 'Bananer'].map((name, i) => ({ id: Date.now() + i, name, done: false }));
  }
  const saveShopping = () => localStorage.setItem(SHOP_KEY, JSON.stringify(shopping));

  function renderShopping() {
    const list = $('#shopping');
    if (!shopping.length) { list.innerHTML = '<li class="shop-empty">Listen er tom</li>'; return; }
    const sorted = [...shopping].sort((a, b) => a.done - b.done);
    list.innerHTML = sorted.map((it) => `<li class="shop-item${it.done ? ' done' : ''}" data-id="${it.id}">
      <span class="check">${it.done ? '✓' : ''}</span><span>${esc(it.name)}</span></li>`).join('');
  }
  $('#shopping').addEventListener('click', (e) => {
    const li = e.target.closest('.shop-item');
    if (!li) return;
    const it = shopping.find((x) => String(x.id) === li.dataset.id);
    if (it) { it.done = !it.done; saveShopping(); renderShopping(); }
  });
  $('#addForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('#addInput');
    const name = input.value.trim();
    if (!name) return;
    shopping.unshift({ id: Date.now(), name, done: false });
    input.value = '';
    input.blur();
    saveShopping();
    renderShopping();
  });
  $('#clearDone').addEventListener('click', () => {
    shopping = shopping.filter((x) => !x.done);
    saveShopping();
    renderShopping();
  });

  /* ---------- Smart home (Homey Pro) ---------- */
  const demoDevices = [
    { id: 'demo1', name: 'Stue', class: 'light', capabilitiesObj: { onoff: { value: true, setable: true } } },
    { id: 'demo2', name: 'Køkken', class: 'light', capabilitiesObj: { onoff: { value: false, setable: true } } },
    { id: 'demo3', name: 'Terrasse', class: 'light', capabilitiesObj: { onoff: { value: false, setable: true } } },
    { id: 'demo4', name: 'Indetemperatur', class: 'sensor', capabilitiesObj: { measure_temperature: { value: 21.5 } } },
  ];
  const ICONS = { light: '💡', socket: '🔌', sensor: '🌡️', thermostat: '🌡️', lock: '🔒', speaker: '🔊', tv: '📺',
    fan: '🌀', heater: '🔥', blinds: '🪟', curtain: '🪟', windowcoverings: '🪟', doorbell: '🔔', camera: '📷', vacuumcleaner: '🧹' };
  const capOf = (d, c) => d.capabilitiesObj && d.capabilitiesObj[c];
  const isToggle = (d) => capOf(d, 'onoff') && capOf(d, 'onoff').setable !== false;
  const fmt = (n, dec = 1) => Number(n).toLocaleString(LOCALE, { maximumFractionDigits: dec });

  let homeyCfg = Homey.load();
  let homeyDevices = null; // null = ikke forbundet, vis demo
  let homeyZones = {};
  let homeyError = '';
  const busy = new Set();

  function deviceState(d) {
    if (d.available === false) return 'Ikke tilgængelig';
    const on = capOf(d, 'onoff');
    const dim = capOf(d, 'dim');
    if (on) return on.value ? (dim && dim.value != null ? `Tændt · ${Math.round(dim.value * 100)}%` : 'Tændt') : 'Slukket';
    const t = capOf(d, 'measure_temperature');
    if (t && t.value != null) return `${fmt(t.value)}°`;
    const l = capOf(d, 'locked');
    if (l) return l.value ? 'Låst' : 'Ulåst';
    const p = capOf(d, 'measure_power');
    if (p && p.value != null) return `${fmt(p.value, 0)} W`;
    return '';
  }

  function visibleDevices() {
    if (!homeyDevices) return demoDevices;
    const all = Object.values(homeyDevices);
    const chosen = homeyCfg.selected || [];
    const list = chosen.length
      ? chosen.map((id) => homeyDevices[id]).filter(Boolean)
      : all.filter((d) => ['light', 'socket'].includes(d.class) && capOf(d, 'onoff'))
        .sort((a, b) => zoneName(a).localeCompare(zoneName(b), LOCALE) || a.name.localeCompare(b.name, LOCALE));
    return list;
  }
  const zoneName = (d) => (homeyZones[d.zone] && homeyZones[d.zone].name) || '';

  function renderHome() {
    const list = visibleDevices();
    let html = homeyError ? `<div class="home-error">${esc(homeyError)}</div>` : '';
    html += list.map((d) => {
      const on = capOf(d, 'onoff');
      const cls = ['device'];
      if (on && on.value) cls.push('on');
      if (!isToggle(d)) cls.push('sensor');
      if (busy.has(d.id)) cls.push('busy');
      if (d.available === false) cls.push('offline');
      return `<button class="${cls.join(' ')}" data-id="${esc(d.id)}">
        <span class="device-icon">${ICONS[d.class] || '⚙️'}</span>
        <span><div class="device-name">${esc(d.name)}</div>
        ${homeyDevices && zoneName(d) ? `<div class="device-zone">${esc(zoneName(d))}</div>` : ''}
        <div class="device-state">${esc(deviceState(d))}</div></span></button>`;
    }).join('');
    if (homeyDevices && !list.length) html += '<div class="cal-empty">Ingen enheder valgt. Tryk på ⚙️ for at vælge.</div>';
    $('#home').innerHTML = html;

    const status = $('#homeyStatus');
    const connected = homeyDevices && !homeyError;
    status.classList.toggle('ok', !!connected);
    status.textContent = connected ? 'Homey Pro · forbundet' : homeyCfg.token ? 'Homey Pro · ingen forbindelse' : 'Homey Pro · ikke sat op';
    $('#homeNote').textContent = homeyDevices ? '' : 'Eksempeldata · tryk på ⚙️ for at forbinde Homey Pro';
  }

  async function refreshHomey() {
    if (!homeyCfg.address || !homeyCfg.token) { homeyDevices = null; homeyError = ''; renderHome(); return; }
    try {
      const [devices, zones] = await Promise.all([Homey.getDevices(homeyCfg), homeyDevices ? Promise.resolve(homeyZones) : Homey.getZones(homeyCfg)]);
      homeyDevices = devices || {};
      homeyZones = zones || {};
      homeyError = '';
    } catch (e) {
      homeyError = e.message;
    }
    if (!$('#settings').open) renderHome();
  }

  $('#home').addEventListener('click', async (e) => {
    const btn = e.target.closest('.device');
    if (!btn) return;
    const d = visibleDevices().find((x) => x.id === btn.dataset.id);
    if (!d || !isToggle(d) || busy.has(d.id)) return;
    const next = !capOf(d, 'onoff').value;
    if (!homeyDevices) { d.capabilitiesObj.onoff.value = next; renderHome(); return; } // demo
    busy.add(d.id);
    capOf(d, 'onoff').value = next; // vis med det samme
    renderHome();
    try {
      await Homey.setCapability(homeyCfg, d.id, 'onoff', next);
      homeyError = '';
    } catch (err) {
      capOf(d, 'onoff').value = !next;
      homeyError = err.message;
    }
    busy.delete(d.id);
    renderHome();
  });

  const pollMs = Math.max(3, (window.DASHBOARD_CONFIG || {}).homeyPollSeconds || 10) * 1000;
  setInterval(() => { if (!document.hidden) refreshHomey(); }, pollMs);

  /* ---------- Indstillinger ---------- */
  const dlg = $('#settings');
  const msg = (text, kind = '') => { const m = $('#homeyMsg'); m.textContent = text; m.className = `settings-status ${kind}`; };

  function renderPicker() {
    const wrap = $('#devicePickerWrap');
    if (!homeyDevices) { wrap.hidden = true; return; }
    wrap.hidden = false;
    const chosen = new Set(homeyCfg.selected || []);
    const byZone = {};
    Object.values(homeyDevices).forEach((d) => { (byZone[zoneName(d) || 'Uden zone'] ||= []).push(d); });
    $('#devicePicker').innerHTML = Object.keys(byZone).sort((a, b) => a.localeCompare(b, LOCALE)).map((z) =>
      `<div class="zone">${esc(z)}</div>` + byZone[z].sort((a, b) => a.name.localeCompare(b.name, LOCALE)).map((d) =>
        `<label class="pick"><input type="checkbox" value="${esc(d.id)}"${chosen.has(d.id) ? ' checked' : ''}>
        <span>${ICONS[d.class] || '⚙️'} ${esc(d.name)}</span></label>`).join('')).join('');
  }

  $('#settingsBtn').addEventListener('click', () => {
    $('#homeyAddress').value = homeyCfg.address || '';
    $('#homeyToken').value = homeyCfg.token || '';
    msg(homeyDevices ? `Forbundet · ${Object.keys(homeyDevices).length} enheder fundet` : homeyError, homeyDevices ? 'ok' : 'err');
    renderPicker();
    dlg.showModal();
  });
  dlg.addEventListener('close', () => renderHome());

  $('#homeyConnect').addEventListener('click', async () => {
    const cfg = { ...homeyCfg, address: $('#homeyAddress').value.trim(), token: $('#homeyToken').value.trim() };
    if (!cfg.address || !cfg.token) { msg('Udfyld både IP-adresse og API-nøgle.', 'err'); return; }
    msg('Forbinder…');
    try {
      const [devices, zones] = await Promise.all([Homey.getDevices(cfg), Homey.getZones(cfg)]);
      homeyCfg = cfg;
      Homey.save(homeyCfg);
      homeyDevices = devices || {};
      homeyZones = zones || {};
      homeyError = '';
      msg(`Forbundet · ${Object.keys(homeyDevices).length} enheder fundet`, 'ok');
      renderPicker();
    } catch (e) {
      msg(e.message, 'err');
    }
  });

  $('#homeyForget').addEventListener('click', () => {
    Homey.clear();
    homeyCfg = {};
    homeyDevices = null;
    homeyError = '';
    $('#homeyAddress').value = '';
    $('#homeyToken').value = '';
    msg('Homey er glemt på denne skærm.');
    renderPicker();
  });

  $('#devicePicker').addEventListener('change', () => {
    homeyCfg.selected = [...$('#devicePicker').querySelectorAll('input:checked')].map((i) => i.value);
    Homey.save(homeyCfg);
  });

  /* ---------- Fuldskærm og touch ---------- */
  $('#fullscreenBtn').addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen?.();
  });
  document.addEventListener('contextmenu', (e) => e.preventDefault());
  document.addEventListener('gesturestart', (e) => e.preventDefault()); // Safari pinch
  document.addEventListener('touchmove', (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
  document.addEventListener('wheel', (e) => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });

  // Genindlæs data ved midnat, så "i dag" flytter sig
  const msToMidnight = addDays(today, 1) - new Date() + 1000;
  setTimeout(() => location.reload(), msToMidnight);

  renderCalendar();
  renderMeals();
  renderShopping();
  renderHome();
  refreshHomey();

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }
})();
