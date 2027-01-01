// Henter familiens iCloud-kalendere via CalDAV og returnerer aftaler som JSON til dashboardet.
// Apple-ID og app-specifik adgangskode indtastes på dashboardet (⚙️) og gemmes krypteret i
// Supabase Vault via kalender_set_credentials(). Adgangskoden sendes aldrig tilbage til browseren.
// Kun brugere i allowed_users (samme login som dashboardet) får svar.
//
//   GET  ?days=8                 -> { events, errors, calendars }
//   GET  ?from=2026-11-30&days=42 -> samme, fra en bestemt dag (op til 200 dage; Planlæg og månedskalenderen)
//        Svaret har også fetchedAt (hvornår data er hentet), stale (kalendere der vises med sidste gode data) og maxDays.
//   GET  ?action=status          -> { configured, appleId, calendars }
//   POST { action:'save', appleId, password }  -> tester login og gemmer
//   POST { action:'clear' }      -> sletter oplysningerne
//   POST { action:'create', calendar, event:{ title, start, end?, allDay?, location? } } -> { uid }
//        (start/end: "2026-12-12T16:00" i dansk tid, eller "2026-12-12" for heldag)
//   POST { action:'update', calendar, uid, event:{ …kun det der ændres }, to?, scope?, rid? } -> { uid, rid? }
//        (to: flyt til den kalender. location:null fjerner stedet)
//   POST { action:'delete', calendar, uid, scope?, rid? } -> { ok }
//        Gentagne aftaler kræver scope: 'one' (kun gangen rid), 'following' (kun slet) eller 'all'.
//        Ved scope 'all' er start/end klokkeslæt ("16:30"), for datoen følger gentagelsen.
//   GET  …&fresh=1               -> spring den fælles cache over (lige efter en rettelse)
//   POST { action:'feed_add', url, name? }          -> abonnér på et ICS/webcal-link (fx Outlook), testes først
//   POST { action:'feed_update', id, on?, name? }   -> slå til/fra eller omdøb
//   POST { action:'feed_remove', id }               -> fjern abonnementet
// Abonnementer er skrivebeskyttede og vises som kalendere med feed:true. Linkene ligger i Vault.
import ICAL from 'npm:ical.js@2.1.0';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { expandIcs } from './expand.ts';
import { CalDav, type DavCalendar } from './caldav.ts';
import { createEvent, deleteEvent, updateEvent, validate, type Scope } from './write.ts';
import { gatherEvents, MAX_DAYS, overlaps, rangeShot, resetCache, snapshot, windowRange, type Snapshot } from './cache.ts';
import { calName, fetchIcs, loadFeeds, nextColor, normalizeUrl, publicFeed, saveFeeds, trimIcs, type Feed } from './feeds.ts';

const ALLOWED_ORIGINS = ['https://home.bronimo.dk', 'http://localhost:8000', 'http://localhost:8765'];
let client: { id: string; dav: CalDav } | null = null;
let lastId: string | null = null;

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

function cors(req: Request) {
  const origin = req.headers.get('origin') || '';
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    Vary: 'Origin',
  };
}

async function credentials(): Promise<{ user: string; pass: string } | null> {
  const { data, error } = await admin.rpc('kalender_get_credentials');
  if (error) throw new Error('Kunne ikke læse kalenderopsætningen');
  const row = Array.isArray(data) ? data[0] : data;
  if (row && row.apple_id && row.app_password) return { user: row.apple_id, pass: row.app_password };
  return null;
}

const davId = (c: { user: string; pass: string }) => `${c.user}:${c.pass.length}:${c.pass.slice(-4)}`;
function davFor(c: { user: string; pass: string }) {
  const id = davId(c);
  if (!client || client.id !== id) {
    // Ny forbindelse efter en fejl beholder cachen; kun et nyt login nulstiller den
    if (client === null ? lastId !== null && lastId !== id : true) resetCache();
    client = { id, dav: new CalDav(c.user, c.pass) }; lastId = id;
  }
  return client.dav;
}

