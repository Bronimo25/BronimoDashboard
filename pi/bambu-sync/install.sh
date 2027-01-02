#!/usr/bin/env bash
# Installerer 3D-printerens tjeneste på Raspberry Pi'en (som brugeren, ikke root).
# Kør:  curl -fsSL https://raw.githubusercontent.com/Bronimo25/BronimoDashboard/main/pi/bambu-sync/install.sh | bash
set -euo pipefail
BRANCH="${BAMBU_SYNC_BRANCH:-main}"
RAW="https://raw.githubusercontent.com/Bronimo25/BronimoDashboard/${BRANCH}/pi/bambu-sync"
APP="$HOME/bambu-sync"
CONF="$HOME/.config/bambu-sync"

echo "▶ Henter filer til $APP"
mkdir -p "$APP" "$CONF" "$HOME/.local/bin" "$HOME/.config/systemd/user"
curl -fsSL "${RAW%/*}/common/supabase_live.py" -o "$APP/supabase_live.py"
curl -fsSL "$RAW/bambu_sync.py" -o "$APP/bambu_sync.py"
curl -fsSL "$RAW/bambu-sync" -o "$HOME/.local/bin/bambu-sync"
curl -fsSL "$RAW/bambu-sync.service" -o "$HOME/.config/systemd/user/bambu-sync.service"
chmod +x "$HOME/.local/bin/bambu-sync"

if ! command -v ffmpeg >/dev/null; then
  echo "▶ Installerer ffmpeg til slutbilledet (kræver din adgangskode)"
  sudo apt-get install -y ffmpeg
fi

if [ ! -f "$CONF/env" ]; then
  (umask 077; curl -fsSL "$RAW/env.example" -o "$CONF/env")
  # Supabase-kontoen er den samme som i unifi-sync, så den skal ikke skrives igen
  if [ -f "$HOME/.config/unifi-sync/env" ]; then
    sed -i '/^SUPABASE_/d' "$CONF/env"
    grep '^SUPABASE_' "$HOME/.config/unifi-sync/env" >> "$CONF/env" || true
  fi
  echo "▶ Oprettede $CONF/env"
fi

echo "▶ Slår tjenesten til (kører også når du ikke er logget ind)"
loginctl enable-linger "$USER" >/dev/null 2>&1 || sudo loginctl enable-linger "$USER"
systemctl --user daemon-reload
systemctl --user enable bambu-sync.service
if grep -q '^BAMBU_ACCESS_CODE=.\+' "$CONF/env" && grep -q '^SUPABASE_PASSWORD=.\+' "$CONF/env"; then
  systemctl --user restart bambu-sync.service
fi

echo "✅ Færdig. Næste trin: udfyld $CONF/env, kør: bambu-sync test, og derefter: bambu-sync restart"
