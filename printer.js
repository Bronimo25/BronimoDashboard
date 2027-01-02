// Siden 🖨️ 3D-print (Runes ønske 2. jan 2027): Bambu Lab X1C med AMS, kamera, 3D-model, pris pr. print og printønsker.
// Pi-tjenesten pi/bambu-sync læser printeren og skriver til bambu_data, bambu_prints og bambu_images. Kun lyset kan styres:
// pause, stop og temperatur kræver Bambus godkendelse, så det bliver i Bambu Handy.
(() => {
  'use strict';
  const { $, esc, LOCALE } = window.Dash;
  const pane = $('#printerPane');
  if (!pane) return; // ældre index.html i cachen
  const Art = window.PrinterArt;

  let data = {};        // rækkerne i bambu_data: status, temps, settings
  let stamp = 0;        // hvornår status sidst blev skrevet
  let prints = [];      // nyeste først
  let rolls = [];
  let wishes = [];
  const images = new Map(); // print-id -> { cover, photo, model }
  let loaded = false; let ready = false; let shown = false; let error = '';
  let lightWish = null; // { on, until } fra trykket på lyset, til printeren har svaret

  /* ---------- Tekst og tal ---------- */
  const HOUR = 3600000;
  const STALE = 4 * 60000; // Pi'en skriver mindst hvert minut
  const WATT = 120;        // gæt på printerens gennemsnit, kan rettes under "Alle print og priser"
  const nf = (n, d = 2) => Number(n).toLocaleString(LOCALE, { minimumFractionDigits: d, maximumFractionDigits: d });
  const kr = (n) => `${nf(n)} kr`;
  const deg = (n) => (n == null ? '–' : `${Math.round(n)}°`);
  const clock = (t) => new Date(t).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
  const dur = (min) => { const m = Math.max(0, Math.round(min)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} t${m % 60 ? ` ${m % 60} min` : ''}`; };
  const dayOf = (t) => {
    const d = new Date(t); const now = new Date(); const y = new Date(now); y.setDate(y.getDate() - 1);
    if (d.toDateString() === now.toDateString()) return 'i dag';
    if (d.toDateString() === y.toDateString()) return 'i går';
    return d.toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
  };
  const when = (t) => `${dayOf(t)} kl. ${clock(t)}`;
  const minutes = (p) => (Date.parse(p.ended_at || new Date()) - Date.parse(p.started_at)) / 60000;

  const STAGES = { 1: 'Måler pladen op', 2: 'Varmer pladen', 3: 'Måler vibrationer', 4: 'Skifter filament', 5: 'På pause', 6: 'Mangler filament', 7: 'Varmer dysen', 8: 'Kalibrerer filamentet',
    9: 'Scanner pladen', 10: 'Tjekker første lag', 11: 'Genkender pladen', 12: 'Kalibrerer lidar', 13: 'Finder hjem', 14: 'Renser dysen', 15: 'Tjekker dysens temperatur', 16: 'Sat på pause',
    17: 'Pause: frontdækslet er faldet af', 18: 'Kalibrerer lidar', 19: 'Kalibrerer flow', 20: 'Pause: fejl på dysens temperatur', 21: 'Pause: fejl på pladens temperatur',
    22: 'Tager filament ud', 23: 'Pause: sprang et skridt over', 24: 'Sætter filament i', 25: 'Kalibrerer motorer', 26: 'Pause: AMS mistede forbindelsen', 27: 'Pause: blæseren kører for langsomt',
    28: 'Pause: fejl på kammerets temperatur', 29: 'Køler kammeret', 30: 'Pause fra printfilen', 34: 'Pause: fejl i første lag', 35: 'Pause: dysen er stoppet' };
  const SPEEDS = { 1: 'Lydløs', 2: 'Standard', 3: 'Sport', 4: 'Ludicrous' };
  const STATES = { IDLE: 'Klar', PREPARE: 'Gør klar', SLICING: 'Gør klar', RUNNING: 'Printer', PAUSE: 'På pause', FINISH: 'Færdig', FAILED: 'Stoppet' };
  const busy = (s) => ['RUNNING', 'PAUSE', 'PREPARE', 'SLICING'].includes(s.state);
  function stateText(s) {
    if (['RUNNING', 'PREPARE', 'PAUSE'].includes(s.state) && STAGES[s.stage]) return STAGES[s.stage];
    return STATES[s.state] || 'Ukendt';
  }

  // Farvens navn på dansk, så en rulle kan hedde "PLA grøn"
  function colorName(hex) {
    const n = parseInt(hex.slice(1), 16); const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map((v) => v / 255);
    const max = Math.max(r, g, b); const min = Math.min(r, g, b); const d = max - min; const l = (max + min) / 2;
    if (max < 0.2) return 'sort';
    if (d < 0.1) return l > 0.88 ? 'hvid' : l < 0.25 ? 'sort' : 'grå';
    const h = 60 * (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4);
    if (h < 45 && h >= 12 && l < 0.4) return 'brun';
    return h < 12 || h >= 345 ? (l > 0.75 ? 'lyserød' : 'rød') : h < 42 ? 'orange' : h < 70 ? 'gul' : h < 165 ? 'grøn' : h < 195 ? 'turkis' : h < 255 ? 'blå' : h < 290 ? 'lilla' : l > 0.7 ? 'lyserød' : 'pink';
  }

  /* ---------- Pris ---------- */
  const base = (t) => String(t || '').trim().toUpperCase().split(/\s+/)[0];
  const rgb = (c) => { const n = parseInt(String(c).slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
  // Rullen med samme materiale og den nærmeste farve. Er to ens, vinder den nyeste.
  function rollFor(list, f) {
    let best = null; let far = Infinity;
    list.filter((r) => base(r.type) === base(f.type)).forEach((r) => {
      const a = rgb(r.color); const b = rgb(f.color); const d = a.reduce((s, v, i) => s + (v - b[i]) ** 2, 0);
      if (d < far || (d === far && r.created_at > best.created_at)) { best = r; far = d; }
    });
    return best;
  }
  // kr. for filamentet, eller null når en rulle mangler sin pris, eller printfilen ikke kunne læses
  function filamentCost(p, list) {
    const used = (p.filaments || []).filter((f) => f.g > 0);
    if (!used.length) return null;
    const share = p.state === 'finish' || p.state === 'running' ? 1 : p.percent / 100; // et afbrudt print tæller kun det, der nåede at blive printet
    let sum = 0;
    for (const f of used) { const r = rollFor(list, f); if (!r) return null; sum += (f.g * share * r.price) / r.grams; }
    return Math.round(sum * 100) / 100;
  }
  // Del printet op i timer, så hver time får sin egen strømpris
  function slices(from, to) {
    const out = [];
    for (let t = from; t < to;) { const next = Math.min(to, (Math.floor(t / HOUR) + 1) * HOUR); out.push([t, (next - t) / HOUR]); t = next; }
    return out;
  }
  async function powerCost(from, to, watt, priceAt) {
    let kwh = 0; let cost = 0;
    for (const [t, h] of slices(from, to)) {
      const price = await priceAt(new Date(t)); if (price == null) return null;
      kwh += (watt * h) / 1000; cost += ((watt * h) / 1000) * price;
    }
    return { kwh: Math.round(kwh * 1000) / 1000, cost: Math.round(cost * 100) / 100 };
  }
  const watt = () => Number((data.settings || {}).watt) || WATT;
  const total = (p) => (p.cost_filament == null && p.cost_power == null ? null : Number(p.cost_filament || 0) + Number(p.cost_power || 0));

  // Prisen regnes én gang, når printet er slut, og gemmes. Så ændrer en ny rullepris ikke gamle print.
  let pricing = false;
  async function finishPrices() {
    if (pricing || !ready || !window.Energy) return;
    pricing = true;
    try {
      for (const p of prints.filter((x) => x.ended_at && (x.cost_filament == null || x.cost_power == null))) {
        const set = {};
        if (p.cost_filament == null) { const c = filamentCost(p, rolls); if (c != null) set.cost_filament = c; }
        if (p.cost_power == null) {
          const c = await powerCost(Date.parse(p.started_at), Date.parse(p.ended_at), watt(), window.Energy.priceAt).catch(() => null);
          if (c) Object.assign(set, { cost_power: c.cost, kwh: c.kwh });
        }
        if (!Object.keys(set).length) continue;
        // Kun hvis en anden skærm ikke nåede det først
        let q = window.sb.from('bambu_prints').update(set).eq('id', p.id);
        Object.keys(set).filter((k) => k !== 'kwh').forEach((k) => { q = q.is(k, null); });
        const { error: e } = await q;
        if (!e) Object.assign(p, set);
      }
    } finally { pricing = false; }
    render();
  }
  // Det, hele det igangværende print ventes at koste
  let guess = { key: '', text: '–' };
  async function guessPrice(p, s) {
    if (!p || s.left == null) return;
    const end = Date.now() + s.left * 60000;
    const key = [p.id, Math.round(end / 600000), rolls.map((r) => r.id + r.price).join(), watt(), JSON.stringify(p.filaments)].join('|');
    if (key === guess.key) return;
    guess = { ...guess, key };
    const f = filamentCost(p, rolls); const e = window.Energy ? await powerCost(Date.parse(p.started_at), end, watt(), window.Energy.priceAt).catch(() => null) : null;
    if (guess.key !== key) return;
    guess.text = f != null ? `ca. ${kr(f + (e ? e.cost : 0))}` : p.filaments && p.filaments.length ? 'Mangler rullepris' : e ? `ca. ${kr(e.cost)} i strøm` : '–';
    render();
  }

  /* ---------- Data ---------- */
  const T = (t) => window.sb.from(t);
  async function load() {
    if (!ready) return;
    const [d, p, r, w] = await Promise.all([
      T('bambu_data').select('key,data,updated_at').in('key', ['status', 'temps', 'settings', 'photo']),
      T('bambu_prints').select('*').order('started_at', { ascending: false }).limit(300),
      T('bambu_rolls').select('*').order('created_at'),
      T('bambu_wishes').select('*').order('created_at'),
    ]);
    const bad = [d, p, r, w].find((x) => x.error);
    if (bad) {
      error = /bambu_|relation|schema cache/i.test(bad.error.message || '') ? 'Siden er ikke sat op i databasen endnu.' : 'Kunne ikke hente data om printeren.';
      render(); return;
    }
    error = ''; loaded = true;
    data = Object.fromEntries(d.data.map((x) => [x.key, x.data]));
    stamp = Date.parse((d.data.find((x) => x.key === 'status') || {}).updated_at) || 0;
    prints = p.data; rolls = r.data; wishes = w.data;
    changed(); finishPrices();
  }
  function changed() { render(); document.dispatchEvent(new CustomEvent('dash:beskeder')); }
  const asked = new Map(); // print-id -> hvornår billederne sidst blev hentet
  async function loadImages(id) {
    if (!id || Date.now() - (asked.get(id) || 0) < 60000) return images.get(id);
    asked.set(id, Date.now());
    const { data: rows, error: e } = await T('bambu_images').select('kind,data').eq('print_id', id);
    if (e) return images.get(id);
    images.set(id, Object.fromEntries(rows.map((x) => [x.kind, x.data])));
    art.key = ''; render();
    return images.get(id);
  }
  function onData(ev) {
    const row = ev.new || {};
    if (!row.key) return;
    data[row.key] = row.data;
    if (row.key === 'status') stamp = Date.parse(row.updated_at) || Date.now();
    if (row.key === 'photo' && row.data.print_id) { asked.delete(row.data.print_id); if (shown) loadImages(row.data.print_id); }
    changed();
  }
  let later = null;
  const soon = () => { clearTimeout(later); later = setTimeout(() => { if (!document.hidden) load(); }, 300); };

  /* ---------- Siden ---------- */
  const status = () => data.status || {};
  const online = () => !!status().online && Date.now() - stamp < STALE;
  const current = () => prints.find((p) => p.id === status().print_id) || null;
  const latest = () => prints.find((p) => p.ended_at) || null;
  const isLight = () => (lightWish && Date.now() < lightWish.until ? lightWish.on : !!status().light);

  const FAN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 11c-1-6 5-9 7-5s-3 5-6 6c5 2 6 8 2 8s-4-4-3-7c-3 5-9 4-8 0s5-3 8-2z" fill="currentColor"/></svg>';
  const TMP = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 4a2 2 0 014 0v9a4.500 4.500 0 11-4 0z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="17" r="2.300" fill="currentColor"/></svg>';
  const chip = (icon, value, label) => `<div class="pr-chip"><i>${icon}</i><div><b>${esc(value)}</b><small>${esc(label)}</small></div></div>`;
  const row = (a, b) => `<div class="pr-row"><span>${esc(a)}</span><b>${esc(b)}</b></div>`;

  function skeleton() {
    if (pane.querySelector('.pr-grid')) return;
    pane.innerHTML = `<div class="pr-grid">
      <section class="pr-hero" aria-label="Printeren"><div class="pr-hh"><div><b>Bambu Lab X1 Carbon</b><span data-pr="state"></span></div><button type="button" class="pr-lamp" data-act="light" aria-label="Lys i printeren">💡</button></div>
        <div class="pr-stage"><div class="pr-art" data-pr="art"></div><div class="pr-chips pr-ams pr-l" data-pr="amsL"></div><div class="pr-chips pr-ams pr-r" data-pr="amsR"></div><div class="pr-chips pr-low pr-l" data-pr="fans"></div><div class="pr-chips pr-low pr-r pr-hot" data-pr="temps"></div></div></section>
      <section class="pr-video" aria-label="Kamera"><video muted autoplay playsinline></video><div class="pr-vmsg" data-pr="cam"></div><span class="pr-live"><i></i>Live</span></section>
      <section class="pr-card pr-job" data-pr="job"></section>
      <section class="pr-card" data-pr="graph"></section>
      <section class="pr-card" data-pr="info"></section>
      <section class="pr-card" data-pr="last"></section>
      <section class="pr-card" data-pr="wishes"></section></div>`;
  }
  const slot = (k, html) => { const el = pane.querySelector(`[data-pr="${k}"]`); if (el) window.Dash.setHtml(el, html); };

  const art = { key: '', html: '' };
  function drawing(s, p) {
    const unit = (s.ams || []).find((u) => u.trays.some((t) => t.active)) || (s.ams || [])[0];
    const trays = unit ? unit.trays.slice(0, 4) : [];
    const working = online() && busy(s); const done = s.state === 'FINISH';
    const pic = (working && p) || (done && latest()); const img = (pic && images.get(pic.id)) || {};
    if (pic && !images.has(pic.id)) loadImages(pic.id);
    const active = trays.find((t) => t.active) || s.external;
    const color = (active && active.color) || (pic && pic.filaments && pic.filaments[0] && pic.filaments[0].color) || '#98d6b1';
    const part = done ? 1 : s.layers ? Math.min(1, s.layer / s.layers) : (s.percent || 0) / 100;
    const key = JSON.stringify([trays, working, done, s.percent, Math.round(part * 200), isLight(), online(), color, pic && pic.id, Object.keys(img)]);
    if (key === art.key) return art.html;
    art.key = key;
    art.html = Art.x1c({ pct: done ? 100 : s.percent || 0, busy: working, light: online() && isLight(), screen: online() ? (STATES[s.state] || '') : 'Slukket', trays,
      model: img.model && (working || done) ? Art.modelImage(img.model, color, part) : null, cover: working || done ? img.cover : null, mug: working && s.state !== 'PREPARE' });
    return art.html;
  }
  function graph() {
    const pts = ((data.temps || {}).points || []).filter((p) => p[0] * 1000 > Date.now() - 2 * HOUR);
    if (pts.length < 2) return '<div class="pr-empty">Grafen kommer, når printeren har været tændt lidt.</div>';
    const t0 = Date.now() / 1000 - 7200; const max = Math.max(60, ...pts.flatMap((p) => p.slice(1).filter((v) => v != null))) * 1.08;
    const line = (i, c) => { let pen = ''; let last = 0; const d = pts.map((p) => { if (p[i] == null) return ''; pen = p[0] - last > 300 ? 'M' : 'L'; last = p[0]; return `${pen}${(((p[0] - t0) / 7200) * 300).toFixed(1)} ${(100 - (p[i] / max) * 100).toFixed(1)}`; }).join(''); return `<path d="${d}" style="stroke:var(${c})"/>`; };
    return `<svg class="pr-graph" viewBox="0 0 300 100" preserveAspectRatio="none" role="img" aria-label="Temperaturen de seneste 2 timer">${line(1, '--offer-fill')}${line(2, '--accent-fill')}${line(3, '--green-fill')}</svg><div class="pr-axis"><span>${clock(t0 * 1000)}</span><span>nu</span></div>`;
  }
  const thumb = (p) => { const i = images.get(p.id) || {}; const src = i.photo || i.cover; return src ? `<img src="${esc(src)}" alt="">` : '<span>🖨️</span>'; };
  const result = (p) => (p.state === 'failed' ? `Stoppet ved ${p.percent}%` : p.state === 'unknown' ? `Afsluttet, sidst set ved ${p.percent}%` : '');
  function costRows(p) {
    const g = (p.filaments || []).reduce((a, f) => a + f.g, 0) * (p.state === 'finish' ? 1 : p.percent / 100);
    return row(g ? `Filament ${nf(g, 1)} g` : 'Filament', p.cost_filament != null ? kr(p.cost_filament) : g ? 'Mangler rullepris' : 'Printfilen blev ikke læst')
      + row(p.kwh != null ? `Strøm ca. ${nf(p.kwh)} kWh` : 'Strøm', p.cost_power != null ? kr(p.cost_power) : 'Mangler strømpris');
  }
  function render() {
    if (!shown) return;
    if (error || !loaded) { stopVideo(); pane.innerHTML = `<div class="cal-empty">${esc(error || 'Henter…')}</div>`; return; }
    skeleton();
    const s = status(); const on = online(); const p = current(); const working = on && busy(s);
    const [dot, text] = on ? [s.state === 'PAUSE' || s.state === 'FAILED' ? 'warn' : 'on', stateText(s)]
      : ['off', !stamp ? 'Venter på Raspberry Pi\'en' : Date.now() - stamp >= STALE ? 'Ingen forbindelse til Raspberry Pi\'en' : s.reason || 'Printeren svarer ikke'];
    slot('state', `<i class="${dot}"></i>${esc(text)}`);
    const lamp = pane.querySelector('.pr-lamp'); lamp.classList.toggle('on', on && isLight()); lamp.disabled = !on; lamp.setAttribute('aria-pressed', String(on && isLight()));
    slot('art', drawing(s, p));
    const unit = (s.ams || []).find((u) => u.trays.some((t) => t.active)) || (s.ams || [])[0];
    slot('amsL', on && unit && unit.temp ? chip(TMP, deg(unit.temp), 'AMS') : '');
    slot('amsR', on && unit && (unit.humidity || unit.level) ? chip('💧', unit.humidity ? `${unit.humidity}%` : `${unit.level} af 5`, 'Fugt') : '');
    const f = s.fans || {}; const pc = (v) => (v == null ? '–' : `${v}%`);
    slot('fans', on ? chip(FAN, pc(f.part), 'Emne') + chip(FAN, pc(f.aux), 'Side') + chip(FAN, pc(f.chamber), 'Kammer') : '');
    const goal = (l, v) => (v ? `${l} / ${Math.round(v)}` : l);
    slot('temps', on ? chip(TMP, deg(s.nozzle), goal('Dyse', s.nozzle_target)) + chip(TMP, deg(s.bed), goal('Plade', s.bed_target)) + chip(TMP, deg(s.chamber), 'Kammer') : '');

    const last = latest();
    if (working) {
      const tray = (unit && unit.trays.find((t) => t.active)) || s.external;
      if (p) guessPrice(p, s);
      const has3d = p && (images.get(p.id) || {}).model;
      slot('job', `<span class="pr-tag ${dot}">${esc(text)}</span><div class="pr-name">${esc(s.name || 'Print')}</div>
        <div class="pr-pct"><b>${s.percent}%</b><span>${s.left != null ? `${dur(s.left)} tilbage<small>Færdig ${new Date(Date.now() + s.left * 60000).toDateString() === new Date().toDateString() ? '' : 'i morgen '}kl. ${clock(Date.now() + s.left * 60000)}</small>` : ''}</span></div>
        <div class="pr-bar"><i style="width:${s.percent}%"></i></div>
        <div class="pr-facts"><div><span>Lag</span><b>${s.layer ?? '–'} / ${s.layers || '–'}</b></div><div><span>Hastighed</span><b>${SPEEDS[s.speed] || '–'}</b></div><div><span>Pris, hele printet</span><b>${esc(guess.key.startsWith(`${p && p.id}|`) ? guess.text : '–')}</b></div></div>
        ${p ? row('Startet', clock(p.started_at)) : ''}${tray && !tray.empty ? row('Filament lige nu', `${tray.type}, ${colorName(tray.color)}`) : ''}
        ${has3d ? `<button type="button" class="pill-btn" data-act="model" data-id="${esc(p.id)}">🧊 Se 3D-modellen</button>` : ''}<div class="pr-note">Pause, stop og temperatur styres i Bambu Handy.</div>`);
    } else {
      slot('job', `<span class="pr-tag ${dot}">${esc(text)}</span><div class="pr-name">${on ? (s.state === 'FAILED' ? 'Det seneste print stoppede' : 'Klar til næste print') : 'Ingen tal lige nu'}</div>
        <p class="pr-note">${on ? 'Når et print går i gang, kan du følge det her. Du starter det fra Bambu Studio eller Bambu Handy.' : stamp ? `Sidst set ${when(s.online ? stamp : Date.parse(s.at) || stamp)}. Tjek, at printeren er tændt.` : 'Tjenesten bambu-sync er ikke startet på Raspberry Pi\'en endnu.'}</p>`);
    }
    slot('graph', `<h3>🌡️ Temperatur <small>2 timer</small></h3><div class="pr-temps"><div style="--k:var(--offer-fill)"><span>Dyse</span><b>${on ? deg(s.nozzle) : '–'}</b></div><div style="--k:var(--accent-fill)"><span>Plade</span><b>${on ? deg(s.bed) : '–'}</b></div><div style="--k:var(--green-fill)"><span>Kammer</span><b>${on ? deg(s.chamber) : '–'}</b></div></div>${graph()}`);
    const faults = (s.hms || []).length + (s.error ? 1 : 0);
    slot('info', `<h3>⚙️ Detaljer</h3><div>${on ? row('Status', faults ? `${faults} ${faults === 1 ? 'advarsel' : 'advarsler'}, se Handy` : 'Ingen fejl') + row('Kamera', s.camera ? 'Slået til' : 'Slået fra')
      + row('SD-kort', { ok: 'OK', none: 'Mangler', error: 'Fejl' }[s.sd] || '–') + row('Låge', s.door ? 'Åben' : 'Lukket') + row('Wifi', s.wifi ? `${String(s.wifi).replace('-', '−')} dBm` : '–')
      + row('Dyse', s.nozzle_size ? `${String(s.nozzle_size).replace('.', ',')} mm${/hard/.test(s.nozzle_type || '') ? ' hærdet stål' : /stainless/.test(s.nozzle_type || '') ? ' rustfri' : ''}` : '–') : '<div class="pr-empty">Vises, når printeren er tændt.</div>'}</div>`);
    if (last) loadImages(last.id);
    slot('last', `<h3>📋 Seneste print</h3>${last ? `<button type="button" class="pr-last" data-act="print" data-id="${esc(last.id)}"><span class="pr-thumb">${thumb(last)}</span><span><b>${esc(last.name)}</b><small>${esc(when(last.ended_at))} · ${dur(minutes(last))}</small>${result(last) ? `<small class="bad">${esc(result(last))}</small>` : ''}<strong>${total(last) != null ? kr(total(last)) : '–'}</strong></span></button><div>${costRows(last)}</div>` : '<div class="pr-empty">Dit næste print dukker op her med billede og pris.</div>'}<button type="button" class="pill-btn" data-act="prices">Alle print og priser</button>`);
    const open = wishes.filter((w) => !w.done_at);
    slot('wishes', `<h3>💭 Printønsker${open.length ? ` <small>${open.length}</small>` : ''}</h3><div class="pr-wishes">${open.length ? open.map(wishRow).join('') : '<div class="pr-empty">Hvad skal vi printe? Alle kan skrive et ønske.</div>'}</div><button type="button" class="pill-btn" data-act="wish">＋ Tilføj ønske</button>`);
    video();
  }
  const person = (n) => `<em style="--w:${esc(window.People ? window.People.color(n, '#b4bbc8') : '#b4bbc8')}">${esc(n)}</em>`;
  const wishRow = (w) => `<div class="pr-wish${w.done_at ? ' done' : ''}"><button type="button" class="pr-check" data-act="wish-done" data-id="${esc(w.id)}" aria-label="${w.done_at ? 'Ikke printet alligevel' : 'Printet'}: ${esc(w.text)}">${w.done_at ? '✓' : ''}</button><button type="button" class="pr-wtext" data-act="wish-edit" data-id="${esc(w.id)}">${esc(w.text)}${w.who ? person(w.who) : ''}</button></div>`;

  /* ---------- Kamera ---------- */
  let stop = null;
  function stopVideo() { if (stop) { stop(); stop = null; } }
  function video() {
    const box = pane.querySelector('.pr-video'); if (!box) return;
    const P = window.Protect; const s = status();
    const can = online() && s.camera; const go = shown && can && P && P.liveHost() && !document.hidden && $('#night').hidden;
    slot('cam', !online() ? '📴 Printeren er slukket eller uden forbindelse' : !s.camera ? '📷 Slå "LAN Only Liveview" til på printerens skærm for at se kameraet her'
      : P && !P.liveHost() ? '<span>Kameraet vises på køkkenskærmen.</span><button type="button" class="pill-btn" data-act="live">Prøv på denne enhed</button><small>Virker kun hjemme</small>' : '');
    if (go && !stop) stop = P.play(box.querySelector('video'), 'bambu', (st) => { box.dataset.state = st; });
    if (!go) { stopVideo(); box.dataset.state = 'off'; }
  }

  /* ---------- Popups ---------- */
  let dlg = null; // hvad der er åbent i popup'en: { kind, id }
  const open = (kind, title, html, id) => { dlg = { kind, id }; window.Dash.detail(title, `<div class="pr-dlg">${html}</div>`); };
  const note = (t) => window.BronimoSheet && window.BronimoSheet.toast(t);
  const savedWith = (undo) => window.BronimoSheet && window.BronimoSheet.saved(async () => { await undo(); await load(); refreshDialog(); }, 'Gemt ✓');
  async function write(q, undo) {
    const { error: e } = await q;
    if (e) { note('Kunne ikke gemme. Prøv igen.'); return false; }
    await load(); if (undo) savedWith(undo);
    return true;
  }
  const refreshDialog = () => { if ($('#detail').open && dlg && dlg.kind === 'prices') showPrices(); };

  function printRow(p) {
    return `<button type="button" class="pr-prow" data-act="print" data-id="${esc(p.id)}"><span><b>${esc(p.name)}</b><small>${esc(when(p.started_at))} · ${dur(minutes(p))}${result(p) ? ` · <i>${esc(result(p))}</i>` : ''}</small></span><span>${p.cost_filament != null ? nf(p.cost_filament) : '–'}</span><span>${p.cost_power != null ? nf(p.cost_power) : '–'}</span><b>${total(p) != null ? kr(total(p)) : '–'}</b></button>`;
  }
  function months(list) {
    const out = new Map();
    list.filter((p) => p.ended_at).forEach((p) => {
      const d = new Date(p.started_at); const k = `${d.getFullYear()}-${d.getMonth()}`;
      if (!out.has(k)) out.set(k, { title: window.Dash.cap(d.toLocaleDateString(LOCALE, { month: 'long', year: 'numeric' })), list: [], cost: 0, grams: 0, kwh: 0 });
      const m = out.get(k); m.list.push(p); m.cost += total(p) || 0; m.kwh += Number(p.kwh || 0);
      m.grams += (p.filaments || []).reduce((a, f) => a + f.g, 0) * (p.state === 'finish' ? 1 : p.percent / 100);
    });
    return [...out.values()];
  }
  function showPrices() {
    const box = $('#detailBody'); const at = dlg && dlg.kind === 'prices' && $('#detail').open ? box.scrollTop : 0;
    const ms = months(prints);
    open('prices', '📋 Alle print og priser', `<div class="pr-two"><div>${ms.map((m) => `<h3>${esc(m.title)}</h3><div class="pr-facts"><div><span>I alt</span><b>${kr(m.cost)}</b></div><div><span>Filament</span><b>${nf(m.grams, 0)} g</b></div><div><span>Strøm</span><b>${nf(m.kwh)} kWh</b></div></div>
        <div class="pr-prow head"><span>Print</span><span>Filament</span><span>Strøm</span><b>I alt</b></div>${m.list.map(printRow).join('')}`).join('') || '<div class="pr-empty">Ingen print endnu.</div>'}</div>
      <div><h3>🧵 Ruller</h3>${rolls.map((r) => `<div class="pr-roll"><i style="--k:${esc(r.color)}"></i><span><b>${esc(r.name)}</b><small>${nf(r.grams, 0)} g</small></span><label><input type="number" inputmode="decimal" min="0" step="any" value="${esc(r.price)}" data-roll="${esc(r.id)}" aria-label="Pris på ${esc(r.name)}"> kr</label><button type="button" class="pr-del" data-act="roll-del" data-id="${esc(r.id)}" aria-label="Slet ${esc(r.name)}">✕</button></div>`).join('') || '<div class="pr-empty">Tilføj dine ruller, så regnes prisen på filamentet.</div>'}
        <button type="button" class="pill-btn" data-act="roll">＋ Tilføj rulle</button><p class="pr-note">Et print bruger rullen med samme materiale og den nærmeste farve. En ny pris gælder kun kommende print.</p>
        <h3>⚡ Strøm</h3><label class="pr-watt">Printerens forbrug <input type="number" inputmode="numeric" min="10" max="1500" value="${watt()}" data-watt> watt</label><p class="pr-note">Gennemsnit under et print. Ganges med strømprisen i de timer, printet kørte.</p></div></div>`);
    box.scrollTop = at;
  }
  const MATERIALS = ['PLA', 'PETG', 'TPU', 'ABS', 'ASA', 'PC', 'PA', 'PVA'];
  const COLORS = ['#ffffff', '#1c1c1e', '#8e9199', '#d6323a', '#f2803a', '#f5c83b', '#3fa65a', '#2f6fd0', '#7a4fc0', '#ef8fb3', '#8a5a36', '#e6d3b1'];
  let draft = null;
  function showRoll(keep) {
    const trays = (status().ams || []).flatMap((u) => u.trays).filter((t) => !t.empty);
    if (!keep) { const t = trays.find((x) => { const r = rollFor(rolls, x); return !r || r.color !== x.color; }) || { type: 'PLA', color: COLORS[1] }; draft = { type: base(t.type), color: t.color, grams: 1000, price: '' }; }
    const colors = [...new Set([...trays.map((t) => t.color), ...COLORS])]; const types = [...new Set([...trays.map((t) => base(t.type)), ...MATERIALS, draft.type])];
    const chips = (k, list, label) => `<div class="pr-pick">${list.map((v) => `<button type="button" class="chip${draft[k] === v ? ' active' : ''}" data-act="pick" data-k="${k}" data-v="${esc(v)}">${esc(label(v))}</button>`).join('')}</div>`;
    open('roll', '🧵 Ny rulle', `<h3>Materiale</h3>${chips('type', types, (v) => v)}<h3>Farve: ${colorName(draft.color)}</h3><div class="pr-pick">${colors.map((c) => `<button type="button" class="pr-sw${draft.color === c ? ' on' : ''}" style="--k:${esc(c)}" data-act="pick" data-k="color" data-v="${esc(c)}" aria-label="${colorName(c)}"></button>`).join('')}</div>
      <h3>Vægt</h3>${chips('grams', [250, 500, 750, 1000], (v) => `${nf(v, 0)} g`)}<h3>Pris for rullen</h3><div class="pr-form"><input type="number" inputmode="decimal" min="0" step="any" value="${esc(draft.price)}" data-draft="price" placeholder="109" aria-label="Pris i kroner"> kr<button type="button" class="pill-btn active" data-act="roll-add">Tilføj</button></div>`);
  }
  const PEOPLE = ['Rune', 'Lærke', 'Filippa', 'William'];
  let wish = null;
  const readWish = () => { const t = $('#prWish'); if (t) { wish.text = t.value.trim(); wish.link = $('#prWishLink').value.trim() || null; } };
  function showWish(w) {
    wish = w;
    const done = w.id ? [] : wishes.filter((x) => x.done_at).sort((a, b) => b.done_at.localeCompare(a.done_at)).slice(0, 10);
    const safe = /^https?:\/\//i.test(w.link || '') ? w.link : '';
    open('wish', w.id ? '💭 Printønske' : '💭 Nyt printønske', `<h3>Hvad skal printes?</h3><input id="prWish" type="text" maxlength="200" value="${esc(w.text || '')}" placeholder="F.eks. en dinosaur eller en krog til entréen">
      <h3>Hvem ønsker det?</h3><div class="pr-pick">${PEOPLE.map((n) => `<button type="button" class="chip${w.who === n ? ' active' : ''}" data-act="wish-who" data-v="${n}">${n}</button>`).join('')}</div>
      <h3>Link til modellen <small>valgfrit</small></h3><input id="prWishLink" type="url" value="${esc(w.link || '')}" placeholder="https://makerworld.com/…">
      <div class="pr-form">${w.id ? `${safe ? `<a class="pill-btn" href="${esc(safe)}" target="_blank" rel="noopener noreferrer">Åbn modellen</a>` : ''}<button type="button" class="pill-btn pr-red" data-act="wish-del">Slet</button>` : '<button type="button" class="pill-btn active" data-act="wish-add">Tilføj</button>'}</div>
      ${done.length ? `<h3>Allerede printet</h3>${done.map(wishRow).join('')}` : ''}`, w.id);
  }
  async function showPrint(id) {
    const p = prints.find((x) => x.id === id); if (!p) return;
    const draw = () => {
      const i = images.get(id) || {};
      open('print', `🖨️ ${esc(p.name)}`, `<div class="pr-two"><div class="pr-big">${i.photo || i.cover ? `<img src="${esc(i.photo || i.cover)}" alt="${i.photo ? 'Billede fra kameraet, da printet sluttede' : 'Forhåndsbillede af printet'}">` : '<span>🖨️</span>'}</div>
        <div><div class="pr-cost">${total(p) != null ? kr(total(p)) : '–'}</div>${costRows(p)}${row('Startet', when(p.started_at))}${p.ended_at ? row('Sluttede', when(p.ended_at)) : ''}${row('Varede', dur(minutes(p)))}${result(p) ? row('Resultat', result(p)) : ''}
        ${(p.filaments || []).map((f) => `<div class="pr-row"><span><i class="pr-dot" style="--k:${esc(f.color)}"></i>${esc(f.type)} ${colorName(f.color)}</span><b>${nf(f.g, 1)} g</b></div>`).join('')}
        ${i.model ? `<button type="button" class="pill-btn" data-act="model" data-id="${esc(id)}">🧊 Se 3D-modellen</button>` : ''}</div></div>`, id);
    };
    draw();
    if (!images.has(id)) { await loadImages(id); if ($('#detail').open && dlg && dlg.kind === 'print' && dlg.id === id) draw(); }
  }

  // 3D-modellen: træk for at dreje, skyd for at se et lag
  function showModel(id) {
    const p = prints.find((x) => x.id === id); const model = (images.get(id) || {}).model; if (!p || !model) return;
    const s = status(); const live = p.id === s.print_id && s.layers;
    const view = { yaw: -0.6, tilt: 0.5, part: live ? s.layer / s.layers : 1 };
    open('model', `🧊 ${esc(p.name)}`, `<canvas class="pr-3d" aria-label="3D-model. Træk for at dreje."></canvas><label class="pr-layer"><span></span><input type="range" min="1" max="${model.n}" value="${Math.max(1, Math.round(view.part * model.n))}" aria-label="Lag"></label><p class="pr-note">Træk i modellen for at dreje den. ${model.size.map((v) => nf(v, 0)).join(' × ')} mm.</p>`, id);
    const c = $('#detailBody .pr-3d'); const ctx = c.getContext('2d'); const range = $('#detailBody .pr-layer input'); const label = $('#detailBody .pr-layer span');
    const color = ((p.filaments || [])[0] || {}).color || '#98d6b1';
    let frame = 0;
    const paint = () => {
      frame = 0; const w = c.clientWidth; const h = c.clientHeight; const r = Math.min(2, window.devicePixelRatio || 1);
      if (!w) return;
      if (c.width !== Math.round(w * r)) { c.width = Math.round(w * r); c.height = Math.round(h * r); }
      ctx.setTransform(r, 0, 0, r, 0, 0); ctx.clearRect(0, 0, w, h);
      Art.drawModel(ctx, model, { ...view, color, w, h, spin: true, ghost: true });
      label.textContent = `Lag ${range.value} af ${model.n}`;
    };
    const again = () => { if (!frame) frame = requestAnimationFrame(paint); };
    let from = null;
    c.addEventListener('pointerdown', (e) => { from = [e.clientX, e.clientY, view.yaw, view.tilt]; c.setPointerCapture(e.pointerId); });
    c.addEventListener('pointermove', (e) => { if (!from) return; view.yaw = from[2] + (e.clientX - from[0]) * 0.01; view.tilt = Math.max(0.12, Math.min(1.45, from[3] + (e.clientY - from[1]) * 0.006)); again(); });
    ['pointerup', 'pointercancel'].forEach((n) => c.addEventListener(n, () => { from = null; }));
    range.addEventListener('input', () => { view.part = range.value / model.n; again(); });
    again();
  }

  /* ---------- Handlinger ---------- */
  async function light() {
    if (!online()) return;
    const on = !isLight(); lightWish = { on, until: Date.now() + 8000 }; render();
    const { error: e } = await T('bambu_data').upsert({ key: 'light_request', data: { id: `${Date.now()}`, on, at: new Date().toISOString() } });
    if (e) { lightWish = null; note('Kunne ikke styre lyset. Prøv igen.'); render(); return; }
    setTimeout(() => { lightWish = null; if (!!status().light !== on) note('Printeren svarede ikke på lyset.'); render(); }, 8000);
  }
  const ACTS = {
    light, prices: () => showPrices(), print: (b) => showPrint(b.dataset.id), model: (b) => showModel(b.dataset.id),
    live: () => { window.Protect.useHere(); render(); },
    roll: () => showRoll(),
    pick: (b) => { const v = b.dataset.v; draft[b.dataset.k] = b.dataset.k === 'grams' ? Number(v) : v; showRoll(true); },
    async 'roll-add'() {
      const price = Number(String(draft.price).replace(',', '.'));
      if (draft.price === '' || !(price >= 0)) { note('Skriv, hvad rullen kostede.'); return; }
      if (await write(T('bambu_rolls').insert({ name: `${draft.type} ${colorName(draft.color)}`, type: draft.type, color: draft.color, grams: draft.grams, price }))) showPrices();
    },
    async 'roll-del'(b) { if (sure(b) && await write(T('bambu_rolls').delete().eq('id', b.dataset.id))) showPrices(); },
    wish: () => showWish({ text: '', who: null, link: null }),
    'wish-edit': (b) => { const w = wishes.find((x) => x.id === b.dataset.id); if (w) showWish({ ...w }); },
    'wish-who': (b) => { wish.who = wish.who === b.dataset.v ? null : b.dataset.v; $('#detailBody').querySelectorAll('[data-act="wish-who"]').forEach((x) => x.classList.toggle('active', x.dataset.v === wish.who)); },
    async 'wish-add'() {
      readWish(); if (!wish.text) { note('Skriv, hvad du ønsker dig.'); return; }
      const { text, who, link } = wish;
      if (await write(T('bambu_wishes').insert({ text, who, link }))) { wish = null; $('#detail').close(); }
    },
    async 'wish-del'(b) { if (!sure(b)) return; const { id } = wish; wish = null; if (await write(T('bambu_wishes').delete().eq('id', id))) $('#detail').close(); },
    async 'wish-done'(b) {
      const w = wishes.find((x) => x.id === b.dataset.id); if (!w) return;
      const before = w.done_at; const inside = $('#detail').open;
      if (await write(T('bambu_wishes').update({ done_at: before ? null : new Date().toISOString() }).eq('id', w.id), () => T('bambu_wishes').update({ done_at: before }).eq('id', w.id)) && inside && wish && !wish.id) { readWish(); showWish(wish); }
    },
  };
  // Slet spørger først: knappen bliver til "Slet?" og virker ved andet tryk
  function sure(b) {
    if (b.dataset.sure) return true;
    b.dataset.sure = '1'; const old = b.textContent; b.textContent = 'Slet?'; b.classList.add('pr-red');
    setTimeout(() => { if (b.isConnected) { delete b.dataset.sure; b.textContent = old; if (b.matches('.pr-del')) b.classList.remove('pr-red'); } }, 4000);
    return false;
  }
  const click = (e) => { const b = e.target.closest('[data-act]'); if (b && ACTS[b.dataset.act]) ACTS[b.dataset.act](b); };
  pane.addEventListener('click', click);
  $('#detailBody').addEventListener('click', (e) => { if (e.target.closest('.pr-dlg')) click(e); });
  $('#detailBody').addEventListener('input', (e) => { if (e.target.dataset.draft && draft) draft[e.target.dataset.draft] = e.target.value; });
  $('#detailBody').addEventListener('change', async (e) => {
    const el = e.target; const v = Number(String(el.value).replace(',', '.'));
    if (el.dataset.roll) {
      const r = rolls.find((x) => x.id === el.dataset.roll); if (!r || v === Number(r.price)) return;
      if (el.value === '' || !(v >= 0)) { el.value = r.price; return; }
      const old = r.price; await write(T('bambu_rolls').update({ price: v }).eq('id', r.id), () => T('bambu_rolls').update({ price: old }).eq('id', r.id));
    } else if ('watt' in el.dataset) {
      const old = watt(); if (!(v >= 10 && v <= 1500)) { el.value = old; return; }
      if (v !== old) await write(T('bambu_data').upsert({ key: 'settings', data: { watt: v } }), () => T('bambu_data').upsert({ key: 'settings', data: { watt: old } }));
    }
  });
  // Et rettet ønske gemmes, når popup'en lukkes
  $('#detail').addEventListener('close', async () => {
    const kind = dlg && dlg.kind; dlg = null;
    if (kind !== 'wish' || !wish || !wish.id) { wish = null; return; }
    readWish(); const w = wish; wish = null; const old = wishes.find((x) => x.id === w.id);
    if (!old || !w.text || (old.text === w.text && old.who === w.who && (old.link || null) === w.link)) return;
    const pick = (x) => ({ text: x.text, who: x.who, link: x.link });
    await write(T('bambu_wishes').update(pick(w)).eq('id', w.id), () => T('bambu_wishes').update(pick(old)).eq('id', w.id));
  });

  /* ---------- Besked på Hjem (beskeder.js) ---------- */
  function messages(now = Date.now()) {
    const out = []; const s = status();
    if (online() && s.state === 'PAUSE') out.push({ id: `print-pause:${s.print_id}:${s.layer}`, icon: '🖨️', title: 'Printet er på pause', sub: STAGES[s.stage] && s.stage !== 16 ? STAGES[s.stage] : s.name || '', hot: true, printer: true });
    const p = latest();
    if (p && p.state !== 'unknown' && now - Date.parse(p.ended_at) < 12 * HOUR) out.push({ id: `print:${p.id}`, icon: '🖨️', title: p.state === 'finish' ? 'Printet er færdigt' : 'Printet stoppede', sub: `${p.name}${total(p) != null ? ` · ${kr(total(p))}` : ''}`, hot: p.state === 'failed', printer: true });
    return out;
  }

  window.Auth.onReady(() => {
    ready = true; load();
    const ch = window.sb.channel('bambu');
    ch.on('postgres_changes', { event: '*', schema: 'public', table: 'bambu_data' }, onData);
    ['bambu_prints', 'bambu_rolls', 'bambu_wishes'].forEach((table) => ch.on('postgres_changes', { event: '*', schema: 'public', table }, soon));
    ch.subscribe();
  });
  window.Printer = {
    show() { shown = true; render(); load(); },
    hide() { shown = false; stopVideo(); },
    messages, loaded: () => loaded,
    rollFor, filamentCost, powerCost, slices, colorName, stateText, months,
  };
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopVideo(); else load(); });
  setInterval(() => { if (!document.hidden) { if (shown) render(); finishPrices(); } }, 60000);
})();
