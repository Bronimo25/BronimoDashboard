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

  const today = new Date(); today.setHours(0, 0, 0, 0);
  window.Dash = { LOCALE, $, esc, sameDay, cap, addDays, today };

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
    const u = window.Auth && window.Auth.user;
    $('#accountInfo').textContent = u ? `Logget ind som ${u.displayName} (${u.user.email})` : '';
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

  // Størrelse på hele dashboardet, gemmes pr. skærm
  const SCALE_KEY = 'bronimo.scale';
  const applyScale = (v) => {
    document.documentElement.style.setProperty('--scale', v / 100);
    $('#scaleRange').value = v;
    $('#scaleVal').textContent = `${v}%`;
  };
  applyScale(Number(localStorage.getItem(SCALE_KEY)) || 100);
  $('#scaleRange').addEventListener('input', (e) => {
    const v = Number(e.target.value);
    localStorage.setItem(SCALE_KEY, v);
    applyScale(v);
  });

  $('#logoutBtn').addEventListener('click', () => window.Auth.signOut());

  $('#devicePicker').addEventListener('change', () => {
    homeyCfg.selected = [...$('#devicePicker').querySelectorAll('input:checked')].map((i) => i.value);
    Homey.save(homeyCfg);
  });

  /* ---------- Faner ---------- */
  let tabTimer;
  function showTab(name) {
    $('main.grid').dataset.tab = name;
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
    clearTimeout(tabTimer);
    if (name !== 'hjem') tabTimer = setTimeout(() => showTab('hjem'), 5 * 60 * 1000); // tilbage til Hjem efter 5 min
    if (name === 'smarthome') refreshHomey();
  }
  $('#tabs').addEventListener('click', (e) => { const t = e.target.closest('.tab'); if (t) showTab(t.dataset.tab); });
  document.addEventListener('pointerdown', () => {
    if ($('main.grid').dataset.tab !== 'hjem') { clearTimeout(tabTimer); tabTimer = setTimeout(() => showTab('hjem'), 5 * 60 * 1000); }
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

  renderHome();
  refreshHomey();

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }
})();
