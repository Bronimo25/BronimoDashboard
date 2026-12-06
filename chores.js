// Opgaver og belønninger til børnene (Supabase-tabellerne chores_*), live via Realtime.
(() => {
  'use strict';
  const { $, esc } = window.Dash;
  const sb = () => window.sb;
  const DAYS = ['M', 'T', 'O', 'T', 'F', 'L', 'S']; // 1=man … 7=søn
  const DAY_NAMES = ['man', 'tir', 'ons', 'tor', 'fre', 'lør', 'søn'];
  const COLORS = ['#d94f8f', '#2f6fe4', '#22a55a', '#c27c00', '#7c4dd9', '#e0662f'];

  let kids = []; let tasks = []; let rewards = []; let done = []; let balance = {};
  let me = null;
  let status = 'Henter opgaver…';

  const todayStr = () => new Date().toLocaleDateString('sv-SE');
  const isoDow = () => ((new Date().getDay() + 6) % 7) + 1;
  const forKid = (row, kid) => !row.kid_id || row.kid_id === kid.id;
  const todaysTasks = (kid) => tasks.filter((t) => t.active && forKid(t, kid) && (!t.weekdays || !t.weekdays.length || t.weekdays.includes(isoDow())));
  const isDone = (t, kid) => done.some((d) => d.task_id === t.id && d.kid_id === kid.id);
  const starsOf = (kid) => balance[kid.id] || 0;
  const kidRewards = (kid) => rewards.filter((r) => r.active && forKid(r, kid)).sort((a, b) => a.cost - b.cost);
  function nextReward(kid) {
    const rs = kidRewards(kid); const s = starsOf(kid);
    return rs.find((r) => r.cost > s) || rs[rs.length - 1] || null;
  }

  async function loadAll() {
    window.Dash.cardStatus('chores', 'loading');
    const day = todayStr();
    const [k, t, r, d, b] = await Promise.all([
      sb().from('chores_kids').select('*').order('position'),
      sb().from('chores_tasks').select('*').order('position'),
      sb().from('chores_rewards').select('*').order('position'),
      sb().from('chores_done').select('id,task_id,kid_id,day,stars').eq('day', day),
      sb().from('chores_balance').select('*'),
    ]);
    const err = [k, t, r, d, b].find((x) => x.error);
    if (err) {
      if (!kids.length) status = 'Kunne ikke hente opgaver.';
      window.Dash.cardStatus('chores', 'error', 'Opgaverne svarer ikke', loadAll); render(); return;
    }
    window.Dash.cardStatus('chores', 'ok');
    kids = k.data; tasks = t.data; rewards = r.data; done = d.data;
    balance = Object.fromEntries(b.data.map((x) => [x.kid_id, Number(x.stars) || 0]));
    status = kids.length ? '' : 'Ingen børn endnu. Tryk på Rediger for at tilføje.';
    render();
    if ($('#choresEdit').open) renderEditor();
  }
  let reloadTimer = null;
  const reload = () => { clearTimeout(reloadTimer); reloadTimer = setTimeout(loadAll, 250); };

  /* ---------- Hjem: kompakt oversigt ---------- */
  function renderMini() {
    const el = $('#choresMini');
    if (status) { el.innerHTML = `<div class="cal-empty">${esc(status)}</div>`; return; }
    el.innerHTML = kids.map((kid) => {
      const ts = todaysTasks(kid);
      const n = ts.filter((t) => isDone(t, kid)).length;
      return `<div class="cm-kid" data-kid="${esc(kid.id)}" style="--c:${esc(kid.color)}">
        <div class="cm-name"><span>${esc(kid.emoji)} ${esc(kid.name)}</span><span class="cm-stars">⭐ ${starsOf(kid)}</span><span class="cm-count">${n}/${ts.length}</span></div>
        <div class="cm-tasks">${ts.map((t) => `<button class="cm-task${isDone(t, kid) ? ' done' : ''}" data-task="${esc(t.id)}" data-kid="${esc(kid.id)}" title="${esc(t.title)}">${esc(t.emoji)}<span>${esc(t.title)}</span></button>`).join('') || '<span class="cal-empty">Fri i dag 🎉</span>'}</div>
      </div>`;
    }).join('');
  }

  /* ---------- Fanen Opgaver ---------- */
  function renderTab() {
    const el = $('#chores');
    if (status) { el.innerHTML = `<div class="cal-empty">${esc(status)}</div>`; return; }
    el.style.setProperty('--cols', kids.length || 1);
    el.innerHTML = kids.map((kid) => {
      const s = starsOf(kid);
      const ts = todaysTasks(kid);
      const nr = nextReward(kid);
      const pct = nr ? Math.min(100, Math.round((s / nr.cost) * 100)) : 0;
      const goal = nr ? (s >= nr.cost ? `Klar til ${esc(nr.emoji)} ${esc(nr.title)}!` : `${nr.cost - s} ⭐ til ${esc(nr.emoji)} ${esc(nr.title)}`) : 'Ingen belønninger endnu';
      return `<section class="ch-kid" style="--c:${esc(kid.color)}">
        <header class="ch-head">
          <div class="ch-name">${esc(kid.emoji)} ${esc(kid.name)}</div>
          <div class="ch-stars" data-kid="${esc(kid.id)}">⭐ <b>${s}</b></div>
        </header>
        <div class="ch-goal"><div class="ch-bar"><i style="width:${pct}%"></i></div><span>${goal}</span></div>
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
            <span class="ch-emoji">${esc(r.emoji)}</span><span class="ch-title">${esc(r.title)}</span><span class="ch-pts">${r.cost} ⭐</span></button>`).join('') || '<div class="cal-empty">Tilføj belønninger under Rediger.</div>'}</div>
      </section>`;
    }).join('');
  }

  function render() { renderMini(); renderTab(); }

  /* ---------- Handlinger ---------- */
  const busy = new Set();
  async function toggle(taskId, kidId, srcEl) {
    const key = `${taskId}|${kidId}`;
    if (busy.has(key)) return; busy.add(key);
    const t = tasks.find((x) => x.id === taskId);
    const existing = done.find((d) => d.task_id === taskId && d.kid_id === kidId);
    try {
      if (existing) {
        done = done.filter((d) => d !== existing); balance[kidId] = (balance[kidId] || 0) - existing.stars; render();
        const { error } = await sb().from('chores_done').delete().eq('id', existing.id);
        if (error) throw error;
      } else {
        const row = { task_id: taskId, kid_id: kidId, day: todayStr(), stars: t ? t.stars : 1, created_by: me && me.displayName };
        done.push({ ...row, id: 'tmp' }); balance[kidId] = (balance[kidId] || 0) + row.stars; render();
        celebrate(kidId, row.stars, srcEl);
        setTimeout(() => document.querySelectorAll(`.ch-stars[data-kid="${CSS.escape(kidId)}"], .cm-kid[data-kid="${CSS.escape(kidId)}"] .cm-stars`).forEach((el) => el.classList.add('bump')), 700);
        const { data, error } = await sb().from('chores_done').insert(row).select('id').single();
        if (error) throw error;
        const d = done.find((x) => x.id === 'tmp' && x.task_id === taskId && x.kid_id === kidId); if (d) d.id = data.id;
      }
    } catch (e) {
      console.warn('Opgaver:', e.message); reload();
    } finally { busy.delete(key); }
  }

  function celebrate(kidId, stars, srcEl) {
    if (!srcEl) return;
    const r = srcEl.getBoundingClientRect();
    const target = document.querySelector(`.ch-stars[data-kid="${CSS.escape(kidId)}"]`);
    const to = target && target.offsetParent ? target.getBoundingClientRect() : null;
    const n = Math.min(5, Math.max(1, stars));
    for (let i = 0; i < n; i++) {
      const s = document.createElement('div');
      s.className = 'star-fly'; s.textContent = '⭐';
      s.style.left = `${r.left + r.width - 60 + i * 14}px`; s.style.top = `${r.top + r.height / 2 - 20}px`;
      if (to) { s.style.setProperty('--dx', `${to.left - r.left - r.width + 60}px`); s.style.setProperty('--dy', `${to.top - r.top - r.height / 2 + 10}px`); }
      s.style.animationDelay = `${i * 90}ms`;
      document.body.appendChild(s);
      setTimeout(() => s.remove(), 1400 + i * 90);
    }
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

  async function redeem(rewardId, kidId) {
    const r = rewards.find((x) => x.id === rewardId); const kid = kids.find((x) => x.id === kidId);
    if (!r || !kid) return;
    if (starsOf(kid) < r.cost) return;
    const ok = await ask(`Skal ${kid.name} have ${r.emoji} ${r.title}? Det koster ${r.cost} ⭐. En voksen trykker Ja.`, 'Ja, indløs');
    if (!ok) return;
    balance[kidId] = starsOf(kid) - r.cost; render();
    const { error } = await sb().from('chores_redemptions').insert({ kid_id: kidId, reward_id: r.id, title: `${r.emoji} ${r.title}`, stars: r.cost, created_by: me && me.displayName });
    if (error) { console.warn('Indløs:', error.message); reload(); }
  }

  document.addEventListener('click', (e) => {
    const t = e.target.closest('.ch-task, .cm-task');
    if (t) { toggle(t.dataset.task, t.dataset.kid, t); return; }
    const r = e.target.closest('.ch-reward');
    if (r && !r.disabled) redeem(r.dataset.reward, r.dataset.kid);
  });

  /* ---------- Rediger opgaver, belønninger og børn ---------- */
  const EDIT_TABS = { tasks: 'Opgaver', rewards: 'Belønninger', kids: 'Børn' };
  let editTab = 'tasks';

  function kidChips(row, table) {
    return `<div class="ed-chips"><button type="button" class="chip${!row.kid_id ? ' active' : ''}" data-act="kid" data-table="${table}" data-id="${row.id}" data-kid="">Alle</button>${
      kids.map((k) => `<button type="button" class="chip${row.kid_id === k.id ? ' active' : ''}" data-act="kid" data-table="${table}" data-id="${row.id}" data-kid="${k.id}">${esc(k.emoji)} ${esc(k.name)}</button>`).join('')}</div>`;
  }
  function stepper(table, id, field, v, min = 1) {
    return `<div class="ed-step"><button type="button" class="pill-btn" data-act="step" data-table="${table}" data-id="${id}" data-field="${field}" data-d="-1" data-min="${min}">−</button><b>${v} ⭐</b><button type="button" class="pill-btn" data-act="step" data-table="${table}" data-id="${id}" data-field="${field}" data-d="1" data-min="${min}">+</button></div>`;
  }
  const EMOJIS = ['⭐','🛏️','🦷','🍽️','🧺','📚','🫧','🧹','🗑️','🐶','🐱','🪴','👕','🧦','🎒','🚿','🛁','🥦','🍎','🎹','⚽','🚲','🧸','📝','🌟','🎁','🍬','🍦','🍿','🎬','📱','🎮','💰','🪙','🛝','🏊','🌸','🚀','🦄','🐻','🦊','🐯','🙂','😎'];
  let emojiFor = null; // "table|id" der vælges emoji til
  const emojiBtn = (table, id, v) => `<button type="button" class="ed-emoji" data-act="emoji" data-table="${table}" data-id="${id}">${esc(v)}</button>`;
  const emojiPicker = (table, id) => (emojiFor === `${table}|${id}` ? `<div class="ed-emojis">${EMOJIS.map((e) => `<button type="button" data-act="pick" data-table="${table}" data-id="${id}" data-e="${e}">${e}</button>`).join('')}</div>` : '');
  const textIn = (table, id, field, v, cls = '') => `<input type="text" class="ed-in ${cls}" data-table="${table}" data-id="${id}" data-field="${field}" value="${esc(v)}">`;
  const delBtn = (table, id, name) => `<button type="button" class="pill-btn ed-del" data-act="del" data-table="${table}" data-id="${id}" data-name="${esc(name)}">Slet</button>`;

  function renderEditor() {
    $('#editTabs').innerHTML = Object.entries(EDIT_TABS).map(([k, v]) => `<button type="button" class="seg-btn${k === editTab ? ' active' : ''}" data-et="${k}">${v}</button>`).join('');
    let html = '';
    if (editTab === 'tasks') {
      html = tasks.map((t) => `<div class="ed-row${t.active ? '' : ' off'}">
        ${emojiBtn('chores_tasks', t.id, t.emoji)}${textIn('chores_tasks', t.id, 'title', t.title)}
        ${stepper('chores_tasks', t.id, 'stars', t.stars)}
        <div class="ed-days">${DAYS.map((d, i) => `<button type="button" class="day${!t.weekdays || !t.weekdays.length || t.weekdays.includes(i + 1) ? ' on' : ''}" data-act="day" data-id="${t.id}" data-day="${i + 1}" title="${DAY_NAMES[i]}">${d}</button>`).join('')}</div>
        ${kidChips(t, 'chores_tasks')}
        <button type="button" class="pill-btn" data-act="active" data-table="chores_tasks" data-id="${t.id}">${t.active ? 'Pause' : 'Aktivér'}</button>
        ${delBtn('chores_tasks', t.id, t.title)}${emojiPicker('chores_tasks', t.id)}</div>`).join('');
      html += '<button type="button" class="add-btn wide" data-act="add" data-table="chores_tasks">＋ Ny opgave</button>';
    } else if (editTab === 'rewards') {
      html = rewards.map((r) => `<div class="ed-row${r.active ? '' : ' off'}">
        ${emojiBtn('chores_rewards', r.id, r.emoji)}${textIn('chores_rewards', r.id, 'title', r.title)}
        ${stepper('chores_rewards', r.id, 'cost', r.cost)}
        ${kidChips(r, 'chores_rewards')}
        <button type="button" class="pill-btn" data-act="active" data-table="chores_rewards" data-id="${r.id}">${r.active ? 'Pause' : 'Aktivér'}</button>
        ${delBtn('chores_rewards', r.id, r.title)}${emojiPicker('chores_rewards', r.id)}</div>`).join('');
      html += '<button type="button" class="add-btn wide" data-act="add" data-table="chores_rewards">＋ Ny belønning</button>';
    } else {
      html = kids.map((k) => `<div class="ed-row">
        ${emojiBtn('chores_kids', k.id, k.emoji)}${textIn('chores_kids', k.id, 'name', k.name)}
        <div class="ed-colors">${COLORS.map((c) => `<button type="button" class="swatch${k.color === c ? ' on' : ''}" style="--c:${c}" data-act="color" data-id="${k.id}" data-color="${c}" aria-label="Farve"></button>`).join('')}</div>
        <span class="hint">⭐ ${starsOf(k)}</span>
        <button type="button" class="pill-btn" data-act="adjust" data-id="${k.id}" data-d="1">+1 ⭐</button>
        <button type="button" class="pill-btn" data-act="adjust" data-id="${k.id}" data-d="-1">−1 ⭐</button>
        ${delBtn('chores_kids', k.id, k.name)}${emojiPicker('chores_kids', k.id)}</div>`).join('');
      html += '<button type="button" class="add-btn wide" data-act="add" data-table="chores_kids">＋ Tilføj barn</button>';
    }
    $('#editList').innerHTML = html;
  }

  const listOf = (table) => ({ chores_tasks: tasks, chores_rewards: rewards, chores_kids: kids })[table];
  async function update(table, id, patch) {
    const row = listOf(table).find((x) => x.id === id); if (row) Object.assign(row, patch);
    render(); renderEditor();
    const { error } = await sb().from(table).update(patch).eq('id', id);
    if (error) { $('#editMsg').textContent = `Kunne ikke gemme: ${error.message}`; reload(); }
  }

  $('#editList').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const { act, table, id } = b.dataset;
    if (act === 'emoji') { const k = `${table}|${id}`; emojiFor = emojiFor === k ? null : k; renderEditor(); return; }
    if (act === 'pick') { emojiFor = null; update(table, id, { emoji: b.dataset.e }); return; }
    if (act === 'step') {
      const row = listOf(table).find((x) => x.id === id);
      const v = Math.max(Number(b.dataset.min), Math.min(100, row[b.dataset.field] + Number(b.dataset.d)));
      update(table, id, { [b.dataset.field]: v });
    } else if (act === 'kid') update(table, id, { kid_id: b.dataset.kid || null });
    else if (act === 'active') { const row = listOf(table).find((x) => x.id === id); update(table, id, { active: !row.active }); }
    else if (act === 'color') update('chores_kids', id, { color: b.dataset.color });
    else if (act === 'day') {
      const t = tasks.find((x) => x.id === id);
      let days = t.weekdays && t.weekdays.length ? [...t.weekdays] : [1, 2, 3, 4, 5, 6, 7];
      const d = Number(b.dataset.day);
      days = days.includes(d) ? days.filter((x) => x !== d) : [...days, d].sort();
      if (!days.length) return; // mindst én dag
      update('chores_tasks', id, { weekdays: days.length === 7 ? null : days });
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
      reload();
    } else if (act === 'add') {
      const pos = listOf(table).length;
      const row = table === 'chores_tasks' ? { title: 'Ny opgave', emoji: '⭐', stars: 1, position: pos }
        : table === 'chores_rewards' ? { title: 'Ny belønning', emoji: '🎁', cost: 10, position: pos }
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
    if (row && row[i.dataset.field] !== v) update(i.dataset.table, i.dataset.id, { [i.dataset.field]: v });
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
    loadAll();
    let ch = sb().channel('dashboard-chores');
    ['chores_kids', 'chores_tasks', 'chores_done', 'chores_rewards', 'chores_redemptions'].forEach((t) => {
      ch = ch.on('postgres_changes', { event: '*', schema: 'public', table: t }, reload);
    });
    ch.subscribe((s) => { if (s === 'SUBSCRIBED') loadAll(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) loadAll(); });
    let day = todayStr();
    setInterval(() => { if (todayStr() !== day) { day = todayStr(); loadAll(); } }, 60 * 1000); // ny dag = nye opgaver
  });
})();
