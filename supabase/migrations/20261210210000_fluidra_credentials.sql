-- Login til Fluidra Pool-appen (pool-varmepumpen), krypteret i Supabase Vault.
-- Kun service_role (edge-funktionen "fluidra") kan læse og skrive dem.
create or replace function public.fluidra_get_credentials()
returns table(email text, password text)
language sql stable security definer set search_path = ''
as $$
  select
    (select decrypted_secret from vault.decrypted_secrets where name = 'fluidra_email'),
    (select decrypted_secret from vault.decrypted_secrets where name = 'fluidra_password');
$$;

create or replace function public.fluidra_set_credentials(p_email text, p_password text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_email is null or p_password is null then
    delete from vault.secrets where name in ('fluidra_email', 'fluidra_password');
    return;
  end if;
  select id into v_id from vault.secrets where name = 'fluidra_email';
  if v_id is null then perform vault.create_secret(p_email, 'fluidra_email', 'Email til Fluidra Pool (pool-varmepumpe)');
  else perform vault.update_secret(v_id, p_email); end if;
  v_id := null;
  select id into v_id from vault.secrets where name = 'fluidra_password';
  if v_id is null then perform vault.create_secret(p_password, 'fluidra_password', 'Adgangskode til Fluidra Pool (pool-varmepumpe)');
  else perform vault.update_secret(v_id, p_password); end if;
end;
$$;

revoke all on function public.fluidra_get_credentials() from public, anon, authenticated;
revoke all on function public.fluidra_set_credentials(text, text) from public, anon, authenticated;
grant execute on function public.fluidra_get_credentials() to service_role;
grant execute on function public.fluidra_set_credentials(text, text) to service_role;
