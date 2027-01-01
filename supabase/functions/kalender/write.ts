// Opret/ret/slet aftaler i iCloud (bruges af kalenderen på dashboardet og af stemmeassistenten).
// deno-lint-ignore-file no-explicit-any
import type { CalDav, DavCalendar } from './caldav.ts';

const TZ = 'Europe/Copenhagen';
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const LOCAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

// "2026-12-12T16:00" i dansk tid -> Date (UTC)
export function fromLocal(s: string): Date {
  const [d, t] = s.split('T');
  const [y, m, day] = d.split('-').map(Number);
  const [hh, mm] = t.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, day, hh, mm);
  const off = (at: number) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
      .formatToParts(new Date(at)).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - at;
  };
  let t1 = guess - off(guess);
  t1 = guess - off(t1);
  return new Date(t1);
}

const icsDate = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const icsDay = (s: string) => s.replace(/-/g, '');
const nextDay = (s: string) => { const d = new Date(`${s}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
const escText = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
// Linjer over 75 oktetter foldes (RFC 5545)
function fold(line: string) {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const out: string[] = []; let cur = '';
  for (const ch of line) {
    if (enc.encode(cur + ch).length > (out.length ? 74 : 75)) { out.push(cur); cur = ''; }
    cur += ch;
  }
  out.push(cur);
  return out.join('\r\n ');
}

export type NewEvent = { title: string; start: string; end?: string; allDay?: boolean; location?: string };

export function validate(e: NewEvent): string | null {
  if (!e || typeof e.title !== 'string' || !e.title.trim() || e.title.length > 200) return 'Mangler titel';
  if (e.allDay) {
    if (!DATE.test(e.start) || (e.end && !DATE.test(e.end))) return 'Dato skal være ÅÅÅÅ-MM-DD';
  } else if (!LOCAL.test(e.start) || (e.end && !LOCAL.test(e.end))) return 'Tid skal være ÅÅÅÅ-MM-DDTTT:MM';
  if (e.location && e.location.length > 200) return 'Stedet er for langt';
  return null;
}

export function buildIcs(uid: string, e: NewEvent): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Bronimo Home//Assistent//DA', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT',
    `UID:${uid}`, `DTSTAMP:${icsDate(new Date())}`, `SUMMARY:${escText(e.title.trim())}`];
  if (e.allDay) {
    // Slutdato i ICS er dagen EFTER sidste dag
    const last = e.end && e.end >= e.start ? e.end : e.start;
    lines.push(`DTSTART;VALUE=DATE:${icsDay(e.start)}`, `DTEND;VALUE=DATE:${icsDay(nextDay(last))}`);
  } else {
    const s = fromLocal(e.start);
    const en = e.end ? fromLocal(e.end) : new Date(s.getTime() + 3600000);
    lines.push(`DTSTART:${icsDate(s)}`, `DTEND:${icsDate(en > s ? en : new Date(s.getTime() + 3600000))}`);
  }
  if (e.location) lines.push(`LOCATION:${escText(e.location)}`);
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

const eventUrl = (cal: DavCalendar, uid: string) => new URL(`${encodeURIComponent(uid)}.ics`, cal.url.endsWith('/') ? cal.url : `${cal.url}/`).toString();

export async function createEvent(dav: CalDav, cal: DavCalendar, e: NewEvent) {
  const uid = `${crypto.randomUUID()}@home.bronimo.dk`;
  await dav.put(eventUrl(cal, uid), buildIcs(uid, e));
  return { uid };
}

const shiftDay = (s: string, n: number) => { const d = new Date(`${s}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

// Gentagne aftaler rettes kun, når der udtrykkeligt er valgt et omfang. Uden omfang (stemmeassistenten) røres en serie aldrig.
//   one       = kun den ene gang (rid), serien står urørt
//   following = denne og alle senere (kun ved sletning)
//   all       = hele serien
export type Scope = { scope?: 'one' | 'following' | 'all'; rid?: string; to?: DavCalendar; at?: string }; // at = hvornår aftalen ligger nu (gør opslaget hurtigt)
export type Patch = Partial<Omit<NewEvent, 'location'>> & { location?: string | null }; // location: null fjerner stedet
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

function open(ICAL: any, ics: string) {
  const root = new ICAL.Component(ICAL.parse(ics));
  for (const tz of root.getAllSubcomponents('vtimezone')) { try { ICAL.TimezoneService.register(tz); } catch { /* ignorer */ } }
  const evs = root.getAllSubcomponents('vevent');
  const master = evs.find((v: any) => !v.getFirstProperty('recurrence-id'));
  const series = !!master && !!(master.getFirstProperty('rrule') || master.getFirstProperty('rdate'));
  return { root, evs, master, series, single: evs.length === 1 && !!master && !series };
}
const toLocal = (t: any) => new Date(t.toJSDate()).toLocaleString('sv-SE', { timeZone: TZ }).slice(0, 16).replace(' ', 'T');
const mins = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));

