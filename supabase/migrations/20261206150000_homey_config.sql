-- Homey Pro adresse og API-nøgle, krypteret i Supabase Vault, så alle skærme
-- husker forbindelsen efter login. Kun brugere i allowed_users kan læse og skrive.
create or replace function public.homey_get_config()
returns table(address text, token text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_allowed_user() then raise exception 'Ingen adgang'; end if;
  return query select
    (select decrypted_secret from vault.decrypted_secrets where name = 'homey_address'),
    (select decrypted_secret from vault.decrypted_secrets where name = 'homey_token');
end;
$$;

create or replace function public.homey_set_config(p_address text, p_token text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not public.is_allowed_user() then raise exception 'Ingen adgang'; end if;
  if p_address is null or p_token is null then
    delete from vault.secrets where name in ('homey_address', 'homey_token');
    return;
  end if;
  select id into v_id from vault.secrets where name = 'homey_address';
  if v_id is null then perform vault.create_secret(p_address, 'homey_address', 'Homey Pro adresse til dashboard');
  else perform vault.update_secret(v_id, p_address); end if;
  v_id := null;
  select id into v_id from vault.secrets where name = 'homey_token';
  if v_id is null then perform vault.create_secret(p_token, 'homey_token', 'Homey Pro API-nøgle til dashboard');
  else perform vault.update_secret(v_id, p_token); end if;
end;
$$;

revoke all on function public.homey_get_config() from public, anon;
revoke all on function public.homey_set_config(text, text) from public, anon;
grant execute on function public.homey_get_config() to authenticated;
grant execute on function public.homey_set_config(text, text) to authenticated;
