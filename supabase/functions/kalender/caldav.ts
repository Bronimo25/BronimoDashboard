// Minimal iCloud CalDAV-klient: finder kalenderne og henter aftaler i et tidsvindue.
// deno-lint-ignore-file no-explicit-any
import { XMLParser } from 'npm:fast-xml-parser@4';

const parser = new XMLParser({ removeNSPrefix: true, ignoreAttributes: false, attributeNamePrefix: '@_', parseTagValue: false, trimValues: true });
const arr = (x: any) => (x == null ? [] : Array.isArray(x) ? x : [x]);
const text = (x: any): string => (x == null ? '' : typeof x === 'object' ? (x['#text'] ?? '') : String(x));

// Lange linjer er foldet i ICS, og tegn som komma kan stå med \ foran
const hasUid = (ics: string, uid: string) => [...ics.replace(/\r?\n[ \t]/g, '').matchAll(/^UID(?:;[^:\r\n]*)?:(.*)$/gm)].some((m) => m[1].trim().replace(/\\(.)/g, '$1') === uid);

export type DavCalendar = { url: string; name: string; color: string };

export class CalDav {
  private auth: string;
  private home: string | null = null;
  private root: string;
  private fetchFn: typeof fetch;
  constructor(user: string, password: string, root = 'https://caldav.icloud.com/', fetchFn: typeof fetch = fetch) {
    this.auth = 'Basic ' + btoa(unescape(encodeURIComponent(`${user}:${password}`)));
    this.root = root;
    this.fetchFn = fetchFn;
  }

  private async dav(method: string, url: string, depth: string, body: string) {
    const res = await this.fetchFn(url, {
      method,
      headers: { Authorization: this.auth, Depth: depth, 'Content-Type': 'application/xml; charset=utf-8' },
      body,
      redirect: 'follow',
      signal: AbortSignal.timeout(15000), // iCloud hænger af og til: giv op i stedet for at bruge hele funktionens tid
    }).catch((e) => { throw new Error(e?.name === 'TimeoutError' ? 'iCloud svarede ikke i tide' : `iCloud: ${e?.message || e}`); });
    if (res.status === 401) throw new Error('iCloud afviste login (tjek Apple-ID og app-specifik adgangskode)');
    if (res.status !== 207 && !res.ok) throw new Error(`CalDAV ${method} gav HTTP ${res.status}`);
    const xml = parser.parse(await res.text());
    return arr(xml?.multistatus?.response);
  }

  private propOf(resp: any) {
    // Saml alle <prop> fra propstat med status 200
    const out: any = {};
    for (const ps of arr(resp.propstat)) {
      if (ps.status && !String(ps.status).includes('200')) continue;
      Object.assign(out, ps.prop || {});
    }
    return out;
  }

  async calendarHome(): Promise<string> {
    if (this.home) return this.home;
    const r1 = await this.dav('PROPFIND', this.root, '0',
      '<d:propfind xmlns:d="DAV:"><d:prop><d:current-user-principal/></d:prop></d:propfind>');
    const principal = text(this.propOf(r1[0])['current-user-principal']?.href);
    if (!principal) throw new Error('Fandt ikke iCloud-brugeren');
    const pUrl = new URL(principal, this.root).toString();
    const r2 = await this.dav('PROPFIND', pUrl, '0',
      '<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><c:calendar-home-set/></d:prop></d:propfind>');
    const home = text(this.propOf(r2[0])['calendar-home-set']?.href);
    if (!home) throw new Error('Fandt ikke kalendermappen i iCloud');
    this.home = new URL(home, pUrl).toString();
    return this.home;
  }

  async calendars(): Promise<DavCalendar[]> {
    const home = await this.calendarHome();
    const rs = await this.dav('PROPFIND', home, '1',
      `<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="http://apple.com/ns/ical/">
        <d:prop><d:displayname/><d:resourcetype/><a:calendar-color/><c:supported-calendar-component-set/></d:prop></d:propfind>`);
    const out: DavCalendar[] = [];
    for (const r of rs) {
      const p = this.propOf(r);
      const rt = p.resourcetype;
      if (!rt || typeof rt !== 'object' || !('calendar' in rt)) continue;
      // Kun kalendere med aftaler (ikke påmindelser)
      const comps = JSON.stringify(p['supported-calendar-component-set'] ?? '');
      if (comps && comps !== '""' && !comps.includes('VEVENT')) continue;
      const color = text(p['calendar-color']).slice(0, 7) || '#6ea8fe';
      out.push({ url: new URL(text(r.href), home).toString(), name: text(p.displayname) || 'Kalender', color });
    }
    return out;
  }

  // Én aftale ud fra UID: { href, etag, ics } eller null.
  // iCloud afviser opslag på UID (HTTP 412), så der hentes på tid, som i events(), og UID'et findes her.
  // near = aftalens starttid: først dagene omkring den, og ellers et år tilbage og to år frem.
  async find(cal: DavCalendar, uid: string, near?: string): Promise<{ href: string; etag: string; ics: string } | null> {
    const day = 86400000; const t = near ? Date.parse(near) : NaN; const now = Date.now();
    const spans = [[now - 400 * day, now + 800 * day]];
    if (!Number.isNaN(t)) spans.unshift([t - 2 * day, t + 2 * day]);
    for (const [a, b] of spans) {
      for (const r of await this.query(cal, new Date(a), new Date(b), '<d:getetag/>')) {
        const p = this.propOf(r); const ics = text(p['calendar-data']);
        if (hasUid(ics, uid)) return { href: new URL(text(r.href), cal.url).toString(), etag: text(p.getetag), ics };
      }
    }
    return null;
  }

  // Gem en aftale. Ny: If-None-Match: * (overskriver aldrig). Ret: If-Match med etag.
  async put(url: string, ics: string, etag?: string) {
    const res = await this.fetchFn(url, {
      method: 'PUT',
      headers: { Authorization: this.auth, 'Content-Type': 'text/calendar; charset=utf-8', ...(etag ? { 'If-Match': etag } : { 'If-None-Match': '*' }) },
      body: ics,
    });
    if (res.status === 401) throw new Error('iCloud afviste login (tjek Apple-ID og app-specifik adgangskode)');
    if (res.status === 412) throw new Error('Aftalen er ændret imens. Prøv igen.');
    if (!res.ok) throw new Error(`iCloud gemte ikke aftalen (HTTP ${res.status})`);
  }

  async remove(url: string, etag?: string) {
    const res = await this.fetchFn(url, { method: 'DELETE', headers: { Authorization: this.auth, ...(etag ? { 'If-Match': etag } : {}) } });
    if (res.status === 401) throw new Error('iCloud afviste login (tjek Apple-ID og app-specifik adgangskode)');
    if (!res.ok && res.status !== 404) throw new Error(`iCloud slettede ikke aftalen (HTTP ${res.status})`);
  }

  private query(cal: DavCalendar, from: Date, to: Date, props = '') {
    const fmt = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    return this.dav('REPORT', cal.url, '1',
      `<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
        <d:prop>${props}<c:calendar-data/></d:prop>
        <c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT">
          <c:time-range start="${fmt(from)}" end="${fmt(to)}"/>
        </c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`);
  }

  async events(cal: DavCalendar, from: Date, to: Date): Promise<string[]> {
    const rs = await this.query(cal, from, to);
    return rs.map((r) => text(this.propOf(r)['calendar-data'])).filter(Boolean);
  }
}
