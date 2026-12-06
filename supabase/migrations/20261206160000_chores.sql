-- Opgaver og belønninger til børnene. Samme adgang som indkøb: kun allowed_users.
create table if not exists public.chores_kids (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  emoji text not null default '🙂',
  color text not null default '#2f6fe4',
  position int not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.chores_tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  emoji text not null default '⭐',
  stars int not null default 1 check (stars between 0 and 100),
  kid_id uuid references public.chores_kids(id) on delete cascade, -- null = alle børn
  weekdays int[],                                                   -- 1=man … 7=søn, null = hver dag
  active boolean not null default true,
  position int not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.chores_done (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.chores_tasks(id) on delete cascade,
  kid_id uuid not null references public.chores_kids(id) on delete cascade,
  day date not null default (now() at time zone 'Europe/Copenhagen')::date,
  stars int not null default 1,
  created_by text,
  created_at timestamptz not null default now(),
  unique (task_id, kid_id, day)
);

create table if not exists public.chores_rewards (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  emoji text not null default '🎁',
  cost int not null check (cost > 0),
  kid_id uuid references public.chores_kids(id) on delete cascade, -- null = alle børn
  active boolean not null default true,
  position int not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.chores_redemptions (
  id uuid primary key default gen_random_uuid(),
  kid_id uuid not null references public.chores_kids(id) on delete cascade,
  reward_id uuid references public.chores_rewards(id) on delete set null,
  title text not null,
  stars int not null check (stars > 0),
  created_by text,
  created_at timestamptz not null default now()
);

create index if not exists chores_done_kid_idx on public.chores_done (kid_id, day);
create index if not exists chores_done_task_idx on public.chores_done (task_id);
create index if not exists chores_tasks_kid_idx on public.chores_tasks (kid_id);
create index if not exists chores_rewards_kid_idx on public.chores_rewards (kid_id);
create index if not exists chores_red_kid_idx on public.chores_redemptions (kid_id);
create index if not exists chores_red_reward_idx on public.chores_redemptions (reward_id);

-- Saldo pr. barn = optjente stjerner - indløste stjerner
create or replace view public.chores_balance with (security_invoker = true) as
select k.id as kid_id,
  coalesce((select sum(d.stars) from public.chores_done d where d.kid_id = k.id), 0)
  - coalesce((select sum(r.stars) from public.chores_redemptions r where r.kid_id = k.id), 0) as stars
from public.chores_kids k;

alter table public.chores_kids enable row level security;
alter table public.chores_tasks enable row level security;
alter table public.chores_done enable row level security;
alter table public.chores_rewards enable row level security;
alter table public.chores_redemptions enable row level security;

create policy "allowed users all chores_kids" on public.chores_kids for all to authenticated using (public.is_allowed_user()) with check (public.is_allowed_user());
create policy "allowed users all chores_tasks" on public.chores_tasks for all to authenticated using (public.is_allowed_user()) with check (public.is_allowed_user());
create policy "allowed users all chores_done" on public.chores_done for all to authenticated using (public.is_allowed_user()) with check (public.is_allowed_user());
create policy "allowed users all chores_rewards" on public.chores_rewards for all to authenticated using (public.is_allowed_user()) with check (public.is_allowed_user());
create policy "allowed users all chores_redemptions" on public.chores_redemptions for all to authenticated using (public.is_allowed_user()) with check (public.is_allowed_user());

alter publication supabase_realtime add table public.chores_kids, public.chores_tasks, public.chores_done, public.chores_rewards, public.chores_redemptions;

grant select on public.chores_balance to authenticated;
revoke all on public.chores_balance from anon;
