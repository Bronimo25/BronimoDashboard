// Robotklipperen (Navimow H1500E) på Smarthome ved siden af støvsugeren: havekort med position og klippespor,
// valg af områder og start/pause/kør hjem. Data kommer fra Supabase-funktionen "navimow", som taler med Navimow-appens sky.
// Havens omrids hentes derfra og må ikke ligge her, for repoet er offentligt.
(() => {
  'use strict';
  const { $, esc, LOCALE } = window.Dash;
  const slot = $('#mowerSlot');
  const el = document.createElement('div');
  el.className = 'rb mw'; el.hidden = true;
  if (slot) slot.append(el);

  const TRAIL_KEY = 'bronimo.mower.trail';
  let data = null; // svaret fra funktionen; { configured: false } når login mangler
  let map = null; let rev = ''; const spots = new Map(); // havekortet, og hvor områdernes navne skal stå
  let error = ''; let loadedAt = 0;
  let sel = new Set();
  let busy = ''; let armed = false; let armTimer = null; let msg = null; let msgTimer = null;
  let showTrail = localStorage.getItem(TRAIL_KEY) !== '0';

  const visible = () => $('main.grid').dataset.tab === 'smarthome' && el.offsetParent !== null && !document.hidden;
  const active = () => !!data && (data.activity === 'mowing' || data.activity === 'returning');

  async function call(path, body) {
    const { data: r, error: e } = await window.sb.functions.invoke(path, body ? { method: 'POST', body } : { method: 'GET' });
    if (e) {
      let text = 'Navimow svarer ikke';
      try { const j = await e.context.json(); if (j.error) text = j.error; } catch { /* ingen forklaring med */ }
      throw new Error(text);
    }
    return r;
  }

  /* ---------- Tekster ---------- */
  const STATE = {
    docked: ['🏠', 'I ladestation', 'ok'], charging: ['🔌', 'Lader', 'ok'], idle: ['💤', 'Holder stille', ''], mowing: ['🌱', 'Klipper', 'busy'],
    paused: ['⏸️', 'På pause', 'warn'], returning: ['🏠', 'Kører hjem', 'busy'], error: ['⚠️', 'Fejl', 'bad'], editing: ['✏️', 'Kortet rettes', ''], unknown: ['❔', 'Ukendt', ''],
  };
  function stateOf(d) {
    if (d.online === false) return ['📡', 'Ikke forbundet', 'warn'];
    return STATE[d.activity] || STATE.unknown;
  }
  function ago(at, now = Date.now()) {
    const s = Math.max(0, Math.round((now - at) / 1000));
    if (s < 60) return `${s} sek. siden`;
    if (s < 3600) return `${Math.round(s / 60)} min. siden`;
    if (s < 86400) return `${Math.round(s / 3600)} t. siden`;
    return `d. ${new Date(at).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' })}`;
  }
  function nextText(n, now = new Date()) {
    if (!n) return '';
    const at = new Date(now); at.setDate(now.getDate() + n.days);
    const day = n.days === 0 ? 'I dag' : n.days === 1 ? 'I morgen' : window.Dash.cap(at.toLocaleDateString(LOCALE, { weekday: 'long' }));
    return `${day} kl. ${String(Math.floor(n.min / 60)).padStart(2, '0')}.${String(n.min % 60).padStart(2, '0')}`;
  }
  // Ligger punktet inde i området?
  function inside([x, y], pts) {
    let hit = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[j];
      if ((ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) hit = !hit;
    }
    return hit;
  }
  const atHome = (d) => d.activity === 'docked' || d.activity === 'charging';
  const nameOf = (z) => z.name || `Område ${map.zones.indexOf(z) + 1}`;

  /* ---------- Kortet ---------- */
  // Havens meter regnes om til en tegning, der er 1000 enheder bred. Nord-aksen vender opad, så y vendes om.
  function frame(m) {
    const all = [...m.zones.flatMap((z) => z.points), ...m.paths.flat(), ...(m.dock ? [[m.dock.x, m.dock.y]] : [])];
    const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
    const x0 = Math.min(...xs), y1 = Math.max(...ys);
    const w = Math.max(...xs) - x0 || 1, h = y1 - Math.min(...ys) || 1;
    const k = 1000 / Math.max(w, h);
    return { k, w: w * k, h: h * k, at: (x, y) => [Math.round((x - x0) * k * 10) / 10, Math.round((y1 - y) * k * 10) / 10] };
  }
  const path = (f, pts, close) => `M${pts.map((p) => f.at(p[0], p[1]).join(' ')).join('L')}${close ? 'Z' : ''}`;
  // Sporet brydes, hvor klipperen har været tavs så længe, at en lige streg ville være gætværk.
  function trailPath(f, pts) {
    let d = ''; let last = null;
    for (const p of pts) { d += `${last && Math.hypot(p[0] - last[0], p[1] - last[1]) <= 8 ? 'L' : 'M'}${f.at(p[0], p[1]).join(' ')}`; last = p; }
    return d;
  }
  // Afstanden fra et punkt til en streg
  function gap([x, y], [ax, ay], [bx, by]) {
    const dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(x - ax - t * dx, y - ay - t * dy);
  }
  // Et sted at skrive navnet: punktet i området, der er længst fra kanten og fra de forbudte zoner. Giver [x, y, afstand].
  function labelSpot(pts, blocked = []) {
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0;
    const edges = [pts, ...blocked].flatMap((q) => q.map((p, i) => [p, q[(i + 1) % q.length]]));
    let best = [0, 0, 0];
    for (let i = 1; i < 20; i++) {
      for (let j = 1; j < 20; j++) {
        const p = [x0 + (w * i) / 20, y0 + (h * j) / 20];
        if (!inside(p, pts) || blocked.some((q) => inside(p, q))) continue;
        let near = Infinity;
        for (const [a, c] of edges) { near = Math.min(near, gap(p, a, c)); if (near <= best[2]) break; }
        if (near > best[2]) best = [...p, near];
      }
    }
    return best;
  }

  function mapSvg(d) {
    const f = frame(map);
    const cover = Object.fromEntries((d.zones || []).map((z) => [z.id, z.pct]));
    const running = active() || d.activity === 'paused';
    const zones = map.zones.map((z) => `<path class="mw-zone${sel.has(z.id) ? ' on' : ''}" data-zone="${z.id}" d="${path(f, z.points, true)}" role="button" aria-pressed="${sel.has(z.id)}" aria-label="${esc(nameOf(z))}"><title>${esc(nameOf(z))}</title></path>`).join('');
    const labels = map.zones.map((z) => {
      const [x, y, room] = spots.get(z.id);
      if (room * f.k < 45) return ''; // for smalt til tekst
      const [px, py] = f.at(x, y);
      const pct = running && cover[z.id] != null ? `<tspan x="${px}" dy="34" class="sm">${Math.round(cover[z.id])} %</tspan>` : '';
      return `<text x="${px}" y="${py}">${esc(z.name)}${pct}</text>`;
    }).join('');
    const dock = map.dock ? `<g class="mw-dock" transform="translate(${f.at(map.dock.x, map.dock.y).join(' ')})"><title>Ladestation</title><circle r="20"/><path d="M-10 2L0-9L10 2V10H-10Z"/></g>` : '';
    const p = atHome(d) && map.dock ? { ...map.dock, heading: null, current: true } : d.pose;
    // Retningen er i radianer mod uret fra x-aksen; tegningen vender y om
    const robot = p ? `<g class="mw-bot${p.current ? '' : ' old'}${d.activity === 'mowing' ? ' run' : ''}" transform="translate(${f.at(p.x, p.y).join(' ')})"><title>Klipperen</title><circle class="halo" r="40"/><circle class="body" r="24"/>
      ${p.heading != null ? `<path d="M-8-10L12 0L-8 10L-3 0Z" transform="rotate(${Math.round((-p.heading * 180) / Math.PI)})"/>` : '<circle class="dot" r="7"/>'}</g>` : '';
    return `<svg class="rb-svg mw-svg" viewBox="-44 -44 ${Math.round(f.w + 88)} ${Math.round(f.h + 88)}" preserveAspectRatio="xMidYMid meet">
      ${map.paths.map((t) => `<path class="mw-path" d="${path(f, t)}"/>`).join('')}${zones}
      ${showTrail && d.trail && d.trail.length ? `<path class="mw-trail" d="${trailPath(f, d.trail)}"/>` : ''}
      ${map.blocked.map((b) => `<path class="mw-no" d="${path(f, b, true)}"/>`).join('')}
      <g class="mw-names">${labels}</g>${dock}${robot}</svg>`;
  }

  /* ---------- Kortet på siden ---------- */
  const head = (extra = '') => `<div class="rb-head"><span class="rb-title">🌱 Robotklipper</span>${extra}</div>`;
  function render() {
    if (!slot || (!data && !error)) return;
    el.hidden = false;
    if (!data || !data.configured) {
      el.innerHTML = `<div class="rb-side">${head()}<div class="rb-panel"><span>${esc(error || 'Log ind på Navimow under ⚙️ for at se og styre klipperen.')}</span></div></div>`;
    } else {
      const d = data;
      const [icon, text, cls] = stateOf(d);
      const p = d.pose;
      const zone = p && map ? map.zones.find((z) => inside([p.x, p.y], z.points)) : null;
      const home = atHome(d);
      const posText = home ? (d.activity === 'charging' ? 'Lader op' : 'Klar') : !p ? 'Ingen position endnu' : p.current && p.at ? `Position for ${ago(p.at)}` : p.current ? 'Position uden tidspunkt' : 'Sidst kendte position';
      const names = map ? map.zones.filter((z) => sel.has(z.id)).map(nameOf) : [];
      const off = busy ? ' disabled' : '';
      const main = d.activity === 'mowing' ? ['pause', '⏸', 'Pause', 'Klipperen bliver stående']
        : d.activity === 'paused' ? ['resume', '▶', 'Fortsæt', 'Klipper videre, hvor den slap']
          : ['start', '▶', armed ? 'Tryk igen for at starte' : names.length ? `Start · ${names.length === 1 ? '1 område' : `${names.length} områder`}` : 'Start · hele haven', names.length ? names.join(', ') : 'Tryk på områderne for kun at tage dem'];
      const cannot = main[0] === 'start' && (!map || d.activity === 'returning' || d.activity === 'error' || d.activity === 'editing' || d.online === false);
      const next = nextText(d.next);
      el.innerHTML = `
        <div class="rb-map">${map ? mapSvg(d) : '<div class="rb-panel"><span>Havekortet er ikke hentet endnu.</span></div>'}
          <div class="rb-maptools">
            <button type="button" class="pill-btn" data-mw="all"${map ? '' : ' disabled'}>Vælg alle</button>
            <button type="button" class="pill-btn" data-mw="none"${sel.size ? '' : ' disabled'}>Ryd</button>
            <button type="button" class="pill-btn" data-mw="trail">${showTrail ? 'Skjul spor' : 'Vis spor'}</button>
          </div></div>
        <div class="rb-side">
          ${head(`<span class="rb-state ${cls}">${icon} ${esc(text)}</span>${d.battery != null ? `<span class="rb-bat${d.battery <= 20 ? ' low' : ''}" title="Batteri"><i style="width:${Math.max(4, Math.min(100, d.battery))}%"></i><b>${Math.round(d.battery)}%</b></span>` : ''}`)}
          ${d.error ? `<div class="rb-alerts"><span class="rb-alert">⚠️ ${esc(d.error)}</span></div>` : ''}
          <div class="rb-panel"><b>${esc(home ? 'Ved ladestationen' : zone ? nameOf(zone) : 'Klipperens position')}</b><span>${esc(posText)}</span></div>
          ${d.pct != null ? `<div class="rb-panel mw-prog"><b>${active() || d.activity === 'paused' ? 'Denne klipning' : 'Seneste klipning'}<em>${d.pct} %</em></b><i><u style="width:${Math.min(100, d.pct)}%"></u></i><span>${d.finished.toLocaleString(LOCALE)} af ${d.area.toLocaleString(LOCALE)} m²</span></div>` : ''}
          <button type="button" class="rb-start${armed ? ' armed' : ''}" data-mw="${main[0]}"${off || (cannot ? ' disabled' : '')}><span class="rb-play">${main[1]}</span><span><b>${esc(busy ? 'Sender …' : main[2])}</b><small>${esc(main[3])}</small></span></button>
          <div class="rb-acts"><button type="button" class="pill-btn rb-act" data-mw="dock"${off || (home || d.activity === 'returning' ? ' disabled' : '')}>🏠 Kør hjem</button></div>
          ${msg ? `<div class="rb-msg ${msg.cls}">${esc(msg.text)}</div>` : ''}
          ${next ? `<div class="rb-panel"><b>Næste klipning</b><span>${esc(next)}</span></div>` : ''}
          ${error ? `<div class="rb-note">${esc(error)}. Viser det seneste fra kl. ${new Date(loadedAt).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' })}.</div>` : ''}
        </div>`;
    }
  }
  function flash(text, cls = '', ms = 8000) {
    msg = { text, cls }; clearTimeout(msgTimer);
    msgTimer = setTimeout(() => { msg = null; render(); }, ms);
    render();
  }

  /* ---------- Hent og styr ---------- */
  function take(r) {
    data = r;
    if (r.map) { map = r.map; rev = r.rev; map.zones.forEach((z) => spots.set(z.id, labelSpot(z.points, map.blocked))); }
    if (map) sel = new Set([...sel].filter((id) => map.zones.some((z) => z.id === id)));
    error = ''; loadedAt = Date.now();
  }
  let loading = false;
  async function load(fresh = false) {
    if (loading) return;
    loading = true;
    try { take(await call(`navimow?rev=${encodeURIComponent(rev)}${fresh ? '&fresh=1' : ''}`)); } catch (e) { error = e.message; }
    loading = false;
    render();
  }
  const DONE = { start: 'Klipperen er bedt om at starte', pause: 'Klipperen er bedt om at holde pause', resume: 'Klipperen er bedt om at fortsætte', dock: 'Klipperen er bedt om at køre hjem' };
  async function act(a) {
    if (a === 'all') { map.zones.forEach((z) => sel.add(z.id)); armed = false; return render(); }
    if (a === 'none') { sel.clear(); armed = false; return render(); }
    if (a === 'trail') { showTrail = !showTrail; localStorage.setItem(TRAIL_KEY, showTrail ? '1' : '0'); return render(); }
    clearTimeout(armTimer);
    // Knivene går i gang ude i haven, så start og fortsæt kræver to tryk
    if ((a === 'start' || a === 'resume') && !armed) {
      armed = true; armTimer = setTimeout(() => { armed = false; render(); }, 5000);
      return a === 'resume' ? flash('Tryk på Fortsæt igen for at sætte klipperen i gang', 'warn', 5000) : render();
    }
    armed = false; busy = a; render();
    try {
      await call('navimow', { action: a, ...(a === 'start' ? { zones: [...sel] } : {}) });
      busy = ''; flash(DONE[a], 'ok');
      [3000, 10000].forEach((ms) => setTimeout(() => load(true), ms)); // klipperen er lidt om at melde tilbage
    } catch (e) { busy = ''; flash(e.message, 'bad', 12000); }
    return undefined;
  }
  el.addEventListener('click', (e) => {
    const z = e.target.closest('[data-zone]');
    if (z) { const id = Number(z.dataset.zone); if (sel.has(id)) sel.delete(id); else sel.add(id); armed = false; render(); return; }
    const b = e.target.closest('[data-mw]');
    if (b && !b.disabled) act(b.dataset.mw);
  });

  /* ---------- ⚙️ Indstillinger ---------- */
  const say = (t, kind = '') => { const m = $('#navimowMsg'); if (m) { m.textContent = t || ''; m.className = `settings-status ${kind}`; } };
  if ($('#navimowSave')) {
    $('#navimowSave').addEventListener('click', async () => {
      const email = $('#navimowUser').value.trim(), password = $('#navimowPass').value, serial = $('#navimowSerial').value.trim();
      if (!email || !password) { say('Udfyld email og adgangskode.', 'err'); return; }
      say('Logger ind hos Navimow…');
      try {
        rev = ''; map = null; sel.clear();
        const r = await call('navimow', { action: 'save', email, password, serial });
        take(r);
        $('#navimowPass').value = ''; $('#navimowUser').value = ''; $('#navimowUser').placeholder = r.email;
        say(`Forbundet med ${r.name}${map ? '' : ', men havekortet kunne ikke hentes endnu'}`, 'ok');
        render();
      } catch (e) { say(e.message, 'err'); }
    });
    $('#navimowClear').addEventListener('click', async () => {
      try {
        take(await call('navimow', { action: 'clear' }));
        map = null; rev = ''; $('#navimowUser').placeholder = 'navn@eksempel.dk';
        say('Navimow er fjernet.'); render();
      } catch (e) { say(e.message, 'err'); }
    });
  }

  window.Mower = { ago, nextText, inside, labelSpot, trailPath, frame };
  window.Auth.onReady(async () => {
    load();
    try { const s = await call('navimow?action=status'); if (s.configured && $('#navimowUser')) { $('#navimowUser').placeholder = s.email; say(`Forbundet som ${s.email}`, 'ok'); } } catch { /* vises på kortet */ }
  });
  // Mens den kører: hvert 10. sekund, når kortet er fremme. Ellers hvert minut.
  setInterval(() => { if (data && data.configured && !busy && visible() && Date.now() - loadedAt > (active() ? 9000 : 60000)) load(); }, 5000);
  document.addEventListener('click', (e) => { if (e.target.closest('[data-tab="smarthome"], [data-sub="devices"]')) setTimeout(() => { if (data && data.configured && visible() && Date.now() - loadedAt > 15000) load(); }, 0); });
})();
