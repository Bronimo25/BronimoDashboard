// Kalenderabonnementer: et hemmeligt ICS/webcal-link (fx en Outlook-arbejdskalender, der er "publiceret"
// som ICS). Linkene gemmes i Vault via kalender_get_feeds/kalender_set_feeds og sendes aldrig til browseren.
// deno-lint-ignore-file no-explicit-any
export type Feed = { id: string; name: string; url: string; color: string; on: boolean };

const COLORS = ['#0f6cbd', '#c239b3', '#e3008c', '#ca5010', '#498205', '#038387', '#8764b8'];
const MAX_BYTES = 8 * 1024 * 1024;

export async function loadFeeds(admin: any): Promise<Feed[]> {
  const { data, error } = await admin.rpc('kalender_get_feeds');
  if (error) throw new Error('Kunne ikke læse kalenderabonnementerne');
  if (!data) return [];
  try { const list = JSON.parse(data); return Array.isArray(list) ? list : []; } catch { return []; }
}

export async function saveFeeds(admin: any, feeds: Feed[]) {
  const { error } = await admin.rpc('kalender_set_feeds', { p_feeds: JSON.stringify(feeds) });
  if (error) throw new Error('Kunne ikke gemme kalenderabonnementerne');
}

// Det browseren må se: alt undtagen selve linket (kun værten, så man kan se om det er Outlook).
export const publicFeed = (f: Feed) => ({ id: f.id, name: f.name, color: f.color, on: f.on, host: new URL(f.url).hostname });

export function normalizeUrl(raw: string): string {
  let s = String(raw || '').trim();
  if (/^webcals?:\/\//i.test(s)) s = s.replace(/^webcals?:\/\//i, 'https://');
  let u: URL;
  try { u = new URL(s); } catch { throw new Error('Det ligner ikke et link. Kopiér hele ICS-linket fra Outlook.'); }
  if (u.protocol === 'http:') u.protocol = 'https:';
  if (u.protocol !== 'https:') throw new Error('Linket skal starte med https:// eller webcal://');
  // Ingen interne adresser: funktionen henter linket fra Supabase-serveren.
  const h = u.hostname;
  if (h === 'localhost' || /^[\d.]+$/.test(h) || h.includes(':') || /\.(local|internal|lan)$/i.test(h)) {
    throw new Error('Linket skal pege på en offentlig adresse');
  }
  return u.toString();
}

export async function fetchIcs(url: string): Promise<string> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(url, { signal: ctrl.signal, redirect: 'follow', headers: { Accept: 'text/calendar, */*' } });
    if (res.status === 404 || res.status === 410) throw new Error('linket findes ikke længere (er kalenderen stoppet med at blive delt?)');
    if (!res.ok) throw new Error(`svarede ${res.status}`);
    const text = await res.text();
    if (text.length > MAX_BYTES) throw new Error('kalenderen er for stor');
    if (!/BEGIN:VCALENDAR/i.test(text)) throw new Error('linket giver ikke en kalender (ICS). Brug ICS-linket, ikke HTML-linket.');
    return text;
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new Error('svarede ikke i tide');
    throw e;
  } finally {
    clearTimeout(t);
  }
}

export function nextColor(feeds: Feed[]) {
  return COLORS.find((c) => !feeds.some((f) => f.color === c)) || COLORS[feeds.length % COLORS.length];
}

// Navn fra kalenderen selv (X-WR-CALNAME), hvis brugeren ikke skrev et.
export function calName(ics: string): string {
  const m = ics.match(/^X-WR-CALNAME:(.*)$/im);
  return m ? m[1].trim().replace(/\\,/g, ',') : '';
}

// Samme link hentes højst én gang ad gangen og genbruges i 5 min (Outlook-links kan være flere MB).
const icsCache = new Map<string, { at: number; p: Promise<string> }>();
export function fetchIcsCached(url: string): Promise<string> {
  const hit = icsCache.get(url);
  if (hit && Date.now() - hit.at < 5 * 60 * 1000) return hit.p;
  const p = fetchIcs(url);
  icsCache.set(url, { at: Date.now(), p });
  p.catch(() => { if (icsCache.get(url)?.p === p) icsCache.delete(url); });
  return p;
}

// Smider aftaler væk, der helt sikkert ligger uden for vinduet, FØR ical.js læser kalenderen.
// En Outlook-kalender indeholder typisk alle aftaler mange år tilbage, og at parse dem alle hver gang
// var det, der fik funktionen til at ramme CPU-/hukommelsesgrænsen. Gentagne aftaler (RRULE) beholdes,
// medmindre de sluttede (UNTIL) før vinduet. Flyttede forekomster (RECURRENCE-ID) beholdes, hvis enten
// den oprindelige eller den nye dato ligger i vinduet.
export function trimIcs(ics: string, from: Date, to: Date): string {
  const ymd = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, '');
  const lo = ymd(new Date(from.getTime() - 2 * 86400000));
  const hi = ymd(new Date(to.getTime() + 2 * 86400000));
  const re = /BEGIN:VEVENT\r?\n[\s\S]*?END:VEVENT\r?\n?/g;
  const out: string[] = [];
  let last = 0;
  for (let m = re.exec(ics); m; m = re.exec(ics)) {
    out.push(ics.slice(last, m.index));
    last = re.lastIndex;
    if (keepEvent(m[0], lo, hi)) out.push(m[0]);
  }
  out.push(ics.slice(last));
  return out.join('');
}

function dateOf(ev: string, prop: string): string | null {
  const m = ev.match(new RegExp(`^${prop}(?:;[^\\r\\n]*)?:(\\d{8})(?:T\\d{6}Z?)?[ \\t]*\\r?$`, 'm'));
  return m ? m[1] : null;
}

function keepEvent(ev: string, lo: string, hi: string): boolean {
  const start = dateOf(ev, 'DTSTART');
  if (!start) return true; // ukendt format: lad ical.js afgøre det
  if (/^RRULE[;:]/m.test(ev)) {
    if (start > hi) return false;
    const until = ev.match(/^RRULE[;:][^\r\n]*UNTIL=(\d{8})/m);
    return !until || until[1] >= lo;
  }
  const rid = dateOf(ev, 'RECURRENCE-ID');
  if (rid && rid >= lo && rid <= hi) return true;
  const end = dateOf(ev, 'DTEND') || start;
  return end >= lo && start <= hi;
}