function touch(ICAL: any, ve: any) {
  const now = ICAL.Time.fromJSDate(new Date(), true);
  ve.updatePropertyWithValue('dtstamp', now);
  ve.updatePropertyWithValue('last-modified', now);
  ve.updatePropertyWithValue('sequence', (Number(ve.getFirstPropertyValue('sequence')) || 0) + 1);
}
function setLocation(ve: any, location: string | undefined) {
  if (location) ve.updatePropertyWithValue('location', location); else ve.removeAllProperties('location');
  ve.removeAllProperties('x-apple-structured-location'); // Apples kortpunkt hører til det gamle sted
}

// Ændrer kun titel/tid/sted i én VEVENT. Noter, alarmer, deltagere, link m.m. bliver stående.
function applyPatch(ICAL: any, ve: any, uid: string, patch: Patch) {
  const ev = new ICAL.Event(ve);
  const cur: NewEvent = {
    title: ev.summary || '', allDay: ev.startDate.isDate, location: ev.location || undefined,
    start: '', end: '',
  };
  if (cur.allDay) {
    cur.start = ev.startDate.toString();
    if (ev.endDate) { const e = ev.endDate.clone(); e.adjust(-1, 0, 0, 0); cur.end = e.toString() < cur.start ? cur.start : e.toString(); } else cur.end = cur.start;
  }
  else { cur.start = toLocal(ev.startDate); cur.end = toLocal(ev.endDate || ev.startDate); }
  const next: NewEvent = { ...cur, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined && v !== null && v !== '')) } as NewEvent;
  if (patch.location === null) next.location = undefined;
  // Flyttes starttiden uden ny sluttid, så bevar varigheden
  if (patch.start && !patch.end && !next.allDay && !cur.allDay && cur.start && cur.end) {
    const dur = fromLocal(cur.end).getTime() - fromLocal(cur.start).getTime();
    next.end = new Date(fromLocal(next.start).getTime() + dur).toLocaleString('sv-SE', { timeZone: TZ }).slice(0, 16).replace(' ', 'T');
  }
  if (patch.start && !patch.end && next.allDay && cur.allDay && cur.start && cur.end) {
    const days = Math.round((Date.parse(cur.end) - Date.parse(cur.start)) / 86400000);
    if (DATE.test(next.start)) next.end = shiftDay(next.start, days);
  }
  if (patch.allDay !== undefined && patch.allDay !== cur.allDay && !patch.end) next.end = undefined;
  const err = validate(next); if (err) throw new Error(err);
  if (next.title !== cur.title) ve.updatePropertyWithValue('summary', next.title.trim());
  if (next.location !== cur.location) setLocation(ve, next.location);
  if (next.start !== cur.start || next.end !== cur.end || !!next.allDay !== !!cur.allDay) {
    // Tiderne tages fra buildIcs, så nye og rettede aftaler skrives ens
    const fresh = new ICAL.Component(ICAL.parse(buildIcs(uid, next))).getFirstSubcomponent('vevent');
    for (const p of ['dtstart', 'dtend', 'duration']) ve.removeAllProperties(p);
    for (const p of ['dtstart', 'dtend']) ve.addProperty(ICAL.Property.fromString(fresh.getFirstProperty(p).toICALString()));
  }
  touch(ICAL, ve);
}

// Den gang i serien, som rid peger på (rid kommer fra expandIcs)
function occurrence(ICAL: any, master: any, rid: string | undefined) {
  const it = new ICAL.Event(master).iterator();
  let n; let guard = 0;
  while ((n = it.next()) && guard++ < 50000) {
    const k = n.toString();
    if (k === rid) return n.clone();
    if (rid && k.slice(0, 10) > rid.slice(0, 10)) break;
  }
  throw new Error('Fandt ikke den dag i serien. Kalenderen er måske ændret imens.');
}
const exceptionFor = (evs: any[], at: any) => evs.find((v) => {
  const r = v.getFirstPropertyValue('recurrence-id');
  return r && (at.isDate || r.isDate ? r.toString().slice(0, 10) === at.toString().slice(0, 10) : r.toUnixTime() === at.toUnixTime());
});
// Samme slags tid som seriens start (dato eller klokkeslæt, samme tidszone)
function likeStart(ICAL: any, master: any, name: string, at: any) {
  const p = new ICAL.Property(name);
  const tzid = master.getFirstProperty('dtstart').getParameter('tzid');
  if (at.isDate) p.resetType('date');
  p.setValue(at);
  if (tzid) p.setParameter('tzid', tzid);
  return p;
}

