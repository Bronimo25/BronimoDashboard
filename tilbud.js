// Tilbud fra prej.dk. Edge-funktionen "tilbud" henter dagens tilbud én gang i døgnet til
// tabellen tilbud_offers (fælles for dashboard og indkøbsapp). Her læses de, matches mod varer
// og vises i indstillinger. Matchreglen er den samme som i SQL-funktionen tilbud_match.
(() => {
  'use strict';
  const { LOCALE, $, esc } = window.Dash;
  let offers = [];
  let meta = null;
  let hasKey = null;
  const subs = [];
  const sb = () => window.sb;

  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9æøåäöé]/g, '');
  const today = () => new Date().toLocaleDateString('sv-SE');
  const kr = (ore) => (ore == null ? '' : `${(ore / 100).toLocaleString(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} kr`);
  const until = (d) => (d ? new Date(`${d}T12:00`).toLocaleDateString(LOCALE, { weekday: 'short', day: 'numeric', month: 'short' }) : '');
  const reCache = new Map();
  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // Varenavn på mindst 3 tegn. 4+ tegn må stå inde i et ord ("mælk" i "letmælk"),
  // 3 tegn skal stå i starten af et ord ("ost" matcher ikke "leverpostej").
  function matches(item, offer) {
    const q = String(item || '').trim().toLowerCase();
    if (q.length < 3) return false;
    const text = `${offer.name} ${offer.brand || ''}`.toLowerCase();
    if (q.length >= 4) return text.includes(q);
    let re = reCache.get(q);
    if (!re) { re = new RegExp(`(^|[^a-zæøåäöé0-9])${escRe(q)}`); reCache.set(q, re); }
    return re.test(text);
  }

  // Butik på indkøbslisten -> kæde hos prej.dk (fx "SuperBrugsen" -> superbrugsen)
  function chainFor(store) {
    if (!store) return null;
    const n = norm(store);
    const o = offers.find((x) => norm(x.chain_slug) === n || norm(x.chain_name) === n);
    return o ? o.chain_slug : null;
  }

  // Tilbud til en vare: kædens egne først (hvis varen har en butik), derefter billigste.
  function match(item, store = null, limit = 3) {
    const chain = chainFor(store);
    return offers.filter((o) => matches(item, o))
      .sort((a, b) => ((b.chain_slug === chain) - (a.chain_slug === chain)) || ((a.price ?? 1e9) - (b.price ?? 1e9)))
      .slice(0, limit);
  }

  const label = (o) => `${kr(o.price)} · ${o.chain_name}${o.offer_ends ? ` · til ${until(o.offer_ends)}` : ''}`;

  function offerRow(o) {
    const before = o.normal_price && o.normal_price > o.price ? ` <s>${esc(kr(o.normal_price))}</s>` : '';
    return `<div class="offer-row"><div><b>${esc(o.name)}</b>${o.brand ? ` <span class="hint">${esc(o.brand)}</span>` : ''}
      <div class="hint">${esc(o.chain_name)}${o.unit_price_label ? ` · ${esc(o.unit_price_label)}` : ''}${o.offer_ends ? ` · til ${esc(until(o.offer_ends))}` : ''}</div></div>
      <div class="offer-price">${esc(kr(o.price))}${before}${o.discount_pct ? `<span class="offer-pct">−${esc(o.discount_pct)}%</span>` : ''}</div></div>`;
  }

  function detail(item, store) {
    const list = match(item, store, 30);
    window.Dash.detail(`🏷️ Tilbud på ${esc(item)}`, list.length ? list.map(offerRow).join('') : '<div class="cal-empty">Ingen tilbud lige nu.</div>');
  }

  async function load() {
    const all = [];
    for (let from = 0; from < 10000; from += 1000) {
      const { data, error } = await sb().from('tilbud_current')
        .select('id,chain_slug,chain_name,name,brand,price,normal_price,discount_pct,unit_price_label,offer_starts,offer_ends')
        .order('id').range(from, from + 999);
      if (error) return;
      all.push(...data);
      if (data.length < 1000) break;
    }
    offers = all;
    subs.forEach((fn) => fn());
  }

  async function loadMeta() {
    const { data } = await sb().from('tilbud_meta').select('chains,chain_list,fetched_at,calls_day,calls_used,last_error').eq('id', 1).maybeSingle();
    meta = data || null;
    renderSettings();
  }

  async function call(opts = {}) {
    const { data, error } = await sb().functions.invoke(opts.path || 'tilbud', opts.body ? { method: 'POST', body: opts.body } : { method: 'GET' });
    if (error) {
      let m = 'Tilbudsfunktionen svarer ikke';
      try { const j = await error.context.json(); if (j.error) m = j.error; } catch { /* ignorer */ }
      throw new Error(m);
    }
    return data;
  }

  // Funktionen henter selv kun én gang i døgnet, så det er billigt at spørge jævnligt.
  async function tick() {
    if (!hasKey) return;
    try { await call(); } catch { /* status vises fra tilbud_meta */ }
  }

  /* ---------- Indstillinger ---------- */
  const msg = (t, kind = '') => { const m = $('#prejMsg'); m.textContent = t || ''; m.className = `settings-status ${kind}`; };

  function renderSettings() {
    if (hasKey === null) return;
    if (!hasKey) { msg('Ingen nøgle endnu. Indsæt nøglen fra prej.dk og tryk Gem.'); $('#prejChainsWrap').hidden = true; return; }
    const used = meta && meta.calls_day === today() ? meta.calls_used : 0;
    if (meta && meta.last_error) msg(`Fejl: ${meta.last_error}`, 'err');
    else if (meta && meta.fetched_at) {
      const t = new Date(meta.fetched_at).toLocaleString(LOCALE, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
      msg(`✓ ${offers.length} tilbud, hentet ${t}. Brugt ${used} af 25 kald i dag.`, 'ok');
    } else msg('Nøglen er gemt. Tilbud hentes …', 'ok');
    const list = (meta && meta.chain_list) || [];
    $('#prejChainsWrap').hidden = !list.length;
    const sel = new Set((meta && meta.chains) || []);
    const count = (slug) => offers.filter((o) => o.chain_slug === slug).length;
    $('#prejChains').innerHTML = list.slice().sort((a, b) => a.name.localeCompare(b.name, LOCALE)).map((c) => `<label class="pick">
      <input type="checkbox" value="${esc(c.slug)}"${sel.has(c.slug) ? ' checked' : ''}>
      <span>${esc(c.name)}${count(c.slug) ? ` <span class="hint">(${count(c.slug)})</span>` : ''}</span></label>`).join('');
  }

  async function keyStatus() {
    const { data, error } = await sb().rpc('prej_key_status');
    hasKey = !error && data === true;
    renderSettings();
  }

  $('#prejSave').addEventListener('click', async () => {
    const v = $('#prejKey').value.trim();
    if (!v) { msg('Indsæt nøglen først.', 'err'); return; }
    msg('Gemmer …');
    const { error } = await sb().rpc('prej_set_key', { p_key: v });
    $('#prejKey').value = '';
    if (error) { msg('Kunne ikke gemme nøglen.', 'err'); return; }
    hasKey = true;
    msg('Nøglen er gemt. Henter tilbud …', 'ok');
    try {
      const r = await call({ path: 'tilbud?force=1' });
      if (r.error) msg(`Fejl: ${r.error}`, 'err');
      await call({ path: 'tilbud?action=chains' }).catch(() => {});
    } catch (e) { msg(e.message, 'err'); }
    await Promise.all([load(), loadMeta()]);
  });

  $('#prejFetch').addEventListener('click', async () => {
    if (!hasKey) { msg('Gem en nøgle først.', 'err'); return; }
    msg('Henter tilbud …');
    try { const r = await call({ path: 'tilbud?force=1' }); if (r.error) msg(`Fejl: ${r.error}`, 'err'); } catch (e) { msg(e.message, 'err'); }
    await Promise.all([load(), loadMeta()]);
  });

  $('#prejClear').addEventListener('click', async () => {
    const { error } = await sb().rpc('prej_set_key', { p_key: '' });
    if (error) { msg('Kunne ikke fjerne nøglen.', 'err'); return; }
    hasKey = false; renderSettings();
  });

  $('#prejChains').addEventListener('change', (e) => {
    const boxes = [...$('#prejChains').querySelectorAll('input:checked')];
    if (boxes.length > 6) { e.target.checked = false; msg('Højst 6 kæder.', 'err'); }
  });

  $('#prejChainsSave').addEventListener('click', async () => {
    const chains = [...$('#prejChains').querySelectorAll('input:checked')].map((i) => i.value);
    if (!chains.length) { msg('Vælg mindst én kæde.', 'err'); return; }
    msg('Gemmer og henter tilbud …');
    try { const r = await call({ body: { action: 'chains', chains } }); if (r.error) msg(`Fejl: ${r.error}`, 'err'); } catch (e) { msg(e.message, 'err'); }
    await Promise.all([load(), loadMeta()]);
  });

  $('#settingsBtn').addEventListener('click', () => { if (window.sb) { keyStatus(); loadMeta(); } });

  window.Tilbud = {
    get offers() { return offers; }, match, matches, chainFor, label, detail, offerRow, kr, until,
    onUpdate(fn) { subs.push(fn); },
  };

  window.Auth.onReady(async () => {
    await keyStatus();
    await tick();
    await Promise.all([load(), loadMeta()]);
    let t = null;
    const later = () => { clearTimeout(t); t = setTimeout(() => { load(); loadMeta(); }, 3000); };
    sb().channel('dashboard-tilbud')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tilbud_offers' }, later)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tilbud_meta' }, later)
      .subscribe();
    setInterval(tick, 60 * 60 * 1000);
  });
})();
