// Roborock-støvsugeren på Smarthome: forenklet plantegning, hvor man trykker de rum, der skal gøres rent,
// vælger støvsug / vask gulv og trykker Start. Styres via Homey-appen "Roborock Cloud" (be.functor.roborock):
// - rum med tilstand: appens Så-kort "clean_rooms_with_config" (rum-id'er, tilstand, sugestyrke, vandmængde, rute)
// - resten: enhedens egne knapper (clean_full, pause_clean, dock, locate, empty_dustbin, wash_mop ...)
// Rummenes navne og id'er læses fra enhedens rumvælger (clean_room_pick), så plantegningen kun bestemmer udseendet.
(() => {
  'use strict';
  const { $, esc } = window.Dash;
  const APP = 'be.functor.roborock';
  const KEY = 'bronimo.robot.v1';

  // Plantegningen, tegnet efter Roborock-appens kort (stående; vendes på den store skærm).
  // n = nummeret i Roborock-appen. Rum med samme navn (to badeværelser) fordeles efter rum-id i den rækkefølge.
  const PLAN = [
    { key: 'soveværelse', label: 'Soveværelse', n: 4, at: [348, 462], pts: [[225, 350], [472, 350], [472, 570], [225, 570]] },
    { key: 'badeværelse', label: 'Bad', n: 5, at: [328, 626], pts: [[218, 572], [440, 572], [440, 622], [405, 622], [405, 688], [218, 688]] },
    { key: 'kontor', label: 'Kontor', n: 1, at: [352, 752], pts: [[220, 690], [470, 690], [470, 830], [370, 830], [370, 862], [280, 862], [280, 775], [220, 775]] },
    { key: 'stue', label: 'Stue', n: 3, at: [607, 672], pts: [[474, 478], [740, 478], [740, 864], [474, 864]] },
    { key: 'spisestue', label: 'Spisestue', n: 2, at: [606, 1004], pts: [[265, 866], [740, 866], [740, 1138], [320, 1138], [320, 946], [265, 946]],
      hole: [[405, 912], [470, 912], [470, 1060], [405, 1060]] },
    { key: 'gang', label: 'Gang', n: 6, small: true, at: [526, 1272], pts: [[486, 1140], [566, 1140], [566, 1400], [486, 1400]] },
    { key: 'williamværelse', label: 'William', n: 10, at: [646, 1236], pts: [[568, 1160], [725, 1160], [725, 1305], [648, 1305], [648, 1400], [568, 1400]] },
    { key: 'filippaværelse', label: 'Filippa', n: 11, at: [352, 1300], pts: [[258, 1180], [365, 1180], [365, 1262], [484, 1262], [484, 1375], [360, 1375], [360, 1330], [228, 1330], [228, 1215], [258, 1215]] },
    { key: 'bryggers', label: 'Bryggers', n: 8, at: [320, 1492], pts: [[178, 1448], [486, 1448], [486, 1572], [445, 1572], [445, 1535], [178, 1535]] },
    { key: 'entre', label: 'Entré', n: 7, at: [545, 1500], pts: [[488, 1402], [603, 1402], [603, 1590], [488, 1590]] },
    { key: 'badeværelse', label: 'Bad', n: 9, at: [666, 1490], pts: [[605, 1402], [728, 1402], [728, 1575], [605, 1575]] },
  ];
  const DOCK = [252, 689];
  const TINT = { soveværelse: '#dde8ff', badeværelse: '#d3f1ec', kontor: '#fde3d6', stue: '#d3f1ec', spisestue: '#dde8ff', gang: '#d3f1ec',
    williamværelse: '#fde3d6', filippaværelse: '#fbefc6', bryggers: '#fbefc6', entre: '#dde8ff' };
  const BOX = { x0: 170, y0: 342, x1: 748, y1: 1598 };

  const MODES = [['0', '🌀', 'Støvsug'], ['1', '✨', 'Begge'], ['2', '💧', 'Vask gulv']];
  const SUCTION = [['101', 'Stille'], ['102', 'Balance'], ['103', 'Turbo'], ['104', 'Max'], ['108', 'Max+']];
  const WATER = [['201', 'Mild'], ['202', 'Moderat'], ['203', 'Intens']];
  const ROUTE = [['300', 'Standard'], ['304', 'Hurtig'], ['301', 'Dyb'], ['303', 'Dyb+']];
  const CONSUMABLES = [['consumable_filter_hours_left', 'Filter'], ['consumable_main_brush_hours_left', 'Hovedbørste'],
    ['consumable_side_brush_hours_left', 'Sidebørste'], ['consumable_sensor_hours_left', 'Sensorer (rengøring)'], ['consumable_mesh_hours_left', 'Filternet']];
  const ALERTS = [['alarm_stuck', '🆘', 'Robotten sidder fast'], ['alarm_problem', '⚠️', 'Der er et problem. Se Roborock-appen'],
    ['alarm_bin_full', '🗑️', 'Støvbeholderen er fuld'], ['alarm_tank_empty', '💧', 'Rentvandstanken er tom'], ['alarm_water_box_empty', '💧', 'Vandtanken er tom'],
    ['alarm_tank_full', '🪣', 'Snavsevandstanken er fuld'], ['alarm_battery', '🪫', 'Lavt batteri']];

  const norm = (s) => String(s || '').toLowerCase().replace(/é/g, 'e').replace(/[^a-z0-9æøå]/g, '');
  const loadPrefs = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
  const prefs = { repeat: 1, ...loadPrefs() }; // tilstand/styrke: uden eget valg bruges robottens nuværende
  const savePrefs = () => { try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch (_) {} };

  let root = null;
  let dev = null; // Homey-enheden, eller null
  let cfg = null;
  let live = false; // false = eksempel (ingen Homey eller ingen robot)
  let note = '';
  let sel = new Set(); // valgte rum-id'er (strenge)
  let busy = '';
  let msg = null; // { text, cls }
  let msgTimer = 0;
  let pressing = false;
  let pending = false;
  let demo = { dock: true, cleaning: false, paused: false, bat: 100 };

  const cap = (k) => (dev && dev.capabilitiesObj ? dev.capabilitiesObj[k] : null);
  const val = (k) => { const c = cap(k); return c ? c.value : null; };
  const has = (k) => !!cap(k);
  const isRobot = (d) => d && d.capabilitiesObj && (/be\.functor\.roborock/.test(`${d.driverId || ''} ${d.driverUri || ''} ${d.ownerUri || ''}`)
    ? !!(d.capabilitiesObj.clean_room_pick || d.capabilitiesObj.clean_full) : !!d.capabilitiesObj.clean_room_pick);

  // Rum fra Homey (id + navn), koblet på plantegningen efter navn.
  function rooms() {
    const list = live ? ((cap('clean_room_pick') && cap('clean_room_pick').values) || []).map((v) => ({ id: String(v.id), name: v.title }))
      : PLAN.map((p, i) => ({ id: String(16 + i), name: p.key === 'badeværelse' ? 'Badeværelse' : p.label }));
    const byPlan = new Map();
    const used = new Set();
    const groups = {};
    PLAN.forEach((p, i) => { (groups[p.key] ||= []).push(i); });
    Object.entries(groups).forEach(([key, idx]) => {
      const exact = list.filter((r) => !used.has(r.id) && norm(r.name) === key);
      const loose = exact.length ? exact : list.filter((r) => !used.has(r.id) && (norm(r.name).startsWith(key.replace('værelse', '')) || key.startsWith(norm(r.name))) && norm(r.name).length > 2);
      loose.sort((a, b) => Number(a.id) - Number(b.id) || String(a.id).localeCompare(String(b.id)));
      idx.sort((a, b) => PLAN[a].n - PLAN[b].n).forEach((i, j) => { if (loose[j]) { byPlan.set(i, loose[j]); used.add(loose[j].id); } });
    });
    return { byPlan, extra: list.filter((r) => !used.has(r.id)), all: list };
  }

  // Tegningen. Liggende på den store skærm (soveværelset til venstre), stående på mobilen.
  function mapSvg(r, landscape) {
    const W = BOX.x1 - BOX.x0;
    const H = BOX.y1 - BOX.y0;
    const tf = landscape ? ([x, y]) => [y - BOX.y0, BOX.x1 - x] : ([x, y]) => [x - BOX.x0, y - BOX.y0];
    const path = (pts) => `M${pts.map((p) => tf(p).map((n) => Math.round(n)).join(' ')).join('L')}Z`;
    const cur = norm(val('current_room'));
    const cleaning = live ? val('is_cleaning') === true : demo.cleaning;
    const rooms = PLAN.map((p, i) => {
      const room = r.byPlan.get(i);
      const on = room && sel.has(room.id);
      const now = cleaning && room && cur && norm(room.name) === cur;
      const [lx, ly] = tf(p.at);
      const d = path(p.pts) + (p.hole ? path(p.hole) : '');
      const cls = ['rb-room', on ? 'on' : '', room ? '' : 'missing', now ? 'now' : '', p.small && !landscape ? 'small' : ''].filter(Boolean).join(' ');
      return `<g class="${cls}" data-room="${room ? esc(room.id) : ''}" role="button" aria-pressed="${on ? 'true' : 'false'}" aria-label="${esc(room ? room.name : p.label)}">
        <path d="${d}" fill-rule="evenodd" style="--tint:${TINT[p.key] || '#e6ebf3'}"/>
        <text x="${Math.round(lx)}" y="${Math.round(ly)}">${esc(p.label)}</text>
        ${on ? `<g class="rb-check" transform="translate(${Math.round(lx)} ${Math.round(ly - (p.small && !landscape ? 38 : 48))})${p.small && !landscape ? ' scale(.75)' : ''}"><circle r="19"/><path d="M-9 0l6 7 11-13"/></g>` : ''}
        <title>${esc(room ? room.name : `${p.label} (ikke fundet i Homey)`)}</title></g>`;
    }).join('');
    const [dx, dy] = tf(DOCK);
    const docked = live ? val('dock') === true : demo.dock;
    const dock = `<g class="rb-dock${docked ? ' home' : ''}" transform="translate(${Math.round(dx)} ${Math.round(dy)})"><title>Docking-station</title><circle r="19"/><path d="M-9 2l9-8 9 8v8h-18z"/></g>`;
    return `<svg class="rb-svg" viewBox="-12 -12 ${(landscape ? H : W) + 24} ${(landscape ? W : H) + 24}" preserveAspectRatio="xMidYMid meet">${rooms}${dock}</svg>`;
  }

  function seg(k, options, cur, avail) {
    const opts = avail ? options.filter(([id]) => avail.includes(id)) : options;
    if (opts.length < 2) return '';
    return `<div class="seg rb-seg" data-k="${k}">${opts.map(([id, a, b]) => `<button type="button" class="seg-btn${id === cur ? ' active' : ''}" data-v="${id}">${b ? `${a} ${esc(b)}` : esc(a)}</button>`).join('')}</div>`;
  }
  const valuesOf = (k) => { const c = cap(k); return c && Array.isArray(c.values) && c.values.length ? c.values.map((v) => String(v.id)) : null; };
  const DEF = { clean_mode: '0', suction_power: '102', scrub_intensity: '202', mop_route: '300' };
  function pick(k, options, pref) { // det valgte, hvis robotten kan det, ellers robottens nuværende, ellers standard
    const avail = valuesOf(k);
    if (pref != null && (!avail || avail.includes(pref))) return pref;
    const now = val(k) != null ? String(val(k)) : null;
    if (now != null && (!avail || avail.includes(now)) && options.some(([id]) => id === now)) return now;
    if (!avail || avail.includes(DEF[k])) return DEF[k];
    return (options.find(([id]) => avail.includes(id)) || [avail[0]])[0];
  }

  function stateOf() {
    if (!live) {
      if (demo.cleaning) return demo.paused ? ['⏸️', 'På pause', 'warn'] : ['🧹', 'Gør rent', 'busy'];
      return ['🏠', 'I dock · fuldt opladet', 'ok'];
    }
    if (dev.available === false) return ['⚠️', 'Ikke tilgængelig', 'bad'];
    if (val('alarm_stuck') === true) return ['🆘', 'Sidder fast', 'bad'];
    if (val('pause_clean') === true) return ['⏸️', 'På pause', 'warn'];
    if (val('is_cleaning') === true) return ['🧹', val('current_room') ? `Gør rent · ${val('current_room')}` : 'Gør rent', 'busy'];
    if (val('wash_mop') === true) return ['🧽', 'Vasker moppen', 'busy'];
    if (val('empty_dustbin') === true) return ['🗑️', 'Tømmer beholderen', 'busy'];
    if (val('dock') === true) {
      const ch = val('battery_charging_state');
      const bat = val('measure_battery');
      return ['🏠', ch === 'charging' && bat < 100 ? 'I dock · oplader' : bat >= 100 ? 'I dock · fuldt opladet' : 'I dock', 'ok'];
    }
    return ['🤖', 'Ude af dock', 'warn'];
  }

  function render() {
    if (!root) return;
    if (pressing) { pending = true; return; }
    pending = false;
    const landscape = !window.matchMedia('(max-width: 768px)').matches;
    const r = rooms();
    // Rum, der ikke findes mere, fravælges.
    sel = new Set([...sel].filter((id) => r.all.some((x) => x.id === id)));
    const [sIcon, sText, sCls] = stateOf();
    const bat = live ? val('measure_battery') : demo.bat;
    const cleaning = live ? val('is_cleaning') === true || val('pause_clean') === true : demo.cleaning;
    const paused = live ? val('pause_clean') === true : demo.paused;
    const mode = pick('clean_mode', MODES, prefs.mode);
    const vac = mode !== '2';
    const mop = mode !== '0';
    const n = sel.size;
    const alerts = live ? ALERTS.filter(([k]) => val(k) === true) : [];
    const lowCons = live ? CONSUMABLES.filter(([k]) => val(k) != null && val(k) <= 10) : [];
    const btn = (act, icon, text, extra = '') => `<button type="button" class="pill-btn rb-act" data-act="${act}"${busy ? ' disabled' : ''}${extra}>${icon} ${esc(text)}</button>`;
    const acts = [];
    if (cleaning) {
      acts.push(paused ? btn('resume', '▶️', 'Fortsæt') : btn('pause', '⏸️', 'Pause'));
      acts.push(btn('stop', '⏹️', 'Stop'));
    }
    if (!live || has('dock')) acts.push(btn('dock', '🏠', 'Hjem til dock'));
    if (!live || has('locate')) acts.push(btn('locate', '📍', 'Find'));
    if (!live || has('empty_dustbin')) acts.push(btn('empty', '🗑️', 'Tøm beholder'));
    if (!live || has('wash_mop')) acts.push(btn('wash', '🧽', 'Vask moppe'));
    const roomNames = r.all.filter((x) => sel.has(x.id)).map((x) => x.name);
    const startText = busy === 'start' ? 'Sender …' : n ? `Start · ${n} rum` : 'Start · hele huset';
    const sub = n ? roomNames.join(', ') : 'Tryk på rummene for kun at tage dem';

    root.innerHTML = `
      <div class="rb-map${landscape ? ' wide' : ''}">${mapSvg(r, landscape)}
        <div class="rb-maptools">
          <button type="button" class="pill-btn" data-act="all">Vælg alle</button>
          <button type="button" class="pill-btn" data-act="none"${n ? '' : ' disabled'}>Ryd</button>
          ${live && has('button.refresh_rooms') ? '<button type="button" class="pill-btn" data-act="refresh" title="Hent rummene fra Roborock igen">↻ Rum</button>' : ''}
        </div>
        ${r.extra.length ? `<div class="rb-extra"><span>Andre rum:</span>${r.extra.map((x) => `<button type="button" class="chip${sel.has(x.id) ? ' active' : ''}" data-room="${esc(x.id)}">${esc(x.name)}</button>`).join('')}</div>` : ''}
      </div>
      <div class="rb-side">
        <div class="rb-head">
          <span class="rb-title" title="${esc(live ? dev.name : '')}">🤖 Støvsuger</span>
          <span class="rb-state ${sCls}">${sIcon} ${esc(sText)}</span>
          ${bat != null ? `<span class="rb-bat${bat <= 20 ? ' low' : ''}" title="Batteri"><i style="width:${Math.max(4, Math.min(100, bat))}%"></i><b>${Math.round(bat)}%</b></span>` : ''}
          <button type="button" class="rb-info" data-act="info" aria-label="Detaljer om støvsugeren">${window.Dash.INFO_ICON || 'ⓘ'}</button>
        </div>
        ${alerts.length ? `<div class="rb-alerts">${alerts.map(([, i, t]) => `<span class="rb-alert">${i} ${esc(t)}</span>`).join('')}</div>` : ''}
        <div class="rb-row"><span class="rb-lbl">Tilstand</span>${seg('mode', MODES, mode, valuesOf('clean_mode'))}</div>
        ${vac ? `<div class="rb-row"><span class="rb-lbl">Sugestyrke</span>${seg('suction', SUCTION, pick('suction_power', SUCTION, prefs.suction), valuesOf('suction_power') || SUCTION.slice(0, 4).map(([id]) => id))}</div>` : ''}
        ${mop ? `<div class="rb-row"><span class="rb-lbl">Vandmængde</span>${seg('water', WATER, pick('scrub_intensity', WATER, prefs.water), valuesOf('scrub_intensity'))}</div>` : ''}
        ${mop ? `<div class="rb-row"><span class="rb-lbl">Moppe-rute</span>${seg('route', ROUTE, pick('mop_route', ROUTE, prefs.route), valuesOf('mop_route'))}</div>` : ''}
        ${n ? `<div class="rb-row"><span class="rb-lbl">Antal gange</span>${seg('repeat', [['1', '1×'], ['2', '2×'], ['3', '3×']], String(prefs.repeat))}</div>` : ''}
        <button type="button" class="rb-start" data-act="start"${busy ? ' disabled' : ''}><span class="rb-play">▶</span><span><b>${esc(startText)}</b><small>${esc(sub)}</small></span></button>
        <div class="rb-acts">${acts.join('')}</div>
        ${msg ? `<div class="rb-msg ${msg.cls || ''}">${esc(msg.text)}</div>` : ''}
        ${lowCons.length ? `<div class="rb-msg warn">🔧 ${esc(lowCons.map(([k, t]) => `${t}: ${Math.round(val(k))} t tilbage`).join(' · '))}</div>` : ''}
        ${note ? `<div class="rb-note">${esc(note)}</div>` : ''}
      </div>`;
  }

  function flash(text, cls = '', ms = 6000) {
    msg = { text, cls };
    clearTimeout(msgTimer);
    if (ms) msgTimer = setTimeout(() => { msg = null; render(); }, ms);
    render();
  }

  const setCap = (k, v) => Homey.setCapability(cfg, dev.id, k, v);
  async function setIfNeeded(k, v) { // indstil kun noget, robotten har og som er anderledes
    if (!has(k) || v == null) return;
    const avail = valuesOf(k);
    if (avail && !avail.includes(String(v))) return;
    if (String(val(k)) === String(v)) return;
    try { await setCap(k, String(v)); } catch (_) { /* fx hvis den ikke kan ændres lige nu; rengøringen startes alligevel */ }
  }

  function chosen() {
    const mode = pick('clean_mode', MODES, prefs.mode);
    // Indstillinger, der ikke bruges i den valgte tilstand, beholder robottens nuværende værdi.
    const keep = (k, p, opts) => (live && val(k) != null ? String(val(k)) : pick(k, opts, p));
    return {
      mode,
      suction: mode === '2' ? keep('suction_power', prefs.suction, SUCTION) : pick('suction_power', SUCTION, prefs.suction),
      water: mode === '0' ? keep('scrub_intensity', prefs.water, WATER) : pick('scrub_intensity', WATER, prefs.water),
      route: mode === '0' ? keep('mop_route', prefs.route, ROUTE) : pick('mop_route', ROUTE, prefs.route),
    };
  }

  async function start() {
    const ids = [...sel];
    const c = chosen();
    if (ids.length) {
      const args = { device: { id: dev.id, name: dev.name }, rooms: ids.join(','), repeat: Number(prefs.repeat) || 1,
        clean_mode: c.mode, suction_power: c.suction, scrub_intensity: c.water, mop_route: c.route };
      try {
        await Homey.runAppAction(cfg, APP, 'clean_rooms_with_config', args);
      } catch (e) {
        // Uden adgang til Flows kan ét rum stadig startes via enhedens rumvælger.
        if (!e.flowDenied || ids.length !== 1 || !has('clean_room_pick')) throw e;
        await setIfNeeded('clean_mode', c.mode); await setIfNeeded('suction_power', c.suction);
        await setIfNeeded('scrub_intensity', c.water); await setIfNeeded('mop_route', c.route);
        await setCap('clean_room_pick', ids[0]);
      }
      return `Startet: ${rooms().all.filter((x) => sel.has(x.id)).map((x) => x.name).join(', ')}`;
    }
    await setIfNeeded('clean_mode', c.mode); await setIfNeeded('suction_power', c.suction);
    await setIfNeeded('scrub_intensity', c.water); await setIfNeeded('mop_route', c.route);
    if (has('clean_full')) await setCap('clean_full', true);
    else await Homey.runAppAction(cfg, APP, 'clean_all', { device: { id: dev.id, name: dev.name } });
    return 'Startet: hele huset';
  }

  const ACTIONS = {
    pause: ['pause_clean', true, 'Sat på pause'], resume: ['pause_clean', false, 'Fortsætter'], stop: ['clean_full', false, 'Stoppet'],
    dock: ['dock', true, 'Kører hjem til dock'], locate: ['locate', true, 'Robotten siger hej 👋'],
    empty: ['empty_dustbin', true, 'Tømmer støvbeholderen'], wash: ['wash_mop', true, 'Vasker moppen'],
  };

  async function act(a) {
    if (a === 'all') { rooms().all.forEach((x) => sel.add(x.id)); render(); return; }
    if (a === 'none') { sel.clear(); render(); return; }
    if (a === 'info') { info(); return; }
    if (!live) {
      if (a === 'start') { demo.cleaning = true; demo.paused = false; demo.dock = false; }
      if (a === 'pause') demo.paused = true;
      if (a === 'resume') demo.paused = false;
      if (a === 'stop' || a === 'dock') { demo.cleaning = false; demo.paused = false; demo.dock = a === 'dock'; }
      flash(note ? 'Eksempel: intet blev sendt' : 'Eksempel: forbind Homey under ⚙️', 'info', 4000);
      return;
    }
    busy = a; render();
    try {
      let text;
      if (a === 'start') text = await start();
      else if (a === 'refresh') { await setCap('button.refresh_rooms', true); text = 'Henter rummene fra Roborock …'; }
      else { const [k, v, t] = ACTIONS[a]; await setCap(k, v); text = t; }
      busy = '';
      flash(`✓ ${text}`, 'ok');
      // Robotten er lidt om at melde ny status tilbage via cloud.
      [2500, 8000].forEach((ms) => setTimeout(() => window.dispatchEvent(new Event('homey-refresh')), ms));
    } catch (e) {
      busy = '';
      flash(e.message || 'Det lykkedes ikke', 'bad', 12000);
    }
  }

  function info() {
    const fmtH = (h) => (h == null ? '–' : h < 1 ? `${Math.round(h * 60)} min` : `${Math.round(h * 10) / 10} t`);
    const row = (k, t) => `<tr><td>${esc(k)}</td><td>${t}</td></tr>`;
    let rows = '';
    if (!live) rows = row('Status', 'Eksempel. Forbind Homey med appen Roborock Cloud for at se rigtige tal.');
    else {
      const bat = val('measure_battery');
      if (bat != null) rows += row('Batteri', `${Math.round(bat)} %${val('battery_charging_state') === 'charging' ? ' (lader)' : ''}`);
      if (val('clean_last') != null) rows += row('Sidste rengøring', `for ${fmtH(val('clean_last'))} siden`);
      if (val('clean_area') != null) rows += row('Areal sidste gang', `${Math.round(val('clean_area'))} m²`);
      if (val('clean_time') != null) rows += row('Tid sidste gang', fmtH(val('clean_time')));
      if (val('current_room')) rows += row('Rum lige nu', esc(val('current_room')));
      if (val('mop_attached') != null) rows += row('Moppe', val('mop_attached') ? 'Sat på' : 'Ikke sat på');
      CONSUMABLES.forEach(([k, t]) => { if (val(k) != null) rows += row(t, `<b class="${val(k) <= 10 ? 'rb-low' : ''}">${fmtH(val(k))} tilbage</b>`); });
      const r = rooms();
      rows += row('Rum fra Roborock', r.all.length ? esc(r.all.map((x) => x.name).join(', ')) : 'Ingen endnu. Tryk ↻ Rum');
      const miss = PLAN.filter((_, i) => !r.byPlan.has(i));
      if (miss.length) rows += row('Ikke fundet', esc(miss.map((p) => p.label).join(', ')));
    }
    const toggles = live && has('mop_dry') ? `<button type="button" class="pill-btn" data-rbdry="${val('mop_dry') ? '0' : '1'}">${val('mop_dry') ? 'Stop tørring af moppe' : 'Tør moppen nu'}</button>` : '';
    window.Dash.detail('🤖 Støvsuger', `<table class="rb-table">${rows}</table>${toggles ? `<div class="rb-acts">${toggles}</div>` : ''}`);
  }

  function onClick(e) {
    const roomEl = e.target.closest('[data-room]');
    if (roomEl && root.contains(roomEl)) {
      const id = roomEl.dataset.room;
      if (!id) { flash('Det rum findes ikke i Homey under det navn. Se ⓘ', 'warn'); return; }
      if (sel.has(id)) sel.delete(id); else sel.add(id);
      render();
      return;
    }
    const s = e.target.closest('.rb-seg [data-v]');
    if (s) {
      const k = s.closest('.rb-seg').dataset.k;
      prefs[k] = k === 'repeat' ? Number(s.dataset.v) : s.dataset.v;
      savePrefs(); render();
      return;
    }
    const a = e.target.closest('[data-act]');
    if (a && !a.disabled) act(a.dataset.act);
  }

  function mount(container) {
    if (!root) {
      root = document.createElement('section');
      root.className = 'rb';
      root.id = 'robot';
      root.setAttribute('aria-label', 'Støvsuger');
      root.addEventListener('click', onClick);
      // Tegn ikke om midt i et tryk, så trykket ikke forsvinder.
      root.addEventListener('pointerdown', () => { pressing = true; });
      const up = () => { if (!pressing) return; pressing = false; if (pending) setTimeout(render, 0); };
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
      window.matchMedia('(max-width: 768px)').addEventListener('change', render);
    }
    if (root.parentNode !== container) container.prepend(root);
  }

  // Hurtigknapper i toppen af Hjem: hele huset med Støvsug eller Støvsug + vask. Første tryk spørger, andet tryk starter.
  let quickArm = '';
  let quickTimer = 0;
  let quickBusy = '';
  function renderQuick() {
    const q = document.getElementById('robotQuick');
    if (!q) return;
    q.hidden = !live;
    if (!live) { q.innerHTML = ''; return; }
    const cleaning = val('is_cleaning') === true || val('pause_clean') === true;
    const modes = valuesOf('clean_mode');
    const b = (k, icon, text) => {
      const armed = quickArm === k;
      return `<button type="button" class="rq-btn${armed ? ' armed' : ''}" data-q="${k}"${quickBusy ? ' disabled' : ''}>${icon} ${esc(quickBusy === k ? 'Sender …' : armed ? 'Tryk igen for at starte' : text)}</button>`;
    };
    if (cleaning) {
      const [i, t] = stateOf();
      q.innerHTML = `<span class="rq-state">${i} ${esc(t)}</span>${b('dock', '🏠', 'Stop og kør hjem')}`;
    } else {
      q.innerHTML = (!modes || modes.includes('0') ? b('0', '🌀', 'Støvsug hele huset') : '') + (!modes || modes.includes('1') ? b('1', '✨', 'Støvsug + vask hele huset') : '');
    }
  }
  async function quickClick(e) {
    const btn = e.target.closest('[data-q]');
    if (!btn || btn.disabled || !live) return;
    const k = btn.dataset.q;
    if (quickArm !== k) {
      quickArm = k; clearTimeout(quickTimer);
      quickTimer = setTimeout(() => { quickArm = ''; renderQuick(); }, 4000);
      renderQuick(); return;
    }
    quickArm = ''; clearTimeout(quickTimer);
    quickBusy = k; renderQuick();
    try {
      if (k === 'dock') {
        try { await setCap('clean_full', false); } catch (_) { /* kører hjem alligevel */ }
        await setCap('dock', true);
      } else {
        await setIfNeeded('clean_mode', k);
        if (has('clean_full')) await setCap('clean_full', true);
        else await Homey.runAppAction(cfg, APP, 'clean_all', { device: { id: dev.id, name: dev.name } });
      }
      quickBusy = '';
      flash(k === 'dock' ? '✓ Kører hjem til dock' : `✓ Startet: hele huset (${k === '0' ? 'støvsug' : 'støvsug + vask'})`, 'ok');
      [2500, 8000].forEach((ms) => setTimeout(() => window.dispatchEvent(new Event('homey-refresh')), ms));
    } catch (err) {
      quickBusy = '';
      const q = document.getElementById('robotQuick');
      if (q) q.innerHTML = `<span class="rq-state bad">${esc(err.message || 'Det lykkedes ikke')}</span>`;
      setTimeout(renderQuick, 6000);
      return;
    }
    renderQuick();
  }
  const quickEl = document.getElementById('robotQuick');
  if (quickEl) quickEl.addEventListener('click', quickClick);

  // Kaldes fra app.js, hver gang Smarthome tegnes. devices = Homeys enheder, eller null i eksempel-tilstand.
  function update(container, devices, homeyCfg, opts = {}) {
    if (!container) return;
    mount(container);
    cfg = homeyCfg;
    const found = devices ? Object.values(devices).find(isRobot) : null;
    dev = found || null;
    live = !!found;
    note = devices && !found ? 'Fandt ingen Roborock i Homey. Installer appen "Roborock Cloud" i Homey og tilføj støvsugeren.' : '';
    root.hidden = !!opts.hidden;
    render();
    renderQuick();
  }

  window.Robot = { update, isRobot };
  window.dispatchEvent(new Event('robot-ready'));
})();
