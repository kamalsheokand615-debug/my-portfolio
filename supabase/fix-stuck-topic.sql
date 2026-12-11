-- ============================================================
-- Fix stuck Auto Blog topic
-- Run in Supabase Dashboard → SQL Editor
-- ============================================================

-- 1. First, check the stuck topic
select id, focus_keyword, status, error_message, updated_at, created_at
from public.blog_topics
where status = 'processing'
order by updated_at desc;

-- 2. Reset stuck topic to 'queued' (preserves notes, cover_image_url, sort_order)
-- Only run if you confirmed the topic is truly stuck (not currently running)
update public.blog_topics
set status = 'queued',
    error_message = 'Reset from stuck processing state on ' || now()::text,
    updated_at = now()
where status = 'processing'
  and updated_at < now() - interval '10 minutes';  -- stuck for more than 10 minutes

-- 3. Verify reset
select id, focus_keyword, status, error_message, updated_at
from public.blog_topics
where status in ('queued', 'processing')
order by updated_at desc;

-- 4. Also check recent runs to understand skip reasons
select started_at, finished_at, result, topic_keyword, error_message, details
from public.auto_blog_runs
order by started_at desc
limit 20;