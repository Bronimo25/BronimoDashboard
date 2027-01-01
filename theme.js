// Farver: baggrund og kort vælges under Indstillinger → Skærm og gemmes pr. skærm (localStorage, som Størrelse).
// Lyst og mørkt tema (Grundindstillinger, bronimo-settings.js) har hver sit farvesæt: Standard og Skifer som udgangspunkt.
// Tekst, grå tekst, streger og lyse flader regnes ud fra farverne, så teksten altid kan læses.
(function () {
  const KEY = 'bronimo.theme';            // farver til lyst tema
  const DARK_KEY = 'bronimo.theme.dark';  // farver til mørkt tema
  const DEFAULT = { bg: '#eef1f5', card: '#ffffff' };
  const DARK_DEFAULT = { bg: '#151a23', card: '#222a36' };
  const PRESETS = [
    { name: 'Standard', bg: '#eef1f5', card: '#ffffff' },
    { name: 'Sand', bg: '#efe8dc', card: '#fffdf8' },
    { name: 'Mint', bg: '#e2efe8', card: '#fbfffd' },
    { name: 'Himmel', bg: '#e1ebf7', card: '#fbfdff' },
    { name: 'Lavendel', bg: '#e9e6f5', card: '#fdfcff' },
    { name: 'Rosa', bg: '#f5e6ea', card: '#fffbfc' },
    { name: 'Skifer', bg: '#151a23', card: '#222a36' },
    { name: 'Nat', bg: '#0d0f13', card: '#1b1e25' },
  ];
  const BG_SWATCHES = ['#eef1f5', '#dfe5ec', '#efe8dc', '#f4ecd8', '#e2efe8', '#dde9df', '#e1ebf7', '#e9e6f5', '#f5e6ea', '#f7e9df',
    '#c9d3df', '#3a4250', '#151a23', '#0d0f13', '#1d2a23', '#2a2233'];
  const CARD_SWATCHES = ['#ffffff', '#f7f9fc', '#fffdf8', '#fff7e8', '#fbfffd', '#f0f8f3', '#fbfdff', '#edf4ff', '#fdfcff', '#fffbfc',
    '#fff3ee', '#2c3442', '#222a36', '#1b1e25', '#24302a', '#2e2636'];

  const hexOk = (h) => typeof h === 'string' && /^#[0-9a-f]{6}$/i.test(h);
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const hex = (c) => '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
  const mix = (a, b, t) => { const x = rgb(a), y = rgb(b); return hex(x.map((v, i) => v + (y[i] - v) * t)); };
  const lum = (h) => {
    const [r, g, b] = rgb(h).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const DARK_TEXT = '#1c2333', LIGHT_TEXT = '#eef1f7';
  // Vælg den tekstfarve der står tydeligst på fladen
  const textOn = (h) => (contrast(DARK_TEXT, h) >= contrast(LIGHT_TEXT, h) ? DARK_TEXT : LIGHT_TEXT);

  const isDarkPal = (t) => textOn(t.card) === LIGHT_TEXT;
  const S = () => window.BronimoSettings;
  const darkMode = () => !!(S() && S().dark);
  const keyFor = (dark) => (dark ? DARK_KEY : KEY);
  const defFor = (dark) => (dark ? DARK_DEFAULT : DEFAULT);
  function readKey(k) {
    try {
      const t = JSON.parse(localStorage.getItem(k));
      if (t && hexOk(t.bg) && hexOk(t.card)) return { bg: t.bg.toLowerCase(), card: t.card.toLowerCase() };
    } catch (_) { /* ignorer */ }
    return null;
  }
  // Før temavalget fandtes, lå et mørkt farvesæt som "farverne". Flyt det til mørkt tema og behold det mørke udseende på skærmen.
  (function migrate() {
    const old = readKey(KEY);
    if (!old || !isDarkPal(old)) return;
    try { localStorage.setItem(DARK_KEY, JSON.stringify(old)); localStorage.removeItem(KEY); } catch (_) { /* ignorer */ }
    let chosen = false;
    try { chosen = !!(JSON.parse(localStorage.getItem('bronimo.settings')) || {}).theme; } catch (_) { /* ignorer */ }
    if (!chosen && S()) S().setTheme('dark');
  })();
  function load() {
    const dark = darkMode();
    return readKey(keyFor(dark)) || { ...defFor(dark) };
  }

  function vars(t) {
    const text = textOn(t.card);
    const dark = text === LIGHT_TEXT;
    // Grå tekst: blandes mod kortfarven, men aldrig under 4,5:1 i kontrast
    let k = dark ? 0.38 : 0.42, muted = mix(text, t.card, k);
    while (contrast(muted, t.card) < 4.5 && k > 0.05) { k -= 0.04; muted = mix(text, t.card, k); }
    const onBg = textOn(t.bg);
    return {
      '--bg': t.bg,
      '--card': t.card,
      '--card-2': mix(t.card, text, dark ? 0.08 : 0.045),
      '--line': mix(t.card, text, dark ? 0.16 : 0.11),
      '--text': text,
      '--muted': muted,
      '--on-bg': onBg,
      '--on-bg-muted': mix(onBg, t.bg, 0.35),
      'color-scheme': dark ? 'dark' : 'light',
    };
  }

  /* ---------- Højtidstema (hoejtider.js) ----------
     Valget gemmes på denne skærm: { valg: 'auto' | tema, pynt, liv }. Et tema lægger sine farver over dem, der er valgt herunder,
     og rører dem ikke, så de er der igen, når temaet er Standard. */
  const HOLIDAY_KEY = 'bronimo.hoejtid', BDAY_KEY = 'bronimo.foedselsdag';
  const Hj = window.Hoejtider;
  const ymd = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  let holiday = { valg: 'auto', pynt: true, liv: true };
  try { holiday = { ...holiday, ...JSON.parse(localStorage.getItem(HOLIDAY_KEY) || '{}') }; } catch (_) { /* ignorer */ }
  const isBirthday = () => { try { return localStorage.getItem(BDAY_KEY) === ymd(); } catch (_) { return false; } };
  const autoKey = () => (Hj ? Hj.idag(new Date(), isBirthday()) : 'standard');
  const activeKey = () => (!Hj ? 'standard' : holiday.valg !== 'auto' && Hj.T[holiday.valg] ? holiday.valg : autoKey());
  const EXTRA = ['--g1', '--g2', '--jord', '--accent-fill', '--on-accent', '--accent', '--tint-blue'];
  // Farver for et tema. Accent som tekst er den mørke tone i lyst tema og den lyse i mørkt, så den kan læses på kortet.
  function holidayVars(key, dark) {
    const p = Hj.T[key][dark ? 'moerk' : 'lys'];
    return { ...vars(p), '--g1': p.g1, '--g2': p.g2, '--jord': p.jord, '--accent-fill': p.fill, '--on-accent': p.on, '--accent': dark ? p.fill : p.on, '--tint-blue': mix(p.card, p.fill, dark ? 0.18 : 0.28) };
  }

  let current = load();
  function apply(t) {
    const root = document.documentElement;
    const key = activeKey();
    if (root.dataset.holiday !== key) { root.dataset.holiday = key; window.dispatchEvent(new CustomEvent('bronimo:hoejtid', { detail: key })); }
    if (key !== 'standard') {
      const dark = darkMode(), h = holidayVars(key, dark);
      for (const k in h) if (k !== 'color-scheme') root.style.setProperty(k, h[k]);
      root.style.colorScheme = h['color-scheme'];
      root.classList.toggle('theme-dark', dark);
      const m = document.querySelector('meta[name="theme-color"]');
      if (m) m.setAttribute('content', h['--bg']);
      return;
    }
    EXTRA.forEach((k) => root.style.removeProperty(k));
    const v = vars(t);
    // Standardfarverne bruger styles.css' egne værdier uændret
    if (t.bg === DEFAULT.bg && t.card === DEFAULT.card) {
      for (const k in v) if (k !== 'color-scheme') root.style.removeProperty(k);
      root.style.colorScheme = '';
      root.classList.remove('theme-dark');
      const m = document.querySelector('meta[name="theme-color"]');
      if (m) m.setAttribute('content', DEFAULT.bg);
      return;
    }
    for (const k in v) {
      if (k === 'color-scheme') root.style.colorScheme = v[k];
      else root.style.setProperty(k, v[k]);
    }
    root.classList.toggle('theme-dark', v['--text'] === LIGHT_TEXT);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', t.bg);
  }
  function save(t) {
    current = { bg: t.bg.toLowerCase(), card: t.card.toLowerCase() };
    const dark = darkMode(), def = defFor(dark);
    try {
      if (current.bg === def.bg && current.card === def.card) localStorage.removeItem(keyFor(dark));
      else localStorage.setItem(keyFor(dark), JSON.stringify(current));
    } catch (_) { /* ignorer */ }
    apply(current);
    render();
  }

  apply(current);
  // Skift mellem lyst og mørkt tema: brug det farvesæt, der hører til
  window.addEventListener('bronimo:theme', () => { current = load(); apply(current); render(); });

  /* ---------- Vælgeren under Indstillinger → Skærm ---------- */
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function swatches(el, list, key) {
    const val = current[key];
    const custom = !list.includes(val);
    el.innerHTML = list.map((c) => `<button type="button" class="sw${c === val ? ' on' : ''}" data-c="${c}" style="--sw:${c}" aria-label="${c}"></button>`).join('')
      + `<label class="sw sw-custom${custom ? ' on' : ''}" style="--sw:${custom ? val : 'transparent'}" title="Egen farve">`
      + `<span>${custom ? '' : '＋'}</span><input type="color" value="${esc(val)}" aria-label="Egen farve"></label>`;
  }
  function render() {
    const p = document.getElementById('themePresets');
    if (!p) return;
    const dark = darkMode();
    const title = document.getElementById('themeTitle');
    if (title) title.textContent = dark ? 'Farver til mørkt tema' : 'Farver til lyst tema';
    p.innerHTML = PRESETS.map((t, i) => {
      if (isDarkPal(t) !== dark) return '';
      const on = t.bg === current.bg && t.card === current.card;
      return `<button type="button" class="theme-preset${on ? ' on' : ''}" data-i="${i}" style="--pbg:${t.bg};--pcard:${t.card};--ptext:${textOn(t.card)}">`
        + `<span class="tp-card"><i></i><i></i></span><b>${esc(t.name)}</b></button>`;
    }).join('');
    const fit = (c, isBg) => (isBg ? textOn(c) === LIGHT_TEXT : isDarkPal({ card: c })) === dark;
    swatches(document.getElementById('themeBg'), BG_SWATCHES.filter((c) => fit(c, true)), 'bg');
    swatches(document.getElementById('themeCard'), CARD_SWATCHES.filter((c) => fit(c, false)), 'card');
    const note = document.getElementById('themeHoliday'), key = activeKey();
    if (note) { note.hidden = key === 'standard'; if (key !== 'standard') note.textContent = `Temaet ${Hj.T[key].navn} er slået til. Farverne her bruges, når temaet er Standard.`; }
    const warn = document.getElementById('themeWarn');
    if (warn) {
      const close = contrast(current.bg, current.card) < 1.06;
      warn.textContent = close ? 'Baggrund og kort er næsten ens, så kortene kan være svære at se.' : '';
    }
  }
  function wire(el, key) {
    el.addEventListener('click', (e) => {
      const b = e.target.closest('button.sw');
      if (b) save({ ...current, [key]: b.dataset.c });
    });
    // input: følg med live mens man trækker; change: gem
    el.addEventListener('input', (e) => {
      if (e.target.type !== 'color') return;
      apply({ ...current, [key]: e.target.value });
    });
    el.addEventListener('change', (e) => {
      if (e.target.type === 'color') save({ ...current, [key]: e.target.value });
    });
  }
  function init() {
    const p = document.getElementById('themePresets');
    if (!p) return;
    p.addEventListener('click', (e) => {
      const b = e.target.closest('.theme-preset');
      if (b) save(PRESETS[Number(b.dataset.i)]);
    });
    wire(document.getElementById('themeBg'), 'bg');
    wire(document.getElementById('themeCard'), 'card');
    document.getElementById('themeReset').addEventListener('click', () => save(defFor(darkMode())));
    render();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  /* ---------- Personfarver ----------
     Samme farve til samme person overalt. Farverne står ét sted: --p-… øverst i styles.css.
     People.color('Rune') / 'Lærkes kalender' / 'Rune arbejde' -> personens farve. Andre navne får deres egen
     farve (fallback), gjort pastel, så fx nye iCloud-kalendere passer ind. */
  const PEOPLE = [['Rune', 'rune'], ['Lærke', 'laerke'], ['Filippa', 'filippa'], ['William', 'william'], ['Fælles', 'faelles'], ['Børn', 'boern']];
  const personIn = (text) => {
    const words = String(text || '').normalize('NFC').toLowerCase().split(/[^\p{L}]+/u);
    const hits = PEOPLE.filter(([n]) => words.some((w) => w === n.toLowerCase() || w === `${n.toLowerCase()}s`));
    return hits.length === 1 ? hits[0] : null; // "Rune og Lærke" er ikke én persons
  };
  // Samme kulør, men lys og dæmpet; mørk tekst (--on-person) kan altid læses på den
  function pastel(h) {
    if (!hexOk(String(h).slice(0, 7))) return h || 'var(--accent-fill)'; // iCloud kan sende #rrggbbaa
    const c = rgb(h.slice(0, 7)); const max = Math.max(...c), min = Math.min(...c);
    const l = (max + min) / 510, d = (max - min) / 255;
    const sat = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
    const L = Math.max(l, 0.75), S2 = Math.min(sat, 0.8), chroma = (1 - Math.abs(2 * L - 1)) * S2;
    return hex(c.map((v) => ((d ? (v - min) / (max - min) - 0.5 : 0) * chroma + L) * 255));
  }
  window.People = {
    is: (name) => !!personIn(name),
    color: (name, fallback) => { const p = personIn(name); return p ? `var(--p-${p[1]})` : pastel(fallback); },
    // Til canvas o.l., der ikke forstår var(--…)
    resolve: (c) => { const m = /^var\((--[\w-]+)\)$/.exec(c || ''); return m ? getComputedStyle(document.documentElement).getPropertyValue(m[1]).trim() : c; },
    pastel,
  };

  window.Holiday = {
    get: () => ({ ...holiday }), active: activeKey, auto: autoKey, vars: holidayVars,
    set(v) { holiday = { ...holiday, ...v }; try { localStorage.setItem(HOLIDAY_KEY, JSON.stringify(holiday)); } catch (_) { /* ignorer */ } apply(current); render(); },
    // Datoen kan være skiftet, eller kalenderen er hentet (calendar.js). null = vides ikke endnu, behold det gemte.
    refresh(birthday = null) {
      try { if (birthday === true) localStorage.setItem(BDAY_KEY, ymd()); else if (birthday === false) localStorage.removeItem(BDAY_KEY); } catch (_) { /* ignorer */ }
      if (activeKey() !== document.documentElement.dataset.holiday) { apply(current); render(); }
    },
  };
  window.Theme = { get: () => ({ ...current }), set: save, reset: () => save(defFor(darkMode())), contrast };
})();
