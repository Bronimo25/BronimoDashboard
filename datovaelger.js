// Stor dato- og tidsvælger i appens egen stil til alle felter med type="date" og type="time" (Runes ønske 1. jan 2027).
// Browserens egen er for lille til en finger. Telefoner og tablets har selv gode hjul, så dér bruges de stadig.
// Nye felter virker af sig selv: <input type="date"> er nok. min="…" respekteres, og data-optional giver knappen Ryd.
(() => {
  'use strict';
  const LOCALE = 'da-DK';
  const P = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${P(d.getMonth() + 1)}-${P(d.getDate())}`;
  const from = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const week = (d) => { const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7)); return Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 864e5 + 1) / 7); };
  // Seks uger fra mandag, så vinduet aldrig skifter højde, og knapperne bliver, hvor de er
  function grid(y, m) {
    const first = new Date(y, m, 1); const back = (first.getDay() + 6) % 7;
    return Array.from({ length: 42 }, (_, i) => new Date(y, m, 1 - back + i));
  }

  const SEL = 'input[type="date"], input[type="time"]';
  const dlg = document.createElement('dialog');
  dlg.className = 'dp'; dlg.setAttribute('aria-label', 'Vælg dato');
  document.body.appendChild(dlg);
  let S = null; // { input, id, kind, y, m, months, value }

  function open(input) {
    const kind = input.type; const v = input.value;
    const d = kind === 'date' && v ? from(v) : new Date();
    S = { input, kind, value: v, y: d.getFullYear(), m: d.getMonth(), months: false };
    draw(); dlg.showModal();
    const on = dlg.querySelector('.on, .now'); if (on) on.focus({ preventScroll: true });
  }
  const btn = (attr, label, cls = '', off = false) => `<button type="button" ${attr}${cls ? ` class="${cls}"` : ''}${off ? ' disabled' : ''}>${label}</button>`;
  function draw() {
    const { input, kind } = S; const now = new Date(); const today = ymd(now);
    const clear = (kind === 'time' || 'optional' in input.dataset) && S.value ? btn('data-clear', 'Ryd', 'pill-btn') : '';
    const foot = (left) => `<div class="dp-foot">${left}${clear}${btn('data-close', 'Luk', 'pill-btn dp-close')}</div>`;
    if (kind === 'time') {
      const [h, m] = (S.value || ':').split(':'); const cells = (n, step, k, cur) => Array.from({ length: n }, (_, i) => P(i * step)).map((x) => btn(`data-${k}="${x}"`, x, x === cur ? 'on' : '')).join('');
      dlg.innerHTML = `<div class="dp-head"><b>${S.value ? S.value.replace(':', '.') : 'Vælg tid'}</b></div>
        <div class="dp-lbl">Time</div><div class="dp-time">${cells(24, 1, 'h', h)}</div><div class="dp-lbl">Minut</div><div class="dp-time">${cells(12, 5, 'min', m)}</div>${foot('')}`;
      return;
    }
    const min = input.min || ''; const max = input.max || '9999';
    const off = (k) => k < min || k > max;
    const title = S.months ? S.y : cap(new Date(S.y, S.m, 1).toLocaleDateString(LOCALE, { month: 'long', year: 'numeric' }));
    const head = `<div class="dp-head">${btn('data-step="-1" aria-label="Forrige"', '‹', 'dp-nav')}${btn(`data-months aria-expanded="${S.months}"`, `${title} <small>${S.months ? '▴' : '▾'}</small>`, 'dp-title')}${btn('data-step="1" aria-label="Næste"', '›', 'dp-nav')}</div>`;
    let body;
    if (S.months) {
      body = `<div class="dp-months">${Array.from({ length: 12 }, (_, i) => btn(`data-month="${i}"`, cap(new Date(S.y, i, 1).toLocaleDateString(LOCALE, { month: 'long' })), S.value.startsWith(`${S.y}-${P(i + 1)}`) ? 'on' : S.y === now.getFullYear() && i === now.getMonth() ? 'now' : '')).join('')}</div>`;
    } else {
      const days = grid(S.y, S.m);
      body = `<div class="dp-grid"><span></span>${['Man', 'Tir', 'Ons', 'Tor', 'Fre', 'Lør', 'Søn'].map((n) => `<span class="dp-wd">${n}</span>`).join('')}${days.map((d, i) => {
        const k = ymd(d); const cls = [k === S.value ? 'on' : '', k === today ? 'now' : '', d.getMonth() !== S.m ? 'out' : '', i % 7 > 4 ? 'we' : ''].filter(Boolean).join(' ');
        return `${i % 7 ? '' : `<span class="dp-wk">${week(d)}</span>`}${btn(`data-day="${k}" aria-label="${d.toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' })}"`, d.getDate(), cls, off(k))}`;
      }).join('')}</div>`;
    }
    const quick = (n, l) => { const k = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n)); return btn(`data-day="${k}"`, l, 'pill-btn', off(k)); };
    dlg.innerHTML = head + body + foot(quick(0, 'I dag') + quick(1, 'I morgen'));
  }
  function pick(v, done = true) {
    S.value = v;
    // Er siden tegnet om imens, findes feltet igen på sit id
    const el = S.input.isConnected ? S.input : document.getElementById(S.input.id) || S.input;
    if (done) dlg.close(); else draw();
    if (el.value === v) return;
    el.value = v;
    el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) { dlg.close(); return; }
    const b = e.target.closest('button'); if (!b) return;
    const x = b.dataset;
    if (x.day) pick(x.day);
    else if ('clear' in x) pick('');
    else if ('close' in x) dlg.close();
    else if (x.step) { const n = Number(x.step); const d = S.months ? new Date(S.y + n, S.m, 1) : new Date(S.y, S.m + n, 1); S.y = d.getFullYear(); S.m = d.getMonth(); draw(); }
    else if ('months' in x) { S.months = !S.months; draw(); }
    else if (x.month) { S.m = Number(x.month); S.months = false; draw(); }
    else if (x.h) pick(`${x.h}:${(S.value || ':00').split(':')[1] || '00'}`, false);
    else if (x.min) pick(`${(S.value || '12').split(':')[0]}:${x.min}`);
  });

  // Alle dato- og tidsfelter på siden, også dem der først tegnes senere. Et tryk på feltets label tæller med.
  const field = (t) => { if (!t.closest || (window.KB && window.KB.native())) return null; const l = t.closest('label'); const i = t.matches(SEL) ? t : l && l.querySelector(SEL); return i && !i.disabled && !i.readOnly ? i : null; };
  document.addEventListener('click', (e) => {
    const i = field(e.target); if (!i) return;
    e.preventDefault(); e.stopPropagation(); open(i);
  }, true);
  document.addEventListener('keydown', (e) => {
    if ((e.key !== 'Enter' && e.key !== ' ' && e.key !== 'F4') || !e.target.matches || !e.target.matches(SEL)) return;
    const i = field(e.target); if (i) { e.preventDefault(); open(i); }
  }, true);
  window.DatePicker = { open, grid, week };
})();
