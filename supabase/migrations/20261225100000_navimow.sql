-- Robotklipperen (Navimow) via edge-funktionen "navimow".
-- Login-nøglen ligger krypteret i Supabase Vault. Adgangskoden gemmes ikke.
create or replace function public.navimow_get_session()
returns text
language sql stable security definer set search_path = ''
as $$ select decrypted_secret from vault.decrypted_secrets where name = 'navimow_session'; $$;

create or replace function public.navimow_set_session(p_session text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_session is null then
    delete from vault.secrets where name = 'navimow_session';
    return;
  end if;
  select id into v_id from vault.secrets where name = 'navimow_session';
  if v_id is null then perform vault.create_secret(p_session, 'navimow_session', 'Login-nøgle til Navimow (robotklipper)');
  else perform vault.update_secret(v_id, p_session); end if;
end;
$$;

revoke all on function public.navimow_get_session() from public, anon, authenticated;
revoke all on function public.navimow_set_session(text) from public, anon, authenticated;
grant execute on function public.navimow_get_session() to service_role;
grant execute on function public.navimow_set_session(text) to service_role;

-- Seneste status, havekort, klippespor og ugeplan (nøglerne state, map, trail, slow).
-- Ingen policies: kun edge-funktionen læser og skriver, og den svarer kun allowed_users.
create table if not exists public.navimow_data (
  key text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.navimow_data enable row level security;

-- Nøgle til cron-kaldet (ingen policies: kun service_role og cron kan læse den)
create table if not exists public.navimow_cron (
  id int primary key default 1 check (id = 1),
  key text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
);
alter table public.navimow_cron enable row level security;
insert into public.navimow_cron (id) values (1) on conflict do nothing;

-- Hvert minut: følger klippesporet, mens klipperen kører. Holder den stille, spørges Navimow kun hvert 10. minut.
select cron.schedule('navimow-tick', '* * * * *', $$
  select net.http_post(
    url := 'https://vydqkefzithnugprzreo.supabase.co/functions/v1/navimow',
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type','application/json','x-cron-key',(select key from public.navimow_cron where id = 1)),
    timeout_milliseconds := 30000
  );
$$);
