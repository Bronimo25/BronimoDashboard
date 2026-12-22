#!/usr/bin/env bash
# Installerer UniFi-tjenesten (status + live view) på Raspberry Pi'en (som brugeren, ikke root).
# Kør:  curl -fsSL https://raw.githubusercontent.com/Bronimo25/BronimoDashboard/main/pi/unifi-sync/install.sh | bash
set -euo pipefail
BRANCH="${UNIFI_SYNC_BRANCH:-main}"
RAW="https://raw.githubusercontent.com/Bronimo25/BronimoDashboard/${BRANCH}/pi/unifi-sync"
APP="$HOME/unifi-sync"
CONF="$HOME/.config/unifi-sync"

echo "▶ Henter filer til $APP"
mkdir -p "$APP" "$CONF" "$HOME/.local/bin" "$HOME/.config/systemd/user"
curl -fsSL "${RAW%/*}/common/supabase_live.py" -o "$APP/supabase_live.py"
curl -fsSL "$RAW/unifi_sync.py" -o "$APP/unifi_sync.py"
curl -fsSL "$RAW/unifi-sync" -o "$HOME/.local/bin/unifi-sync"
curl -fsSL "$RAW/unifi-sync.service" -o "$HOME/.config/systemd/user/unifi-sync.service"
curl -fsSL "$RAW/go2rtc.service" -o "$HOME/.config/systemd/user/go2rtc.service"
chmod +x "$HOME/.local/bin/unifi-sync"

echo "▶ Henter go2rtc (live video)"
case "$(uname -m)" in
  aarch64|arm64) ARCH=arm64 ;;
  x86_64) ARCH=amd64 ;;
  *) ARCH=arm ;;
esac
curl -fsSL "https://github.com/AlexxIT/go2rtc/releases/latest/download/go2rtc_linux_${ARCH}" -o "$APP/go2rtc.new"
chmod +x "$APP/go2rtc.new" && mv "$APP/go2rtc.new" "$APP/go2rtc"
[ -f "$CONF/go2rtc.yaml" ] || printf 'api:\n  listen: "127.0.0.1:1984"\n  origin: "*"\nrtsp:\n  listen: ""\nstreams: {}\n' > "$CONF/go2rtc.yaml"

if [ ! -f "$CONF/env" ]; then
  curl -fsSL "$RAW/env.example" -o "$CONF/env"
  chmod 600 "$CONF/env"
  echo "▶ Oprettede $CONF/env – udfyld den med: nano $CONF/env"
fi

echo "▶ Giver dashboardet lov til at hente video fra Pi'en i Chromium (kræver din adgangskode)"
sudo mkdir -p /etc/chromium/policies/managed
curl -fsSL "$RAW/chromium-policy.json" | sudo tee /etc/chromium/policies/managed/bronimo-protect.json >/dev/null

echo "▶ Slår tjenesterne til (kører også når du ikke er logget ind)"
loginctl enable-linger "$USER" >/dev/null 2>&1 || sudo loginctl enable-linger "$USER"
systemctl --user daemon-reload
systemctl --user enable go2rtc.service unifi-sync.service
systemctl --user restart go2rtc.service
if grep -q '^UNIFI_API_KEY=.\+' "$CONF/env" && grep -q '^SUPABASE_PASSWORD=.\+' "$CONF/env"; then
  systemctl --user restart unifi-sync.service
fi

echo "✅ Færdig. Næste trin: udfyld $CONF/env, kør: unifi-sync test, og derefter: unifi-sync restart"
