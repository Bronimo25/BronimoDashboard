// 🎙️ Stemmeassistent: tal med en AI-"person" på dashboardet.
// Lyden går kun til OpenAI, mens en samtale er i gang (efter tryk på knappen eller vækkeordet på Pi'en).
// Supabase-funktionen "assistent" laver en kortlivet nøgle; selve samtalen kører over WebRTC direkte
// mellem browseren og OpenAI's Realtime API. Værktøjerne køres her i browseren med dashboardets egne adgange.
// Følsomme handlinger (lås, alarm, porte, flows, bilens opladning) skal bekræftes på skærmen.
(() => {
  'use strict';
  const { $, esc, LOCALE } = window.Dash;
  const KEY = 'bronimo.assistant';
  const WAKE_URL = 'http://localhost:8767';
  const IDLE_MS = 20 * 1000; // samtalen lukkes efter 20 sek. stilhed
  const MAX_MS = 5 * 60 * 1000; // og senest efter 5 min.
  // Priser i USD pr. 1 mio. tokens (gpt-realtime-2.1-mini, dec. 2026) og kurs. Bruges kun til overslaget under ⚙️.
  const PRICE = { text_in: 0.6, text_cached: 0.06, audio_in: 10, audio_cached: 0.3, text_out: 2.4, audio_out: 20 };
  const USD_DKK = 6.5;

  const defaults = { on: false, wake: false, name: 'Bronimo', voice: 'marin' };
  let cfg = { ...defaults };
  try { cfg = { ...defaults, ...JSON.parse(localStorage.getItem(KEY)) }; } catch { /* standard */ }
  const saveCfg = () => localStorage.setItem(KEY, JSON.stringify(cfg));
  const ON_PI = /Linux (aarch64|armv)/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent);
  const sb = () => window.sb;

  /* ---------- Værktøjer ---------- */
  const fn = (name, description, properties = {}, required = []) =>
    ({ type: 'function', name, description, parameters: { type: 'object', properties, required, additionalProperties: false } });
  const S = (description) => ({ type: 'string', description });
  const N = (description) => ({ type: 'number', description });
  const B = (description) => ({ type: 'boolean', description });

  const TOOLS = [
    fn('homey_enheder', 'Find smart home-enheder i Homey med navn, rum og nuværende værdier (tændt, lysstyrke, temperatur, strøm, lås osv.).',
      { soeg: S('Tekst at søge efter i enhedens navn, rum eller type, fx "køkken", "lys", "termostat". Tom = alle.') }),
    fn('homey_styr', 'Sæt en værdi på en eller flere Homey-enheder, fx tænd/sluk (onoff true/false), dæmp (dim 0-1), termostat (target_temperature i °C). Brug id fra homey_enheder.',
      { enheder: { type: 'array', items: { type: 'string' }, description: 'Enhedernes id' }, egenskab: S('Homey-capability, fx onoff, dim, target_temperature, locked'), vaerdi: { type: ['boolean', 'number', 'string'], description: 'Ny værdi' } },
      ['enheder', 'egenskab', 'vaerdi']),
    fn('homey_flows', 'Find flows i Homey (navn og id).', { soeg: S('Tekst at søge efter i flowets navn. Tom = alle.') }),
    fn('homey_start_flow', 'Start et flow i Homey. Kræver bekræftelse på skærmen.', { id: S('Flowets id fra homey_flows') }, ['id']),
    fn('kalender', 'Familiens kalenderaftaler (iCloud). Madplan og affald er ikke med.', { dage: N('Antal dage frem fra i dag, 1-31. Standard 7.') }),
    fn('kalender_opret', 'Opret en aftale i en af familiens iCloud-kalendere. Kræver bekræftelse på skærmen. Spørg hvilken kalender, hvis det er uklart.',
      { kalender: S('Kalenderens navn, som det står i kalender-værktøjets "kalendere"'), titel: S('Aftalens titel'),
        start: S('Start i dansk tid: "ÅÅÅÅ-MM-DDTTT:MM", eller "ÅÅÅÅ-MM-DD" for heldag'), slut: S('Slut i samme format (valgfri; standard 1 time)'),
        hele_dagen: B('true for heldagsaftale'), sted: S('Sted (valgfri)') }, ['kalender', 'titel', 'start']),
    fn('kalender_ret', 'Ret en enkeltstående aftale (titel, tid eller sted). Kræver bekræftelse på skærmen. Gentagne aftaler kan ikke rettes. Brug uid fra kalender-værktøjet; angiv kun det, der skal ændres. Flyttes starttiden, bevares varigheden.',
      { kalender: S('Kalenderens navn'), uid: S('Aftalens uid'), titel: S('Ny titel'), start: S('Ny start, samme format som ved opret'), slut: S('Ny slut'), hele_dagen: B('Heldagsaftale'), sted: S('Nyt sted') }, ['kalender', 'uid']),
    fn('kalender_slet', 'Slet en enkeltstående aftale. Kræver bekræftelse på skærmen. Gentagne aftaler kan ikke slettes.', { kalender: S('Kalenderens navn'), uid: S('Aftalens uid') }, ['kalender', 'uid']),
    fn('madplan', 'Madplanen: hvilken ret der er planlagt hver dag.', { dage: N('Antal dage frem fra i dag, 1-31. Standard 7.') }),
    fn('madplan_saet', 'Sæt dagens ret på madplanen for en dato (erstatter en ret, der allerede står der). Kræver bekræftelse på skærmen.',
      { dato: S('Dato "ÅÅÅÅ-MM-DD"'), ret: S('Rettens navn, fx "Tacos"') }, ['dato', 'ret']),
    fn('affald', 'Hvornår skraldespandene tømmes næste gang.'),
    fn('indkoeb_liste', 'Varerne på indkøbslisten, der ikke er købt endnu.'),
    fn('indkoeb_tilfoej', 'Tilføj en vare til indkøbslisten.', { vare: S('Varens navn, fx "Mælk"'), antal: N('Antal, hvis det er sagt') }, ['vare']),
    fn('strompris', 'Strømprisen i kr. pr. kWh inkl. afgifter for de næste timer og de billigste timer. Morgendagens priser kommer ca. kl. 13.',
      { timer: N('Antal timer frem, 1-36. Standard 12.') }),
    fn('vejr', 'Vejret nu og de næste dage for husets by.'),
    fn('bil_status', 'Status for familiens bil (Xpeng G9): batteri, rækkevidde, opladning, ladegrænse.'),
    fn('bil_opladning', 'Start eller stop opladning af bilen. Kræver bekræftelse på skærmen.', { start: B('true = start, false = stop') }, ['start']),
    fn('husk', 'Gem noget varigt, som du skal huske til senere samtaler, fx "Williams fodbold er tirsdag kl. 17".', { tekst: S('Det der skal huskes, som en kort sætning') }, ['tekst']),
    fn('glem', 'Slet noget fra hukommelsen.', { id: S('Id fra listen over ting du husker') }, ['id']),
    fn('afslut_samtale', 'Afslut samtalen og stop med at lytte.'),
  ];

  const homeyCfg = () => (window.Homey ? window.Homey.load() : {});
  const needHomey = () => { const c = homeyCfg(); if (!c.token) throw new Error('Homey er ikke sat op på denne skærm.'); return c; };
  const VAL_KEYS = /^(onoff|dim|target_temperature|measure_\w+|meter_power|locked|alarm_\w+|windowcoverings_\w+|volume_set|homealarm_state|garagedoor_closed|thermostat_mode)$/;
  const SENSITIVE_CAPS = new Set(['locked', 'homealarm_state', 'garagedoor_closed']);
  const SENSITIVE_CLASS = new Set(['lock', 'garagedoor', 'homealarm']);

  let homeyCache = null;
  async function homey() {
    if (homeyCache && Date.now() - homeyCache.at < 15000) return homeyCache;
    const c = needHomey();
    const [devices, zones] = await Promise.all([window.Homey.getDevices(c), window.Homey.getZones(c)]);
    homeyCache = { at: Date.now(), devices: Object.values(devices || {}), zones: zones || {} };
    return homeyCache;
  }
  const zoneName = (h, d) => ((h.zones[d.zone] || {}).name || '');

  let calendarNames = [];
  async function calendarEvents(days) {
    const n = Math.max(1, Math.min(31, Math.round(days || 7)));
    const { data, error } = await sb().functions.invoke(`kalender?days=${n}`, { method: 'GET' });
    if (error) throw new Error('Kalenderen svarer ikke.');
    if (!data.configured) throw new Error('Kalenderen er ikke sat op.');
    calendarNames = (data.calendars || []).map((c) => c.name).filter((n) => !/tømning|skrald|affald/i.test(n) && n.trim().toLowerCase() !== 'madplan');
    return data.events || [];
  }
  // "2026-12-12T16:00" i dansk tid
  const localIso = (d) => d.toLocaleString('sv-SE', { timeZone: 'Europe/Copenhagen' }).slice(0, 16).replace(' ', 'T');
  const fmtEvent = (e) => {
    const extra = { uid: e.uid, kan_rettes: e.uid && !e.recurring ? true : undefined, sted: e.location || undefined };
    if (e.allDay) return { start: e.start, hele_dagen: true, titel: e.title, kalender: e.calendar, ...extra };
    const s = new Date(e.start), en = new Date(e.end);
    return { dag: s.toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' }), start: localIso(s), slut: localIso(en), titel: e.title, kalender: e.calendar, ...extra };
  };
  // Pæn tekst til bekræftelsen: "tirsdag 15. dec. kl. 08.30–09.15" / "mandag 14. dec. (hele dagen)"
  function whenText(start, end, allDay) {
    if (allDay || /^\d{4}-\d{2}-\d{2}$/.test(start || '')) {
      const d = new Date(`${start}T12:00`);
      return `${d.toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'short' })} (hele dagen)`;
    }
    const s = new Date(start);
    let t = `${s.toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'short' })} kl. ${s.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' })}`;
    if (end) t += `–${new Date(end).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' })}`;
    return t;
  }
  async function calWrite(body) {
    const { data, error } = await sb().functions.invoke('kalender', { method: 'POST', body });
    if (error) {
      let m = 'Kalenderen svarer ikke.';
      try { const j = await error.context.json(); if (j.error) m = j.error; } catch { /* ignorer */ }
      throw new Error(m);
    }
    if (window.Calendar && window.Calendar.reload) setTimeout(() => window.Calendar.reload(), 500);
    return data;
  }
  const NO = { afvist: 'Personen sagde nej på skærmen.' };
  const evPatch = (a) => {
    const allDay = a.hele_dagen === true || (a.start && /^\d{4}-\d{2}-\d{2}$/.test(a.start));
    return { title: a.titel || undefined, start: a.start || undefined, end: a.slut || undefined, allDay: a.hele_dagen === undefined && !a.start ? undefined : allDay, location: a.sted || undefined };
  };
  const isMeal = (e) => String(e.calendar).trim().toLowerCase() === 'madplan';
  const isWaste = (e) => /tømning|skrald|affald/i.test(e.calendar);

  async function enode(body) {
    const { data, error } = await sb().functions.invoke('enode', body ? { method: 'POST', body } : { method: 'GET' });
    if (error) throw new Error('Bilen (Enode) svarer ikke.');
    return data;
  }
  const theCar = (d) => (d.vehicles || []).find((v) => /xpeng/i.test((v.information || {}).brand || '')) || (d.vehicles || [])[0];

  // Bekræftelse på skærmen. Svarer true/false; nej efter 30 sek.
  function confirmOnScreen(text) {
    return new Promise((resolve) => {
      const dlg = $('#asstConfirm');
      $('#asstConfirmText').textContent = text;
      let done = false;
      const finish = (ok) => { if (done) return; done = true; clearTimeout(t); dlg.close(); resolve(ok); };
      const t = setTimeout(() => finish(false), 30000);
      $('#asstYes').onclick = () => finish(true);
      $('#asstNo').onclick = () => finish(false);
      dlg.oncancel = (e) => { e.preventDefault(); finish(false); };
      dlg.showModal();
    });
  }

  const RUN = {
    async homey_enheder({ soeg }) {
      const h = await homey();
      const q = String(soeg || '').trim().toLowerCase();
      const list = h.devices.filter((d) => !q || `${d.name} ${zoneName(h, d)} ${d.class}`.toLowerCase().includes(q))
        .slice(0, 60).map((d) => {
          const v = {};
          for (const [k, c] of Object.entries(d.capabilitiesObj || {})) if (VAL_KEYS.test(k) && c && c.value != null) v[k] = c.value;
          return { id: d.id, navn: d.name, rum: zoneName(h, d), type: d.class, vaerdier: v, tilgaengelig: d.available !== false };
        });
      return { antal: list.length, enheder: list };
    },
    async homey_styr({ enheder, egenskab, vaerdi }) {
      const c = needHomey();
      const h = await homey();
      const ids = (enheder || []).slice(0, 50);
      const devs = ids.map((id) => h.devices.find((d) => d.id === id)).filter(Boolean);
      if (!devs.length) return { fejl: 'Fandt ingen af enhederne. Brug homey_enheder først.' };
      let value = vaerdi;
      if (egenskab === 'onoff' || egenskab === 'locked') value = value === true || value === 'true' || value === 1;
      else if (typeof value === 'string' && /^-?\d+([.,]\d+)?$/.test(value)) value = Number(value.replace(',', '.'));
      if (egenskab === 'dim' && value > 1) value = Math.min(1, value / 100);
      const sensitive = SENSITIVE_CAPS.has(egenskab) || devs.some((d) => SENSITIVE_CLASS.has(d.class)) || devs.length > 10;
      if (sensitive) {
        const what = egenskab === 'locked' ? (value ? 'Lås' : 'Lås op') : `Sæt ${egenskab} = ${value} på`;
        if (!(await confirmOnScreen(`${what}: ${devs.map((d) => d.name).join(', ')}?`))) return { afvist: 'Personen sagde nej på skærmen.' };
      }
      const res = await Promise.allSettled(devs.map((d) => window.Homey.setCapability(c, d.id, egenskab, value)));
      homeyCache = null;
      const failed = devs.filter((_, i) => res[i].status === 'rejected').map((d) => d.name);
      return { ok: devs.length - failed.length, fejlede: failed };
    },
    async homey_flows({ soeg }) {
      const c = needHomey();
      const [a, b] = await Promise.all([
        window.Homey.api(c, '/api/manager/flow/flow/').catch(() => ({})),
        window.Homey.api(c, '/api/manager/flow/advancedflow/').catch(() => ({})),
      ]);
      const q = String(soeg || '').trim().toLowerCase();
      const list = [...Object.values(a || {}).map((f) => ({ id: f.id, navn: f.name, slaaet_til: f.enabled })),
        ...Object.values(b || {}).map((f) => ({ id: `adv:${f.id}`, navn: f.name, slaaet_til: f.enabled }))]
        .filter((f) => !q || String(f.navn).toLowerCase().includes(q)).slice(0, 60);
      if (!list.length && !Object.keys(a || {}).length) return { fejl: 'Kunne ikke læse flows. API-nøglen skal have adgang til Flows.' };
      return { flows: list };
    },
    async homey_start_flow({ id }) {
      const c = needHomey();
      const adv = String(id).startsWith('adv:');
      const raw = adv ? String(id).slice(4) : String(id);
      const flows = await window.Homey.api(c, `/api/manager/flow/${adv ? 'advancedflow' : 'flow'}/`).catch(() => ({}));
      const f = flows && flows[raw];
      if (!f) return { fejl: 'Fandt ikke flowet.' };
      if (!(await confirmOnScreen(`Start flowet "${f.name}"?`))) return { afvist: 'Personen sagde nej på skærmen.' };
      await window.Homey.api(c, `/api/manager/flow/${adv ? 'advancedflow' : 'flow'}/${encodeURIComponent(raw)}/trigger`, { method: 'POST', body: '{}' });
      return { ok: true };
    },
    async kalender({ dage }) {
      const all = await calendarEvents(dage);
      const ev = all.filter((e) => !isMeal(e) && !isWaste(e));
      const kalendere = [...new Set(all.map((e) => e.calendar))].filter((n) => !/tømning|skrald|affald/i.test(n) && n.trim().toLowerCase() !== 'madplan');
      return { kalendere: calendarNames.length ? calendarNames : kalendere, aftaler: ev.slice(0, 80).map(fmtEvent) };
    },
    async madplan({ dage }) {
      return { madplan: (await calendarEvents(dage)).filter(isMeal).map((e) => ({ dato: e.start, ret: e.title })) };
    },
    async kalender_opret(a) {
      const ev = evPatch(a);
      if (!ev.title || !ev.start) return { fejl: 'Mangler titel eller start.' };
      if (!(await confirmOnScreen(`Opret i kalenderen "${a.kalender}": ${ev.title}, ${whenText(ev.start, ev.end, ev.allDay)}${ev.location ? `, ${ev.location}` : ''}?`))) return NO;
      const r = await calWrite({ action: 'create', calendar: a.kalender, event: ev });
      return { oprettet: true, uid: r.uid };
    },
    async kalender_ret(a) {
      const ev = evPatch(a);
      const what = [ev.title && `titel "${ev.title}"`, ev.start && whenText(ev.start, ev.end, ev.allDay), ev.location && `sted ${ev.location}`].filter(Boolean).join(', ');
      if (!what) return { fejl: 'Intet at ændre.' };
      const old = (await calendarEvents(31)).find((e) => e.uid === a.uid);
      if (!(await confirmOnScreen(`Ret "${old ? old.title : 'aftalen'}" i "${a.kalender}" til ${what}?`))) return NO;
      await calWrite({ action: 'update', calendar: a.kalender, uid: a.uid, event: ev });
      return { rettet: true };
    },
    async kalender_slet(a) {
      const old = (await calendarEvents(31)).find((e) => e.uid === a.uid);
      if (!(await confirmOnScreen(`Slet "${old ? old.title : 'aftalen'}"${old ? `, ${whenText(old.allDay ? old.start : old.start, old.allDay ? null : old.end, old.allDay)}` : ''} fra "${a.kalender}"?`))) return NO;
      await calWrite({ action: 'delete', calendar: a.kalender, uid: a.uid });
      return { slettet: true };
    },
    async madplan_saet({ dato, ret }) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dato || '') || !String(ret || '').trim()) return { fejl: 'Dato skal være ÅÅÅÅ-MM-DD.' };
      const events = await calendarEvents(31);
      const cal = (events.find(isMeal) || {}).calendar || 'Madplan';
      const old = events.find((e) => isMeal(e) && e.allDay && e.start === dato && e.uid && !e.recurring);
      if (!(await confirmOnScreen(`Madplan ${whenText(dato, null, true).replace(' (hele dagen)', '')}: ${ret}${old ? ` (i stedet for ${old.title})` : ''}?`))) return NO;
      if (old) await calWrite({ action: 'update', calendar: cal, uid: old.uid, event: { title: String(ret).trim() } });
      else await calWrite({ action: 'create', calendar: cal, event: { title: String(ret).trim(), start: dato, allDay: true } });
      return { ok: true, erstattede: old ? old.title : undefined };
    },
    async affald() {
      return { toemninger: (await calendarEvents(31)).filter(isWaste).slice(0, 6).map((e) => ({ dato: e.start, hvad: e.title })) };
    },
    async indkoeb_liste() {
      const { data, error } = await sb().from('shopping_items').select('name,qty,list_id,checked').eq('checked', false);
      if (error) throw new Error('Indkøbslisten svarer ikke.');
      const { data: lists } = await sb().from('shopping_lists').select('id,name');
      const ln = Object.fromEntries((lists || []).map((l) => [l.id, l.name]));
      return { varer: (data || []).map((i) => ({ vare: i.name, antal: i.qty || undefined, liste: ln[i.list_id] })) };
    },
    async indkoeb_tilfoej({ vare, antal }) {
      if (!window.Shopping) throw new Error('Indkøbslisten er ikke klar.');
      const r = await window.Shopping.addItem(String(vare), antal && antal > 1 ? { qty: String(Math.round(antal)) } : {});
      if (!r) return { fejl: 'Kunne ikke tilføje varen.' };
      return r.dup ? { stod_der_allerede: r.item.name } : { tilfoejet: r.item.name, antal: r.item.qty || undefined };
    },
    async strompris({ timer }) {
      if (!window.Energy || !window.Energy.priceAt) throw new Error('Strømprisen er ikke klar.');
      const n = Math.max(1, Math.min(36, Math.round(timer || 12)));
      const start = new Date(); start.setMinutes(0, 0, 0);
      const out = [];
      for (let i = 0; i < n; i++) {
        const t = new Date(start.getTime() + i * 3600000);
        const v = await window.Energy.priceAt(t).catch(() => null);
        if (v != null) out.push({ kl: t.toLocaleString(LOCALE, { weekday: 'short', hour: '2-digit', minute: '2-digit' }), kr_kwh: Math.round(v * 100) / 100 });
      }
      if (!out.length) return { fejl: 'Ingen priser fundet.' };
      return { nu: out[0], timer: out, billigste: [...out].sort((a, b) => a.kr_kwh - b.kr_kwh).slice(0, 3) };
    },
    async vejr() {
      const d = window.Weather && window.Weather.data;
      if (!d) return { fejl: 'Vejret er ikke hentet. Vælg by under ⚙️ → Vejr.' };
      const wmo = (c) => window.Weather.wmo(c)[1];
      const c = d.current || {}, dl = d.daily || {};
      return {
        nu: { temp: c.temperature_2m, foeles_som: c.apparent_temperature, vind_ms: c.wind_speed_10m, vejr: wmo(c.weather_code) },
        dage: (dl.time || []).slice(0, 6).map((t, i) => ({ dato: t, min: dl.temperature_2m_min[i], max: dl.temperature_2m_max[i], regn_mm: dl.precipitation_sum[i], regn_pct: dl.precipitation_probability_max && dl.precipitation_probability_max[i], vejr: wmo(dl.weather_code[i]) })),
      };
    },
    async bil_status() {
      const d = await enode();
      if (!d.configured) return { fejl: 'Bilen er ikke sat op.' };
      const v = theCar(d); if (!v) return { fejl: 'Fandt ingen bil.' };
      const cs = v.chargeState || {};
      return { bil: `${(v.information || {}).brand || ''} ${(v.information || {}).model || ''}`.trim(), batteri_pct: cs.batteryLevel, raekkevidde_km: cs.range, lader: !!cs.isCharging, sat_til: !!cs.isPluggedIn, ladegraense_pct: cs.chargeLimit, fuld_kl: cs.chargeTimeRemaining != null ? `${cs.chargeTimeRemaining} min` : undefined };
    },
    async bil_opladning({ start }) {
      const d = await enode();
      const v = theCar(d); if (!v) return { fejl: 'Fandt ingen bil.' };
      if (!(await confirmOnScreen(`${start ? 'Start' : 'Stop'} opladning af bilen?`))) return { afvist: 'Personen sagde nej på skærmen.' };
      await enode({ action: 'charge', vehicle: v.id, start: !!start });
      return { ok: true };
    },
    async husk({ tekst }) {
      const t = String(tekst || '').trim().slice(0, 500);
      if (!t) return { fejl: 'Tom tekst.' };
      const me = window.Auth.user;
      const { data, error } = await sb().from('assistant_memory').insert({ text: t, created_by: me && me.displayName }).select('id').single();
      if (error) throw new Error('Kunne ikke gemme.');
      renderMemory();
      return { gemt: true, id: data.id };
    },
    async glem({ id }) {
      const { error } = await sb().from('assistant_memory').delete().eq('id', id);
      if (error) throw new Error('Kunne ikke slette.');
      renderMemory();
      return { slettet: true };
    },
    async afslut_samtale() {
      // Luk når farvellet er sagt (eller efter 8 sek.)
      if (conv) { conv.ending = true; setTimeout(() => { if (conv && conv.ending) stop(); }, 8000); }
      return { ok: true };
    },
  };

  /* ---------- Samtale (WebRTC til OpenAI Realtime) ---------- */
  let conv = null; // { pc, dc, mic, audio, idle, max, model }
  const panel = () => $('#asstPanel');

  function setState(state, text) {
    const p = panel(); if (!p) return;
    p.hidden = state === 'off';
    p.dataset.state = state;
    $('#asstState').textContent = text || ({ connecting: 'Forbinder…', listening: 'Lytter…', thinking: 'Tænker…', speaking: 'Taler…' }[state] || '');
    const btn = $('#asstBtn'); if (btn) btn.classList.toggle('active', state !== 'off');
  }
  function line(who, text) {
    const log = $('#asstLog'); if (!log || !text) return;
    const div = document.createElement('div');
    div.className = `asst-line ${who}`;
    div.textContent = text;
    log.append(div);
    while (log.children.length > 8) log.firstChild.remove();
    log.scrollTop = log.scrollHeight;
  }
  function bump() {
    if (!conv) return;
    clearTimeout(conv.idle);
    conv.idle = setTimeout(() => stop(), IDLE_MS);
  }
  const send = (ev) => { if (conv && conv.dc.readyState === 'open') conv.dc.send(JSON.stringify(ev)); };

  function chime(up = true) {
    try {
      const ac = new (window.AudioContext || window.webkitAudioContext)();
      const o = ac.createOscillator(), g = ac.createGain();
      o.frequency.setValueAtTime(up ? 660 : 880, ac.currentTime);
      o.frequency.linearRampToValueAtTime(up ? 990 : 550, ac.currentTime + 0.18);
      g.gain.setValueAtTime(0.0001, ac.currentTime);
      g.gain.exponentialRampToValueAtTime(0.25, ac.currentTime + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + 0.3);
      o.connect(g).connect(ac.destination); o.start(); o.stop(ac.currentTime + 0.32);
      setTimeout(() => ac.close(), 600);
    } catch { /* ingen lyd */ }
  }

  async function start(source = 'knap') {
    if (conv || !cfg.on || !window.Auth.user) return;
    conv = { starting: true };
    setState('connecting');
    $('#asstLog').innerHTML = '';
    wakeBusy(true);
    try {
      const me = window.Auth.user;
      const { data, error } = await sb().functions.invoke('assistent', { method: 'POST', body: {
        action: 'session', tools: TOOLS, voice: cfg.voice, name: cfg.name, device: me ? me.displayName : '',
      } });
      if (error) {
        let m = 'Assistenten svarer ikke.';
        try { const j = await error.context.json(); if (j.error) m = j.error; } catch { /* ignorer */ }
        throw new Error(m);
      }
      if (!conv) return; // stoppet imens
      const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      const pc = new RTCPeerConnection();
      const audio = new Audio(); audio.autoplay = true;
      pc.ontrack = (e) => { audio.srcObject = e.streams[0]; };
      mic.getTracks().forEach((t) => pc.addTrack(t, mic));
      const dc = pc.createDataChannel('oai-events');
      conv = { pc, dc, mic, audio, model: data.model, source, pending: 0 };
      conv.max = setTimeout(() => stop('Samtalen var lang, så jeg lukkede den.'), MAX_MS);
      dc.onopen = () => { setState('listening'); chime(true); bump(); };
      dc.onmessage = (e) => { try { onEvent(JSON.parse(e.data)); } catch (err) { console.warn('assistent', err); } };
      pc.onconnectionstatechange = () => { if (conv && ['failed', 'disconnected'].includes(pc.connectionState)) stop('Forbindelsen blev afbrudt.'); };
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      const r = await fetch('https://api.openai.com/v1/realtime/calls', {
        method: 'POST', body: offer.sdp, headers: { Authorization: `Bearer ${data.value}`, 'Content-Type': 'application/sdp' },
      });
      if (!r.ok) throw new Error(`OpenAI svarede ${r.status}.`);
      await pc.setRemoteDescription({ type: 'answer', sdp: await r.text() });
    } catch (e) {
      const msg = e && e.name === 'NotAllowedError' ? 'Ingen adgang til mikrofonen.' : e && e.name === 'NotFoundError' ? 'Fandt ingen mikrofon.' : (e && e.message) || 'Noget gik galt.';
      stop(msg, true);
    }
  }

  function stop(text = '', error = false) {
    const c = conv; conv = null;
    if (c) {
      clearTimeout(c.idle); clearTimeout(c.max);
      try { c.dc && c.dc.close(); } catch { /* */ }
      try { c.pc && c.pc.close(); } catch { /* */ }
      if (c.mic) c.mic.getTracks().forEach((t) => t.stop());
      if (c.audio) c.audio.srcObject = null;
      if (c.pc && !error) chime(false);
    }
    wakeBusy(false);
    if (text) {
      setState(error ? 'error' : 'listening', text);
      setTimeout(() => { if (!conv) setState('off'); }, error ? 6000 : 2500);
    } else setState('off');
  }

  async function runTool(call) {
    let args = {};
    try { args = JSON.parse(call.arguments || '{}'); } catch { /* tomme */ }
    let out;
    try {
      const f = RUN[call.name];
      out = f ? await f(args) : { fejl: 'Ukendt værktøj' };
    } catch (e) { out = { fejl: (e && e.message) || 'Fejl' }; }
    send({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: call.call_id, output: JSON.stringify(out) } });
  }

  async function onEvent(ev) {
    if (!conv) return;
    switch (ev.type) {
      case 'input_audio_buffer.speech_started': setState('listening'); bump(); break;
      case 'input_audio_buffer.speech_stopped': setState('thinking'); bump(); break;
      case 'conversation.item.input_audio_transcription.completed': line('me', ev.transcript && ev.transcript.trim()); break;
      case 'output_audio_buffer.started': setState('speaking'); clearTimeout(conv.idle); break;
      case 'response.output_audio_transcript.done': line('ai', ev.transcript); break;
      case 'output_audio_buffer.stopped': if (conv.ending) { stop(); break; } setState('listening'); bump(); break;
      case 'error': console.warn('assistent', ev.error); if (ev.error && ev.error.message) line('err', ev.error.message); break;
      case 'response.done': {
        bump();
        const r = ev.response || {};
        logUsage(r.usage);
        const calls = (r.output || []).filter((o) => o.type === 'function_call');
        if (calls.length) {
          setState('thinking');
          await Promise.all(calls.map(runTool));
          send({ type: 'response.create' });
        }
        break;
      }
      default: break;
    }
  }

  function logUsage(u) {
    if (!u) return;
    const i = u.input_token_details || {}, o = u.output_token_details || {}, c = i.cached_tokens_details || {};
    const row = {
      model: conv && conv.model, device: (window.Auth.user || {}).displayName,
      text_in: (i.text_tokens || 0) - (c.text_tokens || 0), text_cached: c.text_tokens || 0,
      audio_in: (i.audio_tokens || 0) - (c.audio_tokens || 0), audio_cached: c.audio_tokens || 0,
      text_out: o.text_tokens || 0, audio_out: o.audio_tokens || 0,
    };
    sb().from('assistant_usage').insert(row).then(() => {}, () => {});
  }

  /* ---------- Vækkeord fra Pi'en (pi/wakeword) ---------- */
  let es = null;
  function wakeConnect() {
    if (es) { es.close(); es = null; }
    renderWakeStatus('');
    if (!cfg.on || !cfg.wake) return;
    try {
      es = new EventSource(`${WAKE_URL}/events`);
      es.addEventListener('wake', () => { if (!document.hidden || ON_PI) start('vækkeord'); });
      es.onopen = () => renderWakeStatus('ok');
      es.onerror = () => renderWakeStatus('fejl');
    } catch { renderWakeStatus('fejl'); }
  }
  function wakeBusy(on) {
    if (!cfg.wake) return;
    fetch(`${WAKE_URL}/busy?on=${on ? 1 : 0}`, { method: 'POST' }).catch(() => {});
  }
  function renderWakeStatus(s) {
    const el = $('#asstWakeStatus'); if (!el) return;
    el.textContent = !cfg.wake ? '' : s === 'ok' ? '✅ Pi\'en lytter efter vækkeordet' : s === 'fejl' ? '⚠️ Fandt ikke vækkeord-tjenesten på denne skærm (kun køkkenskærmen)' : 'Forbinder…';
  }

  /* ---------- Knap og indstillinger ---------- */
  function renderButton() {
    const b = $('#asstBtn'); if (b) b.hidden = !cfg.on;
  }

  async function renderMemory() {
    const el = $('#asstMemory'); if (!el || !$('#settings').open) return;
    const { data, error } = await sb().from('assistant_memory').select('id,text,created_by,created_at').order('created_at');
    if (error) { el.innerHTML = '<p class="hint">Hukommelsen er ikke sat op i Supabase endnu.</p>'; return; }
    el.innerHTML = (data || []).length
      ? data.map((m) => `<div class="asst-mem"><span>${esc(m.text)}</span><small>${esc(m.created_by || '')}</small><button type="button" class="pill-btn" data-forget="${esc(m.id)}">Glem</button></div>`).join('')
      : '<p class="hint">Intet endnu. Sig fx "husk at Williams fodbold er tirsdag kl. 17".</p>';
  }

  async function renderUsage() {
    const el = $('#asstUsage'); if (!el) return;
    const from = new Date(); from.setDate(1); from.setHours(0, 0, 0, 0);
    const { data, error } = await sb().from('assistant_usage').select('*').gte('at', from.toISOString());
    if (error) { el.textContent = ''; return; }
    const usd = (data || []).reduce((s, r) => s + Object.keys(PRICE).reduce((a, k) => a + (r[k] || 0) * PRICE[k] / 1e6, 0), 0);
    el.textContent = `Brugt i ${from.toLocaleDateString(LOCALE, { month: 'long' })}: ca. ${(usd * USD_DKK).toFixed(2).replace('.', ',')} kr. (${(data || []).length} svar)`;
  }

  async function renderSettings() {
    $('#asstOn').checked = cfg.on;
    $('#asstWake').checked = cfg.wake;
    $('#asstName').value = cfg.name;
    $('#asstVoice').value = cfg.voice;
    $('#asstMore').hidden = !cfg.on;
    renderWakeStatus(es && es.readyState === 1 ? 'ok' : es ? '' : 'fejl');
    const st = $('#asstKeyStatus');
    st.textContent = 'Tjekker…';
    const { data, error } = await sb().functions.invoke('assistent', { method: 'GET' });
    st.textContent = error ? '⚠️ Funktionen "assistent" findes ikke i Supabase endnu.'
      : data.configured ? `✅ OpenAI-nøglen er sat op (${data.model}).` : '⚠️ Mangler OpenAI-nøglen i Supabase (secret OPENAI_API_KEY).';
    renderMemory();
    renderUsage();
  }

  const asstBtn = $('#asstBtn');
  if (asstBtn) {
    asstBtn.addEventListener('click', () => (conv ? stop() : start('knap')));
    $('#asstStop').addEventListener('click', () => stop());
    $('#asstOn').addEventListener('change', (e) => { cfg.on = e.target.checked; if (!cfg.on) stop(); saveCfg(); renderButton(); wakeConnect(); $('#asstMore').hidden = !cfg.on; });
    $('#asstWake').addEventListener('change', (e) => { cfg.wake = e.target.checked; saveCfg(); wakeConnect(); });
    $('#asstName').addEventListener('change', (e) => { cfg.name = e.target.value.trim() || defaults.name; saveCfg(); });
    $('#asstVoice').addEventListener('change', (e) => { cfg.voice = e.target.value; saveCfg(); });
    $('#asstMemory').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-forget]'); if (!b) return;
      await sb().from('assistant_memory').delete().eq('id', b.dataset.forget);
      renderMemory();
    });
    $('#settingsBtn').addEventListener('click', () => { if (window.Auth.user) renderSettings(); });
    window.Auth.onReady(() => { renderButton(); wakeConnect(); });
  }

  window.Assistant = { start, stop, get active() { return !!conv; } };
})();
