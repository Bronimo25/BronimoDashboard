-- Voksne kan være med (de får kun opgaver, der er sat direkte på dem, ikke "Alle børn"-opgaver)
alter table public.chores_kids add column if not exists adult boolean not null default false;

-- Fælles familiemål: alle stjerner optjent efter started_at tæller (trækkes ikke fra den enkeltes saldo)
create table if not exists public.chores_family_goals (
  id uuid primary key default gen_random_uuid(),
  title text not null default 'Pizzaaften',
  emoji text not null default '🍕',
  target int not null default 150 check (target > 0),
  started_at timestamptz not null default now(),
  done_at timestamptz,
  created_by text,
  created_at timestamptz not null default now()
);
alter table public.chores_family_goals enable row level security;
create policy "allowed users all chores_family_goals" on public.chores_family_goals for all to authenticated using (public.is_allowed_user()) with check (public.is_allowed_user());
alter publication supabase_realtime add table public.chores_family_goals;

insert into public.chores_kids (name, emoji, color, position, adult)
select v.name, v.emoji, v.color, v.position, true
from (values ('Lærke', '🌸', '#7c4dd9', 10), ('Rune', '😎', '#e0662f', 11)) as v(name, emoji, color, position)
where not exists (select 1 from public.chores_kids k where k.name = v.name);

insert into public.chores_family_goals (title, emoji, target)
select 'Pizzaaften', '🍕', 150 where not exists (select 1 from public.chores_family_goals);
