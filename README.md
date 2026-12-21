# Bronimo Home Dashboard

Familiedashboard til en 27" touchskærm (liggende, fuldskærm). Statisk HTML/CSS/JS som PWA, klar til GitHub Pages.

## Felter
- **Familiens kalender** – iCloud-kalendere via CalDAV gennem Supabase-funktionen `kalender`
- **Madplan** – ugens retter fra madappen (`meal_*`) og iCloud-kalenderen "Madplan"
- **Indkøb** – live-synk med indkøbsappen (Supabase `shopping_*`, Realtime)
- **Smart home** – lys og enheder fra Homey Pro lokalt eller via Homeys sky (eksempeldata indtil Homey er sat op)
- **Faner** – Mad, Tilbud, Planlæg, Årshjul, Opgaver, Goals, Smarthome (strøm, pool, bil, musik) og Protect (kameraer)
- **Stemmeassistent** – Claude og ElevenLabs gennem Supabase-funktionen `assistent`

## Kør lokalt
```
python3 -m http.server 8000
```
Åbn http://localhost:8000.

## Opsætning
- `config.js` – Supabase URL og offentlig nøgle. Ingen hemmeligheder her: repoet er offentligt.
- Homey Pro sættes op på skærmen under ⚙️: IP-adresse og API-nøgle (my.homey.app → Indstillinger → API-nøgler, med adgang til at se og styre enheder). Gemmes krypteret i Supabase Vault (rpc homey_get_config/homey_set_config, kun allowed_users) med en lokal kopi i localStorage og kaldes via `https://<ip-med-bindestreger>.homey.homeylocal.com`.
- GitHub Pages: Settings → Pages → deploy fra `main` / root. Domænet er `home.bronimo.dk` (se `CNAME`).

## Opbygning
- `*.js` i roden: én fil pr. fane/widget, ingen build. `window.Dash` (app.js) har de fælles hjælpere.
- `vendor/` – Supabase-biblioteket i en fast version. Opdatér ved at hente `dist/umd/supabase.js` fra npm-pakken `@supabase/supabase-js` og rette navnet i `index.html` og `sw.js`.
- `supabase/functions` og `supabase/migrations` – serverdelen. Ændringer skal deployes/køres i Supabase; et merge gør det ikke.
- `pi/` – små tjenester på Raspberry Pi'en (kameraer, Aula, Sonos, vækkeord, backup).

## Test
```
cd tests && npm ci && npm test
```
Tester prisvagten til bilen og rettelse af kalenderaftaler. Kræver Node 22.18 eller nyere.

## Touch
Ingen zoom (viewport + gesture-blokering), store touchmål (min. 72px), ingen tekstmarkering eller højreklik-menu.

## Login
Hele dashboardet ligger bag Supabase-login (projektet `budgetoverblik`). Kun e-mails i `allowed_users` kommer ind. Skærmen logger ind én gang og bliver husket.
Bemærk: GitHub Pages er offentligt, så sidens kode kan ses af alle. Data (kalender, indkøb) og hemmeligheder kræver login.

## Kalender
`supabase/functions/kalender` taler CalDAV med iCloud. Apple-ID og en app-specifik adgangskode (appleid.apple.com → Log ind og sikkerhed → App-specifikke adgangskoder) indtastes på dashboardet under ⚙️.
De gemmes krypteret i Supabase Vault via `kalender_set_credentials()` (se `supabase/migrations`), som kun edge-funktionen (service_role) kan kalde. Adgangskoden sendes aldrig tilbage til browseren.
Funktionen svarer kun brugere i `allowed_users` og cacher i 5 minutter. Hvilke kalendere der vises vælges pr. skærm.

## Opgaver og belønninger
Fanen ⭐ Opgaver viser dagens opgaver pr. barn. Et tryk giver stjerner, og belønninger indløses, når der er stjerner nok (en voksen bekræfter). Opgaver, belønninger og børn rettes under ✏️ Rediger. Data ligger i Supabase-tabellerne `chores_*` (kun `allowed_users`), saldo i viewet `chores_balance`.
