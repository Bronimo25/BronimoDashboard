#!/usr/bin/env bash
# Installerer vækkeordet til stemmeassistenten på Raspberry Pi'en (som brugeren, ikke root).
# Kør:  curl -fsSL https://raw.githubusercontent.com/Bronimo25/BronimoDashboard/main/pi/wakeword/install.sh | bash
set -euo pipefail
BRANCH="${WAKEWORD_BRANCH:-main}"
RAW="https://raw.githubusercontent.com/Bronimo25/BronimoDashboard/${BRANCH}/pi/wakeword"
APP="$HOME/wakeword"
CONF="$HOME/.config/wakeword"

echo "▶ Henter filer til $APP"
mkdir -p "$APP" "$CONF" "$HOME/.local/bin" "$HOME/.config/systemd/user"
curl -fsSL "$RAW/wakeword.py" -o "$APP/wakeword.py"
curl -fsSL "$RAW/wakeword" -o "$HOME/.local/bin/wakeword"
curl -fsSL "$RAW/wakeword.service" -o "$HOME/.config/systemd/user/wakeword.service"
chmod +x "$HOME/.local/bin/wakeword"
[ -f "$CONF/env" ] || { curl -fsSL "$RAW/env.example" -o "$CONF/env"; chmod 600 "$CONF/env"; }

echo "▶ Installerer lyd-værktøjer og Python (kræver din adgangskode)"
sudo apt-get install -y -qq alsa-utils python3-venv >/dev/null

echo "▶ Installerer openWakeWord (tager et par minutter første gang)"
[ -d "$APP/venv" ] || python3 -m venv "$APP/venv"
"$APP/venv/bin/pip" install -q --upgrade pip
# openWakeWord vil have tflite-runtime, som ikke findes til Python 3.13. Vi bruger ONNX i stedet.
"$APP/venv/bin/pip" install -q --no-deps openwakeword
"$APP/venv/bin/pip" install -q onnxruntime numpy scipy scikit-learn tqdm requests
"$APP/venv/bin/python" -c "from openwakeword.utils import download_models; download_models()" >/dev/null

echo "▶ Giver dashboardet lov til mikrofon, lyd og vækkeordet i Chromium"
sudo mkdir -p /etc/chromium/policies/managed
curl -fsSL "$RAW/chromium-policy.json" | sudo tee /etc/chromium/policies/managed/bronimo-assistent.json >/dev/null

echo "▶ Slår tjenesten til"
loginctl enable-linger "$USER" >/dev/null 2>&1 || sudo loginctl enable-linger "$USER"
systemctl --user daemon-reload
systemctl --user enable wakeword.service
systemctl --user restart wakeword.service

echo "✅ Færdig. Tjek mikrofonen med: wakeword mic   og vækkeordet med: wakeword test"
echo "   Genstart Pi'en én gang (sudo reboot), så Chromium læser den nye politik."
