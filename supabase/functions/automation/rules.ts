// Reglerne bag automationerne, uden net og database, så de kan testes for sig (tests/automation.test.mjs).

export type Span = { days: number[]; from: string; to: string }; // days: 1 = mandag … 7 = søndag, "HH:MM"
export type FanConfig = { spans: Span[]; temp_on: number; temp_off: number; run_without_temp: boolean };
export type FanState = {
  want?: boolean | null;        // det, automationen sidst satte blæseren til (null = ikke sat endnu)
  hot?: boolean;                // over grænsen, og endnu ikke kølet ned til stop-temperaturen
  temp?: number | null;         // seneste kendte temperatur …
  temp_at?: string | null;      // … og hvornår den er målt
};
export type Reason = 'temp' | 'span' | 'notemp' | 'none';

export const TEMP_MAX_AGE = 10 * 60000; // ældre temperatur end det tæller som manglende

// Klokken i Danmark: ugedag (1–7) og minutter efter midnat
export function localNow(at: Date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Copenhagen', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23',
  }).formatToParts(at).map((x) => [x.type, x.value]));
  return { wd: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(p.weekday) + 1, min: Number(p.hour) * 60 + Number(p.minute) };
}
const toMin = (t: string) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };

// Slutter et tidsrum før det starter (fx 22:00–06:00), hører natten med til startdagen. Ens tider = hele døgnet.
export function inSpan(spans: Span[], at: Date) {
  const { wd, min } = localNow(at);
  const prev = wd === 1 ? 7 : wd - 1;
  return (spans || []).some((s) => {
    const a = toMin(s.from), b = toMin(s.to), days = s.days || [];
    if (a === b) return days.includes(wd);
    if (a < b) return days.includes(wd) && min >= a && min < b;
    return (days.includes(wd) && min >= a) || (days.includes(prev) && min < b);
  });
}

// Skal blæseren køre? Temperaturen vinder altid over tidsrummet.
export function decideFan(cfg: FanConfig, prev: FanState, reading: { temp: number; at: string } | null, now: Date) {
  const temp = reading ? reading.temp : prev.temp ?? null;
  const temp_at = reading ? reading.at : prev.temp_at ?? null;
  const fresh = temp != null && temp_at != null && now.getTime() - new Date(temp_at).getTime() <= TEMP_MAX_AGE;
  let hot = !!prev.hot;
  if (!fresh) hot = false;
  else if (temp! >= cfg.temp_on) hot = true;
  else if (temp! <= Math.min(cfg.temp_off, cfg.temp_on)) hot = false;
  const reason: Reason = hot ? 'temp' : inSpan(cfg.spans, now) ? 'span' : !fresh && cfg.run_without_temp ? 'notemp' : 'none';
  return { want: reason !== 'none', reason, hot, temp, temp_at, fresh };
}

// Der sendes kun noget til stikket, når reglens svar skifter. Så får et manuelt tryk lov at stå til næste skifte.
// Undtagelsen er køling, der ikke må udeblive: er der for varmt, eller kendes temperaturen ikke, tændes blæseren altid igen.
export const mustSet = (want: boolean, reason: Reason, prevWant: boolean | null | undefined, on: boolean) =>
  want !== on && (want !== prevWant || reason === 'temp' || reason === 'notemp');
