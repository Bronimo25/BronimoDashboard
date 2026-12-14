-- 🗓️ Planlæg: hvor man arbejder en dag (Kontor, Hjemme eller Fri), trykket ind på dashboardet.
-- plan_place: én dag. plan_place_weekly: fast pr. ugedag (1 = mandag … 7 = søndag). En dag vinder over den faste.
create table if not exists public.plan_place (
  day date not null,
  person text not null,
  place text not null check (place in ('kontor', 'hjemme', 'fri', 'ingen')),
  set_by text,
  set_at timestamptz not null default now(),
  primary key (day, person)
);
create table if not exists public.plan_place_weekly (
  weekday smallint not null check (weekday between 1 and 7),
  person text not null,
  place text not null check (place in ('kontor', 'hjemme', 'fri')),
  set_by text,
  set_at timestamptz not null default now(),
  primary key (weekday, person)
);
alter table public.plan_place enable row level security;
alter table public.plan_place_weekly enable row level security;
create policy "allowed users all plan_place" on public.plan_place for all to authenticated using (public.is_allowed_user()) with check (public.is_allowed_user());
create policy "allowed users all plan_place_weekly" on public.plan_place_weekly for all to authenticated using (public.is_allowed_user()) with check (public.is_allowed_user());
alter publication supabase_realtime add table public.plan_place, public.plan_place_weekly;
