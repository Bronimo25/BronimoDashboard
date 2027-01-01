// Pool-varmepumpen (Swim & Fun inverter) fra Fluidra Pool-skyen via Supabase-funktionen "fluidra".
// Vises øverst på underfanen 🏊 Pool. Login (email/adgangskode til Fluidra Pool-appen) indtastes under ⚙️
// og gemmes krypteret i Supabase Vault. Strømforbruget kommer fra Homeys Shelly-stik "Varmepumpe".
(() => {
  'use strict';
  const { $, esc, LOCALE } = window.Dash;
  // Kortet bor i Pool-gitteret (#pool), som insight.js tegner forfra; mount() sætter det ind igen øverst.
  const tileEl = document.createElement('section');
  tileEl.id = 'heatpump'; tileEl.className = 'ins-tile hp-tile'; tileEl.hidden = true;
  function mount() { const g = $('#pool'); if (g && g.firstChild !== tileEl) g.prepend(tileEl); }
  window.Fluidra = { mount };

  // Komponent 14 på LG-varmepumper: værdi -> retning og type
  const PRESET = [
    { mode: 'heat', kind: 'smart' }, { mode: 'cool', kind: 'smart' }, { mode: 'auto', kind: 'smart' },
    { mode: 'heat', kind: 'boost' }, { mode: 'heat', kind: 'silence' }, { mode: 'cool', kind: 'boost' }, { mode: 'cool', kind: 'silence' },
  ];
  const presetValue = (mode, kind) => (mode === 'auto' ? 2 : PRESET.findIndex((p) => p.mode === mode && p.kind === kind));
  const MODES = [['heat', '🔥 Varme'], ['cool', '❄️ Køl'], ['auto', '🔄 Auto']];
  const KINDS = [['smart', 'Smart'], ['boost', 'Boost'], ['silence', 'Silence']];

  let state = { configured: null, devices: [], error: '', at: 0 };
  let pendingTarget = null; let targetTimer = null; let busy = false;

  const fmt = (n, d = 1) => Number(n).toLocaleString(LOCALE, { maximumFractionDigits: d, minimumFractionDigits: d });
  const hp = () => state.devices.find((d) => d.heatpump) || null;
  const visible = () => $('main.grid').dataset.tab === 'smarthome' && !$('#poolPane').hidden && !document.hidden;

  async function call(opts = {}) {
    const { data, error } = await window.sb.functions.invoke(opts.path || 'fluidra', opts.body ? { method: 'POST', body: opts.body } : { method: 'GET' });
    if (error) {
      let msg = 'Fluidra svarer ikke';
      try { const j = await error.context.json(); if (j.error) msg = j.error; } catch { /* ignorer */ }
      throw new Error(msg);
    }
    return data;
  }

  // Strømmen fra Homeys Shelly-stik på varmepumpen
  function homeyPlug() {
    const devs = window.Dash.homeyDevices ? Object.values(window.Dash.homeyDevices() || {}) : [];
    return devs.find((d) => /varmepumpe/i.test(d.name) && d.capabilitiesObj && d.capabilitiesObj.measure_power) || null;
  }

  // Poolen set oppefra (egen tegning). Vandet bølger, og ved varme lyser det varmt i kanten.
  const POOL_SVG = `<svg class="hp-art" viewBox="0 0 400 300" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs>
      <linearGradient id="hpWater" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3fb4e8"/><stop offset="1" stop-color="#1a78c2"/></linearGradient>
      <radialGradient id="hpWarm" cx=".5" cy=".5" r=".7"><stop offset=".55" stop-color="#ffb347" stop-opacity="0"/><stop offset="1" stop-color="#ff9a1f" stop-opacity=".55"/></radialGradient>
      <pattern id="hpWave" width="60" height="22" patternUnits="userSpaceOnUse">
        <path d="M0 11 Q15 3 30 11 T60 11" fill="none" stroke="#bfe9ff" stroke-opacity=".45" stroke-width="2"/>
        <animateTransform attributeName="patternTransform" type="translate" from="0 0" to="60 22" dur="9s" repeatCount="indefinite"/>
      </pattern>
      <pattern id="hpTile" width="24" height="24" patternUnits="userSpaceOnUse"><rect width="24" height="24" fill="#e8dcc4"/><path d="M24 0V24H0" fill="none" stroke="#d6c7aa" stroke-width="1"/></pattern>
    </defs>
    <rect width="400" height="300" fill="#4f7d45"/>
    <rect x="30" y="34" width="340" height="236" rx="6" fill="url(#hpTile)"/>
    <rect x="70" y="20" width="52" height="22" rx="4" fill="#f4ecdc"/><rect x="140" y="20" width="52" height="22" rx="4" fill="#f4ecdc"/>
    <g class="hp-water">
      <rect x="62" y="64" width="276" height="176" rx="10" fill="#d9eef7"/>
      <rect x="70" y="72" width="260" height="160" rx="6" fill="url(#hpWater)"/>
      <rect x="70" y="72" width="260" height="160" rx="6" fill="url(#hpWave)"/>
      <rect x="80" y="82" width="46" height="60" rx="4" fill="#9fdcf5" fill-opacity=".55"/>
      <rect class="hp-warm" x="70" y="72" width="260" height="160" rx="6" fill="url(#hpWarm)"/>
    </g>
    <g fill="#2f5e33"><circle cx="18" cy="24" r="34"/><circle cx="392" cy="20" r="30"/><circle cx="12" cy="282" r="30"/><circle cx="388" cy="288" r="36"/><circle cx="300" cy="10" r="22"/></g>
    <g fill="#3d7440"><circle cx="30" cy="16" r="20"/><circle cx="380" cy="300" r="20"/><circle cx="24" cy="276" r="16"/></g>
  </svg>`;
  const FLAME = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 20c-2-3 2-5 0-8M12 20c-2-3 2-5 0-8M17 20c-2-3 2-5 0-8" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';
  const POWER = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v8M6.3 7.2a7.5 7.5 0 1 0 11.4 0" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>';

  function render() {
    mount();
    if (tileEl.contains(document.activeElement) && document.activeElement.tagName === 'SELECT') return; // man er ved at vælge et tidspunkt
    if (state.configured === false) {
      tileEl.hidden = false; tileEl.className = 'ins-tile hp-tile hp-empty';
      tileEl.innerHTML = `<div class="ins-head"><h3>♨️ Varmepumpe</h3></div>
        <div class="cal-empty">Forbind Fluidra Pool under ⚙️ Indstillinger for at se og styre varmepumpen.</div>`;
      return;
    }
    if (state.configured == null && !state.error) { tileEl.hidden = true; return; }
    tileEl.hidden = false;
    const d = hp();
    const plug = homeyPlug();
    const w = plug ? Number(plug.capabilitiesObj.measure_power.value) : null;
    const plugOff = plug && plug.capabilitiesObj.onoff && plug.capabilitiesObj.onoff.value === false;
    if (!d) {
      tileEl.className = 'ins-tile hp-tile hp-empty';
      tileEl.innerHTML = `<div class="ins-head"><h3>♨️ Varmepumpe</h3></div>
        <div class="cal-empty">${esc(state.error || (state.devices.length ? 'Fandt ingen varmepumpe på Fluidra-kontoen.' : 'Henter varmepumpen…'))}
        ${plugOff ? '<br>Stikket "Varmepumpe" i Homey er slukket, så varmepumpen har ingen strøm.' : ''}</div>`;
      return;
    }
    const h = d.heatpump;
    const on = h.desiredOn != null ? h.desiredOn : h.on;
    const pv = h.desiredPresetValue != null ? h.desiredPresetValue : h.presetValue;
    const p = PRESET[pv] || null;
    const target = pendingTarget != null ? pendingTarget : h.desiredTarget != null ? h.desiredTarget : h.target;
    const waiting = (h.desiredOn != null && h.desiredOn !== h.on) || (h.desiredPresetValue != null && h.desiredPresetValue !== h.presetValue)
      || (h.desiredTarget != null && h.target != null && Math.abs(h.desiredTarget - h.target) > 0.05);
    const cooling = p && p.mode === 'cool';
    const running = h.on && (w == null || w > 50);
    // Status under temperaturen
    let st; let stCls;
    const tgt = target != null ? `${fmt(target, target % 1 ? 1 : 0)}°` : '';
    if (d.online === false) { st = ['Offline', plugOff ? 'Stikket i Homey er slukket' : 'Varmepumpen svarer ikke i Fluidra']; stCls = 'off'; }
    else if (!h.on) { st = ['Slukket', waiting ? 'Tænder…' : 'Varmepumpen er slukket']; stCls = 'off'; }
    else if (running && w != null) { st = [cooling ? 'Køler' : 'Varmer', `Kører med ${fmt(w, 0)} W · mål ${tgt}`]; stCls = cooling ? 'cool' : 'heat'; }
    else if (running) { st = ['Tændt', `Mål ${tgt}`]; stCls = cooling ? 'cool' : 'heat'; }
    else if (h.water != null && target != null && h.water >= target - 0.2 && !cooling) { st = ['Måltemperatur nået', `Vandet er ${fmt(h.water)}°, kompressoren hviler`]; stCls = 'idle'; }
    else { st = ['Tændt', `Kompressoren hviler · mål ${tgt}`]; stCls = 'idle'; }
    const updated = state.at ? new Date(state.at).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' }) : '';
    tileEl.className = `ins-tile hp-tile hp-${stCls}`;
    tileEl.innerHTML = `<div class="hp-pic">${POOL_SVG}
        <span class="hp-name">♨️ ${esc(d.name || 'Varmepumpe')}</span>
        <span class="hp-upd">${waiting ? 'venter på pumpen… · ' : ''}${updated ? `opdateret ${updated}` : ''}</span></div>
      <div class="hp-a">
        <span class="hp-lbl">Vandtemperatur</span>
        <b class="hp-water-t">${h.water != null ? `${fmt(h.water)}°` : '–'}</b>
        <span class="hp-sub">${w != null ? `⚡ ${fmt(w, 0)} W lige nu` : '&nbsp;'}</span>
        <hr>
        <span class="hp-lbl">Ønsket temperatur</span>
        <div class="hp-target">
          <button type="button" data-hp="minus" aria-label="Lavere">−</button>
          <b>${tgt || '–'}</b>
          <button type="button" data-hp="plus" aria-label="Højere">+</button>
        </div>
        <div class="hp-status"><i>${stCls === 'heat' ? FLAME : stCls === 'cool' ? '❄️' : stCls === 'off' ? '⏸️' : '✓'}</i><div><b>${esc(st[0])}</b><small>${esc(st[1])}</small></div></div>
      </div><div class="hp-b">
        <div class="hp-onoff">
          <button type="button" class="${on ? 'act' : ''}" data-hp="${on ? '' : 'power'}"><span class="hp-pw">${POWER}</span>Tændt</button>
          <button type="button" class="${on ? '' : 'act'}" data-hp="${on ? 'power' : ''}">Slukket</button>
        </div>
        <div class="hp-modes">
          <div class="seg">${MODES.map(([k, t]) => `<button type="button" class="seg-btn${p && p.mode === k ? ' active' : ''}" data-hp-mode="${k}">${t}</button>`).join('')}</div>
          <div class="seg">${KINDS.map(([k, t]) => `<button type="button" class="seg-btn${p && p.kind === k ? ' active' : ''}" data-hp-kind="${k}"${p && p.mode === 'auto' && k !== 'smart' ? ' disabled' : ''}>${t}</button>`).join('')}</div>
        </div>
        ${state.error ? `<div class="settings-status err">${esc(state.error)}</div>` : ''}
      </div>
      <div class="hp-sched">${schedHtml()}</div>`;
  }

  /* ---------- Tidsplan (tabel fluidra_schedule; pg_cron kalder edge-funktionen hvert 5. min) ---------- */
  const DAYS = ['M', 'T', 'O', 'T', 'F', 'L', 'S'];
  const DAY_NAMES = ['mandag', 'tirsdag', 'onsdag', 'torsdag', 'fredag', 'lørdag', 'søndag'];
  let rules = null; // null = ikke hentet
  const hhmm = (t) => String(t || '').slice(0, 5);
  const toMin = (t) => { const [a, b] = hhmm(t).split(':').map(Number); return a * 60 + b; };
  // Næste skifte inden for en uge
  function nextEvent() {
    const on = (rules || []).filter((r) => r.enabled && r.days && r.days.length);
    if (!on.length) return null;
    const now = new Date(); let best = null;
    for (let i = 0; i < 8; i++) {
      const day = new Date(now); day.setDate(now.getDate() + i); day.setHours(0, 0, 0, 0);
      const wd = ((day.getDay() + 6) % 7) + 1; const prevWd = wd === 1 ? 7 : wd - 1;
      for (const r of on) {
        const s = toMin(r.start_time), e = toMin(r.stop_time);
        const cand = [];
        if (r.days.includes(wd)) cand.push(['tænder', s, r.target]);
        if (e > s ? r.days.includes(wd) : r.days.includes(prevWd)) cand.push(['slukker', e, null]);
        for (const [k, m, t] of cand) {
          const at = new Date(day.getTime() + m * 60000);
          if (at > now && (!best || at < best.at)) best = { k, at, t };
        }
      }
      if (best) break;
    }
    return best;
  }
  // Kvarterer 00:00–23:45 (altid 24-timers ur, uanset browserens sprog)
  const QUARTERS = Array.from({ length: 96 }, (_, i) => `${String(Math.floor(i / 4)).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}`);
  function timeSel(v, key, label) {
    const cur = hhmm(v); const opts = QUARTERS.includes(cur) ? QUARTERS : [cur, ...QUARTERS];
    return `<select data-r="${key}" aria-label="${label}">${opts.map((q) => `<option${q === cur ? ' selected' : ''}>${q}</option>`).join('')}</select>`;
  }
  function schedHtml() {
    if (rules == null) return '<span class="hp-lbl">⏰ Tidsplan</span><div class="hint">Henter…</div>';
    const n = nextEvent();
    const when = n ? (() => {
      const d0 = new Date(); d0.setHours(0, 0, 0, 0); const diff = Math.round((new Date(n.at).setHours(0, 0, 0, 0) - d0) / 86400000);
      const day = diff === 0 ? 'i dag' : diff === 1 ? 'i morgen' : DAY_NAMES[(n.at.getDay() + 6) % 7];
      return `Næste: ${n.k} ${day} kl. ${n.at.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' })}${n.t != null ? ` (${fmt(n.t, n.t % 1 ? 1 : 0)}°)` : ''}`;
    })() : 'Ingen aktive tider';
    const rows = rules.map((r) => `<div class="hps-row${r.enabled ? '' : ' off'}" data-rule="${esc(r.id)}">
        <label class="hps-sw" title="Slå til/fra"><input type="checkbox" data-r="enabled"${r.enabled ? ' checked' : ''}><i></i></label>
        <div class="hps-days">${DAYS.map((t, i) => `<button type="button" class="${r.days.includes(i + 1) ? 'on' : ''}" data-r="day" data-day="${i + 1}" title="${DAY_NAMES[i]}">${t}</button>`).join('')}</div>
        <div class="hps-time">${timeSel(r.start_time, 'start_time', 'Tænd kl.')}<span>–</span>${timeSel(r.stop_time, 'stop_time', 'Sluk kl.')}</div>
        <div class="hps-tgt"><button type="button" data-r="tminus" aria-label="Lavere">−</button><b>${r.target != null ? `${fmt(r.target, r.target % 1 ? 1 : 0)}°` : 'uænd.'}</b><button type="button" data-r="tplus" aria-label="Højere">+</button></div>
        <button type="button" class="hps-del" data-r="del" aria-label="Slet">✕</button>
      </div>`).join('');
    return `<div class="hps-head"><span class="hp-lbl">⏰ Tidsplan</span><span class="hps-next">${esc(when)}</span></div>
      ${rows || '<div class="hint">Vælg dage og tidspunkter, så tænder og slukker varmepumpen af sig selv.</div>'}
      <button type="button" class="hps-add" data-r="add">＋ Tilføj tid</button>
      <div class="hint hps-note">Tænder eller slukker du selv, gælder det til næste skifte i tidsplanen.</div>`;
  }
  async function loadRules() {
    const { data, error } = await window.sb.from('fluidra_schedule').select('*').order('created_at');
    if (!error) { rules = (data || []).map((r) => ({ ...r, target: r.target == null ? null : Number(r.target) })); render(); }
  }
  async function saveRule(r, patch) {
    Object.assign(r, patch); render();
    const { error } = await window.sb.from('fluidra_schedule').update(patch).eq('id', r.id);
    if (error) { state.error = 'Kunne ikke gemme tidsplanen'; loadRules(); }
  }
  const tgtTimers = new Map();

  async function load(fresh = false) {
    try {
      const r = await call({ path: fresh ? 'fluidra?fresh=1' : 'fluidra' });
      state = { configured: !!r.configured, devices: r.devices || [], error: '', at: Date.now() };
    } catch (e) {
      state.error = e.message; if (state.configured == null) state.configured = true;
    }
    render();
  }

  // Én kommando ad gangen til pumpen. Det nyeste ønske af hver slags venter i kø, så intet tryk går tabt.
  const queued = new Map();
  async function set(what, value) {
    const d = hp(); if (!d || value == null) return;
    // Vis ændringen med det samme; pumpen bekræfter den ved næste hentning
    if (what === 'on') d.heatpump.desiredOn = !!value;
    if (what === 'preset') d.heatpump.desiredPresetValue = value;
    if (what === 'target') d.heatpump.desiredTarget = value;
    render();
    if (busy) { queued.set(what, value); return; }
    busy = true;
    try {
      await call({ body: { action: 'set', device: d.id, what, value } });
      state.error = '';
    } catch (e) { state.error = e.message; }
    busy = false;
    if (what === 'target' && pendingTarget === value) pendingTarget = null; // et nyere tryk bliver stående
    render();
    const [next] = queued;
    if (next) { queued.delete(next[0]); set(next[0], next[1]); return; }
    [4000, 15000, 45000].forEach((ms) => setTimeout(() => load(true), ms));
  }

  tileEl.addEventListener('click', async (e) => {
    const rb = e.target.closest('[data-r]');
    if (rb && rb.tagName === 'BUTTON') {
      if (rb.dataset.r === 'add') {
        const h = hp() && hp().heatpump;
        const { error } = await window.sb.from('fluidra_schedule').insert({ days: [1, 2, 3, 4, 5, 6, 7], start_time: '08:00', stop_time: '20:00', target: h && h.target != null ? h.target : null });
        if (error) state.error = 'Kunne ikke gemme tidsplanen';
        loadRules(); return;
      }
      const row = rb.closest('[data-rule]'); const r = row && (rules || []).find((x) => x.id === row.dataset.rule); if (!r) return;
      if (rb.dataset.r === 'del') { rules = rules.filter((x) => x !== r); render(); await window.sb.from('fluidra_schedule').delete().eq('id', r.id); return; }
      if (rb.dataset.r === 'day') {
        const n = Number(rb.dataset.day); const days = r.days.includes(n) ? r.days.filter((x) => x !== n) : [...r.days, n].sort();
        saveRule(r, { days }); return;
      }
      if (rb.dataset.r === 'tminus' || rb.dataset.r === 'tplus') {
        const cur = r.target != null ? r.target : (hp() && hp().heatpump.target) || 28;
        r.target = Math.max(10, Math.min(40, Math.round(cur) + (rb.dataset.r === 'tplus' ? 1 : -1))); render();
        clearTimeout(tgtTimers.get(r.id));
        tgtTimers.set(r.id, setTimeout(() => saveRule(r, { target: r.target }), 1000));
      }
      return;
    }
    const d = hp(); if (!d) return;
    const h = d.heatpump;
    const b = e.target.closest('[data-hp], [data-hp-mode], [data-hp-kind]');
    if (!b || b.disabled) return;
    const pv = h.desiredPresetValue != null ? h.desiredPresetValue : h.presetValue;
    const p = PRESET[pv] || { mode: 'heat', kind: 'smart' };
    if (b.dataset.hp === 'power') { set('on', !(h.desiredOn != null ? h.desiredOn : h.on)); return; }
    if (b.dataset.hp === 'minus' || b.dataset.hp === 'plus') {
      const cur = pendingTarget != null ? pendingTarget : (h.desiredTarget != null ? h.desiredTarget : h.target);
      if (cur == null) return;
      pendingTarget = Math.max(10, Math.min(40, Math.round(cur) + (b.dataset.hp === 'plus' ? 1 : -1)));
      render();
      clearTimeout(targetTimer);
      targetTimer = setTimeout(() => set('target', pendingTarget), 1200); // vent til man er færdig med at trykke
      return;
    }
    if (b.dataset.hpMode) { const v = presetValue(b.dataset.hpMode, b.dataset.hpMode === 'auto' ? 'smart' : p.kind); if (v >= 0 && v !== pv) set('preset', v); return; }
    if (b.dataset.hpKind) { const v = presetValue(p.mode === 'auto' ? 'heat' : p.mode, b.dataset.hpKind); if (v >= 0 && v !== pv) set('preset', v); }
  });

  tileEl.addEventListener('change', (e) => {
    const inp = e.target.closest('[data-r]'); const row = inp && inp.closest('[data-rule]');
    const r = row && (rules || []).find((x) => x.id === row.dataset.rule); if (!r) return;
    if (inp.dataset.r === 'enabled') saveRule(r, { enabled: inp.checked });
    if ((inp.dataset.r === 'start_time' || inp.dataset.r === 'stop_time') && inp.value) saveRule(r, { [inp.dataset.r]: inp.value });
  });

  /* ---------- ⚙️ Indstillinger ---------- */
  const msg = (t, kind = '') => { const m = $('#fluidraMsg'); if (m) { m.textContent = t || ''; m.className = `settings-status ${kind}`; } };
  if ($('#fluidraSave')) {
    $('#fluidraSave').addEventListener('click', async () => {
      const email = $('#fluidraUser').value.trim();
      const password = $('#fluidraPass').value;
      if (!email || !password) { msg('Udfyld email og adgangskode.', 'err'); return; }
      msg('Logger ind hos Fluidra…');
      try {
        const r = await call({ body: { action: 'save', email, password } });
        $('#fluidraPass').value = ''; $('#fluidraUser').value = ''; $('#fluidraUser').placeholder = r.email;
        state = { configured: true, devices: r.devices || [], error: '', at: Date.now() };
        loadRules();
        const n = state.devices.filter((d) => d.heatpump).length;
        msg(`Forbundet som ${r.email} · ${state.devices.length} enheder${n ? ', heraf varmepumpe' : ', men ingen varmepumpe fundet'}`, 'ok');
        render();
      } catch (e) { msg(e.message, 'err'); }
    });
    $('#fluidraClear').addEventListener('click', async () => {
      try {
        await call({ body: { action: 'clear' } });
        $('#fluidraUser').placeholder = 'navn@eksempel.dk';
        state = { configured: false, devices: [], error: '', at: 0 };
        msg('Fluidra er fjernet.'); render();
      } catch (e) { msg(e.message, 'err'); }
    });
  }

  /* ---------- Hent ---------- */
  window.Auth.onReady(async () => {
    try {
      const s = await call({ path: 'fluidra?action=status' });
      if (s.configured && $('#fluidraUser')) { $('#fluidraUser').placeholder = s.email; msg(`Forbundet som ${s.email}`, 'ok'); }
      state.configured = !!s.configured;
      if (s.configured) { load(); loadRules(); } else render();
    } catch (e) { state.error = e.message; render(); }
  });
  // Hver 2. minut mens Pool-fanen er fremme, ellers hvert 10. minut
  setInterval(() => { if (state.configured && (visible() || Date.now() - state.at > 10 * 60000)) { load(); loadRules(); } }, 2 * 60000);
  window.addEventListener('homey-updated', () => { if (state.configured) render(); });
  document.addEventListener('dash:tab', () => setTimeout(() => { if (visible() && state.configured && Date.now() - state.at > 60000) load(); }, 0));
})();
