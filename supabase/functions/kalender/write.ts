// Opret/ret/slet aftaler i iCloud (bruges af stemmeassistenten). Kun enkeltstående aftaler kan rettes eller slettes,
// ikke gentagne serier, så en fejl aldrig rammer en hel serie.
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

export async function createEvent(dav: CalDav, cal: DavCalendar, e: NewEvent) {
  const uid = `${crypto.randomUUID()}@home.bronimo.dk`;
  const url = new URL(`${encodeURIComponent(uid)}.ics`, cal.url.endsWith('/') ? cal.url : `${cal.url}/`).toString();
  await dav.put(url, buildIcs(uid, e));
  return { uid };
}

const shiftDay = (s: string, n: number) => { const d = new Date(`${s}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

// Ret: ændrer kun titel/tid/sted i den eksisterende aftale. Noter, alarmer, deltagere, link m.m. bliver stående.
export async function updateEvent(ICAL: any, dav: CalDav, cal: DavCalendar, uid: string, patch: Partial<NewEvent>) {
  const found = await dav.find(cal, uid);
  if (!found) throw new Error('Fandt ikke aftalen');
  const root = new ICAL.Component(ICAL.parse(found.ics));
  const evs = root.getAllSubcomponents('vevent');
  if (evs.length !== 1 || evs[0].getFirstPropertyValue('rrule') || evs[0].getFirstPropertyValue('recurrence-id')) throw new Error('Gentagne aftaler kan ikke rettes herfra');
  const ve = evs[0];
  const ev = new ICAL.Event(ve);
  const cur: NewEvent = {
    title: ev.summary || '', allDay: ev.startDate.isDate, location: ev.location || undefined,
    start: '', end: '',
  };
  const toLocal = (t: any) => new Date(t.toJSDate()).toLocaleString('sv-SE', { timeZone: TZ }).slice(0, 16).replace(' ', 'T');
  if (cur.allDay) {
    cur.start = ev.startDate.toString();
    if (ev.endDate) { const e = ev.endDate.clone(); e.adjust(-1, 0, 0, 0); cur.end = e.toString() < cur.start ? cur.start : e.toString(); } else cur.end = cur.start;
  }
  else { cur.start = toLocal(ev.startDate); cur.end = toLocal(ev.endDate || ev.startDate); }
  const next: NewEvent = { ...cur, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined && v !== null && v !== '')) } as NewEvent;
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
  if (next.location && next.location !== cur.location) {
    ve.updatePropertyWithValue('location', next.location);
    ve.removeAllProperties('x-apple-structured-location'); // Apples kortpunkt hører til det gamle sted
  }
  if (next.start !== cur.start || next.end !== cur.end || !!next.allDay !== !!cur.allDay) {
    // Tiderne tages fra buildIcs, så nye og rettede aftaler skrives ens
    const fresh = new ICAL.Component(ICAL.parse(buildIcs(uid, next))).getFirstSubcomponent('vevent');
    for (const p of ['dtstart', 'dtend', 'duration']) ve.removeAllProperties(p);
    for (const p of ['dtstart', 'dtend']) ve.addProperty(ICAL.Property.fromString(fresh.getFirstProperty(p).toICALString()));
  }
  const now = ICAL.Time.fromJSDate(new Date(), true);
  ve.updatePropertyWithValue('dtstamp', now);
  ve.updatePropertyWithValue('last-modified', now);
  ve.updatePropertyWithValue('sequence', (Number(ve.getFirstPropertyValue('sequence')) || 0) + 1);
  await dav.put(found.href, root.toString(), found.etag || undefined);
  return { uid };
}

export async function deleteEvent(ICAL: any, dav: CalDav, cal: DavCalendar, uid: string) {
  const found = await dav.find(cal, uid);
  if (!found) throw new Error('Fandt ikke aftalen');
  const root = new ICAL.Component(ICAL.parse(found.ics));
  const evs = root.getAllSubcomponents('vevent');
  if (evs.length !== 1 || evs[0].getFirstPropertyValue('rrule')) throw new Error('Gentagne aftaler kan ikke slettes herfra');
  await dav.remove(found.href, found.etag || undefined);
}
