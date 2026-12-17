-- Tilbud fra prej.dk igen (17. dec). Kørt via Supabase-MCP.
-- Edge-funktionen "tilbud" henter /v1/offers pr. kæde én gang i døgnet. Nøglen ligger som
-- edge-function-secret prej_api_key (oprettet af Rune), ikke i repoet.

-- Nøgle som pg_cron sender til edge-funktionen (x-cron-key). Kun service_role kan læse den.
create table if not exists public.tilbud_cron (
  id int primary key default 1 check (id = 1),
  key text not null default encode(extensions.gen_random_bytes(24), 'hex')
);
insert into public.tilbud_cron (id) values (1) on conflict do nothing;
alter table public.tilbud_cron enable row level security;
revoke all on public.tilbud_cron from anon, authenticated;

-- Rå svar fra prej.dk (ryddes efter 2 dage), så samme data aldrig hentes to gange (25 kald/døgn).
create table if not exists public.tilbud_raw (
  id bigint generated always as identity primary key,
  path text not null,
  params jsonb not null default '{}',
  status int,
  body jsonb,
  fetched_at timestamptz not null default now()
);
alter table public.tilbud_raw enable row level security;
revoke all on public.tilbud_raw from anon, authenticated;

-- Regnskab over kald pr. UTC-døgn (prej nulstiller kvoten ved midnat UTC)
create table if not exists public.tilbud_calls (
  day date primary key,
  used int not null default 0
);
alter table public.tilbud_calls enable row level security;
revoke all on public.tilbud_calls from anon, authenticated;

create table if not exists public.tilbud_offers (
  id bigint generated always as identity primary key,
  chain_slug text not null,
  chain_name text not null,
  product_id bigint,
  name text not null,
  brand text,
  price int,              -- øre, pris for én vare
  normal_price int,       -- øre, prisen før tilbud (null hvis ukendt, fx Coop-aviser)
  discount_pct int,
  multi_buy jsonb,        -- {quantity, price, price_each} eller null
  quantity_label text,
  unit_price_label text,
  image_url text,
  gtins text[],
  source text,            -- scraped (kædens webshop) eller flyer (tilbudsavis)
  offer_starts date,
  offer_ends date,
  as_of date,
  fetched_at timestamptz not null default now()
);
create index if not exists tilbud_offers_chain_idx on public.tilbud_offers (chain_slug);
create index if not exists tilbud_offers_ends_idx on public.tilbud_offers (offer_ends);

create table if not exists public.tilbud_meta (
  id int primary key default 1 check (id = 1),
  chains text[] not null default array['netto','rema1000','lidl','superbrugsen'],
  max_pages int not null default 3,          -- pr. kæde pr. nat (100 tilbud pr. side)
  fetched_at timestamptz,
  as_of date,
  counts jsonb,                               -- {slug: {total, got}}
  last_error text
);
insert into public.tilbud_meta (id) values (1) on conflict do nothing;

alter table public.tilbud_offers enable row level security;
alter table public.tilbud_meta enable row level security;
create policy "allowed users read tilbud_offers" on public.tilbud_offers for select to authenticated using (public.is_allowed_user());
create policy "allowed users read tilbud_meta" on public.tilbud_meta for select to authenticated using (public.is_allowed_user());
create policy "allowed users update tilbud_meta" on public.tilbud_meta for update to authenticated using (public.is_allowed_user()) with check (public.is_allowed_user());
revoke insert, delete on public.tilbud_meta from anon, authenticated;
revoke insert, update, delete on public.tilbud_offers from anon, authenticated;
alter publication supabase_realtime add table public.tilbud_offers, public.tilbud_meta;

create or replace view public.tilbud_current with (security_invoker = true) as
  select * from public.tilbud_offers
  where offer_ends is null or offer_ends >= (now() at time zone 'Europe/Copenhagen')::date;
grant select on public.tilbud_current to authenticated;

