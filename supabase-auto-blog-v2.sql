-- Auto Blog v2 (safe additions only)
-- Run in Supabase SQL Editor AFTER supabase-auto-blog-setup.sql.
-- No secrets. No cron/Vault changes.

alter table public.blog_automation_settings add column if not exists target_reader text;
alter table public.blog_automation_settings add column if not exists default_category text;
alter table public.blog_automation_settings add column if not exists schedule_mode text not null default 'interval';
alter table public.blog_automation_settings add column if not exists daily_time text;
alter table public.blog_automation_settings add column if not exists daily_start_date date;

alter table public.blog_topics add column if not exists target_reader text;
alter table public.blog_topics add column if not exists category text;
alter table public.blog_topics add column if not exists scheduled_at timestamptz;
alter table public.blog_topics add column if not exists image_url text;
alter table public.blog_topics add column if not exists image_alt text;

create table if not exists public.blog_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null,
  created_at timestamptz not null default now()
);

create unique index if not exists blog_categories_name_key on public.blog_categories (lower(name));
create unique index if not exists blog_categories_slug_key on public.blog_categories (slug);

alter table public.blog_categories enable row level security;

drop policy if exists "auth full blog categories" on public.blog_categories;
create policy "auth full blog categories" on public.blog_categories
  for all to authenticated using (true) with check (true);

drop policy if exists "public read blog categories" on public.blog_categories;
create policy "public read blog categories" on public.blog_categories
  for select using (true);

grant select, insert, update, delete on public.blog_categories to authenticated;
grant select on public.blog_categories to anon;

insert into public.blog_categories (name, slug) values
  ('Digital Marketing', 'digital-marketing'),
  ('AI', 'ai'),
  ('SEO', 'seo'),
  ('Social Media', 'social-media'),
  ('Web Development', 'web-development'),
  ('Video Editing', 'video-editing')
on conflict do nothing;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'blog-images',
  'blog-images',
  true,
  2097152,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do nothing;

drop policy if exists "public read blog images" on storage.objects;
create policy "public read blog images" on storage.objects
  for select using (bucket_id = 'blog-images');

drop policy if exists "auth insert blog images" on storage.objects;
create policy "auth insert blog images" on storage.objects
  for insert to authenticated with check (bucket_id = 'blog-images');

drop policy if exists "auth update blog images" on storage.objects;
create policy "auth update blog images" on storage.objects
  for update to authenticated using (bucket_id = 'blog-images') with check (bucket_id = 'blog-images');

drop policy if exists "auth delete blog images" on storage.objects;
create policy "auth delete blog images" on storage.objects
  for delete to authenticated using (bucket_id = 'blog-images');

notify pgrst, 'reload schema';
