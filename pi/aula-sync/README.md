# Aula-tjenesten (Raspberry Pi)

Henter Filippas og Williams Aula-data (skema, lektier, ugeplaner, ulæste beskeder) hver halve
time kl. 6–22 og lægger dem i Supabase-tabellen `aula_data`. Dashboardet viser dem i kortet og på fanen 🎒 Skole.

Til fanen hentes også teksten i de nyeste beskedtråde (ikke følsomme) og opslag. Bagefter kalder tjenesten
Supabase-funktionen `skole`, som sender de nye tekster til Claude og gemmer forslag til kalender, todo og
pakkeliste. Intet oprettes, før en voksen godkender det på dashboardet. Hentningen markerer ikke beskeder som læst.

Trykker man **✓ Markér som læst** på en besked på Skole-fanen, markerer `aula-login`-tjenesten tråden som
læst i Aula for den forælder, Pi'en er logget ind som. Opslag kan ikke markeres.

**🤒 Meld syg** (i dag, kan trækkes tilbage med Meld rask) og **📅 Meld fravær** (periode, kan kun ændres i
Aula-appen) sendes af samme tjeneste efter en bekræftelse på skærmen. Hver melding sendes højst én gang,
og aldrig hvis den er over 3 minutter gammel. Institutionen kan have slået muligheden fra.

Bygger på den uofficielle pakke [`aula`](https://pypi.org/project/aula/) (låst til 1.28.1).
Login sker med jeres eget MitID som forælder. Tokenet ligger kun i `~/.config/aula/tokens.json` på Pi'en.

## Installation (ssh til Pi'en som bronimo)

```bash
curl -fsSL https://raw.githubusercontent.com/Bronimo25/BronimoDashboard/main/pi/aula-sync/install.sh | bash
nano ~/.config/aula-sync/env      # udfyld MitID-brugernavn og Supabase-adgangskode
source ~/.profile                 # så kommandoen aula-sync kan findes
aula-sync login                   # scan QR-koden med MitID-appen og godkend
```

## Daglig brug

| Kommando | Gør |
|---|---|
| `aula-sync run` | Henter nu |
| `aula-sync status` | Viser timeren og sidste kørsel |
| `aula-sync log` | Viser de seneste log-linjer |
| `aula-sync login` | Ny MitID-godkendelse (når dashboardet beder om det) |

Nyt login kan også startes fra dashboardet: ⚙️ → Aula → "Log ind på Aula med MitID" (eller tryk på den gule linje på Skole-kortet). Tjenesten `aula-login` kører hele tiden, får besked om anmodningen via Supabase Realtime (ellers inden for 10 sekunder), og skærmen viser QR-koden, som scannes og godkendes i MitID-appen.

Udløber MitID-sessionen, starter tjenesten ikke selv et login. Den skriver `needs_mitid` i Supabase,
og Skole-kortet viser en gul linje.