// Henter alle kalendere (iCloud + abonnementer) i et tidsvindue.
function gather(creds: { user: string; pass: string } | null, active: Feed[], from: Date, to: Date) {
  return gatherEvents({
    icloud: creds ? async () => {
      try { return await davFor(creds).calendars(); } catch (e) { client = null; throw e; }
    } : null,
    davEvents: (c: DavCalendar) => davFor(creds!).events(c, from, to),
    feeds: active,
    expand: (ics: string, name: string, color: string, trim: boolean) => expandIcs(ICAL, trim ? trimIcs(ics, from, to) : ics, from, to, name, color),
  });
}

const mask = (email: string) => email.replace(/^(.{2}).*(@.*)$/, '$1•••$2');

Deno.serve(async (req) => {
  const headers = { ...cors(req), 'Content-Type': 'application/json' };
  if (req.method === 'OPTIONS') return new Response('ok', { headers });
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });

  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') || '' } },
  });
  const { data: allowed, error: authErr } = await sb.rpc('is_allowed_user');
  if (authErr || allowed !== true) return reply({ error: 'Ingen adgang' }, 403);

  const url = new URL(req.url);
  try {
    if (req.method === 'POST') {
      const body = await req.json().catch(() => ({}));
      if (body.action === 'clear') {
        const { error } = await admin.rpc('kalender_set_credentials', { p_user: null, p_password: null });
        if (error) throw new Error('Kunne ikke slette oplysningerne');
        client = null; resetCache();
        return reply({ configured: false });
      }
      if (body.action === 'save') {
        const user = String(body.appleId || '').trim();
        const pass = String(body.password || '').replace(/\s+/g, '');
        if (!user || !pass) return reply({ error: 'Udfyld Apple-ID og adgangskode' }, 400);
        const test = new CalDav(user, pass);
        const cals = await test.calendars(); // fejler ved forkert login
        const { error } = await admin.rpc('kalender_set_credentials', { p_user: user, p_password: pass });
        if (error) throw new Error('Kunne ikke gemme oplysningerne');
        client = { id: `${user}:${pass.length}:${pass.slice(-4)}`, dav: test }; resetCache();
        return reply({ configured: true, appleId: mask(user), calendars: cals.map((c) => ({ name: c.name, color: c.color })) });
      }
      if (body.action === 'feed_add') {
        const feeds = await loadFeeds(admin);
        if (feeds.length >= 10) return reply({ error: 'Der kan højst være 10 abonnementer' }, 400);
        const url = normalizeUrl(body.url);
        if (feeds.some((f) => f.url === url)) return reply({ error: 'Det link er allerede tilføjet' }, 400);
        let ics: string;
        try { ics = await fetchIcs(url); } catch (e) { return reply({ error: `Kunne ikke hente kalenderen: ${(e as Error).message}` }, 400); }
        try { expandIcs(ICAL, ics, new Date(), new Date(Date.now() + 86400000), 'test', ''); } catch {
          return reply({ error: 'Kalenderen kunne ikke læses' }, 400);
        }
        let name = String(body.name || '').trim().slice(0, 40) || calName(ics).slice(0, 40) || 'Arbejde';
        const taken = (n: string) => feeds.some((f) => f.name.toLowerCase() === n.toLowerCase());
        for (let i = 2; taken(name); i++) name = `${String(body.name || name).trim().slice(0, 36)} ${i}`;
        const feed: Feed = { id: crypto.randomUUID().slice(0, 8), name, url, color: nextColor(feeds), on: true };
        feeds.push(feed);
        await saveFeeds(admin, feeds);
        resetCache();
        return reply({ feeds: feeds.map(publicFeed) });
      }
      if (body.action === 'feed_update' || body.action === 'feed_remove') {
        let feeds = await loadFeeds(admin);
        const f = feeds.find((x) => x.id === body.id);
        if (!f) return reply({ error: 'Fandt ikke abonnementet' }, 404);
        if (body.action === 'feed_remove') feeds = feeds.filter((x) => x !== f);
        else {
          if (typeof body.on === 'boolean') f.on = body.on;
          const n = String(body.name || '').trim().slice(0, 40);
          if (n) {
            if (feeds.some((x) => x !== f && x.name.toLowerCase() === n.toLowerCase())) return reply({ error: 'Navnet er allerede brugt' }, 400);
            f.name = n;
          }
        }
        await saveFeeds(admin, feeds);
        resetCache();
        return reply({ feeds: feeds.map(publicFeed) });
      }
      if (['create', 'update', 'delete'].includes(body.action)) {
        const creds = await credentials();
        if (!creds) return reply({ error: 'Kalenderen er ikke sat op' }, 400);
        const dav = davFor(creds);
        const cals = await dav.calendars();
        const want = String(body.calendar || '').trim().toLowerCase();
        const cal = cals.find((c) => c.name.trim().toLowerCase() === want);
        if (!cal) return reply({ error: `Fandt ingen kalender ved navn "${body.calendar}". Kalendere: ${cals.map((c) => c.name).join(', ')}` }, 400);
        const uid = typeof body.uid === 'string' ? body.uid.slice(0, 300) : '';
        const scope = ['one', 'following', 'all'].includes(body.scope) ? body.scope : undefined;
        const opts: Scope = { scope, rid: typeof body.rid === 'string' ? body.rid.slice(0, 40) : undefined, at: typeof body.at === 'string' ? body.at.slice(0, 40) : undefined };
        if (body.to) {
          opts.to = cals.find((c) => c.name.trim().toLowerCase() === String(body.to).trim().toLowerCase());
          if (!opts.to) return reply({ error: `Fandt ingen kalender ved navn "${body.to}"` }, 400);
        }
        let out: unknown;
        if (body.action === 'create') {
          const err = validate(body.event); if (err) return reply({ error: err }, 400);
          out = await createEvent(dav, cal, body.event);
        } else if (!uid) return reply({ error: 'Mangler uid' }, 400);
        else if (body.action === 'update') out = await updateEvent(ICAL, dav, cal, uid, body.event || {}, opts);
        else { await deleteEvent(ICAL, dav, cal, uid, opts); out = { ok: true }; }
        resetCache();
        return reply(out);
      }
      return reply({ error: 'Ukendt handling' }, 400);
    }

    const [creds, feeds] = await Promise.all([credentials(), loadFeeds(admin)]);
    const active = feeds.filter((f) => f.on);
    const feedCals = active.map((f) => ({ name: f.name, color: f.color, feed: true }));
    if (url.searchParams.get('action') === 'status') {
      const pub = feeds.map(publicFeed);
      if (!creds) return reply({ configured: false, feeds: pub, calendars: feedCals });
      const cals = await davFor(creds).calendars();
      return reply({ configured: true, appleId: mask(creds.user), feeds: pub, calendars: [...cals.map((c) => ({ name: c.name, color: c.color })), ...feedCals] });
    }
    if (!creds && !active.length) return reply({ configured: false, events: [], errors: [] });

    if (url.searchParams.get('fresh') === '1') resetCache(); // en anden kopi af funktionen kan have skrevet
    // ?from=YYYY-MM-DD&days=N (op til MAX_DAYS dage fra en vilkårlig dag); ellers fra i går.
    const fromParam = url.searchParams.get('from') || '';
    const hasFrom = /^\d{4}-\d{2}-\d{2}$/.test(fromParam);
    const days = Math.min(MAX_DAYS, Math.max(1, Number(url.searchParams.get('days')) || 14));
    const from = hasFrom ? new Date(`${fromParam}T00:00:00Z`) : new Date();
    from.setUTCHours(0, 0, 0, 0); from.setUTCDate(from.getUTCDate() - 1);
    const to = new Date(from.getTime() + (days + 2) * 86400000);
    const cfg = `${creds ? davId(creds) : '-'}|${active.map((f) => `${f.id}:${f.url.length}`).join(',')}`;

    // Inden for det brede vindue (i dag −45 til +200 dage) deler alle kald ét fælles øjebliksbillede,
    // så Hjem, Planlæg og månedskalenderen ikke henter og udfolder alt hver for sig samtidig.
    const win = windowRange();
    let shot: Snapshot;
    if (from >= win.from && to <= win.to) shot = await snapshot(cfg, () => gather(creds, active, win.from, win.to));
    else shot = await rangeShot(`${cfg}|${from.toISOString().slice(0, 10)}|${days}`, () => gather(creds, active, from, to));
    const events = shot.events.filter((e) => overlaps(e, from, to));
    return reply({
      configured: true, events, errors: shot.errors, stale: shot.stale, fetchedAt: new Date(shot.at).toISOString(), maxDays: MAX_DAYS,
      calendars: [...shot.cals, ...feedCals],
    });
  } catch (e) {
    client = null;
    return reply({ error: (e as Error).message }, 502);
  }
});
