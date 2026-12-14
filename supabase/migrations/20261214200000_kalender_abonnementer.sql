-- Kalenderabonnementer (ICS/webcal-links, fx Outlook-arbejdskalendere), krypteret i Supabase Vault.
-- Linket er hemmeligt (alle med linket kan læse kalenderen), så det ligger hverken i repoet eller i browseren.
-- Gemmes som én JSON-liste: [{ id, name, url, color, on }]. Kun service_role (edge-funktionen "kalender").
create or replace function public.kalender_get_feeds()
returns text
language sql stable security definer set search_path = ''
as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'kalender_ics_feeds';
$$;

create or replace function public.kalender_set_feeds(p_feeds text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_feeds is null or p_feeds = '[]' then
    delete from vault.secrets where name = 'kalender_ics_feeds';
    return;
  end if;
  select id into v_id from vault.secrets where name = 'kalender_ics_feeds';
  if v_id is null then perform vault.create_secret(p_feeds, 'kalender_ics_feeds', 'Kalenderabonnementer (ICS-links) til dashboard-kalender');
  else perform vault.update_secret(v_id, p_feeds); end if;
end;
$$;

revoke all on function public.kalender_get_feeds() from public, anon, authenticated;
revoke all on function public.kalender_set_feeds(text) from public, anon, authenticated;
grant execute on function public.kalender_get_feeds() to service_role;
grant execute on function public.kalender_set_feeds(text) to service_role;
