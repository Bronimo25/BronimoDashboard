-- "Sat ud ✓" for skraldespanden (Hjem → banner / affaldskortet). Én række pr. tømningsdag, deles mellem alle skærme.
create table if not exists public.waste_putout (
  pickup_date date primary key,
  done_by text,
  done_at timestamptz not null default now()
);
alter table public.waste_putout enable row level security;
create policy "allowed users all waste_putout" on public.waste_putout for all to authenticated using (public.is_allowed_user()) with check (public.is_allowed_user());
alter publication supabase_realtime add table public.waste_putout;
