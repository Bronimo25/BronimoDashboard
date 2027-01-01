// 🎙️ Stemmeassistent: tal med en AI-"person" på dashboardet.
// ElevenLabs hører (dansk tale til tekst) og taler (dansk stemme); Claude tænker og vælger værktøjer.
// Lyd sendes kun, mens en samtale er i gang (efter tryk på 🎙️ eller vækkeordet på Pi'en).
// Nøglerne ligger i Supabase-funktionen "assistent". Værktøjerne køres her i browseren med dashboardets egne adgange.
// Følsomme handlinger (lås, alarm, porte, flows, bilens opladning) skal bekræftes på skærmen.
(() => {
  'use strict';
  const { $, esc, LOCALE } = window.Dash;
  const KEY = 'bronimo.assistant';
  const WAKE_URL = 'http://localhost:8767';
  const SETTLE_MS = 700; // så længe skal teksten stå stille, før sætningen regnes for færdig
  const COMMIT_WAIT_MS = 900; // og så længe ventes der højst på ElevenLabs' færdige udgave
  const IDLE_MS = 20 * 1000; // samtalen lukkes efter 20 sek. stilhed
  const MAX_MS = 5 * 60 * 1000; // og senest efter 5 min.
  // Priser i USD (dec. 2026). Bruges kun til overslaget under ⚙️.
  // Claude pr. 1 mio. tokens; ElevenLabs-oplæsning pr. 1.000 tegn; tale til tekst pr. time.
  const CLAUDE_PRICE = {
    'claude-opus-5-6': { in: 4, out: 20, read: 0.2, write: 5 },
    'claude-sonnet-5-6': { in: 2, out: 10, read: 0.1, write: 2.5 },
    'claude-opus-5-5': { in: 4, out: 20, read: 0.2, write: 5 }, // tidligere forbrug
    'claude-haiku-5-5': { in: 0.1, out: 0.5, read: 0.01, write: 0.125 },
  };
  const TTS_PER_1K = 0.04, STT_PER_HOUR = 0.22, USD_DKK = 6.5;
  const costUsd = (r) => {
    if (r.kind === 'tts') return (r.chars || 0) / 1000 * TTS_PER_1K;
    if (r.kind === 'stt') return Number(r.seconds || 0) / 3600 * STT_PER_HOUR;
    const p = CLAUDE_PRICE[String(r.model || '').replace(/-\d{8}$/, '')] || CLAUDE_PRICE['claude-opus-5-6'];
    return ((r.input_tokens || 0) * p.in + (r.cache_read || 0) * p.read + (r.cache_write || 0) * p.write + (r.output_tokens || 0) * p.out) / 1e6;
  };

  const defaults = { on: false, wake: false, name: 'Bronimo', voice: '', brain: 'opus' };
  let cfg = { ...defaults };
  try { cfg = { ...defaults, ...JSON.parse(localStorage.getItem(KEY)) }; } catch { /* standard */ }
  const saveCfg = () => localStorage.setItem(KEY, JSON.stringify(cfg));
  const ON_PI = /Linux (aarch64|armv)/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent);
  const sb = () => window.sb;

  /* ---------- Værktøjer ---------- */
  const fn = (name, description, properties = {}, required = []) =>
    ({ name, description, input_schema: { type: 'object', properties, required, additionalProperties: false } });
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
    fn('todo_liste', 'Familiens todo-lister (todo.bronimo.dk): listerne og de åbne opgaver med ansvarlig og forfaldsdato. Årshjulets opgaver for måneden er med.',
      { person: S('Kun opgaver for denne person (Rune, Lærke, Filippa, William) eller "fælles". Tom = alle.') }),
    fn('todo_tilfoej', 'Tilføj en opgave til todo. Brug den liste brugeren nævner (navn fra todo_liste), ellers den første liste.',
      { titel: S('Opgaven, fx "Rive blade i forhaven"'), liste: S('Listens navn (valgfri)'), ansvarlig: S('Rune, Lærke, Filippa, William eller "fælles" (valgfri)'),
        dato: S('Forfaldsdato "ÅÅÅÅ-MM-DD" (valgfri)'), gentag: { type: 'string', enum: ['daily', 'weekly', 'monthly', 'yearly'], description: 'Gentagelse (valgfri)' }, hver: N('Hver N. dag/uge/måned/år (valgfri, standard 1)') }, ['titel']),
    fn('todo_klaret', 'Kryds en todo-opgave af som klaret. Brug id fra todo_liste.', { id: S('Opgavens id') }, ['id']),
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
    calendarNames = (data.calendars || []).filter((c) => !c.feed).map((c) => c.name).filter((n) => !/tømning|skrald|affald/i.test(n) && n.trim().toLowerCase() !== 'madplan');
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
  // Beder Claude om flere ting på én gang, spørges der om én ad gangen
  let confirmQueue = Promise.resolve();
  function confirmOnScreen(text) {
    const answer = confirmQueue.then(() => askOnScreen(text));
    confirmQueue = answer.catch(() => {});
    return answer;
  }
  function askOnScreen(text) {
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
    async todo_liste({ person }) {
      const [l, i] = await Promise.all([sb().from('todo_lists').select('id,name,kind,visible').order('position'), sb().from('todo_items').select('id,list_id,title,assignee,due,repeat,repeat_every').is('done_at', null)]);
      if (l.error || i.error) throw new Error('Todo svarer ikke.');
      const ln = Object.fromEntries(l.data.map((x) => [x.id, x.name]));
      const p = String(person || '').trim().toLowerCase();
      const want = (a) => !p || (p === 'fælles' ? !a : (a || '').toLowerCase() === p);
      return {
        lister: l.data.filter((x) => x.kind === 'list').map((x) => ({ navn: x.name, vises: x.visible })),
        opgaver: i.data.filter((x) => ln[x.list_id] && want(x.assignee) && l.data.find((y) => y.id === x.list_id).kind === 'list')
          .map((x) => ({ id: x.id, titel: x.title, liste: ln[x.list_id], ansvarlig: x.assignee || 'fælles', dato: x.due || undefined, gentag: x.repeat ? `${x.repeat}${x.repeat_every > 1 ? ` x${x.repeat_every}` : ''}` : undefined })),
      };
    },
    async todo_tilfoej({ titel, liste, ansvarlig, dato, gentag, hver }) {
      const { data: lists, error } = await sb().from('todo_lists').select('id,name,kind,visible').eq('kind', 'list').order('position');
      if (error || !lists || !lists.length) throw new Error('Der er ingen todo-lister.');
      const q = String(liste || '').trim().toLowerCase();
      const l = (q && (lists.find((x) => x.name.toLowerCase() === q) || lists.find((x) => x.name.toLowerCase().includes(q)))) || lists.find((x) => x.visible) || lists[0];
      const a = String(ansvarlig || '').trim();
      const who = !a || /^f(æ|ae)lles$/i.test(a) ? null : a.charAt(0).toUpperCase() + a.slice(1).toLowerCase();
      const due = /^\d{4}-\d{2}-\d{2}$/.test(dato || '') ? dato : (gentag ? new Date().toLocaleDateString('sv-SE') : null);
      const row = { list_id: l.id, title: String(titel).trim(), assignee: who, due, repeat: gentag || null, repeat_every: Math.max(1, Math.min(52, Math.round(hver || 1))), position: Date.now() / 1e10, created_by: (window.Auth.user || {}).displayName || null };
      const r = await sb().from('todo_items').insert(row);
      if (r.error) return { fejl: r.error.message };
      return { tilfoejet: row.title, liste: l.name, ansvarlig: who || 'fælles', dato: due || undefined };
    },
    async todo_klaret({ id }) {
      const { data, error } = await sb().from('todo_items').select('*').eq('id', id).maybeSingle();
      if (error || !data) return { fejl: 'Fandt ikke opgaven.' };
      if (data.repeat) {
        const next = window.Todo.nextDue(data); // samme regel som Todo-widgetten
        const u = await sb().from('todo_items').update({ due: next, done_by: (window.Auth.user || {}).displayName || null }).eq('id', id);
        return u.error ? { fejl: u.error.message } : { klaret: data.title, naeste_gang: next };
      }
      const r = await sb().from('todo_items').update({ done_at: new Date().toISOString(), done_by: (window.Auth.user || {}).displayName || null }).eq('id', id);
      return r.error ? { fejl: r.error.message } : { klaret: data.title };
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
      if (!d) return { fejl: 'Vejret er ikke hentet. Vælg by under Indstillinger → Hjem og strøm.' };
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
      // Lukker, når farvellet er sagt
      if (conv) conv.ending = true;
      return { ok: true };
    },
  };

  /* ---------- Samtale: mikrofon → ElevenLabs (tekst) → Claude (værktøjer) → ElevenLabs (stemme) ---------- */
  let conv = null; // { messages, ws, ac, stream, busy, ending, idle, max, audio, openedAt }
  const panel = () => $('#asstPanel');

  function setState(state, text) {
    const p = panel(); if (!p) return;
    p.hidden = state === 'off';
    if (state !== 'off') bot();
    p.dataset.state = state;
    $('#asstState').textContent = text || ({ connecting: 'Forbinder…', listening: 'Lytter…', thinking: 'Tænker…', speaking: 'Taler…' }[state] || '');
    const btn = $('#asstBtn'); if (btn) btn.classList.toggle('active', state !== 'off');
  }
  function line(who, text) {
    const log = $('#asstLog'); if (!log || !text) return null;
    const div = document.createElement('div');
    div.className = `asst-line ${who}`;
    div.textContent = text;
    log.append(div);
    while (log.children.length > 8) log.firstChild.remove();
    log.scrollTop = log.scrollHeight;
    return div;
  }
  function partial(text) {
    const log = $('#asstLog'); if (!log) return;
    let el = log.querySelector('.asst-line.partial');
    if (!text) { if (el) el.remove(); return; }
    if (!el) el = line('me partial', text); else el.textContent = text;
  }
  function bump() {
    if (!conv) return;
    clearTimeout(conv.idle);
    conv.idle = setTimeout(() => stop(), IDLE_MS);
  }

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

  async function invoke(body) {
    const { data, error } = await sb().functions.invoke('assistent', { method: 'POST', body });
    if (error) {
      let m = 'Assistenten svarer ikke.';
      try { const j = await error.context.json(); if (j.error) m = j.error; } catch { /* ignorer */ }
      throw new Error(m);
    }
    return data;
  }

  // Mikrofonen som 16 kHz PCM i bidder af 100 ms (AudioWorklet)
  const WORKLET = URL.createObjectURL(new Blob([`
    class Pcm16 extends AudioWorkletProcessor {
      constructor() { super(); this.buf = new Int16Array(1600); this.n = 0; }
      process(inputs) {
        const ch = inputs[0] && inputs[0][0];
        if (ch) for (let i = 0; i < ch.length; i++) {
          const s = Math.max(-1, Math.min(1, ch[i]));
          this.buf[this.n++] = s < 0 ? s * 0x8000 : s * 0x7fff;
          if (this.n === this.buf.length) { this.port.postMessage(this.buf.buffer, [this.buf.buffer]); this.buf = new Int16Array(1600); this.n = 0; }
        }
        return true;
      }
    }
    registerProcessor('pcm16', Pcm16);`], { type: 'application/javascript' }));
  const b64 = (buf) => { const u = new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };

  async function start(source = 'knap') {
    if (conv || !cfg.on || !window.Auth.user) return;
    const c = conv = { messages: [], source };
    setState('connecting');
    $('#asstLog').innerHTML = '';
    wakeBusy(true);
    try { c.outAc = new AudioContext(); c.outAc.resume(); } catch { /* */ }
    try {
      const [{ token }, stream] = await Promise.all([
        invoke({ action: 'stt_token' }),
        navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }),
      ]);
      c.stream = stream;
      if (conv !== c) { stream.getTracks().forEach((t) => t.stop()); return; }
      const ac = c.ac = new AudioContext({ sampleRate: 16000 });
      await ac.audioWorklet.addModule(WORKLET);
      const node = new AudioWorkletNode(ac, 'pcm16');
      const mute = ac.createGain(); mute.gain.value = 0;
      const src = ac.createMediaStreamSource(stream);
      src.connect(node).connect(mute).connect(ac.destination);
      c.micAn = ac.createAnalyser(); c.micAn.fftSize = 512; src.connect(c.micAn);
      meter(c);
      connect(c, token);
      // Mens assistenten tænker og taler, sendes mikrofonen ikke (så den ikke hører sig selv)
      // (der sendes stilhed i stedet, så ElevenLabs afslutter sætningen med det samme)
      const silence = b64(new Int16Array(1600).buffer);
      node.port.onmessage = (e) => {
        const ws = c.ws;
        if (conv !== c || !ws || ws.readyState !== 1) return;
        ws.send(JSON.stringify({ message_type: 'input_audio_chunk', audio_base_64: c.busy ? silence : b64(e.data), commit: false, sample_rate: 16000 }));
      };
      c.max = setTimeout(() => stop('Samtalen var lang, så jeg lukkede den.'), MAX_MS);
    } catch (e) {
      const msg = e && e.name === 'NotAllowedError' ? 'Ingen adgang til mikrofonen.' : e && e.name === 'NotFoundError' ? 'Fandt ingen mikrofon.' : (e && e.message) || 'Noget gik galt.';
      stop(msg, true);
    }
  }

  // Talegenkendelse: Scribe v3 Live (mest præcis), ellers Scribe v2 Realtime. Navne og ord, den ofte skal høre, gives på forhånd.
  const STT_MODELS = ['scribe_v3_live', 'scribe_v2_realtime'];
  function keyterms() {
    const words = ['Rune', 'Lærke', 'Filippa', 'William', cfg.name, 'madplan', 'madplanen', 'indkøbslisten', 'todo', 'todolisten', 'Homey', 'Xpeng', 'støvsuger'];
    try { (window.Calendar && window.Calendar.names ? window.Calendar.names() : []).forEach((n) => words.push(n)); } catch { /* */ }
    const out = []; let len = 0;
    for (const w of words) {
      const t = String(w || '').trim();
      if (!t || t.length > 20 || out.includes(t) || len + t.length > 900 || out.length >= 50) continue;
      out.push(t); len += t.length;
    }
    return out;
  }
  function connect(c, token) {
    // Faldt vi tilbage til den ældre model, prøves den nye igen efter et døgn
    const [saved, at] = String(localStorage.getItem('bronimo.assistant.stt') || '0:0').split(':').map(Number);
    let idx = Date.now() - (at || 0) < 86400000 ? saved : 0;
    if (!(idx in STT_MODELS)) idx = 0;
    const q = new URLSearchParams({ model_id: STT_MODELS[idx], token, audio_format: 'pcm_16000', language_code: 'da', commit_strategy: 'vad', vad_silence_threshold_secs: '0.6' });
    for (const k of keyterms()) q.append('keyterms', k);
    const ws = c.ws = new WebSocket(`wss://api.elevenlabs.io/v1/speech-to-text/realtime?${q}`);
    let opened = false;
    // Afviser ElevenLabs den nye model (eller ordlisten), prøves den ældre model én gang
    const fallback = async () => {
      if (idx + 1 >= STT_MODELS.length || c.fellBack) return false;
      c.fellBack = true;
      localStorage.setItem('bronimo.assistant.stt', `${idx + 1}:${Date.now()}`);
      try { const { token: t2 } = await invoke({ action: 'stt_token' }); if (conv === c) connect(c, t2); } catch (e) { stop((e && e.message) || 'Talegenkendelsen svarer ikke.', true); }
      return true;
    };
    ws.onopen = () => { opened = true; c.openedAt = c.openedAt || Date.now(); setState('listening'); chime(true); bump(); };
    ws.onmessage = (e) => {
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (!opened || (m.error && /model|keyterm|invalid_request|validation/i.test(`${m.message_type} ${m.error}`))) {
        if (m.error && c.ws === ws) { c.ws = null; try { ws.close(); } catch { /* */ } fallback().then((ok) => { if (!ok && conv === c) onStt(c, m); }); return; }
      }
      onStt(c, m);
    };
    ws.onclose = () => {
      if (conv !== c || c.closing || c.ws !== ws) return;
      if (!opened) { c.ws = null; fallback().then((ok) => { if (!ok && conv === c) stop('Kunne ikke forbinde til talegenkendelsen.', true); }); return; }
      stop('Forbindelsen til talegenkendelsen blev afbrudt.', true);
    };
  }

  function onStt(c, m) {
    if (conv !== c) return;
    if (m.message_type === 'partial_transcript') {
      if (c.busy || !m.text) return;
      partial(m.text); bump();
      // Taler man videre, er sætningen ikke færdig alligevel
      if (c.pending) { clearTimeout(c.pendTimer); c.pending = null; setState('listening'); }
      // Står teksten stille et øjeblik, er sætningen færdig. Robotten begynder at tænke med det samme og venter kort
      // på ElevenLabs' færdige (mere præcise) udgave; kommer den ikke, bruges den løbende tekst.
      clearTimeout(c.settle);
      c.settle = setTimeout(() => {
        if (conv !== c || c.busy) return;
        const text = String(m.text).trim();
        if (text.length < 2) return;
        c.pending = text; setState('thinking');
        c.pendTimer = setTimeout(() => {
          if (conv !== c || c.busy || c.pending !== text) return;
          c.pending = null; c.skipUntil = Date.now() + 6000; partial(''); turn(c, text);
        }, COMMIT_WAIT_MS);
      }, SETTLE_MS);
      return;
    }
    if (m.message_type === 'committed_transcript' || m.message_type === 'committed_transcript_with_timestamps') {
      // Den færdige udgave af en sætning, vi allerede har sendt videre, springes over
      if (c.skipUntil && Date.now() < c.skipUntil) { c.skipUntil = 0; return; }
      clearTimeout(c.settle); clearTimeout(c.pendTimer);
      partial('');
      const text = String(m.text || '').trim() || c.pending || '';
      c.pending = null;
      if (!c.busy && text.length > 1) turn(c, text);
      else if (!c.busy) setState('listening');
      return;
    }
    if (m.message_type && m.error) {
      console.warn('assistent stt', m);
      if (m.message_type === 'insufficient_audio_activity') return;
      stop(m.message_type === 'auth_error' ? 'ElevenLabs afviste nøglen.' : m.message_type === 'quota_exceeded' ? 'ElevenLabs-kontoen er løbet tør for kredit.' : `Talegenkendelsen fejlede (${m.message_type}).`, true);
    }
  }

  const hhmm = () => new Date().toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });

  // Én tur: brugerens sætning → Claude (evt. flere runder med værktøjer) → svaret læses op
  async function turn(c, text) {
    c.busy = true;
    clearTimeout(c.idle);
    line('me', text);
    setState('thinking');
    c.messages.push({ role: 'user', content: `[${hhmm()}] ${text}` });
    let said = '', shown = '';
    try {
      for (let i = 0; i < 8 && conv === c; i++) {
        const me = window.Auth.user;
        const r = await invoke({ action: 'chat', model: cfg.brain, name: cfg.name, device: me ? me.displayName : '', tools: TOOLS, messages: c.messages });
        if (conv !== c) return;
        logClaude(r);
        c.messages.push({ role: 'assistant', content: r.content });
        const words = (r.content || []).filter((b) => b.type === 'text').map((b) => b.text).join(' ').trim();
        if (words) said = words;
        if (r.stop_reason === 'refusal') { said = 'Det kan jeg desværre ikke hjælpe med.'; break; }
        if (r.stop_reason !== 'tool_use') break;
        const calls = (r.content || []).filter((b) => b.type === 'tool_use');
        if (words) { line('ai', words); shown = words; }
        const results = await Promise.all(calls.map(runTool));
        if (conv !== c) return;
        c.messages.push({ role: 'user', content: results });
        // Kun "afslut": spar en runde hos Claude, farvellet er allerede sagt
        if (calls.every((b) => b.name === 'afslut_samtale')) break;
      }
      // Hold samtalen kort, så hver tur ikke bliver dyrere og dyrere
      while (c.messages.length > 40 && c.messages[0]) { c.messages.shift(); while (c.messages[0] && (c.messages[0].role !== 'user' || typeof c.messages[0].content !== 'string')) c.messages.shift(); }
      if (said && conv === c) { if (said !== shown) line('ai', said); await speak(c, said); }
    } catch (e) {
      if (conv === c) { line('err', (e && e.message) || 'Fejl'); }
    }
    if (conv !== c) return;
    if (c.ending) { stop(); return; }
    c.busy = false;
    setState('listening');
    bump();
  }

  async function runTool(call) {
    let out;
    try {
      const f = RUN[call.name];
      out = f ? await f(call.input || {}) : { fejl: 'Ukendt værktøj' };
    } catch (e) { out = { fejl: (e && e.message) || 'Fejl' }; }
    return { type: 'tool_result', tool_use_id: call.id, content: JSON.stringify(out), ...(out && out.fejl ? { is_error: true } : {}) };
  }

  // Læs teksten op med ElevenLabs. Lyden streames, så den begynder at tale med det samme.
  async function speak(c, text) {
    setState('speaking');
    const session = (await sb().auth.getSession()).data.session;
    const conf = window.DASHBOARD_CONFIG || {};
    const res = await fetch(`${conf.supabaseUrl}/functions/v1/assistent`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${session ? session.access_token : ''}`, apikey: conf.supabaseAnonKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'tts', text, voice: cfg.voice }),
    });
    if (!res.ok) { let m = 'Oplæsningen fejlede.'; try { m = (await res.json()).error || m; } catch { /* */ } throw new Error(m); }
    logUsage({ kind: 'tts', model: 'elevenlabs', chars: Number(res.headers.get('X-Chars')) || text.length });
    const audio = c.audio = new Audio();
    routeOut(c, audio);
    const done = new Promise((resolve) => { audio.onended = resolve; audio.onerror = resolve; c.stopAudio = resolve; });
    if (window.MediaSource && MediaSource.isTypeSupported('audio/mpeg') && res.body) {
      const ms = new MediaSource();
      audio.src = URL.createObjectURL(ms);
      ms.addEventListener('sourceopen', async () => {
        const buf = ms.addSourceBuffer('audio/mpeg');
        const reader = res.body.getReader();
        try {
          for (;;) {
            const { value, done: end } = await reader.read();
            if (end) break;
            buf.appendBuffer(value);
            await new Promise((r) => buf.addEventListener('updateend', r, { once: true }));
          }
          if (ms.readyState === 'open') ms.endOfStream();
        } catch { try { ms.endOfStream(); } catch { /* */ } }
      }, { once: true });
    } else {
      audio.src = URL.createObjectURL(await res.blob());
    }
    audio.play().catch(() => c.stopAudio && c.stopAudio());
    await done;
  }

  // Stemmen går gennem en analyser, så kuglen kan bevæge sig med den. Kun hvis lyden må spille (ellers bliver den stum).
  function routeOut(c, audio) {
    try {
      if (!c.outAc) c.outAc = new AudioContext();
      if (c.outAc.state !== 'running') { c.outAc.resume(); return; }
      const an = c.outAc.createAnalyser(); an.fftSize = 512;
      c.outAc.createMediaElementSource(audio).connect(an).connect(c.outAc.destination);
      c.outAn = an;
    } catch { c.outAn = null; }
  }

  // Lydniveau (0–1) til robotten, ca. 60 gange i sekundet
  function meter(c) {
    const buf = new Uint8Array(512);
    let lvl = 0;
    const level = (an) => { an.getByteTimeDomainData(buf); let sum = 0; for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v; } return Math.sqrt(sum / buf.length); };
    const tick = () => {
      if (conv !== c) { botLvl = 0; return; }
      const st = panel().dataset.state;
      let raw = 0;
      if (st === 'speaking') raw = c.outAn ? level(c.outAn) * 4 : 0.25 + 0.2 * Math.sin(performance.now() / 120);
      else if (st === 'listening' && !c.busy && c.micAn) raw = level(c.micAn) * 6;
      raw = Math.min(1, raw);
      lvl += (raw - lvl) * (raw > lvl ? 0.5 : 0.12);
      botLvl = lvl;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  /* ---------- Robotten: svæver, blinker og kigger rundt. Munden er en lydbølge, når den taler. ---------- */
  let botLvl = 0, botRun = false, blinkAt = 0;
  function bot() {
    if (botRun) return;
    const svg = $('#asstBot'); if (!svg) return;
    const el = Object.fromEntries([...svg.querySelectorAll('[data-b]')].map((e) => [e.dataset.b, e]));
    const rings = [...el.rings.children], dots = [...el.dots.children];
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    botRun = true;
    const t0 = performance.now();
    blinkAt = 1200;
    const tick = (now) => {
      const p = panel();
      if (!p || p.hidden) { botRun = false; return; }
      const st = p.dataset.state, t = now - t0, s = reduce ? 0 : t / 1000, lvl = botLvl;
      const think = st === 'thinking' || st === 'connecting';
      const bob = Math.sin(s * 1.6) * 8;
      el.body.setAttribute('transform', `translate(0 ${bob.toFixed(1)}) rotate(${(Math.sin(s * 0.8) * 2).toFixed(2)} 200 200)`);
      el.shadow.setAttribute('rx', (90 - bob * 1.5).toFixed(1));
      el.halo.setAttribute('r', (170 + lvl * 60).toFixed(1));
      let open = 1;
      if (t > blinkAt) { const k = (t - blinkAt) / 140; open = k < 1 ? Math.abs(1 - 2 * k) : 1; if (k >= 1) blinkAt = t + 2200 + Math.random() * 2500; }
      const lookX = think ? Math.sin(s * 2) * 10 : Math.sin(s * 0.7) * 5, lookY = think ? -10 : 0;
      for (const [e, x] of [[el.eyeL, 160], [el.eyeR, 240]]) {
        e.setAttribute('cx', (x + lookX).toFixed(1)); e.setAttribute('cy', 165 + lookY);
        e.setAttribute('ry', Math.max(2, (st === 'speaking' ? 18 : 20) * open * (think ? 0.55 : 1)).toFixed(1));
        e.setAttribute('rx', (17 + (st === 'listening' ? lvl * 4 : 0)).toFixed(1));
      }
      el.dots.style.display = think ? '' : 'none';
      if (think) { dots.forEach((d, i) => d.setAttribute('cy', (222 - Math.max(0, Math.sin(s * 6 - i * 0.8)) * 8).toFixed(1))); el.mouth.setAttribute('d', ''); }
      else if (st === 'speaking') {
        let d = 'M165 222';
        for (let x = 0; x <= 70; x += 3.5) d += ` L${165 + x} ${(222 + Math.sin(x / 70 * Math.PI) * Math.sin(x * 0.22 + s * 12) * (2 + lvl * 11)).toFixed(1)}`;
        el.mouth.setAttribute('d', d);
      } else if (st === 'error') el.mouth.setAttribute('d', 'M175 228 Q200 212 225 228');
      else el.mouth.setAttribute('d', `M172 216 Q200 ${(236 + lvl * 8).toFixed(1)} 228 216`);
      rings.forEach((r, i) => {
        if (st !== 'listening') { r.style.opacity = 0; return; }
        const k = (s * 0.6 + i / 3) % 1;
        r.setAttribute('r', (150 + k * 90).toFixed(1)); r.style.opacity = ((1 - k) * (0.35 + lvl * 0.5)).toFixed(2);
      });
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  function stop(text = '', error = false) {
    const c = conv; conv = null;
    if (c) {
      c.closing = true;
      clearTimeout(c.idle); clearTimeout(c.max); clearTimeout(c.settle); clearTimeout(c.pendTimer);
      if (c.openedAt) logUsage({ kind: 'stt', model: 'scribe_v2_realtime', seconds: Math.round((Date.now() - c.openedAt) / 100) / 10 });
      try { c.ws && c.ws.close(); } catch { /* */ }
      if (c.stream) c.stream.getTracks().forEach((t) => t.stop());
      try { c.ac && c.ac.close(); } catch { /* */ }
      try { c.outAc && c.outAc.close(); } catch { /* */ }
      if (c.audio) { c.audio.pause(); c.audio.removeAttribute('src'); }
      if (c.stopAudio) c.stopAudio();
      if (c.openedAt && !error) chime(false);
    }
    wakeBusy(false);
    if (text) {
      setState(error ? 'error' : 'listening', text);
      setTimeout(() => { if (!conv) setState('off'); }, error ? 6000 : 2500);
    } else setState('off');
  }

  function logClaude(r) {
    const u = r.usage || {};
    logUsage({ kind: 'claude', model: r.model, input_tokens: u.input_tokens || 0, cache_read: u.cache_read_input_tokens || 0, cache_write: u.cache_creation_input_tokens || 0, output_tokens: u.output_tokens || 0 });
  }
  function logUsage(row) {
    sb().from('assistant_usage').insert({ device: (window.Auth.user || {}).displayName, ...row }).then(() => {}, () => {});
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
    const el = $('#asstMemory'); if (!el || window.Dash.tab() !== 'indstillinger') return;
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
    const rows = data || [];
    const usd = rows.reduce((s, r) => s + costUsd(r), 0);
    const turns = rows.filter((r) => r.kind === 'tts').length;
    el.textContent = `Brugt i ${from.toLocaleDateString(LOCALE, { month: 'long' })}: ca. ${(usd * USD_DKK).toFixed(2).replace('.', ',')} kr. (${turns} svar)`;
  }

  let voicesLoaded = false;
  async function loadVoices() {
    const sel = $('#asstVoice'); if (!sel || voicesLoaded) return;
    try {
      const { voices } = await invoke({ action: 'voices' });
      voicesLoaded = true;
      sel.innerHTML = '<option value="">Første stemme i kontoen</option>' + voices.map((v) => `<option value="${esc(v.id)}">${esc(v.name)}${v.lang ? ` (${esc(v.lang)})` : ''}</option>`).join('');
      if (cfg.voice && !voices.some((v) => v.id === cfg.voice)) sel.insertAdjacentHTML('beforeend', `<option value="${esc(cfg.voice)}">${esc(cfg.voice)}</option>`);
      sel.value = cfg.voice || '';
    } catch { /* nøglen mangler; vises i status */ }
  }

  async function renderSettings() {
    $('#asstOn').checked = cfg.on;
    $('#asstWake').checked = cfg.wake;
    $('#asstName').value = cfg.name;
    $('#asstBrain').value = cfg.brain;
    $('#asstMore').hidden = !cfg.on;
    renderWakeStatus(es && es.readyState === 1 ? 'ok' : es ? '' : 'fejl');
    const st = $('#asstKeyStatus');
    st.textContent = 'Tjekker…';
    const { data, error } = await sb().functions.invoke('assistent', { method: 'GET' });
    const miss = error ? [] : [!data.claude && 'Claude (ANTHROPIC_API_KEY)', !data.elevenlabs && 'ElevenLabs (ELEVENLABS_API_KEY)'].filter(Boolean);
    st.textContent = error ? '⚠️ Funktionen "assistent" findes ikke i Supabase endnu.'
      : miss.length ? `⚠️ Mangler nøgle i Supabase: ${miss.join(' og ')}.` : '✅ Claude og ElevenLabs er sat op.';
    if (!error && data.elevenlabs) loadVoices();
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
    $('#asstBrain').addEventListener('change', (e) => { cfg.brain = e.target.value; saveCfg(); });
    $('#asstTry').addEventListener('click', async () => {
      const b = $('#asstTry'); b.disabled = true;
      const c = { busy: true };
      try { await speak(c, `Hej, jeg hedder ${cfg.name}. Sådan lyder jeg, når jeg taler dansk.`); } catch (e) { $('#asstUsage').textContent = (e && e.message) || 'Fejl'; }
      if (!conv) setState('off');
      b.disabled = false;
    });
    $('#asstMemory').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-forget]'); if (!b) return;
      await sb().from('assistant_memory').delete().eq('id', b.dataset.forget);
      renderMemory();
    });
    document.addEventListener('dash:settings', () => { if (window.Auth.user) renderSettings(); });
    window.Auth.onReady(() => { renderButton(); wakeConnect(); });
  }

  window.Assistant = { start, stop, get active() { return !!conv; } };
})();
