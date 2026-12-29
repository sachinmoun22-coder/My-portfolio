-- Auto Blog exact-time scheduler cron (run in Supabase SQL Editor).
-- Safe to run again: unschedules existing job first.
-- Replace placeholders before running. NEVER commit real secret values.

create extension if not exists pg_cron;
create extension if not exists pg_net;

alter table public.auto_blog_settings add column if not exists start_date text;
alter table public.auto_blog_settings add column if not exists publish_time text not null default '11:00';
alter table public.auto_blog_settings add column if not exists lead_hours int not null default 3;
alter table public.auto_blog_settings add column if not exists interval_days int not null default 1;
alter table public.auto_blog_settings add column if not exists pattern jsonb not null default '["portfolio","blogger"]'::jsonb;
alter table public.auto_blog_settings add column if not exists paused boolean not null default false;

insert into public.auto_blog_settings (id)
values (1)
on conflict (id) do nothing;

update public.auto_blog_settings
   set enabled = true,
       paused = false,
       publish_time = '11:00',
       lead_hours = 3,
       start_date = coalesce(nullif(start_date, ''), to_char((now() at time zone 'Asia/Kolkata')::date, 'YYYY-MM-DD'))
 where id = 1;

create or replace function public.auto_blog_tick()
returns void
language plpgsql
security definer
as $$
declare
  v_enabled boolean := false;
  v_paused boolean := false;
  v_has_prepare boolean := false;
  v_has_pending_run boolean := false;
  v_has_due_publish boolean := false;
begin
  select coalesce(enabled, false), coalesce(paused, false)
    into v_enabled, v_paused
  from public.auto_blog_settings
  where id = 1;

  if not v_enabled or v_paused then
    return;
  end if;

  select exists (
    select 1
    from public.auto_blog_slots s
    join public.auto_blog_settings st on st.id = 1
    where s.status = 'planned'
      and s.scheduled_at is not null
      and s.scheduled_at - make_interval(hours => coalesce(st.lead_hours, 3)) <= now()
  ) into v_has_prepare;

  select exists (
    select 1
    from public.auto_blog_runs r
    where r.status in ('pending', 'running')
      and (r.locked_until is null or r.locked_until < now())
  ) into v_has_pending_run;

  select exists (
    select 1
    from public.auto_blog_slots
    where status = 'ready'
      and scheduled_at is not null
      and scheduled_at <= now()
  ) into v_has_due_publish;

  if not (v_has_prepare or v_has_pending_run or v_has_due_publish) then
    return;
  end if;

  perform net.http_post(
    url := 'https://<PROJECT_REF>.supabase.co/functions/v1/auto-blog',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer <ANON_KEY_PLACEHOLDER>',
      'x-cron-secret', '<CRON_SECRET_PLACEHOLDER>'
    ),
    body := jsonb_build_object('action', 'tick'),
    timeout_milliseconds := 120000
  );
end;
$$;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'auto-blog-tick') then
    perform cron.unschedule('auto-blog-tick');
  end if;
end $$;

select cron.schedule('auto-blog-tick', '* * * * *', $$select public.auto_blog_tick();$$);

-- Manual check:
-- select * from cron.job where jobname = 'auto-blog-tick';
-- select public.auto_blog_tick();
-- To unschedule:
-- select cron.unschedule('auto-blog-tick');
