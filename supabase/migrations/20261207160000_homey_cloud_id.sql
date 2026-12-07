-- Homey-ID (cloud ID), så dashboardet også kan nå Homey hjemmefra via Homeys cloud
-- (https://<homey-id>.connect.athom.com). Gemmes i Vault ved siden af adresse og API-nøgle.
-- Kun brugere i allowed_users kan læse og skrive.
create or replace function public.homey_get_cloud_id()
returns text
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_allowed_user() then raise exception 'Ingen adgang'; end if;
  return (select decrypted_secret from vault.decrypted_secrets where name = 'homey_cloud_id');
end;
$$;

create or replace function public.homey_set_cloud_id(p_cloud_id text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not public.is_allowed_user() then raise exception 'Ingen adgang'; end if;
  if p_cloud_id is null or p_cloud_id = '' then
    delete from vault.secrets where name = 'homey_cloud_id';
    return;
  end if;
  select id into v_id from vault.secrets where name = 'homey_cloud_id';
  if v_id is null then perform vault.create_secret(p_cloud_id, 'homey_cloud_id', 'Homey Pro cloud ID til dashboard');
  else perform vault.update_secret(v_id, p_cloud_id); end if;
end;
$$;

revoke all on function public.homey_get_cloud_id() from public, anon;
revoke all on function public.homey_set_cloud_id(text) from public, anon;
grant execute on function public.homey_get_cloud_id() to authenticated;
grant execute on function public.homey_set_cloud_id(text) to authenticated;
