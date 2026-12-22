// Simpel service worker: netværk først, cache som fallback (skærmen kører videre hvis nettet driller).
const CACHE = 'bronimo-home-v122';
const ASSETS = ['./', 'index.html', 'styles.css', 'app.js', 'theme.js', 'config.js', 'vendor/supabase-2.121.0.js', 'homey.js', 'robot.js', 'auth.js', 'passkey.js', 'bronimo-settings.js', 'bronimo-sheet.js', 'calendar.js', 'shopping.js', 'tilbud.js', 'energy.js', 'insight.js', 'fluidra.js', 'xpeng.js', 'music.js', 'weather.js', 'quote.js', 'chores.js', 'aarshjul.js', 'todo-logic.js', 'todo.js', 'planlaeg.js', 'skole.js', 'skole-fane.js', 'protect.js', 'goals.js', 'mad-maal.js', 'mad.js', 'kb.js', 'assistant.js', 'beskeder.js', 'mobile.js', 'emoji.js', 'emoji-picker.js', 'emoji-data.js', 'manifest.webmanifest', 'fonts/fraunces.woff2', 'icons/icon.svg', 'icons/stores/rema1000.dk.png', 'icons/stores/netto.dk.png', 'icons/stores/superbrugsen.dk.png', 'icons/stores/lidl.dk.png', 'icons/stores/foetex.dk.png', 'icons/stores/bilka.dk.png', 'icons/stores/jysk.dk.png', 'icons/stores/harald-nyborg.dk.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    // no-cache: spørg altid serveren (GitHub Pages cacher filer i 10 min), så html og js ikke kommer fra hver sin version
    fetch(e.request, { cache: 'no-cache' }).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request))
  );
});
