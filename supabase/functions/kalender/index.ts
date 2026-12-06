// Henter familiens iCloud-kalendere (ICS) og returnerer aftaler som JSON til dashboardet.
// Kalenderlinks ligger KUN i hemmeligheden KALENDER_FEEDS, én kalender pr. linje:
//   Navn|#farve|webcal://p123-caldav.icloud.com/published/2/...
// Kun brugere der står i allowed_users (samme login som dashboardet) får svar.
import ICAL from 'npm:ical.js@2.1.0';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { expandIcs, type CalEvent } from './expand.ts';

const ALLOWED_ORIGINS = ['https://home.bronimo.dk', 'http://localhost:8000', 'http://localhost:8765'];
const CACHE_MS = 5 * 60 * 1000;
let cache: { at: number; key: string; body: string } | null = null;

function cors(req: Request) {
  const origin = req.headers.get('origin') || '';
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    Vary: 'Origin',
  };
}

function parseFeeds(raw: string) {
  return raw.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((l) => {
    const parts = l.split('|').map((p) => p.trim());
    const url = parts.pop()!.replace(/^webcal:\/\//i, 'https://');
    return { name: parts[0] || 'Kalender', color: parts[1] || '#6ea8fe', url };
  });
}

Deno.serve(async (req) => {
  const headers = { ...cors(req), 'Content-Type': 'application/json' };
  if (req.method === 'OPTIONS') return new Response('ok', { headers });

  const auth = req.headers.get('Authorization') || '';
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: auth } },
  });
  const { data: allowed, error: authErr } = await sb.rpc('is_allowed_user');
  if (authErr || allowed !== true) return new Response(JSON.stringify({ error: 'Ingen adgang' }), { status: 403, headers });

  const url = new URL(req.url);
  const days = Math.min(31, Math.max(1, Number(url.searchParams.get('days')) || 14));
  const from = new Date(); from.setUTCHours(0, 0, 0, 0); from.setUTCDate(from.getUTCDate() - 1);
  const to = new Date(from.getTime() + (days + 2) * 86400000);
  const key = `${days}:${from.toISOString().slice(0, 10)}`;
  if (cache && cache.key === key && Date.now() - cache.at < CACHE_MS) return new Response(cache.body, { headers });

  const feeds = parseFeeds(Deno.env.get('KALENDER_FEEDS') || '');
  if (!feeds.length) return new Response(JSON.stringify({ error: 'KALENDER_FEEDS er ikke sat' }), { status: 500, headers });

  const events: CalEvent[] = [];
  const errors: string[] = [];
  await Promise.all(feeds.map(async (f) => {
    try {
      const res = await fetch(f.url, { headers: { 'User-Agent': 'bronimo-home-dashboard' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      events.push(...expandIcs(ICAL, await res.text(), from, to, f.name, f.color));
    } catch (e) {
      errors.push(`${f.name}: ${(e as Error).message}`);
    }
  }));
  events.sort((a, b) => a.start.localeCompare(b.start));
  const body = JSON.stringify({ events, errors, generatedAt: new Date().toISOString() });
  if (!errors.length) cache = { at: Date.now(), key, body };
  return new Response(body, { headers });
});
