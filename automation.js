// Underfanen "🔁 Automation" på Smarthome (Runes ønske 27. dec): regler, der styrer enheder i Homey.
// Selve styringen kører hvert minut i Supabase-funktionen "automation". Her vises og ændres reglerne (tabel automations).
// En ny slags automation får sin egen funktion i KINDS og en gren i edge-funktionen.
(() => {
  'use strict';
  const { $, esc, LOCALE } = window.Dash;
  const pane = $('#automationPane');
  if (!pane) return; // ældre index.html i cachen

  let rows = null; // null = ikke hentet
  let logs = {};   // id -> seneste skift
  let error = '';
  let shown = false;
  let ready = false; // logget ind

  const DAYS = ['M', 'T', 'O', 'T', 'F', 'L', 'S'];
  const DAY_NAMES = ['mandag', 'tirsdag', 'onsdag', 'torsdag', 'fredag', 'lørdag', 'søndag'];
  const QUARTERS = Array.from({ length: 96 }, (_, i) => `${String(Math.floor(i / 4)).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}`);
  const TEMP = { min: 30, max: 90 };
  const STALE_MS = 5 * 60000; // så længe uden en kørsel er noget galt
  const deg = (n) => `${Number(n).toLocaleString(LOCALE, { maximumFractionDigits: 1 })}°`;
  const clock = (t) => new Date(t).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
  const when = (t) => (new Date(t).toDateString() === new Date().toDateString() ? clock(t) : `${new Date(t).toLocaleDateString(LOCALE, { weekday: 'short', day: 'numeric', month: 'short' })} ${clock(t)}`);
  const device = (id) => (window.Dash.homeyDevices ? window.Dash.homeyDevices() || {} : {})[id] || null;
  const capVal = (d, k) => (d && d.capabilitiesObj && d.capabilitiesObj[k] ? d.capabilitiesObj[k].value : null);

  const timeSel = (v, key, label) => `<select data-au="${key}" aria-label="${label}">${(QUARTERS.includes(v) ? QUARTERS : [v, ...QUARTERS]).map((q) => `<option${q === v ? ' selected' : ''}>${q}</option>`).join('')}</select>`;
  const toggle = (key, on, label) => `<label class="hps-sw"><input type="checkbox" data-au="${key}" aria-label="${esc(label)}"${on ? ' checked' : ''}><i></i></label>`;
  const stepper = (key, v, label) => `<div class="hps-tgt"><button type="button" data-au="${key}" data-step="-1" aria-label="${label}: lavere">−</button><b>${deg(v)}</b><button type="button" data-au="${key}" data-step="1" aria-label="${label}: højere">+</button></div>`;

  /* ---------- Blæser: tidsrum + temperatur ---------- */
  const LOG_REASON = { temp: 'for varm', span: 'tidsrum', notemp: 'ingen temperatur', none: 'uden for tidsrum' };
  function fanStatus(a, on) {
    const s = a.state || {};
    if (!a.enabled) return ['off', 'Slået fra', 'Blæseren styres ikke herfra.'];
    if (s.error) return ['bad', 'Kan ikke styre blæseren', `${s.error}. Prøver igen hvert minut.`];
    if (!s.at) return ['off', 'Venter på første kørsel', 'Det tager højst et minut.'];
    if (Date.now() - new Date(s.at).getTime() > STALE_MS) return ['bad', 'Automationen kører ikke', `Sidst kørt ${when(s.at)}.`];
    if (on != null && on !== s.want) return ['idle', on ? 'Tændt manuelt' : 'Slukket manuelt', 'Gælder, til reglen skifter næste gang.'];
    if (s.reason === 'temp') return ['hot', 'Kører, fordi der er varmt', `Stopper tidligst ved ${deg(a.config.temp_off)}.`];
    if (s.reason === 'span') return ['on', 'Kører i tidsrummet', `Kører altid ved ${deg(a.config.temp_on)} eller mere.`];
    if (s.reason === 'notemp') return ['bad', 'Kører for en sikkerheds skyld', 'Der kommer ingen temperatur fra UniFi.'];
    return ['idle', 'Holder pause', `Starter ved ${deg(a.config.temp_on)}, eller når et tidsrum begynder.`];
  }
  function fanHtml(a) {
    const c = a.config; const s = a.state || {};
    const d = device(a.device_id); const live = capVal(d, 'onoff'); const w = capVal(d, 'measure_power');
    const on = live != null ? live : s.on ?? null;
    const [cls, title, sub] = fanStatus(a, on);
    const hasTemp = a.enabled && s.temp != null && s.fresh;
    const spans = c.spans.map((r, i) => `<div class="hps-row" data-span="${i}">
        <div class="hps-days">${DAYS.map((t, n) => `<button type="button" class="${r.days.includes(n + 1) ? 'on' : ''}" data-au="day" data-day="${n + 1}" aria-label="${DAY_NAMES[n]}" aria-pressed="${r.days.includes(n + 1)}">${t}</button>`).join('')}</div>
        <div class="hps-time">${timeSel(r.from, 'from', 'Fra kl.')}<span>–</span>${timeSel(r.to, 'to', 'Til kl.')}</div>
        <button type="button" class="hps-del" data-au="del" aria-label="Fjern tidsrum">✕</button>
      </div>`).join('');
    const log = (logs[a.id] || []).map((l) => `<li><time>${esc(when(l.at))}</time><b>${l.turned_on ? 'Tændt' : 'Slukket'}</b><span>${esc(LOG_REASON[l.reason] || l.reason)}${l.temp != null ? ` · ${deg(l.temp)}` : ''}</span></li>`).join('');
    return `<section class="ins-tile au-card" data-auto="${esc(a.id)}">
      <div class="ins-head"><h3>🌀 ${esc(a.name)}</h3>${toggle('enabled', a.enabled, `${a.name} til eller fra`)}</div>
      <div class="au-now au-${cls}">
        <div><b>${esc(title)}</b><small>${esc(sub)}</small></div>
        <div class="au-temp"><b>${hasTemp ? deg(s.temp) : '–'}</b><small>UniFi CPU</small></div>
        ${w != null ? `<div class="au-temp"><b>${Number(w).toLocaleString(LOCALE, { maximumFractionDigits: 1 })} W</b><small>Blæser</small></div>` : ''}
      </div>
      <div class="au-sec"><h4>Kør i disse tidsrum</h4>
        ${spans || '<div class="hint">Ingen tidsrum. Blæseren kører kun, når der er for varmt.</div>'}
        <button type="button" class="hps-add" data-au="add">＋ Tilføj tidsrum</button></div>
      <div class="au-sec"><h4>Kør altid, når der er varmt</h4>
        <div class="hps-row au-row"><span>Start ved</span>${stepper('temp_on', c.temp_on, 'Start ved')}</div>
        <div class="hps-row au-row"><span>Stop igen ved</span>${stepper('temp_off', c.temp_off, 'Stop igen ved')}</div>
        <div class="hps-row au-row"><span>Kør også, hvis temperaturen mangler</span>${toggle('run_without_temp', c.run_without_temp, 'Kør også, hvis temperaturen mangler')}</div></div>
      <div class="au-sec"><h4>Seneste skift</h4>${log ? `<ul class="au-log">${log}</ul>` : '<div class="hint">Ingen skift endnu.</div>'}</div>
    </section>`;
  }
  const KINDS = { fan: fanHtml };

  function render() {
    if (!shown) return;
    if (pane.contains(document.activeElement) && document.activeElement.tagName === 'SELECT') return; // man er ved at vælge et tidspunkt
    if (rows == null) { pane.innerHTML = `<div class="cal-empty">${esc(error || 'Henter…')}</div>`; return; }
    pane.innerHTML = `${error ? `<div class="settings-status err">${esc(error)}</div>` : ''}<div class="ins-grid">${rows.filter((a) => KINDS[a.kind]).map((a) => KINDS[a.kind](a)).join('') || '<div class="cal-empty">Ingen automationer endnu.</div>'}</div>`;
  }

  /* ---------- Hent og gem ---------- */
  const saving = new Map(); // id -> { timer, before } mens en ændring venter på at blive gemt
  async function load() {
    if (!ready) return; // hentes, når loginet er bekræftet
    const [a, l] = await Promise.all([
      window.sb.from('automations').select('*').order('position').order('created_at'),
      window.sb.from('automation_log').select('*').order('at', { ascending: false }).limit(30),
    ]);
    if (a.error) error = 'Kunne ikke hente automationerne.';
    else {
      error = '';
      // En ændring, der ikke er gemt endnu, må ikke forsvinde, fordi der kom nyt fra serveren
      rows = (a.data || []).map((r) => { const old = saving.has(r.id) && rows && rows.find((x) => x.id === r.id); return old ? { ...r, enabled: old.enabled, config: old.config } : r; });
      logs = {};
      (l.data || []).forEach((x) => { const list = (logs[x.automation_id] = logs[x.automation_id] || []); if (list.length < 6) list.push(x); });
    }
    render();
  }
  async function store(id, value) {
    const { error: e } = await window.sb.from('automations').update(value).eq('id', id);
    if (e) throw e;
    // Kør reglen nu. Går det galt, tager den automatiske kørsel over inden for et minut.
    await window.sb.functions.invoke('automation', { method: 'POST', body: {} }).catch(() => {});
    await load();
  }
  const snap = (a) => ({ enabled: a.enabled, config: JSON.parse(JSON.stringify(a.config)) });
  function change(a, fn) {
    const p = saving.get(a.id) || { before: snap(a) };
    fn(a); render();
    clearTimeout(p.timer);
    p.timer = setTimeout(async () => { // flere hurtige tryk på + og − gemmes samlet
      saving.delete(a.id);
      try {
        await store(a.id, snap(a));
        if (window.BronimoSheet) window.BronimoSheet.saved(() => store(a.id, p.before), 'Gemt ✓');
      } catch { await load(); error = 'Kunne ikke gemme ændringen. Prøv igen.'; render(); }
    }, 900);
    saving.set(a.id, p);
  }

  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  function apply(el, a) {
    const k = el.dataset.au; const c = a.config;
    const box = el.closest('[data-span]'); const i = box ? Number(box.dataset.span) : -1;
    if (k === 'enabled') return change(a, () => { a.enabled = el.checked; });
    if (k === 'run_without_temp') return change(a, () => { c.run_without_temp = el.checked; });
    if (k === 'from' || k === 'to') { const v = el.value; el.blur(); return change(a, () => { c.spans[i][k] = v; }); }
    if (k === 'day') { const n = Number(el.dataset.day); return change(a, () => { const s = c.spans[i]; s.days = s.days.includes(n) ? s.days.filter((x) => x !== n) : [...s.days, n].sort(); }); }
    if (k === 'del') return change(a, () => { c.spans.splice(i, 1); });
    if (k === 'add') return change(a, () => { c.spans.push({ days: [1, 2, 3, 4, 5, 6, 7], from: '06:00', to: '19:00' }); });
    // Mindst 2° mellem start og stop, så blæseren ikke tænder og slukker hele tiden
    if (k === 'temp_on') return change(a, () => { c.temp_on = clamp(c.temp_on + Number(el.dataset.step), TEMP.min + 2, TEMP.max); c.temp_off = Math.min(c.temp_off, c.temp_on - 2); });
    if (k === 'temp_off') return change(a, () => { c.temp_off = clamp(c.temp_off + Number(el.dataset.step), TEMP.min, c.temp_on - 2); });
  }
  const find = (el) => { const card = el.closest('[data-auto]'); return card && rows && rows.find((r) => r.id === card.dataset.auto); };
  pane.addEventListener('click', (e) => { const el = e.target.closest('button[data-au]'); const a = el && find(el); if (a) apply(el, a); });
  pane.addEventListener('change', (e) => { const el = e.target.closest('input[data-au], select[data-au]'); const a = el && find(el); if (a) apply(el, a); });

  window.Auth.onReady(() => {
    ready = true;
    if (shown) load();
    window.sb.channel('automations').on('postgres_changes', { event: '*', schema: 'public', table: 'automations' }, () => { if (shown && !document.hidden) load(); }).subscribe();
  });
  window.Automation = {
    show() { shown = true; render(); load(); },
    hide() { shown = false; },
    status: fanStatus,
  };
  window.addEventListener('homey-updated', render);
  document.addEventListener('visibilitychange', () => { if (shown && !document.hidden) load(); });
  setInterval(render, 60000); // så "kører ikke" også vises, når der ikke kommer noget nyt
})();
