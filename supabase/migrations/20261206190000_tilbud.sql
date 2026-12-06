-- Tilbud fra prej.dk: hentes højst én gang i døgnet af edge-funktionen "tilbud" og deles af alle skærme.
create table if not exists public.tilbud_offers (
  id bigint generated always as identity primary key,
  chain_slug text not null,
  chain_name text not null,
  product_id bigint,
  name text not null,
  brand text,
  price int,            -- øre
  normal_price int,     -- øre
  discount_pct int,
  unit_price_label text,
  offer_starts date,
  offer_ends date,
  fetched_at timestamptz not null default now()
);
create index if not exists tilbud_offers_chain_idx on public.tilbud_offers (chain_slug);

-- Én række med opsætning og status
create table if not exists public.tilbud_meta (
  id int primary key default 1 check (id = 1),
  chains text[] not null default array['superbrugsen'],  -- valgte kæder (slugs)
  chain_list jsonb,                                       -- kæder fra /v1/chains (cache)
  chain_list_at timestamptz,
  fetched_at timestamptz,
  calls_day date,
  calls_used int not null default 0,
  last_error text
);
insert into public.tilbud_meta (id) values (1) on conflict do nothing;

alter table public.tilbud_offers enable row level security;
alter table public.tilbud_meta enable row level security;
create policy "allowed users read tilbud_offers" on public.tilbud_offers for select to authenticated using (public.is_allowed_user());
create policy "allowed users read tilbud_meta" on public.tilbud_meta for select to authenticated using (public.is_allowed_user());
alter publication supabase_realtime add table public.tilbud_offers, public.tilbud_meta;

-- API-nøglen til prej.dk i Vault. Kun allowed_users kan sætte den, og kun edge-funktionen kan læse den.
create or replace function public.prej_set_key(p_key text)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_id uuid;
begin
  if not public.is_allowed_user() then raise exception 'Ingen adgang'; end if;
  if p_key is null or length(trim(p_key)) = 0 then
    delete from vault.secrets where name = 'prej_api_key';
    return;
  end if;
  select id into v_id from vault.secrets where name = 'prej_api_key';
  if v_id is null then perform vault.create_secret(trim(p_key), 'prej_api_key', 'prej.dk API-nøgle til dashboard');
  else perform vault.update_secret(v_id, trim(p_key)); end if;
end;
$$;

create or replace function public.prej_key_status()
returns boolean language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_allowed_user() then raise exception 'Ingen adgang'; end if;
  return exists (select 1 from vault.secrets where name = 'prej_api_key');
end;
$$;

create or replace function public.prej_get_key()
returns text language sql stable security definer set search_path = ''
as $$ select decrypted_secret from vault.decrypted_secrets where name = 'prej_api_key' $$;

revoke all on function public.prej_set_key(text) from public, anon;
revoke all on function public.prej_key_status() from public, anon;
revoke all on function public.prej_get_key() from public, anon, authenticated;
grant execute on function public.prej_set_key(text) to authenticated;
grant execute on function public.prej_key_status() to authenticated;
grant execute on function public.prej_get_key() to service_role;
