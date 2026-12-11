# Vækkeord til stemmeassistenten (Raspberry Pi)

Gør, at køkkenskærmen lytter efter et vækkeord og så åbner en samtale med 🎙️-assistenten på dashboardet.

- Vækkeordet genkendes **lokalt på Pi'en** med [openWakeWord](https://github.com/dscripka/openWakeWord). Ingen lyd forlader huset, før vækkeordet er sagt.
- Når det er hørt, sender tjenesten kun beskeden `wake` til Chromium (http://localhost:8767/events). Dashboardet åbner så selv samtalen (ElevenLabs + Claude) og lukker den igen efter 20 sekunders stilhed.
- Mens en samtale er i gang, holder tjenesten pause, så assistentens egen stemme ikke vækker den.

Standard-vækkeordet er **"Hey Jarvis"** (engelsk, følger med openWakeWord). Andre indbyggede: `alexa`, `hey_mycroft`, `hey_rhasspy`.
Et dansk vækkeord (fx "Hej Bronimo") kræver, at man træner en egen model med openWakeWords træningsnotebook; den lægges så i
`WAKEWORD_MODEL` som sti til en `.onnx`-fil.

Uden mikrofon på Pi'en virker assistenten stadig med 🎙️-knappen i toppen af dashboardet (også på mobilen).

## Mikrofon og højttaler

- **Mikrofon:** en USB-konferencehøjttaler med indbygget ekkodæmpning er det letteste, fx Jabra Speak 410/510 eller Anker PowerConf S330 (mikrofon og højttaler i én). En simpel USB-mikrofon virker også, men hører dårligere på afstand.
- **Højttaler:** skærmens egen højttaler (via HDMI) eller konferencehøjttaleren.

## Installér (PowerShell: `ssh bronimo@bronimodashboard.local`)

Kør én kommando ad gangen:

```bash
curl -fsSL https://raw.githubusercontent.com/Bronimo25/BronimoDashboard/main/pi/wakeword/install.sh | bash
source ~/.profile        # så kommandoen wakeword kan findes
wakeword mic             # optager 4 sek. og afspiller dem igen
wakeword test            # viser scoren, mens du siger "Hey Jarvis"
sudo reboot              # én gang, så Chromium læser den nye politik
```

Slå derefter **⚙️ → 🎙️ Stemmeassistent → Vækkeord** til på køkkenskærmen.

Installationen lægger en Chromium-politik i `/etc/chromium/policies/managed/bronimo-assistent.json`, der giver
`https://home.bronimo.dk` lov til mikrofonen, til at afspille lyd uden tryk og til at tale med tjenesten på Pi'en,
så kiosken ikke spørger.

## Daglig brug

| Kommando | Gør |
|---|---|
| `wakeword test` | Viser scoren live, så du kan finde den rigtige tærskel |
| `wakeword mic` | Tjekker at mikrofonen virker |
| `wakeword status` | Kører tjenesten? |
| `wakeword log` | De seneste log-linjer |
| `wakeword restart` | Genstarter (efter ændringer i `~/.config/wakeword/env`) |

## Indstillinger (`nano ~/.config/wakeword/env`)

- `WAKEWORD_MODEL`: `hey_jarvis` eller sti til en egen `.onnx`
- `WAKEWORD_THRESHOLD`: 0,3–0,7. Reagerer den for sjældent, så sæt den ned; for tit, så op.
- `WAKEWORD_DEVICE`: mikrofonen (`arecord -L` viser dem). `default` virker normalt.
