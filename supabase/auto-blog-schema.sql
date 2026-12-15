-- ============================================================
-- Auto Blog queue + scheduler for Kamaldeep's portfolio
-- Run this AFTER supabase-setup.sql and supabase/blog-schema.sql.
-- Supabase Dashboard -> SQL Editor -> paste -> Run.
-- ============================================================

create extension if not exists pgcrypto;
create extension if not exists pg_net;

-- ---------- Admin check (safe to re-run) ----------
create or replace function public.is_admin()
returns boolean language sql stable set search_path = '' as $$
  select coalesce(auth.jwt() ->> 'email', '') = 'kamalsheokand615@gmail.com'
$$;
grant execute on function public.is_admin() to anon, authenticated;

-- ---------- Auto Blog settings (single row) ----------
create table if not exists public.auto_blog_settings (
  id integer primary key default 1 check (id = 1),
  enabled boolean not null default false,
  interval_days integer not null default 7 check (interval_days between 1 and 30),
  monthly_limit integer not null default 4 check (monthly_limit between 1 and 31),
  publish_time time not null default '09:00',
  auto_publish boolean not null default false,
  cover_image_url text not null default '/og-image.png',
  timezone text not null default 'Asia/Kolkata',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into public.auto_blog_settings (id)
values (1)
on conflict (id) do nothing;

-- ---------- Cron secret + function URL (service-role only) ----------
create table if not exists public.auto_blog_config (
  id integer primary key default 1 check (id = 1),
  cron_secret text not null default encode(gen_random_bytes(32), 'hex'),
  function_url text not null default 'https://zmzaagojbcdzrpmakddf.supabase.co/functions/v1/auto-blog',
  updated_at timestamptz not null default now()
);

insert into public.auto_blog_config (id)
values (1)
on conflict (id) do nothing;

-- ---------- Topic queue ----------
create or replace function public.blog_topic_notes_valid(notes jsonb)
returns boolean
language sql
immutable
as $$
  select jsonb_typeof(notes) = 'array'
     and jsonb_array_length(notes) between 3 and 5
     and not exists (
       select 1
         from jsonb_array_elements_text(notes) as item(note)
        where length(btrim(note)) < 15
     );
$$;

create table if not exists public.blog_topics (
  id uuid primary key default gen_random_uuid(),
  focus_keyword text not null,
  experience_notes jsonb not null default '[]'::jsonb,
  target_reader text not null default '',
  language text not null default 'Hinglish',
  category text not null default '',
  cover_image_url text,
  status text not null default 'queued',
  error_message text,
  blog_id uuid references public.blogs(id) on delete set null,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint blog_topics_keyword_check check (length(btrim(focus_keyword)) > 0),
  constraint blog_topics_keyword_words_check check (
    array_length(regexp_split_to_array(btrim(focus_keyword), '\s+'), 1) between 2 and 5
  ),
  constraint blog_topics_notes_check check (public.blog_topic_notes_valid(experience_notes)),
  constraint blog_topics_reader_check check (length(btrim(target_reader)) >= 5),
  constraint blog_topics_category_check check (length(btrim(category)) > 0),
  constraint blog_topics_language_check check (language in ('English', 'Hindi', 'Hinglish')),
  constraint blog_topics_status_check check (status in ('queued', 'processing', 'done', 'failed'))
);

create unique index if not exists blog_topics_keyword_key
  on public.blog_topics (lower(btrim(focus_keyword)));
create index if not exists blog_topics_status_order_idx
  on public.blog_topics (status, sort_order, created_at);

-- ---------- Run log ----------
create table if not exists public.auto_blog_runs (
  id uuid primary key default gen_random_uuid(),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  topic_id uuid references public.blog_topics(id) on delete set null,
  topic_keyword text,
  result text not null default 'skipped',
  blog_id uuid references public.blogs(id) on delete set null,
  error_message text,
  details jsonb not null default '{}'::jsonb,
  duration_ms integer,
  constraint auto_blog_runs_result_check check (result in ('success', 'failed', 'skipped'))
);

create index if not exists auto_blog_runs_started_idx
  on public.auto_blog_runs (started_at desc);
create index if not exists auto_blog_runs_result_idx
  on public.auto_blog_runs (result, started_at desc);

-- ---------- Auto-generated flags on blogs ----------
alter table public.blogs add column if not exists auto_generated boolean not null default false;
alter table public.blogs add column if not exists needs_review boolean not null default false;
alter table public.blogs add column if not exists review_notes jsonb not null default '[]'::jsonb;
create index if not exists blogs_needs_review_idx on public.blogs (needs_review) where needs_review = true;

-- ---------- updated_at triggers ----------
create or replace function public.auto_blog_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists auto_blog_settings_touch on public.auto_blog_settings;
create trigger auto_blog_settings_touch
  before update on public.auto_blog_settings
  for each row execute function public.auto_blog_touch_updated_at();

drop trigger if exists blog_topics_touch on public.blog_topics;
create trigger blog_topics_touch
  before update on public.blog_topics
  for each row execute function public.auto_blog_touch_updated_at();

-- ---------- Atomic topic claim ----------
create or replace function public.claim_next_blog_topic()
returns public.blog_topics
language plpgsql
security definer
set search_path = public
as $$
declare
  picked public.blog_topics;
begin
  -- If a previous run crashed, do not leave the topic stuck forever.
  update public.blog_topics
     set status = 'queued',
         error_message = coalesce(error_message, 'Reset after a stale processing run'),
         updated_at = now()
   where status = 'processing'
     and updated_at < now() - interval '30 minutes';

  update public.blog_topics
     set status = 'processing',
         error_message = null,
         updated_at = now()
   where id = (
     select id
       from public.blog_topics
      where status = 'queued'
      order by sort_order asc, created_at asc
      limit 1
      for update skip locked
   )
  returning * into picked;

  return picked;
end $$;

revoke all on function public.claim_next_blog_topic() from public, anon, authenticated;
grant execute on function public.claim_next_blog_topic() to service_role;

-- ---------- pg_net -> Edge Function ----------
create or replace function public.run_auto_blog_cron()
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  cfg public.auto_blog_config;
  request_id bigint;
begin
  select * into cfg from public.auto_blog_config where id = 1;
  if cfg is null then
    raise notice 'auto_blog_config row is missing';
    return null;
  end if;

  select net.http_post(
    url := cfg.function_url,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', cfg.cron_secret
    ),
    body := jsonb_build_object('trigger', 'cron'),
    timeout_milliseconds := 150000
  ) into request_id;

  return request_id;
