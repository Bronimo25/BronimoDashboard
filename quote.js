// Dagens citat i toppen, mellem datoen og uret. Hentes fra edge-funktionen "citat" (ZenQuotes, oversat til dansk).
// Svarer den ikke, vises et dansk ordsprog fra listen herunder, ét nyt pr. dag.
(() => {
  'use strict';
  const { $, esc, detail } = window.Dash;
  const KEY = 'bronimo.quote';
  const P = 'Dansk ordsprog';
  const LOCAL = [
    ['Morgenstund har guld i mund.'], ['Øvelse gør mester.'], ['Mange bække små gør en stor å.'], ['Den der gemmer til natten, gemmer til katten.'],
    ['Intet er så skidt, at det ikke er godt for noget.'], ['Hastværk er lastværk.'], ['Man skal smede, mens jernet er varmt.'], ['Ude godt, men hjemme bedst.'],
    ['Glade børn har mange navne.'], ['Fælles glæde er dobbelt glæde.'], ['Delt sorg er halv sorg.'], ['Den der ler sidst, ler bedst.'],
    ['Alle gode gange tre.'], ['Bedre sent end aldrig.'], ['Man lærer, så længe man lever.'], ['Efter regn kommer solskin.'],
    ['Lige børn leger bedst.'], ['Små gryder har også ører.'], ['Tomme tønder buldrer mest.'], ['Den tid, den sorg.'],
    ['Uden mad og drikke duer helten ikke.'], ['Æblet falder ikke langt fra stammen.'], ['Man skal ikke sælge skindet, før bjørnen er skudt.'], ['Hvo intet vover, intet vinder.'],
    ['Som man råber i skoven, får man svar.'], ['En god ven er guld værd.'], ['Det er aldrig for sent at begynde.'], ['God vilje trækker et stort læs.'],
    ['Rom blev ikke bygget på én dag.'], ['Den der vil have kernen, må knække nødden.'], ['Kært barn har mange navne.'], ['Lidt har også ret.'],
    ['Man skal kravle, før man kan gå.'], ['Når enden er god, er alting godt.'], ['Tålmodighed er en dyd.'], ['Ingen roser uden torne.'],
    ['Et godt grin forlænger livet.'], ['Hjælp dig selv, så hjælper Vorherre dig.'], ['Bedre en fugl i hånden end ti på taget.'], ['Man kan ikke både blæse og have mel i munden.'],
    ['Stille vand har dyb grund.'], ['Det man nemt får, går nemt igen.'], ['Gør mod andre, hvad du vil have, de skal gøre mod dig.'], ['Arbejdet fryder, når det er gjort.'],
    ['At rejse er at leve.', 'H.C. Andersen'], ['Livet forstås baglæns, men må leves forlæns.', 'Søren Kierkegaard'],
  ].map(([text, author]) => ({ text, author: author || P }));

  const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  // Samme citat hele dagen på alle skærme: datoen vælger (springer 17 frem, så naboer i listen ikke følger hinanden)
  const local = (key) => LOCAL[(Math.round(Date.parse(key) / 864e5) * 17) % LOCAL.length];

  let current = null, lastTry = 0, busy = false;
  function show(q) {
    current = q;
    const el = $('#quote');
    if (!el) return;
    el.innerHTML = `<span class="q-text">“${esc(q.text)}”</span><span class="q-author">${esc(q.author)}</span>`;
    el.hidden = false;
  }

  async function refresh() {
    const key = dayKey();
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(KEY)); } catch {}
    if (saved && saved.day === key) { if (!current || current.day !== key) show(saved); return; }
    if (!current || current.day !== key) show({ ...local(key), day: key });
    if (busy || !window.Auth.user || Date.now() - lastTry < 36e5) return; // kun når man er logget ind, og højst ét forsøg i timen
    busy = true; lastTry = Date.now();
    try {
      const { data, error } = await window.sb.functions.invoke('citat', { method: 'GET' });
      if (!error && data && data.text && data.day === key) {
        localStorage.setItem(KEY, JSON.stringify(data));
        show(data);
      }
    } catch {} finally { busy = false; }
  }

  document.addEventListener('click', (e) => {
    if (!current || !e.target.closest('#quote')) return;
    const src = current.original
      ? `<p class="q-orig">“${esc(current.original)}”</p><p class="q-src">Citat fra <a href="https://zenquotes.io/" target="_blank" rel="noopener">ZenQuotes API</a>, oversat til dansk.</p>` : '';
    detail('💬 Dagens citat', `<p class="q-big">“${esc(current.text)}”</p><p class="q-by">${esc(current.author)}</p>${src}`);
  });

  show({ ...local(dayKey()), day: dayKey() });
  window.Auth.onReady(refresh);
  setInterval(refresh, 60000);
})();
