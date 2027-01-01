// Strøm: spotpriser og tillæg hentes fra Homey Energi (samme tal som i Homey-appen). Er Homey ikke forbundet,
// bruges Energi Data Service og derefter elprisenligenu.dk med Homeys sidst kendte formel og prisområde.
// Forbrug og kr. pr. enhed kommer fra Homeys energirapporter (dag/uge/måned/år), inkl. anslået forbrug.
(() => {
  'use strict';
  const { LOCALE, $, esc } = window.Dash;
  const CFG_KEY = 'bronimo.price2';
  const USE_KEY = 'bronimo.power.hours';
  let cfg = { res: 'quarter' }; // kun visning (kvarter/time); pris og tillæg styres i Homey
  try { cfg.res = JSON.parse(localStorage.getItem(CFG_KEY) || '{}').res || 'quarter'; } catch { /* ignorer */ }
  // Homeys tillægsformel, fx "{{([[price]]*1.25)+0.01+0.17}}", og prisområde. Huskes til når Homey ikke svarer.
  let costsFromHomey = false; // først sand, når formel og område er læst fra Homey på denne enhed
  const COST_KEY = 'bronimo.homey.priceCosts';
  let costs = { expr: '{{([[price]]*1.25)+0.01+0.17}}', area: 'DK1' };
  try { costs = { ...costs, ...JSON.parse(localStorage.getItem(COST_KEY) || '{}') }; } catch { /* ignorer */ }
  // Formlen må kun indeholde tal, regnetegn og parenteser, før den regnes ud
  function compileCosts(expr) {
    const body = String(expr || '').replace(/[{}]/g, '').replace(/\[\[price\]\]/g, 'p');
    if (!/^[\dp.+\-*/()\s]+$/.test(body)) return null;
    try { const f = new Function('p', `return (${body});`); return isFinite(f(1)) ? f : null; } catch { return null; }
  }
  let costFn = compileCosts(costs.expr) || ((p) => p * 1.25 + 0.18);
  const costText = () => String(costs.expr || '').replace(/[{}]/g, '').replace(/\[\[price\]\]/g, 'spot').replace(/\*/g, ' × ').replace(/\+/g, ' + ').replace(/\./g, ',');
  const homeyCfg = () => (window.Dash.homeyCfg ? window.Dash.homeyCfg() : null);
  const homeyReady = () => { const c = homeyCfg(); return !!(c && c.token && window.Homey && window.Homey.getEnergy); };
  let raw = []; // [{t: Date (start), dkk: DKK/MWh, mins}] som leveret (15 min)
  let prices = []; // raw eller samlet pr. time, efter cfg.res
  let fetchedAt = 0;

  const ymd = (d) => d.toLocaleDateString('sv-SE');
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const fmt = (n, dec = 0) => Number(n).toLocaleString(LOCALE, { maximumFractionDigits: dec, minimumFractionDigits: dec });
  // Pris i kr/kWh efter Homeys formel (spot i kr/kWh ind)
  const priceOf = (dkkPerMwh) => costFn(dkkPerMwh / 1000);
  const kr = (v) => fmt(v, 2);
  const hm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const endOf = (p) => new Date(p.t.getTime() + p.mins * 60000);

  // Rækker [tid, DKK/MWh] -> sorterede punkter med længde i minutter (15 for kvarterspriser, 60 for timepriser)
  function toPoints(rows) {
    const pts = rows.filter(([, dkk]) => isFinite(dkk)).map(([time, dkk]) => ({ t: new Date(time), dkk }))
      .sort((a, b) => a.t - b.t);
    const step = pts.length > 1 ? Math.max(15, Math.min(60, Math.round((pts[1].t - pts[0].t) / 60000))) : 60;
    return pts.map((p) => ({ ...p, mins: step }));
  }
  // Gennemsnit pr. time
  function toHours(list) {
    const hours = new Map();
    for (const p of list) {
      const t = new Date(p.t); t.setMinutes(0, 0, 0);
      const h = hours.get(t.getTime()) || { sum: 0, n: 0 };
      h.sum += p.dkk; h.n += 1; hours.set(t.getTime(), h);
    }
    return [...hours.entries()].sort((a, b) => a[0] - b[0]).map(([k, h]) => ({ t: new Date(k), dkk: h.sum / h.n, mins: 60 }));
  }
  const applyRes = () => { prices = raw && raw.length ? (cfg.res === 'hour' ? toHours(raw) : raw) : raw; };

  // Kilde 1: Homey Energi (spotpris i kr/kWh pr. kvarter + brugerens tillægsformel)
  async function fromHomey(today) {
    if (!homeyReady()) throw new Error('Homey er ikke forbundet');
    const c = homeyCfg();
    let gotExpr = false;
    try {
      const uc = await window.Homey.getEnergy(c, 'price/electricity/dynamic/user-costs');
      if (uc && uc.mathExpression && compileCosts(uc.mathExpression)) { costs.expr = uc.mathExpression; gotExpr = true; }
    } catch { /* behold sidst kendte formel */ }
    const day = (d) => window.Homey.getEnergy(c, `price/electricity/dynamic?date=${ymd(d)}`).catch(() => null);
    const days = [await day(today), await day(addDays(today, 1))].filter((d) => d && d.pricesPerInterval && d.pricesPerInterval.length);
    if (!days.length) throw new Error('Homey havde ingen priser');
    const zone = String(days[0].zoneName || '').match(/DK[12]/);
    if (zone) costs.area = zone[0];
    costFn = compileCosts(costs.expr) || costFn;
    localStorage.setItem(COST_KEY, JSON.stringify(costs));
    if (gotExpr && zone && !costsFromHomey) { costsFromHomey = true; window.dispatchEvent(new Event('energy-costs')); }
    return toPoints(days.flatMap((d) => d.pricesPerInterval.map((p) => [p.periodStart, Number(p.value) * 1000])));
  }

  // Kilde 2: Energi Data Service (Energinet)
  async function fromEnerginet(today) {
    const url = 'https://api.energidataservice.dk/dataset/DayAheadPrices?' + new URLSearchParams({
      start: ymd(today), end: ymd(addDays(today, 2)), filter: JSON.stringify({ PriceArea: [costs.area] }), sort: 'TimeDK asc', limit: '400',
    });
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error(`Energinet svarede ${res.status}`);
    const data = await res.json();
    const rows = (data.records || []).map((r) => [r.TimeDK, Number(r.DayAheadPriceDKK)]);
    if (!rows.length) throw new Error('Energinet havde ingen priser');
    return toPoints(rows);
  }

  // Kilde 3 (reserve): elprisenligenu.dk, samme spotpris i kr/kWh
  async function fromElprisen(today) {
    const day = async (d) => {
      const url = `https://www.elprisenligenu.dk/api/v1/prices/${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}_${costs.area}.json`;
      const res = await fetch(url, { cache: 'no-store' });
      if (res.status === 404) return []; // morgendagens priser kommer først ved 13-tiden
      if (!res.ok) throw new Error(`elprisenligenu svarede ${res.status}`);
      return (await res.json()).map((r) => [r.time_start, Number(r.DKK_per_kWh) * 1000]);
    };
    const rows = [...(await day(today)), ...(await day(addDays(today, 1)))];
    if (!rows.length) throw new Error('Ingen priser fra elprisenligenu');
    return toPoints(rows);
  }

  let priceError = '';
  async function loadPrices(force = false) {
    if (!force && Date.now() - fetchedAt < 30 * 60 * 1000 && prices && prices.length) return;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const errors = [];
    for (const src of [fromHomey, fromEnerginet, fromElprisen]) {
      try {
        raw = await src(today);
        applyRes();
        fetchedAt = Date.now();
        priceError = '';
        document.dispatchEvent(new Event('energy-prices'));
        return;
      } catch (e) {
        errors.push(e.message || String(e));
        console.warn('Strømpris:', e);
      }
    }
    priceError = errors.join(' · ');
    document.dispatchEvent(new Event('energy-prices'));
    if (!raw || !raw.length) { raw = null; prices = null; }
  }

  // Forbrug: gennemsnitlig effekt pr. time i dag, målt hver gang Homey aflæses.
  function recordPower(watts) {
    if (watts == null || !isFinite(watts)) return;
    const day = new Date().toDateString();
    let st;
    try { st = JSON.parse(localStorage.getItem(USE_KEY)); } catch { st = null; }
    if (!st || st.day !== day) st = { day, h: {} };
    const hr = new Date().getHours();
    const b = st.h[hr] || { sum: 0, n: 0 };
    b.sum += watts; b.n += 1; st.h[hr] = b;
    localStorage.setItem(USE_KEY, JSON.stringify(st));
  }
  // Homeys dagsrapport (kWh pr. time, inkl. anslået forbrug). Bruges i stedet for egne målinger, når den findes.
  let dayReport = null;
  function setDayReport(r) { dayReport = r; }
  const reportToday = () => {
    const n = new Date();
    const day = `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
    return dayReport && dayReport.day === day && Object.keys(dayReport.hours || {}).length ? dayReport : null;
  };
  function usageToday() {
    const rep = reportToday();
    if (rep) return { ...rep.hours };
    let st;
    try { st = JSON.parse(localStorage.getItem(USE_KEY)); } catch { st = null; }
    if (!st || st.day !== new Date().toDateString()) return {};
    const out = {};
    Object.entries(st.h).forEach(([hr, b]) => { out[hr] = b.sum / b.n / 1000; }); // kWh for den time ≈ gennemsnitlig kW
    return out;
  }

  // Billigste sammenhængende vindue på 3 timer mellem from og to (12 kvarterer eller 3 timer)
  function cheapest(list, hours, from, to) {
    const fut = list.filter((p) => p.t >= from && p.t < to);
    const n = fut.length ? Math.round((hours * 60) / fut[0].mins) : 0;
    let best = null;
    for (let i = 0; n && i + n <= fut.length; i++) {
      const avg = fut.slice(i, i + n).reduce((s, p) => s + priceOf(p.dkk), 0) / n;
      if (!best || avg < best.avg) best = { i, avg, from: fut[i].t, to: endOf(fut[i + n - 1]) };
    }
    return best;
  }

  // Simpelt søjlediagram i SVG (én akse). Søjler med 4px runde toppe, 2px mellemrum.
  function barChart(points, { unit, dec, highlight, mark, warn, ariaLabel }) {
    const W = 1000, H = 220, padL = 44, padB = 26, padT = 10;
    if (!points.length) return '';
    const max = Math.max(...points.map((p) => p.v), 0.0001);
    const min = Math.min(0, ...points.map((p) => p.v));
    const span = max - min;
    const bw = (W - padL) / points.length;
    const y = (v) => padT + (H - padT - padB) * (1 - (v - min) / span);
    const ticks = [min, (min + max) / 2, max];
    let s = `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="${esc(ariaLabel)}">`;
    ticks.forEach((t) => { s += `<line x1="${padL}" x2="${W}" y1="${y(t)}" y2="${y(t)}" class="grid"/><text x="${padL - 6}" y="${y(t) + 4}" class="axis" text-anchor="end">${fmt(t, dec)}</text>`; });
    points.forEach((p, i) => {
      const x = padL + i * bw + 1;
      const y0 = y(Math.max(0, min)); const y1 = y(p.v);
      const top = Math.min(y0, y1); const h = Math.max(1, Math.abs(y0 - y1));
      const cls = ['bar']; if (highlight && highlight(p)) cls.push('now'); if (mark && mark(p)) cls.push('mark'); else if (warn && warn(p)) cls.push('dear');
      s += `<g class="hit"><rect x="${x}" y="${top}" width="${Math.max(1, bw - 2)}" height="${h}" rx="4" class="${cls.join(' ')}"/>
        <rect x="${x - 1}" y="${padT}" width="${bw}" height="${H - padT - padB}" fill="transparent"/><title>${esc(p.label)}: ${fmt(p.v, dec)} ${unit}</title></g>`;
      if (p.tick) s += `<text x="${x + bw / 2}" y="${H - 8}" class="axis" text-anchor="middle">${esc(p.tick)}</text>`;
    });
    return s + '</svg>';
  }

  // Farve efter pris: grøn (billig) -> gul -> orange -> rød (dyr), ud fra dagens fordeling
  const PRICE_COLORS = ['#7cc9a1', '#b4d483', '#efcf77', '#f3b07f', '#ea9290'];
  const colorAt = (v, lo, hi) => {
    const f = hi > lo ? Math.min(1, Math.max(0, (v - lo) / (hi - lo))) : 0;
    return PRICE_COLORS[Math.round(f * (PRICE_COLORS.length - 1))];
  };
  // Mørkere udgave til tekst, så den kan læses på lys baggrund
  const TEXT_COLORS = [1, 2, 3, 4, 5].map((n) => `var(--price-${n})`);
  const textColorAt = (v, lo, hi) => TEXT_COLORS[PRICE_COLORS.indexOf(colorAt(v, lo, hi))];
  const niceStep = (span) => { const raw = span / 4; const m = 10 ** Math.floor(Math.log10(raw)); return [1, 2, 2.5, 5, 10].map((k) => k * m).find((k) => k >= raw); };

  // Trappelinje over priserne (kvarter eller time), farvet efter pris, med udfyldning under,
  // lodret streg og prik for "nu" og et diskret grønt bånd ved de billigste 3 timer.
  // limit (valgfri): vandret stiplet grænse i kr/kWh; tider over grænsen tones ned (Xpeng-siden).
  function priceChart(pts, { cur, bests, lo, hi, limit = null, plan = [], H = 240, W = 1000, tickH = 6 }) {
    const padL = 44, padR = 8, padB = 26, padT = 12;
    if (!pts.length) return '';
    const t0 = pts[0].t.getTime(); const t1 = endOf(pts[pts.length - 1]).getTime();
    const x = (t) => padL + ((t - t0) / (t1 - t0)) * (W - padL - padR);
    const vmax = Math.max(...pts.map((p) => p.v), limit != null ? limit * 1.08 : 0); const vmin = Math.min(0, ...pts.map((p) => p.v));
    const step = niceStep(vmax - vmin || 1);
    const top = Math.ceil(vmax / step) * step; const bot = Math.floor(vmin / step) * step;
    const y = (v) => padT + (H - padT - padB) * (1 - (v - bot) / (top - bot));
    const id = `pg${Math.random().toString(36).slice(2, 7)}`;
    // Lodret gradient, så farven følger prisniveauet (samme skala som colorAt)
    const stops = PRICE_COLORS.map((c, i) => {
      const v = lo + ((hi - lo) * i) / (PRICE_COLORS.length - 1);
      const off = Math.min(1, Math.max(0, (y(v) - padT) / (H - padT - padB)));
      return { off, c };
    }).sort((a, b) => a.off - b.off).map((st) => `<stop offset="${st.off.toFixed(3)}" stop-color="${st.c}"/>`).join('');
    // Blød kurve gennem midten af hvert kvarter/time (monoton kubisk, Fritsch–Carlson), så den ikke
    // svinger over toppe eller under bunde. Kurven starter og slutter ved grafens kanter.
    const P = pts.map((p) => [x((p.t.getTime() + endOf(p).getTime()) / 2), y(p.v)]);
    P.unshift([x(t0), P[0][1]]); P.push([x(t1), P[P.length - 1][1]]);
    const smooth = (Q) => {
      const n = Q.length;
      const dx = [], m = [], t = new Array(n).fill(0);
      for (let i = 0; i < n - 1; i++) { dx[i] = Q[i + 1][0] - Q[i][0]; m[i] = dx[i] ? (Q[i + 1][1] - Q[i][1]) / dx[i] : 0; }
      t[0] = m[0]; t[n - 1] = m[n - 2];
      for (let i = 1; i < n - 1; i++) t[i] = m[i - 1] * m[i] <= 0 ? 0 : (3 * (dx[i - 1] + dx[i])) / ((2 * dx[i] + dx[i - 1]) / m[i - 1] + (dx[i] + 2 * dx[i - 1]) / m[i]);
      let out = `M${Q[0][0].toFixed(1)},${Q[0][1].toFixed(1)}`;
      for (let i = 0; i < n - 1; i++) {
        const h = dx[i] / 3;
        out += `C${(Q[i][0] + h).toFixed(1)},${(Q[i][1] + t[i] * h).toFixed(1)} ${(Q[i + 1][0] - h).toFixed(1)},${(Q[i + 1][1] - t[i + 1] * h).toFixed(1)} ${Q[i + 1][0].toFixed(1)},${Q[i + 1][1].toFixed(1)}`;
      }
      return out;
    };
    const d = smooth(P);
    // Kurvens højde til "nu"-prikken: lineært mellem nabopunkterne
    const curveY = (px) => { for (let i = 0; i < P.length - 1; i++) if (px >= P[i][0] && px <= P[i + 1][0]) { const f = (px - P[i][0]) / ((P[i + 1][0] - P[i][0]) || 1); return P[i][1] + f * (P[i + 1][1] - P[i][1]); } return P[P.length - 1][1]; };
    const base = y(Math.max(0, bot));
    const area = `${d}L${x(t1).toFixed(1)},${base}L${x(t0).toFixed(1)},${base}Z`;
    let s = `<svg viewBox="0 0 ${W} ${H}" class="chart price-chart" role="img" aria-label="Strømpris ${cfg.res === 'hour' ? 'pr. time' : 'pr. kvarter'}">
      <defs><linearGradient id="${id}c" gradientUnits="userSpaceOnUse" x1="0" y1="${padT}" x2="0" y2="${H - padB}">${stops}</linearGradient>
      <linearGradient id="${id}f" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".45"/><stop offset="1" stop-color="#fff" stop-opacity=".04"/></linearGradient>
      <mask id="${id}m"><rect x="0" y="0" width="${W}" height="${H}" fill="url(#${id}f)"/></mask></defs>`;
    for (let v = bot; v <= top + 1e-9; v += step) s += `<line x1="${padL}" x2="${W - padR}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${padL - 6}" y="${y(v) + 4}" class="axis" text-anchor="end">${fmt(v, step < 0.1 ? 2 : step < 1 ? 1 : 0)}</text>`;
    bests.forEach((b) => { s += `<rect x="${x(b.from.getTime())}" y="${padT}" width="${x(b.to.getTime()) - x(b.from.getTime())}" height="${H - padT - padB}" class="cheap-band"/><rect x="${x(b.from.getTime())}" y="${H - padB - 4}" width="${x(b.to.getTime()) - x(b.from.getTime())}" height="4" rx="2" class="cheap-bar"/>`; });
    if (limit != null) {
      pts.forEach((p) => { if (p.v > limit) s += `<rect x="${x(p.t.getTime())}" y="${padT}" width="${Math.max(1, x(endOf(p).getTime()) - x(p.t.getTime()))}" height="${H - padT - padB}" class="over-band"/>`; });
    }
    s += `<path d="${area}" fill="url(#${id}c)" mask="url(#${id}m)"/><path d="${d}" fill="none" stroke="url(#${id}c)" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>`;
    plan.forEach((b) => { s += `<rect x="${x(b.from.getTime())}" y="${H - padB - 10}" width="${Math.max(2, x(b.to.getTime()) - x(b.from.getTime()))}" height="8" rx="3" class="plan-bar"><title>Lader her (forventet)</title></rect>`; });
    if (limit != null) s += `<line x1="${padL}" x2="${W - padR}" y1="${y(limit)}" y2="${y(limit)}" class="limit-line"/><text x="${padL + 24}" y="${y(limit) - 8}" class="limit-txt">Grænse ${kr(limit)} kr</text>`;
    // Tidsakse 0:00 / 6:00 / 12:00 / 18:00 (eller hver tickH. time fra første hele time)
    const tStart = new Date(t0); if (tickH !== 6 || tStart.getMinutes()) { tStart.setMinutes(0, 0, 0); while (tStart.getTime() < t0 || tStart.getHours() % tickH) tStart.setTime(tStart.getTime() + 3600000); }
    for (let t = tStart; t.getTime() <= t1; t = new Date(t.getTime() + tickH * 3600000)) {
      const lbl = t.getHours() === 0 && t.getTime() !== t0 && t.getTime() !== t1 ? t.toLocaleDateString(LOCALE, { weekday: 'short' }) : `${t.getHours()}:00`;
      const anchor = t.getTime() === t0 ? 'start' : t.getTime() === t1 ? 'end' : 'middle';
      s += `<line x1="${x(t.getTime())}" x2="${x(t.getTime())}" y1="${H - padB}" y2="${H - padB + 4}" class="grid"/><text x="${x(t.getTime())}" y="${H - 8}" class="axis" text-anchor="${anchor}">${esc(lbl)}</text>`;
    }
    if (cur) {
      const nx = x(Date.now()); const ny = curveY(nx);
      s += `<line x1="${nx}" x2="${nx}" y1="${padT}" y2="${H - padB}" class="now-line"/><circle cx="${nx}" cy="${ny}" r="9" fill="${colorAt(cur.v, lo, hi)}" opacity=".25"/><circle cx="${nx}" cy="${ny}" r="5" fill="${colorAt(cur.v, lo, hi)}" stroke="#fff" stroke-width="2"/>`;
    }
    // Usynlige felter med pris ved berøring/hover
    pts.forEach((p) => { s += `<rect x="${x(p.t.getTime())}" y="${padT}" width="${Math.max(1, x(endOf(p).getTime()) - x(p.t.getTime()))}" height="${H - padT - padB}" fill="transparent"><title>${esc(p.label)}: ${kr(p.v)} kr/kWh</title></rect>`; });
    return s + '</svg>';
  }

  const setHtml = window.Dash.setHtml || ((el, html) => { el.innerHTML = html; }); // ældre app.js i cachen
  function render() {
    try { renderInner(); } catch (e) {
      console.error('Strømpris:', e);
      document.querySelectorAll('#energy, #energyHome').forEach((el) => { setHtml(el, `<div class="cal-empty">Strømgrafen kunne ikke vises. <button type="button" class="pill-btn" id="priceRetry">↻ Prøv igen</button></div>`); });
    }
  }
  // Strømgrafen vises både på Smarthome (#energy) og under kalenderen på Hjem (#energyHome).
  // Hver bygges for sig, så SVG-gradienterne får hver deres id (en skjult kopi må ikke låne sin gradient ud).
  function renderInner() {
    // På Hjem står morgen-checklisten (#morning) dér, hvor "Forbrug i dag" stod; forbruget ses stadig på Smarthome.
    const morningOnHome = !!document.getElementById('morning');
    document.querySelectorAll('#energy, #energyHome').forEach((el) => {
      const html = energyHtml(!(morningOnHome && el.id === 'energyHome'));
      setHtml(el, html, html.replace(/\bpg[a-z0-9]{1,6}\b/g, '')); // gradienternes id er nyt hver gang
    });
  }
  function energyHtml(withUsage = true) {
    const now = new Date();
    let priceHtml;
    if (prices === null) priceHtml = `<div class="cal-empty">Kunne ikke hente strømpriser lige nu. <button type="button" class="pill-btn" id="priceRetry">↻ Prøv igen</button></div><div class="placeholder-note">${esc(priceError)}</div>`;
    else if (!prices.length) priceHtml = '<div class="cal-empty">Henter strømpriser…</div>';
    else {
      const cur = prices.find((p) => p.t <= now && now < endOf(p));
      const hourNow = cur ? cur.t : now;
      const midnight = addDays(new Date(now.getFullYear(), now.getMonth(), now.getDate()), 1);
      const bestToday = cheapest(prices, 3, hourNow, midnight);
      const bestTomorrow = cheapest(prices, 3, midnight, addDays(midnight, 1));
      const bests = [bestToday, bestTomorrow].filter(Boolean);
      const span = (b) => (b.from.getMinutes() || b.to.getMinutes() ? `${hm(b.from)}–${hm(b.to)}` : `${String(b.from.getHours()).padStart(2, '0')}–${String(b.to.getHours()).padStart(2, '0')}`);
      const fact = (label, b) => (b ? `<div><span class="stat-label">${label}</span><b class="cheap">${span(b)}</b><span class="stat-sub">gns. ${kr(b.avg)} kr/kWh</span></div>` : '');
      // Farveskala: 10 % billigste = grøn, 10 % dyreste = rød
      const sorted = prices.map((p) => priceOf(p.dkk)).sort((a, b) => a - b);
      const lo = sorted[Math.floor(sorted.length * 0.1)]; const hi = sorted[Math.floor(sorted.length * 0.9)];
      const pts = prices.map((p) => ({
        v: priceOf(p.dkk), t: p.t, mins: p.mins,
 label: `${p.t.toLocaleDateString(LOCALE, { weekday: 'short' })} kl. ${hm(p.t)}–${hm(endOf(p))}${p.mins >= 60 ? ' (gns. af 4 kvarterer)' : ''}`,
        tick: p.t.getHours() % 6 === 0 && p.t.getMinutes() === 0 ? (p.t.getHours() === 0 ? p.t.toLocaleDateString(LOCALE, { weekday: 'short' }) : String(p.t.getHours())) : '',
      }));
      const curV = cur ? priceOf(cur.dkk) : null;
      priceHtml = `<div class="energy-facts">
          <div><span class="stat-label">Pris nu${cur ? ` (${cur.mins >= 60 ? 'gns. ' : ''}${hm(cur.t)}–${hm(endOf(cur))})` : ''}</span><b class="price-now" style="color:${cur ? textColorAt(curV, lo, hi) : 'inherit'}">${cur ? `${kr(curV)} <small>kr/kWh</small>` : '–'}</b></div>
          ${fact('Billigste 3 timer i dag', bestToday)}
          ${fact('Billigste 3 timer i morgen', bestTomorrow)}
        </div>` + priceChart(pts, { cur: cur && { ...cur, v: curV }, bests, lo, hi });
    }
    const fromHomey = withUsage ? usageHtml() : null;
    const use = usageToday();
    const usePts = Array.from({ length: 24 }, (_, h) => ({ v: use[h] || 0, label: `Kl. ${String(h).padStart(2, '0')}`, tick: h % 6 === 0 ? String(h) : '', h }));
    const total = usePts.reduce((s, p) => s + p.v, 0);
    const useHtml = Object.keys(use).length
      ? `<div class="energy-facts"><div><span class="stat-label">Målt i dag</span><b>${fmt(total, 1)} kWh</b><span class="stat-sub">${reportToday() ? 'fra Homey Energi, inkl. anslået forbrug' : 'fra enheder med strømmåling'}</span></div></div>` +
        barChart(usePts, { unit: 'kWh', dec: 1, ariaLabel: 'Forbrug pr. time i dag', highlight: (p) => p.h === now.getHours() })
      : '<div class="cal-empty">Forbruget måles, når Homey er forbundet. Grafen fyldes op i løbet af dagen.</div>';
    const priceCol = `<div class="energy-col" data-more="prices"><div class="energy-title">Strømpris i dag og i morgen <span class="more-hint">›</span></div>${priceHtml}</div>`;
    if (!withUsage) return priceCol;
    if (fromHomey) return `${priceCol}${fromHomey}`;
    return `${priceCol}
      <div class="energy-col"><div class="energy-title">Forbrug i dag <span>· kWh pr. time</span></div>${useHtml}</div>`;
  }

  // Indstillinger. Felterne kan mangle et øjeblik, hvis browseren har en ældre index.html i cachen,
  // så alt slås op forsigtigt; ellers stopper hele strømdelen (og graferne vises ikke).
  const on = (id, ev, fn) => { const el = document.getElementById(id); if (el) el.addEventListener(ev, fn); };
  const setVal = (id, v) => { const el = document.getElementById(id); if (el && document.activeElement !== el) el.value = v; };
  function fillSettings() {
    document.querySelectorAll('#priceResSeg .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.res === cfg.res));
    if ($('#priceFormula')) $('#priceFormula').textContent = `Priser og tillæg hentes fra Homey Energi (${costs.area}): pris = ${costText()} kr/kWh. Ændres i Homey-appen under Energi.`;
  }
  function saveSettings() {
    localStorage.setItem(CFG_KEY, JSON.stringify(cfg));
    fillSettings();
    applyRes();
    render();
  }
  on('priceResSeg', 'click', (e) => { const b = e.target.closest('.seg-btn'); if (b) { cfg.res = b.dataset.res; saveSettings(); } });
  document.addEventListener('dash:settings', fillSettings);

  // ---- Homey Energi-rapporter: forbrug og kr. pr. enhed for dag/uge/måned/år ----
  const PERIODS = [['day', 'Dag'], ['week', 'Uge'], ['month', 'Måned'], ['year', 'År']];
  const PERIOD_NOW = { day: 'I dag', week: 'Denne uge', month: 'Denne måned', year: 'I år' };
  let usePeriod = localStorage.getItem('bronimo.energy.period') || 'day';
  if (!PERIODS.some((p) => p[0] === usePeriod)) usePeriod = 'day';
  const pad = (n) => String(n).padStart(2, '0');
  function isoWeek(d) {
    const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    const dn = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - dn);
    const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
    return `${t.getUTCFullYear()}-W${pad(Math.ceil(((t - y0) / 86400000 + 1) / 7))}`;
  }
  function reportPath(period, d = new Date()) {
    if (period === 'day') return `report/day?date=${ymd(d)}`;
    if (period === 'week') return `report/week?isoWeek=${isoWeek(d)}`;
    if (period === 'month') return `report/month?yearMonth=${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
    return `report/year?year=${d.getFullYear()}`;
  }
  const reports = {}; // period -> { path, at, kwh, kr, devices: [{id, name, kwh, kr, approx}], subs: [{label, tick, v, now}] }
  function parseReport(period, r) {
    const el = (r && r.electricity) || {};
    const devices = Object.entries((el.devices && el.devices.consumed) || {}).map(([id, x]) => ({
      id, name: x.name || id, kwh: Number(x.period) || 0, kr: Number(x.price) || 0, approx: !!x.approximatedEnergy,
    })).filter((x) => x.kwh > 0 || x.kr > 0).sort((a, b) => b.kr - a.kr || b.kwh - a.kwh);
    const now = new Date();
    const subs = Object.keys(r.subReports || {}).sort().map((k) => {
      const v = Number(((r.subReports[k] || {}).electricity || {}).consumedPeriod) || 0;
      if (period === 'day') { const t = new Date(k); const h = t.getHours(); return { v, label: `Kl. ${pad(h)}`, tick: h % 6 === 0 ? String(h) : '', now: h === now.getHours() }; }
      if (period === 'year') { const t = new Date(`${k}-01T12:00`); return { v, label: t.toLocaleDateString(LOCALE, { month: 'long' }), tick: t.toLocaleDateString(LOCALE, { month: 'narrow' }), now: t.getMonth() === now.getMonth() }; }
      const t = new Date(`${k}T12:00`);
      return { v, label: t.toLocaleDateString(LOCALE, { weekday: 'short', day: 'numeric', month: 'short' }), tick: period === 'week' ? t.toLocaleDateString(LOCALE, { weekday: 'short' }) : (t.getDate() % 5 === 1 ? String(t.getDate()) : ''), now: t.toDateString() === now.toDateString() };
    });
    const kr = devices.reduce((s, x) => s + x.kr, 0);
    return { kwh: el.consumedPeriod != null ? Number(el.consumedPeriod) : null, kr, devices, subs };
  }
  async function loadReport(period, force = false) {
    if (!homeyReady()) return null;
    const path = reportPath(period);
    const cur = reports[period];
    if (!force && cur && cur.path === path && Date.now() - cur.at < 5 * 60000) return cur;
    try {
      const r = await window.Homey.getEnergy(homeyCfg(), path);
      // Vis Homeys tal med det samme; enheder som Homey ikke tæller (fx Halo25) regnes bagefter og lægges til
      const base = parseReport(period, r);
      const pending = extraDevices().filter((d) => !base.devices.some((x) => x.id === d.id)).map((d) => d.name);
      reports[period] = { path, at: Date.now(), ...base, pending };
      if (pending.length) {
        onReportUpdate();
        const full = await addExtras(period, { ...base, devices: [...base.devices], subs: base.subs.map((x) => ({ ...x })) });
        if (reports[period] && reports[period].path === path) reports[period] = { path, at: Date.now(), ...full, pending: [] };
      }
      onReportUpdate();
    } catch (e) {
      if (cur && cur.path === path) cur.at = Date.now(); else delete reports[period];
    }
    return reports[period] || null;
  }
  // ---- Enheder, som Homey Energi ikke tæller med (fx Halo25-laderen med egne measure_halo/meter_halo) ----
  // De findes ud fra en egen kWh-måler (meter_* i kWh, ikke meter_power). Forbruget regnes ud fra målerens
  // Insights-log, og kr. time for time ud fra spotpriserne (Homey for i dag, Energi Data Service bagud) + Homeys tillæg.
  const homeyDevs = () => (window.Dash.homeyDevices ? window.Dash.homeyDevices() : null) || {};
  const extraMeter = (d) => Object.entries(d.capabilitiesObj || {}).find(([k, c]) => /^meter_/.test(k) && !/^meter_power/.test(k) && c.units === 'kWh');
  const extraPower = (d) => Object.entries(d.capabilitiesObj || {}).find(([k, c]) => /^measure_/.test(k) && k !== 'measure_power' && (c.units === 'kW' || c.units === 'W'));
  const extraDevices = () => Object.values(homeyDevs()).filter((d) => extraMeter(d));
  // Effekt nu i W for sådanne enheder (til "Strøm nu")
  const extraWatts = () => extraDevices().reduce((s, d) => { const e = extraPower(d); if (!e || e[1].value == null) return s; return s + Number(e[1].value) * (e[1].units === 'kW' ? 1000 : 1); }, 0);

  // Homeys spotpriser pr. time for en dato (kr/kWh før tillæg), gemt lokalt; tidligere dage ændrer sig ikke.
  const PDAY_KEY = 'bronimo.homey.priceDays';
  let priceDays = {};
  try { priceDays = JSON.parse(localStorage.getItem(PDAY_KEY) || '{}'); } catch { priceDays = {}; }
  const savePriceDays = () => {
    const keep = Object.keys(priceDays).sort().slice(-400); // ca. 13 måneder
    priceDays = Object.fromEntries(keep.map((k) => [k, priceDays[k]]));
    try { localStorage.setItem(PDAY_KEY, JSON.stringify(priceDays)); } catch { /* fuld: brug kun i hukommelsen */ }
  };
  // Timegennemsnit (kr/kWh før tillæg) ud fra en liste [tid, kr/kWh], lagt i priceDays pr. dato
  function storeHours(rows) {
    const days = {};
    rows.forEach(([t, v]) => { const d = new Date(t); const k = ymd(d); const h = d.getHours(); (days[k] = days[k] || Array.from({ length: 24 }, () => ({ s: 0, n: 0 })))[h].s += v; days[k][h].n += 1; });
    Object.entries(days).forEach(([k, hrs]) => { priceDays[k] = hrs.map((h) => (h.n ? +(h.s / h.n).toFixed(4) : null)); });
  }
  // Historiske priser: en hel måned ad gangen fra Energi Data Service (samme spotpris som Homey bruger)
  const monthFetched = {};
  async function fillMonth(date) {
    const m0 = new Date(date.getFullYear(), date.getMonth(), 1);
    const key = ymd(m0);
    if (monthFetched[key]) return monthFetched[key];
    monthFetched[key] = (async () => {
      const m1 = new Date(m0.getFullYear(), m0.getMonth() + 1, 1);
      const url = 'https://api.energidataservice.dk/dataset/DayAheadPrices?' + new URLSearchParams({
        start: ymd(m0), end: ymd(m1), filter: JSON.stringify({ PriceArea: [costs.area] }), columns: 'TimeDK,DayAheadPriceDKK', limit: '0',
      });
      // Energinet begrænser antallet af kald (429): vent og prøv igen et par gange
      let res;
      for (let i = 0; i < 4; i++) {
        res = await fetch(url, { cache: 'no-store' });
        if (res.status !== 429) break;
        await new Promise((ok) => setTimeout(ok, (Number(res.headers.get('retry-after')) || 2 + i * 3) * 1000));
      }
      if (!res.ok) throw new Error(`Energinet svarede ${res.status}`);
      // TimeDK er dansk lokaltid uden tidszone; skærmen står i dansk tid, så den kan læses direkte
      storeHours(((await res.json()).records || []).map((r) => [r.TimeDK, Number(r.DayAheadPriceDKK) / 1000]));
      savePriceDays();
    })().catch((e) => { setTimeout(() => { delete monthFetched[key]; }, 10 * 60000); throw e; }); // prøv måneden igen om 10 min
    return monthFetched[key];
  }
  async function spotHours(date) {
    const key = ymd(date);
    const isToday = key === ymd(new Date());
    const complete = (h) => h && h.every((v) => v != null);
    if (priceDays[key] && (!isToday || Date.now() - (spotHours.todayAt || 0) < 30 * 60000) && (isToday || complete(priceDays[key]))) return priceDays[key];
    if (!isToday) {
      // Tidligere dage: hele måneden fra Energi Data Service i ét kald. Kun den seneste uge hentes dag for dag
      // fra Homey, hvis det fejler (ellers bliver det hundredvis af kald); ældre dage får månedens gennemsnitspris.
      try { await fillMonth(date); if (priceDays[key]) return priceDays[key]; } catch (e) { /* se nedenfor */ }
      if (Date.now() - date.getTime() > 8 * 86400000) return priceDays[key] || null;
    } else spotHours.todayAt = Date.now();
    const r = await window.Homey.getEnergy(homeyCfg(), `price/electricity/dynamic?date=${key}`).catch(() => null);
    const list = (r && r.pricesPerInterval) || [];
    if (!list.length) return priceDays[key] || null;
    storeHours(list.map((p) => [p.periodStart, Number(p.value)]));
    savePriceDays();
    return priceDays[key];
  }
  async function priceAt(t) {
    const hrs = await spotHours(t);
    const v = hrs && hrs[t.getHours()];
    return v == null ? null : costFn(v);
  }
  function periodStart(period, d = new Date()) {
    const x = new Date(d); x.setHours(0, 0, 0, 0);
    if (period === 'week') x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
    if (period === 'month') x.setDate(1);
    if (period === 'year') { x.setMonth(0, 1); }
    return x;
  }
  const INSIGHT_RES = { day: 'last24Hours', week: 'last7Days', month: 'last31Days', year: 'thisYear' };
  // Husets gennemsnitspris (kr/kWh) pr. måned fra Homeys månedsrapporter, til årsvisningen
  const monthAvg = {};
  async function monthPrice(y, m) {
    const k = `${y}-${pad(m + 1)}`;
    if (monthAvg[k] != null) return monthAvg[k];
    const r = await window.Homey.getEnergy(homeyCfg(), `report/month?yearMonth=${k}`).catch(() => null);
    const el = (r && r.electricity) || {};
    const kwh = Number(el.consumedPeriod) || 0;
    const krs = Object.values((el.devices && el.devices.consumed) || {}).reduce((s, x) => s + (Number(x.price) || 0), 0);
    monthAvg[k] = kwh > 0 ? krs / kwh : null;
    return monthAvg[k];
  }
  // bucket(t) skal give samme indeks som report.subs (time / dag / måned)
  function bucketOf(period, t, start) {
    if (period === 'day') return t.getHours();
    if (period === 'year') return t.getMonth();
    return Math.floor((new Date(t.getFullYear(), t.getMonth(), t.getDate()) - start) / 86400000 + 0.5);
  }
  async function extraUse(period, d) {
    const [cap] = extraMeter(d);
    const start = periodStart(period);
    const r = await window.Homey.getInsights(homeyCfg(), d.id, cap, INSIGHT_RES[period]);
    const pts = ((r && r.values) || []).filter((p) => p && p.v != null).map((p) => ({ t: new Date(p.t), v: Number(p.v) })).sort((a, b) => a.t - b.t);
    // Hent de nødvendige måneders priser én ad gangen (Energinet tåler ikke mange samtidige kald)
    const months = [...new Set(pts.filter((p, i) => i && p.t > start && p.v > pts[i - 1].v).map((p) => ymd(new Date(p.t.getFullYear(), p.t.getMonth(), 1))))];
    for (const m of months) { if (m !== ymd(new Date(new Date().getFullYear(), new Date().getMonth(), 1)) || period !== 'day') await fillMonth(new Date(`${m}T12:00`)).catch(() => {}); }
    let kwh = 0, krs = 0; const buckets = {};
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      if (b.t <= start) continue;
      const dv = b.v - a.v;
      if (!(dv > 0) || dv > 500) continue; // nulstillet måler eller urealistisk spring
      const t = a.t < start ? start : a.t;
      // Gennemsnit af timepriserne i intervallet (5 min – 6 timer), time for time med Homeys tillæg.
      // Mangler priserne, bruges husets gennemsnitspris for måneden fra Homey.
      const ps = [];
      for (let h = new Date(t); h < b.t; h = new Date(h.getTime() + 3600000)) { const v = await priceAt(h); if (v != null) ps.push(v); }
      if (!ps.length) { const v = await priceAt(t); if (v != null) ps.push(v); }
      const price = ps.length ? ps.reduce((x, y) => x + y, 0) / ps.length : await monthPrice(t.getFullYear(), t.getMonth());
      kwh += dv; krs += price != null ? dv * price : 0;
      const k = bucketOf(period, t, start); buckets[k] = (buckets[k] || 0) + dv;
    }
    return { id: d.id, name: d.name, kwh, kr: krs, approx: false, extra: true, buckets };
  }
  async function addExtras(period, rep) {
    for (const d of extraDevices()) {
      if (rep.devices.some((x) => x.id === d.id)) continue; // Homey tæller den selv med
      try {
        const u = await extraUse(period, d);
        if (!(u.kwh > 0)) continue;
        rep.devices.push(u);
        rep.kwh = (rep.kwh || 0) + u.kwh; rep.kr += u.kr;
        Object.entries(u.buckets).forEach(([k, v]) => { if (rep.subs[k]) rep.subs[k].v += v; });
      } catch (e) { console.warn('Strøm: kunne ikke regne forbrug for', d.name, e); }
    }
    rep.devices.sort((a, b) => b.kr - a.kr || b.kwh - a.kwh);
    return rep;
  }

  function onReportUpdate() {
    render();
    if (overviewOpen && $('#detail').open) $('#detailBody').innerHTML = overviewHtml();
  }
  const pendingNote = (r) => (r && r.pending && r.pending.length ? `<div class="dt-sub">Beregner ${esc(r.pending.join(', '))} ud fra måler og timepriser…</div>` : '');
  const report = (period) => { const r = reports[period]; return r && r.path === reportPath(period) ? r : null; };
  // Til enhedspopuppen: forbrug og kr. i dag og denne måned
  const deviceUse = (id) => {
    const pick = (p) => { const r = report(p); if (!r) return null; return r.devices.find((x) => x.id === id) || { kwh: 0, kr: 0 }; };
    return { day: pick('day'), month: pick('month') };
  };

  // Forbrugskolonnen på Smarthome
  function usageHtml() {
    const r = report(usePeriod);
    const seg = `<div class="seg use-seg">${PERIODS.map(([id, l]) => `<button type="button" class="seg-btn${id === usePeriod ? ' active' : ''}" data-use-period="${id}">${l}</button>`).join('')}</div>`;
    const head = `<div class="energy-title use-head"><span>Forbrug <span>· kWh og kr.</span></span>${homeyReady() ? seg : ''}</div>`;
    if (!r) return null;
    const top = r.devices.slice(0, 5);
    const max = Math.max(...top.map((x) => x.kr), 0.0001);
    const list = top.map((x) => `<div class="use-dev" data-energy-dev="${esc(x.id)}"><span class="use-name">${esc(x.name)}${x.approx ? ' <small title="Anslået ud fra watt angivet i Homey">≈</small>' : ''}</span>
      <span class="use-bar"><i style="width:${Math.max(2, (x.kr / max) * 100)}%"></i></span><span class="use-kwh">${fmt(x.kwh, x.kwh < 10 ? 2 : 1)} kWh</span><b>${kr(x.kr)} kr</b></div>`).join('');
    const unitLbl = usePeriod === 'day' ? 'pr. time' : usePeriod === 'year' ? 'pr. måned' : 'pr. dag';
    return `<div class="energy-col use-col">${head}
      <div class="energy-facts"><div><span class="stat-label">${PERIOD_NOW[usePeriod]}</span><b>${r.kwh != null ? fmt(r.kwh, r.kwh < 100 ? 1 : 0) : '–'} kWh · ${kr(r.kr)} kr</b><span class="stat-sub">fra Homey Energi, inkl. anslået forbrug</span></div></div>
      ${r.subs.length ? barChart(r.subs, { unit: 'kWh', dec: 1, ariaLabel: `Forbrug ${unitLbl}`, highlight: (p) => p.now }) : ''}
      ${list ? `<div class="use-list">${list}</div>` : ''}${pendingNote(r)}
      <button type="button" class="pill-btn use-all" data-energy-overview>Alle enheder ›</button></div>`;
  }

  // Oversigt: alle enheder sorteret efter kr. for den valgte periode. Tryk på en enhed åbner dens popup med graf.
  let overviewOpen = false;
  function overviewHtml() {
    const r = report(usePeriod);
    const seg = `<div class="seg use-seg">${PERIODS.map(([id, l]) => `<button type="button" class="seg-btn${id === usePeriod ? ' active' : ''}" data-use-period="${id}">${l}</button>`).join('')}</div>`;
    if (!r) return `${seg}<div class="dt-sub">Henter forbrug fra Homey…</div>`;
    const max = Math.max(...r.devices.map((x) => x.kr), 0.0001);
    const rows = r.devices.map((x, i) => `<div class="use-dev big" data-energy-dev="${esc(x.id)}" role="button"><span class="use-rank">${i + 1}</span><span class="use-name">${esc(x.name)}${x.approx ? ' <small>≈ anslået</small>' : ''}${x.extra ? ` <small title="Homey Energi tæller ikke enheden med, så forbruget er regnet ud fra dens måler og Homeys priser">beregnet</small>` : ''}</span>
      <span class="use-bar"><i style="width:${Math.max(1, (x.kr / max) * 100)}%"></i></span><span class="use-kwh">${fmt(x.kwh, x.kwh < 10 ? 2 : 1)} kWh</span><b>${kr(x.kr)} kr</b></div>`).join('');
    const measured = r.devices.reduce((s, x) => s + x.kwh, 0);
    return `${seg}<div class="pd-cards"><div class="pd-card"><span>${PERIOD_NOW[usePeriod]}</span><b>${kr(r.kr)} kr</b><small>${r.kwh != null ? fmt(r.kwh, 1) : fmt(measured, 1)} kWh i alt</small></div>
      <div class="pd-card"><span>Enheder</span><b>${r.devices.length}</b><small>${r.devices.filter((x) => x.approx).length} anslået</small></div></div>
      ${pendingNote(r)}<div class="use-list">${rows || '<div class="dt-sub">Intet forbrug i perioden.</div>'}</div>
      <div class="dt-sub">Pris efter Homeys formel: ${esc(costText())} kr/kWh. Tryk på en enhed for at se dens graf.</div>`;
  }
  function openOverview() {
    overviewOpen = true;
    window.Dash.detail('⚡ Strømforbrug pr. enhed', overviewHtml());
    loadReport(usePeriod).then(() => { if (overviewOpen && $('#detail').open) $('#detailBody').innerHTML = overviewHtml(); });
  }
  $('#detail').addEventListener('close', () => { overviewOpen = false; });
  document.addEventListener('click', (e) => {
    const pb = e.target.closest('[data-use-period]');
    if (pb) {
      usePeriod = pb.dataset.usePeriod; localStorage.setItem('bronimo.energy.period', usePeriod);
      render(); if (overviewOpen) $('#detailBody').innerHTML = overviewHtml();
      loadReport(usePeriod).then(() => { render(); if (overviewOpen && $('#detail').open) $('#detailBody').innerHTML = overviewHtml(); });
      return;
    }
    if (e.target.closest('[data-energy-overview]')) { openOverview(); return; }
    const dv = e.target.closest('[data-energy-dev]');
    if (dv && window.Dash.openDevice) { overviewOpen = false; window.Dash.openDevice(dv.dataset.energyDev); }
  });

  const refreshReports = () => Promise.all([...new Set(['day', 'month', usePeriod])].map((p) => loadReport(p)));
  // Strømpris fra nu og frem (Xpeng-siden): nøgletal + samme graf som Smarthome, med prisgrænsen tegnet ind.
  function upcomingHtml({ limit = null, plan = [] } = {}) {
    if (prices === null) return `<div class="cal-empty">Kunne ikke hente strømpriser lige nu.</div>`;
    if (!prices.length) return '<div class="cal-empty">Henter strømpriser…</div>';
    const now = new Date();
    const fut = prices.filter((p) => endOf(p) > now);
    if (!fut.length) return '<div class="cal-empty">Ingen kommende priser endnu.</div>';
    const sorted = prices.map((p) => priceOf(p.dkk)).sort((a, b) => a - b);
    const lo = sorted[Math.floor(sorted.length * 0.1)]; const hi = sorted[Math.floor(sorted.length * 0.9)];
    const pts = fut.map((p) => ({ v: priceOf(p.dkk), t: p.t, mins: p.mins, label: `${p.t.toLocaleDateString(LOCALE, { weekday: 'short' })} kl. ${hm(p.t)}–${hm(endOf(p))}` }));
    const cur = pts[0];
    const best = cheapest(prices, 3, cur.t, endOf(fut[fut.length - 1]));
    const day = (d) => (d.toDateString() === now.toDateString() ? '' : `${d.toLocaleDateString(LOCALE, { weekday: 'short' })} `);
    let limitFact = '';
    if (limit != null) {
      const under = pts.filter((p) => p.v <= limit);
      const hrs = under.reduce((s, p) => s + p.mins, 0) / 60;
      const next = cur.v > limit ? under[0] : pts.find((p) => p.v > limit);
      limitFact = cur.v > limit
        ? `<div><span class="stat-label">Under grænsen igen</span><b class="${next ? 'cheap' : 'dear'}">${next ? `${day(next.t)}kl. ${hm(next.t)}` : 'ikke i de kendte priser'}</b><span class="stat-sub">${next ? `${kr(next.v)} kr/kWh` : 'laderen holder pause'}</span></div>`
        : `<div><span class="stat-label">Over grænsen fra</span><b>${next ? `${day(next.t)}kl. ${hm(next.t)}` : 'aldrig i de kendte priser'}</b><span class="stat-sub">${next ? `${kr(next.v)} kr/kWh` : '&nbsp;'}</span></div>`;
      limitFact += `<div><span class="stat-label">Timer under grænsen</span><b>${fmt(hrs, hrs % 1 ? 1 : 0)} af ${fmt(pts.reduce((s, p) => s + p.mins, 0) / 60, 0)}</b><span class="stat-sub">i de kendte priser</span></div>`;
    }
    return `<div class="energy-facts">
        <div><span class="stat-label">Pris nu</span><b class="price-now" style="color:${textColorAt(cur.v, lo, hi)}">${kr(cur.v)} <small>kr/kWh</small></b></div>
        ${best ? `<div><span class="stat-label">Billigste 3 timer</span><b class="cheap">${day(best.from)}${hm(best.from)}–${hm(best.to)}</b><span class="stat-sub">gns. ${kr(best.avg)} kr/kWh</span></div>` : ''}
        ${limitFact}
      </div>${priceChart(pts, { cur: { ...cur }, bests: best ? [best] : [], lo, hi, limit, plan, H: 300, W: window.innerWidth <= 768 ? 640 : 1600, tickH: window.innerWidth <= 768 ? 6 : 3 })}`;
  }
  // Kommende priser (kr/kWh) i den fineste opløsning, til at regne en ladeplan ud
  const upcoming = () => { const now = new Date(); return (raw || []).filter((p) => endOf(p) > now).map((p) => ({ t: p.t, mins: p.mins, v: priceOf(p.dkk) })); };
  // Prisen for kvarteret/timen der dækker t (kr/kWh), ud fra de indlæste priser
  const priceNow = (t = new Date()) => { const p = (raw || []).find((x) => x.t <= t && t < endOf(x)); return p ? priceOf(p.dkk) : null; };

  window.Energy = { dayPrices: async (d) => { const h = await spotHours(d).catch(() => null); return h ? h.map((v) => (v == null ? null : costFn(v))) : null; }, costs: () => ({ ...costs, fromHomey: costsFromHomey }), upcomingHtml, upcoming, priceNow, recordPower, setDayReport, render, loadPrices, loadReport, refreshReports, report, deviceUse, extraWatts, priceAt };
  // Tryk på prisgrafen: alle priser i en tabel
  // Popup: én dag ad gangen (I dag / I morgen) med graf, nøgletal og et overskueligt gitter med dagens 24 timer.
  let detailDay = 0;
  function pricesDetail(dayIdx = detailDay) {
    if (!prices || !prices.length || !raw || !raw.length) return;
    const nowT = new Date();
    const days = [];
    raw.forEach((p) => { const k = p.t.toDateString(); let d = days.find((x) => x.k === k); if (!d) days.push(d = { k, list: [] }); d.list.push(p); });
    detailDay = Math.min(dayIdx, days.length - 1);
    const day = days[detailDay];
    const quarters = day.list.map((p) => ({ ...p, v: priceOf(p.dkk) }));
    const hours = toHours(day.list).map((h) => ({ ...h, v: priceOf(h.dkk), q: quarters.filter((q) => q.t >= h.t && q.t < endOf(h)) }));
    const all = raw.map((p) => priceOf(p.dkk)).sort((a, b) => a - b); // farveskala som i grafen (begge dage)
    const lo = all[Math.floor(all.length * 0.1)]; const hi = all[Math.floor(all.length * 0.9)];
    const avg = quarters.reduce((s, p) => s + p.v, 0) / quarters.length;
    const minH = hours.reduce((a, b) => (b.v < a.v ? b : a)); const maxH = hours.reduce((a, b) => (b.v > a.v ? b : a));
    const isToday = day.k === nowT.toDateString();
    const midnight = new Date(day.list[0].t); midnight.setHours(0, 0, 0, 0);
    const best = cheapest(cfg.res === 'hour' ? hours : quarters, 3, isToday ? new Date(Math.floor(nowT / 900000) * 900000) : midnight, addDays(midnight, 1));
    const curQ = quarters.find((p) => p.t <= nowT && nowT < endOf(p));
    const pts = (cfg.res === 'hour' ? hours : quarters).map((p) => ({ v: p.v, t: p.t, mins: p.mins, label: `kl. ${hm(p.t)}–${hm(endOf(p))}` }));
    const hh = (d) => String(d.getHours()).padStart(2, '0');
    const dayName = (k) => (k === nowT.toDateString() ? 'I dag' : 'I morgen');
    const tabs = days.length > 1 ? `<div class="seg pd-tabs">${days.map((d, i) => `<button type="button" class="seg-btn${i === detailDay ? ' active' : ''}" data-pday="${i}">${dayName(d.k)} · ${esc(new Date(d.list[0].t).toLocaleDateString(LOCALE, { weekday: 'short', day: 'numeric', month: 'short' }))}</button>`).join('')}</div>` : '';
    const card = (label, value, sub, color) => `<div class="pd-card"><span>${label}</span><b${color ? ` style="color:${color}"` : ''}>${value}</b><small>${sub}</small></div>`;
    const span = (b) => `${hm(b.from)}–${hm(b.to)}`;
    const cards = `<div class="pd-cards">
      ${isToday && curQ ? card('Nu', `${kr(curQ.v)} kr`, `${hm(curQ.t)}–${hm(endOf(curQ))}`, textColorAt(curQ.v, lo, hi)) : ''}
      ${card('Gennemsnit', `${kr(avg)} kr`, 'hele døgnet')}
      ${card('Billigste time', `${kr(minH.v)} kr`, `kl. ${hh(minH.t)}–${hh(endOf(minH))}`, TEXT_COLORS[0])}
      ${card('Dyreste time', `${kr(maxH.v)} kr`, `kl. ${hh(maxH.t)}–${hh(endOf(maxH))}`, TEXT_COLORS[4])}
      ${best ? card(isToday ? 'Billigste 3 timer herfra' : 'Billigste 3 timer', span(best), `gns. ${kr(best.avg)} kr`, TEXT_COLORS[0]) : ''}
    </div>`;
    const inBest = (h) => best && h.t < best.to && endOf(h) > best.from;
    const tiles = hours.map((h) => {
      const past = isToday && endOf(h) <= nowT;
      const now = isToday && h.t <= nowT && nowT < endOf(h);
      const qmax = Math.max(...hours.flatMap((x) => x.q.map((q) => q.v)), 0.01);
      const qbars = h.q.length > 1 ? `<span class="pd-q">${h.q.map((q) => `<i title="${hm(q.t)}: ${kr(q.v)} kr" style="height:${Math.max(12, (q.v / qmax) * 100)}%;background:${colorAt(q.v, lo, hi)}"></i>`).join('')}</span>` : '';
      return `<div class="pd-hour${past ? ' past' : ''}${now ? ' now' : ''}${inBest(h) ? ' best' : ''}" style="--c:${colorAt(h.v, lo, hi)}">
        <span class="pd-h">${hh(h.t)}<small>–${hh(endOf(h))}</small></span><b>${kr(h.v)}</b>${qbars}</div>`;
    }).join('');
    const body = `${tabs}${cards}
      <div class="pd-chart">${priceChart(pts, { cur: isToday && curQ ? (cfg.res === 'hour' ? { ...hours.find((h) => h.t <= nowT && nowT < endOf(h)) } : curQ) : null, bests: best ? [best] : [], lo, hi })}</div>
      <div class="pd-grid-head"><span>Time for time · kr/kWh${hours[0] && hours[0].q.length > 1 ? ' · gns. af timens 4 kvarterer, søjlerne viser kvartererne' : ''}</span>
        <span class="pd-legend"><i class="lg best"></i> billigste 3 timer <i class="lg now"></i> nu</span></div>
      <div class="pd-grid">${tiles}</div>
      <div class="dt-sub">Pris fra Homey Energi: ${esc(costText())} kr/kWh · ${esc(costs.area)} · kvarter/time vælges under ⚙️ Indstillinger</div>`;
    window.Dash.detail('⚡ Strømpris', body);
  }
  document.addEventListener('click', (e) => { const b = e.target.closest('[data-pday]'); if (b) pricesDetail(Number(b.dataset.pday)); });
  document.addEventListener('click', (e) => { if (e.target.closest('[data-more="prices"]') && !e.target.closest('#priceRetry')) pricesDetail(0); });
  document.addEventListener('click', (e) => { if (e.target.closest('#priceRetry')) { prices = []; render(); loadPrices(true).then(render); } });
  loadPrices().then(render);
  // Hvert kvarter, og hvert 2. minut så længe der ikke er priser
  setInterval(() => loadPrices().then(render), 15 * 60 * 1000);
  setInterval(() => { if (prices === null) loadPrices(true).then(render); }, 2 * 60 * 1000);
})();
