-- Image picker + cover dedupe (safe / idempotent). Run in Supabase SQL Editor.

alter table public.blog_posts add column if not exists cover_source_id text;
alter table public.blog_posts add column if not exists image_credit text;

alter table public.auto_blog_settings add column if not exists image_style text not null default 'illustration';
alter table public.auto_blog_settings add column if not exists allow_people boolean not null default false;

create table if not exists public.used_images (
  id uuid primary key default gen_random_uuid(),
  source text not null default 'pixabay',
  source_id text not null,
  page_url text,
  author text,
  post_id uuid references public.blog_posts(id) on delete set null,
  storage_path text,
  used_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint used_images_source_id_unique unique (source, source_id)
);

create index if not exists used_images_source_idx on public.used_images (source, source_id);
create index if not exists used_images_post_idx on public.used_images (post_id);

alter table public.used_images enable row level security;

drop policy if exists "auth full used images" on public.used_images;
create policy "auth full used images" on public.used_images
  for all to authenticated using (true) with check (true);

grant select, insert, update, delete on public.used_images to authenticated;
grant select, insert, update, delete on public.used_images to service_role;
