(() => {
  'use strict';

  const LOCALE = 'da-DK';
  const $ = (sel) => document.querySelector(sel);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sameDay = (a, b) => a.toDateString() === b.toDateString();
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

  /* ---------- Ur og dato ---------- */
  // Stor ugedag i serif øverst til venstre (hilsen + ugedag + dato), uret midt i toppen (Runes ønske 14. dec).
  const greeting = (h) => (h < 5 ? 'God nat' : h < 10 ? 'God morgen' : h < 12 ? 'God formiddag' : h < 18 ? 'God eftermiddag' : 'God aften');
  function tick() {
    const now = new Date();
    $('#time').textContent = now.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
    const wd = $('#weekday');
    if (!wd) { // ældre index.html i cache
      $('#date').textContent = cap(now.toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' }));
      return;
    }
    $('#greet').textContent = greeting(now.getHours());
    wd.textContent = cap(now.toLocaleDateString(LOCALE, { weekday: 'long' }));
    $('#date').textContent = now.toLocaleDateString(LOCALE, { day: 'numeric', month: 'long', year: 'numeric' });
    placeClock();
  }
  // Uret står midt på skærmen. Er der ikke plads mellem datoen og knapperne til højre, står det i rækken i stedet.
  function placeClock() {
    const clock = $('#clock');
    if (!clock || !clock.closest('.topbar')) return;
    clock.classList.remove('inline');
    const quote = $('#quote'); // står efter datoen og må kun fylde det, der er fri plads til
    if (quote) { quote.style.width = ''; quote.style.display = ''; }
    if (window.matchMedia('(max-width: 768px)').matches) return;
    if (quote) quote.style.display = 'none'; // uret og knapperne placeres først, som om citatet ikke var der
    const c = clock.getBoundingClientRect();
    // Fanerne ligger i bunden på store skærme, så til venstre er det datoen, uret skal holde afstand til
    const day = $('.dayhead').getBoundingClientRect();
    const right = [...document.querySelectorAll('.topbar > .msgs, .topbar > .home-quick, .topbar > .waste, .topbar > .topbar-right')]
      .map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0).reduce((m, r) => Math.min(m, r.left), Infinity);
    if (day.right + 16 > c.left || c.right + 16 > right) clock.classList.add('inline');
    if (!quote || quote.hidden || clock.classList.contains('inline')) return;
    const free = c.left - day.right - 76; // 38 px luft på hver side, så citatet står midt mellem datoen og uret
    // Under 220 px bliver citatet ulæseligt: så udelades det
    if (free >= 220) { quote.style.display = ''; quote.style.width = `${free}px`; }
  }
  window.addEventListener('resize', placeClock);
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

  // Info-ikon (Runes valg 8. dec): blød blå, tonet cirkel med i. Farve fra currentColor.
  const INFO_ICON = '<svg class="info-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="currentColor" fill-opacity=".16" stroke="none"/><path d="M12 11.5v5"/><circle cx="12" cy="7.8" r="1.3" fill="currentColor" stroke="none"/></svg>';

  // Tegn en Rediger-liste om i baggrunden, men aldrig mens nogen skriver i den: så forsvandt teksten midt i et ord.
  const idleTimers = new Map();
  function renderWhenIdle(dlg, render) {
    clearTimeout(idleTimers.get(dlg));
    if (!dlg.open) return;
    const a = document.activeElement;
    if (a && dlg.contains(a) && a.matches('input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea, select')) {
      idleTimers.set(dlg, setTimeout(() => renderWhenIdle(dlg, render), 400));
    } else render();
  }

  window.Dash = { placeClock, LOCALE, $, esc, sameDay, cap, addDays, today, cardStatus, detail, INFO_ICON, renderWhenIdle };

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

  /* ---------- Sektioner og rækkefølge (✏️ Rediger) ---------- */
  // Enhederne vises i sektioner efter type. Under ✏️ Rediger kan kortene trækkes i ny rækkefølge,
  // flyttes til en anden sektion eller skjules. Gemmes i tabellen homey_layout (én række, id 'main'),
  // så skærm og mobil er ens, med en lokal kopi i localStorage.
  const LAYOUT_KEY = 'bronimo.homey.layout';
  const DEF_SECTIONS = [
    { id: 'lys', name: 'Lys', icon: '💡' }, { id: 'stik', name: 'Stik og kontakter', icon: '🔌' },
    { id: 'klima', name: 'Klima', icon: '🌡️' }, { id: 'medier', name: 'Medier', icon: '📺' },
    { id: 'gardiner', name: 'Gardiner', icon: '🪟' },
    { id: 'sikkerhed', name: 'Sikkerhed', icon: '🔒' }, { id: 'sensorer', name: 'Sensorer', icon: '📟' },
    { id: 'andet', name: 'Andet', icon: '⚙️' },
  ];
  const isDefSection = (id) => DEF_SECTIONS.some((s) => s.id === id);
  function normLayout(l) {
    l = l && typeof l === 'object' ? l : {};
    const secs = (Array.isArray(l.sections) ? l.sections : []).filter((s) => s && s.id && s.name && s.id !== 'apparater').map((s) => ({ id: String(s.id), name: String(s.name), icon: s.icon || '' }));
    DEF_SECTIONS.forEach((s) => { if (!secs.some((x) => x.id === s.id)) secs.push({ ...s }); });
    return { sections: secs, dev: { ...(l.dev || {}) }, order: { ...(l.order || {}) }, hidden: Array.isArray(l.hidden) ? [...l.hidden] : [...(homeyCfg.hidden || [])] };
  }
  const layoutLocal = (() => { try { return JSON.parse(localStorage.getItem(LAYOUT_KEY)); } catch (_) { return null; } })();
  let layout = normLayout(layoutLocal);

  const MEDIA_RE = /^(tv|speaker|amplifier|mediaplayer|settopbox|receiver|soundbar)$/;
  const APPLIANCE_RE = /^(washer|dryer|dishwasher|kettle|coffeemachine|vacuumcleaner|oven|fridge|freezer|cooktop|microwave)$/;
  function typeOf(d) {
    const c = d.class || '';
    if (c === 'light') return 'lys';
    if (MEDIA_RE.test(c)) return 'medier';
    if (/^(windowcoverings|blinds|curtain|sunshade|awning)$/.test(c)) return 'gardiner';
    if (c === 'evcharger') return 'stik';
    // Apparater (støvsugere m.fl.) har ingen sektion (Runes ønske 21. dec). Robotten har sit eget kort.
    if (APPLIANCE_RE.test(c)) return 'apparater';
    if (/^(lock|homealarm|camera|doorbell)$/.test(c) || ['alarm_smoke', 'alarm_water', 'alarm_co', 'locked'].some((k) => val(d, k) != null)) return 'sikkerhed';
    if (/^(thermostat|heater|fan|airconditioning|heatpump|boiler)$/.test(c)) return 'klima';
    if (c === 'socket') return 'stik';
    if (val(d, 'alarm_motion') != null || val(d, 'alarm_contact') != null) return 'sensorer';
    if (['measure_temperature', 'measure_humidity', 'measure_co2', 'measure_pm25'].some((k) => val(d, k) != null)) return 'klima';
    if (c === 'sensor') return 'sensorer';
    if (capOf(d, 'dim')) return 'lys';
    if (capOf(d, 'onoff')) return 'stik';
    return 'andet';
  }
  const sectionOf = (d) => { const s = layout.dev[d.id]; return s && layout.sections.some((x) => x.id === s) ? s : typeOf(d); };
  // Stort kort med skyder for alt, der kan dæmpes. Resten får et lille kort.
  const isDimmable = (d) => isToggle(d) && capOf(d, 'dim') && capOf(d, 'dim').setable !== false;

  function saveLayoutLocal() { try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout)); } catch (_) {} }
  let layoutSaveTimer = null;
  function saveLayout() {
    saveLayoutLocal();
    homeyCfg.hidden = layout.hidden; Homey.save(homeyCfg); // ældre kopi, så en gammel app.js stadig skjuler de samme
    if (!homeyDevices || !window.sb) return; // demo: kun lokalt
    clearTimeout(layoutSaveTimer);
    layoutSaveTimer = setTimeout(async () => {
      const me = window.Auth && window.Auth.user;
      if (!me) return;
      const { error } = await window.sb.from('homey_layout').upsert({ id: 'main', layout, updated_by: me.displayName, updated_at: new Date().toISOString() });
      if (error) console.warn('Smarthome-layout gemmes kun på denne skærm:', error.message);
    }, 500);
  }
  async function loadLayout() {
    if (!window.sb) return;
    const { data, error } = await window.sb.from('homey_layout').select('layout').eq('id', 'main').maybeSingle();
    if (error) { console.warn('Smarthome-layout:', error.message); return; }
    if (!data) { if (layoutLocal && homeyDevices) saveLayout(); return; } // første gang: flyt det lokale op
    layout = normLayout(data.layout);
    saveLayoutLocal();
    if (!$('#settings').open) renderHome();
  }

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
    const hidden = new Set(layout.hidden || []);
    return Object.values(devicesNow()).filter((d) => !hidden.has(d.id));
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
    // Nyere Homey: watt står i indstillingerne (energy_value_on/off/constant), og Homey lægger den aktuelle
    // anslåede effekt i energyObj.W (regnet med lysstyrke). Brug den, når der ikke er en approximation.
    if (!a) {
      const w = num(d.energyObj && d.energyObj.W);
      const st = d.settings || {};
      if (w != null && (st.energy_value_on != null || st.energy_value_constant != null || st.energy_value_off != null)) return w;
      return null;
    }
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
    const extra = window.Energy && window.Energy.extraWatts ? window.Energy.extraWatts() : 0; // fx Halo25 (measure_halo i kW)
    return extra + devs.reduce((s, d) => {
      if (val(d, 'measure_power') != null) return s + (val(d, 'onoff') !== false ? Number(val(d, 'measure_power')) : 0);
      return s + (approxPower(d) || 0);
    }, 0);
  }
  const hasPower = (d) => val(d, 'measure_power') != null || approxPower(d) != null;

  // Energi i dag: meter_power (kWh) er en tæller for hele enhedens levetid. Vi gemmer derfor hver
  // enheds målerstand første gang, den ses i dag, og lægger kun forbruget siden da sammen.
  // (Før blev summen af alle målere gemt én gang; kom en enhed med senere, talte hele dens levetid med.)
  // Homeys egen dagsrapport (Homey Energi) tæller også anslået forbrug med. Hentes højst hvert 5. minut.
  let energyDay = null; // { day, at, kwh, hours: { [time]: kWh } }
  const localDate = (dt = new Date()) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  async function refreshEnergyDay() {
    const day = localDate();
    if (energyDay && energyDay.day === day && Date.now() - energyDay.at < 5 * 60000) return;
    try {
      const r = await Homey.getEnergyDay(homeyCfg, day);
      const el = (r && r.electricity) || {};
      const hours = {};
      Object.entries(r.subReports || {}).forEach(([iso, sub]) => {
        const v = sub && sub.electricity && sub.electricity.consumedPeriod;
        if (v != null && isFinite(v)) hours[new Date(iso).getHours()] = Number(v);
      });
      energyDay = el.consumedPeriod != null ? { day, at: Date.now(), kwh: Number(el.consumedPeriod), hours } : null;
    } catch (e) {
      energyDay = energyDay && energyDay.day === day ? { ...energyDay, at: Date.now() } : null; // prøv igen om 5 min
    }
    if (window.Energy && window.Energy.setDayReport) window.Energy.setDayReport(energyDay);
  }

  function energyToday(devs) {
    const rep = window.Energy && window.Energy.report && window.Energy.report('day');
    if (rep && rep.kwh != null) return rep.kwh; // inkl. enheder Homey ikke selv tæller (fx Halo25)
    if (energyDay && energyDay.day === localDate()) return energyDay.kwh;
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
    html += tile('💡', 'Lys tændt', `${lightsOn.length}`, lightsOn.length ? names(lightsOn) : 'Alt er slukket', lightsOn.length ? 'warm g-light' : '')
      .replace('</div></div>', `</div>${lightsOn.length ? '<button type="button" class="power-btn" id="allLightsOff" aria-label="Sluk alt lys" title="Sluk alt lys"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v8"/><path d="M6.3 6.8a8 8 0 1 0 11.4 0"/></svg></button>' : lightsUndo ? '<button type="button" class="pill-btn undo-btn" id="lightsUndo">↶ Fortryd</button>' : ''}</div>`);
    const dayRep = window.Energy && window.Energy.report && window.Energy.report('day');
    html += tile('⚡', 'Strøm nu', `${fmt(power, 0)} W`, kwh != null ? `${fmt(kwh, 1)} kWh${dayRep ? ` · ${fmt(dayRep.kr, 2)} kr` : ''} i dag${mainMeters(devs).length || energyDay ? '' : ' (målte enheder)'}` : '', 'g-green');
    if (avgIn != null || outside) html += tile('🌡️', 'Temperatur', avgIn != null ? `${fmt(avgIn)}° inde` : '–', [outside ? `${fmt(val(outside, 'measure_temperature'))}° ude` : '', src.label ? `inde: ${src.label}` : ''].filter(Boolean).join(' · '), 'g-warm');
    html += tile('🚪', 'Døre og vinduer', open.length ? `${open.length} åben` : 'Alt lukket', open.length ? names(open) : '', open.length ? 'warn g-red' : 'ok');
    if (motion.length || devs.some((d) => val(d, 'alarm_motion') != null)) html += tile('🏃', 'Bevægelse', motion.length ? [...new Set(motion.map(zoneName))].join(', ') : 'Ingen lige nu', '', motion.length ? 'g-violet' : '');
    html += tile('🔋', 'Batterier', lowBat.length ? `${lowBat.length} lavt` : 'Alle OK', lowBat.length ? lowBat.map((d) => `${d.name} ${val(d, 'measure_battery') ?? ''}%`).slice(0, 3).join(', ') : '', lowBat.length ? 'warn g-red' : 'ok');
    $('#homeOverview').innerHTML = html;
  }

  // Farveglød i øverste venstre hjørne efter type (Runes ønske 21. dec). Slukkede ting har ingen glød.
  function glowOf(d) {
    if (d.available === false) return '';
    if (val(d, 'alarm_contact') === true || val(d, 'alarm_smoke') || val(d, 'alarm_water')) return 'g-red';
    if (val(d, 'alarm_motion') === true) return 'g-violet';
    if (isToggle(d)) return val(d, 'onoff') === true ? (d.class === 'light' || isDimmable(d) ? 'g-light' : 'g-green') : '';
    const t = val(d, 'measure_temperature'); const target = val(d, 'target_temperature');
    if (target != null) return t != null && t < target ? 'g-warm' : '';
    if (t != null) return t < 10 ? 'g-cold' : 'g-warm';
    return val(d, 'speaker_playing') === true ? 'g-violet' : '';
  }

  // Ekstra oplysninger på kortene (store skærme): hvor længe, forbrug i dag og temperaturens udvikling.
  const clockText = (ms) => {
    const d = new Date(ms), now = new Date();
    const days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 86400000);
    const t = d.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
    return days <= 0 ? t : days === 1 ? `i går ${t}` : d.toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' });
  };
  function stateSince(d, cap, onWord, offWord) {
    const c = capOf(d, cap);
    if (!c || c.value == null || !c.lastUpdated) return '';
    const at = new Date(c.lastUpdated).getTime();
    const mins = Math.floor((Date.now() - at) / 60000);
    if (!isFinite(mins) || mins < 0) return '';
    const word = c.value ? onWord : offWord;
    if (!word) return '';
    return mins < 60 ? `${word} i ${Math.max(1, mins)} min` : `${word} siden ${clockText(at)}`;
  }
  const trends = new Map(); // enheds-id → { at, from }
  let trendTimer = 0;
  function tempTrend(d) {
    const now = val(d, 'measure_temperature');
    if (now == null || !homeyDevices || !homeyCfg) return '';
    let t = trends.get(d.id);
    if (!t || (!t.loading && Date.now() - t.at > 15 * 60000)) {
      t = { ...(t || {}), loading: true };
      trends.set(d.id, t);
      Homey.getInsights(homeyCfg, d.id, 'measure_temperature', 'last6Hours')
        .then((r) => {
          const hourAgo = Date.now() - 3600000;
          const p = (Array.isArray(r) ? r : (r && r.values) || []).filter((x) => x && x.v != null && new Date(x.t).getTime() <= hourAgo).pop();
          trends.set(d.id, { at: Date.now(), from: p ? p.v : null });
          clearTimeout(trendTimer);
          trendTimer = setTimeout(renderHome, 300);
        })
        .catch(() => trends.set(d.id, { at: Date.now(), from: null }));
    }
    if (t.from == null) return '';
    const diff = now - t.from;
    return Math.abs(diff) < 0.3 ? 'Stabil den sidste time' : `${diff > 0 ? '↑' : '↓'} ${fmt(Math.abs(diff), 1)}° den sidste time`;
  }
  function moreInfo(d) {
    if (!homeyDevices) return '';
    const parts = [];
    if (capOf(d, 'alarm_contact')) parts.push(stateSince(d, 'alarm_contact', 'Åben', 'Lukket'));
    else if (capOf(d, 'alarm_motion')) parts.push(val(d, 'alarm_motion') ? 'Bevægelse nu' : stateSince(d, 'alarm_motion', '', 'Stille'));
    else if (isToggle(d)) parts.push(stateSince(d, 'onoff', 'Tændt', 'Slukket'));
    const u = window.Energy && window.Energy.deviceUse ? window.Energy.deviceUse(d.id).day : null;
    if (u && u.kwh >= 0.05) parts.push(`${fmt(u.kwh, u.kwh < 10 ? 1 : 0)} kWh · ${fmt(u.kr, 2)} kr i dag`);
    if (!isToggle(d)) parts.push(tempTrend(d));
    const text = parts.filter(Boolean);
    return text.length ? `<span class="dev-more">${text.map((x) => `<span>${esc(x)}</span>`).join('')}</span>` : '';
  }

  function deviceHtml(d) {
    const on = capOf(d, 'onoff');
    const big = isDimmable(d);
    const cls = ['device', big ? 'big' : 'compact'];
    if (on && on.value) cls.push('on');
    if (!isToggle(d)) cls.push('sensor');
    if (busy.has(d.id)) cls.push('busy');
    if (iconMode && iconSel.has(d.id)) cls.push('picked');
    if (d.available === false) cls.push('offline');
    if (val(d, 'alarm_contact') === true || val(d, 'alarm_smoke') || val(d, 'alarm_water')) cls.push('alert');
    if (val(d, 'alarm_motion') === true) cls.push('motion');
    const glow = glowOf(d); if (glow) cls.push(glow);
    const bat = val(d, 'measure_battery');
    const pick = iconMode ? `<span class="pick-mark" aria-hidden="true">${iconSel.has(d.id) ? '✓' : ''}</span>` : '';
    const batHtml = bat != null && bat <= LOW_BATTERY ? `<span class="bat-low">🪫 ${bat}%</span>` : '';
    const info = `<span class="dev-info" data-info="${esc(d.id)}" role="button" aria-label="Detaljer for ${esc(d.name)}">${window.Dash.INFO_ICON}</span>`;
    const zn = zoneName(d);
    if (big) {
      const lit = on && on.value;
      const dim = val(d, 'dim');
      const pct = lit ? Math.round((dim != null ? dim : 1) * 100) : 0;
      const extra = [zn && `<span class="dev-zone">${esc(zn)}</span>`, lit && hasPower(d) ? deviceState(d).replace(/<span class="st on"[\s\S]*?<\/span>/, '') : ''].filter(Boolean).join(' ');
      return `<button class="${cls.join(' ')}" data-id="${esc(d.id)}" style="--dim:${pct}%">${pick}
        <span class="device-top"><span class="device-icon">${iconOf(d)}</span>${batHtml}<span class="dev-pct">${lit ? `${pct}%` : 'Slukket'}</span>${info}</span>
        <span class="dev-text"><span class="device-name">${esc(d.name)}</span><span class="device-sub">${extra}</span>${moreInfo(d)}</span>
        <span class="dim-track" role="slider" aria-label="Lysstyrke ${esc(d.name)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><span class="dim-fill"></span></span></button>`;
    }
    return `<button class="${cls.join(' ')}" data-id="${esc(d.id)}" title="${esc(zn)}">${pick}
      <span class="device-icon">${iconOf(d)}</span>
      <span class="dev-text"><span class="device-name">${esc(d.name)}</span><span class="device-state">${zn ? `<span class="dev-zone">${esc(zn)}</span>` : ''}${deviceState(d)}</span>${moreInfo(d)}</span>
      <span class="dev-side">${batHtml}${info}</span></button>`;
  }

  // Rækkefølgen i en sektion: den gemte rækkefølge, nye enheder bagerst (tændbare først, så efter navn).
  function sortSection(secId, list) {
    const ord = layout.order[secId] || [];
    const pos = (d) => { const i = ord.indexOf(d.id); return i < 0 ? 1e6 : i; };
    const rank = (d) => (isDimmable(d) ? 0 : isToggle(d) ? 1 : 2);
    return list.sort((a, b) => pos(a) - pos(b) || rank(a) - rank(b) || a.name.localeCompare(b.name, LOCALE));
  }

  // Store skærme: kortene rykker tættere (data-fit 1-5 i styles.css), indtil hele Smarthome kan ses uden at rulle.
  let fitKey = '';
  function fitHome() {
    const home = $('#home');
    if (!home.clientHeight) return; // fanen er ikke fremme; den måles, når den åbnes
    if (editMode || iconMode || !window.matchMedia('(min-width: 1100px)').matches) { delete home.dataset.fit; fitKey = ''; return; }
    const key = `${home.clientWidth}x${home.clientHeight}:${home.querySelectorAll('.device').length}`;
    let level = key === fitKey ? Number(home.dataset.fit) || 0 : 0;
    fitKey = key;
    home.dataset.fit = level;
    const over = () => home.scrollHeight > home.clientHeight + 1;
    while (level < 5 && over()) home.dataset.fit = ++level;
    if (over()) { home.dataset.fit = 2; fitKey = ''; } // for lille en skærm: hellere læsbart og med rulning
  }
  new ResizeObserver(() => fitHome()).observe($('#home')); // også når fanen åbnes, eller klipperen dukker op

  let renderPending = false;
  function renderHome() {
    if (dimDrag || (cardDrag && cardDrag.started)) { renderPending = true; return; }
    renderPending = false;
    const devs = shownDevices();
    renderOverview(devs);
    const bySec = {};
    devs.forEach((d) => { (bySec[sectionOf(d)] ||= []).push(d); });
    const secs = layout.sections;
    const section = (s, list, i) => {
      const units = list.reduce((n, d) => n + (isDimmable(d) ? 2 : 1), 0);
      const cols = Math.max(editMode ? 2 : 1, Math.min(8, Math.ceil(units / 2)));
      const onN = list.filter((d) => isToggle(d) && val(d, 'onoff') === true).length;
      const openN = list.filter((d) => val(d, 'alarm_contact') === true).length;
      const info = [onN ? `${onN} tændt` : '', openN ? `${openN} åben` : ''].filter(Boolean).join(' · ');
      let tools = '';
      if (iconMode && list.length) tools = `<button type="button" class="pill-btn sec-pick" data-sec="${esc(s.id)}">${list.every((d) => iconSel.has(d.id)) ? 'Fravælg' : 'Vælg alle'}</button>`;
      if (editMode && s.id !== '__hidden') {
        tools = `<span class="sec-tools"><button type="button" class="sec-btn" data-sm="left" aria-label="Flyt sektionen frem"${i === 0 ? ' disabled' : ''}>◀</button>`
          + `<button type="button" class="sec-btn" data-sm="right" aria-label="Flyt sektionen tilbage"${i === secs.length - 1 ? ' disabled' : ''}>▶</button>`
          + `<button type="button" class="sec-btn" data-sm="edit" aria-label="Omdøb sektionen">✏️</button></span>`;
      }
      return `<section class="sh-sec${list.length ? '' : ' empty'}${s.id === '__hidden' ? ' hidden-sec' : ''}" data-sec="${esc(s.id)}" style="--cols:${cols}">
        <div class="sh-head"><span class="sh-name">${s.icon ? `${s.icon} ` : ''}${esc(s.name)}</span><span class="sh-info">${info}</span>${tools}</div>
        <div class="sh-grid">${list.map(deviceHtml).join('')}${!list.length && editMode ? '<div class="sh-drop">Træk kort hertil</div>' : ''}</div></section>`;
    };
    let html = secs.map((s, i) => {
      const list = sortSection(s.id, bySec[s.id] || []);
      return list.length || editMode ? section(s, list, i) : '';
    }).join('');
    // Enheder i sektioner, der ikke findes mere (fx en slettet sektion), havner via sectionOf i deres typesektion.
    if (editMode) {
      const hidden = new Set(layout.hidden || []);
      const hid = Object.values(devicesNow()).filter((d) => hidden.has(d.id)).sort((a, b) => a.name.localeCompare(b.name, LOCALE));
      html += section({ id: '__hidden', name: 'Skjult på Smarthome', icon: '🙈' }, hid, -1);
    }
    if (homeyDevices && !devs.length && !editMode) html += '<div class="cal-empty">Ingen enheder at vise. Tryk på ✏️ Rediger for at vise skjulte.</div>';
    const home = $('#home');
    home.innerHTML = html;
    home.classList.toggle('icon-mode', iconMode);
    home.classList.toggle('sh-edit', editMode);
    if (iconMode) renderIconBar();
    // Støvsugeren (robot.js) ligger forrest blandt sektionerne og beholder sit eget element mellem opdateringer.
    if (window.Robot) window.Robot.update($('#robotSlot') || home, homeyDevices, homeyCfg, { hidden: editMode || iconMode });
    fitHome();
    renderLightsQuick(devs);
    document.dispatchEvent(new CustomEvent('dash:beskeder')); // åbne vinduer og lave batterier (beskeder.js)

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
  window.addEventListener('homey-refresh', () => refreshHomey());
  window.addEventListener('robot-ready', () => { if (!$('#settings').open) renderHome(); });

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
      await refreshEnergyDay();
      if (window.Energy && window.Energy.refreshReports) await window.Energy.refreshReports();
      cardStatus('homey', 'ok');
    } catch (e) {
      homeyError = e.message;
      cardStatus('homey', 'error', 'Homey svarer ikke', refreshHomey); $('#homeyStatus').title = e.message;
    }
    if (!$('#settings').open) { renderHome(); if (window.Energy) window.Energy.render(); }
    if (openDevId) renderDevice();
    window.dispatchEvent(new Event('homey-updated')); // Insight- og Pool-fanerne (insight.js)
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
    const btn = e.target.closest('.device'); if (!btn || iconMode || editMode || e.target.closest('.dim-track')) return;
    longPressed = false;
    clearTimeout(pressTimer);
    pressTimer = setTimeout(() => { longPressed = true; openDevice(btn.dataset.id); }, 650);
  });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => $('#home').addEventListener(ev, () => clearTimeout(pressTimer)));
  $('#home').addEventListener('click', async (e) => {
    if (iconMode) { iconClick(e); return; }
    if (editMode) { editClick(e); return; }
    const btn = e.target.closest('.device');
    if (!btn) return;
    if (longPressed) { longPressed = false; return; }
    if (Date.now() < dimClickUntil) return;
    const d = devicesNow()[btn.dataset.id];
    if (!d) return;
    if (e.target.closest('.dev-info') || !isToggle(d)) { openDevice(d.id); return; }
    if (busy.has(d.id)) return;
    await setOnOff(d, !val(d, 'onoff'));
    renderHome();
  });

  // Sluk alt lys med ét tryk på tænd/sluk-ikonet (Smarthome) eller "Sluk alt lys" i toppen af Hjem;
  // "Fortryd" i 8 sekunder tænder de samme lamper igen.
  let lightsUndo = null; let undoTimer = null;
  async function lightsClick(e) {
    if (e.target.closest('#lightsUndo, [data-lq="undo"]') && lightsUndo) {
      const list = lightsUndo; lightsUndo = null; clearTimeout(undoTimer);
      await Promise.all(list.map((d) => setOnOff(d, true)));
      renderHome(); return;
    }
    if (!e.target.closest('#allLightsOff, [data-lq="off"]')) return;
    const on = shownDevices().filter((d) => d.class === 'light' && val(d, 'onoff') === true && isToggle(d));
    if (!on.length) return;
    lightsUndo = on;
    clearTimeout(undoTimer); undoTimer = setTimeout(() => { lightsUndo = null; renderHome(); }, 8000);
    await Promise.all(on.map((d) => setOnOff(d, false)));
    renderHome();
  }
  $('#homeOverview').addEventListener('click', lightsClick);
  $('#lightsQuick')?.addEventListener('click', lightsClick);

  // Knappen i toppen af Hjem ved siden af støvsugeren. Vises kun, når Homey er forbundet.
  function renderLightsQuick(devs) {
    const q = $('#lightsQuick');
    if (!q) return;
    q.hidden = !homeyDevices;
    if (!homeyDevices) { q.innerHTML = ''; return; }
    const n = devs.filter((d) => d.class === 'light' && val(d, 'onoff') === true && isToggle(d)).length;
    q.innerHTML = lightsUndo && !n ? '<button type="button" class="rq-btn" data-lq="undo">↶ Fortryd sluk lys</button>'
      : n ? `<button type="button" class="rq-btn" data-lq="off">💡 Sluk alt lys (${n})</button>`
      : '<button type="button" class="rq-btn lq-off" disabled>💡 Alt lys er slukket</button>';
  }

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
    if (on && editMode) setEditMode(false);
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
    const zb = e.target.closest('.sec-pick');
    if (zb) {
      const list = shownDevices().filter((d) => sectionOf(d) === zb.dataset.sec);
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

  /* ---------- Lysskyder på kortene ---------- */
  // Træk i (eller tryk på) skyderen i bunden af et lyskort for at dæmpe. Tryk andre steder på kortet tænder/slukker.
  let dimDrag = null; let dimClickUntil = 0; // klikket, der følger efter et træk i skyderen, må ikke tænde/slukke
  function dimAt(e) {
    const r = dimDrag.rect;
    const v = Math.round(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * 100) / 100;
    dimDrag.v = v;
    const el = dimDrag.el;
    el.style.setProperty('--dim', `${v * 100}%`);
    el.classList.toggle('on', v > 0);
    const p = el.querySelector('.dev-pct'); if (p) p.textContent = v > 0 ? `${Math.round(v * 100)}%` : 'Slukket';
  }
  $('#home').addEventListener('pointerdown', (e) => {
    const tr = e.target.closest('.dim-track');
    if (!tr || iconMode || editMode) return;
    const el = tr.closest('.device'); const d = el && devicesNow()[el.dataset.id];
    if (!d || busy.has(d.id) || d.available === false) return;
    e.preventDefault();
    dimDrag = { d, el, rect: tr.getBoundingClientRect(), v: null };
    el.classList.add('dimming');
    try { tr.setPointerCapture(e.pointerId); } catch (_) {}
    dimAt(e);
  });
  $('#home').addEventListener('pointermove', (e) => { if (dimDrag) dimAt(e); });
  const dimEnd = async (e) => {
    if (!dimDrag) return;
    const { d, v, el } = dimDrag;
    dimDrag = null;
    el.classList.remove('dimming');
    if (e.type === 'pointerup') dimClickUntil = Date.now() + 350;
    if (v == null) { renderHome(); return; }
    await setDim(d, v);
  };
  $('#home').addEventListener('pointerup', dimEnd);
  $('#home').addEventListener('pointercancel', dimEnd);

  async function setDim(d, v) {
    if (v <= 0.005) { await setOnOff(d, false); renderHome(); return; }
    const on = capOf(d, 'onoff');
    const wasOn = on && on.value;
    if (on) on.value = true;
    await setCap(d, 'dim', v);
    // De fleste lamper tænder selv, når lysstyrken sættes; ellers tændes de her.
    if (on && !wasOn && homeyDevices) {
      try { await Homey.setCapability(homeyCfg, d.id, 'onoff', true); } catch (_) { /* næste opdatering viser den rigtige tilstand */ }
    }
    renderHome();
  }

  /* ---------- ✏️ Rediger: træk kort, flyt sektion, skjul ---------- */
  let editMode = false;
  let cardDrag = null;
  let editClickUntil = 0;

  function setEditMode(on) {
    if (on && iconMode) setIconMode(false);
    editMode = on;
    const bar = $('#layoutBar'); if (bar) bar.hidden = !on;
    const btn = $('#layoutEdit');
    if (btn) { btn.classList.toggle('active', on); btn.textContent = on ? '✓ Færdig' : '✏️ Rediger'; }
    renderHome();
  }
  if ($('#layoutEdit')) $('#layoutEdit').addEventListener('click', () => setEditMode(!editMode));
  if ($('#layoutBar')) $('#layoutBar').addEventListener('click', (e) => {
    const b = e.target.closest('[data-lb]'); if (!b) return;
    if (b.dataset.lb === 'done') setEditMode(false);
    else if (b.dataset.lb === 'new') sectionDialog(null);
    else if (b.dataset.lb === 'reset') resetDialog();
  });

  // Rækkefølgen læses fra skærmen, når et kort er sluppet.
  function layoutFromDom() {
    const hidden = new Set(layout.hidden || []);
    document.querySelectorAll('#home .sh-sec').forEach((sec) => {
      const id = sec.dataset.sec;
      const ids = [...sec.querySelectorAll('.device')].map((x) => x.dataset.id);
      if (id === '__hidden') { ids.forEach((x) => hidden.add(x)); return; }
      layout.order[id] = ids;
      ids.forEach((x) => {
        hidden.delete(x);
        const d = devicesNow()[x];
        if (d && typeOf(d) === id) delete layout.dev[x]; else layout.dev[x] = id;
      });
    });
    layout.hidden = [...hidden];
    saveLayout();
  }

  // Skraldespand nederst i midten, mens man trækker et kort: slip kortet der for at fjerne det fra siden.
  // Enheden slettes ikke i Homey; den lægges under "Skjult på Smarthome" og kan vises igen (eller fortrydes).
  const trash = document.createElement('div');
  trash.className = 'sh-trash';
  trash.innerHTML = '<span class="sh-trash-icon">🗑️</span><span>Fjern fra siden</span>';
  document.body.appendChild(trash);
  const overTrash = (x, y) => { const r = trash.getBoundingClientRect(); const pad = 30; return x > r.left - pad && x < r.right + pad && y > r.top - pad && y < r.bottom + pad; };
  const undoBox = document.createElement('div');
  undoBox.className = 'sh-undo';
  document.body.appendChild(undoBox);
  let undoT = null;
  function removeDevice(id) {
    const d = devicesNow()[id]; if (!d) return;
    const prev = JSON.parse(JSON.stringify({ hidden: layout.hidden, order: layout.order }));
    layout.hidden = [...new Set([...(layout.hidden || []), id])];
    Object.keys(layout.order).forEach((k) => { layout.order[k] = layout.order[k].filter((x) => x !== id); });
    saveLayout(); renderHome();
    undoBox.innerHTML = `<span>${iconOf(d)} ${esc(d.name)} er fjernet fra siden</span><button type="button" class="pill-btn">↶ Fortryd</button>`;
    undoBox.classList.add('show');
    clearTimeout(undoT); undoT = setTimeout(() => undoBox.classList.remove('show'), 7000);
    undoBox.querySelector('button').onclick = () => {
      layout.hidden = prev.hidden; layout.order = prev.order;
      saveLayout(); renderHome();
      undoBox.classList.remove('show'); clearTimeout(undoT);
    };
  }

  function dragAutoScroll(y) {
    const box = $('#home');
    const sc = box.scrollHeight > box.clientHeight + 2 ? box : document.scrollingElement;
    const r = sc === box ? box.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
    const edge = 70;
    if (y < r.top + edge) sc.scrollTop -= 14; else if (y > r.bottom - edge) sc.scrollTop += 14;
  }
  $('#home').addEventListener('pointerdown', (e) => {
    if (!editMode || e.button > 0) return;
    const el = e.target.closest('.device'); if (!el) return;
    cardDrag = { el, x0: e.clientX, y0: e.clientY, started: false };
    try { el.setPointerCapture(e.pointerId); } catch (_) {}
  });
  // Lyttes på document: kortet flyttes rundt i DOM'en under trækket, og så slipper browseren pointer capture.
  document.addEventListener('pointermove', (e) => {
    const c = cardDrag; if (!c) return;
    if (!c.started) {
      if (Math.hypot(e.clientX - c.x0, e.clientY - c.y0) < 10) return;
      const r = c.el.getBoundingClientRect();
      c.started = true; c.dx = c.x0 - r.left; c.dy = c.y0 - r.top;
      // Kopien ligger i en .sh-ghost, så den får samme udseende som kortene i #home (se styles.css)
      c.ghost = document.createElement('div');
      c.ghost.className = 'sh-ghost';
      const clone = c.el.cloneNode(true);
      Object.assign(clone.style, { width: `${r.width}px`, height: `${r.height}px` });
      c.ghost.appendChild(clone);
      document.body.appendChild(c.ghost);
      c.el.classList.add('drag-src');
      document.body.classList.add('sh-dragging');
      trash.classList.add('show');
    }
    c.ghost.style.transform = `translate(${e.clientX - c.dx}px, ${e.clientY - c.dy}px) rotate(2deg)`;
    c.onTrash = overTrash(e.clientX, e.clientY);
    trash.classList.toggle('hot', c.onTrash);
    c.ghost.classList.toggle('to-trash', c.onTrash);
    if (c.onTrash) return;
    const under = document.elementFromPoint(e.clientX, e.clientY);
    const tgt = under && under.closest('#home .device');
    if (tgt && tgt !== c.el) {
      const r = tgt.getBoundingClientRect();
      const after = e.clientX > r.left + r.width / 2;
      tgt.parentNode.insertBefore(c.el, after ? tgt.nextSibling : tgt);
    } else if (!tgt) {
      const sec = under && under.closest('#home .sh-sec');
      const grid = sec && sec.querySelector('.sh-grid');
      if (grid && !grid.contains(c.el)) { const drop = grid.querySelector('.sh-drop'); if (drop) drop.remove(); grid.appendChild(c.el); }
    }
    dragAutoScroll(e.clientY);
  });
  const cardEnd = (e) => {
    const c = cardDrag; if (!c) return;
    cardDrag = null;
    if (!c.started) return; // et almindeligt tryk: håndteres som klik
    c.ghost.remove();
    document.body.classList.remove('sh-dragging');
    trash.classList.remove('show', 'hot');
    editClickUntil = Date.now() + 350;
    // Også ved pointercancel (fx hvis browseren afbryder et touch-træk): kortet bliver, hvor det blev sluppet.
    if (c.onTrash) { renderHome(); removeDevice(c.el.dataset.id); return; }
    layoutFromDom();
    renderHome();
  };
  document.addEventListener('pointerup', cardEnd);
  document.addEventListener('pointercancel', cardEnd);

  function editClick(e) {
    if (Date.now() < editClickUntil) return;
    const sb = e.target.closest('.sec-btn');
    if (sb) {
      const id = sb.closest('.sh-sec').dataset.sec;
      const i = layout.sections.findIndex((s) => s.id === id);
      if (sb.dataset.sm === 'edit') { sectionDialog(id); return; }
      const j = i + (sb.dataset.sm === 'left' ? -1 : 1);
      if (i < 0 || j < 0 || j >= layout.sections.length) return;
      const [s] = layout.sections.splice(i, 1); layout.sections.splice(j, 0, s);
      saveLayout(); renderHome(); return;
    }
    const btn = e.target.closest('.device');
    if (btn) deviceMenu(btn.dataset.id);
  }

  // Tryk på et kort i redigér-tilstand: vælg sektion eller skjul.
  let menuDevId = null;
  function deviceMenu(id) {
    const d = devicesNow()[id]; if (!d) return;
    openDevId = null; menuDevId = id;
    const cur = sectionOf(d);
    const isHidden = (layout.hidden || []).includes(id);
    const chips = layout.sections.map((s) => `<button type="button" class="chip${!isHidden && s.id === cur ? ' active' : ''}" data-lm-sec="${esc(s.id)}">${s.icon ? `${s.icon} ` : ''}${esc(s.name)}${s.id === typeOf(d) ? ' <small>(standard)</small>' : ''}</button>`).join('');
    detail(`${iconOf(d)} ${esc(d.name)}`, `<div class="lm">
      <div class="dt-day-name">Vis i sektion</div><div class="lm-chips">${chips}<button type="button" class="chip" data-lm="new">＋ Ny sektion</button></div>
      <div class="lm-row"><button type="button" class="pill-btn" data-lm="hide">${isHidden ? '👁️ Vis på Smarthome' : '🙈 Skjul på Smarthome'}</button>
      <button type="button" class="pill-btn" data-lm="first">⏫ Flyt først i sektionen</button></div>
      <p class="hint">Du kan også trække kortene direkte på skærmen.</p></div>`);
  }
  function moveDevice(id, secId, first = false) {
    const d = devicesNow()[id]; if (!d) return;
    layout.hidden = (layout.hidden || []).filter((x) => x !== id);
    if (typeOf(d) === secId) delete layout.dev[id]; else layout.dev[id] = secId;
    Object.keys(layout.order).forEach((k) => { layout.order[k] = layout.order[k].filter((x) => x !== id); });
    const ord = layout.order[secId] || (layout.order[secId] = sortSection(secId, shownDevices().filter((x) => x.id !== id && sectionOf(x) === secId)).map((x) => x.id));
    if (first) ord.unshift(id); else ord.push(id);
    saveLayout(); renderHome();
  }
  $('#detailBody').addEventListener('click', (e) => {
    if (menuDevId && $('#detail').open) {
      const id = menuDevId;
      const sec = e.target.closest('[data-lm-sec]');
      const act = e.target.closest('[data-lm]');
      if (sec) { moveDevice(id, sec.dataset.lmSec); $('#detail').close(); return; }
      if (!act) return;
      if (act.dataset.lm === 'hide') {
        const h = new Set(layout.hidden || []);
        if (h.has(id)) h.delete(id); else h.add(id);
        layout.hidden = [...h]; saveLayout(); renderHome(); $('#detail').close();
      } else if (act.dataset.lm === 'first') { moveDevice(id, sectionOf(devicesNow()[id]), true); $('#detail').close(); }
      else if (act.dataset.lm === 'new') sectionDialog(null, id);
      return;
    }
    if (secDlg && $('#detail').open) secDialogClick(e);
  });
  $('#detail').addEventListener('close', () => {
    const st = secDlg, inp = $('#secName');
    if (st && st.secId && !st.done && inp && inp.value.trim()) applySecEdit(st, inp.value.trim());
    menuDevId = null; secDlg = null;
  });

  // Ny sektion / omdøb sektion. Egne sektioner kan slettes; enhederne går så tilbage til deres standardsektion.
  let secDlg = null;
  function sectionDialog(secId, moveId = null) {
    const s = secId ? layout.sections.find((x) => x.id === secId) : null;
    openDevId = null; menuDevId = null;
    secDlg = { secId, moveId, icon: s ? s.icon : '📦' };
    detail(s ? 'Rediger sektion' : 'Ny sektion', `<div class="lm">
      <div class="lm-row"><button type="button" class="lm-icon" data-sd="icon" aria-label="Vælg ikon">${secDlg.icon || '📦'}</button>
      <input id="secName" type="text" maxlength="30" placeholder="Navn, fx Børneværelser" value="${s ? esc(s.name) : ''}" spellcheck="false"></div>
      <div class="lm-row"><button type="button" class="add-btn wide" data-sd="save">${s ? 'Luk' : 'Tilføj'}</button>
      ${s && !isDefSection(s.id) ? '<button type="button" class="pill-btn" data-sd="delete">🗑️ Slet sektion</button>' : ''}
      ${s && isDefSection(s.id) ? '<button type="button" class="pill-btn" data-sd="default">Standardnavn</button>' : ''}</div></div>`);
    setTimeout(() => { const i = $('#secName'); if (i) i.focus(); }, 50);
  }
  async function secDialogClick(e) {
    const b = e.target.closest('[data-sd]'); if (!b) return;
    const st = secDlg;
    if (b.dataset.sd === 'icon') {
      if (!window.EmojiPicker) return;
      const em = await window.EmojiPicker.open(['📦', '🛋️', '🍽️', '🛏️', '🧸', '🚿', '🌳', '🚗', '🧺', '💡', '🔌', '🌡️', '📺', '🔒', '🎄', '⭐']);
      if (em) { st.icon = em; const ib = document.querySelector('[data-sd="icon"]'); if (ib) ib.textContent = em; }
      return;
    }
    if (b.dataset.sd === 'default') {
      const def = DEF_SECTIONS.find((x) => x.id === st.secId);
      const s = layout.sections.find((x) => x.id === st.secId);
      if (def && s) { s.name = def.name; s.icon = def.icon; saveLayout(); renderHome(); }
      $('#detail').close(); return;
    }
    if (b.dataset.sd === 'delete') {
      layout.sections = layout.sections.filter((x) => x.id !== st.secId);
      Object.keys(layout.dev).forEach((k) => { if (layout.dev[k] === st.secId) delete layout.dev[k]; });
      delete layout.order[st.secId];
      saveLayout(); renderHome(); $('#detail').close(); return;
    }
    const name = ($('#secName').value || '').trim();
    if (!name) { if (st.secId) { st.done = true; $('#detail').close(); } else $('#secName').focus(); return; }
    if (st.secId) { st.done = true; applySecEdit(st, name); $('#detail').close(); return; }
    {
      const id = `s${Date.now().toString(36)}`;
      layout.sections.unshift({ id, name, icon: st.icon });
      if (st.moveId) { $('#detail').close(); moveDevice(st.moveId, id); return; }
    }
    saveLayout(); renderHome(); $('#detail').close();
  }
  // Luk = gem (fælles regel) for "Rediger sektion": navn og ikon gemmes, når vinduet lukkes, med Fortryd
  function applySecEdit(st, name) {
    const s = layout.sections.find((x) => x.id === st.secId);
    if (!s || (s.name === name && s.icon === st.icon)) return;
    const before = { name: s.name, icon: s.icon };
    s.name = name; s.icon = st.icon; saveLayout(); renderHome();
    if (window.BronimoSheet) BronimoSheet.saved(() => { const x = layout.sections.find((y) => y.id === st.secId); if (x) { Object.assign(x, before); saveLayout(); renderHome(); } });
  }
  function resetDialog() {
    openDevId = null; menuDevId = null; secDlg = null;
    detail('Nulstil Smarthome?', `<div class="lm"><p>Sektioner, rækkefølge og egne sektioner sættes tilbage til standard. Skjulte enheder forbliver skjulte, og egne ikoner bevares.</p>
      <div class="lm-row"><button type="button" class="add-btn wide" id="layoutResetGo">Nulstil</button></div></div>`);
    $('#layoutResetGo').addEventListener('click', () => {
      layout = normLayout({ hidden: layout.hidden });
      saveLayout(); renderHome(); $('#detail').close();
    });
  }

  window.addEventListener('load', () => {
    if (!window.Auth) return;
    window.Auth.onReady(() => {
      loadLayout();
      window.sb.channel('dashboard-homey-layout')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'homey_layout' }, () => { if (!cardDrag) loadLayout(); })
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
  const graphCache = new Map(); // `${id}/${cap}/${range}` -> {at, values} eller {at, error}
  // Tidshorisont for enhedsgrafer (Homey Insights-opløsninger). Valget huskes på skærmen.
  // [id, knap, timer, Homey-opløsninger]. Homeys lastYear/last2Years er hele kalenderår (uden i år), så 1 år og 2 år
  // hentes som de tidligere år + thisYear, lægges sammen og skæres til de sidste 12/24 måneder.
  const RANGES = [['last6Hours', '6 t', 6], ['last24Hours', '24 t', 24], ['last7Days', '7 d', 168], ['last31Days', '31 d', 744],
    ['last3Months', '3 mdr', 2190], ['last6Months', '6 mdr', 4380], ['last1Year', '1 år', 8760, ['lastYear', 'thisYear']], ['last2Years', '2 år', 17520, ['last2Years', 'thisYear']]];
  let graphRange = localStorage.getItem('bronimo.homey.graphRange') || 'last24Hours';
  if (!RANGES.some((r) => r[0] === graphRange)) graphRange = 'last24Hours';
  const rangeOf = () => RANGES.find((r) => r[0] === graphRange);
  const rangeText = () => { const r = rangeOf(); return r[2] <= 24 ? `Sidste ${r[2]} timer` : r[2] <= 744 ? `Sidste ${r[2] / 24} dage` : r[2] <= 4380 ? `Sidste ${Math.round(r[2] / 730)} måneder` : r[2] <= 8760 ? 'Sidste år' : 'Sidste 2 år'; };
  function tickLabel(t, spanMs) {
    const dt = new Date(t);
    if (spanMs <= 36 * 3600000) return `${dt.getHours()}:${String(dt.getMinutes()).padStart(2, '0')}`;
    if (spanMs <= 45 * 86400000) return dt.toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' });
    if (spanMs <= 120 * 86400000) return dt.toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', year: 'numeric' });
    return dt.toLocaleDateString(LOCALE, { month: 'short', year: 'numeric' });
  }
  function ticks(x, t0, t1, H) {
    let s = '';
    for (let i = 0; i <= 4; i++) {
      let t = t0 + ((t1 - t0) * i) / 4;
      if (t1 - t0 <= 36 * 3600000 && t1 - t0 > 3 * 3600000) { t = Math.round(t / 3600000) * 3600000; if (t < t0 || t > t1) continue; } // hele timer
      s += `<text x="${x(t)}" y="${H - 6}" class="axis" text-anchor="${i === 4 ? 'end' : i === 0 ? 'start' : 'middle'}">${tickLabel(t, t1 - t0)}</text>`;
    }
    return s;
  }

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
    const t0 = new Date(pts[0].t).getTime(); const t1 = new Date(pts[pts.length - 1].t).getTime();
    let lo = Math.min(...pts.map((p) => p.v)); let hi = Math.max(...pts.map((p) => p.v));
    if (hi === lo) { hi += 1; lo -= 1; }
    // Plads til akse-tallene, også ved store værdier som saltindhold (3.361)
    const labelLen = Math.max(...[lo, hi].map((v) => fmt(v, hi - lo < 10 ? 1 : 0).length));
    const W = 1000, H = 190, padL = Math.max(56, labelLen * 14 + 14), padB = 36, padT = 16;
    const x = (t) => padL + ((new Date(t).getTime() - t0) / Math.max(1, t1 - t0)) * (W - padL - 6);
    const y = (v) => padT + (H - padT - padB) * (1 - (v - lo) / (hi - lo));
    const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join('');
    let s = `<svg viewBox="0 0 ${W} ${H}" class="chart dv-chart" role="img" aria-label="Historik">`;
    [lo, (lo + hi) / 2, hi].forEach((v) => { s += `<line x1="${padL}" x2="${W}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${padL - 8}" y="${y(v) + 7}" class="axis" text-anchor="end">${fmt(v, hi - lo < 10 ? 1 : 0)}</text>`; });
    s += ticks(x, t0, t1, H);
    s += `<path d="${d}" fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linejoin="round"/>`;
    const last = pts[pts.length - 1];
    s += `<circle cx="${x(last.t)}" cy="${y(last.v)}" r="5" fill="var(--accent)" stroke="#fff" stroke-width="2"/>`;
    return `${s}</svg><div class="dt-sub">${rangeText()}${unit ? ` · ${esc(unit)}` : ''}</div>`;
  }

  // Tænd/sluk og alarmer: trappegraf for de sidste 24 timer med samlet tid "Ja" og antal gange.
  function boolChart(values, cap) {
    const t1 = Date.now(), t0 = t1 - rangeOf()[2] * 3600000;
    const ev = values.filter((x) => x && x.v != null).map((x) => ({ t: new Date(x.t).getTime(), v: !!x.v })).sort((a, b) => a.t - b.t);
    if (!ev.length) return '<div class="dt-sub">Ingen historik endnu.</div>';
    const before = ev.filter((e) => e.t <= t0).pop();
    const seg = [{ t: t0, v: before ? before.v : !ev[0].v }, ...ev.filter((e) => e.t > t0)];
    const W = 1000, H = 150, padL = 70, padB = 36, padT = 16;
    const x = (t) => padL + ((t - t0) / (t1 - t0)) * (W - padL - 6);
    const yOn = padT, yOff = H - padB;
    let on = 0, times = 0, s = `<svg viewBox="0 0 ${W} ${H}" class="chart dv-chart" role="img" aria-label="Historik">`;
    const [yes, no] = cap === 'onoff' ? ['Tændt', 'Slukket'] : cap === 'alarm_contact' ? ['Åben', 'Lukket'] : ['Ja', 'Nej'];
    s += `<line x1="${padL}" x2="${W}" y1="${yOn}" y2="${yOn}" class="grid"/><text x="${padL - 8}" y="${yOn + 7}" class="axis" text-anchor="end">${yes === 'Tændt' ? 'Til' : yes === 'Åben' ? 'Åben' : 'Ja'}</text>`;
    s += `<line x1="${padL}" x2="${W}" y1="${yOff}" y2="${yOff}" class="grid"/><text x="${padL - 8}" y="${yOff + 7}" class="axis" text-anchor="end">${yes === 'Tændt' ? 'Fra' : yes === 'Åben' ? 'Luk' : 'Nej'}</text>`;
    seg.forEach((e, i) => {
      const end = i + 1 < seg.length ? seg[i + 1].t : t1;
      if (e.v) { on += end - e.t; if (i > 0 && !seg[i - 1].v) times++; s += `<rect x="${x(e.t).toFixed(1)}" y="${yOn}" width="${Math.max(2, x(end) - x(e.t)).toFixed(1)}" height="${yOff - yOn}" fill="var(--accent)" opacity=".25"/>`; }
    });
    const d = seg.map((e, i) => `${i ? `L${x(e.t).toFixed(1)},${(seg[i - 1].v ? yOn : yOff)}` : `M${x(e.t).toFixed(1)},${e.v ? yOn : yOff}`}L${x(e.t).toFixed(1)},${e.v ? yOn : yOff}`).join('') + `L${x(t1)},${seg[seg.length - 1].v ? yOn : yOff}`;
    s += `<path d="${d}" fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linejoin="round"/>`;
    s += ticks(x, t0, t1, H);
    const m = Math.round(on / 60000), dur = m >= 60 ? `${Math.floor(m / 60)} t ${m % 60} min` : `${m} min`;
    return `${s}</svg><div class="dt-sub">${rangeText()} · ${yes} i alt ${dur}${times ? ` · ${times} ${times === 1 ? 'gang' : 'gange'}` : ''} · nu ${seg[seg.length - 1].v ? yes.toLowerCase() : no.toLowerCase()}</div>`;
  }

  // Graf for alle målinger med tal eller ja/nej (også egne enheder som Salt overvågning). Standard: første i GRAPH_CAPS, ellers første måling.
  // Tryk på en række for at se dens historik.
  const graphPick = new Map(); // enheds-id -> valgt capability
  const graphable = (d) => Object.entries(d.capabilitiesObj || {})
    .filter(([k, c]) => !k.startsWith('button') && ['number', 'boolean'].includes(c.type || typeof c.value) && c.insights !== false).map(([k]) => k)
    .concat(approxPower(d) != null && !capOf(d, 'measure_power') ? ['measure_power'] : []); // anslået effekt logges som energy_power
  function graphCap(d) {
    const all = graphable(d);
    const picked = graphPick.get(d.id);
    if (picked && all.includes(picked)) return picked;
    return GRAPH_CAPS.find((k) => all.includes(k)) || all[0];
  }
  function graphHtml(d) {
    const cap = graphCap(d);
    if (!cap) return '';
    const key = `${d.id}/${cap}/${graphRange}`;
    const g = graphCache.get(key);
    const c0 = capOf(d, cap) || {};
    const [ic, nm] = CAP_NAMES[cap] || CAP_NAMES[cap.split('.')[0]] || ['📈', c0.title || cap];
    const seg = `<div class="seg dv-range">${RANGES.map(([id, lbl]) => `<button type="button" class="seg-btn${id === graphRange ? ' active' : ''}" data-range="${id}">${lbl}</button>`).join('')}</div>`;
    const title = `<div class="dv-graph-head"><div class="dt-day-name">${ic} ${esc(cap.includes('.') && c0.title ? c0.title : nm)}</div>${homeyDevices ? seg : ''}</div>`;
    if (!homeyDevices) return title + '<div class="dt-sub">Historik vises, når Homey er forbundet.</div>';
    if (!g || Date.now() - g.at > 5 * 60000) {
      if (!g || !g.loading) {
        graphCache.set(key, { ...(g || {}), loading: true, at: g ? g.at : 0 });
        const res = rangeOf()[3] || [graphRange];
        Promise.all(res.map((r) => Homey.getInsights(homeyCfg, d.id, cap, r)))
          .then((rs) => {
            const seen = new Set();
            const values = rs.flatMap((r) => (r && (r.values || r)) || []).filter((p) => p && !seen.has(p.t) && seen.add(p.t))
              .sort((a, b) => new Date(a.t) - new Date(b.t));
            graphCache.set(key, { at: Date.now(), values });
          })
          .catch((e) => graphCache.set(key, { at: Date.now(), error: e.message }))
          .finally(() => { if (openDevId === d.id) renderDevice(); });
      }
      if (!g || (!g.values && !g.error)) return title + '<div class="dt-sub">Henter historik…</div>';
    }
    if (g.error) return title + '<div class="dt-sub">Homey har ingen historik for denne måling.</div>';
    let vals = Array.isArray(g.values) ? g.values : [];
    if (rangeOf()[3] && (c0.type || typeof c0.value) !== 'boolean') { const from = Date.now() - rangeOf()[2] * 3600000; vals = vals.filter((p) => new Date(p.t).getTime() >= from); }
    if ((c0.type || typeof c0.value) === 'boolean') return title + boolChart(vals, cap.split('.')[0]);
    if (PERCENT.has(cap.split('.')[0])) return title + sparkline(vals.map((p) => ({ ...p, v: p.v == null ? null : p.v * 100 })), '%');
    const unit = c0.units || (cap.startsWith('measure_battery') ? '%' : cap === 'measure_power' ? 'W' : '');
    return title + sparkline(vals, unit);
  }

  // Forbrug og pris fra Homey Energi (i dag og denne måned)
  function useRow(d) {
    const u = window.Energy && window.Energy.deviceUse ? window.Energy.deviceUse(d.id) : null;
    if (!u || (!u.day && !u.month) || (!(u.day && u.day.kwh) && !(u.month && u.month.kwh))) return '';
    const f = (x) => (x ? `${fmt(x.kwh, x.kwh < 10 ? 2 : 1)} kWh · ${fmt(x.kr, 2)} kr` : '–');
    return `<div class="dv-row"><span>💰</span><span>Forbrug i dag</span><b>${f(u.day)}</b><small>Denne måned: ${f(u.month)}</small></div>`;
  }
  function approxRow(d) {
    const w = approxPower(d);
    if (w == null) return '';
    const st = d.settings || {};
    const a = (d.energyObj && d.energyObj.approximation) || (d.energy && d.energy.approximation)
      || { usageConstant: st.energy_value_constant, usageOn: st.energy_value_on, usageOff: st.energy_value_off };
    const how = num(a.usageConstant) != null ? `konstant ${fmt(num(a.usageConstant), 0)} W` : `${fmt(num(a.usageOn) || 0, 0)} W tændt${num(a.usageOff) ? `, ${fmt(num(a.usageOff), 1)} W slukket` : ''}`;
    const g = openDevId === d.id && graphCap(d) === 'measure_power' ? ' aria-current="true"' : '';
    return `<div class="dv-row" data-graph="measure_power" role="button"${g}><span>⚡</span><span>Anslået effekt</span><b>≈${fmt(w, w < 10 ? 1 : 0)} W</b><small>${esc(how)} (angivet i Homey)</small></div>`;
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
    const graphs = homeyDevices ? graphable(d) : []; const gcap = graphCap(d);
    const rows = caps.map(([k, c]) => {
      const [icon, name] = CAP_NAMES[k] || CAP_NAMES[k.split('.')[0]] || ['•', c.title || k];
      const label = k.includes('.') && c.title ? c.title : name;
      const g = graphs.includes(k) ? ` data-graph="${esc(k)}" role="button"${k === gcap ? ' aria-current="true"' : ''}` : '';
      return `<div class="dv-row"${g}><span>${icon}</span><span>${esc(label)}</span><b>${capValue(k.split('.')[0], c)}</b><small>${esc(ago(c.lastUpdated))}</small></div>`;
    }).join('') + approxRow(d) + useRow(d);
    $('#detailTitle').innerHTML = `<button type="button" class="dv-icon-btn" data-pick-icon title="Skift ikon">${iconOf(d)}</button> ${esc(d.name)}`;
    $('#detailBody').innerHTML = `<div class="dt-sub">${sub}</div>${controlsHtml(d)}<div class="dv-grid"><div class="dv-rows">${rows || '<div class="dt-sub">Ingen værdier.</div>'}</div><div class="dv-graph">${graphHtml(d)}</div></div>`;
  }
  window.Dash.openDevice = (id) => openDevice(id);
  window.Dash.homeyCfg = () => homeyCfg;
  window.Dash.homeyDevices = () => homeyDevices;
  window.Dash.shownDevices = () => (homeyDevices ? shownDevices() : null); // null = ikke forbundet
  window.Dash.LOW_BATTERY = LOW_BATTERY;
  window.Dash.homeyZones = () => homeyZones;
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
    const rg = e.target.closest('[data-range]');
    if (rg) { graphRange = rg.dataset.range; localStorage.setItem('bronimo.homey.graphRange', graphRange); renderDevice(); return; }
    const gr = e.target.closest('[data-graph]');
    if (gr) { graphPick.set(d.id, gr.dataset.graph); renderDevice(); return; }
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
    const hiddenSet = new Set(layout.hidden || []);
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
  // vaulted: nøglen på denne skærm har ligget i Vault. Er Vault så tom senere, er Homey glemt på en anden skærm.
  function markVaulted() { if (!homeyCfg.vaulted) { homeyCfg.vaulted = true; Homey.save(homeyCfg); } }
  function forgetLocal() {
    Homey.clear();
    Homey.resetRoute && Homey.resetRoute();
    homeyCfg = { hidden: homeyCfg.hidden, insideTemp: homeyCfg.insideTemp };
    homeyDevices = null;
    homeyError = '';
  }
  async function vaultSave(address, token, cloudId) {
    if (!window.sb) return false;
    // homey_set_config kræver en adresse; har man kun Homey-ID (ingen IP), gemmes en tom adresse.
    const { error } = await window.sb.rpc('homey_set_config', { p_address: token ? (address || '') : null, p_token: token });
    if (error) console.warn('Homey: kunne ikke gemme i Supabase', error.message);
    // Homey-ID gemmes for sig (kræver migrationen homey_cloud_id). Mangler den, huskes ID'et kun på denne skærm.
    const r = await window.sb.rpc('homey_set_cloud_id', { p_cloud_id: token && cloudId ? cloudId : null });
    if (r.error) console.warn('Homey: kunne ikke gemme Homey-ID i Supabase', r.error.message);
    if (!error && token) markVaulted();
    return !error;
  }
  async function vaultLoad() {
    const { data, error } = await window.sb.rpc('homey_get_config');
    if (error) { console.warn('Homey: kunne ikke hente fra Supabase', error.message); return; }
    const row = Array.isArray(data) ? data[0] : data;
    const cid = await window.sb.rpc('homey_get_cloud_id');
    const cloudOk = !cid.error;
    const cloudId = cloudOk ? (cid.data || '') : (homeyCfg.cloudId || '');
    if (row && row.token) {
      markVaulted();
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
    } else if (homeyCfg.vaulted) {
      forgetLocal(); refreshHomey();
    } else if (homeyConfigured(homeyCfg)) {
      vaultSave(homeyCfg.address, homeyCfg.token, homeyCfg.cloudId); // flyt en nøgle, der kun lå lokalt, op i Vault
    }
  }
  window.addEventListener('load', () => { if (window.Auth) window.Auth.onReady(vaultLoad); });

  $('#homeyForget').addEventListener('click', async () => {
    if (!(await vaultSave(null, null, null))) { msg('Kunne ikke glemme Homey lige nu. Prøv igen.', 'err'); return; }
    forgetLocal();
    if ($('#homeyCloudId')) $('#homeyCloudId').value = '';
    $('#homeyAddress').value = '';
    $('#homeyToken').value = '';
    msg('Homey er glemt. De andre skærme glemmer den, næste gang de genindlæses (senest ved midnat).');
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

  // Tema, Face ID og Log ud: fælles for alle familiens apps (bronimo-settings.js). Størrelse har dashboardet sin egen.
  if (window.BronimoSettings) window.BronimoSettings.mount($('#baseSettings'), { size: false, onLogout: () => window.Auth.signOut() });

  $('#devicePicker').addEventListener('change', () => {
    layout.hidden = [...$('#devicePicker').querySelectorAll('input:not(:checked)')].map((i) => i.value);
    saveLayout();
  });

  /* ---------- Faner ---------- */
  let tabTimer;
  // "Jeg laver mad" (mad.js): opskriften bliver på skærmen, til der trykkes igen, fanen skiftes, eller ingen har rørt skærmen i 2 timer
  const KEEP_MS = 2 * 60 * 60 * 1000;
  let keepOn = false;
  const kept = () => keepOn && Date.now() - lastTouch < KEEP_MS;
  function keepOpen(on) { keepOn = on; }
  function homeLater(ms = 5 * 60 * 1000) {
    clearTimeout(tabTimer);
    tabTimer = setTimeout(() => (kept() ? homeLater(60 * 1000) : showTab('hjem')), ms);
  }
  function showTab(name) {
    if (name !== 'mad') keepOn = false;
    $('main.grid').dataset.tab = name;
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
    // På mobil kan fanerne skubbes sidelæns: hold den aktive fane synlig
    const tabs = $('#tabs'); const act = tabs.querySelector('.tab.active');
    if (act && tabs.scrollWidth > tabs.clientWidth) tabs.scrollTo({ left: act.offsetLeft - (tabs.clientWidth - act.offsetWidth) / 2, behavior: 'smooth' });
    clearTimeout(tabTimer);
    // tilbage til Hjem efter 5 min (ikke på mobil, hvor man selv vælger fane i bundbjælken)
    if (name !== 'hjem' && !window.matchMedia('(max-width: 768px)').matches) homeLater();
    if (name === 'smarthome') { refreshHomey(); if (window.Energy) window.Energy.render(); }
    document.dispatchEvent(new CustomEvent('dash:tab', { detail: name })); // mobilens bundbjælke (mobile.js)
  }
  Object.assign(window.Dash, { showTab, kept, keepOpen });
  $('#tabs').addEventListener('click', (e) => { const t = e.target.closest('.tab'); if (t) { $('main.grid').classList.remove('from-left', 'from-right'); showTab(t.dataset.tab); } });

  // Swipe til venstre/højre mellem fanerne
  const TAB_ORDER = [...document.querySelectorAll('.tab')].map((t) => t.dataset.tab);
  let swipe = null;
  $('main.grid').addEventListener('pointerdown', (e) => {
    if (e.target.closest('.chips, .chart, input, .seg, .ed-list, .dim-track, .sh-edit')) { swipe = null; return; }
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
    if ($('main.grid').dataset.tab !== 'hjem' && !window.matchMedia('(max-width: 768px)').matches) homeLater();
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
    const shouldSleep = night.on && isNightHour(now.getHours()) && Date.now() - lastTouch > 2 * 60 * 1000 && !anyOpen && !kept() && !document.body.classList.contains('locked');
    if (shouldSleep && el.hidden) showTab('hjem');
    el.hidden = !shouldSleep;
    if (shouldSleep) {
      $('#nightTime').textContent = now.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
      $('#nightDate').textContent = cap(now.toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' }));
      const t = window.HomeyState && window.HomeyState.insideTemp();
      $('#nightInfo').textContent = t != null ? `${fmt(t)}° inde` : '';
      if (window.Beskeder) window.Beskeder.night(now); // vejr og kort (beskeder.js)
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
  const midnightReload = () => { if (kept()) setTimeout(midnightReload, 60 * 1000); else location.reload(); };
  setTimeout(midnightReload, msToMidnight);

  // Ny version: skærmen kører i døgndrift og fik før kun ny kode ved midnat. Hvert 5. minut tjekkes, om
  // index.html eller et af sidens scripts og stylesheets er ændret på serveren; så genindlæses siden, når ingen har rørt
  // skærmen i 2 min. 'no-cache' spørger kun, om filen er ændret, så uændrede filer ikke hentes igen.
  const verUrls = () => ['index.html', ...[...document.querySelectorAll('script[src], link[rel="stylesheet"]')].map((el) => el.getAttribute('src') || el.getAttribute('href')).filter((u) => !/^https?:/.test(u))];
  const hashText = (t) => { let h = 0; for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0; return `${t.length}:${h}`; };
  let verNow = null; let verNew = false;
  async function versionOf() {
    const texts = await Promise.all(verUrls().map((u) => fetch(u, { cache: 'no-cache' }).then((r) => (r.ok ? r.text() : Promise.reject(new Error(r.status))))));
    return texts.map(hashText).join('|');
  }
  const idleForReload = () => !document.querySelector('dialog[open]') && !editMode && !iconMode && !cardDrag && !dimDrag && !kept() && Date.now() - lastTouch > 2 * 60 * 1000;
  async function checkVersion() {
    if (location.protocol === 'file:') return;
    try {
      const v = await versionOf();
      if (verNow == null) verNow = v; else if (v !== verNow) verNew = true;
    } catch (_) { /* offline: prøv igen senere */ }
    if (verNew && idleForReload()) location.reload();
  }
  setTimeout(checkVersion, 20000);
  setInterval(checkVersion, 5 * 60 * 1000);
  setInterval(() => { if (verNew && idleForReload()) location.reload(); }, 30000);

  renderHome();
  refreshHomey();

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }
})();
