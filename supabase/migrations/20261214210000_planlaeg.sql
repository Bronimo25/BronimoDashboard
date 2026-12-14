-- 🗓️ Planlæg-fanen: hvem har bilen, fridage/ferie der ikke står i Outlook, og hvilke kalendere der er Runes og Lærkes.
-- Samme adgang som resten af dashboardet: kun brugere i allowed_users. Live på alle skærme via Realtime.

-- Bilen pr. dag. driver = navn (Rune, Lærke …) eller 'none' (bilen holder hjemme).
create table if not exists public.plan_car (
  day date primary key,
  driver text not null,
  set_by text,
  set_at timestamptz not null default now()
);

-- Fast bil pr. ugedag ("Samme hver tirsdag"). weekday: 1 = mandag … 7 = søndag. En dag i plan_car vinder.
create table if not exists public.plan_car_weekly (
  weekday smallint primary key check (weekday between 1 and 7),
  driver text not null,
  set_by text,
  set_at timestamptz not null default now()
);

-- Fri og ferie, der tilføjes på dashboardet (det fra Outlook læses direkte fra kalenderen).
create table if not exists public.plan_free (
  id uuid primary key default gen_random_uuid(),
  person text not null,                 -- Rune, Lærke eller 'Børn'
  kind text not null default 'ferie' check (kind in ('fri', 'ferie')),
  title text,
  start_date date not null,
  end_date date not null,               -- sidste fridag (med)
  created_by text,
  created_at timestamptz not null default now(),
  check (end_date >= start_date)
);
create index if not exists plan_free_dates_idx on public.plan_free (start_date, end_date);

-- Én række med opsætningen: hvilke kalendere der hører til hvem.
create table if not exists public.plan_settings (
  id smallint primary key default 1 check (id = 1),
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.plan_car enable row level security;
alter table public.plan_car_weekly enable row level security;
alter table public.plan_free enable row level security;
alter table public.plan_settings enable row level security;
create policy "allowed users all plan_car" on public.plan_car for all to authenticated using (public.is_allowed_user()) with check (public.is_allowed_user());
create policy "allowed users all plan_car_weekly" on public.plan_car_weekly for all to authenticated using (public.is_allowed_user()) with check (public.is_allowed_user());
create policy "allowed users all plan_free" on public.plan_free for all to authenticated using (public.is_allowed_user()) with check (public.is_allowed_user());
create policy "allowed users all plan_settings" on public.plan_settings for all to authenticated using (public.is_allowed_user()) with check (public.is_allowed_user());
alter publication supabase_realtime add table public.plan_car, public.plan_car_weekly, public.plan_free, public.plan_settings;
