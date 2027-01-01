// Opgaver og belønninger til børnene (Supabase-tabellerne chores_*), live via Realtime.
(() => {
  'use strict';
  const { $, esc } = window.Dash;
  const sb = () => window.sb;
  const DAYS = ['M', 'T', 'O', 'T', 'F', 'L', 'S']; // 1=man … 7=søn
  const DAY_NAMES = ['man', 'tir', 'ons', 'tor', 'fre', 'lør', 'søn'];
  const COLORS = ['#7fd0cf', '#f3b48f', '#b9d27a', '#e6a4c8', '#a9b4e8', '#d3b899']; // til personer uden for familien (familiens farver: People i theme.js)
  const colorOf = (k) => window.People.color(k.name, k.color);

  let kids = []; let tasks = []; let rewards = []; let done = []; let balance = {};
  let history = [];
  let customBadges = []; // egne badges (chores_badges)
  let fgoal = null; // aktivt fælles familiemål (chores_family_goals) // afkrydsninger før i dag (til streaks og badges)
  const STREAK_EVERY = 7; const STREAK_BONUS = 5; // bonusstjerner for hver 7. dag i træk
  const BONUS_TITLE = 'Bonus'; const STREAK_TITLE = 'Streak-bonus'; const MORNING_TITLE = 'Morgen-checkliste';
  const SOUND_KEY = 'bronimo.chores.sound';
  let me = null;
  let status = 'Henter opgaver…';

  const todayStr = () => new Date().toLocaleDateString('sv-SE');
  const isoDow = () => ((new Date().getDay() + 6) % 7) + 1;
  // Uden kid_id gælder en opgave/belønning alle børn. Voksne får kun det, der er sat direkte på dem.
  const forKid = (row, kid) => (row.kid_id ? row.kid_id === kid.id : !kid.adult);
  const todaysTasks = (kid) => tasks.filter((t) => t.active && forKid(t, kid) && (!t.weekdays || !t.weekdays.length || t.weekdays.includes(isoDow())));
  const isDone = (t, kid) => done.some((d) => d.task_id === t.id && d.kid_id === kid.id);
  const starsOf = (kid) => balance[kid.id] || 0;
  const kidRewards = (kid) => rewards.filter((r) => r.active && forKid(r, kid)).sort((a, b) => a.cost - b.cost);
  function nextReward(kid) {
    const rs = kidRewards(kid); const s = starsOf(kid);
    return rs.find((r) => r.cost > s) || rs[rs.length - 1] || null;
  }

  // Sparemål: barnets valgte belønning, ellers den næste de ikke har råd til
  function goalOf(kid) {
    const g = kid.goal_reward_id && rewards.find((r) => r.id === kid.goal_reward_id && r.active && forKid(r, kid));
    return g || nextReward(kid);
  }

  /* ---------- Streaks og badges (regnes ud fra chores_done) ---------- */
  const addDays = (day, n) => { const d = new Date(`${day}T12:00:00`); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv-SE'); };
  const dowOf = (day) => ((new Date(`${day}T12:00:00`).getDay() + 6) % 7) + 1;
  const localDay = (ts) => new Date(ts).toLocaleDateString('sv-SE');
  const isInternal = (t) => !t.active && (t.title === BONUS_TITLE || t.title === STREAK_TITLE || t.title === MORNING_TITLE);

  function statsOf(kid) {
    const today = todayStr();
    const rows = history.filter((d) => d.kid_id === kid.id).concat(done.filter((d) => d.kid_id === kid.id));
    const byDay = new Map();
    rows.forEach((d) => { if (!byDay.has(d.day)) byDay.set(d.day, new Set()); byDay.get(d.day).add(d.task_id); });
    let start = kid.created_at ? localDay(kid.created_at) : today;
    rows.forEach((d) => { if (d.day < start) start = d.day; });
    const status = (day) => {
      const dow = dowOf(day);
      const sched = tasks.filter((t) => t.active && forKid(t, kid) && (!t.weekdays || !t.weekdays.length || t.weekdays.includes(dow)) && (!t.created_at || localDay(t.created_at) <= day));
      if (!sched.length) return 'skip';
      const got = byDay.get(day);
      return got && sched.every((t) => got.has(t.id)) ? 'ok' : 'miss';
    };
    // Nuværende streak: i dag tæller med, når alt er klaret, men bryder ikke streaken før dagen er omme
    let streak = status(today) === 'ok' ? 1 : 0;
    for (let d = addDays(today, -1); d >= start; d = addDays(d, -1)) {
      const st = status(d); if (st === 'miss') break; if (st === 'ok') streak++;
    }
    let best = 0; let run = 0; let okDays = 0;
    for (let d = start; d <= today; d = addDays(d, 1)) {
      const st = status(d);
      if (st === 'ok') { okDays++; best = Math.max(best, ++run); } else if (st === 'miss' && d < today) run = 0;
    }
    const perTask = {}; let morning = 0; let early = 0; let evening = 0; let earned = 0;
    const perDay = {}; const trainDays = new Set(); const trainWeeks = {};
    rows.forEach((d) => {
      earned += Number(d.stars) || 0;
      const t = tasks.find((x) => x.id === d.task_id);
      if (t && isInternal(t)) return; // bonusstjerner tæller kun med i "optjent"
      perTask[d.task_id] = (perTask[d.task_id] || 0) + 1;
      perDay[d.day] = (perDay[d.day] || 0) + 1;
      if (d.created_at) {
        const h = new Date(d.created_at).getHours();
        if (h < 8) morning++; if (h < 7) early++; if (h >= 19) evening++;
      }
      if (t && TRAIN_RE.test(t.title)) {
        trainDays.add(d.day);
        const wk = addDays(d.day, 1 - dowOf(d.day)); trainWeeks[wk] = (trainWeeks[wk] || 0) + 1;
      }
    });
    const days = Object.keys(perDay).sort();
    const weekendDays = days.filter((d) => dowOf(d) >= 6).length;
    const mondays = days.filter((d) => dowOf(d) === 1).length;
    const maxDay = Math.max(0, ...Object.values(perDay));
    const kinds = Object.keys(perTask).length;
    let trainBest = 0; let tr = 0; let prev = null;
    [...trainDays].sort().forEach((d) => { tr = prev && addDays(prev, 1) === d ? tr + 1 : 1; trainBest = Math.max(trainBest, tr); prev = d; });
    const trainTotal = [...trainDays].length;
    const trainWeekMax = Math.max(0, ...Object.values(trainWeeks));
    const trainFullWeeks = Object.values(trainWeeks).filter((n) => n >= 3).length;
    const hasTraining = tasks.some((t) => !isInternal(t) && forKid(t, kid) && TRAIN_RE.test(t.title));
    return { streak, best, perTask, morning, early, evening, earned, total: days.reduce((a, d) => a + perDay[d], 0), okDays, activeDays: days.length,
      weekendDays, mondays, maxDay, kinds, hasTraining, trainTotal, trainBest, trainWeekMax, trainFullWeeks };
  }

  const TIERS = [[10, 'bronze'], [25, 'silver'], [50, 'gold'], [100, 'diamond']];
  // Opgaver, der tæller som træning (titlen afgør det)
  const TRAIN_RE = /træn|løb|gym|motion|yoga|cykl|svøm|fitness|crossfit|styrke|gå ?tur|padel|pilates|spinning|sport/i;
  function badgesOf(kid, st = statsOf(kid)) {
    const list = [];
    const add = (key, emoji, title, have, need, tier = '') => list.push({ key, emoji, title, have: Math.min(have, need), need, got: have >= need, tier });
    add('first', '⭐', 'Første opgave', st.total, 1);
    [[3, '🔥', '3 dage i træk', 'bronze'], [7, '🏆', 'En hel uge i træk', 'silver'], [14, '🚀', '14 dage i træk', 'gold'], [30, '👑', 'Månedsmester', 'diamond']]
      .forEach(([n, e, t, tier]) => add(`streak${n}`, e, t, st.best, n, tier));
    [[60, '🌋', '60 dage i træk', 'diamond'], [100, '🦸', '100 dage i træk', 'diamond']].forEach(([n, e, t, tier]) => { if (st.best >= 30) add(`streak${n}`, e, t, st.best, n, tier); });
    add('morning', '🌅', 'Morgenhelt: 10 opgaver før kl. 8', st.morning, 10, 'gold');
    add('early', '🐦', 'Tidlig fugl: 5 opgaver før kl. 7', st.early, 5, 'silver');
    add('evening', '🌙', 'Aftenhelt: 10 opgaver efter kl. 19', st.evening, 10, 'silver');
    add('weekend', '🏖️', 'Weekendkriger: opgaver på 10 weekenddage', st.weekendDays, 10, 'gold');
    add('monday', '💪', 'Mandagshelt: 5 mandage', st.mondays, 5, 'bronze');
    add('busy', '⚡', 'Lynet: 5 opgaver på én dag', st.maxDay, 5, 'silver');
    add('allround', '🌈', 'Alsidig: 5 forskellige opgaver', st.kinds, 5, 'bronze');
    [[10, '✅', 'Fuldt hus: alt klaret 10 dage', 'bronze'], [50, '🏅', 'Fuldt hus: alt klaret 50 dage', 'gold']]
      .forEach(([n, e, t, tier]) => add(`okdays${n}`, e, t, st.okDays, n, tier));
    [[30, '📅', 'Flittig: aktiv 30 dage', 'silver'], [100, '🗓️', 'Trofast: aktiv 100 dage', 'diamond']]
      .forEach(([n, e, t, tier]) => add(`active${n}`, e, t, st.activeDays, n, tier));
    [[100, '💯', 'Stjernesamler: 100 ⭐ optjent', 'silver'], [250, '🌠', 'Stjerneregn: 250 ⭐ optjent', 'gold'], [500, '💎', 'Stjernekonge: 500 ⭐ optjent', 'diamond'], [1000, '🪐', 'Galakse: 1000 ⭐ optjent', 'diamond']]
      .forEach(([n, e, t, tier]) => add(`earned${n}`, e, t, st.earned, n, tier));
    const fp = familyProgress();
    if (fp) add('team', '🤝', 'Holdspiller: 25 ⭐ til familiemålet', fp.per[kid.id] || 0, 25, 'silver');
    const KIND_VAL = { stars: st.earned, streak: st.best, days: st.activeDays, training: st.trainTotal, weekend: st.weekendDays };
    customBadges.filter((b) => b.active && (!b.kid_id || b.kid_id === kid.id)).forEach((b) => {
      if (b.kind === 'task' && !b.task_id) return;
      const have = b.kind === 'task' ? (st.perTask[b.task_id] || 0) : (KIND_VAL[b.kind] || 0);
      add(`custom${b.id}-${b.need}`, b.emoji, b.title, have, b.need, 'custom');
    });
    if (st.hasTraining) {
      add('train1', '👟', 'Første træning', st.trainTotal, 1, 'bronze');
      [[10, '🏋️', '10 træninger', 'bronze'], [25, '🥈', '25 træninger', 'silver'], [50, '🥇', '50 træninger', 'gold'], [100, '🏆', '100 træninger', 'diamond']]
        .forEach(([n, e, t, tier]) => add(`trainN${n}`, e, t, st.trainTotal, n, tier));
      add('trainweek', '💪', 'Træningsuge: 3 træninger på én uge', st.trainWeekMax, 3, 'silver');
      add('trainweeks', '📈', 'Vane: 4 uger med 3+ træninger', st.trainFullWeeks, 4, 'gold');
      add('trainstreak', '🔥', 'Træning 3 dage i træk', st.trainBest, 3, 'silver');
      add('trainstreak7', '🦾', 'Træning 7 dage i træk', st.trainBest, 7, 'diamond');
    }
    tasks.filter((t) => !isInternal(t) && forKid(t, kid)).forEach((t) => {
      const n = st.perTask[t.id] || 0;
      const i = TIERS.findIndex(([need]) => n < need);
      const reached = i === -1 ? TIERS.length : i;
      if (reached > 0) add(`task${t.id}-${TIERS[reached - 1][0]}`, t.emoji, `${TIERS[reached - 1][0]} × ${t.title}`, n, TIERS[reached - 1][0], TIERS[reached - 1][1]);
      if (reached < TIERS.length && (reached > 0 || n > 0)) add(`task${t.id}-${TIERS[reached][0]}`, t.emoji, `${TIERS[reached][0]} × ${t.title}`, n, TIERS[reached][0], TIERS[reached][1]);
    });
    return list;
  }

  /* ---------- Fælles familiemål: alle stjerner optjent siden målet startede ---------- */
  function familyProgress() {
    if (!fgoal) return null;
    const since = new Date(fgoal.started_at).getTime();
    const per = {}; let total = 0;
    history.concat(done).forEach((d) => {
      if (!d.created_at || new Date(d.created_at).getTime() < since) return;
      const n = Number(d.stars) || 0; per[d.kid_id] = (per[d.kid_id] || 0) + n; total += n;
    });
    return { per, total, target: fgoal.target, ready: total >= fgoal.target };
  }
  function familyBar(fp, cls) {
    let acc = 0;
    return `<div class="${cls}">${kids.map((k) => {
      const v = fp.per[k.id] || 0; if (!v || acc >= fp.target) return '';
      const w = Math.min(v, fp.target - acc); acc += w;
      return `<i style="width:${(w / fp.target * 100).toFixed(2)}%;background:${esc(colorOf(k))}" title="${esc(k.name)}: ${v} ⭐"></i>`;
    }).join('')}</div>`;
  }
  async function loadFamilyGoal() {
    const { data, error } = await sb().from('chores_family_goals').select('*').order('started_at', { ascending: false }).limit(1);
    if (error) { console.warn('Familiemål:', error.message); return; }
    fgoal = data && data[0] ? data[0] : null;
    render(); softRender();
  }

  async function loadBadges() {
    const { data, error } = await sb().from('chores_badges').select('*').order('position');
    if (error) { console.warn('Badges:', error.message); return; }
    customBadges = data; render(); if (editTab === 'badges') softRender();
  }

  async function loadHistory() {
    const day = todayStr(); let all = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb().from('chores_done').select('task_id,kid_id,day,stars,created_at').lt('day', day).order('day').order('id').range(from, from + 999);
      if (error) { console.warn('Opgavehistorik:', error.message); return; }
      all = all.concat(data); if (data.length < 1000) break;
    }
    history = all; render();
  }

  async function loadAll() {
    window.Dash.cardStatus('chores', 'loading');
    const day = todayStr();
    const [k, t, r, d, b] = await Promise.all([
      sb().from('chores_kids').select('*').order('position'),
      sb().from('chores_tasks').select('*').order('position'),
      sb().from('chores_rewards').select('*').order('position'),
      sb().from('chores_done').select('id,task_id,kid_id,day,stars,created_at').eq('day', day),
      sb().from('chores_balance').select('*'),
    ]);
    const err = [k, t, r, d, b].find((x) => x.error);
    if (err) {
      if (!kids.length) status = 'Kunne ikke hente opgaver.';
      window.Dash.cardStatus('chores', 'error', 'Opgaverne svarer ikke', loadAll); render(); return;
    }
    window.Dash.cardStatus('chores', 'ok');
    kids = k.data; tasks = t.data; rewards = r.data; done = d.data;
    loadBadges();
    balance = Object.fromEntries(b.data.map((x) => [x.kid_id, Number(x.stars) || 0]));
    status = kids.length ? '' : 'Ingen børn endnu. Tryk på Rediger for at tilføje.';
    render();
    softRender();
  }
  let reloadTimer = null;
  const reload = () => { clearTimeout(reloadTimer); reloadTimer = setTimeout(loadAll, 250); };

  /* ---------- Hjem: kompakt oversigt ---------- */
  function renderMini() {
    const el = $('#choresMini');
    if (status) { el.innerHTML = `<div class="cal-empty">${esc(status)}</div>`; return; }
    const fp = familyProgress();
    const fam = fp && !fgoal.done_at ? `<div class="cm-family${fp.ready ? ' ready' : ''}"><span>👨‍👩‍👧‍👦 ${esc(fgoal.emoji)} ${esc(fgoal.title)}</span>${familyBar(fp, 'fam-bar small')}<span class="cm-fam-num">${Math.min(fp.total, fp.target)}/${fp.target}</span></div>` : '';
    // Familiemålet står i overskriftslinjen ved siden af "Dagens opgaver" for at spare højde
    let famEl = document.getElementById('choresFam');
    if (!famEl) {
      const head = el.closest('.card') && el.closest('.card').querySelector('.card-head');
      if (head) { famEl = document.createElement('div'); famEl.id = 'choresFam'; famEl.className = 'cm-fam-head'; head.querySelector('h2').after(famEl); }
    }
    if (famEl) famEl.innerHTML = fam;
    el.innerHTML = (famEl ? '' : fam) + kids.filter((k) => !k.adult || todaysTasks(k).length).map((kid) => {
      const ts = todaysTasks(kid);
      const n = ts.filter((t) => isDone(t, kid)).length;
      const st = statsOf(kid); const g = goalOf(kid); const s = starsOf(kid);
      const pct = g ? Math.min(100, Math.round((s / g.cost) * 100)) : 0;
      return `<div class="cm-kid" data-kid="${esc(kid.id)}" style="--c:${esc(colorOf(kid))}">
        <div class="cm-name"><span>${esc(kid.emoji)} ${esc(kid.name)}</span>${flame(st.streak, 'cm-flame')}<span class="cm-stars">⭐ <b>${s}</b></span>${g ? `<div class="cm-goal${s >= g.cost ? ' ready' : ''}"><div class="cm-bar"><i style="width:${pct}%"></i></div><span>${esc(g.emoji)} ${Math.min(s, g.cost)}/${g.cost}</span></div>` : '<span class="cm-goal"></span>'}<span class="cm-count">${n}/${ts.length}</span></div>
        <div class="cm-tasks">${ts.map((t) => `<button class="cm-task${isDone(t, kid) ? ' done' : ''}" data-task="${esc(t.id)}" data-kid="${esc(kid.id)}" title="${esc(t.title)}"><span class="cm-emoji">${esc(t.emoji)}</span><span>${esc(t.title)}</span></button>`).join('') || '<span class="cal-empty">Fri i dag 🎉</span>'}</div>
      </div>`;
    }).join('');
  }

  // Dagens opgaver på Hjem: indholdets naturlige højde + ca. 1 cm, så personkortene kan strække sig og fylde kortet ud
  function fitMini() {
    const el = $('#choresMini'); if (!el) return;
    const scale = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--scale')) || 1;
    el.style.minHeight = '0px';
    el.querySelectorAll('.cm-kid').forEach((k) => { k.style.flexGrow = '0'; });
    const gap = parseFloat(getComputedStyle(el).rowGap) || 0;
    const kidsH = [...el.children].reduce((a, c) => a + c.getBoundingClientRect().height, 0) + gap * Math.max(0, el.children.length - 1);
    el.querySelectorAll('.cm-kid').forEach((k) => { k.style.flexGrow = ''; });
    el.style.minHeight = `${Math.ceil(kidsH + 43 * scale)}px`;
  }
  let fitTimer = null;
  window.addEventListener('resize', () => { clearTimeout(fitTimer); fitTimer = setTimeout(fitMini, 150); });

  // Flammen vokser med antal dage i træk
  function flame(n, cls) {
    if (!n) return '';
    const size = 1 + Math.min(n, 30) / 30 * 0.9;
    return `<span class="${cls}${n >= STREAK_EVERY ? ' hot' : ''}" style="--fs:${size.toFixed(2)}" title="${n} ${n === 1 ? 'dag' : 'dage'} i træk med alle opgaver"><span class="fl">🔥</span><b>${n}</b></span>`;
  }

  /* ---------- Fanen Opgaver ---------- */
  function renderTab() {
    const el = $('#chores');
    if (status) { el.innerHTML = `<div class="cal-empty">${esc(status)}</div>`; return; }
    el.style.setProperty('--cols', kids.length || 1);
    const fp = familyProgress();
    let fam = '';
    if (fp && !fgoal.done_at) {
      fam = `<section class="ch-family${fp.ready ? ' ready' : ''}">
        <div class="chf-head"><span class="chf-title">👨‍👩‍👧‍👦 Familiemål: ${esc(fgoal.emoji)} ${esc(fgoal.title)}</span>
          <span class="chf-num"><b>${Math.min(fp.total, fp.target)} af ${fp.target} ⭐</b>${fp.ready ? '' : ` · ${fp.target - fp.total} mangler`}</span>
          ${fp.ready ? '<button type="button" class="add-btn chf-go" data-family-done>🎉 Vi klarede det!</button>' : ''}</div>
        ${familyBar(fp, 'fam-bar')}
        <div class="chf-legend">${kids.map((k) => `<span><i style="background:${esc(colorOf(k))}"></i>${esc(k.name)} ${fp.per[k.id] || 0}</span>`).join('')}</div>
      </section>`;
    } else if (fgoal && fgoal.done_at) {
      fam = `<section class="ch-family done"><div class="chf-head"><span class="chf-title">👨‍👩‍👧‍👦 ${esc(fgoal.emoji)} ${esc(fgoal.title)} er klaret! Vælg et nyt familiemål under ✏️ Rediger.</span></div></section>`;
    }
    el.innerHTML = fam + kids.map((kid) => {
      const s = starsOf(kid);
      const ts = todaysTasks(kid);
      const nr = goalOf(kid); const st = statsOf(kid);
      const chosen = nr && kid.goal_reward_id === nr.id;
      const pct = nr ? Math.min(100, Math.round((s / nr.cost) * 100)) : 0;
      const goal = nr ? (s >= nr.cost ? `Klar til ${esc(nr.emoji)} ${esc(nr.title)}!` : `<b>${s} af ${nr.cost} ⭐</b> · ${esc(nr.emoji)} ${esc(nr.title)}`) : 'Ingen belønninger endnu';
      const toNext = st.streak % STREAK_EVERY;
      const streakTxt = st.streak
        ? `${st.streak} ${st.streak === 1 ? 'dag' : 'dage'} i træk · ${toNext === 0 && allDoneToday(kid) ? `+${STREAK_BONUS} ⭐ bonus i dag!` : `${STREAK_EVERY - toNext} ${STREAK_EVERY - toNext === 1 ? 'dag' : 'dage'} til +${STREAK_BONUS} ⭐ bonus`}`
        : `Klar alle opgaver i dag og start en streak · +${STREAK_BONUS} ⭐ for ${STREAK_EVERY} dage i træk`;
      const badges = badgesOf(kid, st);
      const got = badges.filter((b) => b.got);
      const next = badges.filter((b) => !b.got).sort((a, b) => b.have / b.need - a.have / a.need).slice(0, 3);
      return `<section class="ch-kid" data-person="${esc(kid.id)}" style="--c:${esc(colorOf(kid))}">
        <header class="ch-head">
          <div class="ch-name">${esc(kid.emoji)} ${esc(kid.name)}</div>
          <div class="ch-stars${(glowUntil[kid.id] || 0) > Date.now() ? ' bump' : ''}" data-kid="${esc(kid.id)}">⭐ <b>${s}</b></div>
        </header>
        <div class="ch-streak${st.streak ? '' : ' cold'}">${flame(st.streak, 'ch-flame') || '<span class="ch-flame cold"><span class="fl">🔥</span></span>'}<span>${streakTxt}</span></div>
        <button type="button" class="ch-goal${nr && s >= nr.cost ? ' ready' : ''}" data-goal="${esc(kid.id)}">
          <span class="ch-goal-top"><span>${chosen ? '🎯 Sparemål' : '🎯 Næste belønning'}</span><span class="ch-goal-pick">Skift mål</span></span>
          <div class="ch-bar"><i style="width:${pct}%"></i></div><span>${goal}</span></button>
        <div class="ch-sub">I dag · ${ts.filter((t) => isDone(t, kid)).length} af ${ts.length}</div>
        ${ts.length && ts.every((t) => isDone(t, kid)) ? '<div class="ch-alldone">🎉 Alle opgaver klaret i dag. Godt gået!</div>' : ''}
        <div class="ch-tasks">${ts.map((t) => {
          const d = isDone(t, kid);
          return `<button class="ch-task${d ? ' done' : ''}" data-task="${esc(t.id)}" data-kid="${esc(kid.id)}">
            <span class="ch-emoji">${esc(t.emoji)}</span><span class="ch-title">${esc(t.title)}</span>
            <span class="ch-pts">${d ? '✓' : `+${t.stars} ⭐`}</span></button>`;
        }).join('') || '<div class="cal-empty">Ingen opgaver i dag 🎉</div>'}</div>
        <div class="ch-sub">Belønninger</div>
        <div class="ch-rewards">${kidRewards(kid).map((r) => `<button class="ch-reward${s >= r.cost ? ' ready' : ''}" data-reward="${esc(r.id)}" data-kid="${esc(kid.id)}" ${s >= r.cost ? '' : 'disabled'}>
            <span class="ch-emoji">${esc(r.emoji)}</span><span class="ch-title">${esc(r.title)}${kid.goal_reward_id === r.id ? ' 🎯' : ''}</span><span class="ch-pts">${r.cost} ⭐</span></button>`).join('') || '<div class="cal-empty">Tilføj belønninger under Rediger.</div>'}</div>
        <div class="ch-sub">Badges · ${got.length}</div>
        <div class="ch-badges">${got.map((b) => `<span class="badge ${b.tier}" title="${esc(b.title)}"><span class="bd-emoji">${esc(b.emoji)}</span><span class="bd-title">${esc(b.title)}</span></span>`).join('')}${
          next.map((b) => `<span class="badge locked" title="${esc(b.title)}"><span class="bd-emoji">${esc(b.emoji)}</span><span class="bd-title">${esc(b.title)}</span><span class="bd-prog"><i style="width:${Math.round(b.have / b.need * 100)}%"></i></span><span class="bd-num">${b.have}/${b.need}</span></span>`).join('')}</div>
      </section>`;
    }).join('');
  }

  function render() { renderMini(); renderTab(); renderMorning(); requestAnimationFrame(fitMini); }

  /* ---------- Handlinger ---------- */
  const busy = new Set();
  async function toggle(taskId, kidId, srcEl) {
    const key = `${taskId}|${kidId}`;
    if (busy.has(key)) return; busy.add(key);
    const t = tasks.find((x) => x.id === taskId);
    const kid = kids.find((x) => x.id === kidId);
    const existing = done.find((d) => d.task_id === taskId && d.kid_id === kidId);
    const before = kid ? new Set(badgesOf(kid).filter((b) => b.got).map((b) => b.key)) : new Set();
    const wasAll = kid ? allDoneToday(kid) : false;
    try {
      if (existing) {
        done = done.filter((d) => d !== existing); balance[kidId] = (balance[kidId] || 0) - existing.stars; render();
        const { error } = await sb().from('chores_done').delete().eq('id', existing.id);
        if (error) throw error;
        if (wasAll && kid && !allDoneToday(kid)) await removeStreakBonus(kid);
      } else {
        const row = { task_id: taskId, kid_id: kidId, day: todayStr(), stars: t ? t.stars : 1, created_by: me && me.displayName };
        done.push({ ...row, id: 'tmp', created_at: new Date().toISOString() }); balance[kidId] = (balance[kidId] || 0) + row.stars; render();
        celebrate(kidId, row.stars);
        if (kid) {
          const msgs = [];
          let party = false;
          if (!wasAll && allDoneToday(kid)) {
            const n = statsOf(kid).streak;
            party = true;
            msgs.push(n > 1 ? `🎉 Alle opgaver klaret! 🔥 ${n} dage i træk` : '🎉 Alle opgaver klaret i dag!');
            if (n > 0 && n % STREAK_EVERY === 0 && await addStreakBonus(kid)) msgs.push(`🔥 ${n} dage i træk: +${STREAK_BONUS} ⭐ bonus!`);
          }
          badgesOf(kid).filter((b) => b.got && !before.has(b.key)).forEach((b) => msgs.push(`🏅 Ny badge: ${b.emoji} ${b.title}`));
          if (msgs.length) { confetti(colorOf(kid)); toast(kid, msgs); } else if (party) confetti(colorOf(kid));
        }
        const { data, error } = await sb().from('chores_done').insert(row).select('id').single();
        if (error) throw error;
        const d = done.find((x) => x.id === 'tmp' && x.task_id === taskId && x.kid_id === kidId); if (d) d.id = data.id;
      }
    } catch (e) {
      console.warn('Opgaver:', e.message); reload();
    } finally { busy.delete(key); }
  }

  // Fejring: stjernen ved pointtallet lyser op og vokser
  const glowUntil = {};
  function glowStars(kidId, stars) {
    glowUntil[kidId] = Date.now() + 1600;
    document.querySelectorAll(`.ch-stars[data-kid="${CSS.escape(kidId)}"], .cm-kid[data-kid="${CSS.escape(kidId)}"] .cm-stars`).forEach((el) => {
      el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump');
      if (el.classList.contains('ch-stars')) {
        const plus = document.createElement('span');
        plus.className = 'star-plus'; plus.textContent = `+${stars}`;
        el.appendChild(plus); setTimeout(() => plus.remove(), 1500);
      }
    });
  }
  function celebrate(kidId, stars) { glowStars(kidId, stars); }
  const allDoneToday = (kid) => { const ts = todaysTasks(kid); return ts.length > 0 && ts.every((t) => isDone(t, kid)); };

  // Bonusstjerner for hver 7. dag i træk gemmes som afkrydsning af en skjult opgave
  async function internalTask(title, emoji) {
    let t = tasks.find((x) => x.title === title && !x.active);
    if (t) return t;
    const { data, error } = await sb().from('chores_tasks').insert({ title, emoji, stars: 1, active: false, position: 999 }).select().single();
    if (error) { console.warn('Opgaver:', error.message); return null; }
    tasks.push(data); return data;
  }
  async function addStreakBonus(kid) {
    const t = await internalTask(STREAK_TITLE, '🔥'); if (!t) return false;
    if (done.some((d) => d.task_id === t.id && d.kid_id === kid.id)) return false;
    const row = { task_id: t.id, kid_id: kid.id, day: todayStr(), stars: STREAK_BONUS, created_by: 'Streak' };
    done.push({ ...row, id: 'tmp-bonus' }); balance[kid.id] = starsOf(kid) + STREAK_BONUS; render();
    const { data, error } = await sb().from('chores_done').insert(row).select('id').single();
    if (error) { reload(); return false; }
    const d = done.find((x) => x.id === 'tmp-bonus' && x.kid_id === kid.id); if (d) d.id = data.id;
    setTimeout(() => glowStars(kid.id, STREAK_BONUS), 900);
    return true;
  }
  async function removeStreakBonus(kid) {
    const t = tasks.find((x) => x.title === STREAK_TITLE && !x.active); if (!t) return;
    const ex = done.find((d) => d.task_id === t.id && d.kid_id === kid.id); if (!ex) return;
    done = done.filter((d) => d !== ex); balance[kid.id] = starsOf(kid) - ex.stars; render();
    await sb().from('chores_done').delete().eq('task_id', t.id).eq('kid_id', kid.id).eq('day', todayStr());
  }

  /* ---------- Konfetti, lyd og besked ---------- */
  const soundOn = () => localStorage.getItem(SOUND_KEY) !== 'off';
  function confetti(color) {
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const c = document.createElement('canvas'); c.className = 'confetti';
    const dpr = Math.min(2, devicePixelRatio || 1);
    c.width = innerWidth * dpr; c.height = innerHeight * dpr;
    document.body.appendChild(c);
    const ctx = c.getContext('2d'); ctx.scale(dpr, dpr);
    const cols = [window.People.resolve(color) || '#86b9f6', '#ffd97a', '#90d083', '#f48fae', '#86b9f6', '#f8b487', '#c79df0'];
    const N = reduce ? 60 : 220; const W = innerWidth; const H = innerHeight;
    const ps = Array.from({ length: N }, (_, i) => {
      const left = i % 2 === 0;
      return { x: left ? -10 : W + 10, y: H * (0.55 + Math.random() * 0.3), vx: (left ? 1 : -1) * (6 + Math.random() * 12), vy: -(12 + Math.random() * 16),
        w: 8 + Math.random() * 10, h: 5 + Math.random() * 7, r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4, col: cols[i % cols.length], star: Math.random() < 0.18 };
    });
    const t0 = performance.now(); const DUR = reduce ? 1500 : 3600;
    (function frame(now) {
      const el = now - t0; ctx.clearRect(0, 0, W, H);
      ctx.globalAlpha = el > DUR - 700 ? Math.max(0, (DUR - el) / 700) : 1;
      ps.forEach((p) => {
        p.vy += 0.45; p.vx *= 0.985; p.vy *= 0.985; p.x += p.vx; p.y += p.vy; p.r += p.vr;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillStyle = p.col;
        if (p.star) { ctx.font = `${p.w * 2}px sans-serif`; ctx.fillText('⭐', -p.w, p.w); } else ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.r * 2)) + 1);
        ctx.restore();
      });
      if (el < DUR) requestAnimationFrame(frame); else c.remove();
    })(t0);
    if (soundOn()) fanfare();
  }
  let audio = null;
  function fanfare() {
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      if (audio.state === 'suspended') audio.resume();
      const t = audio.currentTime;
      [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => {
        const o = audio.createOscillator(); const g = audio.createGain();
        o.type = 'triangle'; o.frequency.value = f;
        const s = t + i * 0.09; const len = i === 4 ? 0.7 : 0.22;
        g.gain.setValueAtTime(0, s); g.gain.linearRampToValueAtTime(0.16, s + 0.02); g.gain.exponentialRampToValueAtTime(0.001, s + len);
        o.connect(g).connect(audio.destination); o.start(s); o.stop(s + len + 0.05);
      });
    } catch { /* ingen lyd */ }
  }
  let toastTimer = null;
  function toast(kid, lines) {
    let el = document.getElementById('choresToast');
    if (!el) { el = document.createElement('div'); el.id = 'choresToast'; el.className = 'chores-toast'; document.body.appendChild(el); }
    el.style.setProperty('--c', colorOf(kid));
    el.innerHTML = `<div class="ct-name">${esc(kid.emoji)} ${esc(kid.name)}</div>${lines.map((l) => `<div>${esc(l)}</div>`).join('')}`;
    el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 4500);
    el.onclick = () => el.classList.remove('show');
  }

  /* ---------- Morgen-checkliste (Hjem, tabellerne morning_*) ----------
     Afkrydsninger gemmes pr. dag, så listen er tom igen hver morgen. Klarer et barn hele listen inden tidsfristen,
     gives stjerner som afkrydsning af en skjult opgave (ligesom streak-bonus), så de tæller med i saldo og familiemål. */
  let mItems = []; let mDone = []; let mCfg = { id: 1, deadline: '07:45:00', stars: 3 };
  let mReady = false; let mStatus = 'Henter morgenlisten…';
  const mBusy = new Set();
  const mToday = (kid) => mItems.filter((i) => i.active && forKid(i, kid) && (!i.weekdays || !i.weekdays.length || i.weekdays.includes(isoDow())));
  const mIsDone = (i, kid) => mDone.some((d) => d.item_id === i.id && d.kid_id === kid.id);
  const mAllDone = (kid) => { const is = mToday(kid); return is.length > 0 && is.every((i) => mIsDone(i, kid)); };
  const hhmm = (t) => (t ? t.slice(0, 5).replace(':', '.') : '');
  function mDeadline() {
    if (!mCfg.deadline) return null;
    const [h, m] = mCfg.deadline.split(':').map(Number);
    const d = new Date(); d.setHours(h, m, 0, 0); return d;
  }
  const mBonusTask = () => tasks.find((t) => t.title === MORNING_TITLE && !t.active);
  const mBonusRow = (kid) => { const t = mBonusTask(); return t ? done.find((d) => d.task_id === t.id && d.kid_id === kid.id) : null; };

  let mShown = '';
  function renderMorning() {
    const el = document.getElementById('morning'); if (!el) return;
    // Om eftermiddagen, og på dage uden morgenliste, viser kortet i stedet dagen i morgen (imorgen.js)
    const hasList = kids.some((k) => mToday(k).length);
    if (window.IMorgen && mReady && mItems.some((i) => i.active) && window.IMorgen.active(hasList)) {
      const html = window.IMorgen.html(hasList);
      if (html !== mShown) { mShown = html; el.innerHTML = html; }
      return;
    }
    mShown = '';
    const dl = mDeadline();
    let when = '';
    if (dl && mReady) {
      const left = Math.ceil((dl - new Date()) / 60000);
      when = left > 0
        ? `<span class="mo-dl${left <= 15 ? ' soon' : ''}">⏰ Inden ${hhmm(mCfg.deadline)} · ${left >= 60 ? `${Math.floor(left / 60)} t ${left % 60} min` : `${left} min`}</span>`
        : `<span class="mo-dl over">⏰ ${hhmm(mCfg.deadline)} er gået</span>`;
    }
    const list = kids.filter((k) => mToday(k).length);
    let body;
    if (mStatus) body = `<div class="cal-empty">${esc(mStatus)}</div>`;
    else if (!list.length) body = `<div class="cal-empty">${mItems.some((i) => i.active) ? 'Ingen morgenliste i dag 🎉' : 'Tilføj punkter under ⭐ Opgaver → ✏️ Rediger → Morgen.'}</div>`;
    else {
      body = `<div class="mo-kids">${list.map((kid) => {
        const is = mToday(kid); const n = is.filter((i) => mIsDone(i, kid)).length;
        const bonus = mBonusRow(kid);
        const tag = n === is.length
          ? `<span class="mo-tag ok">✓ ${bonus ? `+${bonus.stars} ⭐` : 'Klaret'}</span>`
          : `<span class="mo-count">${n}/${is.length}</span>${mCfg.stars > 0 && (!dl || new Date() <= dl) ? `<span class="mo-tag">+${mCfg.stars} ⭐</span>` : ''}`;
        return `<div class="mo-kid${n === is.length ? ' all' : ''}" style="--c:${esc(colorOf(kid))}">
          <div class="mo-name"><span>${esc(kid.emoji)} ${esc(kid.name)}</span>${tag}</div>
          <div class="mo-items">${is.map((i) => `<button type="button" class="mo-item${mIsDone(i, kid) ? ' done' : ''}" data-mitem="${esc(i.id)}" data-kid="${esc(kid.id)}"><span class="mo-check"></span><span class="mo-emoji">${esc(i.emoji)}</span><span class="mo-text">${esc(i.title)}</span></button>`).join('')}</div>
        </div>`;
      }).join('')}</div>`;
    }
    el.innerHTML = `<div class="energy-title mo-title"><span>🌅 Morgen-checkliste</span>${when}</div>${body}`;
  }

  async function loadMorning() {
    const [i, d, c] = await Promise.all([
      sb().from('morning_items').select('*').order('position').order('created_at'),
      sb().from('morning_done').select('id,item_id,kid_id,day,created_at').eq('day', todayStr()),
      sb().from('morning_settings').select('*').eq('id', 1).maybeSingle(),
    ]);
    const err = [i, d, c].find((x) => x.error);
    if (err) {
      console.warn('Morgenliste:', err.error.message);
      if (!mReady) mStatus = /exist|schema cache|relation/i.test(err.error.message) ? 'Morgen-checklisten er ikke sat op i databasen endnu.' : 'Kunne ikke hente morgenlisten.';
      renderMorning(); return;
    }
    mItems = i.data; mDone = d.data; if (c.data) mCfg = c.data;
    mReady = true; mStatus = '';
    renderMorning();
    if (editTab === 'morning') softRender();
  }
  let mTimer = null;
  const mReload = () => { clearTimeout(mTimer); mTimer = setTimeout(loadMorning, 250); };

  async function toggleMorning(itemId, kidId) {
    const key = `${itemId}|${kidId}`;
    if (mBusy.has(key)) return; mBusy.add(key);
    const kid = kids.find((k) => k.id === kidId);
    const ex = mDone.find((d) => d.item_id === itemId && d.kid_id === kidId);
    const wasAll = kid ? mAllDone(kid) : false;
    try {
      if (ex) {
        mDone = mDone.filter((d) => d !== ex); renderMorning();
        const { error } = await sb().from('morning_done').delete().eq('id', ex.id);
        if (error) throw error;
        if (wasAll && kid) await removeMorningStars(kid);
      } else {
        const row = { item_id: itemId, kid_id: kidId, day: todayStr(), created_by: me && me.displayName };
        const tmp = { ...row, id: 'tmp', created_at: new Date().toISOString() };
        mDone.push(tmp); renderMorning();
        const { data, error } = await sb().from('morning_done').insert(row).select('id').single();
        if (error) throw error;
        tmp.id = data.id;
        if (kid && !wasAll && mAllDone(kid)) await morningComplete(kid);
      }
    } catch (e) {
      console.warn('Morgenliste:', e.message); mReload();
    } finally { mBusy.delete(key); }
  }
  async function morningComplete(kid) {
    const dl = mDeadline(); const inTime = !dl || new Date() <= dl;
    const got = inTime && mCfg.stars > 0 && await addMorningStars(kid);
    confetti(colorOf(kid));
    toast(kid, [got ? `🌅 Morgenen er klaret! +${mCfg.stars} ⭐` : '🌅 Morgenen er klaret!']
      .concat(dl && !inTime && mCfg.stars > 0 ? [`Det blev efter ${hhmm(mCfg.deadline)}, så ingen stjerner i dag.`] : []));
  }
  async function addMorningStars(kid) {
    const t = await internalTask(MORNING_TITLE, '🌅'); if (!t) return false;
    if (done.some((d) => d.task_id === t.id && d.kid_id === kid.id)) return false;
    const row = { task_id: t.id, kid_id: kid.id, day: todayStr(), stars: mCfg.stars, created_by: 'Morgen' };
    const tmp = { ...row, id: 'tmp-morning', created_at: new Date().toISOString() };
    done.push(tmp); balance[kid.id] = starsOf(kid) + row.stars; render();
    const { data, error } = await sb().from('chores_done').insert(row).select('id').single();
    if (error) { console.warn('Morgenliste:', error.message); reload(); return false; }
    tmp.id = data.id;
    setTimeout(() => glowStars(kid.id, row.stars), 900);
    return true;
  }
  async function removeMorningStars(kid) {
    const t = mBonusTask(); const ex = mBonusRow(kid); if (!t || !ex) return;
    done = done.filter((d) => d !== ex); balance[kid.id] = starsOf(kid) - ex.stars; render();
    await sb().from('chores_done').delete().eq('task_id', t.id).eq('kid_id', kid.id).eq('day', todayStr());
  }
  setInterval(renderMorning, 30 * 1000); // nedtællingen til tidsfristen
  ['dash:update', 'skole:render', 'imorgen:render'].forEach((n) => document.addEventListener(n, renderMorning));

  /* ---------- Vælg sparemål ---------- */
  function goalDialog() {
    let d = document.getElementById('choresGoal');
    if (d) return d;
    d = document.createElement('dialog'); d.id = 'choresGoal'; d.className = 'settings goal-dialog';
    d.innerHTML = '<div class="settings-inner"><div class="card-head"><h2 id="choresGoalTitle"></h2><button type="button" class="pill-btn" data-close>Luk</button></div><div class="goal-list" id="choresGoalList"></div></div>';
    document.body.appendChild(d);
    d.addEventListener('click', async (e) => {
      if (e.target === d || e.target.closest('[data-close]')) { d.close(); return; }
      const b = e.target.closest('[data-pick]'); if (!b) return;
      const kid = kids.find((x) => x.id === d.dataset.kid); if (!kid) return;
      const v = b.dataset.pick || null;
      d.close(); kid.goal_reward_id = v; render();
      const { error } = await sb().from('chores_kids').update({ goal_reward_id: v }).eq('id', kid.id);
      if (error) { console.warn('Sparemål:', error.message); reload(); }
    });
    return d;
  }
  function pickGoal(kidId) {
    const kid = kids.find((x) => x.id === kidId); if (!kid) return;
    const d = goalDialog(); d.dataset.kid = kid.id;
    const s = starsOf(kid);
    d.querySelector('#choresGoalTitle').textContent = `🎯 Hvad sparer ${kid.name} op til?`;
    d.querySelector('#choresGoalList').innerHTML = kidRewards(kid).map((r) => `<button type="button" class="goal-opt${kid.goal_reward_id === r.id ? ' on' : ''}" data-pick="${esc(r.id)}" style="--c:${esc(colorOf(kid))}">
        <span class="ch-emoji">${esc(r.emoji)}</span><span class="ch-title">${esc(r.title)}</span><span class="ch-pts">${Math.min(s, r.cost)} af ${r.cost} ⭐</span></button>`).join('')
      + `<button type="button" class="goal-opt auto${kid.goal_reward_id ? '' : ' on'}" data-pick="" style="--c:${esc(colorOf(kid))}"><span class="ch-emoji">⏭️</span><span class="ch-title">Intet fast mål: vis næste belønning</span></button>`;
    d.showModal();
  }

  // Bekræftelse (ingen browser-popup på skærmen)
  function ask(text, okLabel = 'Ja') {
    return new Promise((resolve) => {
      const d = $('#choresConfirm');
      $('#choresConfirmText').textContent = text;
      $('#choresConfirmOk').textContent = okLabel;
      const done_ = (v) => { d.close(); resolve(v); };
      $('#choresConfirmOk').onclick = () => done_(true);
      $('#choresConfirmNo').onclick = () => done_(false);
      d.showModal();
    });
  }

  async function familyDone() {
    if (!fgoal) return;
    const ok = await ask(`Fejr ${fgoal.emoji} ${fgoal.title} sammen? Målet bliver markeret som klaret. En voksen trykker Ja.`, 'Ja, vi fejrer det');
    if (!ok) return;
    fgoal.done_at = new Date().toISOString(); render();
    confetti('#ffd97a'); toast({ emoji: '👨‍👩‍👧‍👦', name: 'Hele familien', color: '#ffd97a' }, [`🎉 ${fgoal.emoji} ${fgoal.title}!`, 'Godt klaret alle sammen!']);
    const { error } = await sb().from('chores_family_goals').update({ done_at: fgoal.done_at }).eq('id', fgoal.id);
    if (error) { console.warn('Familiemål:', error.message); loadFamilyGoal(); }
  }

  async function redeem(rewardId, kidId) {
    const r = rewards.find((x) => x.id === rewardId); const kid = kids.find((x) => x.id === kidId);
    if (!r || !kid) return;
    if (starsOf(kid) < r.cost) return;
    const ok = await ask(`Skal ${kid.name} have ${r.emoji} ${r.title}? Det koster ${r.cost} ⭐. En voksen trykker Ja.`, 'Ja, indløs');
    if (!ok) return;
    balance[kidId] = starsOf(kid) - r.cost;
    const wasGoal = kid.goal_reward_id === r.id; if (wasGoal) kid.goal_reward_id = null;
    render(); confetti(colorOf(kid));
    if (wasGoal) sb().from('chores_kids').update({ goal_reward_id: null }).eq('id', kid.id).then(({ error }) => { if (error) console.warn('Sparemål:', error.message); });
    const { error } = await sb().from('chores_redemptions').insert({ kid_id: kidId, reward_id: r.id, title: `${r.emoji} ${r.title}`, stars: r.cost, created_by: me && me.displayName });
    if (error) { console.warn('Indløs:', error.message); reload(); }
  }

  document.addEventListener('click', (e) => {
    const mi = e.target.closest('.mo-item');
    if (mi) { toggleMorning(mi.dataset.mitem, mi.dataset.kid); return; }
    const t = e.target.closest('.ch-task, .cm-task');
    if (t) { toggle(t.dataset.task, t.dataset.kid, t); return; }
    if (e.target.closest('[data-family-done]')) { familyDone(); return; }
    const g = e.target.closest('[data-goal]');
    if (g) { pickGoal(g.dataset.goal); return; }
    const r = e.target.closest('.ch-reward');
    if (r && !r.disabled) redeem(r.dataset.reward, r.dataset.kid);
  });

  /* ---------- Rediger opgaver, belønninger og børn ---------- */
  const EDIT_TABS = { tasks: 'Opgaver', morning: 'Morgen', rewards: 'Belønninger', badges: 'Badges', family: 'Familiemål', kids: 'Familie' };
  const BADGE_KINDS = { task: 'Gange en opgave', stars: 'Stjerner optjent', streak: 'Dage i træk', days: 'Aktive dage', training: 'Træninger', weekend: 'Weekenddage' };
  let editTab = 'tasks';

  function kidChips(row, table, allLabel = 'Alle børn') {
    return `<div class="ed-chips"><button type="button" class="chip${!row.kid_id ? ' active' : ''}" data-act="kid" data-table="${table}" data-id="${row.id}" data-kid="">${allLabel}</button>${
      kids.map((k) => `<button type="button" class="chip${row.kid_id === k.id ? ' active' : ''}" data-act="kid" data-table="${table}" data-id="${row.id}" data-kid="${k.id}">${esc(k.emoji)} ${esc(k.name)}</button>`).join('')}</div>`;
  }
  function stepper(table, id, field, v, min = 1) {
    return `<div class="ed-step"><button type="button" class="pill-btn" data-act="step" data-table="${table}" data-id="${id}" data-field="${field}" data-d="-1" data-min="${min}">−</button><b>${v} ⭐</b><button type="button" class="pill-btn" data-act="step" data-table="${table}" data-id="${id}" data-field="${field}" data-d="1" data-min="${min}">+</button></div>`;
  }
  const EMOJIS = ['⭐','🛏️','🦷','🍽️','🧺','📚','🫧','🧹','🗑️','🐶','🐱','🪴','👕','🧦','🎒','🚿','🛁','🥦','🍎','🎹','⚽','🚲','🧸','📝','🌟','🎁','🍬','🍦','🍿','🎬','📱','🎮','💰','🪙','🛝','🏊','🌸','🚀','🦄','🐻','🦊','🐯','🙂','😎','🏋️','🏃','🧘','🚴','🥗','💧','😴','🍕','🍔','🎳','🏖️','🍷','💆','👨‍👩‍👧‍👦','🏅','🥇','🏆','👑','🦸','💪','🔥','🌈','🎯','🧠','❤️'];
  const emojiBtn = (table, id, v) => `<button type="button" class="ed-emoji" data-act="emoji" data-table="${table}" data-id="${id}">${esc(v)}</button>`;
  const textIn = (table, id, field, v, cls = '') => `<input type="text" class="ed-in ${cls}" data-table="${table}" data-id="${id}" data-field="${field}" value="${esc(v)}">`;
  const delBtn = (table, id, name) => `<button type="button" class="pill-btn ed-del" data-act="del" data-table="${table}" data-id="${id}" data-name="${esc(name)}">Slet</button>`;

  const softRender = () => window.Dash.renderWhenIdle($('#choresEdit'), renderEditor);
  function renderEditor() {
    let snd = document.getElementById('choresSound');
    if (!snd) {
      snd = document.createElement('button'); snd.type = 'button'; snd.id = 'choresSound'; snd.className = 'pill-btn';
      $('#choresEditClose').before(snd);
      snd.addEventListener('click', () => { localStorage.setItem(SOUND_KEY, soundOn() ? 'off' : 'on'); renderEditor(); if (soundOn()) fanfare(); });
    }
    snd.textContent = soundOn() ? '🔊 Lyd ved konfetti: til' : '🔇 Lyd ved konfetti: fra';
    $('#editTabs').innerHTML = Object.entries(EDIT_TABS).map(([k, v]) => `<button type="button" class="seg-btn${k === editTab ? ' active' : ''}" data-et="${k}">${v}</button>`).join('');
    let html = '';
    if (editTab === 'tasks') {
      html = tasks.filter((t) => !isInternal(t)).map((t) => `<div class="ed-row${t.active ? '' : ' off'}">
        ${emojiBtn('chores_tasks', t.id, t.emoji)}${textIn('chores_tasks', t.id, 'title', t.title)}
        ${stepper('chores_tasks', t.id, 'stars', t.stars)}
        <div class="ed-days">${DAYS.map((d, i) => `<button type="button" class="day${!t.weekdays || !t.weekdays.length || t.weekdays.includes(i + 1) ? ' on' : ''}" data-act="day" data-table="chores_tasks" data-id="${t.id}" data-day="${i + 1}" title="${DAY_NAMES[i]}">${d}</button>`).join('')}</div>
        ${kidChips(t, 'chores_tasks')}
        <button type="button" class="pill-btn" data-act="active" data-table="chores_tasks" data-id="${t.id}">${t.active ? 'Pause' : 'Aktivér'}</button>
        ${delBtn('chores_tasks', t.id, t.title)}</div>`).join('');
      html += '<button type="button" class="add-btn wide" data-act="add" data-table="chores_tasks">＋ Ny opgave</button>';
    } else if (editTab === 'morning') {
      if (!mReady) html = `<p class="hint">${esc(mStatus || 'Henter morgenlisten…')} Tabellerne morning_* skal oprettes i Supabase først.</p>`;
      else {
        const dl = mCfg.deadline;
        html = `<div class="ed-row mo-set">
          <span class="ed-label">⏰ Tidsfrist</span>
          <div class="ed-step"><button type="button" class="pill-btn" data-act="mdl" data-d="-15" ${dl ? '' : 'disabled'}>−15</button><button type="button" class="pill-btn" data-act="mdl" data-d="-5" ${dl ? '' : 'disabled'}>−5</button><b>${dl ? `kl. ${hhmm(dl)}` : 'Ingen'}</b><button type="button" class="pill-btn" data-act="mdl" data-d="5" ${dl ? '' : 'disabled'}>+5</button><button type="button" class="pill-btn" data-act="mdl" data-d="15" ${dl ? '' : 'disabled'}>+15</button></div>
          <button type="button" class="pill-btn" data-act="mdloff">${dl ? 'Ingen tidsfrist' : 'Sæt tidsfrist'}</button>
          <span class="ed-label">Stjerner for en klaret morgen</span>
          ${stepper('morning_settings', '1', 'stars', mCfg.stars, 0)}</div>
          <p class="hint">Når et barn har krydset hele sin liste af${dl ? ` inden kl. ${hhmm(dl)}` : ''}, kommer der konfetti og ${mCfg.stars} ⭐. Listen nulstilles hver morgen. Dagene M–S vælger, hvornår et punkt er med, og "Alle børn" gælder ikke de voksne.</p>`;
        html += mItems.map((it, n) => `<div class="ed-row${it.active ? '' : ' off'}">
          <div class="ed-move"><button type="button" class="pill-btn" data-act="mmove" data-id="${it.id}" data-d="-1" ${n ? '' : 'disabled'} aria-label="Flyt op">↑</button><button type="button" class="pill-btn" data-act="mmove" data-id="${it.id}" data-d="1" ${n < mItems.length - 1 ? '' : 'disabled'} aria-label="Flyt ned">↓</button></div>
          ${emojiBtn('morning_items', it.id, it.emoji)}${textIn('morning_items', it.id, 'title', it.title)}
          <div class="ed-days">${DAYS.map((d, i) => `<button type="button" class="day${!it.weekdays || !it.weekdays.length || it.weekdays.includes(i + 1) ? ' on' : ''}" data-act="day" data-table="morning_items" data-id="${it.id}" data-day="${i + 1}" title="${DAY_NAMES[i]}">${d}</button>`).join('')}</div>
          ${kidChips(it, 'morning_items')}
          <button type="button" class="pill-btn" data-act="active" data-table="morning_items" data-id="${it.id}">${it.active ? 'Pause' : 'Aktivér'}</button>
          ${delBtn('morning_items', it.id, it.title)}</div>`).join('');
        html += '<button type="button" class="add-btn wide" data-act="add" data-table="morning_items">＋ Nyt punkt på morgenlisten</button>';
      }
    } else if (editTab === 'rewards') {
      html = rewards.map((r) => `<div class="ed-row${r.active ? '' : ' off'}">
        ${emojiBtn('chores_rewards', r.id, r.emoji)}${textIn('chores_rewards', r.id, 'title', r.title)}
        ${stepper('chores_rewards', r.id, 'cost', r.cost)}
        ${kidChips(r, 'chores_rewards')}
        <button type="button" class="pill-btn" data-act="active" data-table="chores_rewards" data-id="${r.id}">${r.active ? 'Pause' : 'Aktivér'}</button>
        ${delBtn('chores_rewards', r.id, r.title)}</div>`).join('');
      html += '<button type="button" class="add-btn wide" data-act="add" data-table="chores_rewards">＋ Ny belønning</button>';
    } else if (editTab === 'badges') {
      html = '<p class="hint">Lav jeres egne badges. Vælg hvad der tælles, hvor mange der skal til, og hvem badget er for. De vises med lilla kant.</p>';
      html += customBadges.map((bd) => `<div class="ed-row ed-badge${bd.active ? '' : ' off'}">
        ${emojiBtn('chores_badges', bd.id, bd.emoji)}${textIn('chores_badges', bd.id, 'title', bd.title)}
        <div class="ed-step"><button type="button" class="pill-btn" data-act="step" data-table="chores_badges" data-id="${bd.id}" data-field="need" data-d="-5" data-min="1" data-max="10000">−5</button><button type="button" class="pill-btn" data-act="step" data-table="chores_badges" data-id="${bd.id}" data-field="need" data-d="-1" data-min="1" data-max="10000">−</button><b>${bd.need}</b><button type="button" class="pill-btn" data-act="step" data-table="chores_badges" data-id="${bd.id}" data-field="need" data-d="1" data-min="1" data-max="10000">+</button><button type="button" class="pill-btn" data-act="step" data-table="chores_badges" data-id="${bd.id}" data-field="need" data-d="5" data-min="1" data-max="10000">+5</button></div>
        <div class="ed-chips">${Object.entries(BADGE_KINDS).map(([k, v]) => `<button type="button" class="chip${bd.kind === k ? ' active' : ''}" data-act="bkind" data-id="${bd.id}" data-kind="${k}">${v}</button>`).join('')}</div>
        ${bd.kind === 'task' ? `<div class="ed-chips">${tasks.filter((t) => !isInternal(t)).map((t) => `<button type="button" class="chip${bd.task_id === t.id ? ' active' : ''}" data-act="btask" data-id="${bd.id}" data-task="${t.id}">${esc(t.emoji)} ${esc(t.title)}</button>`).join('')}</div>` : ''}
        ${kidChips(bd, 'chores_badges', 'Alle')}
        <button type="button" class="pill-btn" data-act="active" data-table="chores_badges" data-id="${bd.id}">${bd.active ? 'Pause' : 'Aktivér'}</button>
        ${delBtn('chores_badges', bd.id, bd.title)}</div>`).join('');
      html += '<button type="button" class="add-btn wide" data-act="add" data-table="chores_badges">＋ Nyt badge</button>';
    } else if (editTab === 'family') {
      if (fgoal) {
        html = `<div class="ed-row">
          ${emojiBtn('chores_family_goals', fgoal.id, fgoal.emoji)}${textIn('chores_family_goals', fgoal.id, 'title', fgoal.title)}
          <div class="ed-step"><button type="button" class="pill-btn" data-act="step" data-table="chores_family_goals" data-id="${fgoal.id}" data-field="target" data-d="-10" data-min="10" data-max="5000">−10</button><b>${fgoal.target} ⭐</b><button type="button" class="pill-btn" data-act="step" data-table="chores_family_goals" data-id="${fgoal.id}" data-field="target" data-d="10" data-min="10" data-max="5000">+10</button></div>
          <span class="hint">${fgoal.done_at ? 'Klaret' : `Startet ${new Date(fgoal.started_at).toLocaleDateString('da-DK', { day: 'numeric', month: 'short' })}`}</span></div>`;
      }
      html += '<p class="hint">Alle stjerner, som hele familien optjener efter start, tæller mod målet. De trækkes ikke fra den enkeltes egne stjerner.</p>';
      html += '<button type="button" class="add-btn wide" data-act="newfamily">＋ Start nyt familiemål</button>';
    } else {
      html = kids.map((k, i) => `<div class="ed-row">
        <div class="ed-move"><button type="button" class="pill-btn" data-act="move" data-id="${k.id}" data-d="-1" ${i ? '' : 'disabled'} aria-label="Flyt op">↑</button><button type="button" class="pill-btn" data-act="move" data-id="${k.id}" data-d="1" ${i < kids.length - 1 ? '' : 'disabled'} aria-label="Flyt ned">↓</button></div>
        ${emojiBtn('chores_kids', k.id, k.emoji)}${textIn('chores_kids', k.id, 'name', k.name)}
        <div class="ed-chips"><button type="button" class="chip${k.adult ? '' : ' active'}" data-act="adult" data-id="${k.id}" data-v="0">Barn</button><button type="button" class="chip${k.adult ? ' active' : ''}" data-act="adult" data-id="${k.id}" data-v="1">Voksen</button></div>
        ${window.People.is(k.name) ? '<span class="ed-colors"><span class="swatch" style="--c:' + colorOf(k) + '" title="Fast familiefarve"></span></span>' : `<div class="ed-colors">${COLORS.map((c) => `<button type="button" class="swatch${k.color === c ? ' on' : ''}" style="--c:${c}" data-act="color" data-id="${k.id}" data-color="${c}" aria-label="Farve"></button>`).join('')}</div>`}
        <span class="hint">⭐ ${starsOf(k)}</span>
        <button type="button" class="pill-btn" data-act="adjust" data-id="${k.id}" data-d="1">+1 ⭐</button>
        <button type="button" class="pill-btn" data-act="adjust" data-id="${k.id}" data-d="-1">−1 ⭐</button>
        ${delBtn('chores_kids', k.id, k.name)}</div>`).join('');
      html += '<button type="button" class="add-btn wide" data-act="add" data-table="chores_kids">＋ Tilføj person</button>';
      html += '<p class="hint">Voksne får kun opgaver og belønninger, der er sat direkte på dem, ikke dem for "Alle børn".</p>';
    }
    $('#editList').innerHTML = html;
  }

  const listOf = (table) => ({ morning_items: mItems, morning_settings: [mCfg], chores_tasks: tasks, chores_rewards: rewards, chores_kids: kids, chores_family_goals: fgoal ? [fgoal] : [], chores_badges: customBadges })[table];
  async function update(table, id, patch, typed = false) {
    const row = listOf(table).find((x) => String(x.id) === String(id)); if (row) Object.assign(row, patch);
    render(); if (typed) softRender(); else renderEditor();
    const { error } = await sb().from(table).update(patch).eq('id', id);
    if (error) { $('#editMsg').textContent = `Kunne ikke gemme: ${error.message}`; if (table.startsWith('morning')) mReload(); else reload(); }
  }

  $('#editList').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const { act, table, id } = b.dataset;
    if (act === 'emoji') { window.EmojiPicker.open(EMOJIS).then((e) => { if (e) update(table, id, { emoji: e }); }); return; }
    if (act === 'step') {
      const row = listOf(table).find((x) => String(x.id) === String(id));
      const v = Math.max(Number(b.dataset.min), Math.min(Number(b.dataset.max || 100), row[b.dataset.field] + Number(b.dataset.d)));
      update(table, id, { [b.dataset.field]: v });
    } else if (act === 'kid') update(table, id, { kid_id: b.dataset.kid || null });
    else if (act === 'active') { const row = listOf(table).find((x) => String(x.id) === String(id)); update(table, id, { active: !row.active }); }
    else if (act === 'color') update('chores_kids', id, { color: b.dataset.color });
    else if (act === 'move') {
      const i = kids.findIndex((k) => k.id === id); const j = i + Number(b.dataset.d);
      if (i < 0 || j < 0 || j >= kids.length) return;
      [kids[i], kids[j]] = [kids[j], kids[i]];
      const changed = kids.map((k, n) => ({ k, n })).filter(({ k, n }) => k.position !== n);
      changed.forEach(({ k, n }) => { k.position = n; });
      render(); renderEditor();
      const res = await Promise.all(changed.map(({ k, n }) => sb().from('chores_kids').update({ position: n }).eq('id', k.id)));
      const err = res.find((r) => r.error); if (err) { $('#editMsg').textContent = `Kunne ikke gemme: ${err.error.message}`; reload(); }
    } else if (act === 'bkind') update('chores_badges', id, { kind: b.dataset.kind });
    else if (act === 'btask') update('chores_badges', id, { task_id: b.dataset.task });
    else if (act === 'adult') update('chores_kids', id, { adult: b.dataset.v === '1' });
    else if (act === 'newfamily') {
      if (fgoal && !fgoal.done_at && !(await ask(`Start et nyt familiemål? ${fgoal.emoji} ${fgoal.title} afsluttes, og optællingen starter forfra.`, 'Start nyt'))) return;
      const { data, error } = await sb().from('chores_family_goals').insert({ title: 'Nyt familiemål', emoji: '🎉', target: fgoal ? fgoal.target : 150, created_by: me && me.displayName }).select().single();
      if (error) { $('#editMsg').textContent = `Kunne ikke oprette: ${error.message}`; return; }
      fgoal = data; render(); renderEditor();
      const inp = $('#editList').querySelector(`.ed-in[data-id="${data.id}"]`); if (inp) { inp.focus(); inp.select(); }
    }
    else if (act === 'mdl' || act === 'mdloff') {
      let v = null;
      if (act === 'mdloff') v = mCfg.deadline ? null : '07:45:00';
      else {
        const [h, m] = (mCfg.deadline || '07:45').split(':').map(Number);
        const mins = Math.max(0, Math.min(23 * 60 + 55, h * 60 + m + Number(b.dataset.d)));
        v = `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}:00`;
      }
      update('morning_settings', '1', { deadline: v });
    } else if (act === 'mmove') {
      const i = mItems.findIndex((x) => x.id === id); const j = i + Number(b.dataset.d);
      if (i < 0 || j < 0 || j >= mItems.length) return;
      [mItems[i], mItems[j]] = [mItems[j], mItems[i]];
      const changed = mItems.map((x, n) => ({ x, n })).filter(({ x, n }) => x.position !== n);
      changed.forEach(({ x, n }) => { x.position = n; });
      renderMorning(); renderEditor();
      const res = await Promise.all(changed.map(({ x, n }) => sb().from('morning_items').update({ position: n }).eq('id', x.id)));
      const err = res.find((r) => r.error); if (err) { $('#editMsg').textContent = `Kunne ikke gemme: ${err.error.message}`; mReload(); }
    } else if (act === 'day') {
      const t = listOf(table || 'chores_tasks').find((x) => x.id === id);
      let days = t.weekdays && t.weekdays.length ? [...t.weekdays] : [1, 2, 3, 4, 5, 6, 7];
      const d = Number(b.dataset.day);
      days = days.includes(d) ? days.filter((x) => x !== d) : [...days, d].sort();
      if (!days.length) return; // mindst én dag
      update(table || 'chores_tasks', id, { weekdays: days.length === 7 ? null : days });
    } else if (act === 'adjust') {
      const kid = kids.find((x) => x.id === id); const d = Number(b.dataset.d);
      if (d > 0) {
        // Ekstra stjerne gives som en bonus-opgave i dag
        let bonus = tasks.find((t) => t.title === 'Bonus' && !t.active);
        if (!bonus) {
          const { data, error } = await sb().from('chores_tasks').insert({ title: 'Bonus', emoji: '🌟', stars: 1, active: false, position: 999 }).select().single();
          if (error) { $('#editMsg').textContent = error.message; return; }
          bonus = data; tasks.push(bonus);
        }
        const ex = (await sb().from('chores_done').select('id,stars').eq('task_id', bonus.id).eq('kid_id', id).eq('day', todayStr())).data;
        if (ex && ex.length) await sb().from('chores_done').update({ stars: ex[0].stars + 1 }).eq('id', ex[0].id);
        else await sb().from('chores_done').insert({ task_id: bonus.id, kid_id: id, day: todayStr(), stars: 1, created_by: me && me.displayName });
      } else if (starsOf(kid) > 0) {
        await sb().from('chores_redemptions').insert({ kid_id: id, title: 'Rettet af en voksen', stars: 1, created_by: me && me.displayName });
      }
      reload();
    } else if (act === 'del') {
      const extra = table === 'chores_kids' ? ' Barnets stjerner slettes også.' : '';
      if (!(await ask(`Slet "${b.dataset.name}"?${extra}`, 'Slet'))) return;
      const { error } = await sb().from(table).delete().eq('id', id);
      if (error) $('#editMsg').textContent = `Kunne ikke slette: ${error.message}`;
      if (table.startsWith('morning')) mReload(); else reload();
    } else if (act === 'add') {
      const pos = listOf(table).length;
      const row = table === 'morning_items' ? { title: 'Nyt punkt', emoji: '✅', weekdays: [1, 2, 3, 4, 5], position: pos }
        : table === 'chores_tasks' ? { title: 'Ny opgave', emoji: '⭐', stars: 1, position: pos }
        : table === 'chores_rewards' ? { title: 'Ny belønning', emoji: '🎁', cost: 10, position: pos }
        : table === 'chores_badges' ? { title: 'Nyt badge', emoji: '🏅', kind: 'task', task_id: (tasks.find((t) => t.active && !isInternal(t)) || {}).id || null, need: 10, position: pos }
          : { name: 'Navn', emoji: '🙂', color: COLORS[pos % COLORS.length], position: pos };
      const { data, error } = await sb().from(table).insert(row).select().single();
      if (error) { $('#editMsg').textContent = `Kunne ikke tilføje: ${error.message}`; return; }
      listOf(table).push(data); render(); renderEditor();
      const inp = $('#editList').querySelector(`.ed-in[data-id="${data.id}"]`);
      if (inp) { inp.focus(); inp.select(); }
    }
  });
  $('#editList').addEventListener('change', (e) => {
    const i = e.target.closest('.ed-in'); if (!i) return;
    const v = i.value.trim(); if (!v) return;
    const row = listOf(i.dataset.table).find((x) => x.id === i.dataset.id);
    if (row && row[i.dataset.field] !== v) update(i.dataset.table, i.dataset.id, { [i.dataset.field]: v }, true);
  });
  $('#editTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-et]'); if (b) { editTab = b.dataset.et; $('#editMsg').textContent = ''; renderEditor(); } });
  // Redigér-tilstand: hold fingeren nede i ca. 1 sekund, så børn ikke ændrer noget ved et uheld
  const editBtn = $('#choresEditBtn');
  let holdTimer = null;
  const cancelHold = () => { clearTimeout(holdTimer); editBtn.classList.remove('holding'); };
  editBtn.addEventListener('pointerdown', () => {
    editBtn.classList.add('holding');
    holdTimer = setTimeout(() => { cancelHold(); editTab = 'tasks'; renderEditor(); $('#choresEdit').showModal(); }, 900);
  });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => editBtn.addEventListener(ev, cancelHold));
  editBtn.addEventListener('contextmenu', (e) => e.preventDefault());
  $('#choresEditClose').addEventListener('click', () => { if (document.activeElement) document.activeElement.blur(); $('#choresEdit').close(); });

  render();
  window.Auth.onReady((user) => {
    me = user;
    loadAll(); loadHistory(); loadFamilyGoal(); loadMorning();
    let ch = sb().channel('dashboard-chores');
    ['chores_kids', 'chores_tasks', 'chores_done', 'chores_rewards', 'chores_redemptions', 'chores_badges'].forEach((t) => {
      ch = ch.on('postgres_changes', { event: '*', schema: 'public', table: t }, reload);
    });
    ch = ch.on('postgres_changes', { event: '*', schema: 'public', table: 'chores_family_goals' }, () => loadFamilyGoal());
    ['morning_items', 'morning_done', 'morning_settings'].forEach((t) => { ch = ch.on('postgres_changes', { event: '*', schema: 'public', table: t }, mReload); });
    ch.subscribe((s) => { if (s === 'SUBSCRIBED') { loadAll(); loadMorning(); } });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { loadAll(); loadHistory(); loadMorning(); } });
    let day = todayStr();
    setInterval(() => { if (todayStr() !== day) { day = todayStr(); loadAll(); loadHistory(); loadMorning(); } }, 60 * 1000); // ny dag = nye opgaver
  });
})();
