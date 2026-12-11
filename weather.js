// Vejr: fast kort på Hjem (nu, timer, 6 dage) + lille vejr i toppen på de andre faner fra Open-Meteo (gratis, ingen nøgle). Placering gemmes pr. skærm.
(() => {
  'use strict';
  const { $, esc, LOCALE } = window.Dash;
  const KEY = 'bronimo.weather.place';
  let place = null;
  try { place = JSON.parse(localStorage.getItem(KEY)); } catch { place = null; }

  // WMO-vejrkoder -> ikon og tekst
  function wmo(code, day = true) {
    const c = Number(code);
    if (c === 0) return [day ? '☀️' : '🌙', 'Klart'];
    if (c === 1) return [day ? '🌤️' : '🌙', 'Mest klart'];
    if (c === 2) return ['⛅', 'Delvist skyet'];
    if (c === 3) return ['☁️', 'Overskyet'];
    if (c === 45 || c === 48) return ['🌫️', 'Tåge'];
    if (c >= 51 && c <= 57) return ['🌦️', 'Støvregn'];
    if ((c >= 61 && c <= 67) || (c >= 80 && c <= 82)) return ['🌧️', 'Regn'];
    if ((c >= 71 && c <= 77) || c === 85 || c === 86) return ['🌨️', 'Sne'];
    if (c >= 95) return ['⛈️', 'Torden'];
    return ['🌡️', ''];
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
  const STOPS = [[-10, [94, 129, 244]], [0, [86, 182, 232]], [6, [76, 195, 138]], [13, [184, 210, 74]], [19, [255, 200, 60]], [25, [255, 138, 60]], [32, [233, 79, 79]]];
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
    if (!place) { el.innerHTML = '<div class="wx-empty"><span class="wx-icon">⛅</span> Vælg by under ⚙️ → Vejr</div>'; return; }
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
      cur.wind_speed_10m != null ? `💨 ${Math.round(cur.wind_speed_10m)} m/s` : '',
      cur.relative_humidity_2m != null ? `💧 ${Math.round(cur.relative_humidity_2m)} %` : '',
      d.sunrise ? `🌅 ${hm(d.sunrise[0])}` : '', d.sunset ? `🌇 ${hm(d.sunset[0])}` : '',
    ].filter(Boolean).map((x) => `<span>${x}</span>`).join('');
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
    const el = $('#weather');
    if (!place) {
      el.innerHTML = '<span class="weather-now"><span class="weather-icon">⛅</span><span class="weather-hint">Vælg by under ⚙️</span></span>';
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
  $('#settingsBtn').addEventListener('click', () => {
    msg(place ? `Vejret vises for ${place.name}.` : 'Ingen by valgt endnu.');
  });

  // Tryk på vejret: samme stil som kortet på Hjem, men med 24 timer og 8 dage
  async function showDetail() {
    const title = place ? `⛅ Vejr · ${esc(place.name)}` : '⛅ Vejr';
    if (!place) { window.Dash.detail(title, '<div class="cal-empty">Vælg en by under ⚙️ → Vejr.</div>'); return; }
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
        <span class="wxd-x">💨 ${Math.round(d.wind_speed_10m_max[k])} m/s</span><span class="wxd-x">🌅 ${hm(d.sunrise[k])} · 🌇 ${hm(d.sunset[k])}</span></div>`;
    }).join('');
    const [icon, text] = wmo(cur.weather_code, cur.is_day !== 0);
    const feels = cur.apparent_temperature != null ? ` · Føles som ${deg(cur.apparent_temperature)}` : '';
    const meta = [
      cur.wind_speed_10m != null ? `💨 ${Math.round(cur.wind_speed_10m)} m/s` : '',
      cur.relative_humidity_2m != null ? `💧 ${Math.round(cur.relative_humidity_2m)} %` : '',
      `☔ ${mm(d.precipitation_sum[0])} mm i dag`,
      `🌅 ${hm(d.sunrise[0])}`, `🌇 ${hm(d.sunset[0])}`,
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
  window.Weather = { load, wmo, get data() { return data; } };
})();
