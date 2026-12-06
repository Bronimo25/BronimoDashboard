// Vejr: nu + 3 dage frem fra Open-Meteo (gratis, ingen nøgle). Placering gemmes pr. skærm.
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
      latitude: place.lat, longitude: place.lon, timezone: 'Europe/Copenhagen', forecast_days: '4',
      current: 'temperature_2m,weather_code,is_day,wind_speed_10m',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max',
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

  function render() {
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

  $('#weather').addEventListener('click', (e) => { if (e.target.closest('.weather-err')) { failed = false; render(); load(); } });
  load();
  setInterval(load, 30 * 60 * 1000);
  window.Weather = { load, wmo };
})();
