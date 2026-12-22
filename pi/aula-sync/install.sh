#!/usr/bin/env bash
# Installerer Aula-tjenesten på Raspberry Pi'en (som brugeren, ikke root).
# Kør:  curl -fsSL https://raw.githubusercontent.com/Bronimo25/BronimoDashboard/main/pi/aula-sync/install.sh | bash
set -euo pipefail
BRANCH="${AULA_SYNC_BRANCH:-main}"
RAW="https://raw.githubusercontent.com/Bronimo25/BronimoDashboard/${BRANCH}/pi/aula-sync"
APP="$HOME/aula-sync"
CONF="$HOME/.config/aula-sync"
AULA_VERSION="1.28.1"

echo "▶ Installerer uv (Python-værktøj) hvis det mangler"
if ! command -v uv >/dev/null 2>&1 && [ ! -x "$HOME/.local/bin/uv" ]; then
  curl -LsSf https://astral.sh/uv/install.sh | sh
fi
UV="$(command -v uv || echo "$HOME/.local/bin/uv")"

echo "▶ Henter filer til $APP"
mkdir -p "$APP" "$CONF" "$HOME/.local/bin" "$HOME/.config/systemd/user"
curl -fsSL "${RAW%/*}/common/supabase_live.py" -o "$APP/supabase_live.py"
curl -fsSL "$RAW/aula_sync.py" -o "$APP/aula_sync.py"
curl -fsSL "$RAW/aula-sync" -o "$HOME/.local/bin/aula-sync"
curl -fsSL "$RAW/aula-sync.service" -o "$HOME/.config/systemd/user/aula-sync.service"
curl -fsSL "$RAW/aula-sync.timer" -o "$HOME/.config/systemd/user/aula-sync.timer"
curl -fsSL "$RAW/aula_login_agent.py" -o "$APP/aula_login_agent.py"
curl -fsSL "$RAW/aula-login.service" -o "$HOME/.config/systemd/user/aula-login.service"
chmod +x "$HOME/.local/bin/aula-sync"

echo "▶ Laver Python 3.14-miljø med aula $AULA_VERSION (tager et par minutter første gang)"
"$UV" venv --quiet --allow-existing -p 3.14 "$APP/.venv"
"$UV" pip install --quiet -p "$APP/.venv/bin/python" "aula==$AULA_VERSION"

if [ ! -f "$CONF/env" ]; then
  curl -fsSL "$RAW/env.example" -o "$CONF/env"
  chmod 600 "$CONF/env"
  echo "▶ Oprettede $CONF/env – udfyld den med: nano $CONF/env"
fi

echo "▶ Slår tjenesten til (kører også når du ikke er logget ind)"
loginctl enable-linger "$USER" >/dev/null 2>&1 || sudo loginctl enable-linger "$USER"
systemctl --user daemon-reload
systemctl --user enable --now aula-sync.timer
systemctl --user enable aula-login.service
systemctl --user restart aula-login.service

echo "✅ Færdig. Næste trin: udfyld $CONF/env og kør: aula-sync login"
