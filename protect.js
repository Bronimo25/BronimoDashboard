// Protect-fanen: live view af UniFi Protect-kameraerne + status fra UniFi OS-konsollen.
// Status (kameraer, Network-enheder, klienter, wifi) hentes hvert minut af Pi-tjenesten
// pi/unifi-sync og ligger i Supabase-tabellen unifi_data. Videoen går aldrig via Supabase:
// go2rtc på Pi'en henter kameraets RTSPS-stream og sender den som fMP4 over WebSocket (MSE).
// Køkkenskærmen (Chromium på Pi'en) henter fra ws://localhost:1984. Andre enheder på
// hjemmenettet kan prøve ws://<pi>.local:1984 eller åbne go2rtc's egen side i en ny fane.
(() => {
  'use strict';
  const { $, esc, LOCALE } = window.Dash;
  const sb = () => window.sb;
  const PORT = 1984;
  const HOST_KEY = 'bronimo.protect.liveHost';
  // Køkkenskærmen er Linux uden Android: her kører go2rtc lokalt
  const ON_PI = /Linux/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent);

  let rows = {}; let loaded = false;
  let liveHost = localStorage.getItem(HOST_KEY) || (ON_PI ? 'localhost' : '');
  const players = new Map(); // camId → stop()
  let fullStop = null;

  const isTab = () => $('main.grid').dataset.tab === 'protect';
  const isActive = () => isTab() && !document.hidden && $('#night').hidden;

  /* ---------- MSE-afspiller (go2rtc's WebSocket-protokol) ---------- */
  const CODECS = ['avc1.640029', 'avc1.64002A', 'avc1.640033', 'hvc1.1.6.L153.B0', 'mp4a.40.2', 'mp4a.40.5', 'flac', 'opus'];
  const MS = window.ManagedMediaSource || window.MediaSource;

  function play(video, src, onState) {
    let ws = null; let stopped = false; let retry = null; let lastData = 0; let watchdog = null;
    const set = (s) => onState && onState(s);

    function start() {
      if (stopped) return;
      set('loading');
      const ms = new MS();
      if (window.ManagedMediaSource && ms instanceof window.ManagedMediaSource) { video.disableRemotePlayback = true; video.srcObject = ms; }
      else video.src = URL.createObjectURL(ms);
      ms.addEventListener('sourceopen', () => {
        if (stopped) return;
        let sbuf = null; const queue = [];
        const pump = () => {
          if (!sbuf || sbuf.updating || !queue.length || ms.readyState !== 'open') return;
          try { sbuf.appendBuffer(queue.shift()); } catch (e) { fail(e); }
        };
        try {
          ws = new WebSocket(`ws://${login(liveHost)}${liveHost}:${PORT}/api/ws?src=${encodeURIComponent(src)}`);
        } catch (e) { fail(e); return; }
        ws.binaryType = 'arraybuffer';
        ws.onopen = () => ws.send(JSON.stringify({ type: 'mse', value: CODECS.filter((c) => MS.isTypeSupported(`video/mp4; codecs="${c}"`)).join() }));
        ws.onmessage = (ev) => {
          if (typeof ev.data === 'string') {
            const msg = JSON.parse(ev.data);
            if (msg.type === 'mse') {
              sbuf = ms.addSourceBuffer(msg.value); sbuf.mode = 'segments';
              sbuf.addEventListener('updateend', () => {
                // Hold forsinkelsen nede og bufferen lille
                const b = sbuf.buffered;
                if (b.length) {
                  const end = b.end(b.length - 1);
                  if (video.currentTime < b.start(0) || end - video.currentTime > 2) video.currentTime = end - 0.3;
                  if (!sbuf.updating && video.currentTime - b.start(0) > 20) { try { sbuf.remove(b.start(0), video.currentTime - 10); return; } catch { /* ignorer */ } }
                }
                pump();
              });
            } else if (msg.type === 'error') fail(msg.value);
            return;
          }
          lastData = Date.now();
          queue.push(ev.data); pump();
          if (video.paused) video.play().catch(() => {});
          set('live');
        };
        ws.onerror = () => fail('ws');
        ws.onclose = () => fail('closed');
        lastData = Date.now();
        watchdog = setInterval(() => { if (Date.now() - lastData > 15000) fail('timeout'); }, 5000);
      }, { once: true });
    }
    function cleanup() {
      clearInterval(watchdog); watchdog = null;
      if (ws) { ws.onclose = ws.onerror = ws.onmessage = null; try { ws.close(); } catch { /* ignorer */ } ws = null; }
      video.removeAttribute('src'); video.srcObject = null; try { video.load(); } catch { /* ignorer */ }
    }
    function fail() {
      if (stopped) return;
      cleanup(); set('error');
      clearTimeout(retry); retry = setTimeout(start, 8000);
    }
    start();
    return () => { stopped = true; clearTimeout(retry); cleanup(); };
  }

  /* ---------- Kameraer ---------- */
  const cams = () => (rows.protect && rows.protect.cameras) || [];
  const status = () => rows.status || {};
  const piHost = () => (status().go2rtc && (status().go2rtc.host || status().go2rtc.ip)) || 'bronimodashboard.local';
  // Andre enheder end køkkenskærmen skal logge ind på go2rtc. Koden kommer fra unifi_data (ældre Pi-tjeneste: ingen kode)
  const login = (host) => { const g = status().go2rtc || {}; return g.pass && !/^(localhost|127\.)/.test(host) ? `${encodeURIComponent(g.user)}:${encodeURIComponent(g.pass)}@` : ''; };
  const pageLink = (id) => `http://${login(piHost())}${piHost()}:${PORT}/stream.html?src=${encodeURIComponent(id)}`;

  function stopAll() {
    players.forEach((stop) => stop()); players.clear();
  }
  function startAll() {
    if (!isActive() || !liveHost || fullStop) return;
    document.querySelectorAll('#cams .cam[data-live="1"]').forEach((el) => {
      const id = el.dataset.cam;
      if (players.has(id)) return;
      const v = el.querySelector('video');
      players.set(id, play(v, id, (s) => { el.dataset.state = s; }));
    });
  }

  function renderCams() {
    const list = cams();
    const box = $('#cams');
    stopAll();
    $('#camsLiveHere').hidden = !!liveHost || !list.some((c) => c.live);
    if (!loaded) { box.innerHTML = '<div class="cal-empty">Henter…</div>'; return; }
    if (!rows.protect) { box.innerHTML = setupNote(); return; }
    if (!list.length) { box.innerHTML = '<div class="cal-empty">Ingen kameraer fundet i Protect.</div>'; return; }
    const n = list.length;
    box.style.setProperty('--cols', n === 1 ? 1 : n <= 4 ? 2 : 3);
    box.innerHTML = list.map((c) => {
      const online = c.state === 'CONNECTED';
      const live = online && c.live;
      let overlay = '';
      if (!online) overlay = `<div class="cam-msg">📴 ${c.state === 'DISCONNECTED' ? 'Offline' : esc(c.state || 'Ukendt')}</div>`;
      else if (!c.live) overlay = '<div class="cam-msg">Ingen live-stream endnu</div>';
      else if (!liveHost) overlay = `<div class="cam-msg">Live view kører på køkkenskærmen.<br><a href="${esc(pageLink(c.id))}" target="_blank" rel="noopener">Åbn live i ny fane</a> (kun hjemme)</div>`;
      return `<div class="cam" data-cam="${esc(c.id)}" data-live="${live && liveHost ? 1 : 0}" data-state="${live && liveHost ? 'loading' : 'off'}">
        ${live && liveHost ? `<video muted autoplay playsinline></video><div class="cam-wait">Forbinder…</div><div class="cam-err">Ingen forbindelse til Pi\'en · prøver igen<br><a href="${esc(pageLink(c.id))}" target="_blank" rel="noopener">Åbn live i ny fane</a></div>` : ''}
        ${overlay}
        <div class="cam-label"><i class="dot ${online ? 'on' : 'off'}"></i>${esc(c.name)}</div>
      </div>`;
    }).join('');
    startAll();
  }

  function openFull(id) {
    const c = cams().find((x) => x.id === id); if (!c || !liveHost) return;
    stopAll(); document.querySelectorAll('#cams .cam[data-live="1"]').forEach((el) => { el.dataset.state = 'loading'; });
    $('#camFullName').textContent = c.name;
    $('#camFull').hidden = false;
    const st = $('#camFullState');
    fullStop = play($('#camFullVideo'), c.live_hq ? `${id}_hq` : id, (s) => { st.textContent = s === 'live' ? '● Live' : s === 'error' ? 'Ingen forbindelse · prøver igen' : 'Forbinder…'; st.className = s; });
  }
  function closeFull() {
    if (fullStop) { fullStop(); fullStop = null; }
    $('#camFull').hidden = true;
    startAll();
  }

  /* ---------- UniFi-info ---------- */
  const fmtUptime = (s) => {
    if (s == null) return '';
    const d = Math.floor(s / 86400); const h = Math.floor((s % 86400) / 3600);
    return d ? `${d} d ${h} t` : h ? `${h} t` : `${Math.max(1, Math.round(s / 60))} min`;
  };
  const fmtRate = (bps) => {
    if (bps == null) return '';
    if (bps >= 1e9) return `${(bps / 1e9).toFixed(1).replace('.', ',')} Gbit/s`;
    if (bps >= 1e6) return `${Math.round(bps / 1e6)} Mbit/s`;
    return `${Math.round(bps / 1e3)} kbit/s`;
  };
  const fmtTemp = (v) => `${String(Math.round(v * 10) / 10).replace('.', ',')} °C`;
  const pct = (v) => (v == null ? '' : `${Math.round(v)} %`);
  const devIcon = (d) => {
    const f = (d.features || []).join(' ').toLowerCase(); const m = `${d.model || ''} ${d.name || ''}`.toLowerCase();
    if (/udm|ucg|uxg|usg|udr|gateway|dream|cloud key|express/.test(m)) return '🌐';
    if (/accesspoint/.test(f) || /\bu[67]\b|uap|\bap\b|nanohd|flexhd/.test(m)) return '📶';
    if (/switching/.test(f) || /usw|switch|flex mini/.test(m)) return '🔀';
    return '📡';
  };
  const isOnline = (s) => /online|connected/i.test(s || '');
  const clientType = (t) => (/wireless|wifi/i.test(t || '') ? 'wifi' : /vpn/i.test(t || '') ? 'vpn' : 'wired');

  function setupNote() {
    return `<div class="uf-setup"><b>Ikke sat op endnu.</b><br>Pi-tjenesten <code>unifi-sync</code> skal installeres på Raspberry Pi'en med en API-nøgle fra UniFi (Indstillinger → Control Plane → Integrations). Se guiden i <code>pi/unifi-sync/README.md</code>.</div>`;
  }

  function renderInfo() {
    const box = $('#unifi');
    const st = status();
    const at = st.at ? new Date(st.at) : null;
    const stale = at && Date.now() - at > 5 * 60 * 1000;
    $('#unifiAge').textContent = at ? `${stale ? '⚠️ ' : ''}opdateret ${at.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' })}` : '';
    $('#unifiAge').classList.toggle('stale', !!stale);
    if (!loaded) { box.innerHTML = ''; return; }
    if (!rows.network && !rows.protect) { box.innerHTML = setupNote(); return; }
    const p = rows.protect || {}; const n = rows.network || {};
    const devs = (n.devices || []).slice().sort((a, b) => devIcon(a).localeCompare(devIcon(b)) || (a.name || '').localeCompare(b.name || '', 'da'));
    const clients = n.clients || [];
    const cnt = { wifi: 0, wired: 0, vpn: 0 }; clients.forEach((c) => { cnt[clientType(c.type)] += 1; });
    const camOn = (p.cameras || []).filter((c) => c.state === 'CONNECTED').length;
    let html = '';
    if (stale) html += `<div class="uf-warn">Pi'en har ikke meldt ind siden ${esc(at.toLocaleString(LOCALE, { weekday: 'short', hour: '2-digit', minute: '2-digit' }))}.</div>`;
    if (st.go2rtc && !st.go2rtc.ok) html += '<div class="uf-warn">go2rtc (live video) kører ikke på Pi\'en.</div>';
    (st.errors || []).slice(0, 3).forEach((e) => { html += `<div class="uf-warn" title="${esc(e)}">${esc(e.length > 90 ? `${e.slice(0, 90)}…` : e)}</div>`; });

    const k = p.console;
    if (k && (k.name || k.temp != null)) {
      const hot = k.temp != null && k.temp >= 75;
      html += `<div class="uf-console"><span class="uf-ico">🖥️</span>
        <div class="uf-main"><b>${esc(k.name || 'Konsol')}</b><div class="uf-meta">${esc([k.model, k.firmware ? `UniFi OS ${k.firmware}` : '', k.uptime != null ? `oppe ${fmtUptime(k.uptime)}` : ''].filter(Boolean).join(' · '))}</div></div>
        ${k.temp != null ? `<div class="uf-temp${hot ? ' hot' : ''}">🌡 ${fmtTemp(k.temp)}</div>` : ''}
        <div class="uf-stats">${esc([k.load != null ? `Load ${String(k.load).replace('.', ',')}` : '', k.mem != null ? `RAM ${pct(k.mem)}` : '', k.disk != null ? `Disk ${pct(k.disk)}` : ''].filter(Boolean).join('  '))}</div></div>`;
    }
    html += `<div class="uf-tiles">
      <button type="button" class="uf-tile" data-uf="clients"><b>${clients.length}</b><span>klienter</span><em>📶 ${cnt.wifi} · 🔌 ${cnt.wired}${cnt.vpn ? ` · 🔒 ${cnt.vpn}` : ''}</em></button>
      <button type="button" class="uf-tile" data-uf="devices"><b>${devs.filter((d) => isOnline(d.state)).length}/${devs.length}</b><span>enheder online</span><em>${devs.filter((d) => d.update).length ? `⬆️ ${devs.filter((d) => d.update).length} opdatering` : 'alt opdateret'}</em></button>
      <div class="uf-tile"><b>${camOn}/${(p.cameras || []).length}</b><span>kameraer</span><em>${esc(p.nvr && p.nvr.name ? p.nvr.name : 'Protect')}</em></div>
    </div>`;

    html += '<h3 class="uf-h">Netværksenheder</h3><div class="uf-list">';
    html += devs.map((d) => {
      const meta = [d.model, d.ip].filter(Boolean).join(' · ');
      const stats = [d.temp != null ? `🌡 ${fmtTemp(d.temp)}` : '', d.uptime != null ? `⏱ ${fmtUptime(d.uptime)}` : '', d.cpu != null ? `CPU ${pct(d.cpu)}` : '', d.mem != null ? `RAM ${pct(d.mem)}` : ''].filter(Boolean).join('  ');
      const rate = d.rx != null || d.tx != null ? `↓ ${fmtRate(d.rx)} ↑ ${fmtRate(d.tx)}` : '';
      return `<div class="uf-dev${isOnline(d.state) ? '' : ' off'}"><span class="uf-ico">${devIcon(d)}</span>
        <div class="uf-main"><b><i class="dot ${isOnline(d.state) ? 'on' : 'off'}"></i>${esc(d.name || 'Enhed')}${d.update ? ' <em class="uf-upd">⬆️</em>' : ''}</b><div class="uf-meta">${esc(meta)}</div></div>
        <div class="uf-stats">${esc(stats)}${rate ? `<div>${esc(rate)}</div>` : ''}</div></div>`;
    }).join('') || '<div class="cal-empty">Ingen data fra UniFi Network.</div>';
    html += '</div>';

    if ((n.wifi || []).length) {
      html += '<h3 class="uf-h">Wifi</h3><div class="uf-wifi">';
      html += n.wifi.map((w) => `<span class="uf-ssid${w.enabled === false ? ' off' : ''}">📶 ${esc(w.name || '')}${(w.bands || []).length ? ` <em>${esc(w.bands.map((b) => `${String(b).replace('.', ',')} GHz`).join(' / '))}</em>` : ''}</span>`).join('');
      html += '</div>';
    }
    html += voucherHtml(n);
    const extra = ['sensors', 'lights', 'chimes'].map((k) => [k, (p[k] || []).length]).filter(([, c]) => c);
    const names = { sensors: 'sensorer', lights: 'lamper', chimes: 'dørklokker' };
    html += `<div class="uf-foot">${[
      p.version ? `Protect ${esc(p.version)}` : '', n.version ? `Network ${esc(n.version)}` : '',
      ...extra.map(([k, c]) => `${c} ${names[k]}`),
    ].filter(Boolean).join(' · ')}</div>`;
    box.innerHTML = html;
  }

  function clientsDetail() {
    const list = ((rows.network || {}).clients || []).slice().sort((a, b) => clientType(a.type).localeCompare(clientType(b.type)) || String(a.name || '').localeCompare(String(b.name || ''), 'da'));
    const icon = { wifi: '📶', wired: '🔌', vpn: '🔒' };
    const html = list.length ? `<div class="dt-rows">${list.map((c) => {
      const since = c.since ? new Date(c.since).toLocaleString(LOCALE, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
      return `<div class="dt-row"><span>${icon[clientType(c.type)]}</span><div><b>${esc(c.name || 'Ukendt')}</b><div class="sk-meta">${esc([c.ip, c.via ? `via ${c.via}` : '', since ? `siden ${since}` : ''].filter(Boolean).join(' · '))}</div></div></div>`;
    }).join('')}</div>` : '<div class="cal-empty">Ingen klienter.</div>';
    window.Dash.detail(`🛡️ Klienter på netværket (${list.length})`, html);
  }
  function devicesDetail() {
    const devs = (rows.network || {}).devices || [];
    const html = `<div class="dt-rows">${devs.map((d) => `<div class="dt-row"><span>${devIcon(d)}</span><div><b>${esc(d.name || '')}</b><div class="sk-meta">${esc([d.model, d.ip, d.firmware ? `firmware ${d.firmware}` : '', d.update ? 'opdatering klar' : '', isOnline(d.state) ? '' : d.state].filter(Boolean).join(' · '))}</div>${(d.temps || []).length ? `<div class="sk-meta">🌡 ${esc(d.temps.map((t) => `${t.name || t.type}: ${fmtTemp(t.value)}`).join(' · '))}</div>` : ''}</div></div>`).join('')}</div>`;
    window.Dash.detail('🛡️ Netværksenheder', html);
  }

  /* ---------- Gæste-wifi: hotspot-vouchers ---------- */
  // Dashboardet skriver voucher_request i unifi_data; Pi-tjenesten laver voucheren i UniFi
  // (officielt Network-API) og svarer i nøglen voucher. Virker også hjemmefra.
  const DUR_KEY = 'bronimo.voucher.minutes';
  const DURS = [[240, '4 timer'], [1440, '1 dag'], [4320, '3 dage'], [10080, '1 uge']];
  let durMin = +localStorage.getItem(DUR_KEY) || 1440;
  let pending = null; let pendingTimer = null;
  const fmtCode = (c) => (/^\d{10}$/.test(c || '') ? `${c.slice(0, 5)}-${c.slice(5)}` : c || '');
  const durText = (m) => (m % 10080 === 0 ? `${m / 10080} ${m === 10080 ? 'uge' : 'uger'}` : m % 1440 === 0 ? `${m / 1440} ${m === 1440 ? 'dag' : 'dage'}` : m % 60 === 0 ? `${m / 60} timer` : `${m} min`);
  const guestWifi = () => {
    const w = (rows.network || {}).wifi || [];
    return w.find((x) => x.hotspot) || w.find((x) => x.guest) || w.find((x) => /guest|gæst/i.test(x.name || '')) || null;
  };
  function voucherHtml(n) {
    const active = (n.vouchers || []).filter((v) => !v.expired);
    return `<h3 class="uf-h">🎟️ Gæste-wifi${guestWifi() ? ` · ${esc(guestWifi().name)}` : ''}</h3>
      <div class="uf-voucher">
        <div class="seg uf-dur">${DURS.map(([m, t]) => `<button type="button" class="seg-btn${m === durMin ? ' active' : ''}" data-dur="${m}">${t}</button>`).join('')}</div>
        <button type="button" class="add-btn wide" data-uf="voucher">＋ Ny voucher</button>
      </div>
      ${active.length ? `<button type="button" class="uf-link" data-uf="vouchers">${active.length} ${active.length === 1 ? 'aktiv voucher' : 'aktive vouchers'} ›</button>` : ''}`;
  }
  async function requestVoucher() {
    const id = (crypto.randomUUID && crypto.randomUUID()) || String(Date.now() + Math.random());
    pending = id;
    window.Dash.detail('🎟️ Ny voucher', '<div class="vc-wait"><i class="spin"></i> Laver en kode til gæste-wifi…</div>');
    const { error } = await sb().from('unifi_data').upsert({ key: 'voucher_request', data: { id, at: new Date().toISOString(), minutes: durMin, guests: 1 } });
    if (error) { pending = null; window.Dash.detail('🎟️ Ny voucher', `<div class="uf-warn">Kunne ikke sende anmodningen: ${esc(error.message)}</div>`); return; }
    clearTimeout(pendingTimer);
    pendingTimer = setTimeout(() => {
      if (pending !== id) return;
      pending = null;
      window.Dash.detail('🎟️ Ny voucher', '<div class="uf-warn">Pi\'en svarede ikke inden for 20 sekunder. Tjek at unifi-sync kører (unifi-sync status).</div>');
    }, 20000);
  }
  function showVoucher(v) {
    const w = guestWifi();
    window.Dash.detail('🎟️ Voucher til gæste-wifi', `<div class="vc">
      <div class="vc-code">${esc(fmtCode(v.code))}</div>
      <div class="vc-meta">Gælder ${esc(durText(v.minutes || durMin))} fra første brug · ${v.guests > 1 ? `${v.guests} enheder` : '1 enhed'}</div>
      <div class="vc-steps">1. Forbind til wifi <b>${esc(w ? w.name : 'gæstenettet')}</b><br>2. Skriv koden på login-siden, der dukker op</div>
    </div>`);
  }
  function vouchersDetail() {
    const list = ((rows.network || {}).vouchers || []).filter((v) => !v.expired);
    window.Dash.detail('🎟️ Aktive vouchers', `<div class="dt-rows">${list.map((v) => {
      const exp = v.expires ? new Date(v.expires).toLocaleString(LOCALE, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
      return `<div class="dt-row"><span>🎟️</span><div><b class="vc-mono">${esc(fmtCode(v.code))}</b><div class="sk-meta">${esc([v.name, durText(v.minutes || 0), v.activated ? `i brug${v.used != null ? ` (${v.used}/${v.guests || 1})` : ''}` : 'ikke brugt endnu', exp ? `udløber ${exp}` : ''].filter(Boolean).join(' · '))}</div></div></div>`;
    }).join('') || '<div class="cal-empty">Ingen aktive vouchers.</div>'}</div>`);
  }
  function checkVoucher() {
    const v = rows.voucher;
    if (!pending || !v || v.id !== pending) return;
    pending = null; clearTimeout(pendingTimer);
    if (v.error) window.Dash.detail('🎟️ Ny voucher', `<div class="uf-warn">UniFi kunne ikke lave en voucher: ${esc(v.error)}</div><p class="sk-meta">Gæste-wifi skal bruge Hotspot-portalen med voucher-login (UniFi Network → Hotspot).</p>`);
    else showVoucher(v);
  }

  function render() { renderCams(); renderInfo(); }
  // Skift til at hente video fra Pi'en på denne enhed
  function useHere() { liveHost = piHost(); localStorage.setItem(HOST_KEY, liveHost); renderCams(); }
  window.Protect = { play, liveHost: () => liveHost, useHere }; // 3D-printerens kamera (printer.js)

  /* ---------- Data ---------- */
  async function load() {
    const { data, error } = await sb().from('unifi_data').select('key,data,updated_at');
    loaded = true;
    if (error) { rows = {}; window.Dash.cardStatus('protect', /unifi_data|relation|schema cache/i.test(error.message || '') ? 'ok' : 'error', 'Kunne ikke hente UniFi-data', load); }
    else { rows = Object.fromEntries(data.map((r) => [r.key, r.data])); window.Dash.cardStatus('protect', 'ok'); }
    // Gentegn kun kameraerne, hvis listen har ændret sig (ellers ville videoen genstarte hvert minut)
    const sig = JSON.stringify(cams().map((c) => [c.id, c.name, c.state, c.live, c.live_hq]));
    if (sig !== renderCams.sig || !$('#cams').children.length) { renderCams.sig = sig; renderCams(); }
    renderInfo();
    checkVoucher();
  }
  let t = null; const reload = () => { clearTimeout(t); t = setTimeout(load, pending ? 50 : 400); };

  /* ---------- Hændelser ---------- */
  $('#cams').addEventListener('click', (e) => {
    if (e.target.closest('a')) return;
    const c = e.target.closest('.cam[data-live="1"]'); if (c) openFull(c.dataset.cam);
  });
  $('#camFull').addEventListener('click', closeFull);
  $('#unifi').addEventListener('click', (e) => {
    const d = e.target.closest('[data-dur]');
    if (d) { durMin = +d.dataset.dur; localStorage.setItem(DUR_KEY, durMin); document.querySelectorAll('#unifi [data-dur]').forEach((x) => x.classList.toggle('active', x === d)); return; }
    const b = e.target.closest('[data-uf]'); if (!b) return;
    const k = b.dataset.uf;
    if (k === 'clients') clientsDetail(); else if (k === 'devices') devicesDetail();
    else if (k === 'voucher') requestVoucher(); else if (k === 'vouchers') vouchersDetail();
  });
  // Andre enheder på hjemmenettet: prøv at hente direkte fra Pi'en (Chrome spørger om lov til lokalnetværket)
  $('#camsLiveHere').addEventListener('click', useHere);

  // Start/stop video, når fanen, natteskærmen eller synligheden skifter, så Pi'en ikke afspiller i baggrunden
  const sync = () => {
    if (isActive()) { if (!fullStop) startAll(); }
    else { if (fullStop) { fullStop(); fullStop = null; $('#camFull').hidden = true; } stopAll(); }
  };
  new MutationObserver(sync).observe($('main.grid'), { attributes: true, attributeFilter: ['data-tab'] });
  new MutationObserver(sync).observe($('#night'), { attributes: true, attributeFilter: ['hidden'] });
  document.addEventListener('visibilitychange', sync);

  window.Auth.onReady(() => {
    load();
    sb().channel('dashboard-unifi')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'unifi_data' }, reload)
      .subscribe((s) => { if (s === 'SUBSCRIBED' && loaded) load(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
  });
})();
