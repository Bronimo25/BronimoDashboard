// Indkøb — push-notifikationer.
//  GET  ?action=key            → VAPID public key (laves første gang og gemmes i shopping_push_config)
//  POST {event_id}             → kaldes af database-trigger; samler hændelser pr. person og sender
//  POST {action:"test"}        → (med brugerens JWT) sender en testbesked til brugerens egne telefoner
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import webpush from "npm:web-push@3.6.7";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const DEBOUNCE_MS = 12000; // vent så flere varer lige efter hinanden samles i én besked
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function vapid() {
  const { data } = await db.from("shopping_push_config").select("*").eq("id", 1).maybeSingle();
  if (data) return data;
  const k = webpush.generateVAPIDKeys();
  await db.from("shopping_push_config").insert({ id: 1, vapid_public: k.publicKey, vapid_private: k.privateKey });
  const { data: again } = await db.from("shopping_push_config").select("*").eq("id", 1).single(); // ved samtidige kald vinder den første
  return again;
}

type Msg = { title: string; body: string; tag: string };
async function sendTo(subs: any[], msg: Msg) {
  const cfg = await vapid();
  webpush.setVapidDetails("mailto:noreply@bronimo.dk", cfg.vapid_public, cfg.vapid_private);
  let sent = 0;
  for (const s of subs) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify({ ...msg, url: "./" }), { TTL: 60 * 60 * 6, urgency: "high" });
      sent++;
    } catch (e: any) {
      if (e?.statusCode === 404 || e?.statusCode === 410) await db.from("shopping_push_subscriptions").delete().eq("id", s.id); // telefonen har afmeldt
      else console.error("push fejl", e?.statusCode, e?.body || e?.message);
    }
  }
  return sent;
}

const list = (names: string[]) => names.length <= 4 ? names.join(", ") : names.slice(0, 4).join(", ") + ` og ${names.length - 4} mere`;

function compose(kind: string, actor: string, evs: any[]): Msg {
  const p = evs[evs.length - 1].payload || {};
  if (kind === "shopping") return { title: `🛒 ${actor} er i butikken`, body: "Mangler du noget? Skriv det på listen nu.", tag: "shopping" };
  if (kind === "done") { const n = p.count || 0; return { title: `✅ ${actor} har handlet`, body: n ? `${n} ${n === 1 ? "vare" : "varer"} i kurven` : "Indkøbet er klaret", tag: "done" }; }
  const names = evs.map((e) => (e.payload?.qty ? e.payload.qty + " " : "") + e.payload?.name);
  if (kind === "urgent") return evs.length === 1
    ? { title: `🔴 HUSK: ${p.name}`, body: `${actor} har markeret den som vigtig${p.list ? " på " + p.list : ""}`, tag: "urgent" }
    : { title: `🔴 ${evs.length} vigtige varer`, body: `${actor}: ${list(names)}`, tag: "urgent" };
  return evs.length === 1
    ? { title: `🛒 ${actor} tilføjede ${p.name}`, body: `${p.qty ? p.qty + " · " : ""}på ${p.list || "listen"}`, tag: "added" }
    : { title: `🛒 ${actor} tilføjede ${evs.length} varer`, body: list(names), tag: "added" };
}

async function handleEvent(eventId: string) {
  const { data: ev } = await db.from("shopping_push_events").select("*").eq("id", eventId).maybeSingle();
  if (!ev || ev.sent_at) return { skipped: "sent_or_missing" };
  const batchable = ev.kind === "added" || ev.kind === "urgent";
  if (batchable) {
    await sleep(DEBOUNCE_MS);
    // Er der kommet en nyere hændelse fra samme person? Så sender den i stedet (samlet).
    const { count } = await db.from("shopping_push_events").select("id", { count: "exact", head: true })
      .eq("actor_email", ev.actor_email).in("kind", ["added", "urgent"]).is("sent_at", null).gt("created_at", ev.created_at);
    if (count) return { skipped: "newer_event" };
  }
  const { data: pending } = batchable
    ? await db.from("shopping_push_events").select("*").eq("actor_email", ev.actor_email).in("kind", ["added", "urgent"]).is("sent_at", null).order("created_at")
    : { data: [ev] };
  const evs = pending || [];
  if (!evs.length) return { skipped: "none" };
  // Markér som sendt først, så parallelle kald ikke sender dobbelt
  const { data: claimed } = await db.from("shopping_push_events").update({ sent_at: new Date().toISOString() })
    .in("id", evs.map((e) => e.id)).is("sent_at", null).select("id");
  const claimedIds = new Set((claimed || []).map((c) => c.id));
  const mine = evs.filter((e) => claimedIds.has(e.id));
  if (!mine.length) return { skipped: "claimed_elsewhere" };

  const { data: subs } = await db.from("shopping_push_subscriptions").select("*").neq("user_email", ev.actor_email);
  let sent = 0;
  for (const kind of ["urgent", "added", "shopping", "done"]) {
    const group = mine.filter((e) => e.kind === kind);
    if (!group.length) continue;
    const targets = (subs || []).filter((s) => s.prefs?.[kind] !== false);
    if (targets.length) sent += await sendTo(targets, compose(kind, ev.actor || "Nogen", group));
  }
  return { sent, events: mine.length };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const url = new URL(req.url);
    if (req.method === "GET" && url.searchParams.get("action") === "key") {
      const cfg = await vapid();
      return json({ publicKey: cfg.vapid_public });
    }
    const body = await req.json().catch(() => ({}));
    if (body.action === "test") {
      const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
      const { data: u } = await db.auth.getUser(token);
      const email = u?.user?.email;
      if (!email) return json({ error: "not_logged_in" }, 401);
      const { data: subs } = await db.from("shopping_push_subscriptions").select("*").eq("user_email", email);
      const sent = await sendTo(subs || [], { title: "🔔 Notifikationer virker", body: "Sådan ser en besked fra Indkøb ud.", tag: "test" });
      return json({ sent });
    }
    if (body.event_id) return json(await handleEvent(String(body.event_id)));
    return json({ error: "bad_request" }, 400);
  } catch (e: any) {
    console.error(e);
    return json({ error: String(e?.message || e) }, 500);
  }
});
