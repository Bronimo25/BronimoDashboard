// Fælles cache for kalenderaftaler, så funktionen ikke løber tør for CPU/hukommelse (WORKER_RESOURCE_LIMIT).
// Før hentede og udfoldede hvert kald (Hjem, Planlægs 4 perioder, månedskalenderen) alt fra iCloud og
// Outlook-linkene hver for sig og samtidig. Nu:
//  - ét bredt øjebliksbillede (i dag −45 til +200 dage) deles af alle kald og genbruges i 5 min,
//  - samtidige kald venter på den samme hentning i stedet for at starte hver sin,
//  - fejler en kalender, bruges dens sidste gode aftaler (op til 24 t), og svaret markeres stale.
import type { CalEvent } from './expand.ts';
import type { DavCalendar } from './caldav.ts';
import { fetchIcsCached, type Feed } from './feeds.ts';

export const MAX_DAYS = 200;
const FRESH_MS = 5 * 60 * 1000;
const STALE_MAX_MS = 24 * 3600 * 1000;
const BACK = 45; const AHEAD = 200;

export type Snapshot = {
  at: number; cfg: string;
  events: CalEvent[]; errors: string[]; stale: string[];
  cals: { name: string; color: string }[];
  goodAt: Record<string, number>; // kalendernavn -> sidst hentet uden fejl
};
type Raw = { events: CalEvent[]; errors: string[]; failed: Set<string>; icloudFailed: boolean; cals: DavCalendar[]; feedNames: string[] };

let shot: Snapshot | null = null;
let inflight: { cfg: string; p: Promise<Snapshot> } | null = null;
const ranges = new Map<string, { at: number; p: Promise<Snapshot> }>();

let gen = 0; // hæves ved ændringer, så en hentning, der var i gang imens, ikke gemmer gamle data
export function resetCache() { gen++; shot = null; inflight = null; ranges.clear(); }

export function windowRange() {
  const from = new Date(); from.setUTCHours(0, 0, 0, 0); from.setUTCDate(from.getUTCDate() - BACK);
  return { from, to: new Date(from.getTime() + (BACK + AHEAD) * 86400000) };
}

// Samme regel som expandIcs: aftalen rører [from, to)
export function overlaps(e: CalEvent, from: Date, to: Date) {
  const s = e.allDay ? new Date(`${e.start}T00:00:00Z`) : new Date(e.start);
  const en = e.allDay ? new Date(`${e.end}T00:00:00Z`) : new Date(e.end);
  if (s >= to) return false;
  return en > from || (e.allDay && en.getTime() === s.getTime() && s >= from);
}

export async function gatherEvents(o: {
  icloud: (() => Promise<DavCalendar[]>) | null;
  davEvents: (c: DavCalendar) => Promise<string[]>;
  feeds: Feed[];
  expand: (ics: string, name: string, color: string, trim: boolean) => CalEvent[];
}): Promise<Raw> {
  const events: CalEvent[] = []; const errors: string[] = []; const failed = new Set<string>();
  let cals: DavCalendar[] = []; let icloudFailed = false;
  const icloud = async () => {
    if (!o.icloud) return;
    try { cals = await o.icloud(); } catch (e) {
      icloudFailed = true; errors.push(`iCloud: ${(e as Error).message}`); return;
    }
    // Højst 4 kalendere ad gangen mod iCloud
    const queue = cals.slice();
    await Promise.all(Array.from({ length: Math.min(4, queue.length) }, async () => {
      for (let c = queue.shift(); c; c = queue.shift()) {
        try {
          for (const ics of await o.davEvents(c)) events.push(...o.expand(ics, c.name, c.color, false));
        } catch (e) { failed.add(c.name); errors.push(`${c.name}: ${(e as Error).message}`); }
      }
    }));
  };
  const subs = o.feeds.map(async (f) => {
    try { events.push(...o.expand(await fetchIcsCached(f.url), f.name, f.color, true)); } catch (e) {
      failed.add(f.name); errors.push(`${f.name}: ${(e as Error).message}`);
    }
  });
  await Promise.all([icloud(), ...subs]);
  events.sort((a, b) => a.start.localeCompare(b.start));
  return { events, errors, failed, icloudFailed, cals, feedNames: o.feeds.map((f) => f.name) };
}

