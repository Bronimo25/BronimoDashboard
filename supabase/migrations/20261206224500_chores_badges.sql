-- Egne badges, lavet under ✏️ Rediger → Badges. Regnes ud i dashboardet ud fra chores_done.
create table if not exists public.chores_badges (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  emoji text not null default '🏅',
  kind text not null default 'task' check (kind in ('task', 'stars', 'streak', 'days', 'training', 'weekend')),
  task_id uuid references public.chores_tasks(id) on delete cascade, -- kun når kind = 'task'
  need int not null default 10 check (need > 0),
  kid_id uuid references public.chores_kids(id) on delete cascade,  -- null = alle (også voksne)
  active boolean not null default true,
  position int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists chores_badges_task_idx on public.chores_badges (task_id);
create index if not exists chores_badges_kid_idx on public.chores_badges (kid_id);
alter table public.chores_badges enable row level security;
create policy "allowed users all chores_badges" on public.chores_badges for all to authenticated using (public.is_allowed_user()) with check (public.is_allowed_user());
alter publication supabase_realtime add table public.chores_badges;
