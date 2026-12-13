# Natlig backup (Raspberry Pi)

Supabase-projektet **budgetoverblik** er på gratisplanen, og der tager Supabase **ingen** backup.
Derfor tager Pi'en hver nat kl. ca. 3 en backup af:

| Fil i backuppen | Indhold |
|---|---|
| `public.dump` | Alle tabeller, views, funktioner, RLS-politikker og rettigheder i `public` + migrationshistorikken |
| `auth.dump` | Brugere, identiteter, MFA og passkeys (Face ID) – ikke sessioner |
| `auth-triggers.sql` | Egne triggere på `auth`/`storage` (fx når en ny bruger oprettes) |
| `cron.sql` | Alle pg_cron-job som `cron.schedule(...)` |
| `vault.csv` | Vault-hemmelighederne **i klartekst** (Homey, kalender, Enode, Fluidra …) |
| `pi-home.tgz` | Pi'ens opsætning: labwc-autostart, systemd-tjenester, env-filer for aula-sync, unifi-sync (inkl. go2rtc.yaml), sonos-search, wakeword, `~/.local/bin` |
| `pi-chromium-policies.tgz` | Chromium-politikkerne i `/etc/chromium/policies/managed` |
| `crontab.txt`, `pakker.txt`, `user-tjenester.txt`, `pi-info.txt` | Til at genskabe Pi'en |

Det hele pakkes i én fil, `bronimo-ÅÅÅÅ-MM-DD_TTMM.tar.age`, krypteret med [age](https://github.com/FiloSottile/age).
Kun den **offentlige** nøgle ligger på Pi'en; den hemmelige nøgle ligger kun i din password manager.
Pi'en gemmer 14 dage i `~/backups` og sender de seneste 7 til det private repo `Bronimo25/bronimo-backup`
(én commit, der overskrives hver nat, så repoet ikke vokser).

**Ikke med i backuppen** (ligger andre steder):
- Koden: alle apps og edge-funktioner ligger på GitHub (`supabase/functions/` i BronimoDashboard, mad, workout, Mens).
- Edge-funktionernes egne hemmeligheder (`ANTHROPIC_API_KEY`, `ELEVENLABS_API_KEY`, `ENODE_CLIENT_ID`,
  `ENODE_CLIENT_SECRET`, `ENODE_API_URL`, `ENODE_TOKEN_URL`). Supabase kan ikke udlevere dem igen, så gem dem
  i din password manager.
- Storage-filer (der er ingen i dag).

## Installation (én gang)

1. Opret et **privat** repo på GitHub: https://github.com/new → navn `bronimo-backup` → Private → Create.
2. Find database-adgangen: Supabase → projektet → **Connect** → *Session pooler* → kopiér URI'en.
   Kender du ikke adgangskoden, så nulstil den under *Project Settings → Database* (det påvirker ikke appene).
3. På Pi'en (PowerShell: `ssh bronimo@bronimodashboard.local`):
   ```bash
   curl -fsSL https://raw.githubusercontent.com/Bronimo25/BronimoDashboard/main/pi/backup/install.sh | bash
   ```
   - Den viser en **hemmelig nøgle** (`AGE-SECRET-KEY-1…`). Gem alle linjerne i din password manager.
   - Den viser en **GitHub-nøgle** (`ssh-ed25519 …`). Læg den i repoet: *Settings → Deploy keys → Add deploy key*,
     sæt flueben i **Allow write access**.
4. `nano ~/.config/bronimo-backup/env` → indsæt URI'en fra trin 2 i `SUPABASE_DB_URL=` (med adgangskoden i stedet for `[YOUR-PASSWORD]`, uden klammer). Har adgangskoden specialtegn som `@ # / ? %`, så fjern den fra URL'en og læg den i `SUPABASE_DB_PASSWORD=` i stedet.
5. `bronimo-backup test` og derefter `bronimo-backup run`.

Kommandoer: `bronimo-backup run | test | status | log | list`.

## Gendannelse

### 1. Pak backuppen ud (på en pc eller Pi'en)
Hent den nyeste `.tar.age` fra `~/backups` på Pi'en eller fra repoet `bronimo-backup`. Læg den hemmelige nøgle i en fil, `nøgle.txt`.
```bash
age -d -i nøgle.txt bronimo-2026-12-14_0300.tar.age | tar x
cd bronimo-2026-12-14_0300
```
Slet `nøgle.txt` og den udpakkede mappe bagefter (den indeholder hemmeligheder i klartekst).

### 2a. Data er slettet/ødelagt, men projektet findes stadig
Gendan kun det, der er gået tabt. Eksempel: én tabel tilbage til nattens tilstand
(sletter først tabellens nuværende indhold):
```bash
export DB='postgresql://postgres.vydqkefzithnugprzreo:ADGANGSKODE@aws-…pooler.supabase.com:5432/postgres'
psql "$DB" -c 'truncate public.shopping_items cascade'
pg_restore --no-owner --data-only -t shopping_items -d "$DB" public.dump
```
Brug `pg_restore -l public.dump` for at se, hvad der er i filen.

### 2b. Projektet er væk – nyt Supabase-projekt
1. Opret et nyt projekt (region eu-north-1). Slå udvidelserne **pg_cron**, **pg_net** og **pgcrypto** til (Database → Extensions).
2. Gendan tabeller, brugere, triggere og cron:
   ```bash
   export DB='postgresql://postgres.NY_REF:ADGANGSKODE@aws-…pooler.supabase.com:5432/postgres'
   pg_restore -l public.dump | grep -v 'SCHEMA - public ' > liste.txt
   pg_restore --no-owner -L liste.txt -d "$DB" public.dump
   pg_restore --no-owner --data-only -d "$DB" auth.dump
   psql "$DB" -f auth-triggers.sql
   ```
3. Vault-hemmelighederne:
   ```bash
   psql "$DB" <<'SQL'
   create temp table v(name text, description text, secret text);
   \copy v from 'vault.csv' csv header
   select vault.create_secret(secret, name, description) from v;
   SQL
   ```
4. Edge-funktioner: deploy fra repoerne (`supabase functions deploy <navn> --project-ref NY_REF`) og sæt
   hemmelighederne fra din password manager (`supabase secrets set …`).
5. Cron-job: ret projekt-adressen i `cron.sql` (søg efter `vydqkefzithnugprzreo` og ret til den nye) og kør `psql "$DB" -f cron.sql`.
6. Ret Supabase-adressen og anon-nøglen i appene (`config.js` i BronimoDashboard og tilsvarende i de andre repoer),
   og læg domænet ind under Authentication → URL Configuration og passkeys (RP ID `bronimo.dk`).

### 3. Pi'en er død – ny Pi
1. Installér Raspberry Pi OS 64-bit med skrivebord, værtsnavn `BronimoDashboard`, bruger `bronimo`.
2. Kør install-scripts fra `pi/` i BronimoDashboard igen (unifi-sync, sonos-search, aula-sync, wakeword, backup).
3. Læg opsætningen tilbage:
   ```bash
   tar xzf pi-home.tgz -C ~
   sudo tar xzf pi-chromium-policies.tgz -C /
   crontab crontab.txt   # hvis den ikke er tom
   systemctl --user daemon-reload
   ```
4. Genstart Pi'en.
