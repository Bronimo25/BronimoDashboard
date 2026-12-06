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

  /* ---------- Smart home (pladsholder for Homey Pro) ---------- */
  const devices = [
    { id: 'stue', name: 'Stue', icon: '💡', type: 'light', on: true },
    { id: 'koekken', name: 'Køkken', icon: '💡', type: 'light', on: false },
    { id: 'terrasse', name: 'Terrasse', icon: '🌙', type: 'light', on: false },
    { id: 'temp', name: 'Indetemperatur', icon: '🌡️', type: 'sensor', value: '21,5°' },
    { id: 'hoveddoer', name: 'Hoveddør', icon: '🔒', type: 'lock', on: true },
    { id: 'godnat', name: 'Godnat', icon: '😴', type: 'flow' },
  ];
  function deviceState(d) {
    if (d.type === 'sensor') return d.value;
    if (d.type === 'lock') return d.on ? 'Låst' : 'Ulåst';
    if (d.type === 'flow') return 'Kør flow';
    return d.on ? 'Tændt' : 'Slukket';
  }
  function renderHome() {
    $('#home').innerHTML = devices.map((d) => `<button class="device${d.on && d.type === 'light' ? ' on' : ''}${d.type === 'sensor' ? ' sensor' : ''}" data-id="${d.id}">
      <span class="device-icon">${d.icon}</span>
      <span><div class="device-name">${esc(d.name)}</div><div class="device-state">${esc(deviceState(d))}</div></span></button>`).join('');
  }
  $('#home').addEventListener('click', (e) => {
    const btn = e.target.closest('.device');
    if (!btn) return;
    const d = devices.find((x) => x.id === btn.dataset.id);
    if (!d || d.type === 'sensor' || d.type === 'flow') return;
    d.on = !d.on; // TODO: send til Homey Pro
    renderHome();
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

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }
})();
