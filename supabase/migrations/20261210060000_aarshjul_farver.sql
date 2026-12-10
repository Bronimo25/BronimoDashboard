-- Årshjulets farver pr. kvartal (✏️ Rediger → Farver), fælles for alle skærme. Én række med id = 1.
create table if not exists public.aarshjul_settings (
  id int primary key default 1 check (id = 1),
  colors text[] not null default '{#1593d0,#23843f,#e5702c,#1d5b84}',
  updated_at timestamptz not null default now()
);
alter table public.aarshjul_settings enable row level security;
create policy "allowed users all aarshjul_settings" on public.aarshjul_settings for all to authenticated using (public.is_allowed_user()) with check (public.is_allowed_user());
alter publication supabase_realtime add table public.aarshjul_settings;
