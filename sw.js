// Simpel service worker: sidens kode hentes fra netværket først med cache som fallback (skærmen kører videre hvis nettet
// driller). Billeder, skrifttyper og vendor/ ændrer sig ikke under samme navn og tages fra cachen, når de er der.
const CACHE = 'bronimo-home-v145';
const FAST = 'bronimo-fast-v1'; // overlever nye udgaver; hæv nummeret, hvis et billede ændres under samme navn
const ASSETS = ['./', 'index.html', 'styles.css', 'app.js', 'layout.js', 'hoejtider.js', 'theme.js', 'indstillinger.js', 'config.js', 'vendor/supabase-2.121.0.js', 'homey.js', 'robot.js', 'auth.js', 'passkey.js', 'bronimo-settings.js', 'bronimo-sheet.js', 'calendar.js', 'kalender-rediger.js', 'shopping.js', 'tilbud.js', 'energy.js', 'insight.js', 'fluidra.js', 'mower.js', 'xpeng.js', 'music.js', 'automation.js', 'weather.js', 'quote.js', 'imorgen.js', 'chores.js', 'aarshjul.js', 'todo-logic.js', 'todo.js', 'planlaeg.js', 'skole.js', 'skole-fane.js', 'protect.js', 'printer-tegning.js', 'printer.js', 'goals.js', 'mad-maal.js', 'mad.js', 'kb.js', 'datovaelger.js', 'assistant.js', 'beskeder.js', 'mobile.js', 'emoji.js', 'emoji-picker.js', 'emoji-data.js', 'manifest.webmanifest', 'fonts/fraunces.woff2', 'icons/icon.svg', 'icons/stores/rema1000.dk.png', 'icons/stores/netto.dk.png', 'icons/stores/superbrugsen.dk.png', 'icons/stores/lidl.dk.png', 'icons/stores/foetex.dk.png', 'icons/stores/bilka.dk.png', 'icons/stores/jysk.dk.png', 'icons/stores/harald-nyborg.dk.png'];

const isFast = (url) => /^\/(emoji|fonts|icons|vendor)\//.test(url.pathname);
const keep = (name, req, res) => { if (res.ok) { const copy = res.clone(); caches.open(name).then((c) => c.put(req, copy)).catch(() => {}); } return res; };

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== FAST).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (isFast(url)) {
    e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then((res) => keep(FAST, e.request, res))));
    return;
  }
  e.respondWith(
    // no-cache: spørg altid serveren (GitHub Pages cacher filer i 10 min), så html og js ikke kommer fra hver sin version
    fetch(e.request, { cache: 'no-cache' }).then((res) => keep(CACHE, e.request, res)).catch(() => caches.match(e.request))
  );
});
