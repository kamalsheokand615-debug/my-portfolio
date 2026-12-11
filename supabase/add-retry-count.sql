-- ============================================================
-- Add retry_count column to blog_topics for auto-blog retry tracking
-- Run AFTER supabase/auto-blog-schema.sql
-- ============================================================

alter table public.blog_topics
add column if not exists retry_count integer not null default 0 check (retry_count >= 0);

-- Optional: index for querying topics by retry count
create index if not exists blog_topics_retry_count_idx
  on public.blog_topics (retry_count) where retry_count > 0;