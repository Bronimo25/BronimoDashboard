-- Tidsplan for pool-varmepumpen: hvilke ugedage den tændes og slukkes, og hvornår.
-- Edge-funktionen "fluidra" kaldes hvert 5. minut af pg_cron (action 'tick') og tænder/slukker ved skiftene.
-- Tænder man selv i mellemtiden, får det lov at stå til næste skifte.
create table if not exists public.fluidra_schedule (
  id uuid primary key default gen_random_uuid(),
  days smallint[] not null default '{1,2,3,4,5,6,7}', -- ISO-ugedage: 1 = mandag … 7 = søndag
  start_time time not null default '08:00',
  stop_time time not null default '20:00',
  target numeric(4,1),                                 -- ønsket temperatur ved start (tom = uændret)
  enabled boolean not null default true,
  last_start date,                                     -- sidste dag, starten blev udført
  last_stop date,
  created_at timestamptz not null default now()
);
alter table public.fluidra_schedule enable row level security;
create policy "allowed users all fluidra_schedule" on public.fluidra_schedule for all to authenticated using (public.is_allowed_user()) with check (public.is_allowed_user());
alter publication supabase_realtime add table public.fluidra_schedule;

-- Nøgle til cron-kaldet (ingen policies: kun service_role og cron kan læse den)
create table if not exists public.fluidra_cron (
  id int primary key default 1 check (id = 1),
  key text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
);
alter table public.fluidra_cron enable row level security;
insert into public.fluidra_cron (id) values (1) on conflict do nothing;

select cron.schedule('fluidra-tick', '*/5 * * * *', $$
  select net.http_post(
    url := 'https://vydqkefzithnugprzreo.supabase.co/functions/v1/fluidra',
    body := '{"action":"tick"}'::jsonb,
    headers := jsonb_build_object('Content-Type','application/json','x-cron-key',(select key from public.fluidra_cron where id = 1)),
    timeout_milliseconds := 20000
  );
$$);
