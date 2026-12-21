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
    const col = p < 20 ? '#ec9094' : p < 40 ? '#f3c27a' : '#7fcfa2';
    const tick = limit != null ? (() => { const a = (limit / 100) * 2 * Math.PI - Math.PI / 2; return `<line x1="${70 + 46 * Math.cos(a)}" y1="${70 + 46 * Math.sin(a)}" x2="${70 + 64 * Math.cos(a)}" y2="${70 + 64 * Math.sin(a)}" stroke="var(--text)" stroke-width="3" stroke-linecap="round"/>`; })() : '';
    return `<svg class="xp-ring${charging ? ' charging' : ''}" viewBox="0 0 140 140" aria-hidden="true">
      <circle cx="70" cy="70" r="${r}" fill="none" stroke="var(--line)" stroke-width="12"/>
      <circle class="xp-ring-v" cx="70" cy="70" r="${r}" fill="none" stroke="${col}" stroke-width="12" stroke-linecap="round"
        stroke-dasharray="${(p / 100) * c} ${c}" transform="rotate(-90 70 70)"/>${charging ? (() => {
      const to = Math.max(p, Math.min(100, limit != null ? limit : 100)); const seg = ((to - p) / 100) * c;
      const a = (p / 100) * 2 * Math.PI - Math.PI / 2;
      return `<circle class="xp-ring-go" cx="70" cy="70" r="${r}" fill="none" stroke="${col}" stroke-width="12" stroke-linecap="round"
        stroke-dasharray="${seg} ${c}" stroke-dashoffset="${-(p / 100) * c}" transform="rotate(-90 70 70)"/>
      <circle class="xp-ring-flow" cx="70" cy="70" r="${r}" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round"
        stroke-dasharray="${seg > 0 ? `0.1 ${seg + c}` : `0 ${c}`}" style="--from:${-(p / 100) * c}px;--to:${-((p / 100) * c + seg)}px" transform="rotate(-90 70 70)"/>
      <circle class="xp-ring-head" cx="${70 + r * Math.cos(a)}" cy="${70 + r * Math.sin(a)}" r="9" fill="${col}" style="color:${col}"/>`;
    })() : ''}${tick}</svg>`;
  }

  // Batteri i toppen: fyldes op til ladegrænsen med en glidende bølge, mens bilen lader
  function battHtml(pct, limit, charging) {
    const p = Math.max(0, Math.min(100, pct || 0)); const to = Math.max(p, Math.min(100, limit != null ? limit : 100));
    const col = p < 20 ? 'low' : p < 40 ? 'mid' : 'ok';
    return `<div class="xp-batt ${col}${charging ? ' charging' : ''}" aria-hidden="true">
      <div class="xp-batt-body">
        ${charging ? `<i class="xp-batt-to" style="left:${p}%;width:${to - p}%"></i>` : ''}
        <i class="xp-batt-fill" style="width:${p}%"></i>
        ${limit != null && limit < 100 ? `<i class="xp-batt-lim" style="left:${limit}%"></i>` : ''}
        ${charging ? `<span class="xp-batt-bolt">${BOLT}</span>` : ''}
      </div><span class="xp-batt-nub"></span></div>`;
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
    return `<div class="xp-hist" data-xp="stats" role="button" title="Tryk for ladestatistik">
      <div class="xp-hist-sum">
        <span>Ladet de sidste 30 dage <em class="xp-more">· statistik ›</em></span>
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
        `}
    </div>`;
  }
  /* ---------- Prisgrænse ("lad aldrig over X kr/kWh") ----------
     Gemmes i tabellen xpeng_cap. Selve styringen ligger i Supabase: pg_cron kalder enode (action 'guard') hvert 5. min,
     så grænsen også holder, når skærmen er slukket. Dashboardet viser bare status og sender ændringer. */
  const CAP_KEY = 'bronimo.xpeng.cap';
  let cap = { enabled: false, limit: 2, override: false, status: '', tick: null, action: null, actionAt: null };
  try { cap = { ...cap, ...JSON.parse(localStorage.getItem(CAP_KEY) || '{}') }; } catch { /* ignorer */ }
  const fromRow = (r) => ({ enabled: !!r.enabled, limit: Number(r.limit_kr), override: !!r.override, status: r.last_status || '', tick: r.last_tick, action: r.last_action, actionAt: r.last_action_at, expr: r.cost_expr, area: r.area });
  async function loadCap() {
    const { data, error } = await window.sb.from('xpeng_cap').select('*').eq('id', 1).maybeSingle();
    if (error || !data) return;
    cap = fromRow(data); localStorage.setItem(CAP_KEY, JSON.stringify(cap));
    // Hold prisvagtens tillægsformel i trit med Homeys (dashboardet kender den fra Homey Energi)
    const c = window.Energy && window.Energy.costs ? window.Energy.costs() : null;
    if (c && c.fromHomey && (c.expr !== data.cost_expr || c.area !== data.area)) window.sb.from('xpeng_cap').update({ cost_expr: c.expr, area: c.area }).eq('id', 1).then(() => {});
    render();
  }
  let capTimer = null;
  function saveCap(runNow = false) {
    localStorage.setItem(CAP_KEY, JSON.stringify(cap)); render();
    clearTimeout(capTimer);
    capTimer = setTimeout(async () => {
      const c = window.Energy && window.Energy.costs ? window.Energy.costs() : {};
      const patch = { enabled: cap.enabled, limit_kr: cap.limit, override: cap.override, updated_at: new Date().toISOString(), ...(c.fromHomey ? { cost_expr: c.expr, area: c.area } : {}) };
      const { error } = await window.sb.from('xpeng_cap').update(patch).eq('id', 1);
      if (error) { state.error = 'Kunne ikke gemme prisgrænsen'; render(); return; }
      // Kør prisvagten med det samme, så man ikke skal vente op til 5 min
      try { await call({ action: 'guard' }); } catch (e) { /* cron prøver igen */ }
      loadCap(); setTimeout(() => load(), 20000);
    }, runNow ? 0 : 1200);
  }
  if (window.sb.channel) window.sb.channel('xpeng_cap').on('postgres_changes', { event: '*', schema: 'public', table: 'xpeng_cap' }, (p) => { if (p.new && p.new.id === 1) { cap = fromRow(p.new); render(); } }).subscribe();
  if (window.Auth) window.Auth.onReady(() => loadCap());
  window.addEventListener('energy-costs', () => { if (window.Auth && window.Auth.user) loadCap(); });
  const krf = (v) => fmt(v, 2);
  function capHtml(v) {
    const E = window.Energy;
    const now = E && E.priceNow ? E.priceNow() : null;
    const plugged = !!(v.chargeState || {}).isPluggedIn;
    const needHome = smart.locations && !(smart.locations || []).length;
    let st = ''; let over = false;
    if (cap.override) st = `<b>Lader uanset pris</b><small>indtil stikket tages ud</small>`;
    else if (now == null) st = '<b>Venter på strømprisen…</b>';
    else if (now > cap.limit) { over = true; st = `<b>Nu ${krf(now)} kr: over grænsen</b><small>${plugged ? 'Laderen holder pause, til prisen er under igen' : 'Bilen lader ikke, før prisen er under grænsen'}</small>`; }
    else st = `<b>Nu ${krf(now)} kr: under grænsen</b><small>${plugged ? 'Bilen må gerne lade nu' : 'Bilen må lade, når den sættes i'}</small>`;
    const guardTxt = cap.status ? `<div class="xp-cap-guard">Prisvagten${cap.tick ? ` kl. ${clock(cap.tick)}` : ''}: ${esc(cap.status)}${cap.action && cap.actionAt ? ` · sidst ${cap.action === 'STOP' ? 'stoppet' : 'startet'} kl. ${clock(cap.actionAt)}` : ''}</div>` : '';
    return `<div class="xp-cap${cap.enabled ? '' : ' off'}">
      <div class="xp-smart-head"><b>🛡️ Prisgrænse</b><small>lad aldrig over grænsen, også når skærmen er slukket</small>
        <label class="hps-sw" title="Slå til/fra"><input type="checkbox" data-xpc="toggle"${cap.enabled ? ' checked' : ''}><i></i></label></div>
      <div class="xp-cap-row">
        <div class="xp-step"><span>Højeste pris</span><div><button type="button" data-xpc="-">−</button><b class="xp-cap-val" data-xpc="edit" role="button" title="Tryk for at skrive en pris">${krf(cap.limit)} kr/kWh</b><button type="button" data-xpc="+">+</button></div></div>
        <button type="button" class="pill-btn" data-xpc="override"${cap.enabled ? '' : ' disabled'}>${cap.override ? '↩︎ Følg grænsen igen' : '⚡ Lad nu uanset pris'}</button>
      </div>
      ${cap.enabled ? `<div class="xp-cap-st${over && !cap.override ? ' over' : ''}"><i></i><span>${st}</span></div>` : ''}
      ${cap.enabled && needHome ? `<div class="xp-smart-home"><span>Grænsen gælder kun hjemme, så Enode skal vide, hvor I bor.</span>
          <button type="button" class="pill-btn" data-xps="home"${(v.location || {}).latitude == null || busy ? ' disabled' : ''}>📍 Bilen holder hjemme nu: gem som Hjem</button></div>` : ''}
      ${cap.enabled ? guardTxt : ''}
    </div>`;
  }
  /* ---------- Forventet opladet: ladeeffekt lært fra Halo25 (Homey Insights) + kommende priser + prisgrænsen ---------- */
  const RATE_KEY = 'bronimo.xpeng.rate';
  const EFF = 0.9; // AC-tab: ca. 10 % af strømmen fra laderen når ikke batteriet
  let rate = { kw: 6.6, src: 'standard', at: 0 };
  try { rate = { ...rate, ...JSON.parse(localStorage.getItem(RATE_KEY) || '{}') }; } catch { /* ignorer */ }
  async function learnRate() {
    if (Date.now() - rate.at < 6 * 3600000 || !window.Homey || !window.Dash.homeyCfg) return;
    const cfg = window.Dash.homeyCfg(); if (!cfg || !cfg.token) return;
    try {
      const devs = window.Dash.homeyDevices && window.Dash.homeyDevices() || await window.Homey.getDevices(cfg);
      const halo = Object.values(devs || {}).find((d) => d.capabilitiesObj && d.capabilitiesObj.measure_halo);
      if (!halo) return;
      const r = await window.Homey.getInsights(cfg, halo.id, 'measure_halo', 'last31Days');
      const vals = ((r && r.values) || []).map((p) => Number(p && p.v)).filter((v) => v > 1);
      if (!vals.length) return;
      // Typisk fuld ladeeffekt: medianen af perioderne, hvor laderen kørte næsten fuldt
      const top = Math.max(...vals); const full = vals.filter((v) => v >= top * 0.8).sort((a, b) => a - b);
      rate = { kw: full[Math.floor(full.length / 2)], src: 'Halo25, sidste 31 dage', at: Date.now() };
      localStorage.setItem(RATE_KEY, JSON.stringify(rate));
      render();
    } catch { /* behold sidst kendte */ }
  }
  // Ladeplan: gå frem kvarter for kvarter, spring kvarterer over grænsen over, til batteriet når ladegrænsen.
  function chargePlan(v) {
    const cs = v.chargeState || {};
    const pct = cs.batteryLevel; const target = cs.chargeLimit || 100; const capKwh = cs.batteryCapacity || 75.8;
    if (pct == null || pct >= target) return null;
    const plugged = !!cs.isPluggedIn; // ikke sat i: "hvis du sætter i nu"
    const live = cs.isCharging && cs.chargeRate > 0.5 ? cs.chargeRate : null;
    const kw = live || rate.kw;
    const need = ((target - pct) / 100) * capKwh / EFF;
    const E = window.Energy; const fut = E && E.upcoming ? E.upcoming() : [];
    const now = Date.now();
    const useCap = cap.enabled && !cap.override;
    let got = 0, krs = 0, mins = 0, end = null; const plan = [];
    for (const p of fut) {
      if (useCap && p.v > cap.limit) continue;
      const from = Math.max(now, p.t.getTime()); const to = p.t.getTime() + p.mins * 60000;
      let h = (to - from) / 3600000; if (h <= 0) continue;
      const left = need - got; if (kw * h > left) h = left / kw;
      got += kw * h; krs += kw * h * p.v; mins += h * 60;
      end = new Date(from + h * 3600000);
      const last = plan[plan.length - 1];
      if (last && last.to.getTime() === from) last.to = end; else plan.push({ from: new Date(from), to: end });
      if (got >= need - 1e-6) break;
    }
    const done = got >= need - 1e-6;
    // Idé 2: batteriet ved "klar kl." (smart opladnings tidspunkt, ellers 07:00), næste gang klokken bliver det
    const pol = v.smartChargingPolicy || {};
    const dl = pol.deadline ? String(pol.deadline).slice(0, 5) : '07:00';
    const due = new Date(); const [dh, dm] = dl.split(':').map(Number); due.setHours(dh, dm, 0, 0); if (due.getTime() <= now) due.setDate(due.getDate() + 1);
    const kwhBy = plan.reduce((a, b) => a + Math.max(0, Math.min(b.to.getTime(), due.getTime()) - b.from.getTime()) / 3600000 * kw, 0);
    const known = fut.length && fut[fut.length - 1].t.getTime() + fut[fut.length - 1].mins * 60000 >= due.getTime();
    const atDue = { time: dl, pct: Math.min(target, pct + (kwhBy * EFF / capKwh) * 100), known: known || done };
    // Idé 4: med smart opladning slået til viser vi Enodes egen plan i stedet for vores
    const sp = plugged && pol.isEnabled && smart.status && smart.status.plan;
    if (sp) {
      const slots = enodeSlots(sp);
      const fin = sp.estimatedFinishAt ? new Date(sp.estimatedFinishAt) : slots.length ? slots[slots.length - 1].to : null;
      const sKrs = slots.reduce((a, b) => { let k = 0; fut.forEach((p) => { const o = Math.min(b.to, p.t.getTime() + p.mins * 60000) - Math.max(b.from, p.t.getTime()); if (o > 0) k += o / 3600000 * kw * p.v; }); return a + k; }, 0);
      const sMins = slots.reduce((a, b) => a + (b.to - b.from) / 60000, 0);
      const sKwhBy = slots.reduce((a, b) => a + Math.max(0, Math.min(b.to.getTime(), due.getTime()) - b.from.getTime()) / 3600000 * kw, 0);
      return { enode: true, done: !!fin, end: fin, kw, live: !!live, need, got: need, krs: slots.length ? sKrs : null, mins: sMins || null, target, pctAt: target, plan: slots,
        atDue: { time: dl, pct: slots.length ? Math.min(target, pct + (sKwhBy * EFF / capKwh) * 100) : fin && fin <= due ? target : null, known: true } };
    }
    return { plugged, atDue, done, end, kw, live: !!live, need, got, krs, mins, target, pctAt: Math.min(target, pct + (got * EFF / capKwh) * 100), plan, lastKnown: fut.length ? new Date(fut[fut.length - 1].t.getTime() + fut[fut.length - 1].mins * 60000) : null };
  }
  // Enodes plan kan indeholde ladeperioder; feltnavnene varierer, så vi leder efter lister med start/slut
  function enodeSlots(plan) {
    const out = [];
    const walk = (o, depth) => {
      if (!o || typeof o !== 'object' || depth > 3) return;
      if (Array.isArray(o)) { o.forEach((x) => walk(x, depth + 1)); return; }
      const a = o.startTime || o.startAt || o.start || o.from; const b = o.endTime || o.endAt || o.end || o.to;
      if (a && b && !isNaN(new Date(a)) && !isNaN(new Date(b)) && (o.shouldCharge !== false)) { out.push({ from: new Date(a), to: new Date(b) }); return; }
      Object.values(o).forEach((x) => walk(x, depth + 1));
    };
    walk(plan, 0);
    return out.filter((x) => x.to > Date.now()).sort((x, y) => x.from - y.from);
  }
  const whenTxt = (d) => `${new Date(d).toDateString() === new Date().toDateString() ? 'i dag' : new Date(d).toLocaleDateString(LOCALE, { weekday: 'short' })} kl. ${clock(d)}`;
  function etaHtml(v) {
    const pl = chargePlan(v);
    if (!pl) return '';
    const due = pl.atDue && pl.atDue.pct != null && pl.atDue.known ? `<div class="xp-eta-due"><span>Kl. ${esc(pl.atDue.time.replace(':', '.'))}</span><b>ca. ${fmt(pl.atDue.pct)} %</b>${pl.atDue.pct < pl.target - 0.5 ? '<small>ikke helt opladet</small>' : '<small>klar ✓</small>'}</div>` : '';
    if (pl.enode) return `<div class="xp-eta"><i>🔋</i><span>Forventet opladet (${fmt(pl.target)} %) · Enodes plan</span>
      <b>${pl.end ? whenTxt(pl.end) : 'Enode planlægger…'}</b>
      <small>${pl.mins ? `<em>${dur(pl.mins)} opladning${pl.krs != null ? ` · ca. ${fmt(pl.krs)} kr` : ''}</em> · ` : ''}smart opladning vælger de billigste timer${cap.enabled && !cap.override ? `, grænsen ${krf(cap.limit)} kr gælder stadig` : ''}</small>${due}</div>`;
    const sub = `regnet med ${fmt(pl.kw, 1)} kW (${pl.live ? 'lige nu' : esc(rate.src)})${cap.enabled && !cap.override ? ` og pauser over ${krf(cap.limit)} kr` : ''}`;
    const head = pl.plugged ? 'Forventet opladet' : 'Sætter du i nu: opladet';
    if (!pl.done) return `<div class="xp-eta${pl.plugged ? '' : ' ifnow'}"><i>🔋</i><span>${head}</span>
      <b>${pl.got > 0 ? `ca. ${fmt(pl.pctAt)} % ${pl.lastKnown ? whenTxt(pl.lastKnown) : ''}` : 'Ikke inden for de kendte priser'}</b>
      <small>Priserne under grænsen rækker ikke til ${fmt(pl.target)} %. Morgendagens priser kommer ved 13-tiden. ${sub}</small>${due}</div>`;
    return `<div class="xp-eta${pl.plugged ? '' : ' ifnow'}"><i>🔋</i><span>${head} (${fmt(pl.target)} %)</span>
      <b>${whenTxt(pl.end)}</b>
      <small><em>${dur(pl.mins)} opladning · ca. ${fmt(pl.need, 0)} kWh · ca. ${fmt(pl.krs)} kr</em> · ${sub}</small>${due}</div>`;
  }
  /* ---------- 📊 Ladestatistik (popup): Halo25's måler i Homey × timepriser ----------
     Homey gemmer meter_halo pr. time de sidste 7 dage og pr. 6 timer længere tilbage. Vi tager stigningerne
     (fald og urealistiske hop springes over), ganger med timeprisen og sammenligner med døgnets gennemsnitspris. */
  const STAT_RES = { d7: 'last7Days', d30: 'last31Days', year: 'thisYear' };
  const STAT_TXT = { d7: '7 dage', d30: '30 dage', year: 'I år' };
  let statTab = 'd30'; const statCache = {};
  const haloDev = async () => {
    const cfg = window.Dash.homeyCfg && window.Dash.homeyCfg();
    if (!cfg || !cfg.token || !window.Homey) return null;
    const devs = (window.Dash.homeyDevices && window.Dash.homeyDevices()) || await window.Homey.getDevices(cfg);
    return Object.values(devs || {}).find((d) => d.capabilitiesObj && d.capabilitiesObj.meter_halo) || null;
  };
  async function statData(tab) {
    if (statCache[tab] && Date.now() - statCache[tab].at < 15 * 60000) return statCache[tab];
    const halo = await haloDev();
    if (!halo) throw new Error('Halo25 blev ikke fundet i Homey. Statistikken kræver, at Homey er forbundet.');
    const r = await window.Homey.getInsights(window.Dash.homeyCfg(), halo.id, 'meter_halo', STAT_RES[tab]);
    const pts = ((r && r.values) || []).filter((p) => p && p.v != null).map((p) => ({ t: new Date(p.t), v: Number(p.v) })).sort((a, b) => a.t - b.t);
    const buckets = [];
    for (let i = 1; i < pts.length; i++) {
      const d = pts[i].v - pts[i - 1].v; const hrs = (pts[i].t - pts[i - 1].t) / 3600000;
      if (!(d > 0.05) || d > hrs * 12 || hrs <= 0) continue; // fald (måler nulstillet) og hop over 12 kW springes over
      buckets.push({ from: pts[i - 1].t, to: pts[i].t, kwh: d, hrs });
    }
    // Pris: gennemsnit af timerne i perioden; døgnets gennemsnit til "sparet"
    const dayCache = {};
    const day = async (t) => { const k = t.toDateString(); if (!(k in dayCache)) dayCache[k] = await window.Energy.dayPrices(new Date(t.getFullYear(), t.getMonth(), t.getDate(), 12)); return dayCache[k]; };
    let kr = 0, ref = 0, priced = 0;
    for (const b of buckets) {
      const ps = []; const avgs = [];
      for (let h = new Date(b.from); h < b.to; h = new Date(h.getTime() + 3600000)) {
        const dp = await day(h); if (!dp) continue;
        if (dp[h.getHours()] != null) ps.push(dp[h.getHours()]);
        const ok = dp.filter((x) => x != null); if (ok.length) avgs.push(ok.reduce((a, x) => a + x, 0) / ok.length);
      }
      if (ps.length) { b.price = ps.reduce((a, x) => a + x, 0) / ps.length; b.ref = avgs.reduce((a, x) => a + x, 0) / avgs.length; kr += b.kwh * b.price; ref += b.kwh * b.ref; priced += b.kwh; }
    }
    const kwh = buckets.reduce((a, b) => a + b.kwh, 0);
    // Opladninger = sammenhængende perioder med strøm
    let sessions = 0; buckets.forEach((b, i) => { if (!i || buckets[i - 1].to.getTime() !== b.from.getTime()) sessions++; });
    // Fordeling: pr. måned (I år) eller pr. dag; og pr. tidspunkt på døgnet (time for time eller 6-timers blokke)
    const per = new Map();
    buckets.forEach((b) => {
      const k = tab === 'year' ? `${b.from.getFullYear()}-${b.from.getMonth()}` : b.from.toDateString();
      const e = per.get(k) || { t: b.from, kwh: 0, kr: 0, pk: 0 }; e.kwh += b.kwh; if (b.price != null) { e.kr += b.kwh * b.price; e.pk += b.kwh; } per.set(k, e);
    });
    const step = buckets.length ? Math.round(buckets[0].hrs) || 1 : 1;
    const hod = new Map();
    buckets.forEach((b) => { const h = b.from.getHours(); hod.set(h, (hod.get(h) || 0) + b.kwh); });
    const out = { at: Date.now(), kwh, kr: priced ? kr * kwh / priced : null, avg: priced ? kr / priced : null, saved: priced ? (ref - kr) * kwh / priced : null, sessions, per: [...per.values()], hod: [...hod.entries()].sort((a, b) => a[0] - b[0]), step, partial: priced < kwh * 0.95 };
    statCache[tab] = out;
    return out;
  }
  function statBars(items, W, H) {
    const max = Math.max(...items.map((x) => x.v), 0.1), padL = 46, padB = 26, padT = 8, bw = (W - padL) / Math.max(1, items.length);
    let s = `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img">`;
    [0, max / 2, max].forEach((t) => { const y = padT + (H - padT - padB) * (1 - t / max); s += `<line x1="${padL}" x2="${W}" y1="${y}" y2="${y}" class="grid"/><text x="${padL - 6}" y="${y + 4}" class="axis" text-anchor="end">${fmt(t)}</text>`; });
    items.forEach((x, i) => {
      const h = (H - padT - padB) * x.v / max;
      s += `<g><rect x="${padL + i * bw + 2}" y="${H - padB - h}" width="${Math.max(2, bw - 4)}" height="${Math.max(1, h)}" rx="4" fill="${x.c}"/><title>${esc(x.tip)}</title></g>`;
      if (x.l) s += `<text x="${padL + i * bw + bw / 2}" y="${H - 8}" class="axis" text-anchor="middle">${esc(x.l)}</text>`;
    });
    return s + '</svg>';
  }
  const priceCol = (v, lo, hi) => { const C = ['#7cc9a1', '#b4d483', '#efcf77', '#f3b07f', '#ea9290']; if (v == null) return '#a9c5f5'; const f = hi > lo ? Math.min(1, Math.max(0, (v - lo) / (hi - lo))) : 0; return C[Math.round(f * 4)]; };
  async function guardLog(days) {
    const since = new Date(Date.now() - days * 86400000).toISOString();
    const { data } = await window.sb.from('xpeng_guard_log').select('at, action, price').gte('at', since).order('at');
    const rows = data || []; let pauses = 0, hrs = 0, start = null, sum = 0, n = 0;
    rows.forEach((r) => { if (r.action === 'STOP') { pauses++; start = new Date(r.at); if (r.price != null) { sum += Number(r.price); n++; } } else if (r.action === 'START' && start) { hrs += (new Date(r.at) - start) / 3600000; start = null; } });
    if (start) hrs += (Date.now() - start) / 3600000;
    return { pauses, hrs, avoided: n ? sum / n : null };
  }
  async function openStats(tab = statTab) {
    statTab = tab;
    const tabs = `<div class="seg pd-tabs">${Object.keys(STAT_RES).map((k) => `<button type="button" class="seg-btn${k === tab ? ' active' : ''}" data-xpstat="${k}">${STAT_TXT[k]}</button>`).join('')}</div>`;
    window.Dash.detail('📊 Ladestatistik', `${tabs}<div class="cal-empty">Henter Halo25's måler og timepriser…</div>`);
    let d, g;
    try { [d, g] = await Promise.all([statData(tab), guardLog(tab === 'd7' ? 7 : tab === 'd30' ? 31 : 366).catch(() => null)]); }
    catch (e) { if (statTab === tab) window.Dash.detail('📊 Ladestatistik', `${tabs}<div class="cal-empty">${esc(e.message)}</div>`); return; }
    if (statTab !== tab || !document.getElementById('detail').open) return;
    const card = (l, v, sub, c) => `<div class="pd-card"><span>${l}</span><b${c ? ` style="color:${c}"` : ''}>${v}</b><small>${sub}</small></div>`;
    const prices = d.per.map((x) => (x.pk ? x.kr / x.pk : null)).filter((x) => x != null).sort((a, b) => a - b);
    const lo = prices[0] || 0, hi = prices[prices.length - 1] || 1;
    const perItems = tab === 'year'
      ? Array.from({ length: 12 }, (_, m) => { const e = d.per.find((x) => x.t.getMonth() === m); const p = e && e.pk ? e.kr / e.pk : null; return { v: e ? e.kwh : 0, c: priceCol(p, lo, hi), l: new Date(2026, m, 1).toLocaleDateString(LOCALE, { month: 'short' }).replace('.', ''), tip: `${fmt(e ? e.kwh : 0)} kWh${p != null ? ` · ${fmt(p, 2)} kr/kWh` : ''}` }; })
      : (() => { const n = tab === 'd7' ? 7 : 31; const t0 = new Date(); t0.setHours(0, 0, 0, 0); return Array.from({ length: n }, (_, i) => { const t = new Date(t0.getTime() - (n - 1 - i) * 86400000); const e = d.per.find((x) => x.t.toDateString() === t.toDateString()); const p = e && e.pk ? e.kr / e.pk : null; return { v: e ? e.kwh : 0, c: priceCol(p, lo, hi), l: n === 7 || t.getDay() === 1 ? t.toLocaleDateString(LOCALE, n === 7 ? { weekday: 'short' } : { day: 'numeric', month: 'short' }) : '', tip: `${t.toLocaleDateString(LOCALE, { weekday: 'short', day: 'numeric', month: 'short' })}: ${fmt(e ? e.kwh : 0, 1)} kWh${p != null ? ` · ${fmt(p, 2)} kr/kWh` : ''}` }; }); })();
    const hodItems = d.step <= 1
      ? Array.from({ length: 24 }, (_, h) => { const v = (d.hod.find((x) => x[0] === h) || [0, 0])[1]; return { v, c: h < 6 ? '#7cc9a1' : h < 17 ? '#efcf77' : '#f3b07f', l: h % 3 === 0 ? String(h).padStart(2, '0') : '', tip: `kl. ${String(h).padStart(2, '0')}: ${fmt(v, 1)} kWh` }; })
      : (() => { const s0 = d.hod.length ? d.hod[0][0] % d.step : 0; return Array.from({ length: Math.round(24 / d.step) }, (_, i) => { const h = s0 + i * d.step; return [h, (d.hod.find((x) => x[0] === h) || [0, 0])[1]]; }); })().map(([h, v]) => ({ v, c: h < 6 ? '#7cc9a1' : h < 17 ? '#efcf77' : '#f3b07f', l: `${String(h).padStart(2, '0')}–${String((h + d.step) % 24).padStart(2, '0')}`, tip: `kl. ${String(h).padStart(2, '0')}–${String((h + d.step) % 24).padStart(2, '0')}: ${fmt(v)} kWh` }));
    const sess = (hist.sessions || []).slice(0, 6);
    const sessRows = [];
    for (const x of sess) {
      let p = null; const ps = [];
      for (let h = new Date(x.from); h < new Date(x.to || x.from); h = new Date(h.getTime() + 3600000)) { const dp = await window.Energy.dayPrices(h); if (dp && dp[h.getHours()] != null) ps.push(dp[h.getHours()]); }
      if (!ps.length) { const h = new Date(x.from); const dp = await window.Energy.dayPrices(h); if (dp && dp[h.getHours()] != null) ps.push(dp[h.getHours()]); }
      if (ps.length) p = ps.reduce((a, b) => a + b, 0) / ps.length;
      sessRows.push(`<tr><td>${esc(dayTxt(x.from, { weekday: 'short', day: 'numeric', month: 'short' }))}</td><td>${clock(x.from)}–${x.to ? clock(x.to) : ''}</td><td>${fmt(x.kwhSum, 1)}</td><td>${p != null ? fmt(x.kwhSum * p) : '–'}</td><td>${p != null ? fmt(p, 2) : '–'}</td></tr>`);
    }
    if (statTab !== tab || !document.getElementById('detail').open) return;
    const body = `${tabs}<div class="pd-cards">
        ${card('Ladet', `${fmt(d.kwh)} kWh`, `ca. ${fmt(d.kwh * EFF / 0.2)} km kørsel`)}
        ${card('Betalt ca.', d.kr != null ? `${fmt(d.kr)} kr` : '–', d.partial ? 'nogle timer mangler pris' : 'Halo25-måler × timepris')}
        ${card('Gns. pris', d.avg != null ? `${fmt(d.avg, 2)} kr` : '–', 'pr. kWh, inkl. tillæg', 'var(--green)')}
        ${card(d.saved != null && d.saved < 0 ? 'Dyrere ca.' : 'Sparet ca.', d.saved != null ? `${fmt(Math.abs(d.saved))} kr` : '–', 'ift. døgnets gennemsnitspris', d.saved > 0 ? 'var(--green)' : d.saved < 0 ? 'var(--red)' : '')}
        ${card('Opladninger', fmt(d.sessions), `${d.sessions ? `ca. ${fmt(d.kwh / d.sessions)} kWh pr. gang · ` : ''}typisk ${fmt(rate.kw, 1)} kW`)}
      </div>
      <div class="st-two">
        <div><div class="pd-grid-head"><span>kWh pr. ${tab === 'year' ? 'måned' : 'dag'} · farve = gns. pris</span></div>${statBars(perItems, 1000, 260)}</div>
        <div><div class="pd-grid-head"><span>Hvornår lader vi? kWh ${d.step <= 1 ? 'pr. time på døgnet' : `i ${d.step}-timers blokke (Homey gemmer ikke finere så langt tilbage)`}</span></div>${statBars(hodItems, 1000, 260)}</div>
      </div>
      <div class="st-two">
        <div class="st-guard"><b>🛡️ Prisvagten</b>${g ? `<span><b>${fmt(g.pauses)} ${g.pauses === 1 ? 'pause' : 'pauser'}</b> · ${fmt(g.hrs, 1)} timer på pause${g.avoided != null ? ` · undgik i gns. ${fmt(g.avoided, 2)} kr/kWh` : ''}</span>` : '<span>Ingen data endnu</span>'}<small>Tælles fra 12. dec. Hver gang vagten stopper eller starter opladningen, bliver det gemt.</small></div>
        <div><div class="pd-grid-head"><span>Seneste opladninger (Enode)</span></div>
          ${sessRows.length ? `<table class="st-tab"><thead><tr><th>Dag</th><th>Tid</th><th>kWh</th><th>kr</th><th>kr/kWh</th></tr></thead><tbody>${sessRows.join('')}</tbody></table>` : '<div class="cal-empty">Ingen opladninger de sidste 30 dage</div>'}</div>
      </div>
      <div class="dt-sub">Fra Halo25's måler i Homey og timepriser fra Homey Energi/Energinet. "Sparet" sammenligner med, hvad samme kWh ville have kostet til døgnets gennemsnitspris.</div>`;
    window.Dash.detail('📊 Ladestatistik', body);
  }
  document.addEventListener('click', (e) => { const b = e.target.closest('[data-xpstat]'); if (b) openStats(b.dataset.xpstat); });
  function priceHtml(v) {
    const pl = v ? chargePlan(v) : null;
    const E = window.Energy;
    const body = E && E.upcomingHtml ? E.upcomingHtml({ limit: cap.enabled ? cap.limit : null, plan: pl ? pl.plan : [] }) : '<div class="cal-empty">Strømprisen er ikke klar.</div>';
    return `<section class="ins-tile xp-price" data-more="prices">
      <div class="ins-head"><h3>⚡ Strømpris de kommende timer</h3><span class="ins-r">${pl && pl.plan.length ? '<b style="color:var(--accent-fill)">▬</b> forventet opladning · ' : ''}${cap.enabled ? 'grå = over grænsen · ' : ''}tryk for alle priser ›</span></div>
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

  // Halo25's øjeblikkelige effekt fra Homey (slukket lader tæller ikke: measure_halo bliver hængende)
  function haloNow() {
    const devs = window.Dash.homeyDevices && window.Dash.homeyDevices();
    const d = Object.values(devs || {}).find((x) => x.capabilitiesObj && x.capabilitiesObj.measure_halo);
    if (!d) return null;
    const c = d.capabilitiesObj; const on = !(c.onoff && c.onoff.value === false);
    const kw = Number(c.measure_halo.value) || 0;
    return { on, kw, charging: on && kw > 0.5 };
  }
  let haloWas = null;
  window.addEventListener('homey-updated', () => {
    const h = haloNow(); const k = h ? `${h.charging}` : '';
    if (k !== haloWas) { haloWas = k; if (visible() && car()) render(); }
  });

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
    const hl = haloNow(); // Halo25 i Homey: hurtigere end Enode
    const charging = pendingCharge ? pendingCharge.start : !!cs.isCharging || !!(hl && hl.charging);
    const kwNow = cs.isCharging && cs.chargeRate > 0.5 ? cs.chargeRate : hl && hl.charging ? hl.kw : null;
    const plugged = !!cs.isPluggedIn || charging;
    const full = !!cs.isFullyCharged;
    const name = [info.brand && info.brand.toUpperCase(), info.model].filter(Boolean).join(' ') || 'Bilen';
    let chip; let chipCls;
    if (v.isReachable === false) { chip = 'Offline'; chipCls = 'off'; }
    else if (charging) { chip = `Lader${kwNow ? ` · ${fmt(kwNow, 1)} kW` : ''}`; chipCls = 'charge'; }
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
      : cap.enabled && !cap.override ? '' // prisgrænsen styrer: brug "Lad nu uanset pris"
        : `<button type="button" class="xp-btn" data-xp="start"${plugged && !full && canStart && !busy ? '' : ' disabled'}>${BOLT} Start opladning</button>`;

    pane.innerHTML = `<div class="xp-grid">
      <section class="xp-hero st-${chipCls}">
        <div class="xp-stars" aria-hidden="true"></div>
        <div class="xp-top">
          <div class="xp-range"><b>${range != null ? fmt(range) : '–'}</b><span><small>${esc(name)}</small>km</span></div>
          ${battHtml(pct, limit, charging)}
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
            ${charging && kwNow ? `<span>⚡ ${fmt(kwNow, 1)} kW lige nu</span>` : ''}
            ${pendingCharge ? '<span class="xp-wait">Venter på bilen…</span>' : ''}
          </div>
        </div>
        ${etaHtml(v)}
        ${btn}
        ${capHtml(v)}
        ${smartHtml(v)}
        ${state.error ? `<div class="settings-status err">${esc(state.error)}</div>` : ''}
      </section>
      ${priceHtml(v)}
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
      if (v && v.userId && visible()) { loadHistory(v); loadSmart(v); }
    } catch (e) {
      state.error = e.message; if (state.configured == null) state.configured = true;
    }
    if (visible()) render();
    document.dispatchEvent(new Event('xpeng-updated'));
  }
  // Kort status til bil-linjen på Hjem og i Planlæg: { pct, range, charging, plugged, fullAt, limit } eller null
  function status() {
    const v = car(); if (!v || !v.chargeState) return null;
    const cs = v.chargeState; const hl = haloNow();
    const charging = !!cs.isCharging || !!(hl && hl.charging);
    const fullAt = charging && cs.chargeTimeRemaining ? new Date(Date.now() + cs.chargeTimeRemaining * 60000) : null;
    return { pct: cs.batteryLevel, range: cs.range, charging, plugged: !!cs.isPluggedIn || charging, fullAt, limit: cs.chargeLimit, at: state.at };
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
  pane.addEventListener('click', (e) => { if (e.target.closest('[data-xp="stats"]')) openStats(); });
  // Tryk på grænsen: skriv en pris (skærmtastaturet kommer frem i dialogen) eller vælg en af de faste
  function editCap() {
    const chips = [1, 1.5, 2, 2.5, 3].map((v) => `<button type="button" class="pill-btn${Math.abs(v - cap.limit) < 0.001 ? ' active' : ''}" data-xpcset="${v}">${krf(v)}</button>`).join('');
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', ',', '0', '⌫'].map((k) => `<button type="button" class="xp-np-k${k === '⌫' ? ' del' : ''}" data-xpnp="${k}">${k}</button>`).join('');
    window.Dash.detail('🛡️ Prisgrænse', `<form class="xp-cap-edit" id="xpCapForm">
      <span class="xp-cap-lbl">Højeste pris inkl. tillæg</span>
      <div class="xp-cap-in"><input id="xpCapInput" type="text" inputmode="none" data-nokb autocomplete="off" maxlength="5" value="${krf(cap.limit)}"><span>kr/kWh</span></div>
      <div class="xp-cap-chips">${chips}</div>
      <div class="xp-np">${keys}</div>
      <div class="xp-cap-err" id="xpCapErr"></div>
      <button type="submit" class="xp-btn">Gem grænse</button>
    </form>`);
    const dlg = document.getElementById('detail'); dlg.classList.add('xp-narrow');
    dlg.addEventListener('close', () => dlg.classList.remove('xp-narrow'), { once: true });
    fresh = true;
  }
  // Taltastatur: kun tal og ét komma, højst 2 decimaler. Første tryk erstatter den gamle værdi.
  let fresh = true;
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-xpnp]'); if (!b) return;
    const i = document.getElementById('xpCapInput'); if (!i) return;
    const k = b.dataset.xpnp; let v = fresh ? '' : i.value; fresh = false;
    if (k === '⌫') v = v.slice(0, -1);
    else if (k === ',') { if (!v.includes(',')) v = (v || '0') + ','; }
    else if (!(v.includes(',') && v.split(',')[1].length >= 2) && v.length < 5) v = v === '0' ? k : v + k;
    i.value = v; document.getElementById('xpCapErr').textContent = '';
  });
  document.addEventListener('input', (e) => { if (e.target.id === 'xpCapInput') { fresh = false; e.target.value = e.target.value.replace('.', ',').replace(/[^\d,]/g, '').replace(/,(?=.*,)/g, ''); } });
  document.addEventListener('click', (e) => { const b = e.target.closest('[data-xpcset]'); if (b) { const i = document.getElementById('xpCapInput'); if (i) { i.value = krf(Number(b.dataset.xpcset)); fresh = true; } } });
  document.addEventListener('submit', (e) => {
    if (e.target.id !== 'xpCapForm') return;
    e.preventDefault();
    const v = Number(String(document.getElementById('xpCapInput').value).replace(/\s|kr/gi, '').replace(',', '.'));
    if (!isFinite(v) || v < 0.1 || v > 19.99) { document.getElementById('xpCapErr').textContent = 'Skriv en pris mellem 0,10 og 19,99 kr, fx 1,85'; return; }
    cap.limit = Math.round(v * 100) / 100;
    document.getElementById('detail').close();
    saveCap(true);
  });
  pane.addEventListener('click', (e) => {
    const b = e.target.closest('[data-xpc]');
    if (!b || b.tagName === 'INPUT') return;
    const k = b.dataset.xpc;
    if (k === '-') cap.limit = Math.max(0.1, Math.round((cap.limit - 0.25) * 100) / 100);
    if (k === '+') cap.limit = Math.min(19.99, Math.round((cap.limit + 0.25) * 100) / 100);
    if (k === 'edit') { editCap(); return; }
    if (k === 'override') cap.override = !cap.override;
    saveCap(k === 'override');
  });
  pane.addEventListener('change', (e) => { if (e.target.matches('[data-xpc="toggle"]')) { cap.enabled = e.target.checked; if (!cap.enabled) cap.override = false; saveCap(true); } });
  document.addEventListener('energy-prices', () => { if (visible()) render(); });
  learnRate();
  function show() { learnRate(); if (Date.now() - state.at > 60000) load(); else render(); }
  setInterval(() => { if (visible()) load(); }, 2 * 60000);
  // Bil-linjen viser batteriet hele tiden: hent i baggrunden hvert 10. min, når fanen ikke er åben
  setInterval(() => { if (!visible() && !document.hidden && window.Auth && window.Auth.user) load(); }, 10 * 60000);
  if (window.Auth) window.Auth.onReady(() => { if (!state.at) load(); });
  window.addEventListener('homey-updated', () => { const h = haloNow(); const k = h ? `${h.charging}` : ''; if (k !== haloBg) { haloBg = k; document.dispatchEvent(new Event('xpeng-updated')); } });
  let haloBg = null;
  document.addEventListener('visibilitychange', () => { if (visible()) show(); });
  window.Xpeng = { show, carSvg: CAR_SVG, status };
  if (visible()) show();
})();
