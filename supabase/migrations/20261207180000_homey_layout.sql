-- Smarthome: sektioner, rækkefølge og skjulte enheder (✏️ Rediger), fælles for skærm og mobil.
create table if not exists public.homey_layout (
  id text primary key,
  layout jsonb not null default '{}'::jsonb,
  updated_by text,
  updated_at timestamptz not null default now()
);
alter table public.homey_layout enable row level security;
create policy "allowed users all homey_layout" on public.homey_layout for all to authenticated using (public.is_allowed_user()) with check (public.is_allowed_user());
alter publication supabase_realtime add table public.homey_layout;
