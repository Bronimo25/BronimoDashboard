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
  // Diskret indlæsning/fejl i kortenes overskrift. state: 'loading' | 'error' | 'ok'
  const retries = {};
  function cardStatus(key, state, text = '', retry = null) {
    retries[key] = retry;
    document.querySelectorAll(`.card-status[data-status="${key}"]`).forEach((el) => {
      el.className = `card-status ${state}`;
      el.title = text;
      if (state === 'loading') el.innerHTML = '<i class="spin" aria-label="Henter"></i>';
      else if (state === 'error') el.innerHTML = `<span class="cs-msg">⚠️ ${esc(text || 'Ingen forbindelse')}</span>${retry ? '<button type="button" class="cs-retry" aria-label="Prøv igen">↻</button>' : ''}`;
      else el.innerHTML = '';
    });
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('.cs-retry'); if (!b) return;
    const key = b.closest('.card-status').dataset.status;
    if (retries[key]) retries[key]();
  });

  // Fælles popup med flere detaljer. Lukkes med knappen eller et tryk udenfor.
  function detail(title, html) {
    $('#detailTitle').innerHTML = title;
    $('#detailBody').innerHTML = html;
    const d = $('#detail');
    if (!d.open) d.showModal();
    $('#detailBody').scrollTop = 0;
  }
  $('#detailClose').addEventListener('click', () => $('#detail').close());
  $('#detail').addEventListener('click', (e) => { if (e.target === $('#detail')) $('#detail').close(); });

  window.Dash = { LOCALE, $, esc, sameDay, cap, addDays, today, cardStatus, detail };

  /* ---------- Smart home (Homey Pro) ---------- */
  // Eksempeldata indtil Homey er sat op, så layoutet kan ses.
  const demoZones = { z0: { name: 'Hjem', parent: null }, z1: { name: 'Stue', parent: 'z0' }, z2: { name: 'Køkken', parent: 'z0' }, z3: { name: 'Soveværelse', parent: 'z0' }, z4: { name: 'Udenfor', parent: 'z0' } };
  const dv = (id, name, zone, cls, caps) => ({ id, name, zone, class: cls, available: true, capabilitiesObj: Object.fromEntries(Object.entries(caps).map(([k, v]) => [k, { value: v, setable: ['onoff', 'dim', 'target_temperature'].includes(k) }])) });
  const demoDevices = Object.fromEntries([
    { ...dv('d1', 'Loftlampe', 'z1', 'light', { onoff: true, dim: 0.7 }), energyObj: { approximation: { usageOn: 60, usageOff: 0.5 } } },
    dv('d2', 'Sofalampe', 'z1', 'light', { onoff: true, dim: 0.4 }),
    dv('d3', 'TV-stik', 'z1', 'socket', { onoff: true, measure_power: 86, meter_power: 412.3 }),
    dv('d4', 'Klima stue', 'z1', 'sensor', { measure_temperature: 21.6, measure_humidity: 44, measure_battery: 81 }),
    dv('d5', 'Køkkenspots', 'z2', 'light', { onoff: false, dim: 1 }),
    dv('d6', 'Opvaskemaskine', 'z2', 'socket', { onoff: true, measure_power: 1840, meter_power: 220.1 }),
    dv('d7', 'Bevægelse køkken', 'z2', 'sensor', { alarm_motion: true, measure_luminance: 120, measure_battery: 64 }),
    dv('d8', 'Natlampe', 'z3', 'light', { onoff: false }),
    dv('d9', 'Vindue soveværelse', 'z3', 'sensor', { alarm_contact: true, measure_battery: 12 }),
    dv('d10', 'Radiator', 'z3', 'thermostat', { target_temperature: 19, measure_temperature: 18.4 }),
    dv('d11', 'Hoveddør', 'z4', 'sensor', { alarm_contact: false, measure_battery: 90 }),
    dv('d12', 'Udetemperatur', 'z4', 'sensor', { measure_temperature: 3.2, measure_humidity: 88 }),
    dv('d13', 'Terrasse', 'z4', 'light', { onoff: false }),
  ].map((d) => [d.id, d]));

  const ICONS = { light: '💡', socket: '🔌', sensor: '📟', thermostat: '🌡️', lock: '🔒', speaker: '🔊', tv: '📺',
    fan: '🌀', heater: '🔥', blinds: '🪟', curtain: '🪟', windowcoverings: '🪟', doorbell: '🔔', camera: '📷', vacuumcleaner: '🧹',
    homealarm: '🚨', button: '🔘', remote: '🎛️', airconditioning: '❄️', kettle: '🫖', coffeemachine: '☕', washer: '🧺', dryer: '🧺', dishwasher: '🍽️', evcharger: '🔋', solarpanel: '☀️' };
  const capOf = (d, c) => d.capabilitiesObj && d.capabilitiesObj[c];
  const val = (d, c) => { const x = capOf(d, c); return x && x.value != null ? x.value : null; };
  const isToggle = (d) => capOf(d, 'onoff') && capOf(d, 'onoff').setable !== false;
  const fmt = (n, dec = 1) => Number(n).toLocaleString(LOCALE, { maximumFractionDigits: dec });
  const LOW_BATTERY = 20;

  let homeyCfg = Homey.load();
  let homeyDevices = null; // null = ikke forbundet, vis demo
  let homeyZones = {};
  let homeyError = '';
  const busy = new Set();

  // "Temperatur inde": den valgte sensor (⚙️), ellers bevægelsessensoren med temperatur, ellers gennemsnit af indendørs sensorer.
  const isOutside = (d) => /ude|udendørs|outdoor|udenfor/i.test(d.name + ' ' + zoneName(d));
  const tempSensors = (devs) => devs.filter((d) => val(d, 'measure_temperature') != null && d.class !== 'thermostat');
  function insideTempSource(devs) {
    const temps = tempSensors(devs);
    const chosen = homeyCfg.insideTemp && temps.find((d) => d.id === homeyCfg.insideTemp);
    if (chosen) return { list: [chosen], label: chosen.name };
    const motion = homeyCfg.insideTemp !== '__avg' && temps.find((d) => val(d, 'alarm_motion') != null && !isOutside(d));
    if (motion) return { list: [motion], label: motion.name };
    const inside = temps.filter((d) => !isOutside(d));
    return { list: inside, label: inside.length > 1 ? `gns. af ${inside.length} sensorer` : (inside[0] && inside[0].name) || '' };
  }
  const devicesNow = () => homeyDevices || demoDevices;
  const zonesNow = () => (homeyDevices ? homeyZones : demoZones);
  const zoneName = (d) => (zonesNow()[d.zone] && zonesNow()[d.zone].name) || '';
  // Egne ikoner valgt under 🎨 Ikoner (tabellen homey_device_icons, lokal kopi i localStorage).
  const ICON_KEY = 'bronimo.homey.icons';
  let customIcons = (() => { try { return JSON.parse(localStorage.getItem(ICON_KEY)) || {}; } catch (_) { return {}; } })();
  const iconOf = (d) => customIcons[d.id] || defaultIconOf(d);
  const defaultIconOf = (d) => {
    if (val(d, 'alarm_contact') != null) return val(d, 'alarm_contact') ? '🚪' : '🚪';
    if (val(d, 'alarm_motion') != null) return '🏃';
    if (val(d, 'alarm_smoke') != null) return '🔥';
    if (val(d, 'alarm_water') != null) return '💧';
    if (d.class === 'sensor' && val(d, 'measure_temperature') != null) return '🌡️';
    return ICONS[d.class] || '⚙️';
  };

  // Tilstand som små ikon-mærker (tekst i title til skærmlæsere/hover)
  function deviceState(d) {
    const st = (icon, text, title, cls = '') => `<span class="st ${cls}" title="${esc(title)}">${icon}${text ? `<b>${esc(text)}</b>` : ''}</span>`;
    if (d.available === false) return st('⚠️', '', 'Ikke tilgængelig', 'warn');
    const parts = [];
    const on = capOf(d, 'onoff');
    if (on) {
      const dim = val(d, 'dim');
      parts.push(on.value ? st('<i class="pw on"></i>', dim != null ? `${Math.round(dim * 100)}%` : '', 'Tændt', 'on') : st('<i class="pw"></i>', '', 'Slukket'));
    }
    if (val(d, 'alarm_contact') != null) parts.push(val(d, 'alarm_contact') ? st('🔓', 'Åben', 'Åben', 'warn') : st('🔒', '', 'Lukket'));
    if (val(d, 'alarm_motion') != null) parts.push(val(d, 'alarm_motion') ? st('🏃', '', 'Bevægelse', 'info') : st('<i class="dot"></i>', '', 'Ingen bevægelse'));
    if (val(d, 'alarm_smoke')) parts.push(st('🔥', 'RØG', 'Røgalarm', 'warn'));
    if (val(d, 'alarm_water')) parts.push(st('💦', 'VAND', 'Vandalarm', 'warn'));
    if (val(d, 'locked') != null) parts.push(val(d, 'locked') ? st('🔒', '', 'Låst') : st('🔓', '', 'Ulåst', 'warn'));
    if (val(d, 'target_temperature') != null) parts.push(st('🎯', `${fmt(val(d, 'target_temperature'))}°`, 'Måltemperatur'));
    if (val(d, 'measure_temperature') != null) parts.push(st('🌡️', `${fmt(val(d, 'measure_temperature'))}°`, 'Temperatur'));
    if (val(d, 'measure_humidity') != null) parts.push(st('💧', `${fmt(val(d, 'measure_humidity'), 0)}%`, 'Luftfugtighed'));
    if (val(d, 'measure_co2') != null) parts.push(st('🫧', `${fmt(val(d, 'measure_co2'), 0)}`, 'CO₂ (ppm)'));
    if (val(d, 'measure_power') != null && (!on || on.value)) parts.push(st('⚡', `${fmt(val(d, 'measure_power'), 0)} W`, 'Strøm'));
    else if (approxPower(d) && (!on || on.value)) parts.push(st('⚡', `≈${fmt(approxPower(d), 0)} W`, 'Anslået strøm (watt angivet i Homey)'));
    if (val(d, 'measure_luminance') != null) parts.push(st('🔆', `${fmt(val(d, 'measure_luminance'), 0)} lx`, 'Lysstyrke'));
    if (val(d, 'windowcoverings_set') != null) parts.push(st('🪟', `${Math.round(val(d, 'windowcoverings_set') * 100)}%`, 'Gardin/persienne åben'));
    if (val(d, 'measure_pm25') != null) parts.push(st('🌫️', `${fmt(val(d, 'measure_pm25'), 0)}`, 'Partikler PM2.5 (µg/m³)'));
    if (val(d, 'alarm_tamper') === true) parts.push(st('⚠️', '', 'Sabotage', 'warn'));
    if (val(d, 'alarm_generic') === true) parts.push(st('⚠️', '', 'Alarm', 'warn'));
    return parts.join('');
  }

  function shownDevices() {
    const hidden = new Set(homeyCfg.hidden || []);
    return Object.values(devicesNow()).filter((d) => !hidden.has(d.id));
  }

  // Zoner i Homeys rækkefølge: forælder før børn, ellers alfabetisk.
  function zoneOrder() {
    const zs = zonesNow();
    const out = [];
    const walk = (parent, depth) => Object.entries(zs).filter(([, z]) => (z.parent || null) === parent)
      .sort((a, b) => a[1].name.localeCompare(b[1].name, LOCALE))
      .forEach(([id]) => { out.push(id); walk(id, depth + 1); });
    walk(null, 0);
    Object.keys(zs).forEach((id) => { if (!out.includes(id)) out.push(id); });
    return out;
  }

  // Hovedmåler (fx P1/HAN-måler, som Homey markerer energy.cumulative). Findes den, bruges kun den,
  // så stik med egen måling ikke tælles med to gange.
  const METER_KEYS = ['meter_power.imported', 'meter_power.consumed', 'meter_power.delivered', 'meter_power'];
  const meterOf = (d) => { for (const k of METER_KEYS) { const v = val(d, k); if (v != null && isFinite(v)) return Number(v); } return null; };
  const mainMeters = (devs) => devs.filter((d) => d.energy && d.energy.cumulative === true && (meterOf(d) != null || val(d, 'measure_power') != null));
  // Anslået effekt for enheder uden egen måling, hvor der er angivet watt i Homey ("Strømforbrug når tændt/slukket"
  // eller "Konstant strømforbrug"). Homey lægger det i energyObj.approximation og regner selv med lysstyrken.
  const num = (v) => (v != null && v !== '' && isFinite(v) ? Number(v) : null);
  function approxPower(d) {
    if (val(d, 'measure_power') != null) return null;
    const a = (d.energyObj && d.energyObj.approximation) || (d.energy && d.energy.approximation);
    if (!a) return null;
    if (num(a.usageConstant) != null) return num(a.usageConstant);
    const on = val(d, 'onoff');
    if (on == null) return null;
    if (!on) return num(a.usageOff) || 0;
    const w = num(a.usageOn);
    if (w == null) return null;
    const dim = val(d, 'dim');
    return dim != null && isFinite(dim) ? w * Math.max(0, Math.min(1, dim)) : w;
  }
  function powerNow(devs) {
    const main = mainMeters(devs).filter((d) => val(d, 'measure_power') != null);
    // Hovedmåleren måler hele huset, så anslåede lamper er allerede med i den
    if (main.length) return main.reduce((s, d) => s + Number(val(d, 'measure_power')), 0);
    return devs.reduce((s, d) => {
      if (val(d, 'measure_power') != null) return s + (val(d, 'onoff') !== false ? Number(val(d, 'measure_power')) : 0);
      return s + (approxPower(d) || 0);
    }, 0);
  }
  const hasPower = (d) => val(d, 'measure_power') != null || approxPower(d) != null;

  // Energi i dag: meter_power (kWh) er en tæller for hele enhedens levetid. Vi gemmer derfor hver
  // enheds målerstand første gang, den ses i dag, og lægger kun forbruget siden da sammen.
  // (Før blev summen af alle målere gemt én gang; kom en enhed med senere, talte hele dens levetid med.)
  function energyToday(devs) {
    const main = mainMeters(devs).filter((d) => meterOf(d) != null);
    const meters = main.length ? main : devs.filter((d) => meterOf(d) != null);
    if (!meters.length) return null;
    const key = 'bronimo.energy.base2';
    const day = new Date().toDateString();
    let base = null;
    try { base = JSON.parse(localStorage.getItem(key)); } catch { /* ignorer */ }
    if (!base || base.day !== day || !base.dev) base = { day, dev: {} };
    let total = 0;
    for (const d of meters) {
      const now = meterOf(d);
      const b = base.dev[d.id];
      // Ny enhed i dag, nulstillet måler eller et urealistisk spring: start forfra for den enhed
      if (b == null || now < b || now - b > 200) { base.dev[d.id] = now; continue; }
      total += now - b;
    }
    localStorage.setItem(key, JSON.stringify(base));
    localStorage.removeItem('bronimo.energy.base');
    return total;
  }

  function renderOverview(devs) {
    const lightsOn = devs.filter((d) => d.class === 'light' && val(d, 'onoff') === true);
    const power = powerNow(devs);
    const kwh = energyToday(devs);
    const open = devs.filter((d) => val(d, 'alarm_contact') === true);
    const motion = devs.filter((d) => val(d, 'alarm_motion') === true);
    const lowBat = devs.filter((d) => (val(d, 'measure_battery') != null && val(d, 'measure_battery') <= LOW_BATTERY) || val(d, 'alarm_battery') === true);
    const alarms = devs.filter((d) => val(d, 'alarm_smoke') === true || val(d, 'alarm_water') === true || val(d, 'alarm_co') === true);
    const outside = tempSensors(devs).find(isOutside);
    const src = insideTempSource(devs);
    const avgIn = src.list.length ? src.list.reduce((s, d) => s + Number(val(d, 'measure_temperature')), 0) / src.list.length : null;
    const names = (list) => list.map((d) => d.name).slice(0, 3).join(', ') + (list.length > 3 ? ` +${list.length - 3}` : '');
    const tile = (icon, label, value, sub, cls = '') => `<div class="stat ${cls}"><div class="stat-icon">${icon}</div>
      <div><div class="stat-label">${esc(label)}</div><div class="stat-value">${value}</div>${sub ? `<div class="stat-sub">${esc(sub)}</div>` : ''}</div></div>`;
    let html = '';
    if (alarms.length) html += tile('🚨', 'Alarm', esc(names(alarms)), '', 'alert');
    html += tile('💡', 'Lys tændt', `${lightsOn.length}`, lightsOn.length ? names(lightsOn) : 'Alt er slukket', lightsOn.length ? 'warm' : '')
      .replace('</div></div>', `</div>${lightsOn.length ? '<button type="button" class="power-btn" id="allLightsOff" aria-label="Sluk alt lys" title="Sluk alt lys"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v8"/><path d="M6.3 6.8a8 8 0 1 0 11.4 0"/></svg></button>' : lightsUndo ? '<button type="button" class="pill-btn undo-btn" id="lightsUndo">↶ Fortryd</button>' : ''}</div>`);
    html += tile('⚡', 'Strøm nu', `${fmt(power, 0)} W`, kwh != null ? `${fmt(kwh, 1)} kWh i dag${mainMeters(devs).length ? '' : ' (målte enheder)'}` : '');
    if (avgIn != null || outside) html += tile('🌡️', 'Temperatur', avgIn != null ? `${fmt(avgIn)}° inde` : '–', [outside ? `${fmt(val(outside, 'measure_temperature'))}° ude` : '', src.label ? `inde: ${src.label}` : ''].filter(Boolean).join(' · '));
    html += tile('🚪', 'Døre og vinduer', open.length ? `${open.length} åben` : 'Alt lukket', open.length ? names(open) : '', open.length ? 'warn' : 'ok');
    if (motion.length || devs.some((d) => val(d, 'alarm_motion') != null)) html += tile('🏃', 'Bevægelse', motion.length ? [...new Set(motion.map(zoneName))].join(', ') : 'Ingen lige nu', '');
    html += tile('🔋', 'Batterier', lowBat.length ? `${lowBat.length} lavt` : 'Alle OK', lowBat.length ? lowBat.map((d) => `${d.name} ${val(d, 'measure_battery') ?? ''}%`).slice(0, 3).join(', ') : '', lowBat.length ? 'warn' : 'ok');
    $('#homeOverview').innerHTML = html;
  }

  function deviceHtml(d) {
    const on = capOf(d, 'onoff');
    const cls = ['device'];
    if (on && on.value) cls.push('on');
    if (!isToggle(d)) cls.push('sensor');
    if (busy.has(d.id)) cls.push('busy');
    if (iconMode && iconSel.has(d.id)) cls.push('picked');
    if (d.available === false) cls.push('offline');
    if (val(d, 'alarm_contact') === true || val(d, 'alarm_smoke') || val(d, 'alarm_water')) cls.push('alert');
    if (val(d, 'alarm_motion') === true) cls.push('motion');
    const bat = val(d, 'measure_battery');
    return `<button class="${cls.join(' ')}" data-id="${esc(d.id)}">
      ${iconMode ? `<span class="pick-mark" aria-hidden="true">${iconSel.has(d.id) ? '✓' : ''}</span>` : ''}<span class="device-top"><span class="device-icon">${iconOf(d)}</span>${bat != null && bat <= LOW_BATTERY ? `<span class="bat-low">🪫 ${bat}%</span>` : ''}<span class="dev-info" data-info="${esc(d.id)}" role="button" aria-label="Detaljer for ${esc(d.name)}">ⓘ</span></span>
      <span><div class="device-name">${esc(d.name)}</div><div class="device-state">${deviceState(d)}</div></span></button>`;
  }

  function renderHome() {
    const devs = shownDevices();
    renderOverview(devs);
    const byZone = {};
    devs.forEach((d) => { (byZone[d.zone] ||= []).push(d); });
    const order = zoneOrder().filter((z) => byZone[z]);
    Object.keys(byZone).forEach((z) => { if (!order.includes(z)) order.push(z); });
    const rank = (d) => (isToggle(d) ? 0 : 1);
    let html = '';
    html += order.map((z) => {
      const list = byZone[z].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, LOCALE));
      const t = list.find((d) => val(d, 'measure_temperature') != null && d.class !== 'thermostat');
      const h = list.find((d) => val(d, 'measure_humidity') != null);
      const zn = (zonesNow()[z] && zonesNow()[z].name) || 'Uden zone';
      const lightsOn = list.filter((d) => d.class === 'light' && val(d, 'onoff')).length;
      return `<section class="zone">
        <div class="zone-head"><span class="zone-name">${esc(zn)}</span>${iconMode ? `<button type="button" class="pill-btn zone-pick" data-zone="${esc(z)}">${list.every((d) => iconSel.has(d.id)) ? 'Fravælg rum' : 'Vælg rum'}</button>` : ''}
          <span class="zone-info">${t ? `🌡️ ${fmt(val(t, 'measure_temperature'))}°` : ''}${h ? ` · 💧 ${fmt(val(h, 'measure_humidity'), 0)}%` : ''}${lightsOn ? ` · 💡 ${lightsOn}` : ''}</span></div>
        <div class="zone-devices">${list.map(deviceHtml).join('')}</div></section>`;
    }).join('');
    if (homeyDevices && !devs.length) html += '<div class="cal-empty">Ingen enheder at vise. Tryk på ⚙️ for at vælge.</div>';
    $('#home').innerHTML = html;
    $('#home').classList.toggle('icon-mode', iconMode);
    if (iconMode) renderIconBar();

    const status = $('#homeyStatus');
    const connected = homeyDevices && !homeyError;
    status.classList.toggle('ok', !!connected);
    const route = Homey.currentRoute ? Homey.currentRoute() : 'local';
    status.classList.toggle('cloud', !!connected && route === 'cloud');
    status.textContent = connected ? (route === 'cloud' ? 'Homey Pro · via cloud ☁️' : 'Homey Pro · lokalt') : homeyCfg.token ? 'Homey Pro · ingen forbindelse' : 'Homey Pro · ikke sat op';
    status.title = connected ? (route === 'cloud' ? 'Forbundet via Homeys cloud (ikke på hjemmenettet). Lidt langsommere end lokalt.' : 'Forbundet direkte på hjemmenettet.') : homeyError;
    $('#homeNote').textContent = homeyDevices ? '' : 'Eksempeldata · tryk på ⚙️ for at forbinde Homey Pro';
  }

  const homeyConfigured = (c) => !!(c.token && (c.address || c.cloudId));
  window.addEventListener('homey-route', () => { if (!$('#settings').open) renderHome(); });

  async function refreshHomey() {
    if (!homeyConfigured(homeyCfg)) { homeyDevices = null; homeyError = ''; cardStatus('homey', 'ok'); renderHome(); return; }
    if (!homeyDevices) cardStatus('homey', 'loading');
    try {
      const [devices, zones] = await Promise.all([Homey.getDevices(homeyCfg), homeyDevices ? Promise.resolve(homeyZones) : Homey.getZones(homeyCfg)]);
      homeyDevices = devices || {};
      homeyZones = zones || {};
      homeyError = '';
      const devs = Object.values(homeyDevices);
      if (window.Energy && devs.some(hasPower)) {
        window.Energy.recordPower(powerNow(devs));
      }
      cardStatus('homey', 'ok');
    } catch (e) {
      homeyError = e.message;
      cardStatus('homey', 'error', 'Homey svarer ikke', refreshHomey); $('#homeyStatus').title = e.message;
    }
    if (!$('#settings').open) { renderHome(); if (window.Energy) window.Energy.render(); }
    if (openDevId) renderDevice();
  }

  async function setOnOff(d, next) {
    if (!homeyDevices) { d.capabilitiesObj.onoff.value = next; return; } // demo
    busy.add(d.id);
    const prev = val(d, 'onoff');
    capOf(d, 'onoff').value = next;
    renderHome();
    try {
      await Homey.setCapability(homeyCfg, d.id, 'onoff', next);
      homeyError = '';
    } catch (err) {
      capOf(d, 'onoff').value = prev;
      homeyError = err.message;
      cardStatus('homey', 'error', `Kunne ikke skifte ${d.name}`, refreshHomey);
    }
    busy.delete(d.id);
  }

  // Tryk på en lampe/kontakt tænder og slukker. ⓘ, et langt tryk eller tryk på en sensor åbner detaljer.
  let pressTimer = null; let longPressed = false;
  $('#home').addEventListener('pointerdown', (e) => {
    const btn = e.target.closest('.device'); if (!btn || iconMode) return;
    longPressed = false;
    clearTimeout(pressTimer);
    pressTimer = setTimeout(() => { longPressed = true; openDevice(btn.dataset.id); }, 650);
  });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => $('#home').addEventListener(ev, () => clearTimeout(pressTimer)));
  $('#home').addEventListener('click', async (e) => {
    if (iconMode) { iconClick(e); return; }
    const btn = e.target.closest('.device');
    if (!btn) return;
    if (longPressed) { longPressed = false; return; }
    const d = devicesNow()[btn.dataset.id];
    if (!d) return;
    if (e.target.closest('.dev-info') || !isToggle(d)) { openDevice(d.id); return; }
    if (busy.has(d.id)) return;
    await setOnOff(d, !val(d, 'onoff'));
    renderHome();
  });

  // Sluk alt lys med ét tryk på tænd/sluk-ikonet; "Fortryd" i 8 sekunder tænder de samme lamper igen.
  let lightsUndo = null; let undoTimer = null;
  $('#homeOverview').addEventListener('click', async (e) => {
    if (e.target.closest('#lightsUndo') && lightsUndo) {
      const list = lightsUndo; lightsUndo = null; clearTimeout(undoTimer);
      await Promise.all(list.map((d) => setOnOff(d, true)));
      renderHome(); return;
    }
    if (!e.target.closest('#allLightsOff')) return;
    const on = shownDevices().filter((d) => d.class === 'light' && val(d, 'onoff') === true && isToggle(d));
    lightsUndo = on;
    clearTimeout(undoTimer); undoTimer = setTimeout(() => { lightsUndo = null; renderHome(); }, 8000);
    await Promise.all(on.map((d) => setOnOff(d, false)));
    renderHome();
  });

  /* ---------- Egne ikoner (🎨 Ikoner) ---------- */
  // Tryk på 🎨 Ikoner, markér en eller flere enheder (eller et helt rum) og vælg ét ikon til dem alle.
  let iconMode = false;
  const iconSel = new Set();
  const ICON_SUGG = ['💡', '🪔', '🕯️', '🏮', '🔦', '✨', '⭐', '🌟', '🎄', '🔌', '📺', '🖥️', '💻', '🎮', '🔊', '🎵', '📻', '🌡️', '❄️', '🔥', '♨️', '🌀', '💨', '💧',
    '🚪', '🪟', '🔒', '🔑', '🔔', '📷', '🚨', '🏃', '🍽️', '☕', '🫖', '🍳', '🧊', '🧺', '🧹', '🛏️', '🛋️', '🪑', '🚿', '🛁', '🚽', '🪴', '🌳', '🌷',
    '🚗', '🔋', '⚡', '☀️', '🌙', '🐶', '🐱', '👶', '🧸', '🏠', '🏡', '🛠️', '📟', '🎛️', '🔘', '⚙️'];

  function saveIconsLocal() { try { localStorage.setItem(ICON_KEY, JSON.stringify(customIcons)); } catch (_) {} }
  async function loadIcons() {
    if (!window.sb) return;
    const { data, error } = await window.sb.from('homey_device_icons').select('device_id,emoji');
    if (error) { console.warn('Ikoner:', error.message); return; }
    customIcons = Object.fromEntries((data || []).map((r) => [r.device_id, r.emoji]));
    saveIconsLocal();
    if (!$('#settings').open) renderHome();
    if (openDevId) renderDevice();
  }
  async function setIcons(ids, emoji) {
    const prev = { ...customIcons };
    ids.forEach((id) => { if (emoji) customIcons[id] = emoji; else delete customIcons[id]; });
    saveIconsLocal(); renderHome(); if (openDevId) renderDevice();
    if (!homeyDevices || !window.sb) return; // demo: kun lokalt
    const me = window.Auth && window.Auth.user;
    const q = window.sb.from('homey_device_icons');
    const { error } = emoji
      ? await q.upsert(ids.map((id) => ({ device_id: id, emoji, updated_by: me && me.displayName, updated_at: new Date().toISOString() })))
      : await q.delete().in('device_id', ids);
    if (error) {
      customIcons = prev; saveIconsLocal(); renderHome(); if (openDevId) renderDevice();
      cardStatus('homey', 'error', 'Kunne ikke gemme ikonet', null);
    }
  }
  async function pickIcon(ids) {
    if (!ids.length || !window.EmojiPicker) return;
    const current = [...new Set(ids.map((id) => devicesNow()[id]).filter(Boolean).map(iconOf))];
    const e = await window.EmojiPicker.open([...current, ...ICON_SUGG.filter((x) => !current.includes(x))]);
    if (e) await setIcons(ids, e);
    return e;
  }

  function setIconMode(on) {
    iconMode = on;
    iconSel.clear();
    $('#iconBar').hidden = !on;
    $('#iconEdit').classList.toggle('active', on);
    $('#iconEdit').textContent = on ? '✓ Færdig' : '🎨 Ikoner';
    renderHome();
  }
  function renderIconBar() {
    const n = iconSel.size;
    const all = shownDevices();
    $('#iconBarText').textContent = n ? `${n} ${n === 1 ? 'enhed' : 'enheder'} valgt` : 'Tryk på de enheder, der skal have nyt ikon';
    $('#iconBar [data-ib="pick"]').disabled = !n;
    $('#iconBar [data-ib="reset"]').disabled = !n || ![...iconSel].some((id) => customIcons[id]);
    $('#iconBar [data-ib="all"]').textContent = all.length && all.every((d) => iconSel.has(d.id)) ? 'Fravælg alle' : 'Vælg alle';
  }
  function iconClick(e) {
    const zb = e.target.closest('.zone-pick');
    if (zb) {
      const list = shownDevices().filter((d) => String(d.zone) === zb.dataset.zone);
      const allOn = list.every((d) => iconSel.has(d.id));
      list.forEach((d) => (allOn ? iconSel.delete(d.id) : iconSel.add(d.id)));
      renderHome(); return;
    }
    const btn = e.target.closest('.device'); if (!btn) return;
    const id = btn.dataset.id;
    if (iconSel.has(id)) iconSel.delete(id); else iconSel.add(id);
    renderHome();
  }
  // index.html kan være ældre end app.js (GitHub Pages-cache): så findes knapperne ikke endnu.
  if ($('#iconEdit')) $('#iconEdit').addEventListener('click', () => setIconMode(!iconMode));
  if ($('#iconBar')) $('#iconBar').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-ib]'); if (!b || b.disabled) return;
    const act = b.dataset.ib;
    if (act === 'done') setIconMode(false);
    else if (act === 'all') {
      const all = shownDevices();
      if (all.every((d) => iconSel.has(d.id))) iconSel.clear(); else all.forEach((d) => iconSel.add(d.id));
      renderHome();
    } else if (act === 'reset') { await setIcons([...iconSel], null); iconSel.clear(); renderHome(); }
    else if (act === 'pick') { if (await pickIcon([...iconSel])) { iconSel.clear(); renderHome(); } }
  });
  // Ikonet i enhedens popup kan også trykkes på for at skifte ikon for netop den enhed.
  $('#detailTitle').addEventListener('click', (e) => {
    if (!e.target.closest('[data-pick-icon]') || !openDevId) return;
    pickIcon([openDevId]);
  });
  window.addEventListener('load', () => {
    if (!window.Auth) return;
    window.Auth.onReady(() => {
      loadIcons();
      window.sb.channel('dashboard-homey-icons')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'homey_device_icons' }, () => loadIcons())
        .subscribe();
    });
  });

  /* ---------- Detaljer for en enhed ---------- */
  const CAP_NAMES = {
    onoff: ['⏻', 'Tændt'], dim: ['🔅', 'Lysstyrke'], light_hue: ['🎨', 'Farvetone'], light_saturation: ['🎨', 'Farvemætning'], light_temperature: ['🌗', 'Farvetemperatur'], light_mode: ['🎨', 'Lystilstand'],
    measure_temperature: ['🌡️', 'Temperatur'], target_temperature: ['🎯', 'Måltemperatur'], thermostat_mode: ['♨️', 'Termostattilstand'],
    measure_humidity: ['💧', 'Luftfugtighed'], measure_pressure: ['🧭', 'Lufttryk'], measure_co2: ['🫧', 'CO₂'], measure_co: ['☠️', 'CO'], measure_pm25: ['🌫️', 'Partikler PM2.5'],
    measure_noise: ['🔊', 'Støj'], measure_luminance: ['🔆', 'Lysstyrke (lux)'], measure_ultraviolet: ['☀️', 'UV'], measure_rain: ['🌧️', 'Regn'], measure_wind_strength: ['💨', 'Vind'], measure_gust_strength: ['💨', 'Vindstød'], measure_wind_angle: ['🧭', 'Vindretning'],
    measure_power: ['⚡', 'Effekt'], meter_power: ['🔢', 'Forbrug i alt'], measure_voltage: ['🔌', 'Spænding'], measure_current: ['🔌', 'Strøm (ampere)'], meter_gas: ['🔥', 'Gas i alt'], meter_water: ['🚰', 'Vand i alt'],
    measure_battery: ['🔋', 'Batteri'], alarm_battery: ['🪫', 'Lavt batteri'], alarm_contact: ['🚪', 'Åben'], alarm_motion: ['🏃', 'Bevægelse'], alarm_tamper: ['⚠️', 'Sabotage'],
    alarm_smoke: ['🔥', 'Røg'], alarm_water: ['💦', 'Vand'], alarm_co: ['☠️', 'CO-alarm'], alarm_heat: ['🔥', 'Varme'], alarm_generic: ['⚠️', 'Alarm'], locked: ['🔒', 'Låst'],
    windowcoverings_set: ['🪟', 'Åben'], windowcoverings_state: ['🪟', 'Bevægelse'], volume_set: ['🔊', 'Lydstyrke'], volume_mute: ['🔇', 'Lyd slået fra'], speaker_playing: ['▶️', 'Afspiller'], button: ['🔘', 'Knap'],
  };
  const PERCENT = new Set(['dim', 'windowcoverings_set', 'volume_set', 'light_saturation', 'light_temperature', 'light_hue']);
  const GRAPH_CAPS = ['measure_power', 'measure_temperature', 'measure_humidity', 'measure_co2', 'measure_luminance', 'meter_power', 'measure_battery'];
  const ago = (iso) => {
    if (!iso) return '';
    const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    if (!isFinite(m)) return '';
    if (m < 1) return 'lige nu';
    if (m < 60) return `${m} min siden`;
    if (m < 60 * 24) return `${Math.round(m / 60)} t siden`;
    return new Date(iso).toLocaleString(LOCALE, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  };
  function capValue(id, c) {
    const v = c.value;
    if (v == null) return '–';
    if (typeof v === 'boolean') {
      if (id === 'alarm_contact') return v ? 'Ja' : 'Nej (lukket)';
      return v ? 'Ja' : 'Nej';
    }
    if (typeof v === 'number') {
      if (PERCENT.has(id)) return `${Math.round(v * 100)}%`;
      const u = c.units === '°C' || id.includes('temperature') ? '°' : c.units ? ` ${c.units}` : id.startsWith('measure_battery') ? '%' : '';
      return `${fmt(v, Math.abs(v) >= 100 ? 0 : c.decimals ?? 1)}${u}`;
    }
    const opt = (c.values || []).find((o) => o.id === v);
    return esc(opt ? opt.title : String(v));
  }

  let openDevId = null;
  const graphCache = new Map(); // `${id}/${cap}` -> {at, values} eller {at, error}

  function controlsHtml(d) {
    const out = [];
    const c = (k) => capOf(d, k);
    if (c('onoff') && c('onoff').setable !== false) out.push(`<button type="button" class="add-btn wide dv-toggle" data-cap="onoff">${val(d, 'onoff') ? 'Sluk' : 'Tænd'}</button>`);
    ['dim', 'windowcoverings_set', 'volume_set'].forEach((k) => {
      if (c(k) && c(k).setable !== false) out.push(`<label class="dv-slider">${CAP_NAMES[k][0]} ${CAP_NAMES[k][1]} <b>${Math.round((val(d, k) || 0) * 100)}%</b>
        <input type="range" min="0" max="100" step="5" value="${Math.round((val(d, k) || 0) * 100)}" data-cap="${k}"></label>`);
    });
    if (c('target_temperature') && c('target_temperature').setable !== false) {
      out.push(`<div class="dv-temp"><span>🎯 Måltemperatur</span><button type="button" class="pill-btn" data-temp="-0.5">−</button><b>${fmt(val(d, 'target_temperature'))}°</b><button type="button" class="pill-btn" data-temp="0.5">+</button></div>`);
    }
    return out.length ? `<div class="dv-controls">${out.join('')}</div>` : '';
  }

  function sparkline(values, unit) {
    const pts = values.filter((x) => x && x.v != null && isFinite(x.v));
    if (pts.length < 2) return '<div class="dt-sub">Ingen historik endnu.</div>';
    const W = 1000, H = 190, padL = 56, padB = 36, padT = 16;
    const t0 = new Date(pts[0].t).getTime(); const t1 = new Date(pts[pts.length - 1].t).getTime();
    let lo = Math.min(...pts.map((p) => p.v)); let hi = Math.max(...pts.map((p) => p.v));
    if (hi === lo) { hi += 1; lo -= 1; }
    const x = (t) => padL + ((new Date(t).getTime() - t0) / Math.max(1, t1 - t0)) * (W - padL - 6);
    const y = (v) => padT + (H - padT - padB) * (1 - (v - lo) / (hi - lo));
    const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join('');
    let s = `<svg viewBox="0 0 ${W} ${H}" class="chart dv-chart" role="img" aria-label="Historik">`;
    [lo, (lo + hi) / 2, hi].forEach((v) => { s += `<line x1="${padL}" x2="${W}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${padL - 8}" y="${y(v) + 7}" class="axis" text-anchor="end">${fmt(v, hi - lo < 10 ? 1 : 0)}</text>`; });
    for (let h = 0; h <= 24; h += 6) { const t = t1 - (24 - h) * 3600000; if (t >= t0) s += `<text x="${x(t)}" y="${H - 6}" class="axis" text-anchor="${h === 24 ? 'end' : 'middle'}">${new Date(t).getHours()}:00</text>`; }
    s += `<path d="${d}" fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linejoin="round"/>`;
    const last = pts[pts.length - 1];
    s += `<circle cx="${x(last.t)}" cy="${y(last.v)}" r="5" fill="var(--accent)" stroke="#fff" stroke-width="2"/>`;
    return `${s}</svg><div class="dt-sub">Sidste 24 timer · ${esc(unit)}</div>`;
  }

  function graphHtml(d) {
    const cap = GRAPH_CAPS.find((k) => val(d, k) != null);
    if (!cap) return '';
    const key = `${d.id}/${cap}`;
    const g = graphCache.get(key);
    const title = `<div class="dt-day-name">${CAP_NAMES[cap][0]} ${CAP_NAMES[cap][1]}</div>`;
    if (!homeyDevices) return title + '<div class="dt-sub">Historik vises, når Homey er forbundet.</div>';
    if (!g || Date.now() - g.at > 5 * 60000) {
      if (!g || !g.loading) {
        graphCache.set(key, { ...(g || {}), loading: true, at: g ? g.at : 0 });
        Homey.getInsights(homeyCfg, d.id, cap)
          .then((r) => graphCache.set(key, { at: Date.now(), values: (r && (r.values || r)) || [] }))
          .catch((e) => graphCache.set(key, { at: Date.now(), error: e.message }))
          .finally(() => { if (openDevId === d.id) renderDevice(); });
      }
      if (!g || (!g.values && !g.error)) return title + '<div class="dt-sub">Henter historik…</div>';
    }
    if (g.error) return title + '<div class="dt-sub">Historik er ikke tilgængelig (API-nøglen skal have adgang til Insights).</div>';
    const unit = (capOf(d, cap) && capOf(d, cap).units) || '';
    return title + sparkline(Array.isArray(g.values) ? g.values : [], unit);
  }

  function approxRow(d) {
    const w = approxPower(d);
    if (w == null) return '';
    const a = (d.energyObj && d.energyObj.approximation) || (d.energy && d.energy.approximation) || {};
    const how = num(a.usageConstant) != null ? `konstant ${fmt(num(a.usageConstant), 0)} W` : `${fmt(num(a.usageOn) || 0, 0)} W tændt${num(a.usageOff) ? `, ${fmt(num(a.usageOff), 1)} W slukket` : ''}`;
    return `<div class="dv-row"><span>⚡</span><span>Anslået effekt</span><b>≈${fmt(w, w < 10 ? 1 : 0)} W</b><small>${esc(how)} (angivet i Homey)</small></div>`;
  }
  function renderDevice() {
    const d = devicesNow()[openDevId];
    if (!d || !$('#detail').open) { openDevId = null; return; }
    if ($('#detail').contains(document.activeElement) && document.activeElement.type === 'range') return; // rør ikke en skyder, man trækker i
    const caps = Object.entries(d.capabilitiesObj || {}).filter(([k]) => !k.startsWith('button'));
    const last = caps.map(([, c]) => c.lastUpdated).filter(Boolean).sort().pop();
    const zn = zoneName(d);
    const sub = [zn && `📍 ${esc(zn)}`, d.driverId || d.driverUri ? esc(String(d.driverId || '').split(':').pop() || '') : '', d.available === false ? `⚠️ Ikke tilgængelig${d.unavailableMessage ? `: ${esc(d.unavailableMessage)}` : ''}` : '✓ Tilgængelig', last ? `Opdateret ${esc(ago(last))}` : '']
      .filter(Boolean).join(' · ');
    const rows = caps.map(([k, c]) => {
      const [icon, name] = CAP_NAMES[k] || CAP_NAMES[k.split('.')[0]] || ['•', c.title || k];
      const label = k.includes('.') && c.title ? c.title : name;
      return `<div class="dv-row"><span>${icon}</span><span>${esc(label)}</span><b>${capValue(k.split('.')[0], c)}</b><small>${esc(ago(c.lastUpdated))}</small></div>`;
    }).join('') + approxRow(d);
    $('#detailTitle').innerHTML = `<button type="button" class="dv-icon-btn" data-pick-icon title="Skift ikon">${iconOf(d)}</button> ${esc(d.name)}`;
    $('#detailBody').innerHTML = `<div class="dt-sub">${sub}</div>${controlsHtml(d)}<div class="dv-grid"><div class="dv-rows">${rows || '<div class="dt-sub">Ingen værdier.</div>'}</div><div class="dv-graph">${graphHtml(d)}</div></div>`;
  }
  function openDevice(id) {
    openDevId = id;
    detail('', '');
    renderDevice();
  }

  async function setCap(d, k, v) {
    const c = capOf(d, k); if (!c) return;
    const prev = c.value; c.value = v;
    renderDevice(); renderHome();
    if (!homeyDevices) return; // demo
    try { await Homey.setCapability(homeyCfg, d.id, k, v); } catch (err) {
      c.value = prev; renderDevice(); renderHome();
      cardStatus('homey', 'error', `Kunne ikke ændre ${d.name}`, refreshHomey);
    }
  }
  $('#detailBody').addEventListener('click', (e) => {
    const d = openDevId && devicesNow()[openDevId]; if (!d) return;
    if (e.target.closest('.dv-toggle')) { setOnOff(d, !val(d, 'onoff')).then(() => { renderDevice(); renderHome(); }); renderDevice(); return; }
    const t = e.target.closest('[data-temp]');
    if (t) {
      const c = capOf(d, 'target_temperature');
      const next = Math.min(c.max ?? 35, Math.max(c.min ?? 5, Number(val(d, 'target_temperature') || 20) + Number(t.dataset.temp)));
      setCap(d, 'target_temperature', next);
    }
  });
  $('#detailBody').addEventListener('input', (e) => {
    const r = e.target.closest('input[type=range][data-cap]'); if (!r) return;
    r.previousElementSibling.textContent = `${r.value}%`;
  });
  $('#detailBody').addEventListener('change', (e) => {
    const r = e.target.closest('input[type=range][data-cap]'); if (!r) return;
    const d = openDevId && devicesNow()[openDevId]; if (!d) return;
    r.blur();
    setCap(d, r.dataset.cap, Number(r.value) / 100);
  });
  $('#detail').addEventListener('close', () => { openDevId = null; });

  const pollMs = Math.max(3, (window.DASHBOARD_CONFIG || {}).homeyPollSeconds || 10) * 1000;
  // Hyppigt mens Smarthome er åben, ellers hvert minut (så forbrugsgrafen og natteskærmen har data)
  let lastPoll = 0;
  setInterval(() => {
    const active = $('main.grid').dataset.tab === 'smarthome';
    if (document.hidden || (!active && Date.now() - lastPoll < 60000)) return;
    lastPoll = Date.now();
    refreshHomey();
  }, pollMs);
  window.HomeyState = { insideTemp: () => {
    if (!homeyDevices) return null;
    const t = insideTempSource(Object.values(homeyDevices)).list;
    return t.length ? t.reduce((s, d) => s + Number(val(d, 'measure_temperature')), 0) / t.length : null;
  } };

  /* ---------- Indstillinger ---------- */
  const dlg = $('#settings');
  const msg = (text, kind = '') => { const m = $('#homeyMsg'); m.textContent = text; m.className = `settings-status ${kind}`; };

  function renderTempPick() {
    const temps = homeyDevices ? tempSensors(Object.values(homeyDevices)).filter((d) => !isOutside(d)) : [];
    $('#insideTempWrap').hidden = temps.length < 1;
    const cur = insideTempSource(Object.values(homeyDevices || {})).list;
    const auto = !homeyCfg.insideTemp;
    $('#insideTempPick').innerHTML = temps.map((d) => `<button type="button" class="chip${cur.length === 1 && cur[0].id === d.id ? ' active' : ''}" data-id="${esc(d.id)}">${val(d, 'alarm_motion') != null ? '🏃' : '🌡️'} ${esc(d.name)} · ${fmt(val(d, 'measure_temperature'))}°${auto && cur.length === 1 && cur[0].id === d.id ? ' (standard)' : ''}</button>`).join('')
      + `<button type="button" class="chip${cur.length > 1 ? ' active' : ''}" data-id="avg">Gennemsnit af alle</button>`;
  }
  $('#insideTempPick').addEventListener('click', (e) => {
    const b = e.target.closest('.chip'); if (!b) return;
    homeyCfg.insideTemp = b.dataset.id === 'avg' ? '__avg' : b.dataset.id;
    Homey.save(homeyCfg); renderTempPick(); renderHome();
  });

  function renderPicker() {
    renderTempPick();
    const wrap = $('#devicePickerWrap');
    if (!homeyDevices) { wrap.hidden = true; return; }
    wrap.hidden = false;
    const hiddenSet = new Set(homeyCfg.hidden || []);
    const byZone = {};
    Object.values(homeyDevices).forEach((d) => { (byZone[zoneName(d) || 'Uden zone'] ||= []).push(d); });
    $('#devicePicker').innerHTML = Object.keys(byZone).sort((a, b) => a.localeCompare(b, LOCALE)).map((z) =>
      `<div class="zone">${esc(z)}</div>` + byZone[z].sort((a, b) => a.name.localeCompare(b.name, LOCALE)).map((d) =>
        `<label class="pick"><input type="checkbox" value="${esc(d.id)}"${hiddenSet.has(d.id) ? '' : ' checked'}>
        <span>${ICONS[d.class] || '⚙️'} ${esc(d.name)}</span></label>`).join('')).join('');
  }

  $('#settingsBtn').addEventListener('click', () => {
    $('#homeyAddress').value = homeyCfg.address || '';
    $('#homeyToken').value = homeyCfg.token || '';
    if ($('#homeyCloudId')) $('#homeyCloudId').value = homeyCfg.cloudId || '';
    msg(homeyDevices ? connectedMsg() : homeyError, homeyDevices ? 'ok' : 'err');
    const u = window.Auth && window.Auth.user;
    $('#accountInfo').textContent = u ? `Logget ind som ${u.displayName} (${u.user.email})` : '';
    renderPicker();
    dlg.showModal();
  });
  dlg.addEventListener('close', () => renderHome());

  const connectedMsg = () => `Forbundet ${Homey.currentRoute && Homey.currentRoute() === 'cloud' ? 'via cloud ☁️' : 'lokalt'} · ${Object.keys(homeyDevices || {}).length} enheder fundet`;

  $('#homeyConnect').addEventListener('click', async () => {
    const cloudInput = $('#homeyCloudId');
    const cfg = { ...homeyCfg, address: $('#homeyAddress').value.trim(), token: $('#homeyToken').value.trim(),
      cloudId: cloudInput ? cloudInput.value.trim() : (homeyCfg.cloudId || '') };
    if (!homeyConfigured(cfg)) { msg('Udfyld API-nøgle og IP-adresse (og gerne Homey-ID, så det også virker hjemmefra).', 'err'); return; }
    msg('Forbinder…');
    Homey.resetRoute && Homey.resetRoute();
    try {
      const [devices, zones] = await Promise.all([Homey.getDevices(cfg), Homey.getZones(cfg)]);
      // Find selv Homey-ID'et, hvis det mangler og Homey oplyser det lokalt.
      if (!cfg.cloudId && Homey.detectCloudId) {
        cfg.cloudId = await Homey.detectCloudId(cfg);
        if (cfg.cloudId && cloudInput) cloudInput.value = cfg.cloudId;
      }
      homeyCfg = cfg;
      Homey.save(homeyCfg);
      await vaultSave(cfg.address, cfg.token, cfg.cloudId);
      homeyDevices = devices || {};
      homeyZones = zones || {};
      homeyError = '';
      msg(connectedMsg() + (cfg.cloudId ? '' : ' · Uden Homey-ID virker det kun på hjemmenettet'), 'ok');
      renderPicker();
    } catch (e) {
      msg(e.message, 'err');
    }
  });

  // Adresse og nøgle gemmes krypteret i Supabase Vault (kun for allowed_users),
  // så alle skærme husker forbindelsen efter login. localStorage er kun en lokal kopi.
  async function vaultSave(address, token, cloudId) {
    if (!window.sb) return;
    // homey_set_config kræver en adresse; har man kun Homey-ID (ingen IP), gemmes en tom adresse.
    const { error } = await window.sb.rpc('homey_set_config', { p_address: token ? (address || '') : null, p_token: token });
    if (error) console.warn('Homey: kunne ikke gemme i Supabase', error.message);
    // Homey-ID gemmes for sig (kræver migrationen homey_cloud_id). Mangler den, huskes ID'et kun på denne skærm.
    const r = await window.sb.rpc('homey_set_cloud_id', { p_cloud_id: token && cloudId ? cloudId : null });
    if (r.error) console.warn('Homey: kunne ikke gemme Homey-ID i Supabase', r.error.message);
  }
  async function vaultLoad() {
    const { data, error } = await window.sb.rpc('homey_get_config');
    if (error) { console.warn('Homey: kunne ikke hente fra Supabase', error.message); return; }
    const row = Array.isArray(data) ? data[0] : data;
    const cid = await window.sb.rpc('homey_get_cloud_id');
    const cloudOk = !cid.error;
    const cloudId = cloudOk ? (cid.data || '') : (homeyCfg.cloudId || '');
    if (row && row.token) {
      const address = row.address || '';
      if (address !== (homeyCfg.address || '') || row.token !== homeyCfg.token || cloudId !== (homeyCfg.cloudId || '')) {
        homeyCfg = { ...homeyCfg, address, token: row.token, cloudId };
        Homey.save(homeyCfg);
        Homey.resetRoute && Homey.resetRoute();
        homeyDevices = null;
        refreshHomey();
      }
      // Homey-ID der kun lå lokalt, flyttes op i Vault, når migrationen er kørt
      if (cloudOk && !cid.data && homeyCfg.cloudId) vaultSave(homeyCfg.address, homeyCfg.token, homeyCfg.cloudId);
    } else if (homeyConfigured(homeyCfg)) {
      vaultSave(homeyCfg.address, homeyCfg.token, homeyCfg.cloudId); // flyt en nøgle, der kun lå lokalt, op i Vault
    }
  }
  window.addEventListener('load', () => { if (window.Auth) window.Auth.onReady(vaultLoad); });

  $('#homeyForget').addEventListener('click', () => {
    Homey.clear();
    vaultSave(null, null, null);
    Homey.resetRoute && Homey.resetRoute();
    homeyCfg = { hidden: homeyCfg.hidden, insideTemp: homeyCfg.insideTemp };
    if ($('#homeyCloudId')) $('#homeyCloudId').value = '';
    homeyDevices = null;
    homeyError = '';
    $('#homeyAddress').value = '';
    $('#homeyToken').value = '';
    msg('Homey er glemt på alle skærme.');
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
    homeyCfg.hidden = [...$('#devicePicker').querySelectorAll('input:not(:checked)')].map((i) => i.value);
    Homey.save(homeyCfg);
  });

  /* ---------- Faner ---------- */
  let tabTimer;
  function showTab(name) {
    $('main.grid').dataset.tab = name;
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
    clearTimeout(tabTimer);
    if (name !== 'hjem') tabTimer = setTimeout(() => showTab('hjem'), 5 * 60 * 1000); // tilbage til Hjem efter 5 min
    if (name === 'smarthome') { refreshHomey(); if (window.Energy) window.Energy.render(); }
  }
  $('#tabs').addEventListener('click', (e) => { const t = e.target.closest('.tab'); if (t) { $('main.grid').classList.remove('from-left', 'from-right'); showTab(t.dataset.tab); } });

  // Swipe til venstre/højre mellem fanerne
  const TAB_ORDER = [...document.querySelectorAll('.tab')].map((t) => t.dataset.tab);
  let swipe = null;
  $('main.grid').addEventListener('pointerdown', (e) => {
    if (e.target.closest('.chips, .chart, input, .seg, .ed-list')) { swipe = null; return; }
    // Ikke fane-swipe, når fingeren starter i noget, der kan scrolle sidelæns (fx madplanen på mobil)
    for (let n = e.target; n && n !== e.currentTarget; n = n.parentElement) {
      if (n.scrollWidth > n.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(n).overflowX)) { swipe = null; return; }
    }
    swipe = { x: e.clientX, y: e.clientY, t: Date.now() };
  });
  $('main.grid').addEventListener('pointerup', (e) => {
    if (!swipe) return;
    const dx = e.clientX - swipe.x; const dy = e.clientY - swipe.y; const dt = Date.now() - swipe.t;
    swipe = null;
    if (Math.abs(dx) < 120 || Math.abs(dx) < Math.abs(dy) * 2 || dt > 700) return;
    const i = TAB_ORDER.indexOf($('main.grid').dataset.tab);
    const next = TAB_ORDER[i + (dx < 0 ? 1 : -1)];
    if (!next) return;
    const g = $('main.grid');
    g.classList.remove('from-left', 'from-right'); void g.offsetWidth;
    g.classList.add(dx < 0 ? 'from-right' : 'from-left');
    showTab(next);
    // Undgå at swipe også tæller som et tryk på det kort, fingeren startede på
    const stop = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
    document.addEventListener('click', stop, { capture: true, once: true });
    setTimeout(() => document.removeEventListener('click', stop, { capture: true }), 300);
  });
  $('main.grid').addEventListener('pointercancel', () => { swipe = null; });
  document.addEventListener('pointerdown', () => {
    if ($('main.grid').dataset.tab !== 'hjem') { clearTimeout(tabTimer); tabTimer = setTimeout(() => showTab('hjem'), 5 * 60 * 1000); }
  });

  /* ---------- Natteskærm ---------- */
  const NIGHT_KEY = 'bronimo.night';
  let night = { on: true, from: 23, to: 6 };
  try { night = { ...night, ...JSON.parse(localStorage.getItem(NIGHT_KEY) || '{}') }; } catch { /* ignorer */ }
  let lastTouch = Date.now();
  const isNightHour = (h) => (night.from > night.to ? h >= night.from || h < night.to : h >= night.from && h < night.to);
  function renderNightSettings() {
    $('#nightFromVal').textContent = String(night.from).padStart(2, '0');
    $('#nightToVal').textContent = String(night.to).padStart(2, '0');
    $('#nightOn').checked = night.on;
  }
  const saveNight = () => { localStorage.setItem(NIGHT_KEY, JSON.stringify(night)); renderNightSettings(); };
  $('#nightFromMinus').addEventListener('click', () => { night.from = (night.from + 23) % 24; saveNight(); });
  $('#nightFromPlus').addEventListener('click', () => { night.from = (night.from + 1) % 24; saveNight(); });
  $('#nightToMinus').addEventListener('click', () => { night.to = (night.to + 23) % 24; saveNight(); });
  $('#nightToPlus').addEventListener('click', () => { night.to = (night.to + 1) % 24; saveNight(); });
  $('#nightOn').addEventListener('change', () => { night.on = $('#nightOn').checked; saveNight(); });
  $('#settingsBtn').addEventListener('click', renderNightSettings);
  renderNightSettings();

  function nightTick() {
    const now = new Date();
    const el = $('#night');
    const anyOpen = document.querySelector('dialog[open]');
    const shouldSleep = night.on && isNightHour(now.getHours()) && Date.now() - lastTouch > 2 * 60 * 1000 && !anyOpen && !document.body.classList.contains('locked');
    if (shouldSleep && el.hidden) showTab('hjem');
    el.hidden = !shouldSleep;
    if (shouldSleep) {
      $('#nightTime').textContent = now.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
      $('#nightDate').textContent = cap(now.toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' }));
      const t = window.HomeyState && window.HomeyState.insideTemp();
      $('#nightInfo').textContent = t != null ? `${fmt(t)}° inde` : '';
    }
  }
  // Første berøring på natteskærmen vækker kun skærmen og trykker ikke på noget bagved
  $('#night').addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); lastTouch = Date.now(); $('#night').hidden = true; });
  document.addEventListener('pointerdown', () => { lastTouch = Date.now(); }, true);
  setInterval(nightTick, 15000);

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
