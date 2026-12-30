-- Auto Blog Agent (safe / idempotent). Run in Supabase SQL Editor.
-- Reuses existing auto-blog tables when present. Safe to run many times.
-- No secrets stored here.

-- ---------------------------------------------------------------------------
-- blog_posts: columns used by agent + Blogger handoff (add-only)
-- ---------------------------------------------------------------------------
alter table public.blog_posts add column if not exists content_html text;
alter table public.blog_posts add column if not exists auto_generated boolean not null default false;
alter table public.blog_posts add column if not exists sources jsonb not null default '[]'::jsonb;
alter table public.blog_posts add column if not exists image_credit text;
alter table public.blog_posts add column if not exists post_to_blogger boolean not null default false;
alter table public.blog_posts add column if not exists blogger_mode text default 'teaser';
alter table public.blog_posts add column if not exists blogger_draft boolean default true;
alter table public.blog_posts add column if not exists blogger_is_live boolean not null default false;
alter table public.blog_posts add column if not exists blogger_post_id text;
alter table public.blog_posts add column if not exists blogger_url text;
alter table public.blog_posts add column if not exists blogger_synced_at timestamptz;
alter table public.blog_posts add column if not exists blogger_error text;
alter table public.blog_posts add column if not exists publish_target text not null default 'portfolio';

-- ---------------------------------------------------------------------------
-- auto_blog_settings (single row, id = 1) - agent config
-- ---------------------------------------------------------------------------
create table if not exists public.auto_blog_settings (
  id int primary key default 1,
  enabled boolean not null default false,
  mode text not null default 'review',
  run_hour int not null default 9,
  categories jsonb not null default '["AI updates","Digital marketing","Vibe coding"]'::jsonb,
  language text not null default 'English',
  blogger_enabled boolean not null default true,
  blogger_mode text not null default 'teaser',
  blogger_draft boolean not null default true,
  use_serpapi boolean not null default true,
  serp_month text,
  serp_used int not null default 0,
  last_category_index int not null default 0,
  extra_instructions text,
  updated_at timestamptz not null default now(),
  constraint auto_blog_settings_single_row check (id = 1),
  constraint auto_blog_settings_mode check (mode in ('review', 'auto')),
  constraint auto_blog_settings_run_hour check (run_hour >= 0 and run_hour <= 23),
  constraint auto_blog_settings_serp_used check (serp_used >= 0)
);

alter table public.auto_blog_settings add column if not exists enabled boolean not null default false;
alter table public.auto_blog_settings add column if not exists mode text not null default 'review';
alter table public.auto_blog_settings add column if not exists run_hour int not null default 9;
alter table public.auto_blog_settings add column if not exists categories jsonb not null default '["AI updates","Digital marketing","Vibe coding"]'::jsonb;
alter table public.auto_blog_settings add column if not exists language text not null default 'English';
alter table public.auto_blog_settings add column if not exists blogger_enabled boolean not null default true;
alter table public.auto_blog_settings add column if not exists blogger_mode text not null default 'teaser';
alter table public.auto_blog_settings add column if not exists blogger_draft boolean not null default true;
alter table public.auto_blog_settings add column if not exists use_serpapi boolean not null default true;
alter table public.auto_blog_settings add column if not exists serp_month text;
alter table public.auto_blog_settings add column if not exists serp_used int not null default 0;
alter table public.auto_blog_settings add column if not exists last_category_index int not null default 0;
alter table public.auto_blog_settings add column if not exists extra_instructions text;
alter table public.auto_blog_settings add column if not exists updated_at timestamptz not null default now();

insert into public.auto_blog_settings (id)
values (1)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- auto_blog_runs (step-machine run log / state)
-- ---------------------------------------------------------------------------
create table if not exists public.auto_blog_runs (
  id uuid primary key default gen_random_uuid(),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null default 'pending',
  step text,
  state jsonb not null default '{}'::jsonb,
  topic text,
  post_id uuid references public.blog_posts(id) on delete set null,
  serp_used boolean not null default false,
  image_credit text,
  message text,
  retries int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint auto_blog_runs_status check (status in ('pending','running','done','failed','needs_approval'))
);

