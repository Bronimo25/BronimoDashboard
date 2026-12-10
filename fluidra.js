// Pool-varmepumpen (Swim & Fun inverter) fra Fluidra Pool-skyen via Supabase-funktionen "fluidra".
// Vises øverst på underfanen 🏊 Pool. Login (email/adgangskode til Fluidra Pool-appen) indtastes under ⚙️
// og gemmes krypteret i Supabase Vault. Strømforbruget kommer fra Homeys Shelly-stik "Varmepumpe".
(() => {
  'use strict';
  const { $, esc, LOCALE } = window.Dash;
  const tileEl = $('#heatpump');
  if (!tileEl) return; // ældre index.html i cachen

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

  function render() {
    if (state.configured === false) {
      tileEl.hidden = false;
      tileEl.innerHTML = `<div class="ins-head"><h3>♨️ Varmepumpe</h3></div>
        <div class="cal-empty">Forbind Fluidra Pool under ⚙️ for at se og styre varmepumpen.</div>`;
      return;
    }
    if (state.configured == null && !state.error) { tileEl.hidden = true; return; }
    tileEl.hidden = false;
    const d = hp();
    const plug = homeyPlug();
    const w = plug ? Number(plug.capabilitiesObj.measure_power.value) : null;
    const plugOff = plug && plug.capabilitiesObj.onoff && plug.capabilitiesObj.onoff.value === false;
    if (!d) {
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
    let pill;
    if (d.online === false) pill = '<span class="ins-pill bad">Offline</span>';
    else if (!h.on) pill = '<span class="ins-pill mut">Slukket</span>';
    else if (w != null && w > 50) pill = `<span class="ins-pill warn">${p && p.mode === 'cool' ? 'Køler' : 'Varmer'}</span>`;
    else pill = '<span class="ins-pill ok">Tændt</span>';
    const raw = Object.entries(d.raw || {}).sort((a, b) => Number(a[0]) - Number(b[0]))
      .map(([k, v]) => `<span>c${k}: ${esc(JSON.stringify(v.r))}${v.d != null && JSON.stringify(v.d) !== JSON.stringify(v.r) ? ` → ${esc(JSON.stringify(v.d))}` : ''}</span>`).join('');
    tileEl.innerHTML = `<div class="ins-head"><h3>♨️ ${esc(d.name || 'Varmepumpe')}</h3>${pill}
        <span class="ins-r">${waiting ? 'venter på pumpen… · ' : ''}${state.at ? `opdateret ${new Date(state.at).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' })}` : ''}</span></div>
      <div class="hp-body">
        <div class="hp-stat"><span class="stat-label">Vandtemperatur</span><b class="hp-big">${h.water != null ? `${fmt(h.water)}°` : '–'}</b>
          <span class="stat-sub">${w != null ? `Strøm nu ${fmt(w, 0)} W` : '&nbsp;'}</span></div>
        <div class="hp-stat"><span class="stat-label">Ønsket temperatur</span>
          <div class="hp-target"><button type="button" class="pill-btn" data-hp="minus" aria-label="Lavere">−</button>
          <b class="hp-big">${target != null ? `${fmt(target, target % 1 ? 1 : 0)}°` : '–'}</b>
          <button type="button" class="pill-btn" data-hp="plus" aria-label="Højere">+</button></div></div>
        <div class="hp-ctl">
          <button type="button" class="hp-power${on ? ' on' : ''}" data-hp="power">${on ? '⏻ Tændt' : '⏻ Slukket'}</button>
          <div class="seg">${MODES.map(([k, t]) => `<button type="button" class="seg-btn${p && p.mode === k ? ' active' : ''}" data-hp-mode="${k}">${t}</button>`).join('')}</div>
          <div class="seg">${KINDS.map(([k, t]) => `<button type="button" class="seg-btn${p && p.kind === k ? ' active' : ''}" data-hp-kind="${k}"${p && p.mode === 'auto' && k !== 'smart' ? ' disabled' : ''}>${t}</button>`).join('')}</div>
        </div>
      </div>
      ${state.error ? `<div class="settings-status err">${esc(state.error)}</div>` : ''}
      <details class="hp-raw"><summary>Rå værdier fra Fluidra (${esc(d.id)})</summary><div>${raw || 'ingen'}</div></details>`;
  }

  async function load(fresh = false) {
    try {
      const r = await call({ path: fresh ? 'fluidra?fresh=1' : 'fluidra' });
      state = { configured: !!r.configured, devices: r.devices || [], error: '', at: Date.now() };
    } catch (e) {
      state.error = e.message; if (state.configured == null) state.configured = true;
    }
    render();
  }

  async function set(what, value) {
    const d = hp(); if (!d || busy) return;
    busy = true;
    // Vis ændringen med det samme; pumpen bekræfter den ved næste hentning
    if (what === 'on') d.heatpump.desiredOn = !!value;
    if (what === 'preset') d.heatpump.desiredPresetValue = value;
    if (what === 'target') d.heatpump.desiredTarget = value;
    render();
    try {
      await call({ body: { action: 'set', device: d.id, what, value } });
      state.error = '';
    } catch (e) { state.error = e.message; }
    busy = false; pendingTarget = null; render();
    [4000, 15000, 45000].forEach((ms) => setTimeout(() => load(true), ms));
  }

  tileEl.addEventListener('click', (e) => {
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
      if (s.configured) load(); else render();
    } catch (e) { state.error = e.message; render(); }
  });
  // Hver 2. minut mens Pool-fanen er fremme, ellers hvert 10. minut
  setInterval(() => { if (state.configured && (visible() || Date.now() - state.at > 10 * 60000)) load(); }, 2 * 60000);
  window.addEventListener('homey-updated', () => { if (state.configured) render(); });
  $('#shSub').addEventListener('click', () => setTimeout(() => { if (visible() && state.configured && Date.now() - state.at > 60000) load(); }, 0));
})();
