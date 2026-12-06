# Bronimo Home Dashboard

Familiedashboard til en 27" touchskærm (liggende, fuldskærm). Statisk HTML/CSS/JS som PWA, klar til GitHub Pages.

## Felter
- **Familiens kalender** – iCloud-kalendere (ICS) hentet via Supabase-funktionen `kalender`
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
- Homey Pro sættes op på skærmen under ⚙️: IP-adresse og API-nøgle (my.homey.app → Indstillinger → API-nøgler, med adgang til at se og styre enheder). Gemmes kun i browserens localStorage og kaldes via `https://<ip-med-bindestreger>.homey.homeylocal.com`.
- GitHub Pages: Settings → Pages → deploy fra `main` / root. Domænet er `home.bronimo.dk` (se `CNAME`).

## Touch
Ingen zoom (viewport + gesture-blokering), store touchmål (min. 72px), ingen tekstmarkering eller højreklik-menu.

## Login
Hele dashboardet ligger bag Supabase-login (projektet `budgetoverblik`). Kun e-mails i `allowed_users` kommer ind. Skærmen logger ind én gang og bliver husket.
Bemærk: GitHub Pages er offentligt, så sidens kode kan ses af alle. Data (kalender, indkøb) og hemmeligheder kræver login.

## Kalender
`supabase/functions/kalender` henter ICS-links fra hemmeligheden `KALENDER_FEEDS`, én kalender pr. linje:
```
Familie|#4ade80|webcal://p123-caldav.icloud.com/published/2/...
Rune|#f472b6|webcal://...
```
Funktionen svarer kun brugere i `allowed_users`, udfolder gentagelser og cacher i 5 minutter.
