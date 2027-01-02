# Bronimo Home Dashboard

Familiedashboard til en 27" touchskærm (liggende, fuldskærm). Statisk HTML/CSS/JS som PWA, klar til GitHub Pages.

## Felter
- **Familiens kalender** – iCloud-kalendere via CalDAV gennem Supabase-funktionen `kalender`
- **Madplan** – ugens retter fra madappen (`meal_*`) og iCloud-kalenderen "Madplan"
- **Indkøb** – live-synk med indkøbsappen (Supabase `shopping_*`, Realtime)
- **Smart home** – lys og enheder fra Homey Pro lokalt eller via Homeys sky (eksempeldata indtil Homey er sat op)
- **Faner** – Mad, Tilbud, Planlæg, Årshjul, Opgaver, Skole, Goals, Smarthome, Insight (strøm og grafer), Pool, Xpeng, Musik, Automation, 3D-print (Bambu Lab X1C) og Protect (kameraer)
- **Stemmeassistent** – Claude og ElevenLabs gennem Supabase-funktionen `assistent`

## Kør lokalt
```
python3 -m http.server 8000
```
Åbn http://localhost:8000.

## Opsætning
- `config.js` – Supabase URL og offentlig nøgle. Ingen hemmeligheder her: repoet er offentligt.
- Homey Pro sættes op på skærmen under ⚙️ Indstillinger → Forbindelser: IP-adresse og API-nøgle (my.homey.app → Indstillinger → API-nøgler, med adgang til at se og styre enheder). Gemmes krypteret i Supabase Vault (rpc homey_get_config/homey_set_config, kun allowed_users) med en lokal kopi i localStorage og kaldes via `https://<ip-med-bindestreger>.homey.homeylocal.com`.
- GitHub Pages: Settings → Pages → deploy fra `main` / root. Domænet er `home.bronimo.dk` (se `CNAME`).

## Opbygning
Ingen build: filerne i roden er siden.
- `index.html`, `styles.css` – hele siden og al styling. Mobil-CSS ligger i blokke med `@media (max-width: 768px)`.
- `app.js` – ur, faner og Smarthome. `window.Dash` har de fælles hjælpere, som de andre filer bruger.
- Én fil pr. fane/widget: `calendar.js` (kalender, madplan, affald), `kalender-rediger.js` (ret, opret og slet aftaler), `shopping.js`, `tilbud.js`, `weather.js`, `todo.js`, `chores.js` (opgaver og morgen-checkliste), `imorgen.js` (I morgen-kortet fra kl. 12: vejr, aftensmad og det, der skal huskes; aftalerne står i kalenderen), `mad.js` og `mad-maal.js`, `planlaeg.js`, `aarshjul.js`, `goals.js`, `skole.js` og `skole-fane.js` (Aula), `energy.js`, `insight.js`, `robot.js`, `music.js`, `xpeng.js`, `fluidra.js` (pool), `mower.js` (robotklipper), `protect.js` (kameraer), `printer.js` og `printer-tegning.js` (3D-printeren), `assistant.js` (stemme).
- `layout.js` – træk og slip på alle sider: kort, enheder og menupunkter. Layoutet gemmes i tabellen `homey_layout` (rækkerne `ui-stor`, `ui-staaende` og `ui-mobil:<navn>`). En ny side kan flyttes uden videre, når dens kort er `.card` direkte i `main.grid`; ellers tilføjes den i `SCOPES`. Et nyt menupunkt skal stå i `#tabs` (index.html) og i `TABS` (mobile.js).
- `mobile.js` – mobilens layout (bundbjælke, I dag-kort). Gør ingenting på køkkenskærmen.
- `indstillinger.js` – siden ⚙️ Indstillinger: faner, temavælger og pynten på alle sider. En ny indstilling er en `.set-card` med `data-side` i index.html. Felter fyldes ved hændelsen `dash:settings`, som sendes, hver gang siden åbnes.
- `hoejtider.js` – højtidstemaerne: tegninger, farver og datoer. Valget ligger pr. skærm i localStorage (`bronimo.hoejtid`), og `theme.js` lægger farverne på.
- `beskeder.js` – beskedlinjen i toppen på store skærme, hvileskærmen om dagen og kortene på natteskærmen.
- Fælles: `homey.js` (Homeys API), `auth.js`, `passkey.js` (Face ID), `bronimo-settings.js` og `bronimo-sheet.js` (grundindstillinger og ark), `theme.js` (farver og `People.color(navn)`, familiens personfarver; selve farverne står øverst i `styles.css`), `kb.js` (skærmtastatur), `datovaelger.js` (stor dato- og tidsvælger til alle `type="date"` og `type="time"`), `emoji*.js`.
- `sw.js` – offline-cache. Nye filer skal med i `ASSETS`, og `CACHE`-nummeret hæves ved ændringer (testene fanger glemte filer).
- `mad-maal.js` er den samme fil som i madappen (`Bronimo25/mad`); ret begge steder.
- `vendor/` – Supabase-biblioteket i en fast version. Opdatér ved at hente `dist/umd/supabase.js` fra npm-pakken `@supabase/supabase-js` og rette navnet i `index.html` og `sw.js`.
- `supabase/functions` og `supabase/migrations` – serverdelen (se Udrulning).
- `pi/` – små tjenester på Raspberry Pi'en (kameraer, Aula, Sonos, 3D-printer, vækkeord, backup).

## Hurtig i Safari
Safari er længere om at tegne end Chrome, så: skriv med `Dash.setHtml(el, html)`, der springer uændret indhold over, og mål ikke kort forfra ved hvert faneskift.
Hold skyggerne på de to lette trin i styles.css, og lad ikke noget bevæge sig bag kortene, mens siden er i brug (drysset holder selv pause).

## Udrulning
- **Hjemmesiden** udrulles af sig selv, når der merges til `main`. Køkkenskærmen henter selv den nye udgave.
- **Edge-funktioner og migrationer** udrulles ikke af et merge. Det gøres særskilt i Supabase (projektet `budgetoverblik`): `supabase functions deploy <navn>`, og SQL-filen køres i SQL Editor.
  `enode`, `fluidra`, `navimow`, `tilbud` og `indkob-push` skal udrulles med `--no-verify-jwt`, ellers afvises de automatiske kald uden login. `kalender` og `assistent` skal beholde JWT-tjekket.
- **`pi/`** opdateres på Raspberry Pi'en med `install.sh` i den enkelte mappe.

## Test
```
cd tests && npm install && node --test
```
Kræver Node 22.18 eller nyere. Testene bruger hverken net, Supabase eller Homey.
- `enode-guard` – prisvagten til bilen
- `kalender-write`, `kalender-hent` – rettelse, oprettelse og læsning af kalenderaftaler, Outlook-links og cache
- `mad-maal` – portioner og dagsmål
- `homey` – adresser og skift mellem lokalt netværk og cloud
- `widgets` – regler for vejr, todo, tilbud, strømpris, kalender, affald og farver
- `skole` – hvilke Aula-tekster der sendes til Claude, og hvilke forslag der gemmes
- `navimow` – robotklipperen: svar fra Navimow, login, styring og kortets tekster
- `filer` – at `index.html` og `sw.js` passer med filerne i repoet

`browser.mjs` indlæser sidens filer i Node med en attrap af siden, så funktionerne kan testes uden ombygning.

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
