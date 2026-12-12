-- Prisvagten (enode guard) styrer Halo25-laderen via Homey-skyen: kun service_role må læse nøglen.
create or replace function public.xpeng_homey_secrets()
returns table(token text, cloud_id text, address text)
language sql stable security definer set search_path to ''
as $$
  select
    (select decrypted_secret from vault.decrypted_secrets where name = 'homey_token'),
    (select decrypted_secret from vault.decrypted_secrets where name = 'homey_cloud_id'),
    (select decrypted_secret from vault.decrypted_secrets where name = 'homey_address');
$$;
revoke all on function public.xpeng_homey_secrets() from public, anon, authenticated;
grant execute on function public.xpeng_homey_secrets() to service_role;
