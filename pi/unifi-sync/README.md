# UniFi-tjenesten (Raspberry Pi)

Giver fanen **📹 Protect** på dashboardet live view af kameraerne og status fra UniFi OS-konsollen
(192.168.1.27). Den består af to små tjenester på Pi'en:

| Tjeneste | Gør |
|---|---|
| `unifi-sync` | Henter hvert minut status fra Protect (kameraer, NVR) og Network (enheder, klienter, wifi) via de officielle integrations-API'er og lægger den i Supabase-tabellen `unifi_data`. Slår RTSPS til på kameraerne og skriver go2rtc's opsætning. |
| `go2rtc` | Henter kameraernes RTSPS-stream fra Protect og sender den videre til browseren (fMP4 over WebSocket) på port 1984. Ingen omkodning, så Pi'en bruger næsten ingen CPU på det. |

Hvorfor via Pi'en? Dashboardet hentes over HTTPS fra GitHub Pages. Derfra må browseren ikke kalde
konsollen direkte (selvsigneret certifikat, ingen CORS), og API-nøglen må ikke ligge i det offentlige repo.
Nøglen ligger kun i `~/.config/unifi-sync/env` på Pi'en. Videoen går aldrig via Supabase eller internettet.

- **Køkkenskærmen** (Chromium på Pi'en) viser live video direkte fra `localhost:1984`.
- **Andre enheder hjemme** (mobil, pc) viser status og et link "Åbn live i ny fane" til
  `http://bronimodashboard.local:1984/stream.html?src=…`. Chrome kan også prøve "▶ Vis live her".
- **Hjemmefra** vises kun status, ikke video.

## 1. Lav en API-nøgle i UniFi

1. Åbn https://192.168.1.27 og log ind.
2. **Indstillinger → Control Plane → Integrations → Create API Key**. Kald den `dashboard`.
3. Kopiér nøglen (den vises kun én gang).

## 2. Installér på Pi'en (PowerShell: `ssh bronimo@bronimodashboard.local`)

Kør én kommando ad gangen:

```bash
curl -fsSL https://raw.githubusercontent.com/Bronimo25/BronimoDashboard/main/pi/unifi-sync/install.sh | bash
nano ~/.config/unifi-sync/env      # indsæt API-nøglen og Supabase-adgangskoden (samme som i aula-sync)
source ~/.profile                  # så kommandoen unifi-sync kan findes
unifi-sync test                    # viser kameraer, enheder og evt. fejl
unifi-sync restart                 # starter tjenesterne med de nye indstillinger
sudo reboot                        # én gang, så Chromium læser den nye politik
```

Installationen beder om din adgangskode én gang (sudo), fordi den lægger en Chromium-politik i
`/etc/chromium/policies/managed/bronimo-protect.json`. Den giver `https://home.bronimo.dk` lov til at hente
video fra Pi'en selv, så Chromium ikke spørger om "adgang til enheder på lokalnetværket".

### Temperatur (valgfrit)

Temperaturen findes ikke i UniFi's officielle API, kun i det ældre `stat/device`. `unifi-sync test` viser,
om API-nøglen giver adgang dertil. Gør den ikke, så lav en lokal bruger på konsollen med rollen
**Kun visning** (View Only) og skriv den i `UNIFI_USERNAME`/`UNIFI_PASSWORD` i env-filen.

### Gæste-wifi-vouchers

Knappen **＋ Ny voucher** på Protect-fanen skriver en anmodning i `unifi_data` (`voucher_request`).
`unifi-sync` får besked med det samme via Supabase Realtime (og kigger selv hvert 3. sekund, hvis den forbindelse er nede), laver voucheren med Network-API'et
(`POST /v1/sites/{site}/hotspot/vouchers`) og svarer i nøglen `voucher`. Det kræver, at gæstenettet
bruger Hotspot-portalen med voucher-login (UniFi Network → Hotspot / Insights → Hotspot Manager).

## Daglig brug

| Kommando | Gør |
|---|---|
| `unifi-sync test` | Tjekker API-nøglen og viser hvad konsollen svarer (skriver intet til Supabase) |
| `unifi-sync run` | Henter og sender til dashboardet nu |
| `unifi-sync status` | Status for begge tjenester |
| `unifi-sync log` | De seneste log-linjer |
| `unifi-sync restart` | Genstarter begge tjenester |

## Fejlfinding

- **401 fra Protect eller Network**: nøglen er forkert, eller den har ikke adgang til den app. Lav en ny under
  Control Plane → Integrations.
- **"go2rtc kører ikke"** på fanen: `unifi-sync status` og `unifi-sync log`.
- **Sort billede på køkkenskærmen**: åbn `http://localhost:1984` i Chromium på Pi'en. Virker videoen dér,
  er det Chromium-politikken: tjek at filen findes og genstart Pi'en.
- go2rtc lytter på port 1984 på hjemmenettet. Køkkenskærmen (localhost) skal ikke logge ind; alle andre enheder
  skal bruge brugeren `bronimo` og adgangskoden i `~/.config/unifi-sync/go2rtc-password`. `unifi-sync` laver
  koden første gang og lægger den i `unifi_data`, så dashboardet selv bruger den. Ny kode: slet filen og kør
  `unifi-sync restart`. Kun afspilning er åben; go2rtc's opsætning kan ikke ses eller ændres over nettet.
