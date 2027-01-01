// Vejr: fast kort på Hjem (nu, timer, 6 dage) + lille vejr i toppen på de andre faner fra Open-Meteo (gratis, ingen nøgle). Placering gemmes pr. skærm.
(() => {
  'use strict';
  const { $, esc, LOCALE } = window.Dash;
  const KEY = 'bronimo.weather.place';
  let place = null;
  try { place = JSON.parse(localStorage.getItem(KEY)); } catch { place = null; }

  // Bløde vejrikoner i SVG (Runes ønske 14. dec: mere elegante end emojis). Gradienter og skygge ligger én gang i #wxDefs.
  if (!document.getElementById('wxDefs')) {
    document.body.insertAdjacentHTML('beforeend', `<svg id="wxDefs" width="0" height="0" style="position:absolute" aria-hidden="true"><defs>
      <radialGradient id="wxSun" cx="40%" cy="35%" r="70%"><stop offset="0" stop-color="#ffe98a"/><stop offset=".6" stop-color="#ffc93c"/><stop offset="1" stop-color="#ffab1f"/></radialGradient>
      <radialGradient id="wxGlow"><stop offset=".55" stop-color="#ffd54a" stop-opacity=".35"/><stop offset="1" stop-color="#ffd54a" stop-opacity="0"/></radialGradient>
      <linearGradient id="wxMoon" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff6cf"/><stop offset="1" stop-color="#f2c75c"/></linearGradient>
      <linearGradient id="wxCloud" x1="0" y1="18" x2="0" y2="52" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#ffffff"/><stop offset=".45" stop-color="#f1f4f9"/><stop offset="1" stop-color="#bcc6d6"/></linearGradient>
      <linearGradient id="wxCloudDark" x1="0" y1="18" x2="0" y2="52" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#dfe5ee"/><stop offset="1" stop-color="#8f9db2"/></linearGradient>
      <linearGradient id="wxDrop" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7cc0ff"/><stop offset="1" stop-color="#2f84ea"/></linearGradient>
      <filter id="wxShadow" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="1.6" stdDeviation="1.6" flood-color="#2a3a5c" flood-opacity=".3"/></filter>
    </defs></svg>`);
  }
  const CLOUD = (fill, t = '') => `<g filter="url(#wxShadow)" fill="url(#${fill})"${t ? ` transform="${t}"` : ''}><circle cx="20" cy="42" r="9"/><circle cx="32" cy="32" r="13"/><circle cx="45" cy="39" r="12"/><rect x="20" y="38" width="26" height="13"/></g>`;
  const SUN = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r * 1.55}" fill="url(#wxGlow)"/><circle cx="${x}" cy="${y}" r="${r}" fill="url(#wxSun)"/>`;
  const MOON = (x, y, r) => `<path d="M${x + r * 0.35} ${y - r} A${r} ${r} 0 1 0 ${x + r} ${y + r * 0.5} A${r * 0.82} ${r * 0.82} 0 0 1 ${x + r * 0.35} ${y - r}Z" fill="url(#wxMoon)" filter="url(#wxShadow)"/>`;
  const drops = (n, len) => [22, 32, 42].slice(0, n).map((x) => `<line x1="${x + 2}" y1="52" x2="${x - 1}" y2="${52 + len}" stroke="url(#wxDrop)" stroke-width="3.4" stroke-linecap="round"/>`).join('');
  const ICONS = {
    sun: SUN(32, 32, 15),
    moon: MOON(30, 32, 15),
    partly: SUN(40, 22, 11) + CLOUD('wxCloud', 'translate(-4 5) scale(.95)'),
    partlyNight: MOON(40, 21, 10) + CLOUD('wxCloud', 'translate(-4 5) scale(.95)'),
    cloud: CLOUD('wxCloud', 'translate(0 2)'),
    fog: CLOUD('wxCloud', 'translate(0 -4)') + '<g stroke="#b7c1d1" stroke-width="3.2" stroke-linecap="round"><line x1="14" y1="54" x2="44" y2="54"/><line x1="22" y1="60" x2="52" y2="60"/></g>',
    drizzle: SUN(42, 18, 9) + CLOUD('wxCloud', 'translate(-2 -6)') + drops(3, 4),
    rain: CLOUD('wxCloudDark', 'translate(0 -6)') + drops(3, 8),
    snow: CLOUD('wxCloud', 'translate(0 -6)') + [[22, 54], [32, 58], [42, 54]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="3" fill="#ffffff" stroke="#8fbbe8" stroke-width="1.5"/>`).join(''),
    thunder: CLOUD('wxCloudDark', 'translate(0 -6)') + '<path d="M33 44 L24 56 H31 L28 64 L40 50 H33 L36 44Z" fill="#ffc52e" stroke="#f0a400" stroke-width="1" stroke-linejoin="round"/>',
  };
  const HALFSUN = '<circle cx="32" cy="52" r="26" fill="url(#wxGlow)"/><path d="M14 52A18 18 0 0 1 50 52Z" fill="url(#wxSun)"/><line x1="5" y1="55" x2="59" y2="55" stroke="#a9b5c7" stroke-width="4.5" stroke-linecap="round"/>';
  const ARROW = (up) => `<g stroke="#e8890c" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" fill="none"><line x1="32" y1="4" x2="32" y2="26"/><polyline points="${up ? '23,13 32,4 41,13' : '23,17 32,26 41,17'}"/></g>`;
  Object.assign(ICONS, {
    sunrise: HALFSUN + ARROW(true),
    sunset: HALFSUN + ARROW(false),
    wind: '<g fill="none" stroke="#8fa3bf" stroke-width="3.6" stroke-linecap="round"><path d="M8 26H38a7 7 0 1 0-7-7"/><path d="M8 36H48a7 7 0 1 1-7 7"/><path d="M8 46H26"/></g>',
    drop: '<path d="M32 8C32 8 16 28 16 39a16 16 0 0 0 32 0C48 28 32 8 32 8Z" fill="url(#wxDrop)" filter="url(#wxShadow)"/><ellipse cx="25" cy="38" rx="3" ry="6" fill="#ffffff" opacity=".45"/>',
  });
  const mi = (k) => `<svg class="wxi wxi-sm" viewBox="0 0 64 64" aria-hidden="true">${ICONS[k]}</svg>`;
  const svg = (k) => `<svg class="wxi" viewBox="0 0 64 64" aria-hidden="true">${ICONS[k]}</svg>`;

  // WMO-vejrkoder -> ikon og tekst
  function wmo(code, day = true) {
    const c = Number(code);
    if (c === 0) return [svg(day ? 'sun' : 'moon'), 'Klart'];
    if (c === 1) return [svg(day ? 'partly' : 'partlyNight'), 'Mest klart'];
    if (c === 2) return [svg(day ? 'partly' : 'partlyNight'), 'Delvist skyet'];
    if (c === 3) return [svg('cloud'), 'Overskyet'];
    if (c === 45 || c === 48) return [svg('fog'), 'Tåge'];
    if (c >= 51 && c <= 57) return [svg('drizzle'), 'Støvregn'];
    if ((c >= 61 && c <= 67) || (c >= 80 && c <= 82)) return [svg('rain'), 'Regn'];
    if ((c >= 71 && c <= 77) || c === 85 || c === 86) return [svg('snow'), 'Sne'];
    if (c >= 95) return [svg('thunder'), 'Torden'];
    return [svg('cloud'), ''];
  }
  // "Regn fra kl. 14" / "Regn til kl. 17" ud fra de næste 12 timer
  function rainHint(h, cur) {
    if (!h || !h.time) return '';
    const now = Date.now();
    const idx = h.time.map((t, i) => [new Date(t).getTime(), i]).filter(([t]) => t > now - 3600000).slice(0, 13).map(([, i]) => i);
    if (!idx.length) return '';
    const wet = (i) => h.precipitation[i] >= 0.1;
    const kl = (i) => `kl. ${String(new Date(h.time[i]).getHours()).padStart(2, '0')}`;
    if (wet(idx[0])) { const dry = idx.find((i) => !wet(i)); return dry != null ? `Regn til ${kl(dry)}` : 'Regn de næste timer'; }
    const w = idx.find(wet);
    return w != null ? `Regn fra ${kl(w)}` : '';
  }
  const deg = (n) => `${Math.round(n)}°`;

  let data = null;
  let failed = false;

  async function load() {
    if (!place) { render(); return; }
    const u = new URL('https://api.open-meteo.com/v1/forecast');
    u.search = new URLSearchParams({
      latitude: place.lat, longitude: place.lon, timezone: 'Europe/Copenhagen', forecast_days: '7',
      current: 'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,is_day,wind_speed_10m',
      hourly: 'temperature_2m,weather_code,precipitation,is_day',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,sunrise,sunset',
      wind_speed_unit: 'ms',
    }).toString();
    try {
      const res = await fetch(u);
      if (!res.ok) throw new Error(res.status);
      data = await res.json();
      failed = false;
    } catch { failed = true; }
    render();
  }

  // Temperatur -> farve til bjælkerne (koldt blå, mildt grønt, varmt orange/rødt)
  const STOPS = [[-10, [150, 172, 246]], [0, [145, 205, 238]], [6, [140, 212, 178]], [13, [204, 222, 136]], [19, [250, 215, 128]], [25, [248, 178, 132]], [32, [238, 146, 146]]];
  function tColor(t) {
    if (t <= STOPS[0][0]) return `rgb(${STOPS[0][1]})`;
    for (let i = 1; i < STOPS.length; i++) {
      const [t1, c1] = STOPS[i]; const [t0, c0] = STOPS[i - 1];
      if (t <= t1) { const f = (t - t0) / (t1 - t0); return `rgb(${c0.map((v, j) => Math.round(v + (c1[j] - v) * f)).join(',')})`; }
    }
    return `rgb(${STOPS[STOPS.length - 1][1]})`;
  }
  const mm = (n) => String(Math.round(n * 10) / 10).replace('.', ',');

  function renderCard() {
    const el = $('#weatherCard');
    if (!el) return; // ældre index.html i cache
    if (!place) { el.innerHTML = `<div class="wx-empty"><span class="wx-icon">${svg('partly')}</span> Vælg by under ⚙️ Indstillinger</div>`; return; }
    if (!data) {
      el.innerHTML = failed
        ? '<button type="button" class="wx-empty weather-err">⚠️ Vejret svarer ikke. Tryk for at prøve igen ↻</button>'
        : '<div class="wx-empty"><i class="spin"></i> Henter vejret…</div>';
      return;
    }
    const cur = data.current || {};
    const d = data.daily || {};
    const h = data.hourly || {};
    const [icon, text] = wmo(cur.weather_code, cur.is_day !== 0);
    const hm = (x) => (x ? x.slice(11, 16).replace(':', '.') : '');
    const now = Date.now();
    const hrs = (h.time || []).map((t, i) => ({ t: new Date(t), i })).filter((x) => x.t.getTime() > now - 3600000).slice(0, 8);
    const hours = hrs.map(({ t, i }, n) => {
      const [ic] = wmo(h.weather_code[i], h.is_day[i] !== 0);
      const p = h.precipitation[i];
      return `<div class="wx-h"><span class="wd-name">${n === 0 ? 'Nu' : String(t.getHours()).padStart(2, '0')}</span><span class="wd-icon">${ic}</span><b>${deg(n === 0 ? cur.temperature_2m : h.temperature_2m[i])}</b><span class="wd-rain">${p >= 0.1 ? mm(p) : ''}</span></div>`;
    }).join('');
    const n = Math.min(6, (d.time || []).length);
    const lo = Math.min(...d.temperature_2m_min.slice(0, n), cur.temperature_2m);
    const hi = Math.max(...d.temperature_2m_max.slice(0, n), cur.temperature_2m);
    const pos = (t) => (hi > lo ? ((t - lo) / (hi - lo)) * 100 : 50);
    const days = d.time.slice(0, n).map((t, k) => {
      const [ic, tx] = wmo(d.weather_code[k]);
      const name = k === 0 ? 'I dag' : window.Dash.cap(new Date(`${t}T12:00`).toLocaleDateString(LOCALE, { weekday: 'short' }).replace('.', ''));
      const mn = d.temperature_2m_min[k]; const mx = d.temperature_2m_max[k];
      const rain = d.precipitation_sum[k] >= 0.5 ? `${mm(d.precipitation_sum[k])} mm` : '';
      const dot = k === 0 ? `<em style="left:${pos(cur.temperature_2m)}%"></em>` : '';
      return `<div class="wx-day${k === 0 ? ' today' : ''}" title="${esc(tx)}"><span class="wx-day-name">${esc(name)}</span><span class="wd-icon">${ic}</span><span class="wd-rain">${rain}</span>
        <span class="wx-lo">${deg(mn)}</span><span class="wx-bar"><i style="left:${pos(mn)}%;right:${100 - pos(mx)}%;background:linear-gradient(90deg,${tColor(mn)},${tColor(mx)})"></i>${dot}</span><span class="wx-hi">${deg(mx)}</span></div>`;
    }).join('');
    const feels = cur.apparent_temperature != null ? ` · Føles som ${deg(cur.apparent_temperature)}` : '';
    const meta = [
      cur.wind_speed_10m != null ? `${mi('wind')} ${Math.round(cur.wind_speed_10m)} m/s` : '',
      cur.relative_humidity_2m != null ? `${mi('drop')} ${Math.round(cur.relative_humidity_2m)} %` : '',
      d.sunrise ? `${mi('sunrise')} ${hm(d.sunrise[0])}` : '', d.sunset ? `${mi('sunset')} ${hm(d.sunset[0])}` : '',
    ].filter(Boolean).map((x) => `<span>${x}</span>`).join('') + (rainHint(h, cur) ? `<span class="wx-rainhint">${esc(rainHint(h, cur))}</span>` : '');
    el.innerHTML = `<div class="wx-left">
        <div class="wx-main"><span class="wx-icon">${icon}</span><div>
          <div class="wx-temp">${deg(cur.temperature_2m)}</div></div>
          <div><div class="wx-text">${esc(text)}</div><div class="wx-hl">${esc(place.name)} · H ${deg(d.temperature_2m_max[0])} L ${deg(d.temperature_2m_min[0])}${feels}</div></div></div>
        <div class="wx-meta">${meta}</div>
        <div class="wx-hours">${hours}</div>
      </div><div class="wx-days">${days}</div>`;
  }

  function render() {
    renderCard();
    document.dispatchEvent(new CustomEvent('dash:update')); // mobilens I dag-kort (mobile.js)
    const el = $('#weather');
    if (!place) {
      el.innerHTML = `<span class="weather-now"><span class="weather-icon">${svg('partly')}</span><span class="weather-hint">Vælg by under ⚙️ Indstillinger</span></span>`;
      return;
    }
    if (!data) {
      el.innerHTML = failed
        ? '<button type="button" class="weather-now weather-err" title="Vejret svarer ikke. Tryk for at prøve igen."><span class="weather-icon">⚠️</span><span class="weather-temp">↻</span></button>'
        : '<span class="weather-now"><i class="spin"></i></span>';
      return;
    }
    const cur = data.current || {};
    const [icon, text] = wmo(cur.weather_code, cur.is_day !== 0);
    const d = data.daily || {};
    const days = (d.time || []).slice(1, 4).map((t, i) => {
      const k = i + 1;
      const [ic, tx] = wmo(d.weather_code[k]);
      const name = new Date(`${t}T12:00`).toLocaleDateString(LOCALE, { weekday: 'short' }).replace('.', '');
      const rain = d.precipitation_sum[k] >= 0.5 ? `<span class="wd-rain">${Math.round(d.precipitation_sum[k])} mm</span>` : '';
      return `<div class="wd" title="${esc(tx)}"><span class="wd-name">${esc(name)}</span><span class="wd-icon">${ic}</span><span class="wd-temp"><b>${deg(d.temperature_2m_max[k])}</b> ${deg(d.temperature_2m_min[k])}</span>${rain}</div>`;
    }).join('');
    const todayMax = d.temperature_2m_max ? `${deg(d.temperature_2m_max[0])} / ${deg(d.temperature_2m_min[0])}` : '';
    el.innerHTML = `<div class="weather-now" title="${esc(text)}">
        <span class="weather-icon">${icon}</span>
        <div><div class="weather-temp">${deg(cur.temperature_2m)}</div>
        <div class="weather-sub">${esc(place.name)} · ${todayMax}</div></div>
      </div><div class="weather-days">${days}</div>`;
  }

  // Indstillinger: find by (Open-Meteo geocoding) eller brug skærmens placering
  const msg = (t, cls = '') => { const m = $('#weatherMsg'); m.textContent = t; m.className = `hint ${cls}`; };
  function setPlace(p) {
    place = p;
    localStorage.setItem(KEY, JSON.stringify(p));
    msg(`Vejret vises for ${p.name}.`, 'ok');
    data = null; load();
  }
  $('#weatherFind').addEventListener('click', async () => {
    const q = $('#weatherCity').value.trim();
    if (!q) { msg('Skriv en by eller et postnummer.', 'err'); return; }
    msg('Søger…');
    try {
      const u = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=5&language=da&countryCode=DK`;
      const r = await (await fetch(u)).json();
      const hits = r.results || [];
      if (!hits.length) { msg('Fandt ingen by med det navn.', 'err'); return; }
      $('#weatherHits').innerHTML = hits.map((h, i) => `<button type="button" class="chip" data-i="${i}">${esc(h.name)}${h.admin2 ? ` · ${esc(h.admin2)}` : ''}</button>`).join('');
      $('#weatherHits').onclick = (e) => {
        const b = e.target.closest('[data-i]'); if (!b) return;
        const h = hits[Number(b.dataset.i)];
        $('#weatherHits').innerHTML = '';
        setPlace({ name: h.name, lat: h.latitude, lon: h.longitude });
      };
      msg('Vælg den rigtige by:');
    } catch { msg('Kunne ikke søge lige nu.', 'err'); }
  });
  $('#weatherGeo').addEventListener('click', () => {
    if (!navigator.geolocation) { msg('Skærmen kan ikke give sin placering.', 'err'); return; }
    msg('Finder placering…');
    navigator.geolocation.getCurrentPosition(
      (pos) => setPlace({ name: 'Hjemme', lat: +pos.coords.latitude.toFixed(3), lon: +pos.coords.longitude.toFixed(3) }),
      () => msg('Placering blev ikke givet. Søg efter byen i stedet.', 'err'),
      { timeout: 10000 },
    );
  });
  document.addEventListener('dash:settings', () => {
    msg(place ? `Vejret vises for ${place.name}.` : 'Ingen by valgt endnu.');
  });

  // Tryk på vejret: samme stil som kortet på Hjem, men med 24 timer og 8 dage
  async function showDetail() {
    const title = place ? `⛅ Vejr · ${esc(place.name)}` : '⛅ Vejr';
    if (!place) { window.Dash.detail(title, '<div class="cal-empty">Vælg en by under ⚙️ Indstillinger.</div>'); return; }
    window.Dash.detail(title, '<div class="cal-empty"><i class="spin"></i> Henter prognose…</div>');
    const u = new URL('https://api.open-meteo.com/v1/forecast');
    u.search = new URLSearchParams({
      latitude: place.lat, longitude: place.lon, timezone: 'Europe/Copenhagen', forecast_days: '8', wind_speed_unit: 'ms',
      current: 'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,is_day,wind_speed_10m',
      hourly: 'temperature_2m,weather_code,precipitation,is_day',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,wind_speed_10m_max,sunrise,sunset',
    }).toString();
    let f;
    try { const r = await fetch(u); if (!r.ok) throw new Error(r.status); f = await r.json(); } catch {
      window.Dash.detail(title, '<div class="cal-empty">⚠️ Kunne ikke hente prognosen. Prøv igen om lidt.</div>'); return;
    }
    if (!$('#detail').open) return; // lukket mens vi hentede
    const cur = f.current || {};
    const d = f.daily;
    const h = f.hourly;
    const hm = (x) => (x ? x.slice(11, 16).replace(':', '.') : '');
    const now = Date.now();
    const hrs = h.time.map((t, i) => ({ t: new Date(t), i })).filter((x) => x.t.getTime() > now - 3600000).slice(0, 24);
    const hours = hrs.map(({ t, i }, n) => {
      const [ic] = wmo(h.weather_code[i], h.is_day[i] !== 0);
      const p = h.precipitation[i];
      return `<div class="wx-h"><span class="wd-name">${n === 0 ? 'Nu' : String(t.getHours()).padStart(2, '0')}</span><span class="wd-icon">${ic}</span><b>${deg(n === 0 && cur.temperature_2m != null ? cur.temperature_2m : h.temperature_2m[i])}</b><span class="wd-rain">${p >= 0.1 ? mm(p) : ''}</span></div>`;
    }).join('');
    const ct = cur.temperature_2m != null ? cur.temperature_2m : d.temperature_2m_max[0];
    const lo = Math.min(...d.temperature_2m_min, ct);
    const hi = Math.max(...d.temperature_2m_max, ct);
    const pos = (t) => (hi > lo ? ((t - lo) / (hi - lo)) * 100 : 50);
    const days = d.time.map((t, k) => {
      const [ic, tx] = wmo(d.weather_code[k]);
      const name = k === 0 ? 'I dag' : k === 1 ? 'I morgen' : window.Dash.cap(new Date(`${t}T12:00`).toLocaleDateString(LOCALE, { weekday: 'short', day: 'numeric', month: 'short' }).replace('.', ''));
      const mn = d.temperature_2m_min[k]; const mx = d.temperature_2m_max[k];
      const rain = d.precipitation_sum[k] >= 0.1 ? `${mm(d.precipitation_sum[k])} mm` : '';
      const dot = k === 0 && cur.temperature_2m != null ? `<em style="left:${pos(cur.temperature_2m)}%"></em>` : '';
      return `<div class="wx-day wxd-day${k === 0 ? ' today' : ''}"><span class="wx-day-name">${esc(name)}</span><span class="wd-icon">${ic}</span><span class="wxd-text">${esc(tx)}</span><span class="wd-rain">${rain}</span>
        <span class="wx-lo">${deg(mn)}</span><span class="wx-bar"><i style="left:${pos(mn)}%;right:${100 - pos(mx)}%;background:linear-gradient(90deg,${tColor(mn)},${tColor(mx)})"></i>${dot}</span><span class="wx-hi">${deg(mx)}</span>
        <span class="wxd-x">${mi('wind')} ${Math.round(d.wind_speed_10m_max[k])} m/s</span><span class="wxd-x">${mi('sunrise')} ${hm(d.sunrise[k])} ${mi('sunset')} ${hm(d.sunset[k])}</span></div>`;
    }).join('');
    const [icon, text] = wmo(cur.weather_code, cur.is_day !== 0);
    const feels = cur.apparent_temperature != null ? ` · Føles som ${deg(cur.apparent_temperature)}` : '';
    const meta = [
      cur.wind_speed_10m != null ? `${mi('wind')} ${Math.round(cur.wind_speed_10m)} m/s` : '',
      cur.relative_humidity_2m != null ? `${mi('drop')} ${Math.round(cur.relative_humidity_2m)} %` : '',
      `${mi('drop')} ${mm(d.precipitation_sum[0])} mm i dag`,
      `${mi('sunrise')} ${hm(d.sunrise[0])}`, `${mi('sunset')} ${hm(d.sunset[0])}`,
    ].filter(Boolean).map((x) => `<span>${x}</span>`).join('');
    window.Dash.detail(title, `<div class="wxd">
      <div class="wxd-top"><div class="wx-main"><span class="wx-icon">${icon}</span><div class="wx-temp">${deg(ct)}</div>
        <div><div class="wx-text">${esc(text)}</div><div class="wx-hl">H ${deg(d.temperature_2m_max[0])} L ${deg(d.temperature_2m_min[0])}${feels}</div></div></div>
        <div class="wx-meta">${meta}</div></div>
      <div class="dt-sub">De næste 24 timer · regn i mm</div>
      <div class="wx-hours wxd-hours">${hours}</div>
      <div class="dt-sub">8 dage</div>
      <div class="wxd-days">${days}</div></div>`);
  }
  for (const id of ['#weather', '#weatherCard']) {
    const el = $(id);
    if (!el) continue;
    el.addEventListener('click', (e) => {
      if (e.target.closest('.weather-err')) { failed = false; render(); load(); return; }
      showDetail();
    });
  }
  load();
  setInterval(load, 30 * 60 * 1000);
  window.Weather = { load, wmo, rainHint, showDetail, get data() { return data; }, get place() { return place; } };
})();