function patchOne(ICAL: any, root: any, evs: any[], master: any, uid: string, rid: string | undefined, patch: Patch) {
  const at = occurrence(ICAL, master, rid);
  let ve = exceptionFor(evs, at);
  if (!ve) {
    const ev = new ICAL.Event(master);
    const len = ev.duration;
    ve = new ICAL.Component(JSON.parse(JSON.stringify(master.toJSON())));
    for (const p of ['rrule', 'rdate', 'exdate', 'exrule', 'dtstart', 'dtend', 'duration']) ve.removeAllProperties(p);
    const end = at.clone(); end.addDuration(len);
    ve.addProperty(likeStart(ICAL, master, 'dtstart', at.clone()));
    ve.addProperty(likeStart(ICAL, master, 'dtend', end));
    ve.addProperty(likeStart(ICAL, master, 'recurrence-id', at.clone()));
    root.addSubcomponent(ve);
  }
  applyPatch(ICAL, ve, uid, patch);
  return rid;
}

// Hele serien: titel, sted og klokkeslæt ("HH:MM" dansk tid). Datoen kan ikke flyttes, for så passer gentagelsen ikke længere.
function patchAll(ICAL: any, evs: any[], master: any, rid: string | undefined, patch: Patch) {
  const at = occurrence(ICAL, master, rid);
  const exs = evs.filter((v) => v !== master);
  let out = rid;
  const title = patch.title?.trim();
  if (title !== undefined) {
    if (!title || title.length > 200) throw new Error('Mangler titel');
    const old = master.getFirstPropertyValue('summary');
    for (const v of evs) if (v === master || v.getFirstPropertyValue('summary') === old) v.updatePropertyWithValue('summary', title);
  }
  if (patch.location !== undefined) {
    if (patch.location && patch.location.length > 200) throw new Error('Stedet er for langt');
    const old = master.getFirstPropertyValue('location');
    for (const v of evs) if (v === master || v.getFirstPropertyValue('location') === old) setLocation(v, patch.location || undefined);
  }
  if (patch.start || patch.end) {
    if (at.isDate) throw new Error('Datoen kan kun ændres for én gang ad gangen');
    if (!HHMM.test(patch.start || '') || !HHMM.test(patch.end || '')) throw new Error('Tid skal være TT:MM');
    const delta = mins(patch.start!) - mins(toLocal(at).slice(11));
    const dur = ((mins(patch.end!) - mins(patch.start!) + 1440) % 1440) || 60;
    const rules = master.getAllProperties('rrule');
    if (delta && rules.some((r: any) => { const v = r.getFirstValue(); return ['BYHOUR', 'BYMINUTE'].some((k) => (v.parts?.[k] || []).length); })) throw new Error('Den her gentagelse kan kun rettes i Apples kalender');
    const shift = (t: any) => { const c = t.clone(); if (!c.isDate) c.adjust(0, 0, delta, 0); return c; };
    const plus = (t: any) => { const c = t.clone(); c.adjust(0, 0, dur, 0); return c; };
    const start = master.getFirstProperty('dtstart'); const first = start.getFirstValue();
    const oldLen = new ICAL.Event(master).duration.toSeconds();
    if (oldLen >= 86400) throw new Error('Den her gentagelse kan kun rettes i Apples kalender'); // over flere døgn: TT:MM siger ikke nok
    if (shift(first).toString().slice(0, 10) !== first.toString().slice(0, 10)) throw new Error('Den her gentagelse kan kun rettes i Apples kalender');
    // Enkelte gange, der ikke selv er flyttet, følger med serien
    for (const v of exs) {
      const r = v.getFirstProperty('recurrence-id'); const rv = r.getFirstValue();
      const e = new ICAL.Event(v);
      const plain = !e.startDate.isDate && !rv.isDate && e.startDate.toUnixTime() === rv.toUnixTime() && e.duration.toSeconds() === oldLen;
      if (plain) setSpan(ICAL, v, shift(e.startDate), plus(shift(e.startDate)), v.getFirstProperty('dtstart').getParameter('tzid'));
      r.setValue(shift(rv));
    }
    for (const name of ['exdate', 'rdate']) for (const p of master.getAllProperties(name)) {
      const vals = p.getValues().map((x: any) => (typeof x.adjust === 'function' ? shift(x) : x));
      if (vals.length > 1) p.setValues(vals); else p.setValue(vals[0]);
    }
    for (const r of rules) { const v = r.getFirstValue(); if (v.until && !v.until.isDate) { v.until = shift(v.until); r.setValue(v); } }
    setSpan(ICAL, master, shift(first), plus(shift(first)), start.getParameter('tzid'));
    out = shift(at).toString();
  }
  for (const v of evs) touch(ICAL, v);
  return out;
}
function setSpan(ICAL: any, ve: any, s: any, e: any, tzid: string | undefined) {
  for (const p of ['dtstart', 'dtend', 'duration']) ve.removeAllProperties(p);
  for (const [n, t] of [['dtstart', s], ['dtend', e]] as const) {
    const p = new ICAL.Property(n); p.setValue(t); if (tzid) p.setParameter('tzid', tzid); ve.addProperty(p);
  }
}

