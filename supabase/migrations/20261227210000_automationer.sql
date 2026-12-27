-- Smarthome → 🔁 Automation. Reglerne køres hvert minut af edge-funktionen "automation".
-- config ændres på dashboardet, state skrives kun af funktionen (to kolonner, så de ikke overskriver hinanden).
create table if not exists public.automations (
  id text primary key,
  kind text not null,
  name text not null,
  device_id text not null,                       -- enheden i Homey
  enabled boolean not null default false,
  config jsonb not null default '{}'::jsonb,
  state jsonb not null default '{}'::jsonb,
  position int not null default 0,
  created_at timestamptz not null default now()
);
alter table public.automations enable row level security;
create policy "allowed users read automations" on public.automations for select to authenticated using (public.is_allowed_user());
create policy "allowed users update automations" on public.automations for update to authenticated using (public.is_allowed_user()) with check (public.is_allowed_user());
revoke insert, update, delete on public.automations from anon, authenticated;
grant update (enabled, config) on public.automations to authenticated;
alter publication supabase_realtime add table public.automations;

-- Hvert skifte, automationen har lavet (vises som "Seneste skift", slettes efter 60 dage)
create table if not exists public.automation_log (
  id bigint generated always as identity primary key,
  automation_id text not null references public.automations(id) on delete cascade,
  at timestamptz not null default now(),
  turned_on boolean not null,
  reason text not null,
  temp numeric(4,1)
);
create index if not exists automation_log_at on public.automation_log (automation_id, at desc);
alter table public.automation_log enable row level security;
create policy "allowed users read automation_log" on public.automation_log for select to authenticated using (public.is_allowed_user());

-- Rack-blæseren. Tider og grænser er dem fra Homey-flowet "Rack Blæser styring", som automationen afløser.
-- Starter slået fra: flowet skal slås fra i Homey, før den slås til.
insert into public.automations (id, kind, name, device_id, config) values (
  'rack-fan', 'fan', 'Rack-blæser', '14429d6c-721a-4d23-ae01-c3a66ebe8be9',
  '{"spans":[{"days":[1,2,3,4,5,6,7],"from":"06:00","to":"19:00"}],"temp_on":54,"temp_off":48,"run_without_temp":true}'
) on conflict (id) do nothing;

-- Nøgle til cron-kaldet (ingen policies: kun service_role og cron kan læse den)
create table if not exists public.automation_cron (
  id int primary key default 1 check (id = 1),
  key text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
);
alter table public.automation_cron enable row level security;
insert into public.automation_cron (id) values (1) on conflict do nothing;

select cron.schedule('automation-tick', '* * * * *', $$
  select net.http_post(
    url := 'https://vydqkefzithnugprzreo.supabase.co/functions/v1/automation',
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type','application/json','x-cron-key',(select key from public.automation_cron where id = 1)),
    timeout_milliseconds := 30000
  );
$$);
