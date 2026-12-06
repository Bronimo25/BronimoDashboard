-- Apple-ID og app-specifik adgangskode til kalenderen, krypteret i Supabase Vault.
-- Kun service_role (edge-funktionen "kalender") kan læse og skrive dem.
create or replace function public.kalender_get_credentials()
returns table(apple_id text, app_password text)
language sql stable security definer set search_path = ''
as $$
  select
    (select decrypted_secret from vault.decrypted_secrets where name = 'kalender_icloud_user'),
    (select decrypted_secret from vault.decrypted_secrets where name = 'kalender_icloud_app_password');
$$;

create or replace function public.kalender_set_credentials(p_user text, p_password text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_user is null or p_password is null then
    delete from vault.secrets where name in ('kalender_icloud_user', 'kalender_icloud_app_password');
    return;
  end if;
  select id into v_id from vault.secrets where name = 'kalender_icloud_user';
  if v_id is null then perform vault.create_secret(p_user, 'kalender_icloud_user', 'Apple-ID til dashboard-kalender');
  else perform vault.update_secret(v_id, p_user); end if;
  v_id := null;
  select id into v_id from vault.secrets where name = 'kalender_icloud_app_password';
  if v_id is null then perform vault.create_secret(p_password, 'kalender_icloud_app_password', 'App-specifik adgangskode til dashboard-kalender');
  else perform vault.update_secret(v_id, p_password); end if;
end;
$$;

revoke all on function public.kalender_get_credentials() from public, anon, authenticated;
revoke all on function public.kalender_set_credentials(text, text) from public, anon, authenticated;
grant execute on function public.kalender_get_credentials() to service_role;
grant execute on function public.kalender_set_credentials(text, text) to service_role;
