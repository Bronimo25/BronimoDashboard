-- Aula: børnenes skoledata (skema, lektier, ugeplaner, ulæste beskeder), hentet af
-- tjenesten pi/aula-sync på Raspberry Pi'en og vist i kortet 🎒 Skole på Hjem.
-- Én række pr. nøgle: 'children', 'today', 'messages', 'status' og 'week:<år>-W<uge>'.
-- data er Aula-pakkens JSON, så nye felter kræver ingen ændring her.
create table if not exists public.aula_data (
  key text primary key,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.aula_data enable row level security;
create policy "allowed users all aula_data" on public.aula_data
  for all to authenticated using (public.is_allowed_user()) with check (public.is_allowed_user());

alter publication supabase_realtime add table public.aula_data;
