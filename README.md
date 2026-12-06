# Bronimo Home Dashboard

Familiedashboard til en 27" touchskærm (liggende, fuldskærm). Statisk HTML/CSS/JS som PWA, klar til GitHub Pages.

## Felter
- **Familiens kalender** – uge/i dag (pladsholderdata)
- **Madplan** – ugens retter, dagens ret fremhævet (pladsholderdata)
- **Indkøb** – tilføj, kryds af, ryd købte (gemmes lokalt indtil Supabase kobles på)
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
