// Henter familiens iCloud-kalendere via CalDAV og returnerer aftaler som JSON til dashboardet.
// Apple-ID og app-specifik adgangskode indtastes på dashboardet (⚙️) og gemmes krypteret i
// Supabase Vault via kalender_set_credentials(). Adgangskoden sendes aldrig tilbage til browseren.
// Kun brugere i allowed_users (samme login som dashboardet) får svar.
//
//   GET  ?days=8                 -> { events, errors, calendars }
//   GET  ?start=2026-12-14&days=42 -> samme, fra en bestemt dato (Planlæg-fanen; op til 400 dage)
//   GET  ?action=status          -> { configured, appleId, calendars }
//   POST { action:'save', appleId, password }  -> tester login og gemmer
//   POST { action:'clear' }      -> sletter oplysningerne
//   POST { action:'create', calendar, event:{ title, start, end?, allDay?, location? } } -> { uid }
//        (start/end: "2026-12-12T16:00" i dansk tid, eller "2026-12-12" for heldag)
//   POST { action:'update', calendar, uid, event:{ …kun det der ændres } } -> { uid }
//   POST { action:'delete', calendar, uid } -> { ok }   (kun enkeltstående aftaler, ikke serier)
//   POST { action:'feed_add', url, name? }          -> abonnér på et ICS/webcal-link (fx Outlook), testes først
//   POST { action:'feed_update', id, on?, name? }   -> slå til/fra eller omdøb
//   POST { action:'feed_remove', id }               -> fjern abonnementet
// Abonnementer er skrivebeskyttede og vises som kalendere med feed:true. Linkene ligger i Vault.
import ICAL from 'npm:ical.js@2.1.0';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { expandIcs, type CalEvent } from './expand.ts';
import { CalDav, type DavCalendar } from './caldav.ts';
import { createEvent, deleteEvent, updateEvent, validate } from './write.ts';
import { calName, fetchIcs, loadFeeds, nextColor, normalizeUrl, publicFeed, saveFeeds, type Feed } from './feeds.ts';

const ALLOWED_ORIGINS = ['https://home.bronimo.dk', 'http://localhost:8000', 'http://localhost:8765'];
const CACHE_MS = 5 * 60 * 1000;
// Svar caches pr. periode (Hjem og Planlæg spørger om forskellige perioder)
const caches = new Map<string, { at: number; body: string }>();
let cache: { at: number; key: string; body: string } | null = null; // null = ryd alle

let client: { id: string; dav: CalDav } | null = null;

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

function davFor(c: { user: string; pass: string }) {
  const id = `${c.user}:${c.pass.length}:${c.pass.slice(-4)}`;
  if (!client || client.id !== id) { client = { id, dav: new CalDav(c.user, c.pass) }; cache = null; }
  return client.dav;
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
        client = null; cache = null;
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
        client = { id: `${user}:${pass.length}:${pass.slice(-4)}`, dav: test }; cache = null;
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
        cache = null;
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
        cache = null;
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
        let out: unknown;
        if (body.action === 'create') {
          const err = validate(body.event); if (err) return reply({ error: err }, 400);
          out = await createEvent(dav, cal, body.event);
        } else if (!uid) return reply({ error: 'Mangler uid' }, 400);
        else if (body.action === 'update') out = await updateEvent(ICAL, dav, cal, uid, body.event || {});
        else { await deleteEvent(ICAL, dav, cal, uid); out = { ok: true }; }
        cache = null;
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

    // start=YYYY-MM-DD (valgfri): Planlæg-fanen bladrer i uger/måneder og ser fridage et år frem
    const startP = url.searchParams.get('start') || '';
    const start = /^\d{4}-\d{2}-\d{2}$/.test(startP) ? new Date(`${startP}T00:00:00Z`) : null;
    const days = Math.min(start ? 400 : 31, Math.max(1, Number(url.searchParams.get('days')) || 14));
    const from = start && !isNaN(start.getTime()) ? start : new Date(); from.setUTCHours(0, 0, 0, 0); from.setUTCDate(from.getUTCDate() - 1);
    const to = new Date(from.getTime() + (days + 2) * 86400000);
    const key = `${days}:${from.toISOString().slice(0, 10)}`;
    if (!cache) caches.clear();
    const hit = caches.get(key);
    if (hit && Date.now() - hit.at < CACHE_MS) return new Response(hit.body, { headers });

    const events: CalEvent[] = [];
    const errors: string[] = [];
    let cals: DavCalendar[] = [];
    const icloud = async () => {
      if (!creds) return;
      const dav = davFor(creds);
      try { cals = await dav.calendars(); } catch (e) {
        // Fejler iCloud, vises abonnementerne stadig
        if (!active.length) throw e;
        client = null; errors.push(`iCloud: ${(e as Error).message}`); return;
      }
      await Promise.all(cals.map(async (c) => {
        try {
          for (const ics of await dav.events(c, from, to)) events.push(...expandIcs(ICAL, ics, from, to, c.name, c.color));
        } catch (e) {
          errors.push(`${c.name}: ${(e as Error).message}`);
        }
      }));
    };
    const subscriptions = active.map(async (f) => {
      try {
        events.push(...expandIcs(ICAL, await fetchIcs(f.url), from, to, f.name, f.color));
      } catch (e) {
        errors.push(`${f.name}: ${(e as Error).message}`);
      }
    });
    await Promise.all([icloud(), ...subscriptions]);
    events.sort((a, b) => a.start.localeCompare(b.start));
    const body = JSON.stringify({ configured: true, events, errors, calendars: [...cals.map((c) => ({ name: c.name, color: c.color })), ...feedCals] });
    if (!errors.length) {
      cache = { at: Date.now(), key, body };
      caches.set(key, { at: Date.now(), body });
      if (caches.size > 8) caches.delete(caches.keys().next().value!);
    }
    return new Response(body, { headers });
  } catch (e) {
    client = null;
    return reply({ error: (e as Error).message }, 502);
  }
});
