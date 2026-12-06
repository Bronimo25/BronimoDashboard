// Emojivælger: alle Fluent-emojis i kategorier med dansk søgning, store knapper til touch.
// Brug: const e = await EmojiPicker.open(forslag) → valgt emoji eller null.
(() => {
  'use strict';
  const RECENT_KEY = 'bronimo.emoji.recent';
  let data = null, loading = null, tab = 'forslag', suggestions = [], resolveFn = null;

  const dlg = document.createElement('dialog');
  dlg.className = 'settings emoji-picker';
  dlg.innerHTML = `<div class="settings-inner">
      <div class="card-head"><h2>Vælg ikon</h2><button type="button" class="pill-btn" data-ep="close">Luk</button></div>
      <input type="text" class="ep-search" placeholder="Søg, fx is, hund, bil, stjerne …" autocomplete="off" spellcheck="false">
      <div class="ep-tabs"></div>
      <div class="ep-grid"></div>
    </div>`;
  const $ = (s) => dlg.querySelector(s);
  const ready = () => document.body.appendChild(dlg);
  if (document.body) ready(); else document.addEventListener('DOMContentLoaded', ready);

  const recent = () => { try { return JSON.parse(localStorage.getItem(RECENT_KEY)) || []; } catch (e) { return []; } };
  const remember = (e) => { try { localStorage.setItem(RECENT_KEY, JSON.stringify([e, ...recent().filter((x) => x !== e)].slice(0, 30))); } catch (_) {} };

  function load() {
    if (data) return Promise.resolve(data);
    if (!loading) loading = new Promise((res, rej) => {
      const sc = document.createElement('script');
      sc.src = 'emoji-data.js';
      sc.onload = () => {
        data = (window.EMOJI_DATA || []).map((g) => ({ ...g, items: g.list.split('\n').map((l) => { const i = l.indexOf('\t'); return [l.slice(0, i), l.slice(i + 1)]; }) }));
        res(data);
      };
      sc.onerror = () => { loading = null; rej(new Error('emoji-data')); };
      document.head.appendChild(sc);
    });
    return loading;
  }

  const btn = (e) => {
    const f = window.bronimoEmoji && window.bronimoEmoji.file(e);
    const inner = f ? `<img class="emo" src="emoji/${f}.webp" alt="${e}" loading="lazy" draggable="false">` : e;
    return `<button type="button" class="ep-e" data-e="${e}">${inner}</button>`;
  };

  function tabs() {
    const list = [['forslag', '⭐', 'Forslag'], ...(recent().length ? [['seneste', '🕒', 'Seneste']] : []), ...(data || []).map((g, i) => [String(i), g.icon, g.name])];
    $('.ep-tabs').innerHTML = list.map(([k, icon, name]) => `<button type="button" class="ep-tab${k === tab && !$('.ep-search').value ? ' active' : ''}" data-tab="${k}" title="${name}">${icon}<span>${name}</span></button>`).join('');
  }

  function render() {
    const q = $('.ep-search').value.trim().toLowerCase();
    let items;
    if (q) {
      if (!data) { $('.ep-grid').innerHTML = '<p class="hint">Henter …</p>'; return; }
      const words = q.split(/\s+/);
      items = [];
      data.forEach((g) => g.items.forEach(([e, t]) => { const tt = ' ' + t; if (words.every((w) => tt.includes(' ' + w))) items.push(e); }));
    } else if (tab === 'forslag') items = suggestions;
    else if (tab === 'seneste') items = recent();
    else items = data && data[+tab] ? data[+tab].items.map((x) => x[0]) : [];
    tabs();
    $('.ep-grid').innerHTML = items.length ? items.map(btn).join('') : `<p class="hint">${q ? 'Ingen emojis fundet.' : (data ? 'Ingen her endnu.' : 'Henter …')}</p>`;
    $('.ep-grid').scrollTop = 0;
  }

  dlg.addEventListener('click', (ev) => {
    const t = ev.target.closest('[data-tab],[data-e],[data-ep]');
    if (!t) { if (ev.target === dlg) close(null); return; }
    if (t.dataset.ep === 'close') close(null);
    else if (t.dataset.tab) { tab = t.dataset.tab; $('.ep-search').value = ''; render(); }
    else if (t.dataset.e) { remember(t.dataset.e); close(t.dataset.e); }
  });
  dlg.addEventListener('input', render);
  dlg.addEventListener('cancel', (ev) => { ev.preventDefault(); close(null); });

  function close(v) {
    if (dlg.open) dlg.close();
    const r = resolveFn; resolveFn = null;
    if (r) r(v);
  }

  window.EmojiPicker = {
    open(sugg = []) {
      suggestions = sugg;
      tab = 'forslag';
      $('.ep-search').value = '';
      render();
      dlg.showModal();
      load().then(render).catch(() => { $('.ep-grid').insertAdjacentHTML('afterbegin', '<p class="hint">Kunne ikke hente alle emojis.</p>'); });
      return new Promise((res) => { resolveFn = res; });
    },
  };
})();
