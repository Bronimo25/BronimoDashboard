-- 3D-printeren (Bambu Lab X1C): status fra Pi-tjenesten pi/bambu-sync, print med pris og billeder,
-- filamentruller med pris og familiens printønsker. Vises på siden 🖨️ 3D-print.
create table if not exists public.bambu_data (       -- 'status', 'temps', 'settings' og 'light_request'
  key text primary key,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
create table if not exists public.bambu_prints (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  state text not null default 'running' check (state in ('running', 'finish', 'failed', 'unknown')),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  percent int not null default 0,
  grams numeric,                                      -- hele printet ifølge printfilen
  filaments jsonb not null default '[]'::jsonb,       -- [{type, color, g}]
  kwh numeric,                                        -- regnes af dashboardet sammen med prisen, når printet er slut
  cost_filament numeric,                              -- kr.; gemmes, så en ny rullepris ikke ændrer gamle print
  cost_power numeric
);
create index if not exists bambu_prints_started_idx on public.bambu_prints (started_at desc);
create table if not exists public.bambu_images (      -- for sig selv, så listen over print er hurtig at hente
  print_id uuid not null references public.bambu_prints(id) on delete cascade,
  kind text not null check (kind in ('cover', 'photo', 'model')),
  data jsonb not null,                                -- cover/photo: "data:image/…", model: lag til 3D-visningen
  primary key (print_id, kind)
);
create table if not exists public.bambu_rolls (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  type text not null default 'PLA',
  color text not null default '#9aa3b2' check (color ~ '^#[0-9a-fA-F]{6}$'),
  grams int not null default 1000 check (grams > 0),
  price numeric not null check (price >= 0),
  created_at timestamptz not null default now()
);
create table if not exists public.bambu_wishes (
  id uuid primary key default gen_random_uuid(),
  text text not null,
  who text,
  link text,
  done_at timestamptz,
  created_at timestamptz not null default now()
);

do $$ declare t text; begin
  foreach t in array array['bambu_data', 'bambu_prints', 'bambu_images', 'bambu_rolls', 'bambu_wishes'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "allowed users all %s" on public.%I for all to authenticated using (public.is_allowed_user()) with check (public.is_allowed_user())', t, t);
  end loop;
end $$;
create trigger bambu_data_touch before insert or update on public.bambu_data
  for each row execute function public.unifi_data_touch();
alter publication supabase_realtime add table public.bambu_data, public.bambu_prints, public.bambu_rolls, public.bambu_wishes;

-- To gange om året i årshjulet, samme måneder som den øvrige smøring
insert into public.aarshjul_tasks (title, emoji, note, months, position)
select '3D-printer: smøring og eftersyn', '🖨️', 'Rens stængerne, smør Z-spindlerne, og se dyse, plade og AMS efter.', '{3,9}', coalesce(max(position), 0) + 1
from public.aarshjul_tasks having not exists (select 1 from public.aarshjul_tasks where title = '3D-printer: smøring og eftersyn');
