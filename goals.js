// 🎯 Goals: træningsmål pr. person med data fra træningsappen (workout_* via rpc goals_workout)
// og træningsopgaver fra ⭐ Opgaver (chores_*) for personer uden login i appen.
// Personer og mål ligger i tabellerne goals_people og goals og redigeres under ✏️ Rediger.
(() => {
  'use strict';
  const { $, esc } = window.Dash;
  const sb = () => window.sb;
  const DAY = 864e5;
  const TRAIN_RE = /træn|løb|gym|motion|yoga|cykl|svøm|fitness|crossfit|styrke|gå ?tur|padel|pilates|spinning|sport|fodbold|håndbold|gymnastik|dans|ridning|tennis|badminton|svømning|karate|judo|spejder/i;
  const COLORS = ['#7fd0cf', '#f3b48f', '#b9d27a', '#e6a4c8', '#a9b4e8', '#d3b899', '#e8a9a9', '#b4bbc8']; // til personer uden for familien (familiens farver: People i theme.js)
  const colorOf = (p) => window.People.color(p.name, p.color);
  const MUSCLES = ['Skuldre', 'Bryst', 'Arme', 'Core', 'Ben', 'Ryg'];

  // Måltyper. agg = tælles sammen i en periode; ex = kræver øvelse; body = felt i kropsmålinger
  const KINDS = {
    sessions: { label: 'Antal træninger', short: 'træninger', emoji: '📅', unit: '', agg: true, dec: 0 },
    hours: { label: 'Træningstid', short: 'træningstid', emoji: '⏱️', unit: 't', agg: true, dec: 1 },
    distance: { label: 'Km løb/cykel', short: 'km i alt', emoji: '🚴', unit: 'km', agg: true, dec: 0 },
    volume: { label: 'Løftet i alt', short: 'ton løftet', emoji: '🏗️', unit: 'ton', agg: true, dec: 1 },
    e1rm: { label: 'Styrke (estimeret 1RM)', short: 'estimeret 1RM', emoji: '🏋️', unit: 'kg', ex: true, dec: 1 },
    max_weight: { label: 'Tungeste vægt', short: 'tungeste vægt', emoji: '🏋️', unit: 'kg', ex: true, dec: 1 },
    max_reps: { label: 'Flest reps i ét sæt', short: 'flest reps', emoji: '💪', unit: 'reps', ex: true, dec: 0 },
    fastest: { label: 'Hurtigste tid på distance', short: 'hurtigste tid', emoji: '🏃', unit: '', ex: true, dist: true, time: true },
    weight: { label: 'Vægt', short: 'fra kropsmålinger', emoji: '⚖️', unit: 'kg', body: 'weight_kg', dec: 1 },
    fat: { label: 'Fedtprocent', short: 'fra kropsmålinger', emoji: '📉', unit: '%', body: 'body_fat_pct', dec: 1 },
    waist: { label: 'Taljemål', short: 'fra kropsmålinger', emoji: '📏', unit: 'cm', body: 'waist_cm', dec: 1 },
    rhr: { label: 'Hvilepuls', short: 'fra kropsmålinger', emoji: '❤️', unit: 'slag', body: 'resting_hr', dec: 0 },
    chores: { label: 'Træning i ⭐ Opgaver', short: 'fra ⭐ Opgaver', emoji: '⭐', unit: 'gange', agg: true, kid: true, dec: 0 },
    check: { label: 'Uden tal (kryds af)', short: '', emoji: '✅', unit: '', check: true }, // egen tekst (title), nået = done_on
  };
  const PERIODS = [['week', 'Pr. uge'], ['month', 'Pr. måned'], ['year', 'Pr. år'], ['goal', 'Frem til dato']];

  let people = []; let goals = []; let W = { sessions: [], sets: [], body: [], settings: [], exercises: [] };
  let kids = []; let ctasks = []; let cdone = []; let appUsers = [];
  let loaded = false; let demoNote = '';
  let sel = localStorage.getItem('bronimo.goalsPerson') || null;
  let muscleDays = 30; let trend = 'weight';

  /* ---------- Hjælpere ---------- */
  const fmt = (n, d = 1) => (n == null || Number.isNaN(n) ? '–' : Number(n).toLocaleString('da-DK', { minimumFractionDigits: 0, maximumFractionDigits: d }));
  const fmtTime = (sec) => { if (sec == null) return '–'; sec = Math.round(sec); const h = Math.floor(sec / 3600); const m = Math.floor((sec % 3600) / 60); const s = sec % 60; return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`; };
  const parseTime = (s) => { s = String(s || '').trim(); if (!s) return null; if (/^\d+([.,]\d+)?$/.test(s)) return Math.round(parseFloat(s.replace(',', '.')) * 60); const p = s.split(':').map(Number); if (p.some(Number.isNaN)) return null; return p.reduce((a, v) => a * 60 + v, 0); };
  // "1.500" og "1.500,5" er tusindtal på dansk; "1.5" og "1,5" er halvanden
  const num = (s) => {
    let t = String(s ?? '').trim(); if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) t = t.replace(/\./g, '');
    const v = parseFloat(t.replace(',', '.')); return Number.isFinite(v) ? v : null;
  };
  const inNum = (v) => String(Math.round(v * 100) / 100).replace('.', ','); // til felter: uden tusindtalsprik
  const val = (g, v) => (KINDS[g.kind] && KINDS[g.kind].time ? fmtTime(v) : fmt(v, KINDS[g.kind] ? KINDS[g.kind].dec : 1));
  const unit = (g) => (KINDS[g.kind] ? KINDS[g.kind].unit : '');
  const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
  const monday = (d = new Date()) => { const x = startOfDay(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
  const isoWeek = (d = new Date()) => { const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); const n = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - n); const y = new Date(Date.UTC(t.getUTCFullYear(), 0, 1)); return Math.ceil(((t - y) / DAY + 1) / 7); };
  const dstr = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const pdate = (s) => (s ? new Date(`${String(s).slice(0, 10)}T00:00:00`) : null);
  const dayLabel = (d) => {
    const t = startOfDay(new Date()); const x = startOfDay(d); const diff = Math.round((t - x) / DAY);
    if (diff === 0) return 'i dag'; if (diff === 1) return 'i går';
    if (diff < 7) return x.toLocaleDateString('da-DK', { weekday: 'long' });
    return x.toLocaleDateString('da-DK', { day: 'numeric', month: 'short' });
  };
  const person = (id) => people.find((p) => p.id === id);
  const initials = (p) => (p.emoji ? p.emoji : esc((p.name || '?').slice(0, 1).toUpperCase()));
  const kidOf = (p) => p && p.kid_id && kids.find((k) => k.id === p.kid_id);
  const sessionsOf = (p) => (p && p.user_id ? W.sessions.filter((s) => s.user_id === p.user_id) : []);
  const setsOf = (p) => (p && p.user_id ? W.sets.filter((s) => s.user_id === p.user_id) : []);
  const bodyOf = (p) => (p && p.user_id ? W.body.filter((b) => b.user_id === p.user_id) : []);
  const trainTasks = (kid) => ctasks.filter((t) => TRAIN_RE.test(t.title) && (t.kid_id ? t.kid_id === kid.id : !kid.adult));
  const choresOf = (p) => { const k = kidOf(p); if (!k) return []; const ids = new Set(trainTasks(k).map((t) => t.id)); return cdone.filter((d) => d.kid_id === k.id && ids.has(d.task_id)); };
  // Træninger (datoer) for en person: appens træninger, ellers træningsopgaver fra ⭐ Opgaver
  const trainDates = (p) => (p.user_id ? sessionsOf(p).map((s) => new Date(s.started_at)) : choresOf(p).map((d) => pdate(d.day)));
  const weeklyGoal = (p) => {
    if (p.user_id) { const s = W.settings.find((x) => x.user_id === p.user_id); return (s && s.weekly_goal) || 3; }
    const k = kidOf(p); if (!k) return 0;
    return trainTasks(k).filter((t) => t.active).reduce((a, t) => a + ((t.weekdays && t.weekdays.length) || 7), 0) || 2;
  };
  const between = (d, a, b) => d >= a && d < b;

  /* ---------- Beregning af mål ---------- */
  function range(g) {
    const n = new Date();
    if (g.period === 'week') { const a = monday(n); return [a, new Date(+a + 7 * DAY)]; }
    if (g.period === 'month') return [new Date(n.getFullYear(), n.getMonth(), 1), new Date(n.getFullYear(), n.getMonth() + 1, 1)];
    if (g.period === 'year') return [new Date(n.getFullYear(), 0, 1), new Date(n.getFullYear() + 1, 0, 1)];
    const a = pdate(g.start_date) || startOfDay(n); const b = g.deadline ? new Date(+pdate(g.deadline) + DAY) : null;
    return [a, b];
  }
  const e1rm = (w, r) => (r <= 1 ? w : w * (1 + Math.min(r, 12) / 30));
  function current(g, p, opts = {}) {
    const k = KINDS[g.kind]; if (!k) return null;
    if (k.check) return g.done_on ? 1 : 0;
    const group = p ? [p] : people;
    const [a, b0] = opts.range || range(g); const b = b0 || new Date(8.64e15);
    if (k.agg) {
      let sum = 0;
      for (const q of group) {
        if (g.kind === 'chores') { sum += choresOf(q).filter((d) => between(pdate(d.day), a, b)).length; continue; }
        if (g.kind === 'sessions' && !q.user_id) { if (!p) sum += choresOf(q).filter((d) => between(pdate(d.day), a, b)).length; continue; }
        const ss = sessionsOf(q).filter((s) => between(new Date(s.started_at), a, b));
        if (g.kind === 'sessions') sum += ss.length;
        else if (g.kind === 'hours') sum += ss.reduce((x, s) => x + (s.duration_sec || 0), 0) / 3600;
        else if (g.kind === 'distance') sum += ss.reduce((x, s) => x + Number(s.total_distance_km || 0), 0);
        else if (g.kind === 'volume') sum += ss.reduce((x, s) => x + Number(s.total_volume_kg || 0), 0) / 1000;
      }
      return sum;
    }
    if (!p) return null;
    if (k.body) { const rows = bodyOf(p).filter((r) => r[k.body] != null && (!opts.before || pdate(r.measured_on) < opts.before)); return rows.length ? Number(rows[rows.length - 1][k.body]) : null; }
    const ex = (g.exercise || '').toLowerCase();
    const sets = setsOf(p).filter((s) => (s.exercise || '').toLowerCase() === ex && s.set_type !== 'warmup' && (!opts.before || new Date(s.done_at) < opts.before));
    if (g.kind === 'fastest') {
      const d = Number(g.distance_km) || 5;
      const t = sets.filter((s) => s.duration_sec && Number(s.distance_km) >= d * 0.98).map((s) => s.duration_sec * (d / Number(s.distance_km)));
      return t.length ? Math.min(...t) : null;
    }
    const v = sets.filter((s) => (g.kind === 'max_reps' ? s.reps : s.weight_kg && s.reps)).map((s) => (g.kind === 'max_reps' ? s.reps : g.kind === 'max_weight' ? Number(s.weight_kg) : e1rm(Number(s.weight_kg), s.reps)));
    return v.length ? Math.max(...v) : null;
  }
  // Fremskridt 0..1, tempo-markør 0..1 (hvor langt man burde være), status og tekst
  function progress(g, p) {
    const k = KINDS[g.kind] || {}; const cur = current(g, p);
    if (k.check) return { cur, start: 0, pct: cur, pace: null, status: cur ? 'done' : 'none', need: null, done: !!cur };
    const [a, b] = range(g); const now = new Date();
    const pace = b ? Math.min(1, Math.max(0, (now - a) / (b - a))) : null;
    let pct; let start = 0;
    if (k.agg) pct = g.target ? (cur || 0) / g.target : 0;
    else {
      start = g.start_value != null ? Number(g.start_value) : cur;
      if (cur == null || start == null) pct = 0;
      else if (Number(g.target) === start) pct = cur === start ? 1 : 0;
      else pct = (cur - start) / (Number(g.target) - start);
    }
    pct = Math.max(0, pct);
    let status = 'none';
    if (pct >= 1) status = 'done';
    else if (pace != null && (k.agg ? true : cur != null)) status = pct + 0.03 >= pace ? 'ahead' : 'behind';
    // Hvad der skal til om ugen for at nå målet
    let need = null;
    if (pct < 1 && b && cur != null && g.period !== 'week') {
      const weeks = Math.max((b - now) / (7 * DAY), 1 / 7);
      need = (Number(g.target) - cur) / weeks;
    }
    return { cur, start, pct, pace, status, need, done: pct >= 1 };
  }
  const tagHtml = (st) => ({ done: '<span class="g-tag done">nået 🎉</span>', ahead: '<span class="g-tag ok">foran</span>', behind: '<span class="g-tag warn">bagud</span>' }[st] || '');
  const barColor = (st) => (st === 'behind' ? 'var(--amber-fill)' : st === 'done' ? 'linear-gradient(90deg,var(--accent-fill),var(--green-fill))' : 'var(--green-fill)');
  const goalTitle = (g) => {
    const k = KINDS[g.kind] || { label: g.kind };
    if (k.check) return esc(g.title || 'Mål');
    if (g.kind === 'fastest') return `${esc(g.exercise || 'Løb')} ${fmt(g.distance_km || 5, 2)} km`;
    if (k.ex) return esc(g.exercise || k.label);
    if (k.agg) return `${k.label}${g.period === 'week' ? ' om ugen' : g.period === 'month' ? ' om måneden' : g.period === 'year' ? ` i ${new Date().getFullYear()}` : ''}`;
    return k.label;
  };
  const shortDate = (s) => pdate(s).toLocaleDateString('da-DK', { day: 'numeric', month: 'short', year: pdate(s).getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined });
  // Cirklen, der krydser et mål uden tal af (samme cirkel som i Todo og Indkøb)
  const tickHtml = (g) => `<button type="button" class="g-tick" data-gcheck="${g.id}" aria-pressed="${!!g.done_on}" aria-label="${g.done_on ? 'Ikke nået alligevel' : 'Nået'}: ${goalTitle(g)}"><i class="td-cb"></i></button>`;
  const goalSub = (g) => {
    const k = KINDS[g.kind] || {}; const bits = [];
    if (k.check) return g.done_on ? `nået ${shortDate(g.done_on)}` : g.deadline ? `inden ${shortDate(g.deadline)}` : '';
    if (k.ex) bits.push(k.short); else if (k.body || k.kid) bits.push(k.short);
    if (g.deadline && (g.period === 'goal' || !k.agg)) bits.push(shortDate(g.deadline));
    return bits.join(' · ');
  };
  const goalsOf = (pid) => goals.filter((g) => (g.person_id || null) === pid).sort((a, b) => (b.is_main - a.is_main) || a.position - b.position);

  /* ---------- Data ---------- */
  // Højst 1.000 rækker pr. svar fra Supabase, så hent alle sider
  async function choresSince(since) {
    let all = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb().from('chores_done').select('kid_id,task_id,day').gte('day', since).order('day').order('id').range(from, from + 999);
      if (error) return { data: null, error };
      all = all.concat(data); if (data.length < 1000) return { data: all, error: null };
    }
  }
  async function load() {
    const since = dstr(new Date(Date.now() - 400 * DAY));
    const [pp, gg, ww, kk, tt, dd] = await Promise.all([
      sb().from('goals_people').select('*').order('position'),
      sb().from('goals').select('*').order('position'),
      sb().rpc('goals_workout', { p_since: since }),
      sb().from('chores_kids').select('id,name,emoji,color,adult,position').order('position'),
      sb().from('chores_tasks').select('id,title,kid_id,weekdays,active'),
      choresSince(since),
    ]);
    const err = pp.error || gg.error;
    if (err) {
      demoNote = /goals|relation|schema cache/i.test(err.message || '') ? 'Tabellerne til Goals er ikke oprettet endnu' : 'Goals svarer ikke';
      window.Dash.cardStatus('goals', 'error', demoNote, load);
    } else {
      people = pp.data; goals = gg.data; demoNote = '';
      window.Dash.cardStatus('goals', ww.error ? 'error' : 'ok', ww.error ? 'Kan ikke hente træningsdata' : '', ww.error ? load : null);
    }
    if (ww.data) W = Object.assign({ sessions: [], sets: [], body: [], settings: [], exercises: [] }, ww.data);
    kids = kk.data || []; ctasks = tt.data || []; cdone = dd.data || [];
    if (!person(sel)) sel = people[0] ? people[0].id : null;
    loaded = true; render();
    softRender();
  }
  let reloadTimer = null;
  const reload = () => { clearTimeout(reloadTimer); reloadTimer = setTimeout(load, 250); };

  /* ---------- Gengivelse ---------- */
  const ring = (f, color, size = 40) => {
    const r = size / 2 - 4; const c = 2 * Math.PI * r;
    return `<svg class="g-ring" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--line)" stroke-width="5"/><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${color}" stroke-width="5" stroke-linecap="round" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${(c * (1 - Math.min(1, f))).toFixed(1)}" transform="rotate(-90 ${size / 2} ${size / 2})"/></svg>`;
  };
  // Uger i træk med ugemålet nået (denne uge tæller med, når den er nået)
  function weeks(p, n = 8) {
    const dates = trainDates(p); const goal = weeklyGoal(p) || 1; const out = [];
    const m0 = monday();
    for (let i = n - 1; i >= 0; i--) { const a = new Date(+m0 - i * 7 * DAY); const b = new Date(+a + 7 * DAY); out.push(dates.filter((d) => between(d, a, b)).length); }
    let streak = 0; for (let i = out.length - 1; i >= 0; i--) { if (out[i] >= goal) streak++; else if (i !== out.length - 1) break; }
    return { counts: out, goal, streak, now: out[out.length - 1] };
  }

  function renderPeople() {
    $('#gWeek').textContent = `uge ${isoWeek()}`;
    if (!people.length) {
      $('#gPeople').innerHTML = `<p class="g-empty">${demoNote ? esc(demoNote) : 'Ingen personer endnu.'}</p><button type="button" class="pill-btn" data-gedit>✏️ Tilføj personer</button>`;
    } else {
      $('#gPeople').innerHTML = people.map((p) => {
        const w = weeks(p); const k = kidOf(p);
        const src = p.user_id ? `${w.now}/${w.goal} træninger` : k ? `${w.now}/${w.goal} fra ⭐ Opgaver` : 'Ikke koblet';
        const col = w.now >= w.goal ? 'var(--green-fill)' : w.now ? 'var(--amber-fill)' : 'var(--line)';
        return `<button type="button" class="g-person${p.id === sel ? ' active' : ''}" data-person="${p.id}">
          <span class="g-av" style="background:${esc(colorOf(p))}">${initials(p)}</span>
          <span class="g-pt"><b>${esc(p.name)}</b><small>${src}${w.streak ? ` · 🔥 ${w.streak} ${w.streak === 1 ? 'uge' : 'uger'}` : ''}</small>
            <span class="g-dots">${w.counts.map((c) => `<i class="${c >= w.goal ? 'on' : c ? 'half' : ''}"></i>`).join('')}</span></span>
          ${ring(w.goal ? w.now / w.goal : 0, col)}</button>`;
      }).join('');
    }
    const fam = goalsOf(null);
    $('#gFamily').innerHTML = fam.length ? `<div class="g-fam-h">👨‍👩‍👧‍👦 Familiemål</div>${fam.map((g) => {
      const pr = progress(g, null);
      if (KINDS[g.kind]?.check) return `<div class="g-fam g-chk${pr.done ? ' done' : ''}">${tickHtml(g)}<button type="button" class="g-gt" data-goal="${g.id}">${goalTitle(g)}<small>${esc(goalSub(g))}</small></button></div>`;
      return `<button type="button" class="g-fam" data-goal="${g.id}"><span>${goalTitle(g)}</span><b>${val(g, pr.cur)} / ${val(g, g.target)}</b>
        <span class="g-bar"><i style="width:${Math.min(100, pr.pct * 100)}%;background:${barColor(pr.status)}"></i>${pr.pace != null ? `<em style="left:${pr.pace * 100}%"></em>` : ''}</span></button>`;
    }).join('')}` : `<button type="button" class="g-fam-add" data-newgoal="family">＋ Familiemål</button>`;
  }

  function renderKpis(p) {
    const y0 = new Date(new Date().getFullYear(), 0, 1);
    const m0 = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    let html;
    if (p && p.user_id) {
      const ss = sessionsOf(p).filter((s) => new Date(s.started_at) >= y0);
      const sec = ss.reduce((a, s) => a + (s.duration_sec || 0), 0);
      const ton = ss.reduce((a, s) => a + Number(s.total_volume_kg || 0), 0) / 1000;
      const km = ss.reduce((a, s) => a + Number(s.total_distance_km || 0), 0);
      const sets = setsOf(p);
      const cardio = sets.filter((s) => s.distance_km && s.duration_sec && new Date(s.done_at) >= y0);
      const ck = cardio.reduce((a, s) => a + Number(s.distance_km), 0); const cs = cardio.reduce((a, s) => a + s.duration_sec, 0);
      const t4 = Date.now() - 28 * DAY; const t8 = Date.now() - 56 * DAY;
      const v4 = sessionsOf(p).filter((s) => +new Date(s.started_at) >= t4).reduce((a, s) => a + Number(s.total_volume_kg || 0), 0);
      const v8 = sessionsOf(p).filter((s) => +new Date(s.started_at) >= t8 && +new Date(s.started_at) < t4).reduce((a, s) => a + Number(s.total_volume_kg || 0), 0);
      const prs = sets.filter((s) => s.is_pr && new Date(s.done_at) >= y0);
      const prw = prs.filter((s) => new Date(s.done_at) >= monday()).length;
      const mon = ss.filter((s) => new Date(s.started_at) >= m0).length;
      html = [
        [ss.length, 'træninger i år', `${mon} denne måned`],
        [sec ? `${Math.floor(sec / 3600)} t ${Math.round((sec % 3600) / 60)} m` : '0 t', 'træningstid i år', ss.length ? `Ø ${Math.round(sec / 60 / ss.length)} min pr. træning` : ''],
        [`${fmt(ton, 1)} t`, 'løftet i år (ton)', v8 ? `${v4 >= v8 ? '+' : ''}${Math.round(((v4 - v8) / v8) * 100)} % de sidste 4 uger` : ''],
        [`${fmt(km, 0)} km`, 'løb + cykel i år', ck ? `Ø tempo ${fmtTime(cs / ck)} /km` : ''],
        [`🏆 ${prs.length}`, 'nye rekorder i år', prw ? `${prw} denne uge` : ''],
      ];
    } else if (p) {
      const d = choresOf(p).map((x) => pdate(x.day));
      const w = weeks(p); const reached = goalsOf(p.id).filter((g) => progress(g, p).done).length;
      html = [
        [d.filter((x) => x >= y0).length, 'træninger i år', 'fra ⭐ Opgaver'],
        [d.filter((x) => x >= m0).length, 'denne måned', ''],
        [`${w.now}/${w.goal}`, 'denne uge', ''],
        [`🔥 ${w.streak}`, 'uger i træk', ''],
        [`🎯 ${reached}`, 'mål nået', ''],
      ];
    } else html = [];
    $('#gKpis').innerHTML = html.map(([v, l, d]) => `<div class="card g-kpi"><b>${v}</b><span>${l}</span>${d ? `<em>${esc(d)}</em>` : ''}</div>`).join('');
  }

  function gauge(pr, g) {
    const f = Math.min(1, pr.pct); const th = Math.PI * (1 - f);
    const x = 165 + 135 * Math.cos(th); const y = 170 - 135 * Math.sin(th);
    let mk = '';
    if (pr.pace != null && !pr.done) { const tp = Math.PI * (1 - pr.pace); const c = Math.cos(tp); const s = Math.sin(tp); mk = `<line x1="${165 + 122 * c}" y1="${170 - 122 * s}" x2="${165 + 148 * c}" y2="${170 - 148 * s}" stroke="#6b7385" stroke-width="3" stroke-linecap="round"/><text x="${165 + 160 * c}" y="${174 - 160 * s}" text-anchor="middle" font-size="9" fill="#6b7385">plan</text>`; }
    const k = KINDS[g.kind] || {};
    const left = k.agg ? val(g, 0) : val(g, pr.start); const right = val(g, g.target);
    const sub = k.agg ? `${val(g, pr.cur)} af ${val(g, g.target)} ${unit(g)}` : pr.cur == null ? 'ingen målinger endnu' : `${k.time ? '' : (pr.cur - pr.start >= 0 ? '+' : '−')}${k.time ? fmtTime(Math.abs(pr.cur - pr.start)) : fmt(Math.abs(pr.cur - pr.start), k.dec)} ${k.time ? 'hurtigere' : unit(g)} siden start`;
    return `<svg class="g-gauge" viewBox="0 0 330 196"><defs><linearGradient id="gGauge" x1="0" x2="1"><stop offset="0" stop-color="var(--accent-fill)"/><stop offset="1" stop-color="var(--green-fill)"/></linearGradient></defs>
      <path d="M30 170 A135 135 0 0 1 300 170" fill="none" stroke="var(--line)" stroke-width="22" stroke-linecap="round"/>
      ${f > 0.004 ? `<path d="M30 170 A135 135 0 0 1 300 170" fill="none" stroke="url(#gGauge)" stroke-width="22" stroke-linecap="round" pathLength="100" stroke-dasharray="${(f * 100).toFixed(2)} 200"/>` : ''}
      ${mk}<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="10" fill="#fff" stroke="${pr.status === 'behind' ? 'var(--amber-fill)' : 'var(--green-fill)'}" stroke-width="5"/>
      <text x="165" y="130" text-anchor="middle" font-size="44" font-weight="750" fill="var(--text)">${Math.round(pr.pct * 100)}<tspan font-size="20">%</tspan></text>
      <text x="165" y="156" text-anchor="middle" font-size="10.5" fill="var(--muted)">${esc(sub)}</text>
      <text x="30" y="192" text-anchor="middle" font-size="8.5" fill="var(--muted)">${esc(left)}</text><text x="300" y="192" text-anchor="middle" font-size="8.5" fill="var(--muted)">${esc(right)}</text></svg>`;
  }
  function statusText(pr, g) {
    const k = KINDS[g.kind] || {};
    if (pr.done) return ['done', '🎉 Målet er nået!'];
    if (pr.status === 'none') return ['none', g.deadline || k.agg ? 'Ingen data endnu' : 'Sæt en slutdato for at se tempoet'];
    let need = '';
    if (pr.need != null && Number.isFinite(pr.need)) {
      if (k.time) need = `mangler ${fmtTime(Math.abs(pr.cur - g.target))}`;
      else need = `behøver ${fmt(Math.abs(pr.need), k.agg && k.dec === 0 ? 1 : k.dec)} ${unit(g) || 'træninger'}/uge`;
    }
    return pr.status === 'ahead' ? ['ok', `● Foran planen${need ? ` – ${need}` : ''}`] : ['warn', `● Bagud${need ? ` – ${need}` : ''}`];
  }

  function renderMain(p) {
    const list = p ? goalsOf(p.id) : [];
    const g = list.find((x) => x.is_main) || list[0];
    if (!g) {
      $('#gMainTitle').textContent = '🎯 Hovedmål'; $('#gMainSub').textContent = '';
      $('#gMain').innerHTML = `<div class="g-empty big"><div>🎯</div><p>${p ? `${esc(p.name)} har ingen mål endnu.` : 'Vælg en person.'}</p>${p ? `<button type="button" class="add-btn wide" data-newgoal="${p.id}">＋ Nyt mål</button>` : ''}</div>`;
      return;
    }
    const pr = progress(g, p); const k = KINDS[g.kind] || {};
    if (k.check) {
      $('#gMainTitle').textContent = '🎯 Hovedmål'; $('#gMainSub').textContent = pr.done ? '' : goalSub(g);
      $('#gMain').innerHTML = `<div class="g-bigcheck g-chk${pr.done ? ' done' : ''}">${tickHtml(g)}<button type="button" class="g-gt" data-goal="${g.id}">${goalTitle(g)}</button></div>
        <span class="g-status ${pr.done ? 'done' : 'none'}">${pr.done ? `🎉 ${esc(goalSub(g).replace('nået', 'Nået'))}` : 'Tryk på cirklen, når målet er nået'}</span>`;
      return;
    }
    $('#gMainTitle').textContent = `🎯 ${k.agg ? 'Hovedmål' : 'Hovedmål ·'} ${k.agg ? '' : goalTitle(g)}`.trim();
    $('#gMainSub').textContent = g.deadline ? `mål ${pdate(g.deadline).toLocaleDateString('da-DK', { day: 'numeric', month: 'short', year: 'numeric' })}` : k.agg ? goalTitle(g) : '';
    const [cls, txt] = statusText(pr, g);
    $('#gMain').innerHTML = `${gauge(pr, g)}<span class="g-status ${cls}">${esc(txt)}</span>
      <div class="g-cv">${k.agg ? `<div><span>Periode</span><b>${esc(PERIODS.find((x) => x[0] === g.period)?.[1] || '')}</b></div>` : `<div><span>Start</span><b>${val(g, pr.start)} <small>${unit(g)}</small></b></div>`}
        <div class="now"><span>Nu</span><b>${val(g, pr.cur)} <small>${unit(g)}</small></b></div>
        <div><span>Mål</span><b>${val(g, g.target)} <small>${unit(g)}</small></b></div></div>`;
  }

  function renderList(p) {
    $('#gListTitle').textContent = p ? `${p.name}s mål` : 'Mål';
    const list = p ? goalsOf(p.id) : [];
    if (!list.length) { $('#gList').innerHTML = `<p class="g-empty">${p ? 'Tryk ＋ Nyt mål for at sætte det første mål – fx antal træninger om ugen, vægt, fedtprocent eller en øvelse.' : ''}</p>`; return; }
    $('#gList').innerHTML = list.map((g) => {
      const pr = progress(g, p); const k = KINDS[g.kind] || {};
      if (k.check) return `<div class="g-goal g-chk${pr.done ? ' done' : ''}">${tickHtml(g)}<button type="button" class="g-gt" data-goal="${g.id}">${g.is_main ? '<i class="g-star">★</i>' : ''}${goalTitle(g)}<small>${esc(goalSub(g))}</small>${tagHtml(pr.status)}</button></div>`;
      return `<button type="button" class="g-goal" data-goal="${g.id}"><span class="g-gi">${k.emoji || '🎯'}</span>
        <span class="g-gt">${g.is_main ? '<i class="g-star">★</i>' : ''}${goalTitle(g)}<small>${esc(goalSub(g))}</small>${tagHtml(pr.status)}</span>
        <span class="g-gv"><b>${val(g, pr.cur)}</b> / ${val(g, g.target)} ${unit(g)}</span>
        <span class="g-bar"><i style="width:${Math.min(100, pr.pct * 100)}%;background:${barColor(pr.status)}"></i>${pr.pace != null && !pr.done ? `<em style="left:${pr.pace * 100}%"></em>` : ''}</span></button>`;
    }).join('');
  }

  /* Muskelbalance: sæt pr. uge pr. muskelgruppe, tegnet på en kropsfigur */
  function muscleSets(p, days, offset = 0) {
    const b = Date.now() - offset * DAY; const a = b - days * DAY; const out = Object.fromEntries(MUSCLES.map((m) => [m, 0]));
    for (const s of setsOf(p)) {
      const t = +new Date(s.done_at); if (t < a || t >= b || s.kind === 'cardio' || s.set_type === 'warmup') continue;
      if (s.muscle === 'Helkrop') { out.Ben += 1 / 3; out.Ryg += 1 / 3; out.Core += 1 / 3; } else if (out[s.muscle] != null) out[s.muscle] += 1;
    }
    for (const m of MUSCLES) out[m] = (out[m] * 7) / days;
    return out;
  }
  const score = (ms) => Math.round((MUSCLES.reduce((a, m) => a + Math.min(1, ms[m] / 10), 0) / MUSCLES.length) * 100);
  const mFill = (v) => (v >= 8 ? 'url(#mG)' : v >= 4 ? 'url(#mL)' : v > 0 ? 'url(#mA)' : '#cfd6e1');
  const mText = (v) => (v >= 8 ? '#5fdc98' : v >= 4 ? '#a8e3c1' : v > 0 ? '#f6bd57' : '#9aa3b5');
  function figure(ms) {
    const F = Object.fromEntries(MUSCLES.map((m) => [m, mFill(ms[m])]));
    const half = `<path fill="url(#skin)" d="M100 12 C88 12 82 22 82 34 C82 46 88 54 92 56 L91 64 C80 68 66 68 56 72 C44 76 38 86 37 98 C35 112 34 124 33 138 C32 150 30 162 29 172 C27 190 25 206 24 222 C23 230 22 238 24 246 C26 252 32 252 33 246 C34 238 35 230 37 222 C40 206 43 190 45 176 C47 164 48 152 49 140 L52 120 C55 140 58 158 60 176 C60 190 56 204 56 216 C55 240 57 270 61 296 C62 310 60 326 61 342 C62 354 62 362 63 370 C66 376 78 376 80 370 C80 356 82 340 84 326 C86 312 86 302 85 296 C88 272 94 246 98 222 L100 220 Z"/>
      <g stroke="#fff" stroke-width="1.4" stroke-linejoin="round">
      <path fill="${F.Skuldre}" d="M91 62 C84 66 74 68 66 71 L84 75 C88 72 91 68 91 62 Z"/>
      <path fill="${F.Skuldre}" d="M56 73 C44 76 38 86 37 98 C36 106 38 112 41 116 C44 104 50 92 60 84 C62 80 60 75 56 73 Z"/>
      <path fill="${F.Bryst}" d="M99 78 L99 108 C90 113 76 112 66 106 C60 102 58 96 61 88 C65 80 77 76 99 78 Z"/>
      <path fill="${F.Arme}" d="M40 119 C37 131 36 145 38 158 C42 163 46 161 48 152 C50 140 50 128 48 119 C45 114 42 114 40 119 Z"/>
      <path fill="${F.Arme}" d="M30 177 C28 192 26 206 26 220 C30 225 34 223 36 216 C40 202 44 188 44 177 C40 170 33 170 30 177 Z"/>
      <rect fill="${F.Core}" x="86" y="114" width="13" height="17" rx="4"/><rect fill="${F.Core}" x="86" y="133" width="13" height="17" rx="4"/><rect fill="${F.Core}" x="86" y="152" width="13" height="17" rx="4"/>
      <path fill="${F.Core}" d="M87 171 L99 171 L99 200 C94 198 89 190 87 182 Z"/>
      <path fill="${F.Core}" d="M64 112 C70 130 72 160 76 186 L83 192 L83 114 C76 114 70 114 64 112 Z"/>
      <path fill="${F.Ben}" d="M62 222 C60 246 62 270 66 292 C72 299 80 299 84 292 C88 270 92 248 96 228 C86 220 72 218 62 222 Z"/>
      <path fill="none" d="M78 230 C77 252 76 272 76 294"/>
      <path fill="${F.Ben}" d="M63 305 C61 320 62 336 65 350 C68 355 72 353 73 346 C74 334 72 318 70 306 C68 300 64 300 63 305 Z"/>
      <path fill="${F.Ben}" d="M75 306 C80 318 82 332 80 346 C78 351 75 349 75 342 C74 330 73 318 75 306 Z"/></g>`;
    const label = (x, y, name, v, light) => `<g transform="translate(${x},${y})"><rect width="80" height="24" rx="7" fill="${light ? '#fff' : '#1c2333'}" ${light ? 'stroke="#e2e6ed"' : 'opacity=".88"'}/><text x="9" y="16" fill="${light ? '#6b7385' : '#fff'}">${name}</text><text x="72" y="16" fill="${light ? (v >= 8 ? '#1f9a52' : v >= 4 ? '#3aa86a' : v > 0 ? '#c27c00' : '#9aa3b5') : mText(v)}" text-anchor="end">${fmt(v, v < 10 ? 1 : 0)}</text></g>`;
    return `<svg class="g-fig" viewBox="0 0 380 390"><defs>
      <radialGradient id="glow" cx="50%" cy="45%" r="50%"><stop offset="0" stop-color="#7fa6ea" stop-opacity=".10"/><stop offset="1" stop-color="#7fa6ea" stop-opacity="0"/></radialGradient>
      <linearGradient id="skin" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#e9edf3"/><stop offset="1" stop-color="#dde2ea"/></linearGradient>
      <linearGradient id="mG" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#8fd3ab"/><stop offset="1" stop-color="#69bd8d"/></linearGradient>
      <linearGradient id="mL" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#cdeeda"/><stop offset="1" stop-color="#b3e2c7"/></linearGradient>
      <linearGradient id="mA" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#f8d79b"/><stop offset="1" stop-color="#efbd6c"/></linearGradient>
      <filter id="soft" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="2" stdDeviation="3" flood-color="#1c2333" flood-opacity=".12"/></filter></defs>
      <ellipse cx="190" cy="190" rx="150" ry="185" fill="url(#glow)"/><ellipse cx="190" cy="378" rx="58" ry="6" fill="#1c2333" opacity=".08"/>
      <g transform="translate(90,0)" filter="url(#soft)"><g>${half}</g><g transform="translate(200,0) scale(-1,1)">${half}</g></g>
      <g stroke="#9aa3b5" stroke-width="1.2" fill="none"><path d="M140 88 L88 70"/><path d="M128 140 L88 140"/><path d="M162 260 L88 268"/><path d="M222 95 L292 92"/><path d="M212 150 L292 160"/></g>
      <g fill="#fff" stroke="#9aa3b5" stroke-width="1.5"><circle cx="140" cy="88" r="3"/><circle cx="128" cy="140" r="3"/><circle cx="162" cy="260" r="3"/><circle cx="222" cy="95" r="3"/><circle cx="212" cy="150" r="3"/></g>
      <g font-size="10.5" font-weight="700" letter-spacing=".04em">${label(8, 58, 'SKULDRE', ms.Skuldre)}${label(8, 128, 'ARME', ms.Arme)}${label(8, 256, 'BEN', ms.Ben)}${label(292, 80, 'BRYST', ms.Bryst)}${label(292, 148, 'CORE', ms.Core)}${label(292, 300, 'RYG ↺', ms.Ryg, true)}</g>
      <text x="332" y="338" text-anchor="middle" font-size="8.5" fill="#6b7385">ses bagfra</text></svg>`;
  }
  function renderBody(p) {
    document.querySelectorAll('#gBodySeg .seg-btn').forEach((b) => b.classList.toggle('active', Number(b.dataset.d) === muscleDays));
    if (!p || !p.user_id) { $('#gBody').innerHTML = `<p class="g-empty">${p ? `Muskelbalancen kommer fra træningsappen. ${esc(p.name)} er ikke koblet til et login (✏️ Rediger).` : ''}</p>`; return; }
    const ms = muscleSets(p, muscleDays); const prev = muscleSets(p, muscleDays, muscleDays);
    const sc = score(ms); const d = sc - score(prev); const any = MUSCLES.some((m) => ms[m] > 0);
    $('#gBody').innerHTML = `${figure(ms)}<div class="g-legend"><span><i style="background:#7cc79c"></i>8+ sæt</span><span><i style="background:#c0e8d0"></i>4–8</span><span><i style="background:#f4ca84"></i>under 4</span>
      <span class="g-status ${any ? 'ok' : 'none'}">${any ? `Balance ${sc}/100${d ? ` · ${d > 0 ? '↗ +' : '↘ '}${d}` : ''}` : 'Ingen styrketræning endnu'}</span></div>`;
  }

  /* Udvikling: linjegraf (vægt, fedt, styrke) eller søjler (volumen pr. uge) */
  function chart(el, pts, o = {}) {
    const Wd = Math.max(240, el.clientWidth || 400); const H = Math.max(140, el.clientHeight || 220);
    const L = 38; const R = 12; const T = 14; const B = 24;
    if (!pts.length) return `<div class="g-empty">${esc(o.empty || 'Ingen data endnu')}</div>`;
    const xs = pts.map((p) => +p.x); let x0 = Math.min(...xs); let x1 = Math.max(...xs);
    if (o.planEnd) x1 = Math.max(x1, +o.planEnd.x);
    if (x1 - x0 < 7 * DAY) { x0 -= 3 * DAY; x1 += 4 * DAY; }
    const ys = pts.map((p) => p.y).concat(o.goal != null ? [o.goal] : [], o.planStart ? [o.planStart.y] : []);
    let y0 = Math.min(...ys); let y1 = Math.max(...ys); if (o.bars) y0 = 0;
    const pad = (y1 - y0) * 0.12 || 1; if (!o.bars) y0 -= pad; y1 += pad;
    const X = (x) => L + ((x - x0) / (x1 - x0 || 1)) * (Wd - L - R); const Y = (y) => T + (1 - (y - y0) / (y1 - y0 || 1)) * (H - T - B);
    let s = `<svg width="${Wd}" height="${H}" viewBox="0 0 ${Wd} ${H}" class="g-chart">`;
    for (let i = 0; i <= 3; i++) { const v = y0 + ((y1 - y0) * i) / 3; s += `<line x1="${L}" x2="${Wd - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="${L - 6}" y="${Y(v) + 4}" text-anchor="end" font-size="11" fill="var(--muted)">${fmt(v, o.dec ?? 1)}</text>`; }
    const months = []; const d = new Date(x0); d.setDate(1); d.setMonth(d.getMonth() + 1);
    while (+d <= x1) { months.push(new Date(d)); d.setMonth(d.getMonth() + 1); }
    const step = Math.ceil(months.length / 6) || 1;
    months.forEach((m, i) => { if (i % step === 0) s += `<text x="${X(+m)}" y="${H - 6}" text-anchor="middle" font-size="11" fill="var(--muted)">${m.toLocaleDateString('da-DK', { month: 'short' })}</text>`; });
    if (o.goal != null) s += `<line x1="${L}" x2="${Wd - R}" y1="${Y(o.goal)}" y2="${Y(o.goal)}" stroke="var(--green-fill)" stroke-width="2" stroke-dasharray="6 5"/><text x="${Wd - R - 2}" y="${Y(o.goal) - 6}" text-anchor="end" font-size="11" font-weight="700" fill="var(--green)">Mål ${fmt(o.goal, o.dec ?? 1)}</text>`;
    if (o.planStart && o.planEnd) s += `<line x1="${X(+o.planStart.x)}" y1="${Y(o.planStart.y)}" x2="${X(+o.planEnd.x)}" y2="${Y(o.planEnd.y)}" stroke="#8a93a6" stroke-width="1.5" stroke-dasharray="3 4"/>`;
    if (o.bars) {
      const bw = Math.max(6, ((Wd - L - R) / pts.length) * 0.6);
      pts.forEach((p, i) => { s += `<rect x="${X(+p.x) - bw / 2}" y="${Y(p.y)}" width="${bw}" height="${Math.max(0, Y(0) - Y(p.y))}" rx="4" fill="${i === pts.length - 1 ? 'var(--accent-fill)' : 'color-mix(in srgb, var(--accent-fill) 50%, var(--card))'}"/>`; });
    } else {
      const line = pts.map((p) => `${X(+p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join(' ');
      const last = pts[pts.length - 1];
      s += `<defs><linearGradient id="gTf" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7fa6ea" stop-opacity=".22"/><stop offset="1" stop-color="#7fa6ea" stop-opacity="0"/></linearGradient></defs>`;
      if (pts.length > 1) s += `<path d="M${X(+pts[0].x)} ${Y(pts[0].y)} L${line.split(' ').join(' L')} L${X(+last.x)} ${H - B} L${X(+pts[0].x)} ${H - B}Z" fill="url(#gTf)"/>`;
      s += `<polyline points="${line}" fill="none" stroke="#7fa6ea" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>`;
      const lx = X(+last.x); const ly = Y(last.y); const txt = `${fmt(last.y, o.dec ?? 1)}${o.unit ? ` ${o.unit}` : ''}`; const tw = txt.length * 7 + 14;
      const bx = Math.min(Math.max(lx - tw / 2, L), Wd - R - tw);
      s += `<circle cx="${lx}" cy="${ly}" r="5.5" fill="var(--card)" stroke="#7fa6ea" stroke-width="3"/><rect x="${bx}" y="${ly - 32}" width="${tw}" height="20" rx="6" fill="var(--accent-fill)"/><text x="${bx + tw / 2}" y="${ly - 18}" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--on-accent)">${txt}</text>`;
    }
    return `${s}</svg>`;
  }
  function topExercise(p) {
    const main = goalsOf(p.id).find((g) => ['e1rm', 'max_weight'].includes(g.kind) && g.exercise);
    if (main) return main.exercise;
    const c = {}; setsOf(p).forEach((s) => { if (s.kind !== 'cardio' && s.weight_kg) c[s.exercise] = (c[s.exercise] || 0) + 1; });
    return Object.entries(c).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  }
  function renderTrend(p) {
    const ex = p && p.user_id ? topExercise(p) : null;
    const opts = [['weight', 'Vægt'], ['fat', 'Fedt %'], ['strength', ex ? ex.split(' ')[0] : 'Styrke'], ['volume', 'Volumen']];
    $('#gTrendSeg').innerHTML = opts.map(([k, l]) => `<button type="button" class="seg-btn${trend === k ? ' active' : ''}" data-t="${k}">${esc(l)}</button>`).join('');
    const el = $('#gTrend');
    if (!p || !p.user_id) { el.innerHTML = `<p class="g-empty">${p ? `Udviklingen kommer fra træningsappen. ${esc(p.name)} er ikke koblet til et login.` : ''}</p>`; $('#gTrendNote').textContent = ''; return; }
    let pts = []; let o = {}; let kind = null;
    if (trend === 'weight' || trend === 'fat') {
      kind = trend; const f = KINDS[kind].body;
      pts = bodyOf(p).filter((b) => b[f] != null).map((b) => ({ x: pdate(b.measured_on), y: Number(b[f]) }));
      o = { unit: KINDS[kind].unit, dec: 1, empty: `Ingen ${kind === 'fat' ? 'fedtprocent' : 'vægt'} registreret endnu – registrér under Krop i træningsappen.` };
    } else if (trend === 'strength') {
      kind = 'e1rm'; const byDay = {};
      setsOf(p).filter((s) => s.exercise === ex && s.weight_kg && s.reps && s.set_type !== 'warmup').forEach((s) => { const k = dstr(new Date(s.done_at)); byDay[k] = Math.max(byDay[k] || 0, e1rm(Number(s.weight_kg), s.reps)); });
      pts = Object.entries(byDay).sort().map(([d, v]) => ({ x: pdate(d), y: v }));
      o = { unit: 'kg', dec: 1, empty: 'Ingen styrketræning endnu.' };
    } else {
      const m0 = monday();
      for (let i = 11; i >= 0; i--) { const a = new Date(+m0 - i * 7 * DAY); const b = new Date(+a + 7 * DAY); pts.push({ x: new Date(+a + 3.5 * DAY), y: sessionsOf(p).filter((s) => between(new Date(s.started_at), a, b)).reduce((x, s) => x + Number(s.total_volume_kg || 0), 0) / 1000 }); }
      o = { bars: true, unit: 't', dec: 1 };
      if (!pts.some((x) => x.y)) pts = [];
      o.empty = 'Ingen styrketræning de sidste 12 uger.';
    }
    const g = kind && goalsOf(p.id).find((x) => x.kind === kind && (kind !== 'e1rm' || x.exercise === ex));
    if (g) {
      o.goal = Number(g.target);
      if (g.deadline && g.start_value != null) { o.planStart = { x: pdate(g.start_date), y: Number(g.start_value) }; o.planEnd = { x: pdate(g.deadline), y: Number(g.target) }; }
    }
    el.innerHTML = chart(el, pts, o);
    $('#gTrendNote').textContent = trend === 'volume' ? 'Ton løftet pr. uge, de sidste 12 uger' : g ? `Grøn stiplet = mål${o.planStart ? ' · grå stiplet = planen frem til målet' : ''}` : 'Sæt et mål for at se målstregen';
  }

  function renderPrs(p) {
    if (!p) { $('#gPr').innerHTML = ''; $('#gPrFoot').innerHTML = ''; return; }
    const w = weeks(p); const last = trainDates(p).sort((a, b) => b - a)[0];
    $('#gPrFoot').innerHTML = `<div><span>Denne uge</span><b>${w.now}/${w.goal}</b></div><div><span>Streak</span><b>🔥 ${w.streak} ${w.streak === 1 ? 'uge' : 'uger'}</b></div><div><span>Sidst</span><b>${last ? dayLabel(last) : '–'}</b></div>`;
    if (!p.user_id) { $('#gPr').innerHTML = `<p class="g-empty">Rekorder kommer fra træningsappen.</p>`; return; }
    const prs = setsOf(p).filter((s) => s.is_pr).sort((a, b) => new Date(b.done_at) - new Date(a.done_at)).slice(0, 6);
    $('#gPr').innerHTML = prs.length ? prs.map((s) => {
      const v = s.kind === 'cardio' ? [s.distance_km ? `${fmt(s.distance_km, 2)} km` : '', s.duration_sec ? fmtTime(s.duration_sec) : ''].filter(Boolean).join(' · ') : `${s.weight_kg ? `${fmt(s.weight_kg, 1)} kg × ` : ''}${s.reps ?? ''}${s.weight_kg ? '' : ' reps'}`;
      return `<div class="g-pr"><span class="g-pri">${s.kind === 'cardio' ? '🏃' : '🏋️'}</span><span class="g-prt"><b>${esc(s.exercise || '')}</b><small>${dayLabel(new Date(s.done_at))}</small></span><b>${esc(v)}</b></div>`;
    }).join('') : '<p class="g-empty">Ingen rekorder endnu. De kommer automatisk, når træningsappen finder en ny rekord. 🏆</p>';
  }

  function render() {
    const p = person(sel) || null;
    $('main.grid').classList.toggle('g-noapp', !!p && !p.user_id);
    renderPeople(); renderKpis(p); renderMain(p); renderList(p); renderBody(p); renderTrend(p); renderPrs(p);
  }

  /* ---------- Hændelser på fanen ---------- */
  $('#gPeople').addEventListener('click', (e) => {
    const b = e.target.closest('[data-person]');
    if (b) { sel = b.dataset.person; localStorage.setItem('bronimo.goalsPerson', sel); render(); }
    if (e.target.closest('[data-gedit]')) openEditor();
  });
  document.querySelector('main.grid').addEventListener('click', (e) => {
    const n = e.target.closest('[data-newgoal]'); if (n) { openGoal(null, n.dataset.newgoal === 'family' ? null : n.dataset.newgoal); return; }
    const c = e.target.closest('.g-only [data-gcheck]'); if (c) { const g = goals.find((x) => x.id === c.dataset.gcheck); if (g) setDone(g, g.done_on ? null : dstr(new Date())); return; }
    const g = e.target.closest('.g-only [data-goal]'); if (g) openGoal(goals.find((x) => x.id === g.dataset.goal));
  });
  $('#gAdd').addEventListener('click', () => openGoal(null, sel));
  $('#gEdit').addEventListener('click', openEditor);
  $('#gBodySeg').addEventListener('click', (e) => { const b = e.target.closest('[data-d]'); if (b) { muscleDays = Number(b.dataset.d); render(); } });
  $('#gTrendSeg').addEventListener('click', (e) => { const b = e.target.closest('[data-t]'); if (b) { trend = b.dataset.t; render(); } });
  new ResizeObserver(() => { if (loaded && $('main.grid').dataset.tab === 'goals') renderTrend(person(sel)); }).observe($('#gTrend'));

  // Kryds et mål uden tal af (eller fjern krydset); vises straks og rulles tilbage, hvis det ikke kunne gemmes
  async function setDone(g, day, undo = false) {
    const id = g.id; const before = g.done_on || null;
    const put = (v) => { const x = goals.find((y) => y.id === id); if (x) x.done_on = v; render(); };
    put(day);
    const { error } = await sb().from('goals').update({ done_on: day }).eq('id', id);
    if (error) { put(before); if (undo) throw error; window.BronimoSheet?.toast(`Kunne ikke gemme: ${error.message}`); return; }
    if (!undo) window.BronimoSheet?.saved(() => setDone({ id, done_on: day }, before, true), day ? 'Målet er nået 🎉' : 'Krydset er fjernet');
  }

  /* ---------- Mål-dialog ---------- */
  let edit = null; // kladde af målet der redigeres
  let origGoal = null; // målet som det var, da dialogen blev åbnet (til Fortryd)
  const exerciseNames = () => [...new Set([...(W.exercises || []), ...W.sets.map((s) => s.exercise).filter(Boolean)])].sort((a, b) => a.localeCompare(b, 'da'));
  function openGoal(g, personId) {
    const pid = g ? g.person_id : personId ?? null;
    edit = g ? { ...g } : { id: null, person_id: pid, kind: pid ? 'sessions' : 'sessions', period: pid ? 'week' : 'year', target: pid ? 3 : 200, start_date: dstr(new Date()), deadline: null, exercise: null, distance_km: null, start_value: null, is_main: pid ? !goalsOf(pid).length : false };
    edit.auto = !g; // startværdien følger den nuværende værdi, indtil man retter den
    origGoal = g ? { ...g } : null;
    // Luk = gem (fælles regel): et eksisterende mål gemmes, når dialogen lukkes. Et nyt mål kræver "Tilføj".
    $('#goalSave').textContent = g ? 'Luk' : 'Tilføj';
    $('#goalSave').hidden = false;
    $('#goalClose').textContent = g ? 'Luk' : 'Annullér';
    $('#goalMsg').textContent = '';
    renderGoal(); $('#goalDialog').showModal();
  }
  function renderGoal() {
    const g = edit; const k = KINDS[g.kind]; const p = person(g.person_id);
    const kinds = Object.entries(KINDS).filter(([key, v]) => (g.person_id ? true : v.check || (v.agg && key !== 'chores')));
    if (g.auto && !k.agg && !k.check) { const c = current(g, p); g.start_value = c; }
    const cur = current(g, p);
    const exList = exerciseNames();
    $('#goalTitle').textContent = g.id ? '✏️ Ret mål' : '🎯 Nyt mål';
    $('#goalBody').innerHTML = `
      <label>Hvem<div class="ed-chips">${people.map((q) => `<button type="button" class="chip${q.id === g.person_id ? ' active' : ''}" data-gp="${q.id}">${esc(q.name)}</button>`).join('')}<button type="button" class="chip${!g.person_id ? ' active' : ''}" data-gp="">👨‍👩‍👧‍👦 Familien</button></div></label>
      <label>Hvad slags mål<div class="ed-chips g-kinds">${kinds.map(([key, v]) => `<button type="button" class="chip${g.kind === key ? ' active' : ''}" data-gk="${key}">${v.emoji} ${v.label}</button>`).join('')}</div></label>
      ${k.ex ? `<label>Øvelse<select class="g-sel" id="goalEx"><option value="">Vælg øvelse…</option>${exList.map((n) => `<option${n === g.exercise ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select></label>` : ''}
      ${k.dist ? `<label>Distance (km)<input type="text" inputmode="decimal" id="goalDist" value="${g.distance_km != null ? inNum(g.distance_km) : '5'}"></label>` : ''}
      ${k.agg ? `<label>Periode<div class="ed-chips">${PERIODS.map(([v, l]) => `<button type="button" class="chip${g.period === v ? ' active' : ''}" data-gper="${v}">${l}</button>`).join('')}</div></label>` : ''}
      ${k.check ? `<label>Hvad vil du nå<input type="text" id="goalText" maxlength="80" autocomplete="off" placeholder="fx Passe mine sorte jeans" value="${esc(g.title || '')}"></label>
      <div class="g-form-row"><label>Gerne inden (valgfri)<input type="date" id="goalTo" data-optional value="${esc(String(g.deadline || '').slice(0, 10))}"></label></div>
      ${g.id ? `<label class="g-check"><input type="checkbox" id="goalDone"${g.done_on ? ' checked' : ''}> Målet er nået${g.done_on ? ` (${shortDate(g.done_on)})` : ''}</label>` : ''}` : `<div class="g-form-row">
        ${!k.agg ? `<label>Start${k.time ? ' (mm:ss)' : unit(g) ? ` (${unit(g)})` : ''}<input type="text" inputmode="decimal" id="goalStart" value="${g.start_value != null ? (k.time ? fmtTime(g.start_value) : inNum(g.start_value)) : ''}" placeholder="${cur != null ? val(g, cur) : 'ingen data'}"></label>` : ''}
        <label>Mål${k.time ? ' (mm:ss)' : unit(g) ? ` (${unit(g)})` : ''}<input type="text" inputmode="decimal" id="goalTarget" value="${g.target != null ? (k.time ? fmtTime(g.target) : inNum(g.target)) : ''}"></label>
        ${!k.agg || g.period === 'goal' ? `<label>Startdato<input type="date" id="goalFrom" value="${esc(String(g.start_date || '').slice(0, 10))}"></label><label>Slutdato${k.agg ? '' : ' (valgfri)'}<input type="date" id="goalTo" data-optional value="${esc(String(g.deadline || '').slice(0, 10))}"></label>` : ''}
      </div>
      <p class="hint">Nu: <b>${cur != null ? `${val(g, cur)} ${unit(g)}` : 'ingen data endnu'}</b>${k.kid && p && !kidOf(p) ? ' · personen er ikke koblet til ⭐ Opgaver' : ''}${!k.kid && p && !p.user_id && g.kind !== 'sessions' ? ' · personen er ikke koblet til træningsappen' : ''}</p>`}
      ${g.person_id ? `<label class="g-check"><input type="checkbox" id="goalMain"${g.is_main ? ' checked' : ''}> ★ Hovedmål (vises ${k.check ? 'stort' : 'på målerskiven'})</label>` : ''}`;
    $('#goalDelete').hidden = !g.id;
  }
  function readGoalForm() {
    const g = edit; const k = KINDS[g.kind];
    const q = (id) => $(`#${id}`);
    if (q('goalEx')) g.exercise = q('goalEx').value || null;
    if (q('goalDist')) g.distance_km = num(q('goalDist').value);
    if (q('goalTarget')) g.target = k.time ? parseTime(q('goalTarget').value) : num(q('goalTarget').value);
    if (q('goalStart')) { const v = k.time ? parseTime(q('goalStart').value) : num(q('goalStart').value); if (q('goalStart').dataset.touched) { g.start_value = v; g.auto = false; } }
    if (q('goalFrom')) g.start_date = q('goalFrom').value || dstr(new Date());
    if (q('goalText')) g.title = q('goalText').value.trim() || null;
    if (q('goalDone')) g.done_on = q('goalDone').checked ? g.done_on || dstr(new Date()) : null;
    if (q('goalTo')) g.deadline = q('goalTo').value || null;
    if (q('goalMain')) g.is_main = q('goalMain').checked;
  }
  $('#goalBody').addEventListener('input', (e) => { if (e.target.id === 'goalStart') e.target.dataset.touched = '1'; });
  $('#goalBody').addEventListener('click', (e) => {
    const b = e.target.closest('[data-gp],[data-gk],[data-gper]'); if (!b) return;
    readGoalForm();
    if (b.dataset.gp !== undefined) { edit.person_id = b.dataset.gp || null; if (!edit.person_id && !KINDS[edit.kind].agg && !KINDS[edit.kind].check) edit.kind = 'sessions'; }
    if (b.dataset.gk) {
      const k = KINDS[b.dataset.gk]; const was = KINDS[edit.kind];
      edit.kind = b.dataset.gk; edit.auto = !edit.id || edit.auto;
      if (k.agg && !was.agg) edit.period = 'week';
      if (was !== k) { const c = current({ ...edit, start_value: null }, person(edit.person_id)); edit.target = k.agg ? (edit.kind === 'sessions' || edit.kind === 'chores' ? 3 : edit.kind === 'hours' ? 3 : edit.kind === 'distance' ? 20 : 5) : c != null ? c : null; }
      if (k.check) { if (edit.deadline && edit.deadline === edit.autoEnd) edit.deadline = null; } // den foreslåede slutdato hører til målbare mål
      else if (!k.agg && !edit.deadline) { const d = new Date(); d.setMonth(d.getMonth() + 6); edit.deadline = edit.autoEnd = dstr(d); }
    }
    if (b.dataset.gper) { edit.period = b.dataset.gper; if (edit.period === 'goal' && !edit.deadline) { const d = new Date(); d.setMonth(d.getMonth() + 6); edit.deadline = dstr(d); } }
    renderGoal();
  });
  $('#goalBody').addEventListener('change', (e) => { if (e.target.id === 'goalEx' || e.target.id === 'goalDist') {
    // Vent, til næste felt har fået fokus, og giv det fokus igen bagefter, da felterne tegnes om
    setTimeout(() => {
      if (!$('#goalDialog').open) return;
      const id = $('#goalBody').contains(document.activeElement) ? document.activeElement.id : '';
      readGoalForm(); renderGoal();
      const el = id && document.getElementById(id); if (el) el.focus();
    }, 0);
  } });
  $('#goalSave').addEventListener('click', async () => {
    readGoalForm();
    const g = edit; const k = KINDS[g.kind];
    if (k.check) { g.target = 1; g.start_value = null; if (!g.title) { $('#goalMsg').textContent = 'Skriv, hvad du vil nå.'; return; } }
    if (g.target == null) { $('#goalMsg').textContent = 'Skriv et mål.'; return; }
    if (k.ex && !g.exercise) { $('#goalMsg').textContent = 'Vælg en øvelse.'; return; }
    if (k.agg && g.period === 'goal' && !g.deadline) { $('#goalMsg').textContent = 'Vælg en slutdato.'; return; }
    if (!k.agg && !k.check && g.start_value == null) g.start_value = current(g, person(g.person_id));
    const row = { person_id: g.person_id, kind: g.kind, exercise: k.ex ? g.exercise : null, distance_km: k.dist ? g.distance_km || 5 : null, start_value: k.agg ? null : g.start_value, target: g.target, period: k.agg ? g.period : 'goal', start_date: g.start_date || dstr(new Date()), deadline: k.agg && g.period !== 'goal' ? null : g.deadline, is_main: !!(g.person_id && g.is_main), title: k.check ? g.title : null, done_on: k.check ? g.done_on || null : null };
    if (!g.id) row.position = goalsOf(g.person_id).length;
    if (row.is_main) {
      const others = goals.filter((x) => x.person_id === row.person_id && x.is_main && x.id !== g.id);
      others.forEach((x) => { x.is_main = false; });
      if (others.length) await sb().from('goals').update({ is_main: false }).in('id', others.map((x) => x.id));
    }
    const before = origGoal;
    if (before && Object.keys(row).every((key) => String(before[key] ?? '') === String(row[key] ?? ''))) { $('#goalDialog').close(); return; }
    const res = g.id ? await sb().from('goals').update(row).eq('id', g.id).select().single() : await sb().from('goals').insert(row).select().single();
    if (res.error) { $('#goalMsg').textContent = `Kunne ikke gemme: ${res.error.message}`; return; }
    goals = goals.filter((x) => x.id !== res.data.id).concat(res.data);
    if (g.person_id) { sel = g.person_id; localStorage.setItem('bronimo.goalsPerson', sel); }
    $('#goalDialog').close(); render(); if ($('#goalsEdit').open) renderEditor();
    if (window.BronimoSheet) {
      const id = res.data.id;
      BronimoSheet.saved(async () => {
        if (before) {
          const back = {}; Object.keys(row).forEach((key) => { back[key] = before[key] ?? null; });
          const r2 = await sb().from('goals').update(back).eq('id', id).select().single(); if (r2.error) throw r2.error;
          goals = goals.filter((x) => x.id !== id).concat(r2.data);
        } else {
          const r2 = await sb().from('goals').delete().eq('id', id); if (r2.error) throw r2.error;
          goals = goals.filter((x) => x.id !== id);
        }
        render(); if ($('#goalsEdit').open) renderEditor();
      }, before ? 'Gemt ✓' : 'Tilføjet ✓');
    }
  });
  $('#goalDelete').addEventListener('click', async () => {
    if (!edit.id || !(await ask('Slet målet?', 'Slet'))) return;
    const { error } = await sb().from('goals').delete().eq('id', edit.id);
    if (error) { $('#goalMsg').textContent = `Kunne ikke slette: ${error.message}`; return; }
    goals = goals.filter((x) => x.id !== edit.id); $('#goalDialog').close(); render(); if ($('#goalsEdit').open) renderEditor();
  });
  // Luk, Esc og tryk udenfor: et eksisterende mål gemmes (luk = gem), et nyt kasseres
  const closeGoal = () => { if (document.activeElement) document.activeElement.blur(); if (edit && edit.id) $('#goalSave').click(); else $('#goalDialog').close(); };
  $('#goalClose').addEventListener('click', closeGoal);
  $('#goalDialog').addEventListener('cancel', (e) => { e.preventDefault(); closeGoal(); });
  $('#goalDialog').addEventListener('click', (e) => { if (e.target === $('#goalDialog')) closeGoal(); });

  /* ---------- ✏️ Rediger: personer og mål ---------- */
  function ask(text, okLabel) {
    return new Promise((resolve) => {
      const d = $('#choresConfirm');
      $('#choresConfirmText').textContent = text; $('#choresConfirmOk').textContent = okLabel;
      const end = (v) => { d.close(); resolve(v); };
      $('#choresConfirmOk').onclick = () => end(true); $('#choresConfirmNo').onclick = () => end(false);
      d.showModal();
    });
  }
  async function openEditor() {
    $('#goalsEditMsg').textContent = '';
    renderEditor(); $('#goalsEdit').showModal();
    const { data } = await sb().rpc('goals_app_users');
    if (data) { appUsers = data; softRender(); }
  }
  const softRender = () => window.Dash.renderWhenIdle($('#goalsEdit'), renderEditor);
  function renderEditor() {
    let html = '<h3>Personer</h3>';
    html += people.map((p, i) => `<div class="ed-row g-ed-person">
        <button type="button" class="ed-emoji" data-act="emoji" data-id="${p.id}" style="background:${esc(colorOf(p))};color:var(--on-person)">${initials(p)}</button>
        <input type="text" class="ed-in" data-id="${p.id}" data-field="name" value="${esc(p.name)}">
        ${window.People.is(p.name) ? '' : `<span class="g-colors">${COLORS.map((c) => `<button type="button" class="g-col${c === p.color ? ' on' : ''}" style="background:${c}" data-act="color" data-id="${p.id}" data-c="${c}" aria-label="Farve"></button>`).join('')}</span>`}
        <label class="g-link">🏋️ Træningsapp<select class="g-sel" data-id="${p.id}" data-field="user_id"><option value="">Ikke koblet</option>${appUsers.map((u) => `<option value="${u.user_id}"${u.user_id === p.user_id ? ' selected' : ''}>${esc(u.display_name)}</option>`).join('')}${p.user_id && !appUsers.some((u) => u.user_id === p.user_id) ? `<option value="${p.user_id}" selected>Koblet</option>` : ''}</select></label>
        <label class="g-link">⭐ Opgaver<select class="g-sel" data-id="${p.id}" data-field="kid_id"><option value="">Ikke koblet</option>${kids.map((k) => `<option value="${k.id}"${k.id === p.kid_id ? ' selected' : ''}>${esc(k.name)}</option>`).join('')}</select></label>
        <span class="ed-move"><button type="button" class="pill-btn" data-act="up" data-id="${p.id}" ${i ? '' : 'disabled'}>↑</button><button type="button" class="pill-btn" data-act="down" data-id="${p.id}" ${i < people.length - 1 ? '' : 'disabled'}>↓</button></span>
        <button type="button" class="pill-btn ed-del" data-act="del" data-id="${p.id}">Fjern</button></div>`).join('');
    const free = kids.filter((k) => !people.some((p) => p.kid_id === k.id || p.name === k.name));
    html += `<div class="ed-chips">${free.map((k) => `<button type="button" class="chip" data-act="addkid" data-id="${k.id}">＋ ${esc(k.name)}</button>`).join('')}<button type="button" class="add-btn wide" data-act="add">＋ Ny person</button></div>`;
    html += '<h3>Mål</h3>';
    const groups = people.map((p) => [p.id, p.name]).concat([[null, '👨‍👩‍👧‍👦 Familien']]);
    html += groups.map(([pid, name]) => {
      const list = goalsOf(pid);
      return `<div class="g-ed-goals"><b>${esc(name)}</b>${list.map((g) => { const pr = progress(g, pid ? person(pid) : null); return `<button type="button" class="chip" data-act="goal" data-id="${g.id}">${g.is_main ? '★ ' : ''}${KINDS[g.kind]?.emoji || '🎯'} ${goalTitle(g)}${KINDS[g.kind]?.check ? (pr.done ? ' <b>nået</b>' : '') : ` · ${val(g, g.target)} ${unit(g)} <b>${Math.round(pr.pct * 100)} %</b>`}</button>`; }).join('')}<button type="button" class="chip" data-act="newgoal" data-id="${pid || ''}">＋ Mål</button></div>`;
    }).join('');
    $('#goalsEditList').innerHTML = html;
  }
  async function updatePerson(id, patch, typed = false) {
    const p = person(id); if (!p) return;
    Object.assign(p, patch); render(); if (typed) softRender(); else renderEditor();
    const { error } = await sb().from('goals_people').update(patch).eq('id', id);
    if (error) { $('#goalsEditMsg').textContent = `Kunne ikke gemme: ${error.message}`; reload(); }
    else if ('user_id' in patch) reload(); // hent træningsdata for den nye kobling
  }
  $('#goalsEditList').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const { act, id } = b.dataset; const p = person(id);
    if (act === 'emoji') window.EmojiPicker.open(['🏃', '🏋️', '🚴', '🏊', '⚽', '🤸', '🧘', '💪', '🦸', '🐯', '🦊', '🐻', '🦄', '⭐', '🔥']).then((v) => { if (v) updatePerson(id, { emoji: v }); });
    else if (act === 'color') updatePerson(id, { color: b.dataset.c });
    else if (act === 'up' || act === 'down') {
      const i = people.indexOf(p); const j = act === 'up' ? i - 1 : i + 1; if (j < 0 || j >= people.length) return;
      [people[i], people[j]] = [people[j], people[i]]; people.forEach((x, n) => { x.position = n; }); render(); renderEditor();
      await Promise.all(people.map((x) => sb().from('goals_people').update({ position: x.position }).eq('id', x.id)));
    } else if (act === 'del') {
      if (!(await ask(`Fjern ${p.name} fra Goals? ${p.name}s mål slettes også. Træningsdata i appen bliver ikke rørt.`, 'Fjern'))) return;
      people = people.filter((x) => x.id !== id); goals = goals.filter((g) => g.person_id !== id); render(); renderEditor();
      const { error } = await sb().from('goals_people').delete().eq('id', id);
      if (error) { $('#goalsEditMsg').textContent = `Kunne ikke fjerne: ${error.message}`; reload(); }
    } else if (act === 'add' || act === 'addkid') {
      const k = act === 'addkid' ? kids.find((x) => x.id === id) : null;
      const row = { name: k ? k.name : 'Ny person', kid_id: k ? k.id : null, color: COLORS[people.length % COLORS.length], position: people.length };
      const { data, error } = await sb().from('goals_people').insert(row).select().single();
      if (error) { $('#goalsEditMsg').textContent = `Kunne ikke tilføje: ${error.message}`; return; }
      people.push(data); render(); renderEditor();
      if (!k) { const inp = $('#goalsEditList').querySelector(`.ed-in[data-id="${data.id}"]`); if (inp) { inp.focus(); inp.select(); } }
    } else if (act === 'goal') openGoal(goals.find((g) => g.id === id));
    else if (act === 'newgoal') openGoal(null, id || null);
  });
  $('#goalsEditList').addEventListener('change', (e) => {
    const i = e.target.closest('.ed-in'); const s = e.target.closest('.g-sel');
    if (i) { const v = i.value.trim(); if (v && person(i.dataset.id) && person(i.dataset.id).name !== v) updatePerson(i.dataset.id, { name: v }, true); }
    if (s) updatePerson(s.dataset.id, { [s.dataset.field]: s.value || null });
  });
  $('#goalsEditClose').addEventListener('click', () => { if (document.activeElement) document.activeElement.blur(); $('#goalsEdit').close(); });

  render();
  window.Auth.onReady(() => {
    load();
    sb().channel('dashboard-goals')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'goals_people' }, reload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'goals' }, reload)
      .subscribe((s) => { if (s === 'SUBSCRIBED' && loaded) load(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
    setInterval(load, 5 * 60 * 1000); // træningsdata kommer ikke via Realtime (personlige tabeller)
  });
})();
