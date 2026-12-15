-- ============================================================
-- Add cover_image_url to blog_topics (Auto Blog topic cover)
-- Run in Supabase SQL Editor. Safe to re-run (idempotent).
-- Admin UI (AutoBlog.jsx) already saves cover_image_url on
-- blog_topics; without this column PostgREST rejects the
-- insert/update and the Edge Function cannot read the cover.
-- The blog-images storage bucket + policies are already in
-- supabase/auto-blog-enhancements.sql (public read, admin write).
-- ============================================================

alter table public.blog_topics
  add column if not exists cover_image_url text;

comment on column public.blog_topics.cover_image_url is
  'Optional per-topic cover image. Generated blog uses this, else auto_blog_settings.cover_image_url, else /og-image.png.';
