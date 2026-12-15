-- ============================================================
-- Auto Blog Enhancements
-- 1) blog-images storage bucket for topic cover images
-- 2) auto_blog_notes table for persistent experience notes
-- 3) blog_topics.cover_image_url for per-topic cover images
-- 4) Update auto_blog_settings defaults (enabled=true, auto_publish=true)
-- Run AFTER supabase/auto-blog-schema.sql
-- ============================================================

-- ---------- 1) blog-images storage bucket ----------
insert into storage.buckets (id, name, public)
values ('blog-images', 'blog-images', true)
on conflict (id) do update set public = true;

-- Storage policies for blog-images
drop policy if exists "blog_images_public_read" on storage.objects;
create policy "blog_images_public_read" on storage.objects
  for select using (bucket_id = 'blog-images');

drop policy if exists "blog_images_admin_insert" on storage.objects;
create policy "blog_images_admin_insert" on storage.objects
  for insert with check (bucket_id = 'blog-images' and public.is_admin());

drop policy if exists "blog_images_admin_update" on storage.objects;
create policy "blog_images_admin_update" on storage.objects
  for update using (bucket_id = 'blog-images' and public.is_admin());

drop policy if exists "blog_images_admin_delete" on storage.objects;
create policy "blog_images_admin_delete" on storage.objects
  for delete using (bucket_id = 'blog-images' and public.is_admin());

-- ---------- 2) auto_blog_notes table for persistent experience notes ----------
create table if not exists public.auto_blog_notes (
  id uuid primary key default gen_random_uuid(),
  topic_id uuid not null references public.blog_topics(id) on delete cascade,
  experience_notes jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint auto_blog_notes_topic_unique unique (topic_id),
  constraint auto_blog_notes_valid check (public.blog_topic_notes_valid(experience_notes))
);

create index if not exists auto_blog_notes_topic_idx on public.auto_blog_notes (topic_id);

-- RLS for auto_blog_notes
alter table public.auto_blog_notes enable row level security;

drop policy if exists "admin_all_auto_blog_notes" on public.auto_blog_notes;
create policy "admin_all_auto_blog_notes" on public.auto_blog_notes
  for all using (public.is_admin()) with check (public.is_admin());

-- Grant permissions
grant select, insert, update, delete on public.auto_blog_notes to authenticated;
grant all on public.auto_blog_notes to service_role;

-- Trigger for updated_at
drop trigger if exists auto_blog_notes_touch on public.auto_blog_notes;
create trigger auto_blog_notes_touch
  before update on public.auto_blog_notes
  for each row execute function public.auto_blog_touch_updated_at();

-- ---------- 3) blog_topics.cover_image_url ----------
-- Per-topic cover image saved from the Auto Blog form. Generated
-- blog uses this, else settings cover, else /og-image.png.
alter table public.blog_topics
  add column if not exists cover_image_url text;

-- ---------- 4) Update auto_blog_settings defaults ----------
-- Update existing row to have enabled=true, auto_publish=true
update public.auto_blog_settings
set enabled = true,
    auto_publish = true,
    updated_at = now()
where id = 1;

-- Update column defaults for future inserts
alter table public.auto_blog_settings
  alter column enabled set default true,
  alter column auto_publish set default true;

-- Reschedule cron job with new settings (enabled=true)
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform public.reschedule_auto_blog_cron();
  else
    raise notice 'pg_cron not enabled. Enable it, then run: select public.reschedule_auto_blog_cron();';
  end if;
exception when others then
  raise notice 'Could not reschedule cron: %', sqlerrm;
end $$;