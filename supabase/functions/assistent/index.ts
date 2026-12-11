// Stemmeassistenten på dashboardet. Laver en kortlivet nøgle (ephemeral client secret) til OpenAI's Realtime API,
// så browseren kan tale direkte med modellen over WebRTC, uden at den rigtige API-nøgle forlader Supabase.
// Værktøjerne (Homey, kalender, indkøb, bil, strømpris) køres i browseren, der allerede har adgang til dem.
//
// Secrets (Supabase → Edge Functions → Secrets):
//   OPENAI_API_KEY              påkrævet
//   OPENAI_REALTIME_MODEL       valgfri, standard gpt-realtime-2.1-mini
//   OPENAI_TRANSCRIBE_MODEL     valgfri, standard gpt-4o-mini-transcribe (kun til teksten på skærmen; "off" slår den fra)
//
//   GET                                     -> { configured, model }
//   POST { action:'session', tools, voice, name, device } -> { value, expires_at, model }
import { createClient } from 'npm:@supabase/supabase-js@2';

const ALLOWED_ORIGINS = ['https://home.bronimo.dk', 'http://localhost:8000', 'http://localhost:8765'];
const KEY = (Deno.env.get('OPENAI_API_KEY') || '').trim();
const MODEL = (Deno.env.get('OPENAI_REALTIME_MODEL') || 'gpt-realtime-2.1-mini').trim();
const TRANSCRIBE = (Deno.env.get('OPENAI_TRANSCRIBE_MODEL') || 'gpt-4o-mini-transcribe').trim();
const VOICES = ['alloy', 'ash', 'ballad', 'coral', 'echo', 'sage', 'shimmer', 'verse', 'marin', 'cedar'];

function cors(req: Request) {
  const origin = req.headers.get('origin') || '';
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    Vary: 'Origin',
  };
}

function nowText() {
  return new Date().toLocaleString('da-DK', {
    timeZone: 'Europe/Copenhagen', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

function instructions(name: string, speaker: string, memories: { id: string; text: string }[]) {
  const mem = memories.length
    ? memories.map((m) => `- [${m.id}] ${m.text}`).join('\n')
    : '(ingen endnu)';
  return `Du er ${name}, familien Bronimos hjemmeassistent. Du bor i køkkenskærmen (et dashboard) og taler med familien: Rune, Lærke og børnene Filippa og William.
Tal altid dansk, kort og venligt, som en hjælpsom person i huset. Svar med én til tre korte sætninger, med mindre nogen beder om mere. Brug ikke lister eller emojis, for dit svar bliver læst højt.
Det er nu ${nowText()} (dansk tid). Enheden, du taler fra, er "${speaker}".

Det har familien bedt dig huske:
${mem}

Regler:
- Brug værktøjerne til at slå ting op i stedet for at gætte. Sig det ærligt, hvis du ikke kan noget.
- Når nogen siger "husk at …" eller fortæller noget varigt om familien, så gem det med husk. Når noget ikke længere passer, så brug glem med id'et i firkantede parenteser.
- Handlinger som at låse, slå alarm til eller fra, åbne porte, starte flows, starte eller stoppe opladning af bilen og alt, der skriver i kalenderen eller madplanen, skal bekræftes på skærmen. Værktøjet viser selv bekræftelsen; sig blot kort, at personen skal trykke på skærmen.
- Tænd, sluk og dæmp lys og stik må du gøre uden at spørge. Er det uklart, hvilken enhed der menes, så spørg.
- Når du opretter eller retter aftaler, så regn datoer ud fra dags dato (fx "på fredag") og brug dansk tid.
- Beløb er i kroner. Strømpriser er i kr. pr. kWh inklusive afgifter.
- Når samtalen er slut (fx "tak", "det var det", "farvel"), så sig kort farvel og kald afslut_samtale.`;
}

Deno.serve(async (req) => {
  const headers = { ...cors(req), 'Content-Type': 'application/json' };
  if (req.method === 'OPTIONS') return new Response('ok', { headers });
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });

  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') || '' } },
  });
  const { data: allowed, error: authErr } = await sb.rpc('is_allowed_user');
  if (authErr || allowed !== true) return reply({ error: 'Ingen adgang' }, 403);

  if (req.method === 'GET') return reply({ configured: !!KEY, model: MODEL });
  if (!KEY) return reply({ error: 'OpenAI-nøglen mangler i Supabase (secret OPENAI_API_KEY).' }, 400);

  const body = await req.json().catch(() => ({}));
  if (body.action !== 'session') return reply({ error: 'Ukendt handling' }, 400);

  // Værktøjerne defineres i browseren (det er dér, de køres). Tjek formen, så der ikke sendes vilkårligt til OpenAI.
  const tools = (Array.isArray(body.tools) ? body.tools : []).slice(0, 40).filter((t: Record<string, unknown>) =>
    t && t.type === 'function' && typeof t.name === 'string' && /^[a-z_]{2,40}$/.test(t.name)
    && typeof t.description === 'string' && t.description.length < 1000 && t.parameters && typeof t.parameters === 'object');
  if (JSON.stringify(tools).length > 30000) return reply({ error: 'For mange værktøjer' }, 400);

  const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 30) : 'Bronimo';
  const speaker = typeof body.device === 'string' ? body.device.slice(0, 60) : 'dashboardet';
  const voice = VOICES.includes(body.voice) ? body.voice : 'marin';

  const { data: memories } = await sb.from('assistant_memory').select('id,text').order('created_at').limit(150);

  const session = (withTranscription: boolean) => ({
    expires_after: { anchor: 'created_at', seconds: 120 },
    session: {
      type: 'realtime',
      model: MODEL,
      instructions: instructions(name, speaker, (memories || []) as { id: string; text: string }[]),
      output_modalities: ['audio'],
      audio: {
        input: {
          noise_reduction: { type: 'far_field' },
          turn_detection: { type: 'semantic_vad', eagerness: 'medium' },
          ...(withTranscription ? { transcription: { model: TRANSCRIBE, language: 'da' } } : {}),
        },
        output: { voice },
      },
      tools,
      tool_choice: 'auto',
    },
  });

  const mint = (withTranscription: boolean) => fetch('https://api.openai.com/v1/realtime/client_secrets', {
    method: 'POST',
    headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(session(withTranscription)),
  });

  let r = await mint(TRANSCRIBE !== 'off');
  // Er transskriptionsmodellen udgået, så prøv uden (teksten på skærmen mangler så, men samtalen virker).
  if (r.status === 400 && TRANSCRIBE !== 'off') r = await mint(false);
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.value) {
    const msg = (j && j.error && j.error.message) || `OpenAI svarede ${r.status}`;
    return reply({ error: r.status === 401 ? 'OpenAI afviste API-nøglen.' : msg }, 502);
  }
  return reply({ value: j.value, expires_at: j.expires_at, model: MODEL });
});