// Ret en aftale. Med "to" flyttes den til en anden kalender: kopien gemmes først, og originalen slettes bagefter.
export async function updateEvent(ICAL: any, dav: CalDav, cal: DavCalendar, uid: string, patch: Patch, opts: Scope = {}) {
  const found = await dav.find(cal, uid, opts.at);
  if (!found) throw new Error('Fandt ikke aftalen');
  const { root, evs, master, series, single } = open(ICAL, found.ics);
  let rid: string | undefined;
  if (single) applyPatch(ICAL, master, uid, patch);
  else if (!series || (opts.scope !== 'one' && opts.scope !== 'all')) throw new Error('Gentagne aftaler kan ikke rettes herfra');
  else if (opts.scope === 'one') rid = patchOne(ICAL, root, evs, master, uid, opts.rid, patch);
  else rid = patchAll(ICAL, evs, master, opts.rid, patch);

  if (!opts.to || opts.to.url === cal.url) {
    await dav.put(found.href, root.toString(), found.etag || undefined);
    return { uid, rid };
  }
  if (opts.scope === 'one') throw new Error('Kun hele serien kan flyttes til en anden kalender');
  if (evs.some((v: any) => v.getFirstProperty('attendee') || v.getFirstProperty('organizer'))) throw new Error('Aftaler med inviterede kan kun flyttes i Apples kalender');
  const moved = `${crypto.randomUUID()}@home.bronimo.dk`;
  for (const v of evs) v.updatePropertyWithValue('uid', moved);
  const url = eventUrl(opts.to, moved);
  await dav.put(url, root.toString());
  try { await dav.remove(found.href, found.etag || undefined); } catch (e) {
    await dav.remove(url).catch(() => {}); // ellers ville aftalen stå i begge kalendere
    throw e;
  }
  return { uid: moved, rid };
}

export async function deleteEvent(ICAL: any, dav: CalDav, cal: DavCalendar, uid: string, opts: Scope = {}) {
  const found = await dav.find(cal, uid, opts.at);
  if (!found) throw new Error('Fandt ikke aftalen');
  const { root, evs, master, series, single } = open(ICAL, found.ics);
  if (!single && (!series || !opts.scope)) throw new Error('Gentagne aftaler kan ikke slettes herfra');
  if (single || opts.scope === 'all') { await dav.remove(found.href, found.etag || undefined); return; }
  const at = occurrence(ICAL, master, opts.rid);
  if (opts.scope === 'one') {
    const ex = exceptionFor(evs, at); if (ex) root.removeSubcomponent(ex);
    master.addProperty(likeStart(ICAL, master, 'exdate', at));
  } else {
    for (const v of evs) { const r = v.getFirstPropertyValue('recurrence-id'); if (r && r.compare(at) >= 0) root.removeSubcomponent(v); }
    let until = at.clone();
    if (at.isDate) until.adjust(-1, 0, 0, 0); else { until.adjust(0, 0, 0, -1); if (until.zone !== ICAL.Timezone.localTimezone) until = until.convertToZone(ICAL.Timezone.utcTimezone); }
    for (const r of master.getAllProperties('rrule')) { const v = r.getFirstValue(); v.count = null; v.until = until; r.setValue(v); }
    for (const p of master.getAllProperties('rdate')) {
      const keep = p.getValues().filter((x: any) => typeof x.compare !== 'function' || x.compare(at) < 0);
      if (!keep.length) master.removeProperty(p); else if (keep.length > 1) p.setValues(keep); else p.setValue(keep[0]);
    }
  }
  // Var det den sidste tilbage, slettes hele aftalen
  if (!new ICAL.Event(master).iterator().next()) { await dav.remove(found.href, found.etag || undefined); return; }
  touch(ICAL, master);
  await dav.put(found.href, root.toString(), found.etag || undefined);
}
