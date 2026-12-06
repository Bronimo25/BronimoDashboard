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
    dv('d1', 'Loftlampe', 'z1', 'light', { onoff: true, dim: 0.7 }),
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

  const devicesNow = () => homeyDevices || demoDevices;
  const zonesNow = () => (homeyDevices ? homeyZones : demoZones);
  const zoneName = (d) => (zonesNow()[d.zone] && zonesNow()[d.zone].name) || '';
  const iconOf = (d) => {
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
  function powerNow(devs) {
    const main = mainMeters(devs).filter((d) => val(d, 'measure_power') != null);
    const list = main.length ? main : devs.filter((d) => val(d, 'measure_power') != null && val(d, 'onoff') !== false);
    return list.reduce((s, d) => s + Number(val(d, 'measure_power')), 0);
  }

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
    const temps = devs.filter((d) => val(d, 'measure_temperature') != null && d.class !== 'thermostat');
    const outside = temps.find((d) => /ude|udendørs|outdoor|udenfor/i.test(d.name + ' ' + zoneName(d)));
    const inside = temps.filter((d) => d !== outside);
    const avgIn = inside.length ? inside.reduce((s, d) => s + Number(val(d, 'measure_temperature')), 0) / inside.length : null;
    const names = (list) => list.map((d) => d.name).slice(0, 3).join(', ') + (list.length > 3 ? ` +${list.length - 3}` : '');
    const tile = (icon, label, value, sub, cls = '') => `<div class="stat ${cls}"><div class="stat-icon">${icon}</div>
      <div><div class="stat-label">${esc(label)}</div><div class="stat-value">${value}</div>${sub ? `<div class="stat-sub">${esc(sub)}</div>` : ''}</div></div>`;
    let html = '';
    if (alarms.length) html += tile('🚨', 'Alarm', esc(names(alarms)), '', 'alert');
    html += tile('💡', 'Lys tændt', `${lightsOn.length}`, lightsOn.length ? names(lightsOn) : 'Alt er slukket', lightsOn.length ? 'warm' : '')
      .replace('</div></div>', `</div>${lightsOn.length ? '<button class="pill-btn stat-btn" id="allLightsOff">Sluk alt lys</button>' : ''}</div>`);
    html += tile('⚡', 'Strøm nu', `${fmt(power, 0)} W`, kwh != null ? `${fmt(kwh, 1)} kWh i dag${mainMeters(devs).length ? '' : ' (målte enheder)'}` : '');
    if (avgIn != null || outside) html += tile('🌡️', 'Temperatur', avgIn != null ? `${fmt(avgIn)}° inde` : '–', outside ? `${fmt(val(outside, 'measure_temperature'))}° ude` : '');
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
    if (d.available === false) cls.push('offline');
    if (val(d, 'alarm_contact') === true || val(d, 'alarm_smoke') || val(d, 'alarm_water')) cls.push('alert');
    if (val(d, 'alarm_motion') === true) cls.push('motion');
    const bat = val(d, 'measure_battery');
    return `<button class="${cls.join(' ')}" data-id="${esc(d.id)}">
      <span class="device-top"><span class="device-icon">${iconOf(d)}</span>${bat != null && bat <= LOW_BATTERY ? `<span class="bat-low">🪫 ${bat}%</span>` : ''}</span>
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
        <div class="zone-head"><span class="zone-name">${esc(zn)}</span>
          <span class="zone-info">${t ? `🌡️ ${fmt(val(t, 'measure_temperature'))}°` : ''}${h ? ` · 💧 ${fmt(val(h, 'measure_humidity'), 0)}%` : ''}${lightsOn ? ` · 💡 ${lightsOn}` : ''}</span></div>
        <div class="zone-devices">${list.map(deviceHtml).join('')}</div></section>`;
    }).join('');
    if (homeyDevices && !devs.length) html += '<div class="cal-empty">Ingen enheder at vise. Tryk på ⚙️ for at vælge.</div>';
    $('#home').innerHTML = html;

    const status = $('#homeyStatus');
    const connected = homeyDevices && !homeyError;
    status.classList.toggle('ok', !!connected);
    status.textContent = connected ? 'Homey Pro · forbundet' : homeyCfg.token ? 'Homey Pro · ingen forbindelse' : 'Homey Pro · ikke sat op';
    $('#homeNote').textContent = homeyDevices ? '' : 'Eksempeldata · tryk på ⚙️ for at forbinde Homey Pro';
  }

  async function refreshHomey() {
    if (!homeyCfg.address || !homeyCfg.token) { homeyDevices = null; homeyError = ''; cardStatus('homey', 'ok'); renderHome(); return; }
    if (!homeyDevices) cardStatus('homey', 'loading');
    try {
      const [devices, zones] = await Promise.all([Homey.getDevices(homeyCfg), homeyDevices ? Promise.resolve(homeyZones) : Homey.getZones(homeyCfg)]);
      homeyDevices = devices || {};
      homeyZones = zones || {};
      homeyError = '';
      const devs = Object.values(homeyDevices);
      if (window.Energy && devs.some((d) => val(d, 'measure_power') != null)) {
        window.Energy.recordPower(powerNow(devs));
      }
      cardStatus('homey', 'ok');
    } catch (e) {
      homeyError = e.message;
      cardStatus('homey', 'error', 'Homey svarer ikke', refreshHomey); $('#homeyStatus').title = e.message;
    }
    if (!$('#settings').open) { renderHome(); if (window.Energy) window.Energy.render(); }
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

  $('#home').addEventListener('click', async (e) => {
    const btn = e.target.closest('.device');
    if (!btn) return;
    const d = devicesNow()[btn.dataset.id];
    if (!d || !isToggle(d) || busy.has(d.id)) return;
    await setOnOff(d, !val(d, 'onoff'));
    renderHome();
  });

  $('#homeOverview').addEventListener('click', async (e) => {
    if (!e.target.closest('#allLightsOff')) return;
    const on = shownDevices().filter((d) => d.class === 'light' && val(d, 'onoff') === true && isToggle(d));
    await Promise.all(on.map((d) => setOnOff(d, false)));
    renderHome();
  });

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
    const t = shownDevices().filter((d) => val(d, 'measure_temperature') != null && d.class !== 'thermostat' && !/ude|udenfor|outdoor/i.test(d.name + ' ' + zoneName(d)));
    return homeyDevices && t.length ? t.reduce((s, d) => s + Number(val(d, 'measure_temperature')), 0) / t.length : null;
  } };

  /* ---------- Indstillinger ---------- */
  const dlg = $('#settings');
  const msg = (text, kind = '') => { const m = $('#homeyMsg'); m.textContent = text; m.className = `settings-status ${kind}`; };

  function renderPicker() {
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
      await vaultSave(cfg.address, cfg.token);
      homeyDevices = devices || {};
      homeyZones = zones || {};
      homeyError = '';
      msg(`Forbundet · ${Object.keys(homeyDevices).length} enheder fundet`, 'ok');
      renderPicker();
    } catch (e) {
      msg(e.message, 'err');
    }
  });

  // Adresse og nøgle gemmes krypteret i Supabase Vault (kun for allowed_users),
  // så alle skærme husker forbindelsen efter login. localStorage er kun en lokal kopi.
  async function vaultSave(address, token) {
    if (!window.sb) return;
    const { error } = await window.sb.rpc('homey_set_config', { p_address: address, p_token: token });
    if (error) console.warn('Homey: kunne ikke gemme i Supabase', error.message);
  }
  async function vaultLoad() {
    const { data, error } = await window.sb.rpc('homey_get_config');
    if (error) { console.warn('Homey: kunne ikke hente fra Supabase', error.message); return; }
    const row = Array.isArray(data) ? data[0] : data;
    if (row && row.address && row.token) {
      if (row.address !== homeyCfg.address || row.token !== homeyCfg.token) {
        homeyCfg = { ...homeyCfg, address: row.address, token: row.token };
        Homey.save(homeyCfg);
        homeyDevices = null;
        refreshHomey();
      }
    } else if (homeyCfg.address && homeyCfg.token) {
      vaultSave(homeyCfg.address, homeyCfg.token); // flyt en nøgle, der kun lå lokalt, op i Vault
    }
  }
  window.addEventListener('load', () => { if (window.Auth) window.Auth.onReady(vaultLoad); });

  $('#homeyForget').addEventListener('click', () => {
    Homey.clear();
    vaultSave(null, null);
    homeyCfg = { hidden: homeyCfg.hidden };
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
