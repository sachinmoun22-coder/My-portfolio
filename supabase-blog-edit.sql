-- Blog post editor safety + slug redirects + revisions
-- Run in Supabase SQL Editor. No secrets. Safe to run multiple times.

-- ---------------------------------------------------------------------------
-- Columns needed by the admin editor (safe if they already exist)
-- ---------------------------------------------------------------------------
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
-- Slug redirect history (old slug -> current post). Used for 301 redirects.
-- ---------------------------------------------------------------------------
create table if not exists public.blog_slug_redirects (
  id uuid primary key default gen_random_uuid(),
  old_slug text not null,
  post_id uuid not null references public.blog_posts(id) on delete cascade,
  created_at timestamptz not null default now()
);

create unique index if not exists blog_slug_redirects_old_slug_key
  on public.blog_slug_redirects (lower(old_slug));
create index if not exists blog_slug_redirects_post_id_idx
  on public.blog_slug_redirects (post_id);

alter table public.blog_slug_redirects enable row level security;

drop policy if exists "auth full blog slug redirects" on public.blog_slug_redirects;
create policy "auth full blog slug redirects" on public.blog_slug_redirects
  for all to authenticated using (true) with check (true);

drop policy if exists "public read blog slug redirects" on public.blog_slug_redirects;
create policy "public read blog slug redirects" on public.blog_slug_redirects
  for select using (true);

grant select, insert, update, delete on public.blog_slug_redirects to authenticated;
grant select, insert, update, delete on public.blog_slug_redirects to service_role;
grant select on public.blog_slug_redirects to anon;

-- ---------------------------------------------------------------------------
-- Post revision snapshots (last 5 kept per post by app logic)
-- ---------------------------------------------------------------------------
create table if not exists public.blog_post_revisions (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.blog_posts(id) on delete cascade,
  snapshot jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists blog_post_revisions_post_id_created_idx
  on public.blog_post_revisions (post_id, created_at desc);

alter table public.blog_post_revisions enable row level security;

drop policy if exists "auth full blog post revisions" on public.blog_post_revisions;
create policy "auth full blog post revisions" on public.blog_post_revisions
  for all to authenticated using (true) with check (true);

grant select, insert, update, delete on public.blog_post_revisions to authenticated;
grant select, insert, update, delete on public.blog_post_revisions to service_role;

-- ---------------------------------------------------------------------------
-- Ensure blog_posts RLS/grants support authenticated admin edits.
-- (Public site reads published posts via anon; service_role bypasses RLS.)
-- ---------------------------------------------------------------------------
alter table public.blog_posts enable row level security;

drop policy if exists "auth full blog posts" on public.blog_posts;
create policy "auth full blog posts" on public.blog_posts
  for all to authenticated using (true) with check (true);

drop policy if exists "public read published blog posts" on public.blog_posts;
create policy "public read published blog posts" on public.blog_posts
  for select to anon using (status in ('published', 'scheduled') and (published_at is null or published_at <= now()));

grant select, insert, update, delete on public.blog_posts to authenticated;
grant select, insert, update, delete on public.blog_posts to service_role;
grant select on public.blog_posts to anon;

notify pgrst, 'reload schema';
