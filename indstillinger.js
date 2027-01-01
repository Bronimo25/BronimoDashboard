// Siden ⚙️ Indstillinger (fanerne og temavælgeren) og højtidspynten på hele skærmen.
// Tegninger, farver og datoer ligger i hoejtider.js. Valget af tema gemmes i theme.js (window.Holiday).
(() => {
  'use strict';
  const H = window.Hoejtider, Holiday = window.Holiday;
  const $ = (s) => document.querySelector(s);
  const page = $('#settings');
  if (!page || !H || !Holiday) return; // ældre index.html i cachen
  const small = window.matchMedia('(max-width: 768px)');
  const S = () => window.BronimoSettings;

  /* ---------- Faner på siden ---------- */
  const SIDE_KEY = 'bronimo.indstillinger.side';
  const sides = [...page.querySelectorAll('#setTabs [data-side]')].map((b) => b.dataset.side);
  function showSide(side, top = true) {
    if (!sides.includes(side)) side = 'tema';
    page.dataset.side = side;
    page.querySelectorAll('#setTabs [data-side]').forEach((b) => { const on = b.dataset.side === side; b.classList.toggle('active', on); b.setAttribute('aria-selected', String(on)); });
    page.querySelectorAll('.set-grid > [data-side]').forEach((c) => c.classList.toggle('on', c.dataset.side === side));
    try { sessionStorage.setItem(SIDE_KEY, side); } catch { /* ignorer */ }
    if (top) page.querySelector('.set-scroll').scrollTop = 0;
  }
  $('#setTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-side]'); if (b) showSide(b.dataset.side); });
  let first = 'tema'; try { first = sessionStorage.getItem(SIDE_KEY) || first; } catch { /* ignorer */ }
  showSide(first, false);

  /* ---------- Temavælgeren ---------- */
  const CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 12.5l3.5 3.5L17 9" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  function themeCard(k, dark) {
    const auto = k === 'auto', t = H.T[auto ? 'standard' : k], on = Holiday.get().valg === k, p = t[dark ? 'moerk' : 'lys'];
    const text = auto ? `Skifter selv. Lige nu: ${H.T[Holiday.auto()].navn}` : H.periodeTekst(k);
    return `<button type="button" class="hj-card${on ? ' on' : ''}" data-tema="${k}" aria-pressed="${on}" style="--hb:${p.bg};--h1:${p.g1};--h2:${p.g2};--hf:${p.fill};--ho:${p.on}">
      <b>${auto ? 'Automatisk' : t.navn}</b><span>${text}</span>
      <span class="hj-figs">${auto ? '🗓️' : (t.vis || []).map((f) => H.svg(H.F[f])).join('')}</span><i class="hj-check">${CHECK}</i></button>`;
  }
  function render() {
    const dark = !!(S() && S().dark), h = Holiday.get();
    $('#hjThemes').innerHTML = ['auto', ...Object.keys(H.T)].map((k) => themeCard(k, dark)).join('');
    $('#hjPynt').checked = h.pynt; $('#hjLiv').checked = h.liv;
    const mode = S() ? S().theme : 'light';
    $('#hjMode').querySelectorAll('[data-v]').forEach((b) => { b.classList.toggle('active', b.dataset.v === mode); b.setAttribute('aria-pressed', String(b.dataset.v === mode)); });
  }
  $('#hjThemes').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tema]'); if (!b) return;
    const before = Holiday.get().valg, valg = b.dataset.tema;
    if (valg === before) return;
    Holiday.set({ valg }); render();
    if (window.BronimoSheet) window.BronimoSheet.saved(() => { Holiday.set({ valg: before }); render(); });
  });
  $('#hjMode').addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (b && S()) S().setTheme(b.dataset.v); });
  $('#hjPynt').addEventListener('change', (e) => { Holiday.set({ pynt: e.target.checked }); decorate(); });
  $('#hjLiv').addEventListener('change', (e) => { Holiday.set({ liv: e.target.checked }); decorate(); clearTimeout(quietT); deco.classList.remove('rolig'); }); // vis det med det samme
  document.addEventListener('dash:settings', render);

  /* ---------- Pynten: kæde i toppen, hat på ugedagen, figurer i bunden og drys ----------
     Det hele ligger bag kortene og kan ikke trykkes på. */
  const deco = document.createElement('div');
  deco.className = 'hj-deco'; deco.hidden = true; deco.setAttribute('aria-hidden', 'true');
  deco.innerHTML = '<div class="hj-scene"></div><div class="hj-fald"></div><div class="hj-kaede"></div>';
  document.body.prepend(deco);
  let drawn = '';
  function decorate() {
    const key = Holiday.active(), t = H.T[key], h = Holiday.get(), on = h.pynt && key !== 'standard';
    document.body.classList.toggle('hj-on', on);
    const id = on ? `${key}|${h.liv}|${window.innerWidth}` : '';
    if (id === drawn) return;
    drawn = id; deco.hidden = !on;
    deco.classList.toggle('calm', !h.liv);
    const root = document.documentElement;
    if (!on) { deco.querySelectorAll('div').forEach((d) => { d.innerHTML = ''; }); root.style.removeProperty('--hat'); return; }
    deco.querySelector('.hj-kaede').innerHTML = H.kaede(t, window.innerWidth);
    deco.querySelector('.hj-scene').innerHTML = H.scene(t);
    deco.querySelector('.hj-fald').innerHTML = h.liv ? H.fald(t, small.matches ? 8 : 16) : '';
    const [w, hh] = H.H[t.hat];
    root.style.setProperty('--hat', `url("data:image/svg+xml,${encodeURIComponent(H.svg(H.H[t.hat]).replace('<svg', `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${hh}"`))}")`);
    root.style.setProperty('--hat-w', `${(w / hh).toFixed(3)}`);
  }
  // Drysset holder pause, mens nogen bruger siden. Når noget bevæger sig bag kortene, skal Safari tegne hvert kort for sig,
  // og så blev hvert faneskift 3-4 gange langsommere.
  const QUIET_MS = 8000;
  let quietT = null;
  function quiet() {
    if (!deco.classList.contains('rolig')) deco.classList.add('rolig');
    clearTimeout(quietT); quietT = setTimeout(() => deco.classList.remove('rolig'), QUIET_MS);
  }
  ['pointerdown', 'wheel', 'keydown', 'dash:tab'].forEach((n) => document.addEventListener(n, quiet, { capture: true, passive: true }));
  window.addEventListener('bronimo:hoejtid', () => { decorate(); render(); });
  window.addEventListener('bronimo:theme', render);
  let timer; window.addEventListener('resize', () => { clearTimeout(timer); timer = setTimeout(decorate, 200); });
  // Fødselsdag i kalenderen (calendar.js) og datoskift på telefoner, der har haft siden åben siden i går
  const check = () => { const C = window.Calendar; Holiday.refresh(C && C.birthday ? C.birthday() : null); };
  document.addEventListener('dash:update', check);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
  check(); decorate(); render();
})();
