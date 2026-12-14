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
