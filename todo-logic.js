// Fælles regler for todo: datoer, gentagelse og smart skrivning.
// Samme fil ligger i todo-appen og på dashboardet. Ret den ens begge steder.
(() => {
  'use strict';
  const MONTHS = ['januar', 'februar', 'marts', 'april', 'maj', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'december'];
  const DAYS = ['søndag', 'mandag', 'tirsdag', 'onsdag', 'torsdag', 'fredag', 'lørdag'];

  // ---------- Datoer ----------
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const fromIso = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const today0 = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); };
  // Lægger måneder til. Findes dagen ikke i måneden, bruges månedens sidste dag.
  function addMonths(d, n, day = d.getDate()) {
    const x = new Date(d.getFullYear(), d.getMonth() + n, 1);
    x.setDate(Math.min(day, new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate()));
    return x;
  }
  function addRepeat(d, repeat, n = 1, day = d.getDate()) {
    if (repeat === 'daily') return addDays(d, n);
    if (repeat === 'weekly') return addDays(d, 7 * n);
    if (repeat === 'monthly') return addMonths(d, n, day);
    if (repeat === 'yearly') return addMonths(d, 12 * n, day);
    return d;
  }
  // Næste gang en gentaget opgave skal klares: første dato efter i dag i den oprindelige rytme,
  // så "hver mandag" bliver ved mandag, og "den 1." bliver ved den 1., også når opgaven klares for sent.
  // repeat_day husker den ønskede dag i måneden (31. → 28/2 → 31/3).
  const repeatDay = (it) => it.repeat_day || (it.due ? fromIso(it.due) : today0()).getDate();
  function nextDue(it) {
    const start = it.due ? fromIso(it.due) : today0(); const n = it.repeat_every || 1; const day = repeatDay(it); const t = today0();
    if (!['daily', 'weekly', 'monthly', 'yearly'].includes(it.repeat)) return iso(start);
    for (let k = 1; ; k++) { const d = addRepeat(start, it.repeat, n * k, day); if (d > t) return iso(d); }
  }
  // Det, der gemmes, når en gentaget opgave krydses af. Kolonnen repeat_day skrives kun, hvis databasen har den.
  function repeatPatch(it) {
    const patch = { due: nextDue(it) };
    if ('repeat_day' in it) patch.repeat_day = ['monthly', 'yearly'].includes(it.repeat) ? repeatDay(it) : null;
    return patch;
  }
  // Mandag er første dag i ugen. strict = ikke i dag.
  function nextWeekday(dow, strict) {
    const t = today0(); let diff = (dow - t.getDay() + 7) % 7;
    if (diff === 0 && strict) diff = 7;
    return addDays(t, diff);
  }
  // Næste gang datoen findes (29/2 finder næste skudår). null, hvis den ikke findes, fx 31/2.
  function futureDate(day, monthIdx, year) {
    if (monthIdx < 0 || monthIdx > 11 || day < 1 || day > 31) return null;
    const t = today0(); const first = year || t.getFullYear();
    for (let y = first; y <= (year || first + 8); y++) {
      const d = new Date(y, monthIdx, day);
      if (d.getMonth() === monthIdx && (year || d >= t)) return iso(d);
    }
    return null;
  }
  function nextDayOfMonth(day) {
    if (day < 1 || day > 31) return null;
    const t = today0();
    for (let k = 0; k < 3; k++) { const x = new Date(t.getFullYear(), t.getMonth() + k, day); if (x.getDate() === day && x >= t) return iso(x); }
    return null;
  }
  // Gruppe i oversigten: late, today, tomorrow, week (til og med søndag), next (næste uge), later eller none
  function bucket(due) {
    if (!due) return 'none';
    const t = today0(); const diff = Math.round((fromIso(due) - t) / 86400000);
    if (diff < 0) return 'late'; if (diff === 0) return 'today'; if (diff === 1) return 'tomorrow';
    const toSunday = (7 - t.getDay()) % 7;
    return diff <= toSunday ? 'week' : diff <= toSunday + 7 ? 'next' : 'later';
  }

  // ---------- Smart skrivning ----------
  // "Ring til VVS i morgen @Rune #Køkken" → titel, dato, ansvarlig og sektion.
  // Regel: noget fjernes kun fra teksten, når det er forstået. Ukendte @navne og #ord bliver stående.
  const WS = '(^|\\s)'; const WE = '(?=\\s|$|[,.!?])';
  const NUMS = { en: 1, et: 1, to: 2, tre: 3, fire: 4, fem: 5, seks: 6, anden: 2, andet: 2, tredje: 3, fjerde: 4, halvt: 6 };
  const num = (s) => NUMS[s.toLowerCase()] || parseInt(s, 10) || 0;
  const unit = (u) => { const s = u.toLowerCase(); return /^dag/.test(s) ? 'daily' : /^uge/.test(s) ? 'weekly' : /^måned/.test(s) ? 'monthly' : 'yearly'; };
  const DAY = DAYS.join('|');
  const PRE = '(?:(?:på|til|inden|senest|før|nu på) )?';
  const PART = '(?: (aften|formiddag|eftermiddag|middag|morgen|tidlig|nat))?';
  // Ord, der viser, at 1/2 og 3/4 er en mængde og ikke en dato
  const MEASURE = 'l|dl|cl|ml|kg|g|m|cm|mm|liter|gram|kilo|meter|tomme|tommer|time|timer|dag|dags|år|stk|pose|poser|pakke|pakker|flaske|flasker|dåse|dåser|kop|kopper|spsk|tsk|bakke|brød|rugbrød|franskbrød|kage|agurk|pizza|kylling|melon|vandmelon|af';
  const re = (s) => new RegExp(s, 'i');

  // ctx: { people: ['Rune', …], lists: [{ id, name }], sections: [{ id, list_id, name }], listId }
  function parse(text, ctx) {
    const { people = [], lists = [], sections = [], listId = null } = ctx || {};
    let t = ` ${text} `;
    const out = { title: '', assignee: undefined, due: null, dues: [], repeat: null, every: 1, sectionId: undefined, listId };
    const parts = [];
    // fn returnerer false, når fundet alligevel ikke bruges. Så røres teksten ikke.
    const take = (rx, fn) => {
      const m = t.match(rx); if (!m || fn(m) === false) return;
      t = `${t.slice(0, m.index)} ${t.slice(m.index + m[0].length)}`;
    };
    const part = (p) => { if (p) parts.push(p.toLowerCase()); };
    const due = (v) => { if (!v) return false; if (!out.due) out.due = v; return true; };

    take(/\s@([^\s,.!?]+)/, (m) => {
      const q = m[1].toLowerCase();
      if (/^(fælles|faelles|alle)$/.test(q)) { out.assignee = null; return true; }
      const p = people.find((x) => x.toLowerCase() === q) || people.find((x) => x.toLowerCase().startsWith(q));
      if (!p) return false;
      out.assignee = p; return true;
    });
    take(/\s#([^\s,.!?]+)/, (m) => {
      const q = m[1].toLowerCase(); const hit = (x) => x.name.toLowerCase().startsWith(q);
      const s = sections.find((x) => x.list_id === listId && hit(x)); const l = lists.find(hit);
      if (s) out.sectionId = s.id; else if (l) out.listId = l.id; else return false;
      return true;
    });

    // Gentagelse
    take(re(`${WS}hver ((?:${DAY})(?:(?:, | og |, og )(?:hver )?(?:${DAY}))*)${WE}`), (m) => {
      out.repeat = 'weekly';
      out.dues = m[2].toLowerCase().match(new RegExp(DAY, 'g')).map((d) => iso(nextWeekday(DAYS.indexOf(d), false))).filter((d, i, a) => a.indexOf(d) === i).sort();
      out.due = out.dues[0];
    });
    take(re(`${WS}(?:hver|hvert) (\\d+|anden|andet|tredje|fjerde|to|tre|fire|fem|seks)\\.? (dage?|uger?|måneder|måned|år)${WE}`), (m) => {
      const n = num(m[2]); if (n < 1 || n > 52) return false;
      out.repeat = unit(m[3]); out.every = n; return true;
    });
    take(re(`${WS}(?:hver|hvert) (dag|uge|måned|år)${WE}`), (m) => { out.repeat = unit(m[2]); });
    take(re(`${WS}(dagligt|ugentligt|månedligt|årligt)${WE}`), (m) => { out.repeat = unit(m[2].replace(/^dagligt/i, 'dag')); });

    // Datoer. Tidspunkter på dagen gemmes i parentes: "Husk mad fredag aften" → "Husk mad (aften)"
    take(re(`${WS}(?:i dag|idag)${WE}`), () => due(iso(today0())));
    take(re(`${WS}i (aften|formiddag|eftermiddag)${WE}`), (m) => { if (!due(iso(today0()))) return false; part(m[2]); return true; });
    take(re(`${WS}i overmorgen${PART}${WE}`), (m) => { due(iso(addDays(today0(), 2))); part(m[2]); });
    take(re(`${WS}(?:i morgen|imorgen)${PART}${WE}`), (m) => { due(iso(addDays(today0(), 1))); part(m[2]); });
    take(re(`${WS}(?:(?:i|til|inden) )?weekend(?:en)?${WE}`), () => due(iso([0, 6].includes(today0().getDay()) ? today0() : nextWeekday(6, false))));
    take(re(`${WS}(?:i )?næste uge${WE}`), () => due(iso(nextWeekday(1, true))));
    take(re(`${WS}om (\\d+|en|et|to|tre|fire|fem|seks) (dage?|uger?|måneder|måned|år)${WE}`), (m) => due(iso(addRepeat(today0(), unit(m[3]), num(m[2])))));
    take(re(`${WS}om et halvt år${WE}`), () => due(iso(addMonths(today0(), 6))));
    take(re(`${WS}${PRE}(${DAY})${PART}${WE}`), (m) => { if (!due(iso(nextWeekday(DAYS.indexOf(m[2].toLowerCase()), false)))) return false; part(m[3]); return true; });
    // Korte dage. "man", "søn" og "tor" er også almindelige ord og navne, så de kræver "på", "inden" eller "senest".
    const short = (d) => iso(nextWeekday(DAYS.findIndex((x) => x.startsWith(d.toLowerCase())), false));
    take(re(`${WS}(?:på|inden|senest) (man|tirs?|ons|tors?|fre|lør|søn)(?=\\s*$|\\s+kl)`), (m) => due(short(m[2])));
    take(re(`${WS}(tirs?|ons|tors|fre|lør)(?=\\s*$|\\s+kl)`), (m) => due(short(m[2])));
    take(re(`${WS}${PRE}(?:d\\.? ?|den )?(\\d{1,2})\\.? (${MONTHS.join('|')}|jan|feb|mar|apr|jun|jul|aug|sep|okt|nov|dec)\\.?(?: (\\d{4}))?${WE}`), (m) => (
      due(futureDate(+m[2], MONTHS.findIndex((x) => x.startsWith(m[3].toLowerCase().slice(0, 3))), m[4] && +m[4]))));
    // 19/12 eller d. 19.12 (punktum kun med "d."/"den", så "1.5 l" ikke bliver en dato)
    take(re(`${WS}${PRE}(?:(d\\.? ?|den )(\\d{1,2})[/.]|(\\d{1,2})/)(\\d{1,2})(?:[/.-](\\d{4}|\\d{2}))?${WE}`), (m) => {
      const after = t.slice(m.index + m[0].length);
      if (!m[2] && !m[6] && +m[4] < +m[5] && +m[5] <= 4 && re(`^\\s+(?:${MEASURE})${WE}`).test(after)) return false;
      const y = m[6] ? (m[6].length === 2 ? 2000 + +m[6] : +m[6]) : null;
      return due(futureDate(+(m[3] || m[4]), +m[5] - 1, y));
    });
    take(re(`${WS}${PRE}(?:den|d\\.) ?(\\d{1,2})\\.?(?=\\s*$)`), (m) => due(nextDayOfMonth(+m[2])));

    if (out.repeat && !out.due) out.due = iso(today0());
    if (out.due && !out.dues.length) out.dues = [out.due];
    let title = t.replace(/\s+/g, ' ').replace(/ ([,.!?])/g, '$1').trim().replace(/^(til|på)\s+/i, '');
    if (!title) return { title: text.trim(), assignee: undefined, due: null, dues: [], repeat: null, every: 1, sectionId: undefined, listId }; // kun en dato: tag teksten bogstaveligt
    if (parts.length) title += ` (${parts.join(', ')})`;
    out.title = title.charAt(0).toUpperCase() + title.slice(1);
    return out;
  }

  const api = { MONTHS, DAYS, iso, fromIso, addDays, today0, addMonths, addRepeat, nextDue, repeatPatch, nextWeekday, futureDate, bucket, parse };
  if (typeof module === 'object' && module.exports) module.exports = api; else window.TodoLogic = api;
})();
