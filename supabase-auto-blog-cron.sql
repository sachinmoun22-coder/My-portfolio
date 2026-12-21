-- Auto Blog Agent cron (every 5 minutes). Run in Supabase SQL Editor.
-- Safe to run again: it unschedules the existing job first.
-- Replace placeholders before running. NEVER commit real secret values.

-- Enable extensions if allowed (Dashboard > Database > Extensions also works)
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Unschedule old job name if it exists
do $$
begin
  if exists (select 1 from cron.job where jobname = 'auto-blog-tick') then
    perform cron.unschedule('auto-blog-tick');
  end if;
end $$;

-- Schedule: every 5 minutes call the Edge Function tick action.
-- IMPORTANT: replace the two placeholders below.
--   <PROJECT_REF>          = your Supabase project ref (example: qiwplbvrbhvgojtcckug)
--   <ANON_KEY_PLACEHOLDER> = your project's anon/public key (Dashboard > Project Settings > API)
--   <CRON_SECRET_PLACEHOLDER> = the SAME value you set as CRON_SECRET in Edge Function secrets
select cron.schedule(
  'auto-blog-tick',
  '*/5 * * * *',
  $$
  select net.http_post(
    url := 'https://<PROJECT_REF>.supabase.co/functions/v1/auto-blog',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer <ANON_KEY_PLACEHOLDER>',
      'x-cron-secret', '<CRON_SECRET_PLACEHOLDER>'
    ),
    body := jsonb_build_object('action', 'tick'),
    timeout_milliseconds := 120000
  );
  $$
);

-- Manual check:
-- select * from cron.job where jobname = 'auto-blog-tick';
-- To unschedule:
-- select cron.unschedule('auto-blog-tick');
--
-- Dashboard alternative (no SQL):
-- 1) Supabase Dashboard > Integrations / Database > Cron (pg_cron)
-- 2) Create job: name auto-blog-tick, schedule */5 * * * *
-- 3) Job type: HTTP POST
-- 4) URL: https://<PROJECT_REF>.supabase.co/functions/v1/auto-blog
-- 5) Headers: Content-Type: application/json
--             Authorization: Bearer <ANON_KEY_PLACEHOLDER>
--             x-cron-secret: <CRON_SECRET_PLACEHOLDER>
-- 6) Body: {"action":"tick"}
