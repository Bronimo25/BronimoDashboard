-- Årshjul: faste vedligeholdelsesopgaver for huset fordelt på årets måneder (fane 📆 Årshjul).
-- En opgave kan ligge i flere måneder (fx kvartalsvis) og gentages hvert år, hvert 2./3. år eller kun én gang.
create table if not exists public.aarshjul_tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  emoji text not null default '🔧',
  note text,                                                    -- fx filtertype, hvor den købes
  months int[] not null default '{1}',                          -- 1=januar … 12=december
  years_interval int not null default 1 check (years_interval between 0 and 10), -- 0 = kun én gang (i start_year)
  start_year int not null default extract(year from now())::int,
  active boolean not null default true,
  position int not null default 0,
  created_at timestamptz not null default now()
);

-- Afkrydsninger pr. opgave, år og måned
create table if not exists public.aarshjul_done (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.aarshjul_tasks(id) on delete cascade,
  year int not null,
  month int not null check (month between 1 and 12),
  done_by text,
  created_at timestamptz not null default now(),
  unique (task_id, year, month)
);
create index if not exists aarshjul_done_task_idx on public.aarshjul_done (task_id);

alter table public.aarshjul_tasks enable row level security;
alter table public.aarshjul_done enable row level security;
create policy "allowed users all aarshjul_tasks" on public.aarshjul_tasks for all to authenticated using (public.is_allowed_user()) with check (public.is_allowed_user());
create policy "allowed users all aarshjul_done" on public.aarshjul_done for all to authenticated using (public.is_allowed_user()) with check (public.is_allowed_user());

alter publication supabase_realtime add table public.aarshjul_tasks, public.aarshjul_done;

-- Startdata fra Excel-årshjulet. Kan rettes under Årshjul → ✏️ Rediger.
insert into public.aarshjul_tasks (title, emoji, months, position, start_year)
select v.title, v.emoji, v.months, v.position, 2026
from (values
  ('Kaffemaskine eftersyn', '☕', '{1,4,7,10}'::int[], 0),
  ('Kalkhårdhed eftersyn', '💧', '{2,5,8,11}'::int[], 1),
  ('Skift ventilationsfilter', '🌬️', '{3,9}'::int[], 2),
  ('Skifterplader smøres', '🛢️', '{3,9}'::int[], 3),
  ('Cykeleftersyn', '🚲', '{4,10}'::int[], 4),
  ('Sommerklargøring', '☀️', '{4}'::int[], 5),
  ('Robotplæneklipper opstart', '🤖', '{4}'::int[], 6),
  ('Klip hæk', '✂️', '{5,8}'::int[], 7),
  ('Vinduer/døre smøres', '🪟', '{6}'::int[], 8),
  ('Rottespærre/sandfangsbrønd', '🐀', '{7}'::int[], 9),
  ('Rens kalkanlæg', '🧽', '{7}'::int[], 10),
  ('Udendørsfuger gennemgang', '🧱', '{8}'::int[], 11),
  ('Vinternedlukning', '❄️', '{9}'::int[], 12),
  ('Robotplæneklipper nedlukning', '🤖', '{11}'::int[], 13),
  ('Gulvvarme eftersyn', '🔥', '{11}'::int[], 14)
) as v(title, emoji, months, position)
where not exists (select 1 from public.aarshjul_tasks);
