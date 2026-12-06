-- Fælles adgang til tilbud for både dashboardet og indkøbsappen (Dosmor).
-- Begge apps bruger samme login og RLS (is_allowed_user), så de kan læse samme data.

-- Aktuelle og kommende tilbud (udløbne filtreres fra)
create or replace view public.tilbud_current with (security_invoker = true) as
  select * from public.tilbud_offers
  where offer_ends is null or offer_ends >= (now() at time zone 'Europe/Copenhagen')::date;

-- Matcher varenavne mod tilbud (samme regel som tilbud.js). Varenavnet skal have mindst 3 tegn.
-- 4+ tegn må stå hvor som helst i tilbuddets navn/mærke ("mælk" i "letmælk"); 3 tegn skal stå i starten af et ord ("ost" ikke i "postej"). Returnerer op til p_limit tilbud pr. vare, de billigste først.
--   select * from tilbud_match(array['mælk','kaffe'], 3);
create or replace function public.tilbud_match(p_names text[], p_limit int default 3)
returns table (item text, id bigint, chain_slug text, chain_name text, name text, brand text,
               price int, normal_price int, discount_pct int, unit_price_label text,
               offer_starts date, offer_ends date)
language sql stable security invoker set search_path = ''
as $fn$
  select m.item, m.id, m.chain_slug, m.chain_name, m.name, m.brand, m.price, m.normal_price,
         m.discount_pct, m.unit_price_label, m.offer_starts, m.offer_ends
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
grant select on public.tilbud_current to authenticated;
