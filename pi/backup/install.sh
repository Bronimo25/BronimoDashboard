#!/usr/bin/env bash
# Installerer den natlige backup på Raspberry Pi'en (som brugeren, ikke root).
# Kør:  curl -fsSL https://raw.githubusercontent.com/Bronimo25/BronimoDashboard/main/pi/backup/install.sh | bash
set -euo pipefail
BRANCH="${BACKUP_BRANCH:-main}"
RAW="https://raw.githubusercontent.com/Bronimo25/BronimoDashboard/${BRANCH}/pi/backup"
CONF="$HOME/.config/bronimo-backup"

echo "▶ Installerer værktøjer (age, pg_dump/psql, git) – kræver din adgangskode"
sudo apt-get update -qq
sudo apt-get install -y -qq age postgresql-client git >/dev/null

echo "▶ Henter filer"
mkdir -p "$CONF" "$HOME/.local/bin" "$HOME/.config/systemd/user" "$HOME/backups"
chmod 700 "$CONF" "$HOME/backups"
curl -fsSL "$RAW/bronimo-backup" -o "$HOME/.local/bin/bronimo-backup"
curl -fsSL "$RAW/bronimo-backup.service" -o "$HOME/.config/systemd/user/bronimo-backup.service"
curl -fsSL "$RAW/bronimo-backup.timer" -o "$HOME/.config/systemd/user/bronimo-backup.timer"
chmod +x "$HOME/.local/bin/bronimo-backup"
if [ ! -f "$CONF/env" ]; then
  curl -fsSL "$RAW/env.example" -o "$CONF/env"
fi
chmod 600 "$CONF/env"

if ! grep -q '^AGE_RECIPIENT=age1' "$CONF/env"; then
  echo "▶ Laver krypteringsnøgle"
  KEY="$(age-keygen 2>/dev/null)"
  PUB="$(printf '%s\n' "$KEY" | age-keygen -y)"
  sed -i "s|^AGE_RECIPIENT=.*|AGE_RECIPIENT=$PUB|" "$CONF/env"
  echo
  echo "════════════════════════════════════════════════════════════════════"
  echo " GEM DENNE HEMMELIGE NØGLE I DIN PASSWORD MANAGER NU (alle linjerne)."
  echo " Uden den kan backupperne ikke åbnes. Den gemmes IKKE på Pi'en."
  echo "════════════════════════════════════════════════════════════════════"
  printf '%s\n' "$KEY"
  echo "════════════════════════════════════════════════════════════════════"
  unset KEY
  read -r -p "Tryk Enter når nøglen er gemt… " _ </dev/tty
fi

if [ ! -f "$CONF/deploy_key" ]; then
  ssh-keygen -q -t ed25519 -N '' -C "bronimodashboard-backup" -f "$CONF/deploy_key"
fi
echo
echo "▶ GitHub-nøgle til backup-repoet (Settings → Deploy keys → Add, sæt flueben i 'Allow write access'):"
cat "$CONF/deploy_key.pub"
echo

loginctl enable-linger "$USER" >/dev/null 2>&1 || sudo loginctl enable-linger "$USER"
systemctl --user daemon-reload
systemctl --user enable --now bronimo-backup.timer

echo "✅ Installeret. Næste trin:"
echo "   1) nano $CONF/env   (indsæt SUPABASE_DB_URL)"
echo "   2) bronimo-backup test"
echo "   3) bronimo-backup run"
