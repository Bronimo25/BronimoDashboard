// Udfolder ICS-tekst til konkrete aftaler i et tidsvindue (inkl. gentagelser og undtagelser).
// deno-lint-ignore-file no-explicit-any
export type CalEvent = {
  title: string; start: string; end: string; allDay: boolean;
  location?: string; calendar: string; color: string;
  uid?: string; recurring?: boolean;
  rid?: string; // hvilken gang i en serie (bruges, når kun den ene skal rettes eller slettes)
};

export function expandIcs(ICAL: any, ics: string, from: Date, to: Date, calendar: string, color: string): CalEvent[] {
  const root = new ICAL.Component(ICAL.parse(ics));
  for (const tz of root.getAllSubcomponents('vtimezone')) {
    try { ICAL.TimezoneService.register(tz); } catch { /* ignorer */ }
  }
  const masters = new Map<string, any>();
  const exceptions: any[] = [];
  for (const comp of root.getAllSubcomponents('vevent')) {
    const ev = new ICAL.Event(comp);
    if (ev.isRecurrenceException()) exceptions.push(ev);
    else masters.set(ev.uid, ev);
  }
  for (const ex of exceptions) {
    const m = masters.get(ex.uid);
    if (m) m.relateException(ex); else masters.set(ex.uid + ex.recurrenceId, ex);
  }

  const out: CalEvent[] = [];
  const push = (ev: any, s: any, e: any, rid?: string) => {
    const start: Date = s.toJSDate();
    const end: Date = e ? e.toJSDate() : start;
    if (end <= from && !(s.isDate && end.getTime() === start.getTime() && start >= from)) return;
    if (start >= to) return;
    out.push({
      title: ev.summary || '(uden titel)',
      start: s.isDate ? s.toString() : start.toISOString(),
      end: s.isDate ? (e ? e.toString() : s.toString()) : end.toISOString(),
      allDay: !!s.isDate,
      location: ev.location || undefined,
      calendar, color,
      uid: ev.uid || undefined,
      recurring: ev.isRecurring ? (ev.isRecurring() || ev.isRecurrenceException()) : undefined,
      rid,
    });
  };

  for (const ev of masters.values()) {
    if (ev.component.getFirstPropertyValue('status') === 'CANCELLED') continue;
    if (!ev.isRecurring()) { push(ev, ev.startDate, ev.endDate); continue; }
    const it = ev.iterator();
    let next; let guard = 0;
    while ((next = it.next()) && guard++ < 50000) {
      const d = ev.getOccurrenceDetails(next);
      if (d.startDate.toJSDate() >= to) break;
      push(d.item, d.startDate, d.endDate, next.toString());
    }
  }
  return out.sort((a, b) => a.start.localeCompare(b.start));
}
