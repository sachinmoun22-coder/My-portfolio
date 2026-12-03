-- Run this in Supabase SQL Editor to enable the admin blog
create table if not exists blog_posts (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  slug text not null,
  excerpt text,
  content text,
  cover_image_url text,
  cover_alt text,
  category text,
  tags text[] not null default '{}',
  status text not null default 'draft',
  published_at timestamptz,
  seo_title text,
  seo_description text,
  faq jsonb not null default '[]'::jsonb,
  author text default 'Sachin Moun',
  reading_time int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table blog_posts add column if not exists title text;
alter table blog_posts add column if not exists slug text;
alter table blog_posts add column if not exists excerpt text;
alter table blog_posts add column if not exists content text;
alter table blog_posts add column if not exists cover_image_url text;
alter table blog_posts add column if not exists cover_alt text;
alter table blog_posts add column if not exists category text;
alter table blog_posts add column if not exists tags text[] not null default '{}';
alter table blog_posts add column if not exists status text not null default 'draft';
alter table blog_posts add column if not exists published_at timestamptz;
alter table blog_posts add column if not exists seo_title text;
alter table blog_posts add column if not exists seo_description text;
alter table blog_posts add column if not exists faq jsonb not null default '[]'::jsonb;
alter table blog_posts add column if not exists author text default 'Sachin Moun';
alter table blog_posts add column if not exists reading_time int not null default 1;
alter table blog_posts add column if not exists created_at timestamptz not null default now();
alter table blog_posts add column if not exists updated_at timestamptz not null default now();

do $$
begin
  create unique index if not exists blog_posts_slug_key on blog_posts (slug);
exception when others then
  raise notice 'Skipped unique slug index: %', sqlerrm;
end $$;
create index if not exists blog_posts_published_idx on blog_posts (status, published_at desc);

alter table blog_posts enable row level security;

drop policy if exists "public read blog posts" on blog_posts;
drop policy if exists "auth full blog posts" on blog_posts;
create policy "public read blog posts" on blog_posts
  for select using (status = 'published' and published_at is not null and published_at <= now());
create policy "auth full blog posts" on blog_posts
  for all to authenticated using (true) with check (true);

grant usage on schema public to anon, authenticated;
grant select on public.blog_posts to anon, authenticated;
grant select, insert, update, delete on public.blog_posts to authenticated;
