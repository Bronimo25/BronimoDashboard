-- 🎯 Goals: træningsmål pr. person på dashboardet, med data fra træningsappen (workout_*).
-- Træningsappens tabeller er personlige (RLS på auth.uid()), så køkkenskærmen læser dem gennem
-- rpc goals_workout(), som kun returnerer data for de personer, der er tilføjet under Goals → ✏️ Rediger.

-- Fedtprocent på kropsmålinger (bruges også i træningsappen)
alter table public.workout_body add column if not exists body_fat_pct numeric(4,1)
  check (body_fat_pct is null or body_fat_pct between 2 and 70);

-- Personer på Goals-fanen. En person kan kobles til et login i træningsappen (user_id)
-- og/eller til et barn/voksen i ⭐ Opgaver (kid_id), hvor træningsopgaverne så tæller.
create table if not exists public.goals_people (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  emoji text,
  color text not null default '#2f6fe4',
  user_id uuid references auth.users(id) on delete set null,
  kid_id uuid references public.chores_kids(id) on delete set null,
  position int not null default 0,
  created_at timestamptz not null default now()
);

-- Mål. person_id null = familiemål (tæller alle personer).
-- kind: sessions | hours | distance | volume | e1rm | max_weight | max_reps | fastest | weight | fat | waist | rhr | chores
-- period: week | month | year | goal (fra start_date til deadline)
create table if not exists public.goals (
  id uuid primary key default gen_random_uuid(),
  person_id uuid references public.goals_people(id) on delete cascade,
  kind text not null default 'sessions',
  exercise text,                 -- øvelsens navn ved styrke/cardio-mål
  distance_km numeric,           -- ved "hurtigste tid på X km"
  start_value numeric,
  target numeric not null default 1,
  period text not null default 'goal',
  start_date date not null default current_date,
  deadline date,
  is_main boolean not null default false,
  position int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists goals_person_idx on public.goals (person_id);
create index if not exists goals_people_kid_idx on public.goals_people (kid_id);
create index if not exists goals_people_user_idx on public.goals_people (user_id);

alter table public.goals_people enable row level security;
alter table public.goals enable row level security;
create policy "allowed users all goals_people" on public.goals_people for all to authenticated using (public.is_allowed_user()) with check (public.is_allowed_user());
create policy "allowed users all goals" on public.goals for all to authenticated using (public.is_allowed_user()) with check (public.is_allowed_user());
alter publication supabase_realtime add table public.goals_people, public.goals;

-- Logins der kan kobles til en person (allowed_users med en konto)
create or replace function public.goals_app_users()
returns table (user_id uuid, display_name text)
language sql stable security definer set search_path = public
as $$
  select u.id, coalesce(a.display_name, u.email)
  from auth.users u join public.allowed_users a on a.email = u.email
  where public.is_allowed_user()
  order by 2;
$$;

-- Træningsdata for personerne på Goals-fanen (kun læsning, kun for allowed_users)
create or replace function public.goals_workout(p_since date default (current_date - 400))
returns json
language sql stable security definer set search_path = public
as $$
  with ids as (select distinct user_id from public.goals_people where user_id is not null)
  select case when not public.is_allowed_user() then null else json_build_object(
    'sessions', coalesce((select json_agg(json_build_object(
        'id', s.id, 'user_id', s.user_id, 'started_at', s.started_at, 'duration_sec', s.duration_sec,
        'total_volume_kg', s.total_volume_kg, 'total_distance_km', s.total_distance_km, 'cardio_sec', s.cardio_sec,
        'name', s.name, 'icon', s.icon) order by s.started_at)
      from public.workout_sessions s where s.user_id in (select user_id from ids) and s.started_at >= p_since), '[]'::json),
    'sets', coalesce((select json_agg(json_build_object(
        'user_id', t.user_id, 'session_id', t.session_id, 'exercise', t.exercise_name, 'kind', t.kind,
        'muscle', e.muscle, 'set_type', t.set_type, 'reps', t.reps, 'weight_kg', t.weight_kg,
        'duration_sec', t.duration_sec, 'distance_km', t.distance_km, 'is_pr', t.is_pr,
        'done_at', coalesce(t.done_at, t.created_at)) order by coalesce(t.done_at, t.created_at))
      from public.workout_sets t left join public.workout_exercises e on e.id = t.exercise_id
      where t.user_id in (select user_id from ids) and coalesce(t.done_at, t.created_at) >= p_since), '[]'::json),
    'body', coalesce((select json_agg(json_build_object(
        'user_id', b.user_id, 'measured_on', b.measured_on, 'weight_kg', b.weight_kg, 'waist_cm', b.waist_cm,
        'resting_hr', b.resting_hr, 'body_fat_pct', b.body_fat_pct) order by b.measured_on)
      from public.workout_body b where b.user_id in (select user_id from ids)), '[]'::json),
    'settings', coalesce((select json_agg(json_build_object('user_id', w.user_id, 'weekly_goal', w.weekly_goal))
      from public.workout_settings w where w.user_id in (select user_id from ids)), '[]'::json),
    'exercises', coalesce((select json_agg(distinct x.name) from (
        select name from public.workout_exercises where user_id is null or user_id in (select user_id from ids)) x), '[]'::json)
  ) end;
$$;
revoke all on function public.goals_workout(date) from public, anon;
revoke all on function public.goals_app_users() from public, anon;
grant execute on function public.goals_workout(date) to authenticated;
grant execute on function public.goals_app_users() to authenticated;

-- Startdata: Rune og Lærke koblet til deres login i træningsappen
insert into public.goals_people (name, color, user_id, kid_id, position)
select v.name, v.color, u.id, k.id, v.pos
from (values ('Rune', '#2f6fe4', 'Rune', 0), ('Lærke', '#d0558a', 'Lærke', 1)) as v(name, color, dn, pos)
left join public.allowed_users a on a.display_name = v.dn
left join auth.users u on u.email = a.email
left join public.chores_kids k on k.name = v.name
where not exists (select 1 from public.goals_people);
