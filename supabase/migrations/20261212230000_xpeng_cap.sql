-- Prisgrænse for opladning af Xpeng'en ("lad aldrig over X kr/kWh").
-- Edge-funktionen "enode" kaldes hvert 5. minut af pg_cron (action 'guard'): er bilen sat i derhjemme og
-- prisen over grænsen, stoppes opladningen; kommer prisen under igen, startes den igen.
-- Prisen = Energinets spotpris for kvarteret regnet om med Homeys tillægsformel (cost_expr), som dashboardet gemmer.
create table if not exists public.xpeng_cap (
  id int primary key default 1 check (id = 1),
  enabled boolean not null default false,
  limit_kr numeric(5,2) not null default 2.00 check (limit_kr > 0 and limit_kr < 20),
  override boolean not null default false,          -- "lad nu uanset pris" indtil stikket tages ud
  cost_expr text not null default '{{([[price]]*1.25)+0.01+0.17}}',
  area text not null default 'DK1' check (area in ('DK1', 'DK2')),
  paused_by_guard boolean not null default false,   -- prisvagten har stoppet opladningen og må starte den igen
  last_action text,                                 -- START / STOP
  last_action_at timestamptz,
  last_status text,                                 -- kort tekst til dashboardet
  last_price numeric(6,3),
  last_tick timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.xpeng_cap enable row level security;
create policy "allowed users all xpeng_cap" on public.xpeng_cap for all to authenticated using (public.is_allowed_user()) with check (public.is_allowed_user());
insert into public.xpeng_cap (id) values (1) on conflict do nothing;
alter publication supabase_realtime add table public.xpeng_cap;

-- Nøgle til cron-kaldet (ingen policies: kun service_role og cron kan læse den)
create table if not exists public.xpeng_cron (
  id int primary key default 1 check (id = 1),
  key text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
);
alter table public.xpeng_cron enable row level security;
insert into public.xpeng_cron (id) values (1) on conflict do nothing;

select cron.schedule('xpeng-guard', '*/5 * * * *', $$
  select net.http_post(
    url := 'https://vydqkefzithnugprzreo.supabase.co/functions/v1/enode',
    body := '{"action":"guard"}'::jsonb,
    headers := jsonb_build_object('Content-Type','application/json','x-cron-key',(select key from public.xpeng_cron where id = 1)),
    timeout_milliseconds := 20000
  );
$$);
