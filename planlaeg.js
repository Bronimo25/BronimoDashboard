// 🗓️ Planlæg: familiens uge som en tavle (rækker: Rune, Lærke, børn og fælles, bil, aftensmad), måned, og fri/ferie.
// Tryk på en dag viser den time for time. På mobil: den valgte dag øverst og resten af ugen kort nedenunder.
// Aftaler hentes fra Supabase-funktionen "kalender" (iCloud + Outlook-links) med ?from=&days= (op til 200 dage i ét kald;
// ældre udgave af funktionen: højst 42 dage pr. kald).
// Bil, fast bil pr. ugedag, egne fridage og hvem-ejer-hvilken-kalender ligger i plan_car, plan_car_weekly,
// plan_free og plan_settings (migration 20261214210000_planlaeg.sql). Live på alle skærme via Realtime.
// Bil-linjen vises også øverst i Familiens kalender på Hjem (#carLine).
(() => {
  'use strict';
  const { LOCALE, $, esc, cap, addDays } = window.Dash;
  const sb = () => window.sb;
  const card = $('#planCard'); if (!card) return;

  const DEF_PEOPLE = [{ name: 'Rune' }, { name: 'Lærke' }];
  const KIDS = { name: 'Børn' };
  const NONE = 'none';
  const SHARED = 'Fælles';
  const H0 = 6; const H1 = 22; // dagen time for time viser mindst 06–22
  const WORK0 = 8; const WORK1 = 16; // "optaget" = aftale i tidsrummet 08–16
  const FREE_RE = /\b(ferie\w*|\w*ferie|fri|fridag\w*|afspadser\w*|orlov|omsorgsdag\w*|feriefridag\w*|holiday|vacation|out of office|ooo|day off|pto)\b/i;
  const VAC_RE = /ferie|holiday|vacation/i;
  const ONLINE_RE = /teams|zoom|online|google meet|hjemme|hjemmefra|remote|microsoft/i;
  const WD = ['Mandag', 'Tirsdag', 'Onsdag', 'Torsdag', 'Fredag', 'Lørdag', 'Søndag'];
  const WD_S = ['Man', 'Tir', 'Ons', 'Tor', 'Fre', 'Lør', 'Søn'];
  const HIDDEN_KEY = 'bronimo.calendar.hidden'; // kalendere slået fra på Hjem
  const MONTHS = ['januar', 'februar', 'marts', 'april', 'maj', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'december'];
  const VIEW_KEY = 'bronimo.plan.view';
  const OK_KEY = 'bronimo.plan.okConflicts';

  let people = DEF_PEOPLE.slice();
  let settings = {}; // { cals: { Rune: [...], Lærke: [...] } }
  let calendars = [];
  let carDays = new Map(); // 'YYYY-MM-DD' -> driver
  let carWeekly = new Map(); // 1..7 -> driver
  let free = []; // rækker fra plan_free
  let places = new Map(); // 'YYYY-MM-DD|Navn' -> 'kontor' | 'hjemme' | 'fri' | 'ingen'
  let placesWeekly = new Map(); // '1|Navn' -> sted (1 = mandag)
  let view = localStorage.getItem(VIEW_KEY) === 'month' ? 'month' : 'week';
  let anchor = today0(); // dagen der vises omkring (på mobil også den valgte dag)
  let status = 'Henter…'; let dbError = '';
  const ranges = new Map(); // nøgle -> { at, from, to, events }
  let okConflicts = new Set(JSON.parse(localStorage.getItem(OK_KEY) || '[]'));

  /* ---------- Datoer ---------- */
  function today0() { const d = new Date(); d.setHours(0, 0, 0, 0); return d; }
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const fromIso = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const wd = (d) => (d.getDay() + 6) % 7; // 0 = mandag
  const monday = (d) => addDays(d, -wd(d));
  const hm = (d) => d.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
  const dshort = (d) => `${d.getDate()}. ${MONTHS[d.getMonth()].slice(0, 3)}`;
  function isoWeek(d) {
    const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
    return Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 86400000 + 1) / 7);
  }
  function rangeTxt(a, b) {
    if (iso(a) === iso(b)) return `${cap(WD[wd(a)].toLowerCase())} ${dshort(a)}`;
    if (a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear()) return `${a.getDate()}.–${dshort(b)}`;
    return `${dshort(a)} – ${dshort(b)}`;
  }
  const workdays = (a, b) => { let n = 0; for (let d = new Date(a); d <= b; d = addDays(d, 1)) if (wd(d) < 5) n++; return n; };

  /* ---------- Aftaler ---------- */
  const parse = (e) => {
    if (e.allDay) {
      const [y, m, d] = e.start.split('-').map(Number);
      const [y2, m2, d2] = e.end.split('-').map(Number);
      return { ...e, s: new Date(y, m - 1, d), e: new Date(y2, m2 - 1, d2) };
    }
    return { ...e, s: new Date(e.start), e: new Date(e.end) };
  };
  // Sidste gode aftaler gemmes lokalt (vises straks ved opstart og bevares ved fejl). Advarslen vises først,
  // når data er over STALE_MS gamle; ellers prøves der stille igen i baggrunden.
  const CACHE_KEY = 'bronimo.plan.cache';
  const STALE_MS = 60 * 60 * 1000;
  const RETRY = [30, 60, 120, 300];
  let goodAt = 0; let tries = 0; let retryTimer = null; let maxDays = 0; let loading = null;
  const rangeKey = (from, days) => `${iso(from)}:${days}`;
  function storeRange(key, r, raw) {
    // Den nye periode erstatter ældre perioder, den dækker, så slettede aftaler ikke bliver hængende
    // (og den lokalt gemte kopi fra opstarten, at = 0)
    for (const [k, o] of ranges) if (k !== key && (o.at === 0 || (o.from >= r.from && o.to <= r.to))) ranges.delete(k);
    ranges.set(key, r);
    if (ranges.size > 10) ranges.delete(ranges.keys().next().value);
    if (raw) try { localStorage.setItem(CACHE_KEY, JSON.stringify({ at: r.at, from: iso(r.from), days: raw.days, events: raw.events, calendars })); } catch { /* fuld */ }
  }
  try {
    const c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
    if (c && c.events && Date.now() - c.at < 7 * 86400000) {
      const [y, m, d] = c.from.split('-').map(Number); const from = new Date(y, m - 1, d);
      ranges.set(rangeKey(from, c.days), { at: 0, from, to: addDays(from, c.days), events: c.events.map(parse) }); // at 0 = hentes igen
      if (c.calendars) calendars = c.calendars;
      goodAt = c.at; status = '';
    }
  } catch { /* ignorer */ }

  let freshNext = false; // lige efter en rettelse hentes der uden om den fælles cache
  async function invoke(from, days, retry = true) {
    const fresh = freshNext ? '&fresh=1' : ''; freshNext = false;
    const { data, error } = await sb().functions.invoke(`kalender?from=${iso(from)}&days=${days}${fresh}`, { method: 'GET' });
    if (error) {
      const st = error.context && error.context.status;
      if (retry && (!st || st >= 500)) { await new Promise((r) => setTimeout(r, 2500)); return invoke(from, days, false); }
      throw new Error('Kalenderen svarer ikke');
    }
    if (!data.configured) throw new Error('Kalenderen er ikke sat op endnu (⚙️ Indstillinger).');
    if (data.errors && data.errors.length) throw new Error(`Kunne ikke hente: ${data.errors.join(', ')}`);
    return data;
  }
  async function fetchRange(from, days, force = false) {
    const key = rangeKey(from, days);
    const hit = ranges.get(key);
    if (!force && hit && Date.now() - hit.at < 10 * 60 * 1000) return hit;
    const data = await invoke(from, days);
    maxDays = data.maxDays || 42; // ældre udgave af funktionen siger det ikke og giver højst 42 dage
    const got = Math.min(days, maxDays);
    const at = data.fetchedAt ? Math.min(Date.now(), new Date(data.fetchedAt).getTime()) : Date.now();
    const r = { at, from, to: addDays(from, got), events: (data.events || []).map(parse) };
    if (data.calendars) calendars = data.calendars;
    storeRange(key, r, { days: got, events: data.events || [] });
    return r;
  }
  // Alle hentede aftaler, uden dubletter (samme aftale kan ligge i flere perioder)
  function allEvents() {
    const seen = new Set(); const out = [];
    for (const r of ranges.values()) for (const e of r.events) {
      const k = `${e.calendar}|${e.uid || e.title}|${e.start}`;
      if (!seen.has(k)) { seen.add(k); out.push(e); }
    }
    return out;
  }
  const special = (n) => /^madplan$/i.test(n.trim()) || /tømning|skrald|affald/i.test(n);

  /* ---------- Hvem ejer hvilke kalendere ---------- */
  function calsOf(name) {
    const set = settings.cals && settings.cals[name];
    if (Array.isArray(set)) return set;
    const n = name.toLowerCase();
    return calendars.filter((c) => c.name.toLowerCase().includes(n)).map((c) => c.name);
  }
  const ownerOf = (cal) => people.find((p) => calsOf(p.name).includes(cal));
  const colorOf = (name) => window.People.color(name);

  const isFreeEv = (e) => FREE_RE.test(e.title || '') && (e.allDay || (e.e - e.s) >= 6 * 3600 * 1000);
  const onDay = (e, d) => { const n = addDays(d, 1); return e.s < n && (e.e > d || (e.allDay && iso(e.s) === iso(d))); };

  const rawKey = (e) => `${e.calendar}|${e.uid || e.title}|${e.start}`;
  const evBy = (k) => allEvents().find((e) => rawKey(e) === k);

  // Fri/ferie-perioder: egne (plan_free), fra personens kalendere og skoleferie o.l. fra andre kalendere
  function freePeriods() {
    const out = [];
    for (const f of free) {
      const who = f.person === 'Begge' ? people.map((p) => p.name) : [f.person];
      for (const w of who) out.push({ person: w, kind: f.kind, title: f.title || (f.kind === 'ferie' ? 'Ferie' : 'Fri'), a: fromIso(f.start_date), b: fromIso(f.end_date), src: 'Tilføjet her', id: f.id, parts: [`f:${f.id}`] });
    }
    for (const e of allEvents()) {
      if (special(e.calendar) || !isFreeEv(e)) continue;
      const parts = [`e:${rawKey(e)}`];
      const owner = ownerOf(e.calendar);
      const a = new Date(e.s); a.setHours(0, 0, 0, 0);
      const b = e.allDay ? addDays(e.e, -1) : (() => { const x = new Date(e.e); x.setHours(0, 0, 0, 0); return x; })();
      if (owner) out.push({ person: owner.name, kind: VAC_RE.test(e.title) ? 'ferie' : 'fri', title: e.title, a, b: b < a ? a : b, src: e.calendar, parts });
      else if (e.allDay && VAC_RE.test(e.title)) out.push({ person: KIDS.name, kind: 'ferie', title: e.title, a, b: b < a ? a : b, src: e.calendar, parts });
    }
    // Ingen dubletter (Rune 14. dec): perioder for samme person, der overlapper, lægges sammen til én,
    // fx "Ferie" i både privat- og arbejdskalenderen eller tastet her. Ferie vinder over fri, kalenderens titel over den tastede.
    const merged = [];
    for (const p of out.sort((x, y) => x.person.localeCompare(y.person) || x.a - y.a)) {
      const m = merged.find((q) => q.person === p.person && q.a <= p.b && q.b >= p.a);
      if (!m) { merged.push({ ...p }); continue; }
      m.parts = [...m.parts, ...p.parts];
      if (p.a < m.a) m.a = p.a;
      if (p.b > m.b) m.b = p.b;
      if (p.kind === 'ferie' && m.kind !== 'ferie') { m.kind = 'ferie'; m.title = p.title; if (!p.id) m.src = p.src; }
      else if (m.id && !p.id && p.kind === m.kind) { m.title = p.title; m.src = p.src; }
      if (!m.id && p.id) m.id = p.id;
    }
    return merged.sort((x, y) => x.a - y.a);
  }

  /* ---------- En dag ---------- */
  function timedOf(name, d) {
    const cals = calsOf(name);
    return allEvents().filter((e) => !e.allDay && cals.includes(e.calendar) && !isFreeEv(e) && onDay(e, d)).sort((a, b) => a.s - b.s);
  }
  function allDayOf(name, d) {
    const cals = calsOf(name);
    return allEvents().filter((e) => e.allDay && cals.includes(e.calendar) && !isFreeEv(e) && onDay(e, d));
  }

  // Børn og fælles: alt fra de kalendere, der hverken er Runes eller Lærkes (undtagen madplan, affald, skoleferie og dem, der er slået fra på Hjem)
  const KID_NAMES = ['Filippa', 'William'];
  const kidOf = (e) => {
    const color = (n) => window.People.color(n);
    for (const txt of [e.calendar, e.title]) { const c = window.People.is(txt || '') && window.People.color(txt); const k = c && KID_NAMES.find((n) => color(n) === c); if (k) return k; }
    return SHARED;
  };
  function restOf(d) {
    let hidden = []; try { hidden = JSON.parse(localStorage.getItem(HIDDEN_KEY) || '[]'); } catch { /* ignorer */ }
    return allEvents().filter((e) => !special(e.calendar) && !ownerOf(e.calendar) && !hidden.includes(e.calendar) && !(e.allDay && VAC_RE.test(e.title || '')) && onDay(e, d))
      .sort((a, b) => (b.allDay - a.allDay) || a.s - b.s).map((e) => ({ ...e, who: kidOf(e) }));
  }
  const mealOn = (d) => { const e = allEvents().find((x) => /^madplan$/i.test(x.calendar.trim()) && onDay(x, d)); return e ? e.title : ''; };
  // Måneden viser ikke almindelige møder i arbejdstiden fra arbejdskalenderne (Outlook-links), ellers drukner resten
  function monthEvents(d) {
    const feeds = new Set(calendars.filter((c) => c.feed).map((c) => c.name));
    const w0 = new Date(d); w0.setHours(7); const w1 = new Date(d); w1.setHours(17);
    const own = people.flatMap((p) => [...allDayOf(p.name, d), ...timedOf(p.name, d)].map((e) => ({ ...e, who: p.name })))
      .filter((e) => e.allDay || !feeds.has(e.calendar) || wd(d) >= 5 || e.s < w0 || e.e > w1);
    return [...own, ...restOf(d)].sort((a, b) => (b.allDay - a.allDay) || a.s - b.s);
  }
  // Klokkeslæt på netop den dag (aftaler kan gå over midnat)
  function timeTxt(e, d) {
    const n = addDays(d, 1); const before = e.s < d; const after = e.e > n;
    if (e.allDay || (before && after)) return 'Hele dagen';
    return `${before ? '' : hm(e.s)}–${after ? '' : hm(e.e)}`;
  }

  // Bløde ikoner til dagsmærkerne (Runes ønske 14. dec: emojierne var kedelige). Samme stil som vejrikonerne.
  if (!document.getElementById('plDefs')) {
    document.body.insertAdjacentHTML('beforeend', `<svg id="plDefs" width="0" height="0" style="position:absolute" aria-hidden="true"><defs>
      <radialGradient id="plSun" cx="40%" cy="35%" r="70%"><stop offset="0" stop-color="#ffe98a"/><stop offset=".6" stop-color="#ffc93c"/><stop offset="1" stop-color="#ffa51f"/></radialGradient>
      <radialGradient id="plGlow"><stop offset=".5" stop-color="#ffd54a" stop-opacity=".45"/><stop offset="1" stop-color="#ffd54a" stop-opacity="0"/></radialGradient>
      <linearGradient id="plBlue" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6ea2ff"/><stop offset="1" stop-color="#2f6fe4"/></linearGradient>
      <linearGradient id="plPink" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff8fbb"/><stop offset="1" stop-color="#d6457a"/></linearGradient>
      <linearGradient id="plLeaf" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7ee08f"/><stop offset="1" stop-color="#1f9d55"/></linearGradient>
      <linearGradient id="plTrunk" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#c98a4b"/><stop offset="1" stop-color="#8a5a2b"/></linearGradient>
      <linearGradient id="plSea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7fd6ff"/><stop offset="1" stop-color="#2f9be0"/></linearGradient>
      <linearGradient id="plHouse" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5fd0d6"/><stop offset="1" stop-color="#0e8a94"/></linearGradient>
      <linearGradient id="plRoof" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff9a6b"/><stop offset="1" stop-color="#e2573a"/></linearGradient>
      <linearGradient id="plCar" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8db4ff"/><stop offset="1" stop-color="#3a6fd8"/></linearGradient>
      <linearGradient id="plRed" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff7b7b"/><stop offset="1" stop-color="#e02f2f"/></linearGradient>
      <filter id="plShadow" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="1.4" stdDeviation="1.3" flood-color="#2a3a5c" flood-opacity=".28"/></filter>
    </defs></svg>`);
  }
  const PSUN = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r * 1.6}" fill="url(#plGlow)"/><circle cx="${x}" cy="${y}" r="${r}" fill="url(#plSun)" filter="url(#plShadow)"/>`;
  const PERSON = (x, g) => `<g filter="url(#plShadow)" fill="url(#${g})"><circle cx="${x}" cy="33" r="8"/><path d="M${x - 13} 58 a13 13 0 0 1 26 0 Z"/></g>`;
  const ICON = {
    // To personer med en sol bag sig
    bothfree: PSUN(44, 18, 10) + PERSON(25, 'plBlue') + PERSON(41, 'plPink'),
    // Palme ved vandet
    ferie: `<path d="M4 54 q10-6 20 0 t20 0 t20 0 V64 H4Z" fill="url(#plSea)"/>${PSUN(50, 16, 8)}<path d="M30 56 q-2-18 4-34" stroke="url(#plTrunk)" stroke-width="5" fill="none" stroke-linecap="round"/><g fill="url(#plLeaf)" filter="url(#plShadow)"><path d="M34 22 q-14-8-24 2 q12-2 24-2Z"/><path d="M34 22 q12-12 24-4 q-12 0-24 4Z"/><path d="M34 22 q-4-14 6-18 q-4 8-6 18Z"/><path d="M34 22 q-10 4-12 16 q6-10 12-16Z"/><path d="M34 22 q10 2 14 14 q-6-8-14-14Z"/></g>`,
    // Sol med lille smil
    fri: `${PSUN(32, 32, 16)}<path d="M25 35 q7 7 14 0" stroke="#b86a00" stroke-width="2.6" fill="none" stroke-linecap="round"/><circle cx="26" cy="28" r="2" fill="#b86a00"/><circle cx="38" cy="28" r="2" fill="#b86a00"/>`,
    // Hus med en skærm i vinduet (hjemmekontor)
    home: `<g filter="url(#plShadow)"><path d="M12 30 L32 12 L52 30 V54 a3 3 0 0 1-3 3 H15 a3 3 0 0 1-3-3Z" fill="url(#plHouse)"/><path d="M7 31 L32 9 L57 31" stroke="url(#plRoof)" stroke-width="6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></g><rect x="21" y="32" width="22" height="14" rx="2.5" fill="#fff"/><rect x="24" y="35" width="16" height="8" rx="1" fill="#bfeef1"/><rect x="28" y="48" width="8" height="3" rx="1.5" fill="#fff"/>`,
    // Bil med rødt udråbstegn
    warn: `<g filter="url(#plShadow)"><path d="M8 44 v-6 q0-4 4-5 l6-10 q2-3 6-3 h14 q4 0 6 3 l6 10 q4 1 4 5 v6 q0 3-3 3 H11 q-3 0-3-3Z" fill="url(#plCar)"/></g><path d="M21 31 l4-7 h12 l4 7Z" fill="#dff0ff"/><circle cx="18" cy="47" r="5.5" fill="#33415c"/><circle cx="44" cy="47" r="5.5" fill="#33415c"/><circle cx="18" cy="47" r="2" fill="#cfd6e3"/><circle cx="44" cy="47" r="2" fill="#cfd6e3"/><g filter="url(#plShadow)"><circle cx="50" cy="16" r="11" fill="url(#plRed)"/></g><rect x="48.4" y="9" width="3.2" height="9" rx="1.6" fill="#fff"/><circle cx="50" cy="21.6" r="1.9" fill="#fff"/>`,
  };
  const ico = (k) => `<svg class="pl-ico" viewBox="0 0 64 64" aria-hidden="true">${ICON[k]}</svg>`;
  // Kontor/Hjemme/Fri trykket ind på dashboardet (en dag vinder over den faste ugedag)
  const PLACES = { kontor: { em: '🏢', txt: 'Kontor' }, hjemme: { em: '🏠', txt: 'Hjemmekontor' }, fri: { em: '😎', txt: 'Fri' } };
  function placeOn(name, d) {
    const k = `${iso(d)}|${name}`;
    if (places.has(k)) { const v = places.get(k); return { v: v === 'ingen' ? null : v, fixed: false, set: true }; }
    const w = placesWeekly.get(`${wd(d) + 1}|${name}`);
    return { v: w || null, fixed: !!w };
  }
  function freeOn(name, d, periods) {
    const f = periods.find((p) => p.person === name && p.a <= d && p.b >= d); if (f) return f;
    if (placeOn(name, d).v === 'fri') return { person: name, kind: 'fri', title: 'Fri', a: d, b: d, src: 'Planlæg' };
    return null;
  }
  // 'ferie' | 'fri' | 'busy' | 'weekend' | 'none'
  function dayState(name, d, periods) {
    const f = freeOn(name, d, periods); if (f) return { st: f.kind, f };
    const w0 = new Date(d); w0.setHours(WORK0); const w1 = new Date(d); w1.setHours(WORK1);
    const pl = placeOn(name, d).v;
    if (pl === 'hjemme') return { st: 'home' };
    if (pl === 'kontor') return { st: 'busy' };
    const work = timedOf(name, d).filter((e) => e.s < w1 && e.e > w0);
    if (work.length) return { st: work.every(atHome) ? 'home' : 'busy' };
    return { st: wd(d) >= 5 ? 'weekend' : 'none' };
  }
  // Hjemmearbejde: alle dagens aftaler er hjemme/online
  const HOME_RE = /hjemme|hjemmefra|hjemmearbejde|remote|home office/i;
  const atHome = (e) => HOME_RE.test(e.title || '') || HOME_RE.test(e.location || '');
  const isOff = (st) => st === 'ferie' || st === 'fri' || st === 'weekend';

  function driverOn(d) {
    const k = iso(d);
    if (carDays.has(k)) return { v: carDays.get(k), fixed: false };
    if (carWeekly.has(wd(d) + 1)) return { v: carWeekly.get(wd(d) + 1), fixed: true };
    return { v: null };
  }
  // Begge skal afsted samtidig på hver sit sted (begge aftaler har et sted, og stederne er forskellige)
  function conflicts(d) {
    if (people.length < 2) return [];
    const [p1, p2] = people;
    const place = (e) => (e.location || '').trim();
    const away = (e) => place(e) && !ONLINE_RE.test(place(e));
    // Hjemme = ingen af dagens aftaler kræver bil; Kontor = afsted 08–16, også uden aftaler i kalenderen
    const goes = (name) => {
      const pl = placeOn(name, d).v;
      if (pl === 'hjemme' || pl === 'fri') return [];
      const evs = timedOf(name, d).slice();
      if (pl === 'kontor') {
        const s0 = new Date(d); s0.setHours(WORK0); const s1 = new Date(d); s1.setHours(WORK1);
        if (!evs.some((e) => away(e) && e.s < s1 && e.e > s0)) evs.push({ title: 'Kontor', location: 'Kontoret', s: s0, e: s1, virtual: true });
      }
      return evs;
    };
    const out = [];
    for (const a of goes(p1.name)) for (const b of goes(p2.name)) {
      if (!(a.s < b.e && b.s < a.e) || !away(a) || !away(b)) continue;
      if (place(a).toLowerCase() === place(b).toLowerCase()) continue;
      out.push({ a, b, s: a.s > b.s ? a.s : b.s, e: a.e < b.e ? a.e : b.e });
    }
    return out;
  }
  const conflictKey = (d) => iso(d);
  // Kræver svar: en konflikt i dag eller frem, som I ikke har valgt bil til for netop den dag (en fast ugedag er ikke et svar)
  const needsCar = (d, conf) => conf.length > 0 && d >= today0() && !carDays.has(iso(d)) && !okConflicts.has(conflictKey(d));

  /* ---------- Hent ---------- */
  function viewRange() {
    if (view === 'week') return { from: monday(anchor), days: 7 };
    const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
    return { from: monday(first), days: 42 };
  }
  function loadEvents(force = false) {
    if (loading) return loading.then(() => loadEvents(force));
    loading = doLoadEvents(force).finally(() => { loading = null; });
    return loading;
  }
  async function doLoadEvents(force) {
    // Den viste uge/måned + de næste ca. 4 måneder (fri/ferie og bil på Hjem) i ét kald.
    // Ældre udgave af funktionen giver højst 42 dage pr. kald: så hentes der i bidder som før.
    const t = today0();
    const v = viewRange();
    const start = v.from < t ? v.from : t;
    const end = [addDays(v.from, v.days), addDays(t, 126)].reduce((x, y) => (x > y ? x : y));
    const days = Math.round((end - start) / 86400000);
    try {
      // Allerede hentet for nylig (fx ved bladring i uger): intet kald
      const fresh = (a, b) => !force && [...ranges.values()].some((r) => r.at && Date.now() - r.at < 10 * 60 * 1000 && r.from <= a && r.to >= b);
      if (fresh(v.from, addDays(v.from, v.days)) && fresh(t, addDays(t, 126))) { /* intet nyt */ }
      else if (fresh(t, addDays(t, 126))) await fetchRange(v.from, Math.min(v.days, maxDays || 42));
      else if (!maxDays || maxDays >= days) await fetchRange(start, days, force);
      if (maxDays && maxDays < days) await Promise.all([fetchRange(v.from, v.days, force), ...[0, 42, 84].map((o) => fetchRange(addDays(t, o), 42, force))]);
      goodAt = Math.max(goodAt, ...[...ranges.values()].map((r) => r.at)); tries = 0; clearTimeout(retryTimer);
      status = '';
      window.Dash.cardStatus('plan', 'ok');
    } catch (e) {
      status = ranges.size ? '' : e.message;
      tries++;
      clearTimeout(retryTimer);
      retryTimer = setTimeout(() => loadEvents(true), RETRY[Math.min(tries, RETRY.length) - 1] * 1000);
      const old = !goodAt || Date.now() - goodAt > STALE_MS;
      if (old) {
        const when = goodAt ? new Date(goodAt).toLocaleString(LOCALE, { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : '';
        window.Dash.cardStatus('plan', 'error', goodAt ? `Ikke opdateret siden ${when}` : e.message, () => loadEvents(true));
      } else window.Dash.cardStatus('plan', 'ok');
    }
    render();
  }
  async function loadDb() {
    try {
      const [k, c, w, f, s] = await Promise.all([
        sb().from('chores_kids').select('*').order('position'),
        sb().from('plan_car').select('day,driver').gte('day', iso(addDays(today0(), -120))),
        sb().from('plan_car_weekly').select('weekday,driver'),
        sb().from('plan_free').select('*').order('start_date'),
        sb().from('plan_settings').select('data').eq('id', 1).maybeSingle(),
      ]);
      if (!k.error && k.data) {
        const adults = k.data.filter((x) => x.adult);
        const pick = DEF_PEOPLE.map((p) => { const r = adults.find((a) => a.name === p.name); return r ? { name: r.name } : p; });
        people = pick;
      }
      const err = [c, w, f, s].find((r) => r.error);
      if (err) throw err.error;
      carDays = new Map(c.data.map((r) => [r.day, r.driver]));
      carWeekly = new Map(w.data.map((r) => [r.weekday, r.driver]));
      free = f.data || [];
      settings = (s.data && s.data.data) || {};
      dbError = '';
      // Kontor/Hjemme/Fri (egen tabel, så resten virker, selv om den mangler)
      const [pd, pw] = await Promise.all([
        sb().from('plan_place').select('day,person,place').gte('day', iso(addDays(today0(), -120))),
        sb().from('plan_place_weekly').select('weekday,person,place'),
      ]);
      if (!pd.error && !pw.error) {
        places = new Map(pd.data.map((r) => [`${r.day}|${r.person}`, r.place]));
        placesWeekly = new Map(pw.data.map((r) => [`${r.weekday}|${r.person}`, r.place]));
      }
    } catch (e) {
      dbError = `Bil og fridage kan ikke gemmes endnu (${e.message || e}).`;
    }
    render();
  }

  /* ---------- Tegn ---------- */
  function render() {
    renderMain();
    renderFree();
    renderCarLine();
  }

  function head() {
    const v = viewRange();
    $('#planLabel').textContent = view === 'week'
      ? `Uge ${isoWeek(v.from)} · ${rangeTxt(v.from, addDays(v.from, 6))}`
      : `${cap(MONTHS[anchor.getMonth()])} ${anchor.getFullYear()}`;
    card.querySelectorAll('[data-pview]').forEach((b) => b.classList.toggle('active', b.dataset.pview === view));
  }

  const dot = (name, cls = '') => `<span class="pl-av ${cls}" style="background:${esc(colorOf(name))}">${name === SHARED ? '♥' : esc(name[0])}</span>`;

  // Bil: ét tryk vælger for dagen. Tryk på den valgte åbner arket, hvor den kan gøres fast eller fjernes.
  function carSeg(d, conf) {
    const dr = driverOn(d); const k = iso(d);
    return `<div class="pl-seg${needsCar(d, conf) ? ' warn' : ''}" role="group" aria-label="Hvem har bilen ${WD[wd(d)].toLowerCase()}?">`
      + [...people.map((p) => p.name), NONE].map((n) => { const on = dr.v === n; return `<button type="button" class="${on ? 'on' : ''}${n === NONE ? ' n' : ''}"${n === NONE ? '' : ` style="--c:${esc(colorOf(n))}"`} data-drive="${k}|${esc(n)}" aria-pressed="${on}">${n === NONE ? 'Ingen' : esc(n)}${on && dr.fixed ? '<small>fast</small>' : ''}</button>`; }).join('') + '</div>';
  }

  // Hvor er personen den dag: fri/ferie, Kontor/Hjemme (valgt eller set i kalenderen), weekend, eller ikke valgt
  function placeChip(name, d, periods) {
    const f = freeOn(name, d, periods); const pl = placeOn(name, d).v;
    let c; let t;
    if (f) { c = f.kind; t = `${ico(f.kind)}${esc(f.title)}`; }
    else if (pl === 'kontor') { c = 'kontor'; t = '🏢 Kontor'; }
    else if (pl === 'hjemme' || dayState(name, d, periods).st === 'home') { c = 'hjemme'; t = `${ico('home')}Hjemme`; }
    else if (wd(d) >= 5) { c = 'weekend'; t = 'Weekend'; }
    else { c = 'none'; t = '＋ Hvor?'; }
    return `<button type="button" class="pl-chip ${c}" data-place="${iso(d)}|${esc(name)}">${t}</button>`;
  }

  const row = (e, d, who, hot, avatar) => `<div class="pl-row${hot ? ' hot' : ''}" style="--c:${esc(colorOf(who))}">${avatar ? dot(who, 'sm') : ''}<b>${timeTxt(e, d)}</b><span class="ti">${esc(e.title)}</span>${e.location ? `<small>${esc(e.location)}</small>` : ''}</div>`;
  const hotSet = (d, conf) => new Set(d < today0() || okConflicts.has(conflictKey(d)) ? [] : conf.flatMap((x) => [x.a, x.b]));
  const personRows = (name, d, conf) => { const hot = hotSet(d, conf); return [...allDayOf(name, d), ...timedOf(name, d)].map((e) => row(e, d, name, hot.has(e))); };
  const kidsFree = (d, periods) => periods.find((p) => p.person === KIDS.name && p.a <= d && p.b >= d);
  const restRows = (d) => restOf(d).map((e) => row(e, d, e.who, false, true));
  const kidsChip = (d, periods) => { const f = kidsFree(d, periods); return f ? `<span class="pl-chip ferie">${ico('ferie')}${esc(f.title)}</span>` : ''; };

  function weekHtml(days, confs, periods) {
    const t = today0();
    const cls = (d) => `${iso(d) === iso(t) ? ' today' : ''}${d < t ? ' past' : ''}`;
    const line = (label, cells) => `<div class="pl-lbl">${label}</div>${cells.join('')}`;
    const cell = (d, top, rows) => `<div class="pl-cell${cls(d)}" data-dayopen="${iso(d)}">${top}<div class="pl-rows">${rows.join('')}</div></div>`;
    const mine = people.map((p) => days.map((d, i) => personRows(p.name, d, confs[i])));
    const rest = days.map(restRows);
    // Rækkerne deler højden efter den travleste dag i hver
    const fr = [...mine, rest].map((r, i) => `minmax(0, ${Math.min(6, Math.max(1, ...r.map((x) => x.length))) + (i < people.length ? 2 : 1)}fr)`).join(' ');
    const b = batt();
    return `<div class="pl-week" style="grid-template-rows:auto ${fr} auto auto"><div></div>`
      + days.map((d) => `<button type="button" class="pl-day${cls(d)}" data-dayopen="${iso(d)}">${WD[wd(d)]}<small>${iso(d) === iso(t) ? 'i dag' : dshort(d)}</small></button>`).join('')
      + people.map((p, j) => line(`${dot(p.name)}${esc(p.name)}`, days.map((d, i) => cell(d, placeChip(p.name, d, periods), mine[j][i])))).join('')
      + line('🎒<span>Børn<small>og fælles</small></span>', days.map((d, i) => cell(d, kidsChip(d, periods), rest[i])))
      + line(b && b.pct != null ? `<button type="button" data-xpeng title="Åbn bilen">🚗<span>Bil<small>${b.charging ? '⚡ ' : ''}${Math.round(b.pct)} %${b.range != null ? ` · ${Math.round(b.range)} km` : ''}</small></span></button>` : '🚗<span>Bil</span>', days.map((d, i) => `<div class="pl-bil${cls(d)}">${carSeg(d, confs[i])}</div>`))
      + line('🍽️<span>Aftensmad</span>', days.map((d) => `<button type="button" class="pl-meal${cls(d)}" data-mad>${esc(mealOn(d)) || '<span class="mut">–</span>'}</button>`)) + '</div>';
  }

  // Mobil: syv dage som knapper, den valgte dag, og resten af ugen kort
  function mobileHtml(days, confs, periods) {
    const t = today0(); const i = wd(anchor); const d = days[i];
    const box = (top, rows) => `<div class="pl-box"><div class="top">${top}</div>${rows.join('')}</div>`;
    const strip = days.map((x) => {
      const who = [...people.filter((p) => timedOf(p.name, x).length || allDayOf(p.name, x).length).map((p) => p.name), ...new Set(restOf(x).map((e) => e.who))];
      return `<button type="button" class="${iso(x) === iso(d) ? 'on' : ''}${iso(x) === iso(t) ? ' today' : ''}" data-msel="${iso(x)}"><small>${WD_S[wd(x)]}</small>${x.getDate()}<i>${who.map((n) => `<s style="background:${esc(colorOf(n))}"></s>`).join('')}</i></button>`;
    }).join('');
    const where = (x) => {
      const w = people.map((p) => { const f = freeOn(p.name, x, periods); const st = dayState(p.name, x, periods).st; return f ? f.kind : st === 'home' ? 'hjemme' : st === 'busy' && placeOn(p.name, x).v === 'kontor' ? 'på kontoret' : st === 'weekend' ? 'weekend' : ''; });
      const parts = w.every((v) => v && v === w[0]) ? [w[0] === 'weekend' ? 'Weekend' : w[0] === 'hjemme' ? 'Begge hjemme' : w[0] === 'på kontoret' ? 'Begge på kontoret' : `Begge ${w[0]}`] : people.map((p, j) => (w[j] && w[j] !== 'weekend' ? `${p.name} ${w[j]}` : '')).filter(Boolean);
      const dr = driverOn(x).v; if (dr && dr !== NONE) parts.push(`${dr} har bilen`);
      return parts.join(' · ');
    };
    const rest = days.slice(i + 1).map((x) => {
      const evs = [...people.flatMap((p) => [...allDayOf(p.name, x), ...timedOf(p.name, x)]), ...restOf(x)].sort((a, b) => (b.allDay - a.allDay) || a.s - b.s);
      const sub = evs.slice(0, 3).map((e) => `${esc(e.title)}${e.allDay || e.s < x ? '' : ` ${hm(e.s)}`}`).join(' · ') + (evs.length > 3 ? ` · +${evs.length - 3} mere` : '');
      return `<button type="button" class="pl-rest${needsCar(x, confs[wd(x)]) ? ' warn' : ''}" data-msel="${iso(x)}"><b>${WD_S[wd(x)]} ${x.getDate()}</b><span>${esc(where(x)) || (evs.length ? '' : 'Ingen aftaler')}</span><small>${sub}</small></button>`;
    }).join('');
    const meal = mealOn(d); const kids = restRows(d); const kf = kidsChip(d, periods);
    return `<div class="pl-mob"><div class="pl-strip">${strip}</div>`
      + people.map((p) => box(`${dot(p.name)}${esc(p.name)}${placeChip(p.name, d, periods)}`, personRows(p.name, d, confs[i]))).join('')
      + (kids.length || kf ? box(`🎒 Børn og fælles${kf}`, kids) : '')
      + box('🚗 Bil', [carSeg(d, confs[i])])
      + (meal ? box(`🍽️ ${esc(meal)}`, []) : '')
      + `<button type="button" class="pill-btn" data-dayopen="${iso(d)}">Vis dagen time for time</button>`
      + (rest ? `<div class="pl-resth">Resten af ugen</div>${rest}` : '') + '</div>';
  }

  // Fri/ferie på en dag som ét mærke: hvem, og hvad det hedder (skoleferiens navn vinder)
  function bandOn(d, periods) {
    const on = periods.filter((p) => p.a <= d && p.b >= d);
    if (!on.length) return null;
    const who = [...new Set(on.map((p) => p.person))];
    const title = (on.find((p) => p.person === KIDS.name) || on.find((p) => p.kind === 'ferie') || on[0]).title;
    return { who, title, kind: on.some((p) => p.kind === 'ferie') ? 'ferie' : 'fri', key: `${who.slice().sort().join()}|${title}` };
  }
  function monthHtml(periods) {
    const t = today0();
    const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
    const start = monday(first);
    const weeks = Math.ceil((wd(first) + new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0).getDate()) / 7);
    let h = `<div class="pl-month" style="--weeks:${weeks}"><div class="wn"></div>${WD.map((x, i) => `<div class="wdn"><span>${x}</span><span>${WD_S[i]}</span></div>`).join('')}`;
    for (let i = 0; i < weeks * 7; i++) {
      const d = addDays(start, i);
      if (i % 7 === 0) h += `<div class="wn">${isoWeek(d)}</div>`;
      const b = bandOn(d, periods);
      const same = (n) => { const o = bandOn(addDays(d, n), periods); return o && o.key === b.key; };
      const open = b && (i % 7 === 0 || !same(-1)); const end = b && (i % 7 === 6 || !same(1));
      const home = people.filter((p) => placeOn(p.name, d).v === 'hjemme' && !freeOn(p.name, d, periods));
      h += `<button type="button" class="pl-mday2${d.getMonth() === anchor.getMonth() ? '' : ' out'}${iso(d) === iso(t) ? ' today' : ''}${b ? ` ${b.kind}` : wd(d) >= 5 ? ' we' : ''}" data-dayopen="${iso(d)}">`
        + `<div class="n">${d.getDate()}<span>${needsCar(d, conflicts(d)) ? ico('warn') : ''}${home.length ? `<span class="hj">${home.map((p) => dot(p.name, 'sm')).join('')}${ico('home')}</span>` : ''}</span></div>`
        + (b ? `<div class="pl-band${open ? ' s' : ''}${end ? ' e' : ''}">${open ? `${b.who.map((n) => dot(n, 'sm')).join('')}<span>${esc(b.title)}</span>` : '&nbsp;'}</div>` : '')
        + `<div class="pl-rows">${monthEvents(d).map((e) => `<div class="pl-mev" style="--c:${esc(colorOf(e.who))}">${dot(e.who, 'sm')}<span>${esc(e.title)}</span></div>`).join('')}</div></button>`;
    }
    return h + '</div>';
  }

  // Det der ikke er plads til, skjules bag "+N mere" (trykket åbner dagen)
  let fitted = ''; // pladsen, der sidst blev målt til: samme plads og samme indhold skal ikke måles om ved hvert faneskift
  const fitAgain = () => { if (fitted !== `${card.clientWidth}x${card.clientHeight}`) fitRows(); };
  function fitRows() {
    fitted = `${card.clientWidth}x${card.clientHeight}`;
    card.querySelectorAll('.pl-rows').forEach((el) => {
      const old = el.querySelector('.pl-more'); if (old) old.remove();
      const rows = [...el.children]; rows.forEach((r) => { r.hidden = false; });
      if (!el.clientHeight || el.scrollHeight <= el.clientHeight + 1) return;
      const more = document.createElement('div'); more.className = 'pl-more'; el.append(more);
      for (let n = rows.length - 1; n >= 0 && el.scrollHeight > el.clientHeight + 1; n--) { rows[n].hidden = true; more.textContent = `+${rows.length - n} mere`; }
    });
  }
  document.addEventListener('dash:tab', (e) => { if (e.detail === 'planlaeg') fitAgain(); });
  window.addEventListener('resize', () => { clearTimeout(fitRows.t); fitRows.t = setTimeout(fitRows, 150); });

  function renderMain() {
    head();
    const body = $('#planBody');
    if (status) { body.innerHTML = `<div class="cal-empty">${esc(status)}</div>`; $('#planAlerts').innerHTML = ''; return; }
    const periods = freePeriods();
    if (view === 'week') {
      const days = Array.from({ length: 7 }, (_, i) => addDays(monday(anchor), i));
      const confs = days.map(conflicts);
      body.innerHTML = weekHtml(days, confs, periods) + mobileHtml(days, confs, periods);
      renderAlerts(days, confs);
    } else {
      body.innerHTML = monthHtml(periods);
      renderAlerts([], []);
    }
    fitRows();
    if (dayDlg && dayDlg.open) drawDay();
  }

  // Det I skal tage stilling til: hvem tager bilen, når begge skal afsted hver sit sted hen
  function renderAlerts(days, confs) {
    let h = '';
    days.forEach((d, i) => {
      if (!needsCar(d, confs[i])) return;
      const c = confs[i][0]; const k = iso(d);
      const at = (e) => `${esc(e.title)} (${esc(e.location)})`;
      h += `<div class="pl-alert">${ico('warn')}<div><b>${iso(d) === iso(today0()) ? 'I dag' : WD[wd(d)]} kl. ${hm(c.s)}:</b> ${esc(people[0].name)} skal til ${at(c.a)} og ${esc(people[1].name)} til ${at(c.b)}. Hvem tager bilen?</div><div class="btns">`
        + people.map((p) => `<button type="button" class="pill-btn" data-give="${k}" data-to="${esc(p.name)}">${esc(p.name)}</button>`).join('')
        + `<button type="button" class="pill-btn" data-ok="${k}">Vi klarer det</button></div></div>`;
    });
    if (dbError) h += `<div class="pl-alert err">⚠️<div>${esc(dbError)}</div></div>`;
    $('#planAlerts').innerHTML = h;
  }

  /* ---------- Dagen time for time ---------- */
  const dayDlg = $('#dayDialog');
  let dayOpen = null;
  function openDay(k) { dayOpen = k; drawDay(); if (!dayDlg.open) dayDlg.showModal(); }
  const evKey = (e) => esc(`${e.calendar}|${e.uid || e.title}|${e.start}`);
  function laneHtml(evs, d, h0, h1, conf) {
    const at = (h) => { const x = new Date(d); x.setHours(h, 0, 0, 0); return x; };
    const a = at(h0); const span = at(h1) - a;
    const pos = (x) => Math.max(0, Math.min(100, (x - a) / span * 100));
    // Aftaler der overlapper hinanden, står ved siden af hinanden
    const ends = []; const placed = evs.map((e) => { let c = ends.findIndex((x) => x <= e.s); if (c < 0) c = ends.length; ends[c] = e.e; return { e, c }; });
    const n = Math.max(1, ends.length); const hot = hotSet(d, conf);
    return placed.map(({ e, c }) => {
      const y = pos(e.s); const b = pos(e.e); const short = e.e - e.s < 50 * 60000;
      return `<div data-pev="${evKey(e)}" class="pl-ev${short ? ' short' : e.e - e.s < 75 * 60000 ? ' mid' : ''}${hot.has(e) ? ' hot' : ''}" style="--c:${esc(colorOf(e.who))};top:${y}%;height:max(1.7rem, calc(${b - y}% - 2px));left:${c / n * 100}%;width:calc(${100 / n}% - 3px)"><span class="ti">${esc(e.title)}</span><span class="t">${timeTxt(e, d)}${e.location ? `<span class="lo"> · ${esc(e.location)}</span>` : ''}</span></div>`;
    }).join('');
  }
  function drawDay() {
    const d = fromIso(dayOpen); const periods = freePeriods(); const conf = conflicts(d); const n = addDays(d, 1);
    $('#dayTitle').textContent = `${WD[wd(d)]} ${dshort(d)}`;
    const rest = restOf(d);
    const cols = [...people.map((p) => ({ top: `${dot(p.name)}<b>${esc(p.name)}</b>${placeChip(p.name, d, periods)}`, all: allDayOf(p.name, d).map((e) => ({ ...e, who: p.name })), evs: timedOf(p.name, d).map((e) => { e.who = p.name; return e; }) })),
      { top: `🎒 <b>Børn og fælles</b>${kidsChip(d, periods)}`, all: rest.filter((e) => e.allDay), evs: rest.filter((e) => !e.allDay) }];
    const timed = cols.flatMap((c) => c.evs);
    const h0 = Math.min(H0, ...timed.map((e) => (e.s < d ? 0 : e.s.getHours())));
    const h1 = Math.max(H1, ...timed.map((e) => (e.e >= n ? 24 : e.e.getHours() + (e.e.getMinutes() ? 1 : 0))));
    const now = new Date(); const meal = mealOn(d);
    $('#dayBody').innerHTML = `<div class="pl-dt" style="--h:${h1 - h0}"><div></div>${cols.map((c) => `<div class="pl-dt-h"><div>${c.top}</div>${c.all.map((e) => row(e, d, e.who, false).replace('<div ', `<div data-pev="${evKey(e)}" `)).join('')}</div>`).join('')}`
      + `<div class="pl-axis">${Array.from({ length: h1 - h0 + 1 }, (_, i) => ((h0 + i) % 2 ? '' : `<span style="top:${i / (h1 - h0) * 100}%">${String(h0 + i).padStart(2, '0')}</span>`)).join('')}</div>`
      + cols.map((c) => `<div class="pl-lane">${laneHtml(c.evs, d, h0, h1, conf)}${iso(now) === dayOpen && now.getHours() >= h0 && now.getHours() < h1 ? `<i class="pl-now" style="top:${(now.getHours() + now.getMinutes() / 60 - h0) / (h1 - h0) * 100}%"></i>` : ''}</div>`).join('') + '</div>';
    $('#dayFoot').innerHTML = `<div class="pl-dt-car">🚗 <b>Bil</b>${carSeg(d, conf)}</div>${meal ? `<div class="pl-dt-meal">🍽️ ${esc(meal)}</div>` : ''}`;
  }
  $('#dayClose').addEventListener('click', () => dayDlg.close());
  $('#dayPrev').addEventListener('click', () => stepDay(-1));
  $('#dayNext').addEventListener('click', () => stepDay(1));
  function stepDay(n) { dayOpen = iso(addDays(fromIso(dayOpen), n)); anchor = fromIso(dayOpen); loadEvents(); render(); }
  if (window.BronimoSheet) BronimoSheet.drag(dayDlg, () => dayDlg.close());

  /* ---------- Fri og ferie ---------- */
  // En periode kan være samlet af flere aftaler (parts). 'f:<id>' er tastet i Planlæg, 'e:<nøgle>' ligger i en kalender.
  const isFeed = (cal) => calendars.some((c) => c.name === cal && c.feed);
  const locked = (part) => { const e = part[0] === 'e' && evBy(part.slice(2)); return !!e && isFeed(e.calendar); };
  function ffRow(parts, em, title, when, src, end) {
    const lock = parts.every(locked);
    return `<button type="button" class="ff" data-parts="${esc(JSON.stringify(parts))}"><span class="em">${em}</span><div class="tx"><div class="ti">${esc(title)}</div><div class="dt">${esc(when)}${lock ? ' · rettes i Outlook' : ''}</div></div><span class="src">${esc(src)}</span>${end}<span class="go${lock ? ' lock' : ''}" aria-hidden="true">${lock ? '🔒' : '✏️'}</span></button>`;
  }
  function openParts(el) {
    const parts = JSON.parse(el.dataset.parts);
    if (parts.length > 1) { pickPart(parts); return; }
    const k = parts[0].slice(2);
    if (parts[0][0] === 'f') { openFree(k); return; }
    const e = evBy(k); if (!e) return;
    if (window.CalEdit && window.CalEdit.canEdit(e)) window.CalEdit.edit(e); else window.Calendar.show(e);
  }
  // Ligger ferien flere steder (fx både privat og i Outlook), vælges der først, hvilken der skal rettes
  const partDlg = document.createElement('dialog');
  partDlg.className = 'settings car-dialog';
  document.body.appendChild(partDlg);
  function pickPart(parts) {
    const rows = parts.map((x) => {
      if (x[0] === 'f') { const f = free.find((r) => r.id === x.slice(2)); return f ? ffRow([x], f.kind === 'ferie' ? '🌴' : '😎', f.title || (f.kind === 'ferie' ? 'Ferie' : 'Fri'), rangeTxt(fromIso(f.start_date), fromIso(f.end_date)), 'Tilføjet her', '') : ''; }
      const e = evBy(x.slice(2)); if (!e) return '';
      const last = e.allDay && e.e > e.s ? addDays(e.e, -1) : e.e;
      return ffRow([x], VAC_RE.test(e.title) ? '🌴' : '😎', e.title, rangeTxt(e.s, last), e.calendar, '');
    }).join('');
    partDlg.innerHTML = `<div class="settings-inner"><div class="card-head"><h2>Hvilken vil du rette?</h2><button type="button" class="pill-btn" data-close>Luk</button></div><p class="hint">Perioden er lagt sammen af flere aftaler.</p><div>${rows}</div></div>`;
    partDlg.showModal();
  }
  partDlg.addEventListener('click', (e) => {
    const f = e.target.closest('[data-parts]');
    if (e.target === partDlg || f || e.target.closest('[data-close]')) partDlg.close();
    if (f) openParts(f);
  });
  function renderFree() {
    const el = $('#freeBody');
    const periods = freePeriods();
    const t = today0();
    // Næste gang begge har fri (weekend tæller med) og næste fælles ferie
    let next = null; let vac = null;
    for (let i = 0; i < 366 && (!next || !vac); i++) {
      const d = addDays(t, i);
      const st = people.map((p) => dayState(p.name, d, periods).st);
      if (!st.every(isOff)) continue;
      let e = d; while (people.every((p) => isOff(dayState(p.name, addDays(e, 1), periods).st)) && e - d < 60 * 86400000) e = addDays(e, 1);
      const isVac = (() => { for (let x = new Date(d); x <= e; x = addDays(x, 1)) if (people.every((p) => ['ferie', 'fri'].includes(dayState(p.name, x, periods).st)) && wd(x) < 5) return true; return false; })();
      if (!next) next = [d, e];
      if (!vac && isVac) vac = [d, e];
      i += Math.round((e - d) / 86400000);
    }
    const ndays = (r) => Math.round((r[1] - r[0]) / 86400000) + 1;
    renderYear(periods, vac || next, !!vac);
    let h = '';
    if (next) {
      h += `<div class="ff-hero"><span class="k">NÆSTE GANG I BEGGE HAR FRI</span><span class="v">${iso(next[0]) === iso(t) ? 'I dag' : esc(rangeTxt(next[0], next[1]))}</span>`;
      if (vac && iso(vac[0]) !== iso(next[0])) h += `<span class="s">Næste fælles fri på hverdage: <b>${esc(rangeTxt(vac[0], vac[1]))}</b> · ${ndays(vac)} dage</span>`;
      h += '</div>';
    }
    const coming = periods.filter((p) => p.b >= t).slice(0, 10);
    h += '<div class="ff-sub">Kommende</div>';
    h += coming.length ? coming.map((p) => {
      const em = p.person === KIDS.name ? '🎒' : p.kind === 'ferie' ? '🌴' : '😎';
      const wdN = p.person !== KIDS.name && p.b > p.a ? ` · ${workdays(p.a, p.b)} arbejdsdage` : '';
      return ffRow(p.parts, em, `${p.person === KIDS.name ? '' : `${p.person}: `}${p.title}`, `${rangeTxt(p.a, p.b)}${wdN}`, p.src, dot(p.person));
    }).join('') : '<div class="cal-empty">Ingen fri eller ferie fundet. Tryk ＋ Tilføj.</div>';
    h += '<p class="ff-hint">Tryk på en ferie for at rette den. Fri og ferie findes i jeres kalendere de næste 4 måneder (aftaler der hedder fx Ferie, Fri eller Afspadsering) og i skolens kalender. Ferie længere ude tilføjes med ＋. Tryk ⚙️ for at vælge, hvilke kalendere der er hvis.</p>';
    el.innerHTML = h;
    if ($('#freeList').open) $('#freeListBody').innerHTML = h;
  }
  // De næste 12 måneder som ét bånd pr. person, med navne dér hvor der er plads
  function renderYear(periods, hero, isVac) {
    const t = today0();
    const m0 = new Date(t.getFullYear(), t.getMonth(), 1); const end = new Date(t.getFullYear(), t.getMonth() + 12, 1);
    const pct = (d) => (d - m0) / (end - m0) * 100;
    const months = Array.from({ length: 12 }, (_, i) => new Date(m0.getFullYear(), m0.getMonth() + i, 1));
    const lane = (name) => {
      const own = periods.filter((p) => p.person === name && p.b >= m0 && p.a < end);
      return own.map((p, i) => {
        const a = Math.max(0, pct(p.a)); const b = Math.min(100, pct(addDays(p.b, 1)));
        const room = (i + 1 < own.length ? pct(own[i + 1].a) : 100) - b;
        const label = room > p.title.length * 0.34 + 1 ? esc(p.title) : '';
        return `<button type="button" class="yb" style="left:${a}%" data-parts="${esc(JSON.stringify(p.parts))}" aria-label="${esc(`${name}: ${p.title}, ${rangeTxt(p.a, p.b)}`)}"><i style="width:calc(var(--yw) * ${(b - a) / 100})"></i>${label ? `<span>${label}</span>` : ''}</button>`;
      }).join('');
    };
    const inDays = hero ? Math.round((hero[0] - t) / 86400000) : 0;
    const kids = hero && isVac && periods.some((p) => p.person === KIDS.name && p.a <= hero[1] && p.b >= hero[0]);
    $('#freeYear').innerHTML = `<button type="button" class="yh" data-freelist><small>${isVac ? 'Næste ferie sammen' : 'Næste gang I begge har fri'}</small><b>${hero ? esc(rangeTxt(hero[0], hero[1])) : 'Ikke planlagt'}</b><small>${hero ? `${inDays <= 0 ? 'Nu' : inDays === 1 ? 'I morgen' : `Om ${inDays} dage`}${kids ? ' · børnene har også fri' : ''} · ` : ''}Se alle ›</small></button>`
      + `<div class="yg"><span></span><div class="ym">${months.map((m) => `<span style="left:${pct(m)}%">${cap(MONTHS[m.getMonth()].slice(0, 3))}</span>`).join('')}</div>`
      + [...people.map((p) => p.name), KIDS.name].map((n) => `<span>${esc(n)}</span><div class="yl" style="--c:${esc(colorOf(n))}">${months.slice(1).map((m) => `<u style="left:${pct(m)}%"></u>`).join('')}<em style="left:${pct(t)}%"></em>${lane(n)}</div>`).join('') + '</div>';
    sizeYear();
  }
  let yearW = -1;
  function sizeYear() { const l = $('#freeYear').querySelector('.yl'); if (l && l.clientWidth !== yearW) { yearW = l.clientWidth; $('#freeYear').style.setProperty('--yw', `${yearW}px`); } }
  document.addEventListener('dash:tab', (e) => { if (e.detail === 'planlaeg') sizeYear(); });
  window.addEventListener('resize', sizeYear);
  const freeListDlg = $('#freeList');
  function openFreeList() { renderFree(); $('#freeListBody').innerHTML = $('#freeBody').innerHTML; freeListDlg.showModal(); }
  $('#freeListClose').addEventListener('click', () => freeListDlg.close());
  freeListDlg.addEventListener('click', (e) => {
    const f = e.target.closest('[data-parts]');
    if (f) openParts(f); // listen bliver stående bagved og viser rettelsen
    else if (e.target === freeListDlg) freeListDlg.close();
  });
  if (window.BronimoSheet) BronimoSheet.drag(freeListDlg, () => freeListDlg.close());

  /* ---------- Bilens batteri (fra Xpeng-fanen) ---------- */
  const LOW = 25; // under dette: "Sæt bilen til i aften"
  const batt = () => (window.Xpeng && window.Xpeng.status ? window.Xpeng.status() : null);
  const battCol = (p) => (p > 50 ? '#22a55a' : p > 20 ? '#e9a52b' : '#d93b3b');
  function battChip() {
    const b = batt(); if (!b || b.pct == null) return '';
    return `<button type="button" class="pl-bt${b.charging ? ' ch' : ''}" data-xpeng title="Åbn bilen">`
      + `<span class="cellh"><i style="background:${battCol(b.pct)};width:${Math.max(4, Math.min(100, b.pct))}%"></i></span>`
      + `${b.charging ? '<span class="bolt">⚡</span>' : ''}${Math.round(b.pct)} %${b.range != null ? `<small>· ${Math.round(b.range)} km</small>` : ''}</button>`;
  }
  function lowTip() {
    const b = batt(); if (!b || b.pct == null || b.pct >= LOW || b.plugged) return '';
    const dr = driverOn(addDays(today0(), 1)).v;
    if (!dr || dr === NONE) return '';
    return `<span class="cd lowtip">🔌 Sæt bilen til i aften: ${Math.round(b.pct)} %${b.range != null ? ` · ${Math.round(b.range)} km` : ''}</span>`;
  }
  function battSheet() {
    const b = batt(); if (!b || b.pct == null) return '';
    const st = b.charging ? `⚡ lader${b.fullAt ? `, fuld kl. ${hm(b.fullAt)}` : ''}` : b.plugged ? '🔌 sat til' : b.pct < LOW ? 'bør lades' : '';
    return `<span>🔋 <b>${Math.round(b.pct)} %</b></span><div class="bar"><i style="width:${Math.max(2, Math.min(100, b.pct))}%;background:${battCol(b.pct)}"></i></div><span>${b.range != null ? `${Math.round(b.range)} km` : ''}${st ? ` · ${st}` : ''}</span>`;
  }
  document.addEventListener('xpeng-updated', () => { renderCarLine(); if (!status) renderMain(); if (carDlg.open) drawCar(); });

  /* ---------- Bil-linje på Hjem ---------- */
  function renderCarLine() {
    const el = $('#carLine'); if (!el) return;
    if (!ranges.size && dbError) { el.hidden = true; return; }
    el.hidden = false;
    const t = today0();
    const names = ['I dag', 'I morgen'];
    el.innerHTML = '<span class="lbl">🚗 Bil</span>' + battChip() + [0, 1, 2].map((i) => {
      const d = addDays(t, i);
      const dr = driverOn(d).v;
      const conf = conflicts(d); const warn = conf.length && !okConflicts.has(conflictKey(d));
      const who = dr && dr !== NONE ? `${dot(dr)}${esc(dr)}` : dr === NONE ? '🏠 Hjemme' : '<span class="mut">Ingen valgt</span>';
      let extra = '';
      if (warn) {
        const c = conf[0];
        const other = people.find((p) => p.name !== dr) || people[1];
        const ev = other === people[0] ? c.a : c.b;
        extra = dr && dr !== NONE ? ` ⚠️ ${esc(other.name)} skal også afsted ${hm(ev.s)}` : ' ⚠️ I skal begge afsted';
      }
      return `<button type="button" class="cd${warn ? ' warn' : ''}" data-car="${iso(d)}"><small>${names[i] || WD_S[wd(d)]}</small>${who}${extra}</button>`;
    }).join('') + lowTip() + '<button type="button" class="more" data-planlaeg>Planlæg ›</button>';
  }

  /* ---------- Bil-arket ---------- */
  const carDlg = $('#carDialog');
  let carEdit = null; // { day, driver, weekly, orig }
  function openCar(k) {
    const d = fromIso(k);
    const dr = driverOn(d);
    const weekly = carWeekly.has(wd(d) + 1) && !carDays.has(k);
    carEdit = { day: k, driver: dr.v, weekly, orig: { driver: dr.v, weekly } };
    drawCar(); carDlg.showModal();
  }
  function drawCar() {
    const d = fromIso(carEdit.day);
    $('#carTitle').textContent = `🚗 Hvem har bilen ${WD[wd(d)].toLowerCase()} ${dshort(d)}?`;
    const sub = (name) => { const e = timedOf(name, d).filter((x) => x.location)[0] || timedOf(name, d)[0]; return e ? `${esc(e.title)}${e.location ? `, ${esc(e.location)}` : ''} ${hm(e.s)}–${hm(e.e)}` : 'Ingen aftaler'; };
    $('#carOpts').innerHTML = people.map((p) => `<button type="button" class="car-opt${carEdit.driver === p.name ? ' sel' : ''}" data-drv="${esc(p.name)}">${dot(p.name, 'big')}${esc(p.name)}<small>${sub(p.name)}</small></button>`).join('')
      + `<button type="button" class="car-opt${carEdit.driver === NONE ? ' sel' : ''}" data-drv="${NONE}"><span class="pl-av big" style="background:var(--muted)">🏠</span>Ingen<small>Bilen holder hjemme</small></button>`;
    $('#carBatt').innerHTML = battSheet(); $('#carBatt').hidden = !$('#carBatt').innerHTML;
    const conf = conflicts(d);
    $('#carWarn').hidden = !conf.length;
    if (conf.length) {
      const c = conf[0];
      $('#carWarn').innerHTML = `⚠️<div><b>I skal begge afsted ${hm(c.s)}–${hm(c.e)} på hver sit sted.</b><br>${esc(people[0].name)}: ${esc(c.a.title)} i ${esc(c.a.location)} · ${esc(people[1].name)}: ${esc(c.b.title)} i ${esc(c.b.location)}. Den der ikke har bilen, skal finde anden transport.</div>`;
    }
    $('#carWeeklyLbl').textContent = `Samme hver ${WD[wd(d)].toLowerCase()}`;
    $('#carWeekly').checked = !!carEdit.weekly;
  }
  $('#carOpts').addEventListener('click', (e) => {
    const b = e.target.closest('[data-drv]'); if (!b) return;
    carEdit.driver = carEdit.driver === b.dataset.drv ? null : b.dataset.drv; // tryk igen = ingen valgt
    drawCar();
  });
  $('#carWeekly').addEventListener('change', () => { carEdit.weekly = $('#carWeekly').checked; });
  async function writeCar({ day, driver, weekly, orig, answer }) {
    const d = fromIso(day); const w = wd(d) + 1;
    const me = window.Auth && window.Auth.user ? window.Auth.user.displayName : null;
    const ops = [];
    if (weekly) {
      ops.push(driver ? sb().from('plan_car_weekly').upsert({ weekday: w, driver, set_by: me, set_at: new Date().toISOString() }) : sb().from('plan_car_weekly').delete().eq('weekday', w));
      ops.push(sb().from('plan_car').delete().eq('day', day));
    } else {
      // Afviger fra den faste ugedag: gem dagen for sig. Ingen fast + intet valg = slet dagen.
      const fixed = carWeekly.get(w);
      if (driver && (answer || driver !== fixed)) ops.push(sb().from('plan_car').upsert({ day, driver, set_by: me, set_at: new Date().toISOString() }));
      else if (!driver && fixed) ops.push(sb().from('plan_car').upsert({ day, driver: NONE, set_by: me, set_at: new Date().toISOString() }));
      else ops.push(sb().from('plan_car').delete().eq('day', day));
      if (carWeekly.has(w) && orig.weekly) ops.push(sb().from('plan_car_weekly').delete().eq('weekday', w));
    }
    const res = await Promise.all(ops);
    const err = res.find((r) => r.error); if (err) throw err.error;
  }
  async function closeCar() {
    if (!carDlg.open) return;
    carDlg.close();
    const e = carEdit; if (!e) return;
    if (e.driver === e.orig.driver && e.weekly === e.orig.weekly) return;
    saveCar(e);
  }
  // Ét tryk i ugen eller svaret på en bil-konflikt: gælder kun den dag, den faste ugedag røres ikke
  function quickCar(day, driver, answer = false) {
    saveCar({ day, driver, weekly: false, answer, orig: { driver: driverOn(fromIso(day)).v, weekly: false } });
  }
  async function saveCar(e) {
    const snap = { days: new Map(carDays), weekly: new Map(carWeekly) };
    // Vis med det samme
    const w = wd(fromIso(e.day)) + 1;
    if (e.weekly) { if (e.driver) carWeekly.set(w, e.driver); else carWeekly.delete(w); carDays.delete(e.day); }
    else { if (e.orig.weekly) carWeekly.delete(w); if (e.driver) carDays.set(e.day, e.driver); else carDays.delete(e.day); }
    render();
    try {
      await writeCar(e);
      if (window.BronimoSheet) BronimoSheet.saved(async () => {
        carDays = snap.days; carWeekly = snap.weekly; render();
        const ops = [sb().from('plan_car').delete().eq('day', e.day)];
        if (snap.days.has(e.day)) ops.push(sb().from('plan_car').upsert({ day: e.day, driver: snap.days.get(e.day) }));
        if (snap.weekly.has(w)) ops.push(sb().from('plan_car_weekly').upsert({ weekday: w, driver: snap.weekly.get(w) }));
        else ops.push(sb().from('plan_car_weekly').delete().eq('weekday', w));
        await Promise.all(ops); loadDb();
      });
    } catch (err) {
      carDays = snap.days; carWeekly = snap.weekly; render();
      if (window.BronimoSheet) BronimoSheet.toast(`Kunne ikke gemme: ${err.message || err}`);
    }
  }
  $('#carClose').addEventListener('click', closeCar);
  carDlg.addEventListener('cancel', (e) => { e.preventDefault(); closeCar(); });
  carDlg.addEventListener('click', (e) => { if (e.target === carDlg) closeCar(); });
  if (window.BronimoSheet) BronimoSheet.drag(carDlg, closeCar);

  /* ---------- Kontor / Hjemme / Fri ---------- */
  const placeDlg = $('#placeDialog');
  let pEdit = null; // { day, person, v, weekly, orig }
  function openPlace(key) {
    const [day, person] = key.split('|');
    const pl = placeOn(person, fromIso(day));
    pEdit = { day, person, v: pl.v, weekly: pl.fixed, orig: { v: pl.v, weekly: pl.fixed } };
    drawPlace(); placeDlg.showModal();
  }
  function drawPlace() {
    const d = fromIso(pEdit.day);
    $('#placeTitle').innerHTML = `${dot(pEdit.person)} ${esc(pEdit.person)} ${WD[wd(d)].toLowerCase()} ${dshort(d)}`;
    $('#placeOpts').innerHTML = Object.entries(PLACES).map(([k, p]) => `<button type="button" class="car-opt${pEdit.v === k ? ' sel' : ''}" data-pv="${k}"><span class="pl-pem">${p.em}</span>${p.txt}</button>`).join('');
    $('#placeWeeklyLbl').textContent = `Samme hver ${WD[wd(d)].toLowerCase()}`;
    $('#placeWeekly').checked = !!pEdit.weekly;
  }
  $('#placeOpts').addEventListener('click', (e) => {
    const b = e.target.closest('[data-pv]'); if (!b) return;
    pEdit.v = pEdit.v === b.dataset.pv ? null : b.dataset.pv; drawPlace();
  });
  $('#placeWeekly').addEventListener('change', () => { pEdit.weekly = $('#placeWeekly').checked; });
  async function writePlace(e) {
    const w = wd(fromIso(e.day)) + 1; const wk = `${w}|${e.person}`; const dk = `${e.day}|${e.person}`;
    const me = window.Auth && window.Auth.user ? window.Auth.user.displayName : null;
    const now = new Date().toISOString();
    const ops = [];
    if (e.weekly) {
      ops.push(e.v ? sb().from('plan_place_weekly').upsert({ weekday: w, person: e.person, place: e.v, set_by: me, set_at: now }) : sb().from('plan_place_weekly').delete().eq('weekday', w).eq('person', e.person));
      ops.push(sb().from('plan_place').delete().eq('day', e.day).eq('person', e.person));
    } else {
      if (e.orig.weekly) ops.push(sb().from('plan_place_weekly').delete().eq('weekday', w).eq('person', e.person));
      const fixed = e.orig.weekly ? null : placesWeekly.get(wk);
      if (e.v && e.v !== fixed) ops.push(sb().from('plan_place').upsert({ day: e.day, person: e.person, place: e.v, set_by: me, set_at: now }));
      else if (!e.v && fixed) ops.push(sb().from('plan_place').upsert({ day: e.day, person: e.person, place: 'ingen', set_by: me, set_at: now }));
      else ops.push(sb().from('plan_place').delete().eq('day', e.day).eq('person', e.person));
    }
    const res = await Promise.all(ops); const err = res.find((r) => r.error); if (err) throw err.error;
    // Vis med det samme
    if (e.weekly) { if (e.v) placesWeekly.set(wk, e.v); else placesWeekly.delete(wk); places.delete(dk); }
    else { if (e.orig.weekly) placesWeekly.delete(wk); places.delete(dk); const fx = placesWeekly.get(wk); if (e.v && e.v !== fx) places.set(dk, e.v); else if (!e.v && fx) places.set(dk, 'ingen'); }
  }
  async function closePlace() {
    if (!placeDlg.open) return;
    placeDlg.close();
    const e = pEdit; if (!e || (e.v === e.orig.v && e.weekly === e.orig.weekly)) return;
    try {
      await writePlace(e); render();
      if (window.BronimoSheet) BronimoSheet.saved(async () => { await writePlace({ day: e.day, person: e.person, v: e.orig.v, weekly: e.orig.weekly, orig: { v: e.v, weekly: e.weekly } }); render(); loadDb(); });
    } catch (err) {
      if (window.BronimoSheet) BronimoSheet.toast(`Kunne ikke gemme: ${err.message || err}`);
    }
  }
  $('#placeClose').addEventListener('click', closePlace);
  placeDlg.addEventListener('cancel', (e) => { e.preventDefault(); closePlace(); });
  placeDlg.addEventListener('click', (e) => { if (e.target === placeDlg) closePlace(); });
  if (window.BronimoSheet) BronimoSheet.drag(placeDlg, closePlace);

  /* ---------- Tilføj / ret fri ---------- */
  const freeDlg = $('#freeDialog');
  let fEdit = null;
  function openFree(id) {
    const r = id ? free.find((x) => x.id === id) : null;
    const t = iso(today0());
    fEdit = r ? { id: r.id, person: r.person, kind: r.kind, title: r.title || '', start_date: r.start_date, end_date: r.end_date }
      : { person: people[0].name, kind: 'ferie', title: '', start_date: t, end_date: t };
    fEdit.orig = r ? { ...fEdit } : null;
    $('#freeDlgTitle').textContent = r ? '✏️ Ret fri/ferie' : '🏖️ Tilføj fri eller ferie';
    $('#freeSave').hidden = !!r; $('#freeDel').hidden = !r; $('#freeDel').textContent = 'Slet'; delete $('#freeDel').dataset.sure;
    $('#freeTitle').value = fEdit.title; $('#freeFrom').value = fEdit.start_date; $('#freeTo').value = fEdit.end_date; $('#freeMsg').textContent = '';
    drawFree(); freeDlg.showModal();
  }
  function drawFree() {
    const chip = (k, v, label) => `<button type="button" class="chip${fEdit[k] === v ? ' active' : ''}" data-fk="${k}" data-fv="${esc(v)}">${label}</button>`;
    $('#freeWho').innerHTML = [...people.map((p) => chip('person', p.name, `${dot(p.name)} ${esc(p.name)}`)), chip('person', 'Begge', '👫 Begge'), chip('person', KIDS.name, '🎒 Børn')].join('');
    $('#freeKind').innerHTML = chip('kind', 'ferie', '🌴 Ferie') + chip('kind', 'fri', '😎 Fri');
  }
  freeDlg.addEventListener('click', (e) => {
    const b = e.target.closest('[data-fk]'); if (!b) return;
    fEdit[b.dataset.fk] = b.dataset.fv; drawFree();
  });
  const freeRow = () => {
    const a = $('#freeFrom').value; let b = $('#freeTo').value || a;
    if (b < a) b = a;
    return { person: fEdit.person, kind: fEdit.kind, title: $('#freeTitle').value.trim() || null, start_date: a, end_date: b };
  };
  async function saveFree(add) {
    const row = freeRow();
    if (!row.start_date) { $('#freeMsg').textContent = 'Vælg en dato.'; return; }
    const o = fEdit.orig;
    if (o && ['person', 'kind', 'start_date', 'end_date'].every((k) => row[k] === o[k]) && (row.title || '') === (o.title || '')) { freeDlg.close(); return; }
    if (!o && !add) { freeDlg.close(); return; } // nyt ark uden "Tilføj" = ingenting
    const me = window.Auth && window.Auth.user ? window.Auth.user.displayName : null;
    const r = o ? await sb().from('plan_free').update(row).eq('id', fEdit.id) : await sb().from('plan_free').insert({ ...row, created_by: me });
    if (r.error) { $('#freeMsg').textContent = `Kunne ikke gemme: ${r.error.message}`; return; }
    freeDlg.close(); await loadDb();
    if (o && window.BronimoSheet) {
      const id = fEdit.id; const back = { person: o.person, kind: o.kind, title: o.title || null, start_date: o.start_date, end_date: o.end_date };
      (window.CalEdit || BronimoSheet).saved(async () => { const u = await sb().from('plan_free').update(back).eq('id', id); if (u.error) throw u.error; loadDb(); });
    }
  }
  $('#freeSave').addEventListener('click', () => saveFree(true));
  const closeFree = () => { if (document.activeElement) document.activeElement.blur(); saveFree(false); };
  $('#freeClose').addEventListener('click', closeFree);
  freeDlg.addEventListener('cancel', (e) => { e.preventDefault(); closeFree(); });
  freeDlg.addEventListener('click', (e) => { if (e.target === freeDlg) closeFree(); });
  if (window.BronimoSheet) BronimoSheet.drag(freeDlg, closeFree);
  $('#freeDel').addEventListener('click', async (e) => {
    const b = e.currentTarget;
    if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Tryk igen for at slette'; return; }
    const r = await sb().from('plan_free').delete().eq('id', fEdit.id);
    if (r.error) { $('#freeMsg').textContent = `Kunne ikke slette: ${r.error.message}`; return; }
    freeDlg.close(); loadDb();
  });

  /* ---------- Hvem er hvem (kalendere) ---------- */
  const setDlg = $('#planSettings');
  let sEdit = null;
  function openSettings() {
    sEdit = {}; people.forEach((p) => { sEdit[p.name] = calsOf(p.name).slice(); });
    sEdit.orig = JSON.stringify(people.map((p) => sEdit[p.name]));
    drawSettings(); setDlg.showModal();
  }
  function drawSettings() {
    const cals = calendars.filter((c) => !special(c.name));
    $('#planSetBody').innerHTML = people.map((p) => `<div class="td-lbl">${dot(p.name)} ${esc(p.name)}s kalendere</div><div class="chips wrap">${cals.map((c) => `<button type="button" class="chip${sEdit[p.name].includes(c.name) ? ' active' : ''}" data-sp="${esc(p.name)}" data-sc="${esc(c.name)}"><span class="cal-dot" style="background:${esc(c.color)}"></span>${esc(c.name)}</button>`).join('') || '<span class="hint">Ingen kalendere hentet endnu.</span>'}</div>`).join('');
  }
  setDlg.addEventListener('click', (e) => {
    const b = e.target.closest('[data-sp]'); if (!b) return;
    const l = sEdit[b.dataset.sp]; const i = l.indexOf(b.dataset.sc);
    if (i >= 0) l.splice(i, 1); else l.push(b.dataset.sc);
    drawSettings();
  });
  async function closeSettings() {
    if (!setDlg.open) return;
    setDlg.close();
    if (JSON.stringify(people.map((p) => sEdit[p.name])) === sEdit.orig) return;
    const before = settings;
    settings = { ...settings, cals: Object.fromEntries(people.map((p) => [p.name, sEdit[p.name]])) };
    render();
    const r = await sb().from('plan_settings').upsert({ id: 1, data: settings, updated_at: new Date().toISOString() });
    if (r.error) { settings = before; render(); if (window.BronimoSheet) BronimoSheet.toast(`Kunne ikke gemme: ${r.error.message}`); return; }
    if (window.BronimoSheet) BronimoSheet.saved(async () => { settings = before; render(); await sb().from('plan_settings').upsert({ id: 1, data: before, updated_at: new Date().toISOString() }); });
  }
  $('#planSetClose').addEventListener('click', closeSettings);
  setDlg.addEventListener('cancel', (e) => { e.preventDefault(); closeSettings(); });
  setDlg.addEventListener('click', (e) => { if (e.target === setDlg) closeSettings(); });

  /* ---------- Tryk ---------- */
  document.addEventListener('click', (e) => {
    if (e.target.closest('#carLine [data-planlaeg]')) { const t = document.querySelector('.tab[data-tab="planlaeg"]'); if (t) t.click(); return; }
    const xp = e.target.closest('[data-xpeng]');
    if (xp && (card.contains(xp) || xp.closest('#carLine'))) { openXpeng(); return; }
    const c = e.target.closest('[data-car]'); if (c && (card.contains(c) || c.closest('#carLine'))) { openCar(c.dataset.car); return; }
    if (e.target === dayDlg) { dayDlg.close(); return; }
    if (!card.contains(e.target) && !$('#freeCard').contains(e.target) && !dayDlg.contains(e.target)) return;
    const g = e.target.closest('[data-give]'); if (g) { quickCar(g.dataset.give, g.dataset.to, true); return; }
    const dv = e.target.closest('[data-drive]');
    if (dv) {
      const [k, who] = dv.dataset.drive.split('|'); const d = fromIso(k);
      if (needsCar(d, conflicts(d))) quickCar(k, who, true);
      else if (driverOn(d).v === who) openCar(k);
      else quickCar(k, who);
      return;
    }
    const pe = e.target.closest('[data-pev]');
    if (pe) { const hit = evBy(pe.dataset.pev); if (hit) window.Calendar.show(hit); return; }
    const ok = e.target.closest('[data-ok]');
    if (ok) { okConflicts.add(ok.dataset.ok); localStorage.setItem(OK_KEY, JSON.stringify([...okConflicts].slice(-60))); render(); return; }
    const pc = e.target.closest('[data-place]'); if (pc) { openPlace(pc.dataset.place); return; }
    if (e.target.closest('[data-mad]')) { const t = document.querySelector('.tab[data-tab="mad"]'); if (t) t.click(); return; }
    const ms = e.target.closest('[data-msel]'); if (ms) { anchor = fromIso(ms.dataset.msel); render(); return; }
    const dy = e.target.closest('[data-dayopen]'); if (dy) { openDay(dy.dataset.dayopen); return; }
    if (e.target.closest('[data-freelist]')) { openFreeList(); return; }
    const f = e.target.closest('[data-parts]'); if (f) { openParts(f); return; }
  });
  // Tryk på batteriet: åbn 🚗 Xpeng
  function openXpeng() {
    window.Dash.showTab('xpeng');
  }
  function setView(v) { view = v; localStorage.setItem(VIEW_KEY, v); loadEvents(); render(); }
  card.querySelectorAll('[data-pview]').forEach((b) => b.addEventListener('click', () => setView(b.dataset.pview)));
  // Ny uge åbner på mandag, denne uge på i dag
  const weekStep = (n) => { const m = addDays(monday(anchor), n); return iso(m) === iso(monday(today0())) ? today0() : m; };
  $('#planPrev').addEventListener('click', () => { anchor = view === 'week' ? weekStep(-7) : new Date(anchor.getFullYear(), anchor.getMonth() - 1, 1); loadEvents(); render(); });
  $('#planNext').addEventListener('click', () => { anchor = view === 'week' ? weekStep(7) : new Date(anchor.getFullYear(), anchor.getMonth() + 1, 1); loadEvents(); render(); });
  $('#planToday').addEventListener('click', () => { anchor = today0(); loadEvents(); render(); });
  $('#planSetBtn').addEventListener('click', openSettings);
  $('#freeAdd').addEventListener('click', () => openFree(null));

  window.Planlaeg = { reload: (fresh) => { if (fresh) { for (const r of ranges.values()) r.at = 0; freshNext = true; } return loadEvents(true); }, timeTxt, kidOf };

  window.Auth.onReady(() => {
    loadDb(); loadEvents();
    // Hent igen hvert 15. min; de gamle aftaler bliver stående, til de nye er hentet
    setInterval(() => loadEvents(true), 15 * 60 * 1000);
    let t = null;
    const reload = () => { clearTimeout(t); t = setTimeout(loadDb, 300); };
    window.sb.channel('dashboard-plan')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'plan_car' }, reload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'plan_car_weekly' }, reload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'plan_free' }, reload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'plan_settings' }, reload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'plan_place' }, reload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'plan_place_weekly' }, reload)
      .subscribe();
    // Ny dag: Hjem-linjen skal vise de rigtige dage
    let day = iso(today0());
    setInterval(() => { if (iso(today0()) !== day) { day = iso(today0()); anchor = today0(); loadEvents(); } }, 60 * 1000);
  });
})();
