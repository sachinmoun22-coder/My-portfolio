-- ============================================================================
-- Auto Blog setup (Project 6)
-- Run this in the Supabase SQL Editor AFTER supabase-blog-setup.sql.
--
-- Before running the cron scheduler:
--   The shared secret is generated automatically and stored in Supabase Vault.
--   After running this file, copy it into the Edge Function secret AUTO_BLOG_SECRET:
--     select decrypted_secret from vault.decrypted_secrets where name = 'auto_blog_secret';
--   The function URL below already points at project qiwplbvrbhvgojtcckug.
-- ============================================================================

-- Extra blog_posts columns used by the admin editor and auto posts.
-- (Safe to run even if the columns already exist.)
alter table public.blog_posts add column if not exists focus_keyword text;
alter table public.blog_posts add column if not exists experience_notes text;
alter table public.blog_posts add column if not exists target_reader text;
alter table public.blog_posts add column if not exists language text default 'English';
alter table public.blog_posts add column if not exists outline jsonb not null default '[]'::jsonb;
alter table public.blog_posts add column if not exists facts jsonb not null default '[]'::jsonb;
alter table public.blog_posts add column if not exists facts_checked boolean not null default false;
alter table public.blog_posts add column if not exists checklist jsonb not null default '{}'::jsonb;
alter table public.blog_posts add column if not exists internal_links jsonb not null default '[]'::jsonb;
alter table public.blog_posts add column if not exists noindex boolean not null default false;

