// Skærmtastatur til tekstfelter på touchskærmen (dansk). Vises nederst i den dialog (eller på siden Indstillinger),
// hvor et tekstfelt får fokus, og skriver i feltet, som om man tastede.
(() => {
  'use strict';
  const ROWS = [
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
    ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p', 'å'],
    ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'æ', 'ø'],
    ['⇧', 'z', 'x', 'c', 'v', 'b', 'n', 'm', ',', '.', '-', '⌫'],
  ];
  // Telefoner og tablets har deres eget tastatur (iOS/Android). Der bruges skærmtastaturet ikke,
  // kun på køkkenskærmen.
  const native = () => window.matchMedia('(max-width: 768px)').matches
    || /iPhone|iPad|iPod|Android/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  window.KB = { native };
  let target = null;
  let shift = false;
  const el = document.createElement('div');
  el.className = 'kb osk';
  el.hidden = true;

  function draw() {
    el.innerHTML = ROWS.map((r) => `<div class="kb-row">${r.map((k) => {
      const label = k.length === 1 && shift ? k.toUpperCase() : k;
      return `<button type="button" class="kb-key${k === '⌫' || k === '⇧' ? ' wide' : ''}${k === '⇧' && shift ? ' on' : ''}" data-k="${k}">${label}</button>`;
    }).join('')}</div>`).join('')
      + '<div class="kb-row"><button type="button" class="kb-key clear" data-k="hide">Skjul</button><button type="button" class="kb-key" data-k="@">@</button>'
      + '<button type="button" class="kb-key space" data-k=" ">mellemrum</button><button type="button" class="kb-key ok" data-k="done">Færdig</button></div>';
  }
  draw();

  function insert(text) {
    const t = target; if (!t) return;
    const s = t.selectionStart ?? t.value.length; const e = t.selectionEnd ?? t.value.length;
    t.value = t.value.slice(0, s) + text + t.value.slice(e);
    const p = s + text.length;
    try { t.setSelectionRange(p, p); } catch { /* number-felter */ }
    t.dispatchEvent(new Event('input', { bubbles: true }));
  }
  function backspace() {
    const t = target; if (!t) return;
    let s = t.selectionStart ?? t.value.length; const e = t.selectionEnd ?? t.value.length;
    if (s === e && s > 0) s -= 1;
    t.value = t.value.slice(0, s) + t.value.slice(e);
    try { t.setSelectionRange(s, s); } catch { /* ignorer */ }
    t.dispatchEvent(new Event('input', { bubbles: true }));
  }
  function hide() { el.hidden = true; if (target) target.dispatchEvent(new Event('change', { bubbles: true })); target = null; }

  // Behold fokus i feltet, når der trykkes på tasterne
  el.addEventListener('pointerdown', (e) => e.preventDefault());
  el.addEventListener('click', (e) => {
    const b = e.target.closest('.kb-key'); if (!b) return;
    const k = b.dataset.k;
    if (k === '⌫') backspace();
    else if (k === '⇧') { shift = !shift; draw(); }
    else if (k === 'hide' || k === 'done') { const t = target; hide(); if (t) t.blur(); }
    else { insert(shift ? k.toUpperCase() : k); if (shift) { shift = false; draw(); } }
  });

  const TYPES = new Set(['text', 'password', 'email', 'search', 'number']);
  document.addEventListener('focusin', (e) => {
    const t = e.target;
    if (!(t instanceof HTMLTextAreaElement || (t instanceof HTMLInputElement && TYPES.has(t.type))) || t.dataset.nokb !== undefined || native()) return;
    const host = t.closest('dialog') || t.closest('.login-card') || t.closest('.set-page') || document.body;
    if (el.parentElement !== host) host.appendChild(el);
    // Værdien er sat fra kode, så browseren sender selv ingen change, når man går direkte til næste felt
    const prev = target;
    if (prev && prev !== t) prev.dispatchEvent(new Event('change', { bubbles: true }));
    target = t;
    el.hidden = false;
    setTimeout(() => t.scrollIntoView({ block: 'nearest' }), 0);
  });
  document.addEventListener('focusout', (e) => {
    if (e.target === target) setTimeout(() => { if (document.activeElement !== target) hide(); }, 50);
  });
  document.addEventListener('close', (e) => { if (e.target.contains && e.target.contains(el)) hide(); }, true);
})();
