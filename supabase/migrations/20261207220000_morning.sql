-- Morgen-checkliste til børnene (Hjem, hvor "Forbrug i dag" stod). Nulstilles hver dag, da afkrydsninger gemmes pr. dag.
-- Når et barn har klaret hele listen inden tidsfristen, får det stjerner via en skjult opgave i chores_done.
create table if not exists public.morning_items (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  emoji text not null default '✅',
  kid_id uuid references public.chores_kids(id) on delete cascade, -- null = alle børn
  weekdays int[],                                                   -- 1=man … 7=søn, null = hver dag
  active boolean not null default true,
  position int not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.morning_done (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.morning_items(id) on delete cascade,
  kid_id uuid not null references public.chores_kids(id) on delete cascade,
  day date not null default (now() at time zone 'Europe/Copenhagen')::date,
  created_by text,
  created_at timestamptz not null default now(),
  unique (item_id, kid_id, day)
);

-- Én række med fælles indstillinger: tidsfrist (null = ingen) og stjerner for en klaret morgen
create table if not exists public.morning_settings (
  id int primary key default 1 check (id = 1),
  deadline time default '07:45',
  stars int not null default 3 check (stars between 0 and 100),
  updated_at timestamptz not null default now()
);

create index if not exists morning_items_kid_idx on public.morning_items (kid_id);
create index if not exists morning_done_kid_idx on public.morning_done (kid_id, day);
create index if not exists morning_done_item_idx on public.morning_done (item_id);

alter table public.morning_items enable row level security;
alter table public.morning_done enable row level security;
alter table public.morning_settings enable row level security;
create policy "allowed users all morning_items" on public.morning_items for all to authenticated using (public.is_allowed_user()) with check (public.is_allowed_user());
create policy "allowed users all morning_done" on public.morning_done for all to authenticated using (public.is_allowed_user()) with check (public.is_allowed_user());
create policy "allowed users all morning_settings" on public.morning_settings for all to authenticated using (public.is_allowed_user()) with check (public.is_allowed_user());

alter publication supabase_realtime add table public.morning_items, public.morning_done, public.morning_settings;

insert into public.morning_settings (id) values (1) on conflict (id) do nothing;

-- Startliste (hverdage, alle børn). Kan rettes under Opgaver → ✏️ Rediger → Morgen.
insert into public.morning_items (title, emoji, weekdays, position)
select v.title, v.emoji, '{1,2,3,4,5}', v.position
from (values ('Tøj på', '👕', 0), ('Spis morgenmad', '🥣', 1), ('Børst tænder', '🦷', 2), ('Red seng', '🛏️', 3), ('Pak taske', '🎒', 4), ('Sko og jakke på', '👟', 5)) as v(title, emoji, position)
where not exists (select 1 from public.morning_items);