// Fletter et nyt resultat med det forrige: kalendere der fejlede nu, beholder deres sidste gode aftaler.
function merge(cfg: string, raw: Raw, prev: Snapshot | null): Snapshot {
  const now = Date.now();
  const feedSet = new Set(raw.feedNames);
  const prevOk = prev && prev.cfg === cfg ? prev : null;
  const cals = raw.icloudFailed && prevOk ? prevOk.cals : raw.cals.map((c) => ({ name: c.name, color: c.color }));
  const isFailed = (name: string) => raw.failed.has(name) || (raw.icloudFailed && !feedSet.has(name));
  const goodAt: Record<string, number> = {};
  for (const c of raw.cals) if (!raw.failed.has(c.name)) goodAt[c.name] = now;
  for (const n of raw.feedNames) if (!raw.failed.has(n)) goodAt[n] = now;
  const events = raw.events.slice();
  const stale: string[] = [];
  const errors = raw.errors.slice();
  if (prevOk && raw.errors.length) {
    const reuse = new Set<string>();
    for (const [name, at] of Object.entries(prevOk.goodAt)) {
      if (!isFailed(name) || now - at > STALE_MAX_MS) continue;
      reuse.add(name); goodAt[name] = at; stale.push(name);
    }
    if (reuse.size) {
      events.push(...prevOk.events.filter((e) => reuse.has(e.calendar)));
      events.sort((a, b) => a.start.localeCompare(b.start));
      // Fejl for kalendere der har gamle data at vise, sendes ikke videre som fejl
      const covered = (msg: string) => [...reuse].some((n) => msg.startsWith(`${n}:`)) || (msg.startsWith('iCloud:') && raw.icloudFailed && prevOk.cals.every((c) => reuse.has(c.name)));
      for (let i = errors.length - 1; i >= 0; i--) if (covered(errors[i])) errors.splice(i, 1);
    }
  }
  return { at: now, cfg, events, errors, stale, cals, goodAt };
}

const dirty = (s: Snapshot) => s.errors.length > 0 || s.stale.length > 0;

export function snapshot(cfg: string, fetcher: () => Promise<Raw>): Promise<Snapshot> {
  if (shot && shot.cfg === cfg && !dirty(shot) && Date.now() - shot.at < FRESH_MS) return Promise.resolve(shot);
  // Ved fejl prøves igen tidligst efter 30 s, så en hængende iCloud ikke hamres
  if (shot && shot.cfg === cfg && dirty(shot) && Date.now() - shot.at < 30 * 1000) return Promise.resolve(shot);
  if (inflight && inflight.cfg === cfg) return inflight.p;
  const prev = shot;
  const g = gen;
  const p = fetcher().then((raw) => {
    const s = merge(cfg, raw, prev);
    // Alt fejlede, og der er intet at vise: kast fejlen, så klienten beholder sine egne data
    if (!s.events.length && s.errors.length && raw.events.length === 0 && (raw.icloudFailed || raw.failed.size)) {
      if (!prev || prev.cfg !== cfg) throw new Error(s.errors[0]);
    }
    if (g === gen) shot = s;
    return s;
  }).finally(() => { if (inflight && inflight.p === p) inflight = null; });
  inflight = { cfg, p };
  return p;
}

// Perioder uden for det brede vindue (fx månedskalenderen langt fremme): egen lille cache.
export function rangeShot(key: string, fetcher: () => Promise<Raw>): Promise<Snapshot> {
  const hit = ranges.get(key);
  if (hit && Date.now() - hit.at < FRESH_MS) return hit.p;
  const p = fetcher().then((raw) => merge(key, raw, null));
  ranges.set(key, { at: Date.now(), p });
  p.then((s) => { if (s.errors.length) ranges.delete(key); }, () => ranges.delete(key));
  if (ranges.size > 6) ranges.delete(ranges.keys().next().value!);
  return p;
}
