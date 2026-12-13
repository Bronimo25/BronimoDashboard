-- Todo-appen (todo.bronimo.dk) og Todo-kortet på dashboardets Hjem-fane.
-- Samme login som de andre apps: kun brugere i allowed_users.

create table if not exists public.todo_lists (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  emoji text not null default '📝',
  kind text not null default 'list' check (kind in ('list', 'aarshjul', 'template')), -- 'aarshjul' = månedens opgaver fra årshjulet, 'template' = skabelon
  visible boolean not null default true,     -- skjulte lister vises ikke i Alle/Mine og på dashboardet
  position int not null default 0,
  created_by text,
  created_at timestamptz not null default now()
);

create table if not exists public.todo_sections (
  id uuid primary key default gen_random_uuid(),
  list_id uuid not null references public.todo_lists(id) on delete cascade,
  name text not null,
  position int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists todo_sections_list_idx on public.todo_sections (list_id);

create table if not exists public.todo_items (
  id uuid primary key default gen_random_uuid(),
  list_id uuid not null references public.todo_lists(id) on delete cascade,
  section_id uuid references public.todo_sections(id) on delete set null,
  title text not null,
  note text,
  assignee text,                              -- navn fra chores_kids (Rune, Lærke …); null = fælles
  due date,
  repeat text check (repeat in ('daily', 'weekly', 'monthly', 'yearly')),
  repeat_every int not null default 1 check (repeat_every between 1 and 52),
  done_at timestamptz,
  done_by text,
  position double precision not null default 0,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists todo_items_list_idx on public.todo_items (list_id);
create index if not exists todo_items_open_idx on public.todo_items (done_at);

-- Ansvarlig pr. årshjulsopgave (navn fra chores_kids; null = fælles)
alter table public.aarshjul_tasks add column if not exists assignee text;

alter table public.todo_lists enable row level security;
alter table public.todo_sections enable row level security;
alter table public.todo_items enable row level security;
create policy "allowed users all todo_lists" on public.todo_lists for all to authenticated using (public.is_allowed_user()) with check (public.is_allowed_user());
create policy "allowed users all todo_sections" on public.todo_sections for all to authenticated using (public.is_allowed_user()) with check (public.is_allowed_user());
create policy "allowed users all todo_items" on public.todo_items for all to authenticated using (public.is_allowed_user()) with check (public.is_allowed_user());

alter publication supabase_realtime add table public.todo_lists, public.todo_sections, public.todo_items;

-- Startlister
insert into public.todo_lists (name, emoji, kind, position)
select v.name, v.emoji, v.kind, v.position
from (values ('Huset', '🏠', 'list', 0), ('Årshjulet', '📆', 'aarshjul', 1)) as v(name, emoji, kind, position)
where not exists (select 1 from public.todo_lists);