-- ---------------------------------------------------------------------------
-- Topic queue
-- ---------------------------------------------------------------------------
create table if not exists public.blog_topics (
  id uuid primary key default gen_random_uuid(),
  topic text not null,
  status text not null default 'queued',
  post_id uuid references public.blog_posts(id) on delete set null,
  error text,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.blog_topics add column if not exists topic text;
alter table public.blog_topics add column if not exists status text not null default 'queued';
alter table public.blog_topics add column if not exists post_id uuid references public.blog_posts(id) on delete set null;
alter table public.blog_topics add column if not exists error text;
alter table public.blog_topics add column if not exists published_at timestamptz;
alter table public.blog_topics add column if not exists created_at timestamptz not null default now();
alter table public.blog_topics add column if not exists updated_at timestamptz not null default now();

create index if not exists blog_topics_status_idx on public.blog_topics (status, created_at);

-- ---------------------------------------------------------------------------
-- Run log
-- ---------------------------------------------------------------------------
create table if not exists public.blog_runs (
  id uuid primary key default gen_random_uuid(),
  topic_id uuid references public.blog_topics(id) on delete set null,
  topic text,
  post_id uuid references public.blog_posts(id) on delete set null,
  post_title text,
  post_slug text,
  status text not null default 'success',
  message text,
  created_at timestamptz not null default now()
);

alter table public.blog_runs add column if not exists topic_id uuid references public.blog_topics(id) on delete set null;
alter table public.blog_runs add column if not exists topic text;
alter table public.blog_runs add column if not exists post_id uuid references public.blog_posts(id) on delete set null;
alter table public.blog_runs add column if not exists post_title text;
alter table public.blog_runs add column if not exists post_slug text;
alter table public.blog_runs add column if not exists status text not null default 'success';
alter table public.blog_runs add column if not exists message text;
alter table public.blog_runs add column if not exists created_at timestamptz not null default now();

create index if not exists blog_runs_created_idx on public.blog_runs (created_at desc);

-- ---------------------------------------------------------------------------
-- Automation settings (single row, id = 1)
-- ---------------------------------------------------------------------------
create table if not exists public.blog_automation_settings (
  id int primary key default 1,
  enabled boolean not null default false,
  interval_hours int not null default 24,
  running boolean not null default false,
  running_at timestamptz,
  last_run_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint blog_automation_single_row check (id = 1)
);

alter table public.blog_automation_settings add column if not exists enabled boolean not null default false;
alter table public.blog_automation_settings add column if not exists interval_hours int not null default 24;
alter table public.blog_automation_settings add column if not exists running boolean not null default false;
alter table public.blog_automation_settings add column if not exists running_at timestamptz;
alter table public.blog_automation_settings add column if not exists last_run_at timestamptz;
alter table public.blog_automation_settings add column if not exists updated_at timestamptz not null default now();

insert into public.blog_automation_settings (id, enabled, interval_hours)
values (1, false, 24)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Row Level Security and grants (admin only; the Edge Function uses the
-- service role key and is not affected by RLS)
-- ---------------------------------------------------------------------------
alter table public.blog_topics enable row level security;
alter table public.blog_runs enable row level security;
alter table public.blog_automation_settings enable row level security;

drop policy if exists "auth full blog topics" on public.blog_topics;
drop policy if exists "auth full blog runs" on public.blog_runs;
drop policy if exists "auth full blog automation settings" on public.blog_automation_settings;

create policy "auth full blog topics" on public.blog_topics
  for all to authenticated using (true) with check (true);
create policy "auth full blog runs" on public.blog_runs
  for all to authenticated using (true) with check (true);
create policy "auth full blog automation settings" on public.blog_automation_settings
  for all to authenticated using (true) with check (true);

grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.blog_topics to authenticated;
grant select, insert, update, delete on public.blog_runs to authenticated;
grant select, insert, update, delete on public.blog_automation_settings to authenticated;

-- ---------------------------------------------------------------------------
-- Blog identity defaults (editable from the admin Auto Blog page)
-- ---------------------------------------------------------------------------
insert into public.site_content (key, value) values
  ('blog_name', 'AI Marketing Notes by Sachin Moun'),
  ('blog_tagline', 'Simple AI-powered digital marketing for beginners'),
  ('blog_about', $about$I'm Sachin Moun, a digital marketing student at Zed-King Institute, Kaithal. This blog shares simple, beginner-friendly ideas on using AI tools for SEO, content, social media and ads. Posts are written and published automatically by an AI workflow I built as part of my course project.$about$)
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- Extensions for the scheduler
-- If these fail, enable pg_cron and pg_net from Dashboard > Database > Extensions.
-- ---------------------------------------------------------------------------
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- ---------------------------------------------------------------------------
-- Scheduler secrets in Supabase Vault.
-- auto_blog_secret is generated here (256-bit random) and MUST be copied into
-- the AUTO_BLOG_SECRET Edge Function secret so pg_cron and the function agree.
-- Read it after running this file with:
--   select decrypted_secret from vault.decrypted_secrets where name = 'auto_blog_secret';
-- auto_blog_url is the deployed function URL.
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'auto_blog_secret') then
    perform vault.create_secret(
      replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
      'auto_blog_secret',
      'Shared secret used by pg_cron to call the auto-blog Edge Function'
    );
  end if;

  if not exists (select 1 from vault.secrets where name = 'auto_blog_url') then
    perform vault.create_secret(
      'https://qiwplbvrbhvgojtcckug.supabase.co/functions/v1/auto-blog',
      'auto_blog_url',
      'Deployed auto-blog Edge Function URL'
    );
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Runs the function only when the saved interval has passed. The cron job
-- fires every 30 minutes, but this function reads enabled + interval_hours
-- from blog_automation_settings so you can change the schedule in the admin UI.
-- ---------------------------------------------------------------------------
create or replace function public.run_auto_blog_if_due()
returns void
language plpgsql
security definer
set search_path = public, vault, net
as $$
declare
  s public.blog_automation_settings%rowtype;
  v_secret text;
  v_url text;
begin
  select * into s from public.blog_automation_settings where id = 1;
  if not found or not s.enabled then
    return;
  end if;

  if s.last_run_at is not null
     and now() - s.last_run_at < make_interval(hours => greatest(s.interval_hours, 1)) then
    return;
  end if;

  select decrypted_secret into v_secret
    from vault.decrypted_secrets where name = 'auto_blog_secret' limit 1;
  select decrypted_secret into v_url
    from vault.decrypted_secrets where name = 'auto_blog_url' limit 1;

  if coalesce(v_secret, '') = '' or coalesce(v_url, '') = '' then
    raise notice 'auto-blog skipped: missing vault secrets auto_blog_secret / auto_blog_url';
    return;
  end if;

  perform net.http_post(
    url := v_url,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-auto-blog-secret', v_secret
    ),
    body := jsonb_build_object('source', 'cron'),
    timeout_milliseconds := 60000
  );

  update public.blog_automation_settings
    set last_run_at = now(), updated_at = now()
    where id = 1;
end;
$$;

revoke all on function public.run_auto_blog_if_due() from public;
revoke all on function public.run_auto_blog_if_due() from anon;
revoke all on function public.run_auto_blog_if_due() from authenticated;

-- ---------------------------------------------------------------------------
-- Cron job (every 30 minutes; the function checks the real interval)
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from cron.job where jobname = 'auto-blog-check') then
    perform cron.unschedule('auto-blog-check');
  end if;
end $$;

select cron.schedule(
  'auto-blog-check',
  '*/30 * * * *',
  $$select public.run_auto_blog_if_due();$$
);

-- ---------------------------------------------------------------------------
-- Useful checks
-- select * from public.blog_automation_settings;
-- select * from public.blog_topics order by created_at;
-- select * from public.blog_runs order by created_at desc limit 20;
-- select * from cron.job;
-- select public.run_auto_blog_if_due();  -- manual trigger after deployment
-- ---------------------------------------------------------------------------
