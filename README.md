# Bronimo Home Dashboard

Familiedashboard til en 27" touchskærm (liggende, fuldskærm). Statisk HTML/CSS/JS som PWA, klar til GitHub Pages.

## Felter
- **Familiens kalender** – uge/i dag (pladsholderdata)
- **Madplan** – ugens retter, dagens ret fremhævet (pladsholderdata)
- **Indkøb** – tilføj, kryds af, ryd købte (gemmes lokalt indtil Supabase kobles på)
- **Smart home** – enheder og flows til Homey Pro (pladsholder)

## Kør lokalt
```
python3 -m http.server 8000
```
Åbn http://localhost:8000.

## Opsætning
- `config.js` – Supabase URL/nøgle og Homey-indstillinger (tomme indtil videre).
- GitHub Pages: Settings → Pages → deploy fra `main` / root. Tilføj en `CNAME`-fil med subdomænet når det er valgt.

## Touch
Ingen zoom (viewport + gesture-blokering), store touchmål (min. 72px), ingen tekstmarkering eller højreklik-menu.
