-- Prøver de tomme kæder igen kl. 08, 11 og 15 UTC (9, 12 og 16 dansk vintertid, en time senere om sommeren).
-- Prej kan få en kædes nye tilbud efter vores hentning kl. 05 UTC (fx Netto 27. dec 2026). Koster ét kald pr. tom kæde.
select cron.schedule('tilbud-retry', '0 8,11,15 * * *', $$
  select net.http_post(
    url := 'https://vydqkefzithnugprzreo.supabase.co/functions/v1/tilbud',
    body := '{"action":"retry"}'::jsonb,
    headers := jsonb_build_object('Content-Type','application/json','x-cron-key',(select key from public.tilbud_cron where id = 1)),
    timeout_milliseconds := 120000
  );
$$);
