# bambu-sync: 3D-printeren på dashboardet

Læser en Bambu Lab X1C over hjemmenettet og lægger status i Supabase til siden 🖨️ 3D-print.

- **Status** (MQTT, port 8883): fremdrift, lag, temperaturer, blæsere, AMS, låge, wifi og fejl → `bambu_data`.
- **Hvert print** → `bambu_prints`. Gram, forhåndsbillede og lagene til 3D-modellen læses fra printfilen på SD-kortet (FTPS, port 990).
- **Slutbillede**: ét billede fra kameraet med ffmpeg, når printet er slut → `bambu_images`.
- **Kamera**: adressen skrives til `~/.config/unifi-sync/extra-streams.json`, og unifi-sync giver den til go2rtc.
- **Lyset** er det eneste, der kan styres. Pause, stop og temperatur kræver Bambus godkendelse fra firmware 01.08.05.00. Printeren bliver på Bambus sky, så Bambu Handy virker som før.

## Sådan kommer den i gang

1. Slå **LAN Only Liveview** til på printerens skærm (Indstillinger → Generelt). Det er ikke det samme som LAN-tilstand.
2. Kør install.sh (se toppen af filen), og kør også unifi-sync's install.sh igen, så kameraet kommer med.
3. Udfyld `~/.config/bambu-sync/env` med IP, Access Code og serienummer.
4. `bambu-sync test` viser, hvad printeren svarer. Derefter `bambu-sync restart`.

Giv printeren en fast IP i routeren. Ellers mister dashboardet den, når adressen skifter.