-- Matcher varenavne mod tilbud. 4+ tegn må stå hvor som helst, 3 tegn i starten af et ord.
--   select * from tilbud_match(array['mælk','kaffe'], 3);
create or replace function public.tilbud_match(p_names text[], p_limit int default 3)
returns table (item text, id bigint, chain_slug text, chain_name text, name text, brand text,
               price int, normal_price int, discount_pct int, multi_buy jsonb, unit_price_label text,
               offer_starts date, offer_ends date)
language sql stable security invoker set search_path = ''
as $fn$
  select m.item, m.id, m.chain_slug, m.chain_name, m.name, m.brand, m.price, m.normal_price,
         m.discount_pct, m.multi_buy, m.unit_price_label, m.offer_starts, m.offer_ends
  from (
    select n.item, o.*,
           row_number() over (partition by n.item order by o.price nulls last, o.discount_pct desc nulls last) as rn
    from (select distinct trim(x) as item from unnest(p_names) x where length(trim(x)) >= 3) n
    join public.tilbud_current o
      on case when length(n.item) >= 4
              then strpos(lower(o.name || ' ' || coalesce(o.brand, '')), lower(n.item)) > 0
              else lower(o.name || ' ' || coalesce(o.brand, '')) ~
                   ('(^|[^a-zæøåäöé0-9])' || regexp_replace(lower(n.item), '([.*+?^${}()|\[\]\\])', '\\\1', 'g'))
         end
  ) m
  where m.rn <= greatest(1, least(p_limit, 20));
$fn$;
revoke all on function public.tilbud_match(text[], int) from public, anon;
grant execute on function public.tilbud_match(text[], int) to authenticated;

-- Runes valg 17. dec: Rema 1000, Netto, SuperBrugsen og BilkaToGo (Bilkas madvarer), kun mad.
-- categories: {kæde: [kategori-slugs]}; kæder uden liste hentes helt (de er små og næsten kun mad).
alter table public.tilbud_meta add column if not exists categories jsonb not null default '{}'::jsonb;
alter table public.tilbud_offers add column if not exists category text;
update public.tilbud_meta set
  chains = array['rema1000','netto','superbrugsen','bilkatogo'],
  max_pages = 8,
  categories = '{"bilkatogo":["mejeri-og-koel","koed-og-fisk","frugt-og-groent","broed-og-kager","kolonial","frost","drikkevarer"]}'::jsonb
where id = 1;

-- Henter tilbud kl. 05:00 UTC (06:00 dansk vintertid, 07:00 sommertid; Runes valg), efter prej.dk's natlige opdatering
-- og nulstilling af kvoten ved midnat UTC. Godkendt af Rune 17. dec.
select cron.schedule('tilbud-nightly', '0 5 * * *', $$
  select net.http_post(
    url := 'https://vydqkefzithnugprzreo.supabase.co/functions/v1/tilbud',
    body := '{"action":"refresh"}'::jsonb,
    headers := jsonb_build_object('Content-Type','application/json','x-cron-key',(select key from public.tilbud_cron where id = 1)),
    timeout_milliseconds := 120000
  );
$$);

-- Overvågede varer (fælles for familien): søgeord, der matches mod dagens tilbud.
create table if not exists public.tilbud_watch (
  id uuid primary key default gen_random_uuid(),
  term text not null check (length(trim(term)) >= 3),
  added_by text,
  created_at timestamptz not null default now()
);
create unique index if not exists tilbud_watch_term_idx on public.tilbud_watch (lower(trim(term)));
alter table public.tilbud_watch enable row level security;
create policy "allowed users read tilbud_watch" on public.tilbud_watch for select to authenticated using (public.is_allowed_user());
create policy "allowed users add tilbud_watch" on public.tilbud_watch for insert to authenticated with check (public.is_allowed_user());
create policy "allowed users remove tilbud_watch" on public.tilbud_watch for delete to authenticated using (public.is_allowed_user());
alter publication supabase_realtime add table public.tilbud_watch;

-- Viewet blev lavet før kolonnen category, så "select *" manglede den (0 tilbud på skærmen). Genskabt.
create or replace view public.tilbud_current with (security_invoker = true) as
  select * from public.tilbud_offers
  where offer_ends is null or offer_ends >= (now() at time zone 'Europe/Copenhagen')::date;
grant select on public.tilbud_current to authenticated;
