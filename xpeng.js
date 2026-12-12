// Underfanen 🚗 Xpeng på Smarthome: familiens Xpeng G9 via Enode (Supabase-funktionen "enode").
// Stil efter Runes inspiration (11. dec): Xpeng-appens mørke stjernehimmel med stor rækkevidde og bilen i
// midten, og fliser til opladning og placering ved siden af. Enode-nøglerne ligger som secrets i Supabase.
(() => {
  'use strict';
  const { $, esc, LOCALE } = window.Dash;
  const pane = $('#xpengPane');
  if (!pane || !window.sb) return;

  let state = { configured: null, vehicles: [], error: '', at: 0 };
  let busy = false; let pendingCharge = null; // { start, until }
  // Ladehistorik (Enodes statistik time for time, 30 dage) og smart charging-status
  let hist = { at: 0, days: null, kwh: 0, kr: null, sessions: [], loading: false };
  let smart = { at: 0, status: null, locations: null, loading: false };
  let smartDraft = null; // { deadline, minimum } mens man retter

  const fmt = (n, d = 0) => Number(n).toLocaleString(LOCALE, { maximumFractionDigits: d, minimumFractionDigits: d });
  const visible = () => $('main.grid').dataset.tab === 'smarthome' && !pane.hidden && !document.hidden;
  const car = () => state.vehicles.find((v) => /xpeng/i.test((v.information || {}).brand || '')) || state.vehicles[0] || null;
  const clock = (t) => new Date(t).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
  function since(t) {
    if (!t) return '';
    const m = Math.round((Date.now() - new Date(t).getTime()) / 60000);
    if (m < 1) return 'lige nu';
    if (m < 60) return `${m} min siden`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h} t ${m % 60 ? `${m % 60} min ` : ''}siden`;
    const d = Math.floor(h / 24);
    return d === 1 ? 'i går' : `${d} dage siden`;
  }
  const dur = (min) => { const h = Math.floor(min / 60), m = Math.round(min % 60); return h ? `${h} t ${m} min` : `${m} min`; };

  async function call(body) {
    const { data, error } = await window.sb.functions.invoke('enode', body ? { method: 'POST', body } : { method: 'GET' });
    if (error) {
      let msg = 'Enode svarer ikke';
      try { const j = await error.context.json(); if (j.error) msg = j.error; } catch { /* ignorer */ }
      throw new Error(msg);
    }
    return data;
  }

  // Egen tegning af en SUV fra siden, hvis Enode ikke har et billede af bilen
  const CAR_SVG = `<svg class="xp-car-svg" viewBox="0 0 600 220" aria-hidden="true">
    <defs><linearGradient id="xpBody" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8b95a3"/><stop offset=".55" stop-color="#535d6b"/><stop offset="1" stop-color="#2c333d"/></linearGradient>
    <linearGradient id="xpGlass" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2a3442"/><stop offset="1" stop-color="#11161d"/></linearGradient></defs>
    <ellipse cx="300" cy="200" rx="270" ry="12" fill="#000" opacity=".45"/>
    <path d="M40 150 Q38 118 70 108 L150 96 Q200 52 260 46 L420 46 Q470 48 505 92 L548 104 Q572 112 572 140 L570 166 Q568 176 556 176 L48 176 Q40 172 40 160Z" fill="url(#xpBody)"/>
    <path d="M168 96 Q210 60 262 56 L300 56 L300 98Z M314 56 L414 56 Q452 58 482 96 L314 98Z" fill="url(#xpGlass)"/>
    <path d="M60 120 L150 112" stroke="#dfe8f5" stroke-width="3" stroke-linecap="round" opacity=".9"/>
    <path d="M520 110 L562 120" stroke="#ff5a4e" stroke-width="4" stroke-linecap="round"/>
    <path d="M90 132 L540 132" stroke="#9aa5b4" stroke-width="1.5" opacity=".5"/>
    <g fill="#14181e"><circle cx="150" cy="172" r="36"/><circle cx="460" cy="172" r="36"/></g>
    <g fill="none" stroke="#7d8896" stroke-width="5"><circle cx="150" cy="172" r="22"/><circle cx="460" cy="172" r="22"/></g>
  </svg>`;
  const BOLT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 2 4 14h7l-1 8 9-12h-7z" fill="currentColor"/></svg>';
  const CAR_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 11l1.6-4.2A2 2 0 0 1 8.5 5.5h7a2 2 0 0 1 1.9 1.3L19 11v6.5a1 1 0 0 1-1 1h-1a1 1 0 0 1-1-1V17H8v.5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1z" fill="currentColor"/><circle cx="8" cy="13.5" r="1.3" fill="#0b1020"/><circle cx="16" cy="13.5" r="1.3" fill="#0b1020"/></svg>';

  // Batteriring med ladegrænsen som et lille hak
  function ring(pct, limit, charging) {
    const r = 54, c = 2 * Math.PI * r, p = Math.max(0, Math.min(100, pct || 0));
    const col = p < 20 ? '#e5484d' : p < 40 ? '#f0a020' : '#34c77b';
    const tick = limit != null ? (() => { const a = (limit / 100) * 2 * Math.PI - Math.PI / 2; return `<line x1="${70 + 46 * Math.cos(a)}" y1="${70 + 46 * Math.sin(a)}" x2="${70 + 64 * Math.cos(a)}" y2="${70 + 64 * Math.sin(a)}" stroke="var(--text)" stroke-width="3" stroke-linecap="round"/>`; })() : '';
    return `<svg class="xp-ring${charging ? ' charging' : ''}" viewBox="0 0 140 140" aria-hidden="true">
      <circle cx="70" cy="70" r="${r}" fill="none" stroke="var(--line)" stroke-width="12"/>
      <circle class="xp-ring-v" cx="70" cy="70" r="${r}" fill="none" stroke="${col}" stroke-width="12" stroke-linecap="round"
        stroke-dasharray="${(p / 100) * c} ${c}" transform="rotate(-90 70 70)"/>${tick}</svg>`;
  }

  // Mørkt kort (OpenStreetMap-fliser gjort mørke med CSS-filter; CARTO kræver nu API-nøgle) bygget af kortfliser, så bilen altid står i midten.
  // Zoom gemmes lokalt. Ingen kortbibliotek: 5×5 fliser à 256 px omkring bilen.
  const ZKEY = 'bronimo.xpeng.zoom';
  let zoom = Math.max(11, Math.min(18, Number(localStorage.getItem(ZKEY)) || 15));
  function mapHtml(loc, label) {
    if (!loc || loc.latitude == null || loc.longitude == null) return '<div class="xp-map xp-map-none">Ingen placering endnu</div>';
    const la = Number(loc.latitude) * Math.PI / 180, n = 2 ** zoom;
    const px = ((Number(loc.longitude) + 180) / 360) * n * 256;
    const py = ((1 - Math.log(Math.tan(la) + 1 / Math.cos(la)) / Math.PI) / 2) * n * 256;
    const tx = Math.floor(px / 256), ty = Math.floor(py / 256);
    let tiles = '';
    for (let dy = -2; dy <= 2; dy++) for (let dx = -3; dx <= 3; dx++) {
      const x = ((tx + dx) % n + n) % n, y = ty + dy;
      if (y < 0 || y >= n) continue;
      tiles += `<img alt="" draggable="false" onerror="this.style.visibility='hidden'" style="left:${(dx + 3) * 256}px;top:${(dy + 2) * 256}px" src="https://tile.openstreetmap.org/${zoom}/${x}/${y}.png">`;
    }
    const ox = px - (tx - 3) * 256, oy = py - (ty - 2) * 256;
    return `<div class="xp-map">
      <div class="xp-tiles" style="left:calc(50% - ${ox.toFixed(1)}px);top:calc(50% - ${oy.toFixed(1)}px)">${tiles}</div>
      <div class="xp-marker"><span class="xp-pulse"></span><span class="xp-dot">${CAR_ICON}</span></div>
      ${label ? `<div class="xp-map-label">${label}</div>` : ''}
      <div class="xp-zoom"><button type="button" data-xp="zin" aria-label="Zoom ind">+</button><button type="button" data-xp="zout" aria-label="Zoom ud">−</button></div>
      <span class="xp-attr">© OpenStreetMap</span>
    </div>`;
  }
  // Gadenavn til placeringen (OpenStreetMap Nominatim), gemt pr. afrundet position
  const addr = new Map(); let addrBusy = false;
  function address(loc) {
    if (!loc || loc.latitude == null) return '';
    const k = `${Number(loc.latitude).toFixed(4)},${Number(loc.longitude).toFixed(4)}`;
    if (addr.has(k)) return addr.get(k);
    if (!addrBusy) {
      addrBusy = true;
      fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=17&accept-language=da&lat=${loc.latitude}&lon=${loc.longitude}`)
        .then((r) => r.json()).then((j) => {
          const a = (j && j.address) || {};
          const road = [a.road || a.pedestrian || a.footway, a.house_number].filter(Boolean).join(' ');
          const town = a.city || a.town || a.village || a.suburb || '';
          addr.set(k, [road, town].filter(Boolean).join(', ') || (j && j.display_name) || '');
        }).catch(() => addr.set(k, '')).finally(() => { addrBusy = false; render(); });
    }
    return '';
  }

  /* ---------- Ladehistorik i det store kort (30 dage, kWh og anslåede kr.) ---------- */
  const dayTxt = (t, o = { day: 'numeric', month: 'short' }) => new Date(t).toLocaleDateString(LOCALE, o);
  function histHtml() {
    if (!hist.days) return `<div class="xp-hist xp-hist-wait">${hist.error ? esc(hist.error) : 'Henter ladehistorik…'}</div>`;
    const max = Math.max(1, ...hist.days.map((d) => d.kwh));
    const today = ymdKey(Date.now());
    const bars = hist.days.map((d) => {
      const tip = `${dayTxt(d.t, { weekday: 'short', day: 'numeric', month: 'short' })}: ${fmt(d.kwh, 1)} kWh${d.kwh > 0 && d.priced ? ` · ca. ${fmt(d.kr)} kr` : ''}`;
      const lbl = new Date(d.t).getDay() === 1 ? `<span class="xp-bl">${dayTxt(d.t)}</span>` : '';
      return `<div class="xp-bar${ymdKey(d.t) === today ? ' today' : ''}${d.kwh > 0 ? '' : ' zero'}" title="${esc(tip)}"><i style="height:${d.kwh > 0 ? Math.max(4, (d.kwh / max) * 100) : 0}%"></i>${lbl}</div>`;
    }).join('');
    const last = hist.sessions[0];
    const lastTxt = last ? `Seneste: ${dayTxt(last.from)} kl. ${clock(last.from)}, ${fmt(last.kwhSum, 1)} kWh` : 'Ingen opladninger i perioden';
    const perKm = hist.kr != null && hist.kwh > 0 ? hist.kr / hist.kwh : null;
    return `<div class="xp-hist">
      <div class="xp-hist-sum">
        <span>Ladet de sidste 30 dage</span>
        <b>${fmt(hist.kwh)} <small>kWh</small></b>
        <em>${hist.kr != null ? `ca. ${fmt(hist.kr)} kr${perKm != null ? ` · ${fmt(perKm, 2)} kr/kWh` : ''}` : '&nbsp;'}</em>
        <small>${hist.sessions.length} opladninger · ${esc(lastTxt)}</small>
      </div>
      <div class="xp-hist-chart" aria-label="kWh pr. dag">${bars}</div>
    </div>`;
  }

  /* ---------- Smart opladning (Enode lader i de billigste timer før "klar kl.") ---------- */
  const STATE_TXT = {
    DISABLED: 'Slået fra', CONSIDERING: 'Venter på at bilen sættes i ved Hjem', FULLY_CHARGED: 'Fuldt opladet', UNKNOWN: 'Ukendt status',
    'PLAN:EXECUTING:STARTED': 'Lader nu efter planen', 'PLAN:EXECUTING:STARTING': 'Starter opladning', 'PLAN:EXECUTING:STOPPED': 'Venter på billigere strøm',
    'PLAN:EXECUTING:STOPPING': 'Pauser til billigere strøm', 'PLAN:EXECUTING:OVERRIDDEN': 'Tilsidesat: lader med det samme', 'PLAN:EXECUTING:CHARGE_INTERRUPTED': 'Opladningen blev afbrudt',
    'PLAN:ENDED:FINISHED': 'Færdig', 'PLAN:ENDED:FAILED': 'Planen fejlede', 'PLAN:ENDED:UNPLUGGED': 'Stikket blev taget ud', 'PLAN:ENDED:DISABLED': 'Slået fra', 'PLAN:ENDED:DEADLINE_CHANGED': 'Ny plan på vej (tidspunkt ændret)',
  };
  const addMin = (hhmm, d) => { const [h, m] = hhmm.split(':').map(Number); const t = ((h * 60 + m + d) % 1440 + 1440) % 1440; return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; };
  function smartHtml(v) {
    const caps = v.capabilities || {};
    if (caps.smartCharging && caps.smartCharging.isCapable === false) return '';
    const pol = v.smartChargingPolicy || {};
    const on = !!pol.isEnabled;
    const deadline = (smartDraft && smartDraft.deadline) || (pol.deadline ? String(pol.deadline).slice(0, 5) : '07:00');
    const minimum = smartDraft && smartDraft.minimum != null ? smartDraft.minimum : pol.minimumChargeLimit || 0;
    const home = (smart.locations || []).find((l) => /hjem|home/i.test(l.name || '')) || (smart.locations || [])[0];
    const st = smart.status || {};
    const plan = st.plan || null;
    let stateTxt = STATE_TXT[st.state] || (st.state ? st.state : '');
    if (plan && plan.estimatedFinishAt) stateTxt += ` · færdig ca. kl. ${clock(plan.estimatedFinishAt)}`;
    const loc = v.location || {};
    const needHome = smart.locations && !home;
    return `<div class="xp-smart${on ? ' on' : ''}">
      <div class="xp-smart-head"><b>🌙 Smart opladning</b><small>lader i de billigste timer</small>
        <label class="hps-sw" title="Slå til/fra"><input type="checkbox" data-xps="toggle"${on ? ' checked' : ''}${busy || needHome ? ' disabled' : ''}><i></i></label></div>
      ${needHome ? `<div class="xp-smart-home"><span>Enode skal vide, hvor I bor, før den kan planlægge.</span>
          <button type="button" class="pill-btn" data-xps="home"${loc.latitude == null || busy ? ' disabled' : ''}>📍 Bilen holder hjemme nu: gem som Hjem</button></div>`
        : `<div class="xp-smart-row">
          <div class="xp-step"><span>Klar kl.</span><div><button type="button" data-xps="dl-">−</button><b>${esc(deadline)}</b><button type="button" data-xps="dl+">+</button></div></div>
          <div class="xp-step"><span>Lad altid op til</span><div><button type="button" data-xps="min-">−</button><b>${fmt(minimum)} %</b><button type="button" data-xps="min+">+</button></div></div>
        </div>
        <div class="xp-smart-st">${on ? esc(stateTxt || 'Henter status…') : 'Slået fra · bilen lader med det samme, når den sættes i'}</div>
        ${on ? '<div class="xp-smart-note">Homey-flowet "Halo Lader" slukker også laderen efter pris. Slå dets prisstyring fra, så de to ikke kæmper.</div>' : ''}`}
    </div>`;
  }
  /* ---------- Prisgrænse ("lad aldrig over X kr/kWh") ----------
     UDKAST: gemmes indtil videre kun lokalt. Den rigtige styring skal ligge i Supabase (tabel + planlagt job hvert
     kvarter), så grænsen også holder, når skærmen er slukket. */
  const CAP_KEY = 'bronimo.xpeng.cap';
  let cap = { enabled: true, limit: 2, override: false };
  try { cap = { ...cap, ...JSON.parse(localStorage.getItem(CAP_KEY) || '{}') }; } catch { /* ignorer */ }
  const saveCap = () => { localStorage.setItem(CAP_KEY, JSON.stringify(cap)); render(); };
  const krf = (v) => fmt(v, 2);
  function capHtml(v) {
    const E = window.Energy;
    const now = E && E.priceNow ? E.priceNow() : null;
    const plugged = !!(v.chargeState || {}).isPluggedIn;
    let st = ''; let over = false;
    if (cap.override) st = `<b>Lader uanset pris</b><small>indtil stikket tages ud</small>`;
    else if (now == null) st = '<b>Venter på strømprisen…</b>';
    else if (now > cap.limit) { over = true; st = `<b>Nu ${krf(now)} kr: over grænsen</b><small>${plugged ? 'Laderen holder pause, til prisen er under igen' : 'Bilen lader ikke, før prisen er under grænsen'}</small>`; }
    else st = `<b>Nu ${krf(now)} kr: under grænsen</b><small>${plugged ? 'Bilen må gerne lade nu' : 'Bilen må lade, når den sættes i'}</small>`;
    return `<div class="xp-cap${cap.enabled ? '' : ' off'}">
      <div class="xp-smart-head"><b>🛡️ Prisgrænse</b><small>lad aldrig over grænsen</small>
        <label class="hps-sw" title="Slå til/fra"><input type="checkbox" data-xpc="toggle"${cap.enabled ? ' checked' : ''}><i></i></label></div>
      <div class="xp-cap-row">
        <div class="xp-step"><span>Højeste pris</span><div><button type="button" data-xpc="-">−</button><b>${krf(cap.limit)} kr/kWh</b><button type="button" data-xpc="+">+</button></div></div>
        <button type="button" class="pill-btn" data-xpc="override"${cap.enabled ? '' : ' disabled'}>${cap.override ? '↩︎ Følg grænsen igen' : '⚡ Lad nu uanset pris'}</button>
      </div>
      ${cap.enabled ? `<div class="xp-cap-st${over && !cap.override ? ' over' : ''}"><i></i><span>${st}</span></div>` : ''}
    </div>`;
  }
  function priceHtml() {
    const E = window.Energy;
    const body = E && E.upcomingHtml ? E.upcomingHtml({ limit: cap.enabled ? cap.limit : null }) : '<div class="cal-empty">Strømprisen er ikke klar.</div>';
    return `<section class="ins-tile xp-price" data-more="prices">
      <div class="ins-head"><h3>⚡ Strømpris de kommende timer</h3><span class="ins-r">${cap.enabled ? 'grå = over grænsen · ' : ''}tryk for alle priser ›</span></div>
      ${body}
    </section>`;
  }
  let policyTimer = null;
  function savePolicy(v, patch) {
    const pol = v.smartChargingPolicy || (v.smartChargingPolicy = {});
    Object.assign(pol, patch.enabled != null ? { isEnabled: patch.enabled } : {});
    smartDraft = { deadline: patch.deadline || (smartDraft && smartDraft.deadline) || (pol.deadline ? String(pol.deadline).slice(0, 5) : '07:00'),
      minimum: patch.minimum != null ? patch.minimum : smartDraft && smartDraft.minimum != null ? smartDraft.minimum : pol.minimumChargeLimit || 0 };
    render();
    clearTimeout(policyTimer);
    policyTimer = setTimeout(async () => {
      const body = { action: 'policy', vehicle: v.id, enabled: !!pol.isEnabled, deadline: smartDraft.deadline, minimum: smartDraft.minimum };
      try { await call(body); pol.deadline = body.deadline; pol.minimumChargeLimit = body.minimum; smartDraft = null; state.error = ''; loadSmart(v, true); }
      catch (e) { state.error = e.message; render(); }
    }, patch.enabled != null ? 0 : 1200);
  }

  function render() {
    if (state.configured === false) {
      pane.innerHTML = '<div class="cal-empty">Enode er ikke sat op endnu. Læg ENODE_CLIENT_ID, ENODE_CLIENT_SECRET og ENODE_API_URL ind under Edge Functions → Secrets i Supabase.</div>';
      return;
    }
    const v = car();
    if (!v) {
      pane.innerHTML = `<div class="cal-empty">${esc(state.error || (state.configured ? 'Fandt ingen bil på Enode-kontoen.' : 'Henter bilen…'))}</div>`;
      return;
    }
    const info = v.information || {}; const cs = v.chargeState || {}; const caps = v.capabilities || {};
    const pct = cs.batteryLevel; const range = cs.range;
    const limit = cs.chargeLimit;
    const charging = pendingCharge ? pendingCharge.start : !!cs.isCharging;
    const plugged = !!cs.isPluggedIn;
    const full = !!cs.isFullyCharged;
    const name = [info.brand && info.brand.toUpperCase(), info.model].filter(Boolean).join(' ') || 'Bilen';
    let chip; let chipCls;
    if (v.isReachable === false) { chip = 'Offline'; chipCls = 'off'; }
    else if (charging) { chip = `Lader${cs.chargeRate ? ` · ${fmt(cs.chargeRate, 1)} kW` : ''}`; chipCls = 'charge'; }
    else if (plugged) { chip = full ? 'Fuldt opladet' : 'Tilsluttet'; chipCls = 'plug'; }
    else { chip = 'Parkeret'; chipCls = 'park'; }
    const img = info.imageUrl ? `<img class="xp-car-img" src="${esc(info.imageUrl)}" alt="" onerror="this.replaceWith(document.createRange().createContextualFragment(window.Xpeng.carSvg))">` : CAR_SVG;
    const canStart = caps.startCharging ? caps.startCharging.isCapable !== false : true;
    const canStop = caps.stopCharging ? caps.stopCharging.isCapable !== false : true;
    const loc = v.location || {};
    const smart = v.smartChargingPolicy && v.smartChargingPolicy.isEnabled;
    const canRefresh = caps.refreshState ? caps.refreshState.isCapable !== false : false;
    const odo = v.odometer && v.odometer.distance != null ? `${fmt(v.odometer.distance)} km` : '–';
    const fullRange = range != null && pct ? range / pct * 100 : null;
    const kwhLeft = cs.batteryCapacity && pct != null ? cs.batteryCapacity * pct / 100 : null;

    let chargeTxt;
    if (charging) chargeTxt = cs.chargeTimeRemaining ? `Fuld${limit != null ? ` (${fmt(limit)} %)` : ''} om ${dur(cs.chargeTimeRemaining)}` : 'Oplader nu';
    else if (plugged) chargeTxt = full ? 'Ladegrænsen er nået' : 'Tilsluttet, lader ikke';
    else chargeTxt = 'Ikke tilsluttet en lader';
    const btn = charging
      ? `<button type="button" class="xp-btn stop" data-xp="stop"${canStop && !busy ? '' : ' disabled'}>⏹ Stop opladning</button>`
      : `<button type="button" class="xp-btn" data-xp="start"${plugged && !full && canStart && !busy ? '' : ' disabled'}>${BOLT} Start opladning</button>`;

    pane.innerHTML = `<div class="xp-grid">
      <section class="xp-hero st-${chipCls}">
        <div class="xp-stars" aria-hidden="true"></div>
        <div class="xp-top">
          <div class="xp-range"><b>${range != null ? fmt(range) : '–'}</b><span><small>${esc(name)}</small>km</span></div>
          <div class="xp-pct"><i style="width:${Math.max(0, Math.min(100, pct || 0))}%"></i></div>
          <div class="xp-pctl">${pct != null ? `${fmt(pct)} %` : ''}${limit != null ? ` <span>· grænse ${fmt(limit)} %</span>` : ''}</div>
        </div>
        <span class="xp-chip ${chipCls}">${chipCls === 'charge' ? BOLT : ''}${esc(chip)}</span>
        <div class="xp-car">${img}</div>
        <div class="xp-facts">
          <div><span>Batteri</span><b>${pct != null ? `${fmt(pct)} %` : '–'}</b><small>${kwhLeft != null ? `ca. ${fmt(kwhLeft)} af ${fmt(cs.batteryCapacity)} kWh` : '&nbsp;'}</small></div>
          ${odo !== '–' ? `<div><span>Kilometertal</span><b>${odo}</b><small>${info.year ? `Årgang ${esc(String(info.year))}` : '&nbsp;'}</small></div>`
    : `<div><span>Fuld rækkevidde</span><b>${fullRange != null ? `ca. ${fmt(fullRange)} km` : '–'}</b><small>ved 100 % efter din kørsel</small></div>`}
          <div><span>Ladegrænse</span><b>${limit != null ? `${fmt(limit)} %` : '–'}</b><small>${limit != null && fullRange != null && limit < 100 ? `ca. ${fmt(fullRange * limit / 100)} km ved grænsen` : smart ? 'Smart opladning er slået til' : '&nbsp;'}</small></div>
          <div><span>Sidst set</span><b>${v.lastSeen ? since(v.lastSeen) : '–'}</b><small>${v.isReachable === false ? 'Bilen svarer ikke lige nu' : cs.lastUpdated ? `data fra kl. ${clock(cs.lastUpdated)}` : '&nbsp;'}</small></div>
        </div>
        ${histHtml()}
      </section>
      <section class="ins-tile xp-chg st-${chipCls}">
        <div class="ins-head"><h3>⚡ Opladning</h3>${canRefresh ? `<button type="button" class="pill-btn xp-refresh" data-xp="refresh"${busy ? ' disabled' : ''}>↻ Opdatér</button>` : `<span class="ins-r">${cs.lastUpdated ? `data fra kl. ${clock(cs.lastUpdated)}` : ''}</span>`}</div>
        <div class="xp-ch-body">
          <div class="xp-ring-wrap">${ring(pct, limit, charging)}<div class="xp-ring-t"><b>${pct != null ? fmt(pct) : '–'}<small>%</small></b><span>${range != null ? `${fmt(range)} km` : ''}</span></div></div>
          <div class="xp-ch-info">
            <b class="xp-ch-state">${charging ? 'Lader' : plugged ? (full ? 'Fuldt opladet' : 'Tilsluttet') : 'Ikke tilsluttet'}</b>
            <span>${esc(chargeTxt)}</span>
            ${charging && cs.chargeRate ? `<span>⚡ ${fmt(cs.chargeRate, 1)} kW lige nu</span>` : ''}
            ${pendingCharge ? '<span class="xp-wait">Venter på bilen…</span>' : ''}
          </div>
        </div>
        ${btn}
        ${capHtml(v)}
        ${smartHtml(v)}
        ${state.error ? `<div class="settings-status err">${esc(state.error)}</div>` : ''}
      </section>
      ${priceHtml()}
      <section class="ins-tile xp-loc">
        <div class="ins-head"><h3>📍 Placering</h3><span class="ins-r">${loc.lastUpdated ? `opdateret ${since(loc.lastUpdated)}` : ''}</span></div>
        ${mapHtml(loc, esc(address(loc)))}
      </section>
    </div>`;
  }

  const ymdKey = (d) => new Date(d).toLocaleDateString('sv-SE');
  async function loadHistory(v) {
    if (hist.loading || Date.now() - hist.at < 30 * 60000) return;
    hist.loading = true;
    try {
      const start = new Date(); start.setHours(0, 0, 0, 0); start.setDate(start.getDate() - 29);
      const qs = `vehicle=${encodeURIComponent(v.id)}&user=${encodeURIComponent(v.userId)}&start=${start.toISOString()}`;
      const [st, se] = await Promise.all([callGet(`enode?action=stats&resolution=HOUR&${qs}`), callGet(`enode?action=sessions&${qs}`).catch(() => ({ sessions: [] }))]);
      const rows = (Array.isArray(st.stats) ? st.stats : (st.stats && st.stats.data) || []).filter((r) => r && r.kwhSum > 0);
      const days = new Map();
      for (let i = 0; i < 30; i++) { const d = new Date(start); d.setDate(start.getDate() + i); days.set(ymdKey(d), { t: d.getTime(), kwh: 0, kr: 0, priced: true }); }
      let kr = 0; let allPriced = true;
      const priceAt = window.Energy && window.Energy.priceAt;
      for (const r of rows) {
        const t = new Date(r.date); const day = days.get(ymdKey(t)); if (!day) continue;
        day.kwh += r.kwhSum;
        const p = priceAt ? await priceAt(t).catch(() => null) : null;
        if (p != null) { day.kr += p * r.kwhSum; kr += p * r.kwhSum; } else { day.priced = false; allPriced = false; }
      }
      const sessions = (Array.isArray(se.sessions) ? se.sessions : (se.sessions && se.sessions.data) || []).filter((x) => x && x.kwhSum > 0.5).sort((a, b) => new Date(b.from) - new Date(a.from));
      hist = { at: Date.now(), days: [...days.values()], kwh: rows.reduce((a, r) => a + r.kwhSum, 0), kr: priceAt ? kr : null, partial: !allPriced, sessions, loading: false };
    } catch (e) { hist.loading = false; hist.error = e.message; hist.at = Date.now() - 25 * 60000; }
    render();
  }
  async function loadSmart(v, force = false) {
    if (smart.loading || (!force && Date.now() - smart.at < 2 * 60000)) return;
    smart.loading = true;
    try {
      const r = await callGet(`enode?action=smart&vehicle=${encodeURIComponent(v.id)}&user=${encodeURIComponent(v.userId)}`);
      smart = { at: Date.now(), status: r.status || null, locations: r.locations || [], loading: false };
    } catch (e) { smart.loading = false; smart.at = Date.now(); smart.error = e.message; }
    render();
  }
  async function callGet(path) {
    const { data, error } = await window.sb.functions.invoke(path, { method: 'GET' });
    if (error) { let msg = 'Enode svarer ikke'; try { const j = await error.context.json(); if (j.error) msg = j.error; } catch { /* ignorer */ } throw new Error(msg); }
    return data;
  }

  async function load() {
    try {
      const r = await call();
      state = { configured: r.configured !== false, vehicles: r.vehicles || [], error: r.error || '', at: Date.now() };
      // Bilen har nået den ønskede ladetilstand: vis den rigtige status igen
      const v = car();
      if (pendingCharge && (Date.now() > pendingCharge.until || (v && v.chargeState && !!v.chargeState.isCharging === pendingCharge.start))) pendingCharge = null;
      if (v && v.userId) { loadHistory(v); loadSmart(v); }
    } catch (e) {
      state.error = e.message; if (state.configured == null) state.configured = true;
    }
    render();
  }

  pane.addEventListener('change', (e) => {
    const t = e.target.closest('[data-xps="toggle"]'); const v = car();
    if (t && v) savePolicy(v, { enabled: t.checked });
  });
  pane.addEventListener('click', async (e) => {
    const sb = e.target.closest('[data-xps]'); const vv = car();
    if (sb && vv && sb.dataset.xps !== 'toggle') {
      const k = sb.dataset.xps; const pol = vv.smartChargingPolicy || {};
      const dl = (smartDraft && smartDraft.deadline) || (pol.deadline ? String(pol.deadline).slice(0, 5) : '07:00');
      const mn = smartDraft && smartDraft.minimum != null ? smartDraft.minimum : pol.minimumChargeLimit || 0;
      if (k === 'dl-' || k === 'dl+') savePolicy(vv, { deadline: addMin(dl, k === 'dl+' ? 30 : -30) });
      if (k === 'min-' || k === 'min+') savePolicy(vv, { minimum: Math.max(0, Math.min(100, mn + (k === 'min+' ? 10 : -10))) });
      if (k === 'home') {
        const loc = vv.location || {}; busy = true; render();
        try { await call({ action: 'home', user: vv.userId, latitude: loc.latitude, longitude: loc.longitude }); await loadSmart(vv, true); }
        catch (err) { state.error = err.message; }
        busy = false; render();
      }
      return;
    }
  });
  pane.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-xp]'); const v = car();
    if (b && (b.dataset.xp === 'zin' || b.dataset.xp === 'zout')) {
      zoom = Math.max(11, Math.min(18, zoom + (b.dataset.xp === 'zin' ? 1 : -1)));
      localStorage.setItem(ZKEY, String(zoom)); render(); return;
    }
    if (!b || !v || busy) return;
    busy = true; state.error = '';
    try {
      if (b.dataset.xp === 'refresh') { render(); await call({ action: 'refresh', vehicle: v.id }); setTimeout(load, 15000); }
      else {
        const start = b.dataset.xp === 'start';
        pendingCharge = { start, until: Date.now() + 3 * 60000 };
        render();
        await call({ action: 'charge', vehicle: v.id, start });
        setTimeout(load, 20000);
      }
    } catch (err) { state.error = err.message; pendingCharge = null; }
    busy = false; render();
  });

  // Hent når underfanen vises, og hvert 2. minut mens den er synlig (Enode cacher selv i 1 min)
  pane.addEventListener('click', (e) => {
    const b = e.target.closest('[data-xpc]');
    if (!b || b.tagName === 'INPUT') return;
    const k = b.dataset.xpc;
    if (k === '-') cap.limit = Math.max(0.25, Math.round((cap.limit - 0.25) * 100) / 100);
    if (k === '+') cap.limit = Math.min(6, Math.round((cap.limit + 0.25) * 100) / 100);
    if (k === 'override') cap.override = !cap.override;
    saveCap();
  });
  pane.addEventListener('change', (e) => { if (e.target.matches('[data-xpc="toggle"]')) { cap.enabled = e.target.checked; if (!cap.enabled) cap.override = false; saveCap(); } });
  document.addEventListener('energy-prices', () => { if (visible()) render(); });
  function show() { if (Date.now() - state.at > 60000) load(); else render(); }
  setInterval(() => { if (visible()) load(); }, 2 * 60000);
  document.addEventListener('visibilitychange', () => { if (visible()) show(); });
  window.Xpeng = { show, carSvg: CAR_SVG };
  if (visible()) show();
})();
