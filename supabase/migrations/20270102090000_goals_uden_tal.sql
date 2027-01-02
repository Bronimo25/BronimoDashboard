-- Mål uden tal (kind = 'check'), fx "Passe mine sorte jeans": egen tekst og den dag, målet blev nået.
alter table public.goals add column if not exists title text;
alter table public.goals add column if not exists done_on date; -- null = ikke nået endnu
