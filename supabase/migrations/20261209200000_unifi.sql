-- UniFi: status fra UniFi OS-konsollen (Protect-kameraer, Network-enheder, klienter, wifi),
-- hentet hvert minut af tjenesten pi/unifi-sync på Raspberry Pi'en og vist på fanen 📹 Protect.
-- Én række pr. nøgle: 'protect', 'network' og 'status'. Selve videoen går aldrig via Supabase.
create table if not exists public.unifi_data (
  key text primary key,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.unifi_data enable row level security;
create policy "allowed users all unifi_data" on public.unifi_data
  for all to authenticated using (public.is_allowed_user()) with check (public.is_allowed_user());

-- updated_at følger med ved upsert
create or replace function public.unifi_data_touch() returns trigger language plpgsql set search_path = public as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists unifi_data_touch on public.unifi_data;
create trigger unifi_data_touch before insert or update on public.unifi_data
  for each row execute function public.unifi_data_touch();

alter publication supabase_realtime add table public.unifi_data;
