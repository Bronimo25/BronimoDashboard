// Årshjul: husets faste vedligeholdelsesopgaver fordelt på årets måneder (tabellerne aarshjul_*),
// tegnet som et hjul med kvartaler, måneder og opgaver. Ved siden af ligger en liste med
// månedens opgaver, der kan krydses af. Live via Realtime.
(() => {
  'use strict';
  const { $, esc } = window.Dash;
  const sb = () => window.sb;
  const MONTHS = ['Januar', 'Februar', 'Marts', 'April', 'Maj', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'December'];
  const MON_SHORT = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
  // Farver pr. kvartal. Standard er pastel: lyseblå, grøn, orange, lilla.
  // Kan ændres under ✏️ Rediger → Farver. Gemmes i aarshjul_settings (fælles for alle skærme)
  // og i localStorage, så de også virker før tabellen findes.
  const DEFAULT_COLS = ['#7fb8e6', '#8cc98f', '#f2b279', '#a99ad9'];
  const COL_PRESETS = [
    ['Standard', DEFAULT_COLS],
    ['Årstider', ['#9fc0ee', '#9bd0a2', '#f0cf83', '#eba98a']],
    ['Dæmpet', ['#4f7a94', '#6b8f5e', '#b5835a', '#6c6a8c']],
    ['Klar', ['#0a84ff', '#30b04f', '#ff9f0a', '#bf5af2']],
    ['Mørk', ['#1d4f7a', '#1f5e3a', '#9a4a1e', '#3d2f6b']],
  ];
  const COL_SWATCHES = ['#9fc0ee', '#9bd0a2', '#f0cf83', '#eba98a', '#1593d0', '#0a84ff', '#5b8fd6', '#7fb8e6', '#1d5b84', '#1d4f7a', '#23843f', '#30b04f', '#3f9e4d', '#8cc98f', '#0f8b8d', '#e5702c', '#ff9f0a', '#e0a526', '#f2b279', '#c4572c', '#d9445a', '#e86fa0', '#bf5af2', '#a99ad9', '#6c6a8c', '#5f6b7a'];
  const COL_KEY = 'bronimo.aarshjul.colors';
  const validCols = (c) => Array.isArray(c) && c.length === 4 && c.every((x) => /^#[0-9a-f]{6}$/i.test(x));
  // Årstider blev pastel 21. dec: skærme og database, der har de gamle farver gemt, får de nye vist
  const OLD_SEASONS = '#5b8fd6,#3f9e4d,#e0a526,#c4572c';
  const upgrade = (c) => (c.join() === OLD_SEASONS ? [...COL_PRESETS.find(([n]) => n === 'Årstider')[1]] : c);
  let QCOL = (() => { try { const c = JSON.parse(localStorage.getItem(COL_KEY)); return validCols(c) ? upgrade(c) : [...DEFAULT_COLS]; } catch (_) { return [...DEFAULT_COLS]; } })();
  let colsShared = false; // aarshjul_settings findes
  const EMOJIS = ['🔧', '🛠️', '🪛', '🔨', '🧰', '☕', '💧', '🚿', '🌬️', '🛢️', '🚲', '☀️', '🤖', '✂️', '🪟', '🚪', '🐀', '🧽', '🧱', '❄️', '🔥', '🌡️', '🏠', '🏡', '🌳', '🌱', '🍂', '🌷', '🪴', '🧹', '🗑️', '🚗', '🛞', '🔋', '💡', '🔌', '🧯', '🚨', '🪜', '🎨', '🧼', '🧺', '📋', '💰', '🧾', '🎄', '🐾', '🏊'];
  // Bruges kun indtil tabellerne findes, så hjulet kan ses med det samme
  const SEED = [
    ['Kaffemaskine eftersyn', '☕', [1, 4, 7, 10]], ['Kalkhårdhed eftersyn', '💧', [2, 5, 8, 11]],
    ['Skift ventilationsfilter', '🌬️', [3, 9]], ['Skifterplader smøres', '🛢️', [3, 9]], ['Cykeleftersyn', '🚲', [4, 10]],
    ['Sommerklargøring', '☀️', [4]], ['Robotplæneklipper opstart', '🤖', [4]], ['Klip hæk', '✂️', [5, 8]],
    ['Vinduer/døre smøres', '🪟', [6]], ['Rottespærre/sandfangsbrønd', '🐀', [7]], ['Rens kalkanlæg', '🧽', [7]],
    ['Udendørsfuger gennemgang', '🧱', [8]], ['Vinternedlukning', '❄️', [9]], ['Robotplæneklipper nedlukning', '🤖', [11]],
    ['Gulvvarme eftersyn', '🔥', [11]],
  ].map(([title, emoji, months], i) => ({ id: `demo-${i}`, title, emoji, months, note: null, created_at: new Date().toISOString(), years_interval: 1, start_year: 2026, active: true, position: i }));

  let tasks = []; let done = [];
  let people = []; // familien fra chores_kids (navn + farve) til "ansvarlig"
  const ORDER = ['Rune', 'Lærke', 'Filippa', 'William'];
  const whoChip = (n) => { if (!n) return ''; const p = people.find((x) => x.name === n); return `<span class="yt-who" style="--w:${esc(window.People.color(n, p ? p.color : '#b4bbc8'))}">${esc(n)}</span>`; };
  let demo = false; let loaded = false; let status = 'Henter årshjulet…';
  let me = null;
  const now = () => new Date();
  let year = now().getFullYear();
  let selMonth = now().getMonth() + 1; let selYear = year;
  let flashTask = null;

  /* ---------- Data ---------- */
  const occursIn = (t, y) => (t.years_interval === 0 ? y === t.start_year : y >= t.start_year && (y - t.start_year) % (t.years_interval || 1) === 0);
  const monthTasks = (y, m) => tasks.filter((t) => t.active && (t.months || []).includes(m) && occursIn(t, y)).sort((a, b) => a.position - b.position);
  const doneRow = (t, y, m) => done.find((d) => d.task_id === t.id && d.year === y && d.month === m);
  const isPast = (y, m) => y < now().getFullYear() || (y === now().getFullYear() && m < now().getMonth() + 1);
  const isNow = (y, m) => y === now().getFullYear() && m === now().getMonth() + 1;
  // Forsinket: måneden er gået uden afkrydsning (kun hvis opgaven fandtes i den måned)
  const isLate = (t, y, m) => isPast(y, m) && !doneRow(t, y, m) && (!t.created_at || new Date(t.created_at) < new Date(y, m, 1));
  const addMonths = (y, m, n) => { const i = y * 12 + (m - 1) + n; return [Math.floor(i / 12), (i % 12) + 1]; };

  async function load() {
    const [t, d, st, k] = await Promise.all([
      sb().from('aarshjul_tasks').select('*').order('position'),
      sb().from('aarshjul_done').select('*'),
      sb().from('aarshjul_settings').select('colors').eq('id', 1).maybeSingle(),
      sb().from('chores_kids').select('name,color,position').order('position'),
    ]);
    people = (k.data || []).sort((a, b) => ((ORDER.indexOf(a.name) + 1 || 99) - (ORDER.indexOf(b.name) + 1 || 99)) || a.position - b.position);
    colsShared = !st.error;
    if (!st.error && st.data && validCols(st.data.colors)) setCols(upgrade(st.data.colors), false);
    const err = t.error || d.error;
    if (err) {
      if (/aarshjul|relation|schema cache/i.test(err.message || '')) { demo = true; tasks = SEED; done = []; status = ''; }
      else status = 'Kunne ikke hente årshjulet.';
      window.Dash.cardStatus('aarshjul', 'error', demo ? 'Tabellerne er ikke oprettet endnu' : 'Årshjulet svarer ikke', demo ? null : load);
    } else {
      demo = false; tasks = t.data; done = d.data; status = '';
      window.Dash.cardStatus('aarshjul', 'ok');
    }
    loaded = true; render();
    softRender();
  }
  let reloadTimer = null;
  const reload = () => { clearTimeout(reloadTimer); reloadTimer = setTimeout(load, 250); };

  /* ---------- Hjulet (SVG) ---------- */
  const R0 = 150; const R1 = 232; const R2 = 322; const R3 = 500; // hul, kvartaler, måneder, opgaver
  const pt = (r, a) => { const rad = (a * Math.PI) / 180; return [r * Math.sin(rad), -r * Math.cos(rad)]; };
  const f = (n) => n.toFixed(1);
  function arc(r1, r2, a1, a2) {
    const [x1, y1] = pt(r2, a1); const [x2, y2] = pt(r2, a2); const [x3, y3] = pt(r1, a2); const [x4, y4] = pt(r1, a1);
    const big = a2 - a1 > 180 ? 1 : 0;
    return `M${f(x1)} ${f(y1)}A${r2} ${r2} 0 ${big} 1 ${f(x2)} ${f(y2)}L${f(x3)} ${f(y3)}A${r1} ${r1} 0 ${big} 0 ${f(x4)} ${f(y4)}Z`;
  }
  // Bue til tekst langs ringen; i den nederste halvdel vendes buen, så teksten står rigtigt
  function textArc(r, a1, a2) {
    const mid = (a1 + a2) / 2;
    if (mid > 90 && mid < 270) { const [x1, y1] = pt(r, a2); const [x2, y2] = pt(r, a1); return `M${f(x1)} ${f(y1)}A${r} ${r} 0 0 0 ${f(x2)} ${f(y2)}`; }
    const [x1, y1] = pt(r, a1); const [x2, y2] = pt(r, a2); return `M${f(x1)} ${f(y1)}A${r} ${r} 0 0 1 ${f(x2)} ${f(y2)}`;
  }
  const dark = (hex, w) => { // gør mørkere (w 0..1)
    const n = parseInt(hex.slice(1), 16); return `rgb(${[n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(v * (1 - w))).join(',')})`;
  };
  const mix = (hex, w) => { // bland med hvid (w 0..1)
    const n = parseInt(hex.slice(1), 16); const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(v + (255 - v) * w));
    return `rgb(${c.join(',')})`;
  };
  const lum = (hex) => { // relativ luminans 0..1
    const n = parseInt(hex.slice(1), 16);
    const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  // Hvid tekst på mørke farver, mørk tekst på lyse (så egne lyse farver stadig kan læses)
  const ink = (hex) => (lum(hex) > 0.36 ? '#1f2937' : '#fff');
  // Ombryd en opgavetitel, så den passer radialt i et smalt felt
  function fitLabel(text, len, width) {
    const words = text.replace(/\//g, '/ ').split(/\s+/).filter(Boolean);
    const join = (a, b) => (a.endsWith('/') ? `${a}${b}` : `${a} ${b}`);
    for (let size = 22; size >= 10; size -= 1) {
      const max = Math.floor(len / (size * 0.56));
      const lines = []; let cur = ''; let ok = true;
      for (const w of words) {
        if (w.length > max) { ok = false; break; }
        if (!cur) cur = w; else if (join(cur, w).length <= max) cur = join(cur, w); else { lines.push(cur); cur = w; }
      }
      if (cur) lines.push(cur);
      if (ok && lines.length * size * 1.12 <= width * 0.86) return { size, lines };
    }
    const size = 10; const max = Math.floor(len / (size * 0.56));
    return { size, lines: [text.length > max ? `${text.slice(0, max - 1)}…` : text] };
  }

  function renderWheel() {
    const el = $('#wheel'); if (!el) return;
    if (status && !tasks.length) { el.innerHTML = `<div class="cal-empty">${esc(status)}</div>`; return; }
    const y = year;
    let defs = ''; let body = ''; let labels = ''; let total = 0; let got = 0;
    for (let q = 0; q < 4; q++) {
      const a1 = q * 90; const a2 = a1 + 90; const col = QCOL[q];
      body += `<path class="wq" d="${arc(R0, R1, a1, a2)}" fill="${dark(col, 0.12)}"/>`;
      defs += `<path id="wq${q}" d="${textArc((R0 + R1) / 2, a1 + 2, a2 - 2)}"/>`;
      labels += `<text class="wl wl-q" style="fill:${ink(col)}"><textPath href="#wq${q}" startOffset="50%">${q + 1}. kvartal</textPath></text>`;
    }
    for (let m = 1; m <= 12; m++) {
      const q = Math.floor((m - 1) / 3); const col = QCOL[q];
      const a1 = (m - 1) * 30; const a2 = m * 30;
      const cur = isNow(y, m); const sel = y === selYear && m === selMonth;
      const list = monthTasks(y, m);
      let g = `<path class="wm" data-month="${m}" d="${arc(R1, R2, a1, a2)}" fill="${col}"/>`;
      defs += `<path id="wm${m}" d="${textArc((R1 + R2) / 2, a1 + 1, a2 - 1)}"/>`;
      g += `<text class="wl wl-m" style="fill:${ink(col)}"><textPath href="#wm${m}" startOffset="50%">${MONTHS[m - 1]}</textPath></text>`;
      if (!list.length) g += `<path class="wt empty" data-month="${m}" d="${arc(R2, R3, a1, a2)}" fill="${mix(col, 0.82)}"/>`;
      const step = 30 / Math.max(1, list.length);
      list.forEach((t, i) => {
        const b1 = a1 + i * step; const b2 = b1 + step; const mid = (b1 + b2) / 2;
        const isDone = !!doneRow(t, y, m); const late = isLate(t, y, m);
        total++; if (isDone) got++;
        g += `<path class="wt${isDone ? ' done' : ''}${flashTask === t.id && sel ? ' flash' : ''}" data-month="${m}" data-task="${esc(t.id)}" d="${arc(R2, R3, b1, b2)}" fill="${isDone ? mix(col, 0.7) : mix(col, 0.14)}"/>`;
        const label = `${isDone ? '✓ ' : ''}${t.title}`;
        const { size, lines } = fitLabel(label, R3 - R2 - 36, (R2 + 26) * (step * Math.PI) / 180);
        const r = (R2 + R3) / 2; const [x, yy] = pt(r, mid);
        const rot = mid < 180 ? mid - 90 : mid + 90;
        const off = ((lines.length - 1) * size * 1.12) / 2;
        g += `<text class="wl wl-t${isDone ? ' done' : ''}" style="font-size:${size}px;fill:${isDone ? (lum(col) > 0.36 ? dark(col, 0.55) : dark(col, 0.25)) : ink(col)}" transform="translate(${f(x)} ${f(yy)}) rotate(${f(rot)})">${
          lines.map((l, n) => `<tspan x="0" y="${f(n * size * 1.12 - off)}">${esc(l)}</tspan>`).join('')}</text>`;
        if (late) { const [lx, ly] = pt(R3 - 12, mid); g += `<circle class="wlate" cx="${f(lx)}" cy="${f(ly)}" r="7"/>`; }
      });
      // Nuværende måned løftes lidt ud af hjulet; valgt måned får en kant
      const [dx, dy] = pt(cur ? 14 : 0, (a1 + a2) / 2);
      body += `<g class="wmon${cur ? ' cur' : ''}${sel ? ' sel' : ''}" transform="translate(${f(dx)} ${f(dy)})">${g}${sel ? `<path class="wsel" d="${arc(R1, R3, a1, a2)}"/>` : ''}</g>`;
    }
    // "Nu"-viser: hvor langt vi er i året
    let hand = '';
    if (y === now().getFullYear()) {
      const d = now(); const dim = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      const a = (d.getMonth() + (d.getDate() - 0.5) / dim) * 30;
      const [x1, y1] = pt(R0 - 4, a); const [x2, y2] = pt(R1 - 30, a);
      const tip = pt(R1 - 4, a); const l = pt(R1 - 34, a - 3.6); const r = pt(R1 - 34, a + 3.6);
      hand = `<line class="whand" x1="${f(x1)}" y1="${f(y1)}" x2="${f(x2)}" y2="${f(y2)}"/><path class="whand-tip" d="M${f(l[0])} ${f(l[1])}L${f(tip[0])} ${f(tip[1])}L${f(r[0])} ${f(r[1])}Z"/>`;
    }
    const pct = total ? got / total : 0;
    const C = 2 * Math.PI * (R0 - 16);
    const center = `<circle class="wcenter" r="${R0 - 2}"/>
      <circle class="wring" r="${R0 - 16}"/>${pct > 0 ? `<circle class="wring-on" r="${R0 - 16}" stroke-dasharray="${f(C * pct)} ${f(C)}" transform="rotate(-90)"/>` : ''}
      <text class="wc-year" y="-14">${y}</text>
      <text class="wc-sub" y="26">${got} af ${total} klaret</text>
      ${demo ? '<text class="wc-demo" y="56">Eksempel</text>' : ''}`;
    el.innerHTML = `<svg class="wheel-svg" viewBox="-528 -528 1056 1056" role="img" aria-label="Årshjul ${y}"><defs>${defs}</defs>${body}${labels}${hand}${center}</svg>`;
    $('#wheelYear').textContent = y;
    $('#wheelToday').hidden = y === now().getFullYear();
  }

  /* ---------- Månedens opgaver (todo) ---------- */
  const fmtDay = (ts) => new Date(ts).toLocaleDateString('da-DK', { day: 'numeric', month: 'short' });
  function item(t, y, m, extra = '') {
    const d = doneRow(t, y, m);
    return `<button type="button" class="yt-item${d ? ' done' : ''}${flashTask === t.id ? ' flash' : ''}" data-yt="${esc(t.id)}" data-y="${y}" data-m="${m}" style="--c:${QCOL[Math.floor((m - 1) / 3)]}">
      <span class="mo-check"></span><span class="mo-emoji">${esc(t.emoji || '🔧')}</span>
      <span class="yt-main"><span class="mo-text">${esc(t.title)}${whoChip(t.assignee)}</span>${t.note ? `<span class="yt-note">${esc(t.note)}</span>` : ''}</span>
      ${d ? `<span class="yt-by">${esc(d.done_by || '')}${d.done_by ? ' · ' : ''}${fmtDay(d.created_at)}</span>` : extra}</button>`;
  }
  function renderTodo() {
    const el = $('#yearTodo'); if (!el) return;
    const y = selYear; const m = selMonth;
    $('#ytMonth').textContent = `${MONTHS[m - 1]}${y !== now().getFullYear() ? ` ${y}` : ''}`;
    $('#ytToday').hidden = isNow(y, m);
    if (status && !tasks.length) { el.innerHTML = `<div class="cal-empty">${esc(status)}</div>`; return; }
    const list = monthTasks(y, m);
    const n = list.filter((t) => doneRow(t, y, m)).length;
    const col = QCOL[Math.floor((m - 1) / 3)];
    let html = `<div class="yt-prog" style="--c:${col}"><div class="cm-bar"><i style="width:${list.length ? Math.round((n / list.length) * 100) : 0}%"></i></div><span>${n}/${list.length}</span></div>`;
    if (list.length && n === list.length) html += '<div class="yt-all">🎉 Alt er klaret denne måned</div>';
    html += list.map((t) => item(t, y, m)).join('') || '<div class="cal-empty">Ingen opgaver i årshjulet denne måned 🎉</div>';
    // Påmindelse: opgaver fra de seneste 6 måneder, der ikke er krydset af
    if (isNow(y, m)) {
      const late = [];
      for (let k = 1; k <= 6; k++) {
        const [py, pm] = addMonths(y, m, -k);
        monthTasks(py, pm).forEach((t) => { if (isLate(t, py, pm)) late.push([t, py, pm]); });
      }
      if (late.length) {
        html += `<div class="yt-sec late">⚠️ Mangler fra tidligere</div>${late.map(([t, py, pm]) => item(t, py, pm, `<span class="yt-by late">${MONTHS[pm - 1].toLowerCase()}${py !== y ? ` ${py}` : ''}</span>`)).join('')}`;
      }
    }
    const [ny, nm] = addMonths(y, m, 1);
    const next = monthTasks(ny, nm);
    if (next.length) html += `<div class="yt-sec">Næste måned · ${MONTHS[nm - 1]}</div><div class="yt-next">${next.map((t) => `<span class="yt-chip">${esc(t.emoji || '🔧')} ${esc(t.title)}</span>`).join('')}</div>`;
    if (demo) html += '<p class="placeholder-note">Eksempeldata: tabellerne til årshjulet er ikke oprettet i Supabase endnu, så afkrydsninger gemmes ikke.</p>';
    el.innerHTML = html;
  }

  function render() { renderWheel(); renderTodo(); }

  async function toggle(id, y, m) {
    const t = tasks.find((x) => x.id === id); if (!t) return;
    const ex = doneRow(t, y, m);
    if (ex) done = done.filter((d) => d !== ex);
    else done.push({ id: `tmp-${Date.now()}`, task_id: id, year: y, month: m, done_by: me && me.displayName, created_at: new Date().toISOString() });
    render();
    if (demo) return;
    const res = ex
      ? await sb().from('aarshjul_done').delete().eq('task_id', id).eq('year', y).eq('month', m)
      : await sb().from('aarshjul_done').insert({ task_id: id, year: y, month: m, done_by: me && me.displayName });
    if (res.error) { console.warn('Årshjul:', res.error.message); reload(); }
  }

  function select(y, m, taskId = null) {
    selYear = y; selMonth = m; flashTask = taskId;
    render();
    if (taskId) {
      const b = $('#yearTodo').querySelector(`.yt-item[data-yt="${CSS.escape(taskId)}"]`);
      if (b) b.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      setTimeout(() => { if (flashTask === taskId) { flashTask = null; render(); } }, 1600);
    }
  }

  $('#wheel').addEventListener('click', (e) => {
    const s = e.target.closest('[data-month]'); if (!s) return;
    select(year, Number(s.dataset.month), s.dataset.task || null);
  });
  $('#yearTodo').addEventListener('click', (e) => {
    const b = e.target.closest('.yt-item'); if (b) toggle(b.dataset.yt, Number(b.dataset.y), Number(b.dataset.m));
  });
  $('#ytPrev').addEventListener('click', () => { const [y, m] = addMonths(selYear, selMonth, -1); if (y !== year) year = y; select(y, m); });
  $('#ytNext').addEventListener('click', () => { const [y, m] = addMonths(selYear, selMonth, 1); if (y !== year) year = y; select(y, m); });
  $('#ytToday').addEventListener('click', () => { year = now().getFullYear(); select(year, now().getMonth() + 1); });
  $('#wheelPrev').addEventListener('click', () => { year--; select(year, selMonth); });
  $('#wheelNext').addEventListener('click', () => { year++; select(year, selMonth); });
  $('#wheelToday').addEventListener('click', () => { year = now().getFullYear(); select(year, now().getMonth() + 1); });

  /* ---------- ✏️ Rediger ---------- */
  const INTERVALS = [[1, 'Hvert år'], [2, 'Hvert 2. år'], [3, 'Hvert 3. år'], [5, 'Hvert 5. år'], [0, 'Kun én gang']];
  const PRESETS = [['m1', 'Én gang om året'], ['m2', 'Hvert halve år'], ['m4', 'Hvert kvartal'], ['m12', 'Hver måned']];
  const sorted = () => [...tasks].sort((a, b) => (Math.min(...a.months) - Math.min(...b.months)) || a.position - b.position);
  function setCols(c, store = true) {
    QCOL = [...c];
    try {
      if (c.every((x, i) => x.toLowerCase() === DEFAULT_COLS[i])) localStorage.removeItem(COL_KEY);
      else localStorage.setItem(COL_KEY, JSON.stringify(c));
    } catch (_) { /* ignorer */ }
    if (store) saveCols();
  }
  let colTimer = null;
  function saveCols() {
    if (demo || !colsShared) return;
    clearTimeout(colTimer);
    colTimer = setTimeout(async () => {
      const { error } = await sb().from('aarshjul_settings').upsert({ id: 1, colors: QCOL, updated_at: new Date().toISOString() });
      if (error) $('#yearEditMsg').textContent = `Kunne ikke gemme farverne: ${error.message}`;
    }, 400);
  }
  const sameCols = (a, b) => a.every((x, i) => x.toLowerCase() === b[i].toLowerCase());
  function renderColors() {
    const el = $('#yearColors'); if (!el) return;
    let html = `<div class="yc-presets">${COL_PRESETS.map(([name, c], i) => `<button type="button" class="yc-preset${sameCols(c, QCOL) ? ' on' : ''}" data-cp="${i}"><span class="yc-dots">${c.map((x) => `<i style="background:${x}"></i>`).join('')}</span><b>${name}</b></button>`).join('')}</div>`;
    html += QCOL.map((val, q) => {
      const custom = !COL_SWATCHES.includes(val.toLowerCase());
      return `<div class="theme-row yc-row"><span class="yc-q" style="background:${val};color:${ink(val)}">${q + 1}. kvt.</span><div class="swatches">${
        COL_SWATCHES.map((c) => `<button type="button" class="sw${c === val.toLowerCase() ? ' on' : ''}" data-q="${q}" data-c="${c}" style="--sw:${c}" aria-label="${c}"></button>`).join('')
      }<label class="sw sw-custom${custom ? ' on' : ''}" style="--sw:${custom ? val : 'transparent'}" title="Egen farve"><span>${custom ? '' : '＋'}</span><input type="color" data-q="${q}" value="${val}" aria-label="Egen farve til ${q + 1}. kvartal"></label></div></div>`;
    }).join('');
    html += `<div class="yc-foot"><span class="hint">${colsShared ? 'Farverne gælder på alle skærme.' : 'Farverne gemmes kun på denne skærm, indtil tabellen til dem er oprettet.'}</span>${
      sameCols(QCOL, DEFAULT_COLS) ? '' : '<button type="button" class="pill-btn" data-cr="1">Nulstil farver</button>'}</div>`;
    el.innerHTML = html;
  }
  $('#yearColors').addEventListener('click', (e) => {
    const p = e.target.closest('[data-cp]'); const s = e.target.closest('button.sw'); const r = e.target.closest('[data-cr]');
    let c = null;
    if (p) c = COL_PRESETS[Number(p.dataset.cp)][1];
    else if (s) { c = [...QCOL]; c[Number(s.dataset.q)] = s.dataset.c; }
    else if (r) c = DEFAULT_COLS;
    if (c) { setCols(c); render(); renderColors(); renderEditor(); }
  });
  // Egen farve: følg med live mens man trækker, gem når man slipper
  $('#yearColors').addEventListener('input', (e) => {
    if (e.target.type !== 'color') return;
    QCOL[Number(e.target.dataset.q)] = e.target.value; render();
  });
  $('#yearColors').addEventListener('change', (e) => {
    if (e.target.type !== 'color') return;
    const c = [...QCOL]; c[Number(e.target.dataset.q)] = e.target.value;
    setCols(c); render(); renderColors(); renderEditor();
  });

  const softRender = () => window.Dash.renderWhenIdle($('#yearEdit'), renderEditor);
  function renderEditor() {
    renderColors();
    let html = '';
    if (demo) html += '<p class="hint">Tabellerne til årshjulet er ikke oprettet i Supabase endnu. Når de er det, kan opgaverne rettes her og gemmes for alle skærme.</p>';
    html += sorted().map((t) => {
      const first = Math.min(...t.months);
      return `<div class="ed-row yr-row${t.active ? '' : ' off'}" style="--c:${QCOL[Math.floor((first - 1) / 3)]}">
        <button type="button" class="ed-emoji" data-act="emoji" data-id="${t.id}">${esc(t.emoji || '🔧')}</button>
        <input type="text" class="ed-in" data-id="${t.id}" data-field="title" value="${esc(t.title)}">
        <input type="text" class="ed-in yr-note" data-id="${t.id}" data-field="note" value="${esc(t.note || '')}" placeholder="Note, fx filtertype eller hvor den købes">
        <div class="ed-days yr-months">${MON_SHORT.map((l, i) => `<button type="button" class="day${t.months.includes(i + 1) ? ' on' : ''}" data-act="month" data-id="${t.id}" data-m="${i + 1}" title="${MONTHS[i]}">${l}</button>`).join('')}</div>
        <div class="ed-chips">${PRESETS.map(([k, v]) => `<button type="button" class="chip" data-act="preset" data-id="${t.id}" data-p="${k}">${v}</button>`).join('')}</div>
        ${people.length ? `<div class="ed-chips yr-who"><span class="yr-who-l">Ansvarlig:</span>${[[null, '👪 Fælles'], ...people.map((p) => [p.name, p.name])].map(([n, l]) => `<button type="button" class="chip${(t.assignee || null) === n ? ' active' : ''}" data-act="who" data-id="${t.id}" data-v="${esc(n || '')}">${esc(l)}</button>`).join('')}</div>` : ''}
        <div class="ed-chips">${INTERVALS.map(([k, v]) => `<button type="button" class="chip${t.years_interval === k ? ' active' : ''}" data-act="interval" data-id="${t.id}" data-v="${k}">${k === 0 ? `Kun i ${t.start_year}` : v}</button>`).join('')}</div>
        <button type="button" class="pill-btn" data-act="active" data-id="${t.id}">${t.active ? 'Pause' : 'Aktivér'}</button>
        <button type="button" class="pill-btn ed-del" data-act="del" data-id="${t.id}">Slet</button></div>`;
    }).join('');
    html += `<button type="button" class="add-btn wide" data-act="add" ${demo ? 'disabled' : ''}>＋ Ny opgave i ${MONTHS[selMonth - 1].toLowerCase()}</button>`;
    $('#yearEditList').innerHTML = html;
  }
  async function update(id, patch, typed = false) {
    const t = tasks.find((x) => x.id === id); if (!t) return;
    Object.assign(t, patch); render(); if (typed) softRender(); else renderEditor();
    if (demo) return;
    const { error } = await sb().from('aarshjul_tasks').update(patch).eq('id', id);
    if (error) { $('#yearEditMsg').textContent = `Kunne ikke gemme: ${error.message}`; reload(); }
  }
  function ask(text, okLabel) {
    return new Promise((resolve) => {
      const d = $('#choresConfirm');
      $('#choresConfirmText').textContent = text; $('#choresConfirmOk').textContent = okLabel;
      const end = (v) => { d.close(); resolve(v); };
      $('#choresConfirmOk').onclick = () => end(true); $('#choresConfirmNo').onclick = () => end(false);
      d.showModal();
    });
  }
  $('#yearEditList').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const { act, id } = b.dataset; const t = tasks.find((x) => x.id === id);
    if (act === 'emoji') { window.EmojiPicker.open(EMOJIS).then((v) => { if (v) update(id, { emoji: v }); }); }
    else if (act === 'month') {
      const m = Number(b.dataset.m);
      const months = t.months.includes(m) ? t.months.filter((x) => x !== m) : [...t.months, m].sort((x, z) => x - z);
      if (months.length) update(id, { months });
    } else if (act === 'preset') {
      const start = Math.min(...t.months); const every = { m1: 12, m2: 6, m4: 3, m12: 1 }[b.dataset.p];
      const months = []; for (let m = start; months.length < 12 / every; m += every) months.push(((m - 1) % 12) + 1);
      update(id, { months: months.sort((x, z) => x - z) });
    } else if (act === 'interval') {
      const v = Number(b.dataset.v);
      update(id, v === 0 || t.years_interval === 0 ? { years_interval: v, start_year: year } : { years_interval: v });
    } else if (act === 'active') update(id, { active: !t.active });
    else if (act === 'who') update(id, { assignee: b.dataset.v || null });
    else if (act === 'del') {
      if (!(await ask(`Slet "${t.title}" fra årshjulet? Afkrydsningerne slettes også.`, 'Slet'))) return;
      tasks = tasks.filter((x) => x.id !== id); render(); renderEditor();
      const { error } = await sb().from('aarshjul_tasks').delete().eq('id', id);
      if (error) { $('#yearEditMsg').textContent = `Kunne ikke slette: ${error.message}`; reload(); }
    } else if (act === 'add') {
      const { data, error } = await sb().from('aarshjul_tasks').insert({ title: 'Ny opgave', emoji: '🔧', months: [selMonth], start_year: year, position: tasks.length }).select().single();
      if (error) { $('#yearEditMsg').textContent = `Kunne ikke tilføje: ${error.message}`; return; }
      tasks.push(data); render(); renderEditor();
      const inp = $('#yearEditList').querySelector(`.ed-in[data-id="${data.id}"]`);
      if (inp) { inp.scrollIntoView({ block: 'center' }); inp.focus(); inp.select(); }
    }
  });
  $('#yearEditList').addEventListener('change', (e) => {
    const i = e.target.closest('.ed-in'); if (!i) return;
    const v = i.value.trim(); const field = i.dataset.field;
    if (!v && field === 'title') return;
    const t = tasks.find((x) => x.id === i.dataset.id);
    if (t && (t[field] || '') !== v) update(t.id, { [field]: v || null }, true);
  });
  $('#wheelEdit').addEventListener('click', () => { $('#yearEditMsg').textContent = ''; renderEditor(); $('#yearEdit').showModal(); });
  $('#yearEditClose').addEventListener('click', () => { if (document.activeElement) document.activeElement.blur(); $('#yearEdit').close(); });

  render();
  window.Auth.onReady((user) => {
    me = user;
    load();
    sb().channel('dashboard-aarshjul')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'aarshjul_tasks' }, reload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'aarshjul_done' }, reload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'aarshjul_settings' }, reload)
      .subscribe((s) => { if (s === 'SUBSCRIBED' && loaded) load(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
    // Ny måned: hjulet og listen følger med
    let mon = now().getMonth();
    setInterval(() => {
      if (now().getMonth() !== mon) { mon = now().getMonth(); year = now().getFullYear(); selYear = year; selMonth = mon + 1; }
      render();
    }, 10 * 60 * 1000);
  });
})();
