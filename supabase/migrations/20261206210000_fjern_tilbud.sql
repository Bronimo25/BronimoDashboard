-- Tilbudsfunktionen (prej.dk) er fjernet igen efter ønske fra Rune.
drop function if exists public.tilbud_match(text[], int);
drop view if exists public.tilbud_current;
alter publication supabase_realtime drop table public.tilbud_offers, public.tilbud_meta;
drop table if exists public.tilbud_offers;
drop table if exists public.tilbud_meta;
drop function if exists public.prej_set_key(text);
drop function if exists public.prej_key_status();
drop function if exists public.prej_get_key();
delete from vault.secrets where name = 'prej_api_key';
