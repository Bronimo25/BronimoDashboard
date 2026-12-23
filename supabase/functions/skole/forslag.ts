// Rene regler for forslagene (testes i tests/skole.test.mjs uden net).

export type Source = { key: string; title: string; from: string; children: string[]; date: string; text: string };
export type Suggestion = { kind: 'aftale' | 'todo' | 'pak'; child: string; title: string; date: string; time: string; end_time: string; note: string; source: number };

type Thread = { id: string; subject: string; date?: string; sensitive?: boolean; children?: string[]; messages?: { sender?: string; date?: string; text?: string }[] };
type Post = { id: number; title: string; date?: string; edited?: string; author?: string; institution?: string; children?: string[]; text?: string };

// Kilder, der ikke er set før. Følsomme beskeder sendes aldrig videre.
// since (ÅÅÅÅ-MM-DD): ældre kilder vises på fanen, men giver ikke forslag.
export function newSources(threads: Thread[], posts: Post[], seen: string[], since = '', max = 10): Source[] {
  const done = new Set(seen);
  const out: Source[] = [];
  for (const t of threads || []) {
    const msgs = (t.messages || []).filter((m) => m.text);
    if (t.sensitive || !msgs.length) continue;
    out.push({
      key: `t:${t.id}:${t.date || ''}`, title: t.subject, from: msgs[msgs.length - 1].sender || '', children: t.children || [], date: t.date || '',
      text: msgs.map((m) => `[${m.date || ''} ${m.sender || ''}] ${m.text}`).join('\n'),
    });
  }
  for (const p of posts || []) {
    if (!p.text) continue;
    out.push({ key: `p:${p.id}:${p.edited || p.date || ''}`, title: p.title, from: p.author || p.institution || '', children: p.children || [], date: p.date || '', text: p.text });
  }
  return out.filter((s) => !done.has(s.key) && (!since || !s.date || s.date.slice(0, 10) >= since)).sort((a, b) => b.date.localeCompare(a.date)).slice(0, max);
}

const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const isTime = (s: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

// Fast nøgle, så samme forslag fra to beskeder kun kommer én gang, og et afvist ikke kommer igen
export function suggestionKey(s: Pick<Suggestion, 'kind' | 'child' | 'title' | 'date'>): string {
  const text = `${s.kind}|${s.child}|${s.title.toLowerCase().replace(/[^a-z0-9æøå]+/g, '')}|${s.date}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return `sug:${h.toString(16).padStart(8, '0')}`;
}

// Claudes svar -> rækker til aula_data. Ugyldige og overståede forslag smides væk.
export function toRows(list: Suggestion[], sources: Source[], today: string, now: string) {
  const rows = new Map<string, { key: string; data: Record<string, unknown>; updated_at: string }>();
  for (const s of list || []) {
    const src = sources[s.source];
    const title = String(s.title || '').trim().slice(0, 120);
    const date = isDate(s.date) ? s.date : '';
    if (!src || !title || !['aftale', 'todo', 'pak'].includes(s.kind)) continue;
    if (date && date < today) continue;
    if (s.kind !== 'todo' && !date) continue; // en aftale eller pakkeliste uden dato kan ikke bruges
    const child = src.children.includes(s.child) ? s.child : src.children.length === 1 ? src.children[0] : '';
    const time = isTime(s.time) ? s.time : '';
    const data = {
      kind: s.kind, child, title, date, time, end_time: time && isTime(s.end_time) && s.end_time > time ? s.end_time : '',
      note: String(s.note || '').trim().slice(0, 300), source: src.title.slice(0, 120), from: src.from.slice(0, 80), status: 'venter',
    };
    const key = suggestionKey(data as unknown as Suggestion);
    rows.set(key, { key, data, updated_at: now });
  }
  return [...rows.values()];
}

export const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['suggestions'],
  properties: {
    suggestions: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['kind', 'child', 'title', 'date', 'time', 'end_time', 'note', 'source'],
        properties: {
          kind: { type: 'string', enum: ['aftale', 'todo', 'pak'] },
          child: { type: 'string', description: 'Barnets navn præcis som i kilden, ellers tom' },
          title: { type: 'string', description: 'Kort dansk titel' },
          date: { type: 'string', description: 'ÅÅÅÅ-MM-DD eller tom' },
          time: { type: 'string', description: 'TT:MM eller tom' },
          end_time: { type: 'string', description: 'TT:MM eller tom' },
          note: { type: 'string', description: 'Én kort sætning med det vigtigste, ellers tom' },
          source: { type: 'integer', description: 'Kildens nummer' },
        },
      },
    },
  },
};
