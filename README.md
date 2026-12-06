# Bronimo Home Dashboard

Familiedashboard til en 27" touchskærm (liggende, fuldskærm). Statisk HTML/CSS/JS som PWA, klar til GitHub Pages.

## Felter
- **Familiens kalender** – iCloud-kalendere via CalDAV gennem Supabase-funktionen `kalender`
- **Madplan** – ugens retter, dagens ret fremhævet (pladsholderdata)
- **Indkøb** – live-synk med indkøbsappen (Supabase `shopping_*`, Realtime)
- **Smart home** – lys og enheder fra Homey Pro via den lokale API (eksempeldata indtil Homey er sat op)

## Kør lokalt
```
python3 -m http.server 8000
```
Åbn http://localhost:8000.

## Opsætning
- `config.js` – Supabase URL/nøgle (tom indtil videre). Ingen hemmeligheder her: repoet er offentligt.
- Homey Pro sættes op på skærmen under ⚙️: IP-adresse og API-nøgle (my.homey.app → Indstillinger → API-nøgler, med adgang til at se og styre enheder). Gemmes krypteret i Supabase Vault (rpc homey_get_config/homey_set_config, kun allowed_users) med en lokal kopi i localStorage og kaldes via `https://<ip-med-bindestreger>.homey.homeylocal.com`.
- GitHub Pages: Settings → Pages → deploy fra `main` / root. Domænet er `home.bronimo.dk` (se `CNAME`).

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
