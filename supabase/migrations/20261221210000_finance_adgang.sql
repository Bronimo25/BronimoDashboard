-- Budget og aktier: kun voksnes egne konti. Køkkenskærmens konto er altid logget ind og skal ikke kunne læse dem.
-- Nye konti får ikke adgang af sig selv; sæt finance = true på dem, der skal se økonomien.
alter table public.allowed_users add column if not exists finance boolean not null default false;
update public.allowed_users set finance = true where display_name is distinct from 'Køkkenskærmen';

create or replace function public.can_see_finance() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from allowed_users where email = auth.jwt() ->> 'email' and finance);
$$;
revoke all on function public.can_see_finance() from public, anon;
grant execute on function public.can_see_finance() to authenticated;

alter policy "allowed users can select budget_data" on public.budget_data using (public.can_see_finance());
alter policy "allowed users can insert budget_data" on public.budget_data with check (public.can_see_finance());
alter policy "allowed users can update budget_data" on public.budget_data using (public.can_see_finance()) with check (public.can_see_finance());
alter policy "allowed users all aktie_accounts" on public.aktie_accounts using (public.can_see_finance()) with check (public.can_see_finance());
alter policy "allowed users all aktie_transactions" on public.aktie_transactions using (public.can_see_finance()) with check (public.can_see_finance());
alter policy "allowed users all aktie_securities" on public.aktie_securities using (public.can_see_finance()) with check (public.can_see_finance());
alter policy "allowed users all aktie_price_history" on public.aktie_price_history using (public.can_see_finance()) with check (public.can_see_finance());
alter policy "allowed users all aktie_rules" on public.aktie_rules using (public.can_see_finance()) with check (public.can_see_finance());
