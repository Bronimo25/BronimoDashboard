// Underfanerne "📊 Insight" og "🏊 Pool" på Smarthome (Runes ønske 10. dec).
// Insight: Strømpris + Forbrug (#energy fra energy.js) og grafer for de vigtigste enheder ud fra Homey Insights.
// Pool: alle enheder i Pool-zonen med målinger, sæsongrafer og energi. Alt hentes fra Homey (samme nøgle som resten).
(() => {
  'use strict';
  const { LOCALE, $, esc } = window.Dash;
  const card = $('.card-home');
  if (!card || !$('#shSub') || !window.Homey || !window.Homey.getLog) return; // ældre index.html/homey.js i cachen

  const fmt = (n, d = 0) => Number(n).toLocaleString(LOCALE, { maximumFractionDigits: d, minimumFractionDigits: d });
  const fmt1 = (n) => fmt(n, Math.abs(n) < 10 ? 1 : 0);
  const cfg = () => (window.Dash.homeyCfg ? window.Dash.homeyCfg() : null);
  const devMap = () => (window.Dash.homeyDevices ? window.Dash.homeyDevices() : null);
  const devs = () => Object.values(devMap() || {});
  const zones = () => (window.Dash.homeyZones ? window.Dash.homeyZones() : null) || {};
  const capOf = (d, k) => (d.capabilitiesObj || {})[k];
  const val = (d, k) => { const c = capOf(d, k); return c ? c.value : undefined; };
  const has = (d, k) => !!capOf(d, k);
  const zoneName = (d) => (zones()[d.zone] && zones()[d.zone].name) || '';
  const DAY = 86400000;
  const dayKey = (t) => new Date(t).toLocaleDateString('sv-SE');
  const startOfDay = (t) => { const x = new Date(t); x.setHours(0, 0, 0, 0); return x.getTime(); };
  const ago = (t) => {
    const d = Math.floor((Date.now() - t) / DAY);
    if (d < 1) return 'i dag';
    if (d === 1) return 'i går';
    return `${d} dage siden`;
  };
  const dateTxt = (t, opts = { day: 'numeric', month: 'short' }) => new Date(t).toLocaleDateString(LOCALE, opts);

  /* ---------- Underfaner ---------- */
  const SUB_KEY = 'bronimo.homey.sub';
  let sub = localStorage.getItem(SUB_KEY) || 'devices';
  if (!['devices', 'insight', 'pool', 'xpeng', 'music', 'automation'].includes(sub)) sub = 'devices';
  // På mobilen kan underfanerne skubbes sidelæns: vis den valgte
  function centerSub() {
    const act = $('#shSub .active'); const bar = $('#shSub');
    if (act && bar.scrollWidth > bar.clientWidth) bar.scrollLeft = act.offsetLeft - bar.offsetLeft - (bar.clientWidth - act.offsetWidth) / 2;
  }
  function setSub(s) {
    sub = s; localStorage.setItem(SUB_KEY, s);
    card.dataset.sub = s;
    document.querySelectorAll('#shSub [data-sub]').forEach((b) => b.classList.toggle('active', b.dataset.sub === s));
    centerSub();
    $('#insightPane').hidden = s !== 'insight';
    $('#poolPane').hidden = s !== 'pool';
    if ($('#xpengPane')) $('#xpengPane').hidden = s !== 'xpeng';
    if ($('#musicPane')) $('#musicPane').hidden = s !== 'music';
    if (window.Music) window.Music.visible(s === 'music');
    if ($('#automationPane')) $('#automationPane').hidden = s !== 'automation';
    if (window.Automation) window.Automation[s === 'automation' ? 'show' : 'hide']();
    if (s === 'xpeng' && window.Xpeng) window.Xpeng.show();
    if (s === 'insight' && window.Energy) window.Energy.render();
    render();
  }
  $('#shSub').addEventListener('click', (e) => { const b = e.target.closest('[data-sub]'); if (b) setSub(b.dataset.sub); });

  /* ---------- Data fra Homey Insights (gemt 10 min) ---------- */
  const cache = new Map(); // key -> { at, pts: [{t, v}] }
  const pending = new Map(); // key -> fetcher
  const TTL = 10 * 60000;
  function get(key, fetcher) {
    const c = cache.get(key);
    if (!c || Date.now() - c.at > TTL) pending.set(key, fetcher);
    return c ? c.pts : null;
  }
  const toPts = (r) => ((r && r.values) || []).filter((p) => p && p.v != null && p.t).map((p) => ({ t: new Date(p.t).getTime(), v: Number(p.v) })).sort((a, b) => a.t - b.t);
  const devLog = (d, cap, res) => get(`${d.id}|${cap}|${res}`, () => window.Homey.getInsights(cfg(), d.id, cap, res));
  const sysLog = (owner, id, res) => get(`${id}|${res}`, () => window.Homey.getLog(cfg(), owner, id, res));
  let loading = false;
  async function fetchPending() {
    if (loading || !pending.size) return false;
    loading = true;
    const jobs = [...pending.entries()]; pending.clear();
    for (let i = 0; i < jobs.length; i += 4) {
      await Promise.all(jobs.slice(i, i + 4).map(async ([key, fn]) => {
        let pts = [];
        try { pts = toPts(await fn()); } catch (e) { /* ingen log, eller nøglen må ikke læse Insights */ }
        cache.set(key, { at: Date.now(), pts });
      }));
    }
    loading = false;
    return true;
  }

  // kWh (eller m³) pr. dag/måned ud fra en tæller (meter_*): stigningen mellem to punkter tæller på det første punkts dag.
  // min: mindste stigning der tæller (Homey logger afrundingsstøj på 1e-14, som ellers giver usynlige søjler).
  function deltas(pts, keyFn, min = 0) {
    const out = {};
    for (let i = 1; i < pts.length; i++) {
      const dv = pts[i].v - pts[i - 1].v;
      if (!(dv > min) || dv > 500) continue; // nulstillet tæller eller urealistisk spring
      const k = keyFn(pts[i - 1].t); out[k] = (out[k] || 0) + dv;
    }
    return out;
  }
  const lastDays = (n) => Array.from({ length: n }, (_, i) => startOfDay(Date.now() - (n - 1 - i) * DAY));
  const daily = (pts, n = 30, min = 0) => { const m = deltas(pts || [], dayKey, min); return lastDays(n).map((t) => ({ t, v: m[dayKey(t)] || 0 })); };
  const monthKey = (t) => { const x = new Date(t); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}`; };
  function dailyAvg(pts) {
    const m = new Map();
    (pts || []).forEach((p) => { const k = startOfDay(p.t); const a = m.get(k) || [0, 0]; a[0] += p.v; a[1] += 1; m.set(k, a); });
    return [...m.entries()].sort((a, b) => a[0] - b[0]).map(([t, [s, n]]) => ({ t: t + DAY / 2, v: s / n }));
  }

  /* ---------- Grafer (SVG tegnes i den faktiske størrelse, så tekst ikke strækkes) ---------- */
  const charts = new Map(); let chartId = 0;
  const chart = (spec, cls = '') => { const id = `ic${++chartId}`; charts.set(id, spec); return `<div class="ins-chart ${cls}" data-chart="${id}"></div>`; };
  const niceStep = (span, n = 4) => { const raw = span / n || 1; const m = 10 ** Math.floor(Math.log10(raw)); return [1, 2, 2.5, 5, 10].map((k) => k * m).find((k) => k >= raw); };
  const decOf = (step) => (step >= 1 ? 0 : step >= 0.1 ? 1 : 2);
  const MON = ['jan', 'feb', 'mar', 'apr', 'maj', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
  function xTicks(x0, x1) {
    const span = x1 - x0; const out = [];
    if (span <= 1.6 * DAY) {
      for (let t = startOfDay(x0); t <= x1; t += 6 * 3600000) if (t >= x0) { const h = new Date(t).getHours(); out.push([t, h === 0 ? dateTxt(t, { weekday: 'short' }) : String(h).padStart(2, '0')]); }
    } else if (span <= 10 * DAY) {
      for (let t = startOfDay(x0) + DAY; t <= x1; t += DAY) out.push([t, dateTxt(t, { weekday: 'short' })]);
    } else if (span <= 70 * DAY) {
      for (let t = startOfDay(x0) + DAY; t <= x1; t += DAY) { const d = new Date(t); if (d.getDate() % 5 === 1 && d.getDate() < 30) out.push([t, `${d.getDate()}/${d.getMonth() + 1}`]); }
    } else {
      const d = new Date(x0); d.setDate(1); d.setHours(0, 0, 0, 0);
      for (d.setMonth(d.getMonth() + 1); d.getTime() <= x1; d.setMonth(d.getMonth() + 1)) out.push([d.getTime(), MON[d.getMonth()]]);
    }
    return out;
  }
  function lineSvg(s, w, h) {
    const series = s.series.filter((x) => x.pts && x.pts.length > 1);
    if (!series.length) return `<div class="ins-nodata">${s.empty || 'Ingen data i perioden'}</div>`;
    const all = series.flatMap((x) => x.pts);
    const x0 = s.x0 ?? Math.min(...all.map((p) => p.t)); const x1 = s.x1 ?? Math.max(...all.map((p) => p.t));
    let lo = Math.min(...all.map((p) => p.v)); let hi = Math.max(...all.map((p) => p.v));
    if (s.band && s.bandInView !== false) { lo = Math.min(lo, s.band[0]); hi = Math.max(hi, s.band[1]); }
    if (s.min != null) lo = Math.min(lo, s.min);
    if (hi - lo < (s.minSpan || 1)) { const m = (hi + lo) / 2; lo = m - (s.minSpan || 1) / 2; hi = m + (s.minSpan || 1) / 2; }
    const step = niceStep(hi - lo); lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
    const pl = 38, pr = 8, pt = 6, pb = 18; const iw = w - pl - pr, ih = h - pt - pb;
    const X = (t) => pl + ((t - x0) / (x1 - x0 || 1)) * iw; const Y = (v) => pt + (1 - (v - lo) / (hi - lo || 1)) * ih;
    let o = `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img">`;
    if (s.band) { const a = Math.max(lo, s.band[0]), b = Math.min(hi, s.band[1]); if (b > a) o += `<rect x="${pl}" y="${Y(b).toFixed(1)}" width="${iw}" height="${(Y(a) - Y(b)).toFixed(1)}" class="ins-band"/>`; }
    for (let v = lo; v <= hi + step / 2; v += step) o += `<line x1="${pl}" x2="${w - pr}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" class="ins-gl"/><text x="${pl - 5}" y="${(Y(v) + 3.5).toFixed(1)}" text-anchor="end" class="ins-tx">${fmt(v, decOf(step))}</text>`;
    xTicks(x0, x1).forEach(([t, l]) => { o += `<text x="${X(t).toFixed(1)}" y="${h - 4}" text-anchor="middle" class="ins-tx">${esc(l)}</text>`; });
    series.forEach((x) => {
      const d = x.pts.filter((p) => p.t >= x0 && p.t <= x1).map((p) => `${X(p.t).toFixed(1)},${Y(p.v).toFixed(1)}`).join(' ');
      if (!d) return;
      if (x.area) o += `<polygon points="${X(Math.max(x0, x.pts[0].t)).toFixed(1)},${Y(lo).toFixed(1)} ${d} ${X(Math.min(x1, x.pts[x.pts.length - 1].t)).toFixed(1)},${Y(lo).toFixed(1)}" fill="${x.color}" opacity=".12"/>`;
      o += `<polyline points="${d}" fill="none" stroke="${x.color}" stroke-width="${x.thin ? 1.4 : 2}" stroke-linejoin="round" stroke-linecap="round"${x.dash ? ' stroke-dasharray="5 4"' : ''}/>`;
    });
    return `${o}</svg>`;
  }
  function barSvg(s, w, h) {
    const g = s.groups; if (!g.length) return '<div class="ins-nodata">Ingen data</div>';
    const tot = g.map((x) => x.vals.reduce((a, b) => a + b.v, 0));
    const maxV = s.grouped ? Math.max(...g.flatMap((x) => x.vals.map((v) => v.v))) : Math.max(...tot);
    if (!(maxV > 0)) return `<div class="ins-nodata">${s.empty || 'Intet forbrug i perioden'}</div>`;
    const step = niceStep(maxV, 3); const top = Math.ceil(maxV * 1.08 / step) * step;
    const pl = 34, pr = 4, pt = s.labels ? 14 : 6, pb = 18; const iw = w - pl - pr, ih = h - pt - pb; const bw = iw / g.length;
    const Y = (v) => pt + (1 - v / top) * ih;
    let o = `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img">`;
    for (let v = 0; v <= top + step / 2; v += step) o += `<line x1="${pl}" x2="${w - pr}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" class="ins-gl"/><text x="${pl - 5}" y="${(Y(v) + 3.5).toFixed(1)}" text-anchor="end" class="ins-tx">${fmt(v, decOf(step))}</text>`;
    g.forEach((x, i) => {
      const gap = Math.min(4, bw * 0.2); const x0 = pl + i * bw + gap / 2; const bwi = bw - gap;
      if (s.grouped) {
        const n = x.vals.length; const sw = bwi / n;
        x.vals.forEach((v, j) => {
          const y = Y(v.v); o += `<rect x="${(x0 + j * sw).toFixed(1)}" y="${y.toFixed(1)}" width="${Math.max(1, sw - 1.5).toFixed(1)}" height="${(Y(0) - y).toFixed(1)}" rx="2" fill="${v.color}"/>`;
          if (s.labels && v.v > 0) o += `<text x="${(x0 + j * sw + sw / 2).toFixed(1)}" y="${(y - 3).toFixed(1)}" text-anchor="middle" class="ins-tx">${fmt1(v.v)}</text>`;
        });
      } else {
        let acc = 0;
        x.vals.forEach((v) => { if (!(v.v > 0)) return; const y1 = Y(acc), y2 = Y(acc + v.v); acc += v.v; o += `<rect x="${x0.toFixed(1)}" y="${y2.toFixed(1)}" width="${Math.max(1, bwi).toFixed(1)}" height="${Math.max(0.5, y1 - y2).toFixed(1)}" rx="2" fill="${v.color}"${x.dim ? ' opacity=".45"' : ''}/>`; });
        if (s.labels && acc > 0) o += `<text x="${(x0 + bwi / 2).toFixed(1)}" y="${(Y(acc) - 3).toFixed(1)}" text-anchor="middle" class="ins-tx">${fmt1(acc)}</text>`;
      }
      if (x.tick) o += `<text x="${(pl + i * bw + bw / 2).toFixed(1)}" y="${h - 4}" text-anchor="middle" class="ins-tx">${esc(x.tick)}</text>`;
    });
    return `${o}</svg>`;
  }
  function drawCharts(root) {
    root.querySelectorAll('.ins-chart[data-chart]').forEach((el) => {
      const s = charts.get(el.dataset.chart); if (!s) return;
      const w = Math.max(120, Math.floor(el.clientWidth)); const h = Math.max(60, Math.floor(el.clientHeight));
      el.innerHTML = s.type === 'bars' ? barSvg(s, w, h) : lineSvg(s, w, h);
    });
  }

  /* ---------- Fælles byggeklodser ---------- */
  const COLORS = ['#eda67a', '#b197e6', '#6fc3cf', '#7cc79c', '#e890b8', '#a3adbd'];
  const OUT_COLOR = '#7fa6ea';
  const pill = (cls, txt) => `<span class="ins-pill ${cls}">${txt}</span>`;
  const legend = (items) => `<div class="ins-leg">${items.map(([c, l, dash]) => `<span><i style="background:${c}"${dash ? ' class="dash"' : ''}></i>${esc(l)}</span>`).join('')}</div>`;
  const tile = (cls, head, body, devId) => `<section class="ins-tile ${cls}"${devId ? ` data-dev="${esc(devId)}"` : ''}><div class="ins-head">${head}</div>${body}</section>`;
  const RANGES = [['last24Hours', '24 t'], ['last7Days', '7 d'], ['last31Days', '30 d'], ['thisYear', 'I år']];
  const rangeOf = (k, def) => localStorage.getItem(`bronimo.ins.${k}`) || def;
  const rangeSeg = (k, cur, list = RANGES) => `<div class="seg ins-seg">${list.map(([id, l]) => `<button type="button" class="seg-btn${id === cur ? ' active' : ''}" data-ins-range="${k}:${id}">${l}</button>`).join('')}</div>`;
  const fact = (label, value, sub = '', color = '') => `<div class="ins-fact"><span class="stat-label">${label}</span><b${color ? ` style="color:color-mix(in srgb, ${color} 45%, var(--text))"` : ''}>${value}</b>${sub ? `<span class="stat-sub">${sub}</span>` : ''}</div>`;
  const facts = (...f) => `<div class="ins-facts">${f.join('')}</div>`;
  const energyUse = (id) => (window.Energy && window.Energy.deviceUse ? window.Energy.deviceUse(id) : null);
  const yearDev = (id) => { const r = window.Energy && window.Energy.report && window.Energy.report('year'); return r ? r.devices.find((x) => x.id === id) : null; };
  const krTxt = (v) => `${fmt(v, v < 100 ? 2 : 0)} kr`;
  const meterOf = (d) => Object.entries(d.capabilitiesObj || {}).find(([k, c]) => /^meter_/.test(k) && !/exported/.test(k) && c.units === 'kWh');
  const powerOf = (d) => { const e = Object.entries(d.capabilitiesObj || {}).find(([k, c]) => /^measure_/.test(k) && (c.units === 'W' || c.units === 'kW')); return e ? (Number(e[1].value) || 0) * (e[1].units === 'kW' ? 1000 : 1) : null; };
  const wTxt = (w) => (w >= 1000 ? `${fmt(w / 1000, 1)} kW` : `${fmt(w)} W`);
  const OUTBUILDING = /skur|værksted|vaerksted|garage|udhus|carport|kælder|loft/i;
  const isPool = (d) => /pool/i.test(zoneName(d));
  const UNITS = { last24Hours: 'sidste døgn', last7Days: 'sidste 7 dage', last31Days: 'sidste 30 dage', thisYear: 'i år' };

  /* ---------- Insight ---------- */
  function tempTile() {
    const sensors = devs().filter((d) => has(d, 'measure_temperature') && OUTBUILDING.test(`${d.name} ${zoneName(d)}`) && !isPool(d)).sort((a, b) => a.name.localeCompare(b.name, LOCALE));
    if (!sensors.length) return '';
    const res = rangeOf('temp', 'last7Days');
    const series = sensors.map((d, i) => ({ d, color: COLORS[i % COLORS.length], pts: devLog(d, 'measure_temperature', res) }));
    const out = sysLog('homey:manager:weather', 'homey:manager:weather:temperature', res);
    const lows = series.map((s) => (s.pts && s.pts.length ? Math.min(...s.pts.map((p) => p.v)) : null));
    const lowAll = lows.filter((x) => x != null);
    const low = lowAll.length ? Math.min(...lowAll) : null;
    const lowName = low != null ? series[lows.indexOf(low)].d.name : '';
    const wet = sensors.filter((d) => Number(val(d, 'measure_humidity')) >= 75);
    let status = '';
    if (low != null) status = low < 0 ? pill('bad', `Frost! Laveste ${fmt(low, 1)}° (${esc(lowName)})`) : low < 5 ? pill('warn', `Koldt: laveste ${fmt(low, 1)}° (${esc(lowName)})`) : pill('ok', `Frostfrit ${UNITS[res]} · laveste ${fmt(low, 1)}°`);
    if (wet.length) status += pill('warn', `Høj fugt: ${wet.map((d) => `${esc(d.name)} ${fmt(val(d, 'measure_humidity'))} %`).join(', ')}`);
    const outNow = out && out.length ? out[out.length - 1].v : null;
    const title = sensors.map((d) => d.name.replace(/^temperatur\s*/i, '')).join(' og ').replace(/^./, (c) => c.toUpperCase());
    const head = `<h3>🌡️ ${esc(title)} · temperatur</h3>${rangeSeg('temp', res)}`;
    const body = facts(...series.map((s) => fact(esc(s.d.name.replace(/^temperatur\s*/i, '').replace(/^./, (c) => c.toUpperCase())), `${fmt(val(s.d, 'measure_temperature'), 1)}°`, has(s.d, 'measure_humidity') ? `${fmt(val(s.d, 'measure_humidity'))} % fugt` : '', s.color)),
      outNow != null ? fact('Ude', `${fmt(outNow, 1)}°`, 'Homeys vejr', OUT_COLOR) : '')
      + `<div class="ins-status">${status}</div>`
      + chart({ type: 'line', band: [5, 30], bandInView: false, series: [...series.map((s) => ({ pts: s.pts, color: s.color })), { pts: out, color: OUT_COLOR, dash: true, thin: true }] }, 'tall')
      + legend([...series.map((s) => [s.color, s.d.name]), [OUT_COLOR, 'Ude (Homeys vejr)', true], ['#bfe7cd', 'Over 5° (frostfrit)']]);
    return tile('t-temp', head, body);
  }

  function plugsTile() {
    const plugs = devs().filter((d) => has(d, 'meter_power') && OUTBUILDING.test(`${d.name} ${zoneName(d)}`) && !isPool(d) && d.class !== 'evcharger').sort((a, b) => a.name.localeCompare(b.name, LOCALE));
    if (!plugs.length) return '';
    const s = plugs.map((d, i) => ({ d, color: COLORS[i % COLORS.length], days: daily(devLog(d, 'meter_power', 'last31Days'), 30) }));
    const groups = lastDays(30).map((t, i) => { const dd = new Date(t); return { tick: dd.getDate() % 5 === 1 && dd.getDate() < 30 ? `${dd.getDate()}/${dd.getMonth() + 1}` : '', vals: s.map((x) => ({ v: x.days[i].v, color: x.color })) }; });
    const body = facts(...s.map((x) => {
      const sum = x.days.reduce((a, b) => a + b.v, 0); const u = energyUse(x.d.id); const w = powerOf(x.d);
      const sub = [u && u.month ? `${krTxt(u.month.kr)} denne måned` : '', w ? `bruger ${wTxt(w)} nu` : val(x.d, 'onoff') === false ? 'slukket nu' : ''].filter(Boolean).join(' · ');
      return fact(esc(x.d.name), `${fmt1(sum)} kWh`, sub, x.color);
    })) + chart({ type: 'bars', groups }, 'tall') + legend(s.map((x) => [x.color, x.d.name]));
    return tile('t-plugs', `<h3>🔌 ${esc(plugs.map((d) => d.name).join(' og '))} · kWh pr. dag</h3><span class="ins-r">sidste 30 dage</span>`, body);
  }

  function evTiles() {
    const evs = devs().filter((d) => d.class === 'evcharger' || (meterOf(d) && !/^meter_power/.test(meterOf(d)[0])));
    return evs.map((d) => {
      const [cap] = meterOf(d) || ['meter_power'];
      const days = daily(devLog(d, cap, 'last31Days'), 30);
      const sum = days.reduce((a, b) => a + b.v, 0); const nights = days.filter((x) => x.v > 0.5).length;
      const u = energyUse(d.id); const w = powerOf(d);
      let lastRun = null;
      for (let i = days.length - 1; i >= 0; i--) { if (days[i].v > 0.5) { let j = i, k = 0; while (j >= 0 && days[j].v > 0.5) { k += days[j].v; j--; } lastRun = { t: days[j + 1].t, kwh: k }; break; } }
      const groups = days.map((x) => { const dd = new Date(x.t); return { tick: dd.getDate() % 5 === 1 && dd.getDate() < 30 ? `${dd.getDate()}/${dd.getMonth() + 1}` : '', vals: [{ v: x.v, color: '#7cc79c' }] }; });
      const body = facts(
        fact('Sidste 30 dage', `${fmt1(sum)} kWh`, `opladning ${nights} af 30 dage`),
        u && u.month ? fact('Denne måned', krTxt(u.month.kr), `${fmt1(u.month.kwh)} kWh · Homeys timepriser`) : '',
        fact('Nu', w ? `Lader ${wTxt(w)}` : 'Lader ikke', lastRun ? `Sidst: ${dateTxt(lastRun.t)} · ${fmt1(lastRun.kwh)} kWh` : ''),
      ) + chart({ type: 'bars', groups }, 'mid');
      return tile('t-ev', `<h3>🚗 ${esc(d.name)} · opladning</h3><span class="ins-r">kWh pr. dag</span>`, body, d.id);
    }).join('');
  }

  // Energi pr. måned for Pool-zonens stik (pumpe/saltgenerator, varmepumpe). Bruges både på Insight og Pool.
  function poolEnergyTile(big) {
    const meters = devs().filter((d) => isPool(d) && has(d, 'meter_power'));
    if (!meters.length) return '';
    const s = meters.map((d, i) => ({ d, color: ['#6fc3cf', '#eda67a', '#b197e6', '#7cc79c'][i % 4], m: deltas(devLog(d, 'meter_power', 'thisYear') || [], monthKey) }));
    const keys = [...new Set(s.flatMap((x) => Object.keys(x.m)))].sort();
    const used = keys.filter((k) => s.some((x) => (x.m[k] || 0) > 0.5));
    const now = new Date(); const yr = now.getFullYear();
    const groups = used.map((k) => ({ tick: MON[Number(k.slice(5)) - 1], vals: s.map((x) => ({ v: x.m[k] || 0, color: x.color })) }));
    const body = facts(...s.map((x) => {
      const sum = Object.values(x.m).reduce((a, b) => a + b, 0); const y = yearDev(x.d.id); const w = powerOf(x.d);
      return fact(esc(x.d.name.trim()), `${fmt(sum)} kWh`, [y ? `${krTxt(y.kr)} i ${yr}` : '', w ? `${wTxt(w)} nu` : 'slukket nu'].filter(Boolean).join(' · '), x.color);
    })) + chart({ type: 'bars', grouped: true, labels: true, groups, empty: 'Intet forbrug i år' }, big ? 'tall' : 'mid') + legend(s.map((x) => [x.color, x.d.name.trim()]));
    return tile('t-poolE', `<h3>${big ? '⚡ Energi' : '🏊 Pool · energi'} pr. måned</h3><span class="ins-r">${yr} · kWh</span>`, body);
  }

  // Vandmålere (meter_water) på havevandingen. Tallet er liter de sidste 30 dage, ikke forbruget lige nu (Rune 13. dec).
  function waterTile() {
    const ws = devs().filter((d) => has(d, 'meter_water'));
    if (!ws.length) return '';
    const s = ws.map((d, i) => {
      const k = /m³|m3/.test(capOf(d, 'meter_water').units || '') ? 1000 : 1;
      const min = 0.5 / k; // under en halv liter er støj
      const yearPts = devLog(d, 'meter_water', 'thisYear') || [];
      let last = null;
      for (let j = yearPts.length - 1; j > 0; j--) if (yearPts[j].v - yearPts[j - 1].v > min) { last = yearPts[j - 1].t; break; }
      const days = daily(devLog(d, 'meter_water', 'last31Days'), 30, min);
      return { d, color: ['#7fa6ea', '#6fc3cf', '#7cc79c', '#b197e6'][i % 4], k, days, last, sum: days.reduce((a, b) => a + b.v, 0) * k, year: (deltas(yearPts, () => 'y', min).y || 0) * k };
    });
    const flowTxt = (d) => {
      const f = Number(val(d, 'measure_water'));
      if (f > 0) return `<span style="color:var(--green);font-weight:650">vander nu · ${fmt1(f)} L/min</span>`;
      return val(d, 'onoff') ? 'åben nu' : 'lukket nu';
    };
    const lastAll = Math.max(0, ...s.map((x) => x.last || 0));
    const groups = lastDays(30).map((t, i) => { const dd = new Date(t); return { tick: dd.getDate() % 5 === 1 && dd.getDate() < 30 ? `${dd.getDate()}/${dd.getMonth() + 1}` : '', vals: s.map((x) => ({ v: x.days[i].v * x.k, color: x.color })) }; });
    const body = facts(...s.map((x) => fact(esc(x.d.name), `${fmt(x.sum)} L <small class="ins-unit">på 30 dage</small>`,
      [x.last ? `sidst vandet ${dateTxt(x.last)}` : '', `${fmt(x.year)} L i år`, flowTxt(x.d)].filter(Boolean).join(' · '), x.color)))
      + chart({ type: 'bars', groups, empty: `Ingen vanding de sidste 30 dage${lastAll ? ` · sidst ${dateTxt(lastAll, { day: 'numeric', month: 'long' })}` : ''}` }, 'mid') + legend(s.map((x) => [x.color, x.d.name]));
    return tile('t-water', '<h3>💧 Vanding · liter pr. dag</h3><span class="ins-r">sidste 30 dage</span>', body);
  }

  function batteryTile() {
    const bs = devs().filter((d) => val(d, 'measure_battery') != null).map((d) => ({ d, v: Number(val(d, 'measure_battery')) })).sort((a, b) => a.v - b.v);
    if (!bs.length) return '';
    const low = bs.filter((x) => x.v < 20).length;
    const rows = bs.slice(0, 9).map((x) => `<div class="ins-batt" data-dev="${esc(x.d.id)}"><span>${esc(x.d.name)}</span><span class="ins-bbar"><i class="${x.v < 20 ? 'bad' : x.v < 40 ? 'warn' : ''}" style="width:${Math.max(3, Math.min(100, x.v))}%"></i></span><b>${fmt(x.v)} %</b></div>`).join('');
    return tile('t-batt', `<h3>🔋 Batterier</h3><span class="ins-r">${bs.length} enheder · laveste først</span>`,
      `<div class="ins-status">${low ? pill('bad', `${low} under 20 %`) : pill('ok', 'Ingen under 20 %')}</div><div class="ins-blist">${rows}</div>`);
  }

  // Påfyldning = afstanden falder mindst 40 mm og bliver nede: medianen i døgnet efter et punkt er 40 mm under medianen i døgnet før.
  // Enkeltspring i målingen (støj på ±30 mm) tæller ikke. Ved flere punkter i træk i samme påfyldning vælges det største fald.
  function refillTime(pts) {
    if (!pts || pts.length < 4) return null;
    const med = (a) => { const b = a.map((p) => p.v).sort((x, y) => x - y); const m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };
    const drop = pts.map((p, i) => {
      const before = pts.filter((q, j) => j < i && q.t >= p.t - DAY); const after = pts.filter((q, j) => j >= i && q.t < p.t + DAY);
      return before.length >= 2 && after.length >= 2 ? med(before) - med(after) : 0;
    });
    let i = drop.length - 1; while (i >= 0 && drop[i] < 40) i--;
    if (i < 0) return null;
    let best = i; while (i >= 0 && drop[i] >= 40) { if (drop[i] > drop[best]) best = i; i--; }
    return pts[best].t;
  }

  // Blødgøringsanlæg: ultralydssensor, der måler afstanden ned til saltet (Rune 10. dec). Større afstand = mindre salt.
  function saltTile() {
    // Støvsugere (Roborock m.fl.) har også alarm_tank_empty, så de skal sorteres fra; navnet med salt/blødgør foretrækkes.
    const SALT = /salt|blødgør|blodgor|softener/i;
    const isLevel = ([k, c]) => /^measure_/.test(k) && k !== 'measure_battery' && typeof c.value === 'number';
    const cands = devs().filter((x) => has(x, 'alarm_tank_empty') && x.class !== 'vacuumcleaner' && !isPool(x)
      && Object.entries(x.capabilitiesObj || {}).some(isLevel));
    const d = cands.find((x) => SALT.test(x.name)) || cands[0];
    if (!d) return '';
    const e = Object.entries(d.capabilitiesObj || {}).find(isLevel);
    if (!e) return '';
    const [cap, c] = e; const unit = c.units || '';
    const res = rangeOf('salt', 'thisYear');
    const pts = devLog(d, cap, res);
    const refill = refillTime(devLog(d, cap, 'thisYear'));
    const empty = val(d, 'alarm_tank_empty');
    const body = facts(
      fact('Afstand ned til saltet', `${fmt(c.value)} ${esc(unit)}`, 'større afstand = mindre salt'),
      fact('Status', empty ? 'Tom – fyld salt på' : 'OK', '', empty ? 'var(--red)' : 'var(--green)'),
      refill ? fact('Sidst fyldt op', dateTxt(refill), ago(refill)) : '',
    ) + chart({ type: 'line', series: [{ pts, color: '#a3adbd', area: true }] }, 'mid');
    return tile('t-salt', `<h3>🧂 Blødgøringsanlæg · salt</h3>${rangeSeg('salt', res, [['last31Days', '30 d'], ['thisYear', 'I år']])}`, body, d.id);
  }

  // Rack-blæseren (et stik med navnet blæser/fan) vises ved siden af CPU-temperaturen (Rune 13. dec).
  function fanChip() {
    const f = devs().find((d) => /blæser|blaeser|\bfan\b|ventilator/i.test(d.name) && has(d, 'onoff'));
    if (!f) return '';
    const w = powerOf(f); const on = val(f, 'onoff') === true;
    const run = on && (w == null || w > 0.5);
    const txt = run ? `kører${w != null ? ` · ${w < 10 ? `${fmt1(w)} W` : wTxt(w)}` : ''}` : on ? 'tændt, men bruger 0 W' : 'slukket';
    return `<span class="ins-fan ${run ? 'on' : on ? 'warn' : 'off'}" data-dev="${esc(f.id)}"><i class="fan-ico">${FAN_SVG}</i>${esc(f.name.trim())} ${txt}</span>`;
  }
  const FAN_SVG = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><g fill="currentColor"><circle cx="12" cy="12" r="2.2"/><path d="M12 9.6c-.6-2.6.2-6.4 3-6.6 2.6-.2 3.4 3 1.4 4.7-1.3 1.1-2.8 1.5-4.4 1.9z"/><path d="M14.2 13.2c2.6.8 5.5 3.4 4.3 5.9-1.1 2.4-4.3 1.5-4.7-1.1-.3-1.7.1-3.2.4-4.8z"/><path d="M9.8 13.2c-2 1.8-5.7 3-7.3.7-1.5-2.1.8-4.5 3.3-3.6 1.6.6 2.7 1.7 4 2.9z"/></g></svg>';

  function homeyTile() {
    const res = rangeOf('cpu', 'last7Days');
    const pts = sysLog('homey:manager:system', 'homey:manager:system:temperature', res);
    if (pts && !pts.length) return '';
    const now = pts && pts.length ? pts[pts.length - 1].v : null; const mx = pts && pts.length ? Math.max(...pts.map((p) => p.v)) : null;
    const body = facts(fact('CPU nu', now != null ? `${fmt(now, 1)}°` : '–'), fact('Højeste', mx != null ? `${fmt(mx, 1)}°` : '–', UNITS[res]))
      + `<div class="ins-status">${now == null ? '' : now > 75 ? pill('bad', 'Varm – tjek ventilation') : pill('ok', 'Normal temperatur')}</div>`
      + chart({ type: 'line', series: [{ pts, color: '#e890b8', area: true }], minSpan: 4 }, 'mid');
    return tile('t-homey', `<h3>🖥️ Homey Pro · CPU-temperatur</h3>${fanChip()}${rangeSeg('cpu', res, [['last24Hours', '24 t'], ['last7Days', '7 d'], ['last31Days', '30 d']])}`, body);
  }

  function insightHtml() {
    // Batterierne står øverst ved siden af Strømpris og Forbrug (#insightSide), så fanen kan ses uden at scrolle på 27"-skærmen
    const side = $('#insightSide');
    return (side ? '' : batteryTile()) + [tempTile(), plugsTile(), evTiles(), poolEnergyTile(false), waterTile(), saltTile(), homeyTile()].join('');
  }

  /* ---------- Pool ---------- */
  const POOL = [
    { cap: 'measure_ph', name: 'pH', unit: '', dec: 2, ideal: [7.0, 7.4], scale: [6, 8.4], ok: [5.5, 9], color: '#b197e6' },
    { cap: 'measure_orp', name: 'Redox', unit: 'mV', dec: 0, ideal: [650, 750], scale: [300, 900], ok: [50, 1200], color: '#6fc3cf' },
    { cap: 'measure_salt', name: 'Salt', unit: 'mg/L', dec: 0, ideal: [3000, 4500], scale: [1000, 6000], ok: [500, 10000], color: '#7fa6ea' },
    { cap: 'measure_temperature', name: 'Vandtemperatur', unit: '°C', dec: 1, ideal: [26, 30], scale: [5, 35], ok: [0, 45], color: '#eda67a' },
    { cap: 'measure_tds', name: 'TDS', unit: 'ppm', dec: 0, ideal: null, scale: [0, 5000], ok: [1, 20000], color: '#a3adbd' },
  ];
  const numTxt = (v, dec) => fmt(v, dec);
  function scaleBg(m) {
    if (!m.ideal) return 'var(--line)';
    const [a, b] = m.scale; const p = (v) => Math.max(0, Math.min(100, ((v - a) / (b - a)) * 100));
    const lo = p(m.ideal[0]), hi = p(m.ideal[1]), w = (hi - lo) * 0.6 + 4;
    return `linear-gradient(90deg, #f2b8b8 0%, #f7dca0 ${Math.max(0, lo - w)}%, #bfe7cd ${lo}%, #bfe7cd ${hi}%, #f7dca0 ${Math.min(100, hi + w)}%, #f2b8b8 100%)`;
  }
  // Homey gentager den sidste værdi, når måleren ikke sender (fx før sæsonen). Præcis samme værdi i et døgn eller mere = ingen måling.
  function dropFlat(pts) {
    const out = []; let i = 0;
    while (i < pts.length) {
      let j = i; while (j + 1 < pts.length && Math.abs(pts[j + 1].v - pts[i].v) < 1e-6 * Math.max(1, Math.abs(pts[i].v))) j++;
      if (j === i || pts[j].t - pts[i].t < DAY) for (let k = i; k <= j; k++) out.push(pts[k]);
      i = j + 1;
    }
    return out;
  }
  // Rensede sæsondata: kun værdier, der giver mening, og kun dage hvor måleren lå i vandet (salt over 500 mg/L).
  function poolSeries(meter, m, res, lastReal) {
    const raw = devLog(meter, m.cap, res); if (!raw) return null;
    const saltRaw = has(meter, 'measure_salt') ? devLog(meter, 'measure_salt', res) : null;
    const dry = new Set((saltRaw || []).filter((p) => p.v < 500).map((p) => dayKey(p.t)));
    const pts = dropFlat(raw).filter((p) => p.v >= m.ok[0] && p.v <= m.ok[1] && p.t <= lastReal + 6 * 3600000 && !dry.has(dayKey(p.t)));
    return res === 'thisYear' || res === 'lastYear' ? dailyAvg(pts) : pts;
  }
  function poolHtml() {
    const pd = devs().filter(isPool);
    if (!pd.length) return '<div class="cal-empty">Fandt ingen enheder i en zone med "Pool" i navnet.</div>';
    const meter = pd.find((d) => has(d, 'measure_ph') || has(d, 'measure_orp'));
    let html = '';
    const ms = meter ? POOL.filter((m) => has(meter, m.cap) && (m.cap !== 'measure_tds' || val(meter, m.cap) != null)) : [];
    if (meter) {
      const lastReal = Math.max(...ms.map((m) => Date.parse(capOf(meter, m.cap).lastUpdated || 0) || 0));
      const staleDays = lastReal ? Math.floor((Date.now() - lastReal) / DAY) : null;
      const inAir = val(meter, 'measure_salt') != null && Number(val(meter, 'measure_salt')) < 500;
      const stale = staleDays == null || staleDays >= 2 || inAir;
      const res = rangeOf('pool', 'thisYear');
      const series = ms.map((m) => ({ m, pts: poolSeries(meter, m, res, lastReal || Date.now()) }));
      const seasonPts = series.find((s) => s.m.cap === 'measure_temperature') || series[0];
      const lastGood = seasonPts && seasonPts.pts && seasonPts.pts.length ? seasonPts.pts[seasonPts.pts.length - 1] : null;
      if (stale) {
        html += `<div class="pool-stale"><span class="ps-ico">⏸️</span><div><b>${esc(meter.name)} har ikke målt ${lastReal ? `siden ${dateTxt(lastReal, { day: 'numeric', month: 'long' })} (${ago(lastReal)})` : 'endnu'}</b>
          <span>Tallene er grå og viser ikke vandet nu.${inAir ? ` Den har sidst målt i luften (salt ${fmt(val(meter, 'measure_salt'))} mg/L).` : ''}${lastGood && res === 'thisYear' ? ` Sidste gode måling i vandet: ${dateTxt(lastGood.t, { day: 'numeric', month: 'long' })}.` : ''}</span></div>
          ${has(meter, 'measure_battery') ? `<span class="ins-pill mut">Batteri ${fmt(val(meter, 'measure_battery'))} %</span>` : ''}</div>`;
      }
      // Målerne lige nu
      const gauges = ms.map((m) => {
        const v = Number(val(meter, m.cap)); const okv = !Number.isNaN(v) && val(meter, m.cap) != null;
        const pos = okv ? Math.max(0, Math.min(100, ((v - m.scale[0]) / (m.scale[1] - m.scale[0])) * 100)) : null;
        const inIdeal = okv && m.ideal && v >= m.ideal[0] && v <= m.ideal[1];
        const s = series.find((x) => x.m === m);
        const lastS = s && s.pts && s.pts.length ? s.pts[s.pts.length - 1] : null;
        return `<div class="pool-g${stale ? ' stale' : ''}" data-dev="${esc(meter.id)}"><span class="stat-label">${m.name}</span>
          <b class="pg-v${!stale && m.ideal ? (inIdeal ? ' good' : ' off') : ''}">${okv ? numTxt(v, m.dec) : '–'} <small>${m.unit}</small></b>
          <div class="pg-scale" style="background:${scaleBg(m)}">${pos != null ? `<i style="left:${pos}%"></i>` : ''}</div>
          <span class="stat-sub">${m.ideal ? `Ideelt ${numTxt(m.ideal[0], m.dec ? 1 : 0)}–${numTxt(m.ideal[1], m.dec ? 1 : 0)} ${m.unit}` : '&nbsp;'}</span>
          ${stale && lastS ? `<span class="stat-sub">Sidst i vandet: <b>${numTxt(lastS.v, m.dec)} ${m.unit}</b></span>` : ''}</div>`;
      }).join('');
      const others = pd.filter((d) => d !== meter).sort((a, b) => a.name.localeCompare(b.name, LOCALE)).map((d) => {
        const w = powerOf(d); const on = val(d, 'onoff');
        const multi = Object.keys(d.capabilitiesObj || {}).filter((k) => /^onoff\./.test(k));
        let st = '';
        if (w != null) st = w > 1 ? `${wTxt(w)}` : on === false ? 'slukket' : '0 W';
        else if (multi.length) st = multi.map((k) => `${k.split('.')[1]}: ${val(d, k) ? 'til' : 'fra'}`).join(' · ');
        else if (on != null) st = on ? (val(d, 'dim') != null ? `tændt ${fmt(val(d, 'dim') * 100)} %` : 'tændt') : 'slukket';
        else st = '';
        const active = (w != null && w > 1) || on === true || multi.some((k) => val(d, k));
        return `<div class="pool-dev${active ? ' on' : ''}" data-dev="${esc(d.id)}"><span>${esc(d.name.trim())}</span><small>${esc(st)}</small></div>`;
      }).join('');
      html += `<section class="ins-tile t-pnow"><div class="ins-head"><h3>🏊 ${esc(meter.name)} ${stale ? '· sidst målt' : '· lige nu'}</h3><span class="ins-r">${lastReal ? `opdateret ${ago(lastReal)}` : ''}</span></div>
        <div class="pool-gs">${gauges}</div></section>
        <section class="ins-tile t-pdev"><div class="ins-head"><h3>Enheder i Pool</h3><span class="ins-r">tryk for detaljer</span></div><div class="pool-devs">${others}</div></section>`;
      // Grafer pr. måling
      const RES = [['last7Days', '7 d'], ['last31Days', '30 d'], ['thisYear', 'I år'], ['lastYear', 'Sidste år']];
      html += series.map((s, i) => {
        const pts = s.pts; const last = pts && pts.length ? pts[pts.length - 1].v : null;
        const sub = s.m.ideal && pts && pts.length ? `${pts.filter((p) => p.v >= s.m.ideal[0] && p.v <= s.m.ideal[1]).length} af ${pts.length} ${res === 'thisYear' || res === 'lastYear' ? 'dage' : 'målinger'} i det ideelle område` : '';
        return tile('t-pchart', `<h3>${s.m.name}${s.m.unit ? ` <small>${s.m.unit}</small>` : ''}</h3>${i === 0 ? rangeSeg('pool', res, RES) : `<span class="ins-r">${res === 'thisYear' || res === 'lastYear' ? 'døgnmiddel' : ''}</span>`}`,
          chart({ type: 'line', band: s.m.ideal, series: [{ pts, color: s.m.color, area: true }], empty: 'Ingen målinger fra vandet i perioden', minSpan: s.m.dec === 2 ? 0.4 : 4 }, 'mid')
          + `<div class="ins-foot">${sub}${last != null ? `${sub ? ' · ' : ''}sidst ${numTxt(last, s.m.dec)} ${s.m.unit}` : ''}</div>`, meter.id);
      }).join('');
      // Sæsonen i tal (ud fra døgnmidler for i år eller sidste år)
      if (res === 'thisYear' || res === 'lastYear') {
        const by = (cap) => (series.find((s) => s.m.cap === cap) || {}).pts || [];
        const t = by('measure_temperature'); const ph = by('measure_ph'); const orp = by('measure_orp');
        const all = series.flatMap((s) => s.pts || []);
        if (all.length) {
          const first = Math.min(...all.map((p) => p.t)); const last = Math.max(...all.map((p) => p.t));
          const hot = t.length ? t.reduce((a, b) => (b.v > a.v ? b : a)) : null;
          const rows = [
            ['Sæson (målt i vandet)', `${dateTxt(first)} – ${dateTxt(last)} (${Math.round((last - first) / DAY) + 1} dage)`],
            ph.length ? ['Dage med pH 7,0–7,4', `${ph.filter((p) => p.v >= 7 && p.v <= 7.4).length} af ${ph.length}`] : null,
            orp.length ? ['Dage med redox 650–750 mV', `${orp.filter((p) => p.v >= 650 && p.v <= 750).length} af ${orp.length}`] : null,
            t.length ? ['Dage med vand på 26° eller mere', `${t.filter((p) => p.v >= 26).length}`] : null,
            hot ? ['Varmeste dag', `${fmt(hot.v, 1)}° (${dateTxt(hot.t)})`] : null,
          ].filter(Boolean);
          html += tile('t-season', `<h3>📅 Sæsonen ${new Date(last).getFullYear()} i tal</h3>`, `<div class="ins-list">${rows.map(([a, b]) => `<div><span>${a}</span><b>${b}</b></div>`).join('')}</div>`);
        }
      }
      // Målerens batteri
      if (has(meter, 'measure_battery')) {
        const bp = devLog(meter, 'measure_battery', 'thisYear');
        const pts = bp ? dailyAvg(bp.filter((p) => p.t <= lastReal + DAY)) : null;
        let note = '';
        if (pts && pts.length > 30) { const a = pts[0], b = pts[pts.length - 1]; const perM = ((a.v - b.v) / ((b.t - a.t) / DAY)) * 30; if (perM > 0.2) note = `Falder ca. ${fmt(perM, 1)} % pr. måned i brug.`; }
        html += tile('t-pbatt', `<h3>🔋 ${esc(meter.name)} · batteri</h3><span class="ins-r">${fmt(val(meter, 'measure_battery'))} %</span>`,
          chart({ type: 'line', series: [{ pts, color: '#7cc79c', area: true }], min: 0 }, 'mid') + `<div class="ins-foot">${note}</div>`, meter.id);
      }
    }
    html += poolEnergyTile(true);
    return html;
  }

  /* ---------- Tegn og hent ---------- */
  function paint() {
    charts.clear();
    const cfgOk = cfg() && cfg().token && devMap();
    if (sub === 'insight') {
      const el = $('#insight');
      el.innerHTML = cfgOk ? insightHtml() : '<div class="cal-empty">Forbind Homey Pro under ⚙️ for at se grafer.</div>';
      const side = $('#insightSide');
      if (side) { side.innerHTML = cfgOk ? batteryTile() : ''; }
      drawCharts($('#insightPane'));
    } else if (sub === 'pool') {
      const el = $('#pool');
      el.innerHTML = cfgOk ? poolHtml() : '<div class="cal-empty">Forbind Homey Pro under ⚙️ for at se poolen.</div>';
      if (window.Fluidra) window.Fluidra.mount(); // varmepumpekortet (fluidra.js) først i gitteret
      drawCharts(el);
    }
  }
  let yearAsked = 0;
  async function render() {
    if (sub === 'devices' || sub === 'xpeng' || sub === 'music' || sub === 'automation' || $('main.grid').dataset.tab !== 'smarthome') return;
    paint();
    // Årsrapporten (kr. pr. enhed i år) hentes kun her
    if (window.Energy && window.Energy.loadReport && Date.now() - yearAsked > TTL && cfg() && cfg().token) {
      yearAsked = Date.now(); window.Energy.loadReport('year').then(() => paint());
    }
    if (await fetchPending()) paint();
  }
  window.addEventListener('homey-updated', () => render());
  document.addEventListener('click', (e) => {
    const r = e.target.closest('[data-ins-range]');
    if (r && card.contains(r)) { const [k, v] = r.dataset.insRange.split(':'); localStorage.setItem(`bronimo.ins.${k}`, v); render(); return; }
    const d = e.target.closest('#insight [data-dev], #pool [data-dev]');
    if (d && window.Dash.openDevice) window.Dash.openDevice(d.dataset.dev);
  });
  // Graferne tegnes i deres faktiske størrelse: tegn igen, når pladsen ændrer sig (vindue, eller når Strømpris/Forbrug øverst får en ny højde)
  let rz;
  const redraw = () => { clearTimeout(rz); rz = setTimeout(() => { if (sub === 'insight') drawCharts($('#insightPane')); else if (sub === 'pool') drawCharts($('#pool')); }, 120); };
  window.addEventListener('resize', redraw);
  if (window.ResizeObserver) { const ro = new ResizeObserver(redraw); ro.observe($('#insight')); ro.observe($('#pool')); }
  // Fanen Smarthome åbnes: tegn den valgte underfane (app.js kalder refreshHomey, som sender homey-updated)
  $('#tabs').addEventListener('click', () => setTimeout(() => {
    centerSub(); if (sub === 'xpeng') { if (window.Xpeng) window.Xpeng.show(); } else if (sub === 'music') { if (window.Music) window.Music.visible(true); } else if (sub === 'automation') { if (window.Automation) window.Automation.show(); } else if (sub !== 'devices') render(); }, 0));
  setSub(sub);
})();
