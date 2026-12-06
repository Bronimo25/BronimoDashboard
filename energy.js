// Strøm: spotpris fra Energi Data Service (DayAheadPrices, 15 min) med elprisenligenu.dk som reserve, og eget forbrug målt via Homey.
// Prisen er spotpris uden nettarif, afgifter og moms; et fast tillæg kan sættes under ⚙️.
(() => {
  'use strict';
  const { LOCALE, $, esc } = window.Dash;
  const CFG_KEY = 'bronimo.price';
  const USE_KEY = 'bronimo.power.hours';
  let cfg = { area: 'DK2', addOre: 0, vat: false };
  try { cfg = { ...cfg, ...JSON.parse(localStorage.getItem(CFG_KEY) || '{}') }; } catch { /* ignorer */ }
  let prices = []; // [{t: Date (time start), ore}]
  let fetchedAt = 0;

  const ymd = (d) => d.toLocaleDateString('sv-SE');
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const fmt = (n, dec = 0) => Number(n).toLocaleString(LOCALE, { maximumFractionDigits: dec, minimumFractionDigits: dec });
  // Pris i kr/kWh: spot (DKK/MWh) / 1000 + tillæg (gemt i øre), evt. + moms
  const priceOf = (dkkPerMwh) => { let kr = dkkPerMwh / 1000 + Number(cfg.addOre || 0) / 100; if (cfg.vat) kr *= 1.25; return kr; };
  const kr = (v) => fmt(v, 2);

  // Timepriser (DKK/MWh) ud fra 15-minutters eller timepriser: gennemsnit pr. time
  function toHours(rows) {
    const hours = new Map();
    for (const [time, dkk] of rows) {
      if (!isFinite(dkk)) continue;
      const t = new Date(time); t.setMinutes(0, 0, 0);
      const h = hours.get(t.getTime()) || { sum: 0, n: 0 };
      h.sum += dkk; h.n += 1; hours.set(t.getTime(), h);
    }
    return [...hours.entries()].sort((a, b) => a[0] - b[0]).map(([k, h]) => ({ t: new Date(k), dkk: h.sum / h.n }));
  }

  // Kilde 1: Energi Data Service (Energinet)
  async function fromEnerginet(today) {
    const url = 'https://api.energidataservice.dk/dataset/DayAheadPrices?' + new URLSearchParams({
      start: ymd(today), end: ymd(addDays(today, 2)), filter: JSON.stringify({ PriceArea: [cfg.area] }), sort: 'TimeDK asc', limit: '400',
    });
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error(`Energinet svarede ${res.status}`);
    const data = await res.json();
    const rows = (data.records || []).map((r) => [r.TimeDK, Number(r.DayAheadPriceDKK)]);
    if (!rows.length) throw new Error('Energinet havde ingen priser');
    return toHours(rows);
  }

  // Kilde 2 (reserve): elprisenligenu.dk, samme spotpris i kr/kWh
  async function fromElprisen(today) {
    const day = async (d) => {
      const url = `https://www.elprisenligenu.dk/api/v1/prices/${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}_${cfg.area}.json`;
      const res = await fetch(url, { cache: 'no-store' });
      if (res.status === 404) return []; // morgendagens priser kommer først ved 13-tiden
      if (!res.ok) throw new Error(`elprisenligenu svarede ${res.status}`);
      return (await res.json()).map((r) => [r.time_start, Number(r.DKK_per_kWh) * 1000]);
    };
    const rows = [...(await day(today)), ...(await day(addDays(today, 1)))];
    if (!rows.length) throw new Error('Ingen priser fra elprisenligenu');
    return toHours(rows);
  }

  let priceError = '';
  async function loadPrices(force = false) {
    if (!force && Date.now() - fetchedAt < 30 * 60 * 1000 && prices && prices.length) return;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const errors = [];
    for (const src of [fromEnerginet, fromElprisen]) {
      try {
        prices = await src(today);
        fetchedAt = Date.now();
        priceError = '';
        return;
      } catch (e) {
        errors.push(e.message || String(e));
        console.warn('Strømpris:', e);
      }
    }
    priceError = errors.join(' · ');
    if (!prices || !prices.length) prices = null;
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
  function usageToday() {
    let st;
    try { st = JSON.parse(localStorage.getItem(USE_KEY)); } catch { st = null; }
    if (!st || st.day !== new Date().toDateString()) return {};
    const out = {};
    Object.entries(st.h).forEach(([hr, b]) => { out[hr] = b.sum / b.n / 1000; }); // kWh for den time ≈ gennemsnitlig kW
    return out;
  }

  // Billigste sammenhængende vindue på n timer mellem from og to
  function cheapest(list, n, from, to) {
    const fut = list.filter((p) => p.t >= from && p.t < to);
    let best = null;
    for (let i = 0; i + n <= fut.length; i++) {
      const avg = fut.slice(i, i + n).reduce((s, p) => s + priceOf(p.dkk), 0) / n;
      if (!best || avg < best.avg) best = { i, avg, from: fut[i].t, to: new Date(fut[i + n - 1].t.getTime() + 3600000) };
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

  function render() {
    const el = $('#energy');
    if (!el) return;
    const now = new Date();
    let priceHtml;
    if (prices === null) priceHtml = `<div class="cal-empty">Kunne ikke hente strømpriser lige nu. <button type="button" class="pill-btn" id="priceRetry">↻ Prøv igen</button></div><div class="placeholder-note">${esc(priceError)}</div>`;
    else if (!prices.length) priceHtml = '<div class="cal-empty">Henter strømpriser…</div>';
    else {
      const cur = prices.find((p) => p.t.getTime() === new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours()).getTime());
      const hourNow = new Date(now); hourNow.setMinutes(0, 0, 0);
      const midnight = addDays(new Date(now.getFullYear(), now.getMonth(), now.getDate()), 1);
      const bestToday = cheapest(prices, 3, hourNow, midnight);
      const bestTomorrow = cheapest(prices, 3, midnight, addDays(midnight, 1));
      const bests = [bestToday, bestTomorrow].filter(Boolean);
      const span = (b) => `${String(b.from.getHours()).padStart(2, '0')}–${String(b.to.getHours()).padStart(2, '0')}`;
      const fact = (label, b) => (b ? `<div><span class="stat-label">${label}</span><b class="cheap">${span(b)}</b><span class="stat-sub">${kr(b.avg)} kr/kWh</span></div>` : '');
      // Dyre timer: øverste fjerdedel af de viste priser
      const sorted = prices.map((p) => priceOf(p.dkk)).sort((a, b) => a - b);
      const dearFrom = sorted[Math.floor(sorted.length * 0.75)];
      const pts = prices.map((p) => ({
        v: priceOf(p.dkk), t: p.t,
        label: `${p.t.toLocaleDateString(LOCALE, { weekday: 'short' })} kl. ${String(p.t.getHours()).padStart(2, '0')}`,
        tick: p.t.getHours() % 6 === 0 ? (p.t.getHours() === 0 ? p.t.toLocaleDateString(LOCALE, { weekday: 'short' }) : String(p.t.getHours())) : '',
      }));
      priceHtml = `<div class="energy-facts">
          <div><span class="stat-label">Pris nu</span><b>${cur ? `${kr(priceOf(cur.dkk))} kr` : '–'}</b></div>
          ${fact('Billigste 3 timer i dag', bestToday)}
          ${fact('Billigste 3 timer i morgen', bestTomorrow)}
        </div>` + barChart(pts, {
        unit: 'kr/kWh', dec: 2, ariaLabel: 'Strømpris pr. time',
        highlight: (p) => cur && p.t.getTime() === cur.t.getTime(),
        mark: (p) => bests.some((b) => p.t >= b.from && p.t < b.to),
        warn: (p) => p.v >= dearFrom,
      });
    }
    const use = usageToday();
    const usePts = Array.from({ length: 24 }, (_, h) => ({ v: use[h] || 0, label: `Kl. ${String(h).padStart(2, '0')}`, tick: h % 6 === 0 ? String(h) : '', h }));
    const total = usePts.reduce((s, p) => s + p.v, 0);
    const useHtml = Object.keys(use).length
      ? `<div class="energy-facts"><div><span class="stat-label">Målt i dag</span><b>${fmt(total, 1)} kWh</b><span class="stat-sub">fra enheder med strømmåling</span></div></div>` +
        barChart(usePts, { unit: 'kWh', dec: 1, ariaLabel: 'Forbrug pr. time i dag', highlight: (p) => p.h === now.getHours() })
      : '<div class="cal-empty">Forbruget måles, når Homey er forbundet. Grafen fyldes op i løbet af dagen.</div>';
    el.innerHTML = `<div class="energy-col" data-more="prices"><div class="energy-title">Strømpris i dag og i morgen <span class="more-hint">›</span> <span>· kr/kWh, ${esc(cfg.area)}${cfg.addOre || cfg.vat ? '' : ', spotpris uden afgifter'}</span></div>${priceHtml}</div>
      <div class="energy-col"><div class="energy-title">Forbrug i dag <span>· kWh pr. time</span></div>${useHtml}</div>`;
  }

  // Indstillinger
  function fillSettings() {
    document.querySelectorAll('#priceAreaSeg .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.area === cfg.area));
    $('#priceAddVal').textContent = `${kr((cfg.addOre || 0) / 100)} kr`;
    $('#priceVat').checked = !!cfg.vat;
  }
  function saveSettings() {
    localStorage.setItem(CFG_KEY, JSON.stringify(cfg));
    fillSettings();
    loadPrices(true).then(render);
  }
  $('#priceAreaSeg').addEventListener('click', (e) => { const b = e.target.closest('.seg-btn'); if (b) { cfg.area = b.dataset.area; saveSettings(); } });
  $('#priceMinus').addEventListener('click', () => { cfg.addOre = Math.max(0, (cfg.addOre || 0) - 10); saveSettings(); });
  $('#pricePlus').addEventListener('click', () => { cfg.addOre = (cfg.addOre || 0) + 10; saveSettings(); });
  $('#priceVat').addEventListener('change', () => { cfg.vat = $('#priceVat').checked; saveSettings(); });
  $('#settingsBtn').addEventListener('click', fillSettings);

  window.Energy = { recordPower, render, loadPrices };
  // Tryk på prisgrafen: alle timepriser i en tabel
  function pricesDetail() {
    if (!prices || !prices.length) return;
    const now = new Date(); now.setMinutes(0, 0, 0);
    const vals = prices.map((p) => priceOf(p.dkk));
    const sorted = [...vals].sort((a, b) => a - b);
    const lo = sorted[Math.floor(sorted.length * 0.25)]; const hi = sorted[Math.floor(sorted.length * 0.75)];
    const max = sorted[sorted.length - 1] || 1;
    const days = new Map();
    prices.forEach((p, i) => { const k = p.t.toDateString(); (days.get(k) || days.set(k, []).get(k)).push({ ...p, v: vals[i] }); });
    const html = [...days.values()].map((list) => {
      const d = list[0].t;
      const name = d.toDateString() === new Date().toDateString() ? 'I dag' : 'I morgen';
      const avg = list.reduce((s, p) => s + p.v, 0) / list.length;
      return `<div class="pt-day"><div class="dt-day-name">${name} · gennemsnit ${kr(avg)} kr/kWh</div>${list.map((p) => {
        const cls = p.t.getTime() === now.getTime() ? 'now' : p.v <= lo ? 'low' : p.v >= hi ? 'high' : '';
        return `<div class="pt-row ${cls}"><span>${String(p.t.getHours()).padStart(2, '0')}–${String((p.t.getHours() + 1) % 24).padStart(2, '0')}</span><i style="width:${Math.max(2, (p.v / max) * 100)}%"></i><b>${kr(p.v)} kr</b></div>`;
      }).join('')}</div>`;
    }).join('');
    window.Dash.detail(`⚡ Strømpris · ${esc(cfg.area)}`, `<div class="dt-sub">Grøn = billig, rød = dyr, blå = nu. ${cfg.addOre || cfg.vat ? 'Med tillæg/moms fra ⚙️.' : 'Spotpris uden afgifter.'}</div><div class="pt-days">${html}</div>`);
  }
  document.addEventListener('click', (e) => { if (e.target.closest('[data-more="prices"]') && !e.target.closest('#priceRetry')) pricesDetail(); });
  document.addEventListener('click', (e) => { if (e.target.closest('#priceRetry')) { prices = []; render(); loadPrices(true).then(render); } });
  loadPrices().then(render);
  // Hvert kvarter, og hvert 2. minut så længe der ikke er priser
  setInterval(() => loadPrices().then(render), 15 * 60 * 1000);
  setInterval(() => { if (prices === null) loadPrices(true).then(render); }, 2 * 60 * 1000);
})();