end $$;

revoke all on function public.run_auto_blog_cron() from public, anon, authenticated;

-- ---------- Schedule / pause the cron job from settings ----------
create or replace function public.reschedule_auto_blog_cron()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  s public.auto_blog_settings;
  utc_clock time;
  schedule_expr text;
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    return 'pg_cron not enabled';
  end if;

  select * into s from public.auto_blog_settings where id = 1;
  if s is null then
    return 'settings missing';
  end if;

  begin
    perform cron.unschedule('auto-blog');
  exception when others then
    null;
  end;

  if not s.enabled then
    return 'disabled';
  end if;

  -- publish_time is in the configured timezone; pg_cron here runs in UTC.
  utc_clock := ((current_date + s.publish_time) at time zone s.timezone)::time;
  schedule_expr := format(
    '%s %s * * *',
    extract(minute from utc_clock)::int,
    extract(hour from utc_clock)::int
  );

  perform cron.schedule('auto-blog', schedule_expr, 'select public.run_auto_blog_cron();');
  return schedule_expr;
end $$;

revoke all on function public.reschedule_auto_blog_cron() from public, anon, authenticated;

create or replace function public.auto_blog_settings_after_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.reschedule_auto_blog_cron();
  return new;
end $$;

drop trigger if exists auto_blog_settings_reschedule on public.auto_blog_settings;
create trigger auto_blog_settings_reschedule
  after insert or update on public.auto_blog_settings
  for each row execute function public.auto_blog_settings_after_change();

-- ---------- Row level security ----------
alter table public.auto_blog_settings enable row level security;
alter table public.blog_topics enable row level security;
alter table public.auto_blog_runs enable row level security;
alter table public.auto_blog_config enable row level security;

-- Settings: admin only.
drop policy if exists "admin_all_auto_blog_settings" on public.auto_blog_settings;
create policy "admin_all_auto_blog_settings" on public.auto_blog_settings
  for all using (public.is_admin()) with check (public.is_admin());

-- Queue: admin only.
drop policy if exists "admin_all_blog_topics" on public.blog_topics;
create policy "admin_all_blog_topics" on public.blog_topics
  for all using (public.is_admin()) with check (public.is_admin());

-- Run log: admin can read; the Edge Function (service role) writes.
drop policy if exists "admin_read_auto_blog_runs" on public.auto_blog_runs;
create policy "admin_read_auto_blog_runs" on public.auto_blog_runs
  for select using (public.is_admin());

-- Config has no policy on purpose. Only service_role (Edge Function) can read it.

grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.auto_blog_settings to authenticated;
grant select, insert, update, delete on public.blog_topics to authenticated;
grant select on public.auto_blog_runs to authenticated;
grant all on public.auto_blog_settings, public.blog_topics, public.auto_blog_runs, public.auto_blog_config to service_role;

-- ---------- Schedule now (if pg_cron is enabled) ----------
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform public.reschedule_auto_blog_cron();
  else
    raise notice 'pg_cron is not enabled. Enable it in Database -> Extensions, then run: select public.reschedule_auto_blog_cron();';
  end if;
exception when others then
  raise notice 'Could not schedule auto-blog cron: %', sqlerrm;
end $$;
