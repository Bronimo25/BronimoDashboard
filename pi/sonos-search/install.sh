#!/usr/bin/env bash
# Installerer Sonos-søgningen (Apple Music) på Raspberry Pi'en (som brugeren, ikke root).
# Kør:  curl -fsSL https://raw.githubusercontent.com/Bronimo25/BronimoDashboard/main/pi/sonos-search/install.sh | bash
set -euo pipefail
BRANCH="${SONOS_SEARCH_BRANCH:-main}"
RAW="https://raw.githubusercontent.com/Bronimo25/BronimoDashboard/${BRANCH}/pi/sonos-search"
APP="$HOME/sonos-search"
CONF="$HOME/.config/sonos-search"

echo "▶ Henter filer til $APP"
mkdir -p "$APP" "$CONF" "$HOME/.local/bin" "$HOME/.config/systemd/user"
curl -fsSL "${RAW%/*}/common/supabase_live.py" -o "$APP/supabase_live.py"
curl -fsSL "$RAW/sonos_search.py" -o "$APP/sonos_search.py"
curl -fsSL "$RAW/sonos-search" -o "$HOME/.local/bin/sonos-search"
curl -fsSL "$RAW/sonos-search.service" -o "$HOME/.config/systemd/user/sonos-search.service"
chmod +x "$HOME/.local/bin/sonos-search"
[ -f "$CONF/env" ] || { curl -fsSL "$RAW/env.example" -o "$CONF/env"; chmod 600 "$CONF/env"; }

echo "▶ Giver dashboardet lov til at tale med tjenesten i Chromium (kræver din adgangskode)"
sudo mkdir -p /etc/chromium/policies/managed
curl -fsSL "$RAW/chromium-policy.json" | sudo tee /etc/chromium/policies/managed/bronimo-sonos.json >/dev/null

echo "▶ Slår tjenesten til (kører også når du ikke er logget ind)"
loginctl enable-linger "$USER" >/dev/null 2>&1 || sudo loginctl enable-linger "$USER"
systemctl --user daemon-reload
systemctl --user enable sonos-search.service
systemctl --user restart sonos-search.service

echo "✅ Færdig. Tjek med: sonos-search test"
echo "   Genstart Pi'en én gang (sudo reboot), hvis 🔍 Søg ikke dukker op på Musik-fanen."
