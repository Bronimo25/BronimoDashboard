// 🔔 Beskeder ét sted i toppen (store skærme) og hvileskærmen om dagen.
// Beskederne er: skraldespand der skal ud, vinduer/døre der står åbne, lave batterier, 3D-print der er færdige eller stoppet og forslag til madplanen.
// Mobilen har sit eget skraldebanner i toppen af Hjem (calendar.js) og bruger ikke beskedlinjen.
(() => {
  'use strict';
  const { $, esc, LOCALE, cap } = window.Dash;
  const small = () => window.matchMedia('(max-width: 768px)').matches;
  const store = (k, d) => { try { return { ...d, ...JSON.parse(localStorage.getItem(k) || '{}') }; } catch { return { ...d }; } };

  // "om 15 min", "om 2 t 10 min"
  window.Dash.inText = (m) => (m < 60 ? `om ${m} min` : `om ${Math.floor(m / 60)} t${m % 60 ? ` ${m % 60} min` : ''}`);

  /* ---------- Beskeder ---------- */
  const OPEN_AFTER = 10; // minutter en dør eller et vindue skal stå åbent, før det bliver en besked
  const OK_KEY = 'bronimo.beskeder.ok';
  let ok = store(OK_KEY, {}); // beskeder, der er trykket OK til, indtil de forsvinder af sig selv
  const seenOpen = new Map(); // enheds-id -> hvornår vi først så den åben (når Homey ikke selv oplyser det)
  const valueOf = (d, c) => { const x = d.capabilitiesObj && d.capabilitiesObj[c]; return x ? x.value : null; };

  function deviceMessages(devs, now = Date.now()) {
    const out = [];
    devs.forEach((d) => {
      if (['alarm_smoke', 'alarm_water', 'alarm_co'].some((c) => valueOf(d, c) === true)) out.push({ id: `alarm:${d.id}`, icon: '🚨', title: 'Alarm', sub: d.name, hot: true, keep: true, dev: d.id });
      if (valueOf(d, 'alarm_contact') === true && d.available !== false) {
        if (!seenOpen.has(d.id)) seenOpen.set(d.id, now);
        const at = Date.parse(d.capabilitiesObj.alarm_contact.lastUpdated || '') || seenOpen.get(d.id);
        const min = Math.floor((now - at) / 60000);
        if (min >= OPEN_AFTER) out.push({ id: `open:${d.id}`, icon: /vindue/i.test(d.name) ? '🪟' : '🚪', title: 'Står åben', sub: d.name, dev: d.id });
      } else seenOpen.delete(d.id);
      const bat = valueOf(d, 'measure_battery');
      if ((bat != null && bat <= window.Dash.LOW_BATTERY) || valueOf(d, 'alarm_battery') === true) out.push({ id: `bat:${d.id}`, icon: '🪫', title: 'Lavt batteri', sub: `${d.name}${bat != null ? ` · ${Math.round(bat)} %` : ''}`, dev: d.id });
    });
    return out;
  }
  function messages() {
    const list = [];
    const w = window.Calendar && window.Calendar.waste ? window.Calendar.waste() : null;
    const devs = window.Dash.shownDevices();
    const fromDevs = devs ? deviceMessages(devs) : [];
    list.push(...fromDevs.filter((m) => m.keep));
    if (w) list.push({ id: `waste:${w.key}`, icon: '🗑️', title: w.tonight ? 'Skraldespand ud i aften' : 'Skraldespanden skal ud nu', sub: `${w.text} tømmes ${w.tonight ? 'i morgen' : 'i dag'}`, hot: true, keep: true, putout: w.key });
    list.push(...fromDevs.filter((m) => !m.keep));
    const p = window.Mad ? window.Mad.pending || 0 : 0;
    if (p) list.push({ id: 'mad', icon: '✨', title: p === 1 ? '1 forslag til madplanen' : `${p} forslag til madplanen`, sub: 'Venter på jeres ja', keep: true, mad: true });
    if (window.Printer) list.push(...window.Printer.messages());
    // Glem et OK, når beskeden er væk, så den kommer igen næste gang. Kun når Homey svarer.
    if (devs) {
      const ids = new Set(list.map((m) => m.id)); const before = Object.keys(ok);
      const gone = before.filter((id) => !ids.has(id) && !(id.startsWith('print') && !(window.Printer && window.Printer.loaded())));
      if (gone.length) { gone.forEach((id) => delete ok[id]); localStorage.setItem(OK_KEY, JSON.stringify(ok)); }
    }
    return list.filter((m) => m.keep || !ok[m.id]);
  }

  const button = (m) => (m.putout ? `<button type="button" class="mg-btn" data-putout="${esc(m.putout)}">Sat ud ✓</button>`
    : m.mad ? '<button type="button" class="mg-btn" data-mg-mad>Se</button>'
      : m.keep ? '' : `<button type="button" class="mg-btn" data-mg-ok="${esc(m.id)}">OK</button>`);
  const item = (m) => `<div class="mg${m.hot ? ' hot' : ''}"><button type="button" class="mg-main" data-mg="${esc(m.id)}"><span class="mg-ico">${m.icon}</span><span class="mg-txt"><b>${esc(m.title)}</b><small>${esc(m.sub)}</small></span></button>${button(m)}</div>`;

  let last = '';
  function render() {
    const el = $('#msgs');
    if (!el) return; // ældre index.html i cachen
    const list = small() ? [] : messages();
    const key = `${JSON.stringify(list)}|${window.innerWidth}|${$('main.grid').dataset.tab}|${$('#homeQuick').textContent}|${$('#waste').textContent}`;
    if (key === last) return;
    last = key;
    el.hidden = !list.length;
    // Vis op til to beskeder. Er der ikke plads ved siden af uret, samles resten i "+N mere"
    for (let n = Math.min(2, list.length); ; n--) {
      const rest = list.length - n;
      el.innerHTML = list.slice(0, n).map(item).join('') + (rest ? `<button type="button" class="mg mg-more" data-mg-all>${n ? `+${rest} mere` : `🔔 ${rest} ${rest === 1 ? 'besked' : 'beskeder'}`}</button>` : '');
      if (window.Dash.placeClock) window.Dash.placeClock();
      if (n <= 0 || !$('#clock').classList.contains('inline')) break;
    }
    if ($('#detail').open && $('#detailBody .mg-list')) { if (list.length) showAll(); else $('#detail').close(); }
  }
  const showAll = () => window.Dash.detail('🔔 Beskeder', `<div class="mg-list">${messages().map(item).join('')}</div>`);

  document.addEventListener('click', (e) => {
    const t = e.target;
    const okBtn = t.closest('[data-mg-ok]');
    if (okBtn) { ok[okBtn.dataset.mgOk] = 1; localStorage.setItem(OK_KEY, JSON.stringify(ok)); render(); return; }
    if (t.closest('[data-putout], [data-putout-undo]')) { setTimeout(render, 0); return; }
    if (t.closest('[data-mg-all]')) { showAll(); return; }
    const main = t.closest('[data-mg]'); const mad = t.closest('[data-mg-mad]');
    if (!main && !mad) return;
    const m = mad ? { mad: true } : messages().find((x) => x.id === main.dataset.mg);
    if (!m) return;
    if (m.mad) { if ($('#detail').open) $('#detail').close(); $('#mealPending').click(); } else if (m.putout) window.Calendar.showWaste();
    else if (m.printer) { if ($('#detail').open) $('#detail').close(); window.Dash.showTab('printer'); }
    else if (m.dev) { if ($('#detail').open) $('#detail').close(); window.Dash.openDevice(m.dev); }
  });
  let pending = 0;
  const soon = () => { if (!pending) pending = setTimeout(() => { pending = 0; render(); }, 50); };
  ['dash:beskeder', 'dash:update', 'dash:tab'].forEach((n) => document.addEventListener(n, soon));
  window.addEventListener('resize', soon);
  setInterval(render, 30 * 1000);
  soon();

  /* ---------- Hvileskærm om dagen ---------- */
  const REST_KEY = 'bronimo.rest';
  const STEPS = [2, 5, 10, 15, 20, 30, 60];
  let cfg = store(REST_KEY, { on: true, min: 10 });
  if (!STEPS.includes(cfg.min)) cfg.min = 10;
  let touched = Date.now();
  const rest = $('#rest');
  function renderSettings() {
    if (!$('#restVal')) return;
    $('#restVal').textContent = `${cfg.min} min`; $('#restOn').checked = cfg.on;
  }
  function save(patch) { cfg = { ...cfg, ...patch }; localStorage.setItem(REST_KEY, JSON.stringify(cfg)); renderSettings(); }
  if ($('#restVal')) {
    const step = (n) => save({ min: STEPS[Math.max(0, Math.min(STEPS.length - 1, STEPS.indexOf(cfg.min) + n))] });
    $('#restMinus').addEventListener('click', () => step(-1));
    $('#restPlus').addEventListener('click', () => step(1));
    $('#restOn').addEventListener('change', () => save({ on: $('#restOn').checked }));
    renderSettings();
  }

  const hm = (d) => d.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
  function restHtml(now) {
    const W = window.Weather; const C = window.Calendar; const d = W && W.data;
    const rain = d && d.current && W.rainHint ? W.rainHint(d.hourly, d.current) : '';
    const wx = d && d.current ? `<div class="rs-wx"><span>${W.wmo(d.current.weather_code, d.current.is_day !== 0)[0]}</span><div><b>${Math.round(d.current.temperature_2m)}°</b><small>${esc(rain || W.wmo(d.current.weather_code, d.current.is_day !== 0)[1])}</small></div></div>` : '';
    const card = (label, main, sub, cls = '') => `<div class="rs-card ${cls}"><small>${esc(label)}</small><div>${main}</div><small>${esc(sub)}</small></div>`;
    const n = C && C.next ? C.next() : null;
    const after = n && C.upcoming(20).map((x) => x.e).find((e) => !e.allDay && e !== n.e && e.s >= n.e.s);
    let cards = n
      ? card(n.day ? 'Næste aftale · i morgen' : `Næste aftale · ${window.Dash.inText(n.mins)}`, `<i style="background:${esc(n.color)}"></i>${esc(n.e.title)}`, `kl. ${hm(n.e.s)} · ${n.e.calendar}${after ? `. Derefter ${after.title} kl. ${hm(after.s)}` : ''}`)
      : card('Næste aftale', 'Ingen lige nu', 'I dag og i morgen er fri');
    const key = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const dish = C && C.meal ? C.meal(0) : '';
    const info = dish && window.Mad ? window.Mad.info(key) : null;
    const m = info && info.name.trim().toLowerCase() === dish.trim().toLowerCase() ? info : null;
    const cook = C && C.cook ? C.cook(m && m.minutes, now) : null;
    if (dish) cards += card('Aftensmad', `${m ? `${esc(m.emoji)} ` : ''}${esc(dish)}`, cook ? cook.main : '');
    const msgs = messages();
    if (msgs.length) cards += card('Husk', `${msgs[0].icon} ${esc(msgs[0].title)}`, `${msgs[0].sub}${msgs.length > 1 ? ` · +${msgs.length - 1} mere` : ''}`, msgs[0].hot ? 'hot' : '');
    return `<div class="rs-top"><div><div class="rs-time">${esc(hm(now))}</div><div class="rs-date">${esc(cap(now.toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' })))}</div></div>${wx}</div><div class="rs-cards">${cards}</div>`;
  }
  /* ---------- Natteskærm: samme opbygning som hvileskærmen, men dæmpet ---------- */
  let nightShown = '';
  function night(now) {
    const el = $('#nightCards');
    if (!el) return; // ældre index.html i cachen
    const W = window.Weather; const C = window.Calendar; const d = W && W.data && W.data.daily;
    const card = (label, main, sub) => `<div class="rs-card"><small>${esc(label)}</small><div>${main}</div><small>${esc(sub)}</small></div>`;
    let html = '';
    // Næste aftale i dag eller i morgen
    const n = C && C.next ? C.next() : null;
    html += n ? card(n.day ? 'I morgen' : 'Næste aftale', `<i style="background:${esc(n.color)}"></i>${esc(n.e.title)}`, `kl. ${hm(n.e.s)} · ${n.e.calendar}`)
      : card('Næste aftale', 'Ingen lige nu', 'I dag og i morgen er fri');
    // Efter middag vises morgendagens vejr, efter midnat dagens
    const i = now.getHours() >= 12 ? 1 : 0;
    if (d && d.time && d.time[i] != null) {
      const [icon, text] = W.wmo(d.weather_code[i]);
      const mm = d.precipitation_sum ? d.precipitation_sum[i] : 0;
      html += card(i ? 'Vejret i morgen' : 'Vejret i dag', `${icon} ${Math.round(d.temperature_2m_min[i])}° til ${Math.round(d.temperature_2m_max[i])}°`, `${text}${mm >= 0.1 ? ` · ${mm.toLocaleString(LOCALE, { maximumFractionDigits: 1 })} mm` : ''}`);
    }
    // Står noget åbent eller tændt, inden man går i seng?
    const devs = window.Dash.shownDevices();
    if (devs) {
      const open = devs.filter((x) => valueOf(x, 'alarm_contact') === true && x.available !== false).map((x) => x.name);
      const lights = devs.filter((x) => x.class === 'light' && valueOf(x, 'onoff') === true).map((x) => x.name);
      const lit = lights.length ? `${lights.length} lys tændt` : '';
      html += open.length ? card('Huset', `${/vindue/i.test(open[0]) ? '🪟' : '🚪'} ${open.length} står åben`, `${open.slice(0, 2).join(', ')}${lit ? ` · ${lit}` : ''}`)
        : card('Huset', lit ? `💡 ${lit}` : 'Alt lukket og slukket', lit ? lights.slice(0, 3).join(', ') : 'Ingen åbne døre eller vinduer');
    }
    const waste = C && C.waste ? C.waste() : null;
    if (waste) html += card('Husk', `🗑️ ${waste.tonight ? 'Skrald ud' : 'Skrald ud nu'}`, `${waste.text} tømmes ${waste.tonight ? 'i morgen' : 'i dag'}`);
    if (html !== nightShown) { nightShown = html; el.innerHTML = html; }
  }
  window.Beskeder = { deviceMessages, messages, night };

  const busy = () => document.body.classList.contains('locked') || document.querySelector('dialog[open]') || window.Dash.tab() === 'indstillinger' || window.Dash.kept() || (window.Layout && window.Layout.busy())
    || ['#night', '#camFull', '#asstPanel', '#iconBar'].some((s) => { const el = $(s); return el && !el.hidden; });
  let shown = '';
  function tick() {
    if (!rest) return;
    const show = cfg.on && !small() && !document.hidden && Date.now() - touched >= cfg.min * 60000 && !busy();
    if (!show) { if (!rest.hidden) { rest.hidden = true; shown = ''; } return; }
    if (rest.hidden) window.Dash.showTab('hjem');
    const html = restHtml(new Date());
    if (html !== shown) { shown = html; rest.innerHTML = html; }
    rest.hidden = false;
  }
  const wake = () => { touched = Date.now(); };
  document.addEventListener('pointerdown', wake, true);
  document.addEventListener('keydown', () => { wake(); tick(); }, true);
  // Første tryk vækker kun skærmen. Den skjules først efter selve klikket, så intet bagved bliver trykket på.
  if (rest) {
    rest.addEventListener('click', (e) => { e.stopPropagation(); tick(); });
    rest.addEventListener('pointerup', () => setTimeout(tick, 400));
  }
  setInterval(tick, 1000);
})();