alter table public.auto_blog_runs add column if not exists started_at timestamptz not null default now();
alter table public.auto_blog_runs add column if not exists finished_at timestamptz;
alter table public.auto_blog_runs add column if not exists status text not null default 'pending';
alter table public.auto_blog_runs add column if not exists step text;
alter table public.auto_blog_runs add column if not exists state jsonb not null default '{}'::jsonb;
alter table public.auto_blog_runs add column if not exists topic text;
alter table public.auto_blog_runs add column if not exists post_id uuid references public.blog_posts(id) on delete set null;
alter table public.auto_blog_runs add column if not exists serp_used boolean not null default false;
alter table public.auto_blog_runs add column if not exists image_credit text;
alter table public.auto_blog_runs add column if not exists message text;
alter table public.auto_blog_runs add column if not exists retries int not null default 0;
alter table public.auto_blog_runs add column if not exists created_at timestamptz not null default now();
alter table public.auto_blog_runs add column if not exists updated_at timestamptz not null default now();

create index if not exists auto_blog_runs_status_idx on public.auto_blog_runs (status, created_at desc);
create index if not exists auto_blog_runs_started_idx on public.auto_blog_runs (started_at desc);

-- ---------------------------------------------------------------------------
-- Compatibility: keep existing blog_automation_settings row in sync-friendly
-- shape (older AutoBlog UI reads it). Add-only, no destructive change.
-- ---------------------------------------------------------------------------
alter table public.blog_automation_settings add column if not exists mode text default 'review';
alter table public.blog_automation_settings add column if not exists run_hour int default 9;

-- ---------------------------------------------------------------------------
-- RLS: admin only. Edge Function uses service role (bypasses RLS).
-- ---------------------------------------------------------------------------
alter table public.auto_blog_settings enable row level security;
alter table public.auto_blog_runs enable row level security;

drop policy if exists "auth full auto blog settings" on public.auto_blog_settings;
create policy "auth full auto blog settings" on public.auto_blog_settings
  for all to authenticated using (true) with check (true);

drop policy if exists "auth full auto blog runs" on public.auto_blog_runs;
create policy "auth full auto blog runs" on public.auto_blog_runs
  for all to authenticated using (true) with check (true);

grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.auto_blog_settings to authenticated;
grant select, insert, update, delete on public.auto_blog_runs to authenticated;
grant select, insert, update, delete on public.auto_blog_settings to service_role;
grant select, insert, update, delete on public.auto_blog_runs to service_role;

-- Storage bucket "portfolio" must exist and be public (used by the project for
-- project images/resume; agent stores blog cover at blog/auto-<slug>.jpg).
insert into storage.buckets (id, name, public)
values ('portfolio', 'portfolio', true)
on conflict (id) do nothing;

drop policy if exists "public read portfolio" on storage.objects;
create policy "public read portfolio" on storage.objects
  for select using (bucket_id = 'portfolio');

drop policy if exists "auth insert portfolio" on storage.objects;
create policy "auth insert portfolio" on storage.objects
  for insert to authenticated with check (bucket_id = 'portfolio');

drop policy if exists "auth update portfolio" on storage.objects;
create policy "auth update portfolio" on storage.objects
  for update to authenticated using (bucket_id = 'portfolio');

drop policy if exists "auth delete portfolio" on storage.objects;
create policy "auth delete portfolio" on storage.objects
  for delete to authenticated using (bucket_id = 'portfolio');

notify pgrst, 'reload schema';

-- Checks:
-- select * from public.auto_blog_settings;
-- select id,status,step,topic,message,started_at,finished_at from public.auto_blog_runs order by started_at desc limit 20;
