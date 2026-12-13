# Søg i Apple Music fra Sonos-fanen (Raspberry Pi)

Hverken Sonos' officielle API eller Homey kan søge efter musik. Denne lille tjeneste på Pi'en gør det muligt:

- Søgningen bruger Apples gratis **iTunes Search API** (hele Apple Music-kataloget, ingen konto eller nøgle).
- Det valgte nummer eller album startes direkte på Sonos via højttalernes **lokale UPnP-API** med jeres Apple Music-konto,
  som allerede ligger i Sonos-appen. Kontoens serienummer aflæses af jeres Sonos-favoritter.
- Tjenesten lytter kun på `http://localhost:8768`, så kun køkkenskærmen selv kan bruge den. Derfor vises **🔍 Søg i Apple Music**
  kun på køkkenskærmen. Alt andet på 🎵 Musik-fanen (afspilning, lydstyrke, grupper, favoritter) går gennem Homey og virker overalt.

Det er en uofficiel vej (samme som fx node-sonos-http-api bruger), så en Sonos-opdatering kan i værste fald ødelægge den.

## Installér (PowerShell: `ssh bronimo@bronimodashboard.local`)

Kør én kommando ad gangen:

```bash
curl -fsSL https://raw.githubusercontent.com/Bronimo25/BronimoDashboard/main/pi/sonos-search/install.sh | bash
source ~/.profile        # så kommandoen sonos-search kan findes
sonos-search test        # viser rum, Apple Music-konto og en prøvesøgning
sudo reboot              # én gang, så Chromium læser den nye politik
```

## Daglig brug

| Kommando | Gør |
|---|---|
| `sonos-search test` | Finder højttalerne, Apple Music-kontoen og prøver en søgning |
| `sonos-search rooms` | Viser rum og grupper |
| `sonos-search søg kygo` | Søger fra kommandolinjen |
| `sonos-search status` / `log` / `restart` | Tjenestens status, log og genstart |

## Hvis noget driller (`nano ~/.config/sonos-search/env`)

- **Finder ingen højttalere:** sæt `SONOS_IPS` til højttalernes IP-adresser (Sonos-appen → Indstillinger → System → Om mit system).
- **Sonos siger fejl 800 eller 714 ved afspilning:** Apple Music-kontoen blev ikke genkendt. Gem en Apple Music-playliste eller et album
  som favorit i Sonos-appen og kør `sonos-search restart`, eller sæt `SONOS_APPLE_SN` (tallet efter `sn=` i en favorits adresse).
