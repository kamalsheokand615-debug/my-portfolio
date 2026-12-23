-- ============================================================
-- Blogger Agent (blogger.com) -- standalone setup.
-- Auto Blog (blog-agent / blog_topics / auto_blog_*) untouched.
-- Supabase Dashboard -> SQL Editor -> paste -> Run.
-- ============================================================

create extension if not exists pgcrypto;
create extension if not exists pg_net;
create extension if not exists pg_cron;

create or replace function public.is_admin()
returns boolean language sql stable set search_path = '' as $$
  select coalesce(auth.jwt() ->> 'email', '') = 'kamalsheokand615@gmail.com'
$$;
grant execute on function public.is_admin() to anon, authenticated;

-- ---------- Settings (single row) ----------
create table if not exists public.blogger_settings (
  id integer primary key default 1 check (id = 1),
  niche text not null default '',
  language text not null default 'Hinglish' check (language in ('English', 'Hindi', 'Hinglish')),
  experience_notes jsonb not null default '[]'::jsonb,
  posts_per_run integer not null default 1 check (posts_per_run between 1 and 5),
  schedule_frequency text not null default 'daily' check (schedule_frequency in ('daily', '3-times-week')),
  publish_time time not null default '09:00',
  timezone text not null default 'Asia/Kolkata',
  auto_run boolean not null default true,
  auto_publish boolean not null default true,
  draft_mode boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
insert into public.blogger_settings (id) values (1) on conflict (id) do nothing;

-- ---------- Config (cron secret + function URL, service-role only) ----------
create table if not exists public.blogger_config (
  id integer primary key default 1 check (id = 1),
  cron_secret text not null default encode(gen_random_bytes(32), 'hex'),
  function_url text not null default 'https://zmzaagojbcdzrpmakddf.supabase.co/functions/v1/blogger-agent',
  updated_at timestamptz not null default now()
);
insert into public.blogger_config (id) values (1) on conflict (id) do nothing;

-- ---------- Topic queue ----------
create table if not exists public.blogger_topics (
  id uuid primary key default gen_random_uuid(),
  topic text not null,
  source text not null default 'user' check (source in ('user', 'ai')),
  status text not null default 'pending' check (status in ('pending', 'processing', 'done', 'failed')),
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint blogger_topics_nonempty check (length(btrim(topic)) > 0)
);
create unique index if not exists blogger_topics_key on public.blogger_topics (lower(btrim(topic)));
create index if not exists blogger_topics_status_idx on public.blogger_topics (status, created_at);

-- ---------- Posted blogs log ----------
create table if not exists public.blogger_posts (
  id uuid primary key default gen_random_uuid(),
  topic_id uuid references public.blogger_topics (id) on delete set null,
  title text not null,
  html text not null,
  labels text[] not null default '{}',
  description text not null default '',
  blogger_post_id text,
  blogger_url text,
  status text not null default 'draft' check (status in ('draft', 'live', 'failed')),
  error_message text,
  posted_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists blogger_posts_topic_idx on public.blogger_posts (topic_id);
create index if not exists blogger_posts_created_idx on public.blogger_posts (created_at desc);

-- ---------- updated_at triggers ----------
create or replace function public.blogger_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists blogger_settings_touch on public.blogger_settings;
create trigger blogger_settings_touch before update on public.blogger_settings
  for each row execute function public.blogger_touch_updated_at();

drop trigger if exists blogger_topics_touch on public.blogger_topics;
create trigger blogger_topics_touch before update on public.blogger_topics
  for each row execute function public.blogger_touch_updated_at();

-- ---------- Atomic topic claim ----------
create or replace function public.claim_next_blogger_topic()
returns public.blogger_topics
language plpgsql
security definer
set search_path = public
as $$
declare
  picked public.blogger_topics;
begin
  update public.blogger_topics
     set status = 'pending',
         error_message = coalesce(error_message, 'Reset after a stale processing run'),
         updated_at = now()
   where status = 'processing'
     and updated_at < now() - interval '30 minutes';

  update public.blogger_topics
     set status = 'processing',
         error_message = null,
         updated_at = now()
   where id = (
     select id
       from public.blogger_topics
      where status = 'pending'
      order by created_at asc
      limit 1
      for update skip locked
   )
   returning * into picked;

  return picked;
end $$;

revoke all on function public.claim_next_blogger_topic() from public, anon, authenticated;
grant execute on function public.claim_next_blogger_topic() to service_role;

-- ---------- pg_net -> Edge Function ----------
create or replace function public.run_blogger_cron()
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  cfg public.blogger_config;
  request_id bigint;
begin
  select * into cfg from public.blogger_config where id = 1;
  if cfg is null then
    raise notice 'blogger_config row is missing';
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

revoke all on function public.run_blogger_cron() from public, anon, authenticated;

-- ---------- Schedule / pause the cron job from settings ----------
create or replace function public.reschedule_blogger_cron()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  s public.blogger_settings;
  utc_clock time;
  schedule_expr text;
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    return 'pg_cron not enabled';
  end if;

  select * into s from public.blogger_settings where id = 1;
  if s is null then
    return 'settings missing';
  end if;

  begin
    perform cron.unschedule('blogger-agent');
  exception when others then
    null;
  end;

  if not s.auto_run then
    return 'disabled';
  end if;

  utc_clock := ((current_date + s.publish_time) at time zone s.timezone)::time;
  if s.schedule_frequency = 'daily' then
    schedule_expr := format(
      '%s %s * * *',
      extract(minute from utc_clock)::int,
      extract(hour from utc_clock)::int
    );
  else
    schedule_expr := format(
      '%s %s * * 1,3,5',
      extract(minute from utc_clock)::int,
      extract(hour from utc_clock)::int
    );
  end if;

  perform cron.schedule('blogger-agent', schedule_expr, 'select public.run_blogger_cron();');
  return schedule_expr;
end $$;

revoke all on function public.reschedule_blogger_cron() from public, anon, authenticated;

create or replace function public.blogger_settings_after_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.reschedule_blogger_cron();
  return new;
end $$;

drop trigger if exists blogger_settings_reschedule on public.blogger_settings;
create trigger blogger_settings_reschedule
  after insert or update on public.blogger_settings
  for each row execute function public.blogger_settings_after_change();

-- ---------- Row level security ----------
alter table public.blogger_settings enable row level security;
alter table public.blogger_topics enable row level security;
alter table public.blogger_posts enable row level security;
alter table public.blogger_config enable row level security;

drop policy if exists "admin_all_blogger_settings" on public.blogger_settings;
create policy "admin_all_blogger_settings" on public.blogger_settings
  for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists "admin_all_blogger_topics" on public.blogger_topics;
create policy "admin_all_blogger_topics" on public.blogger_topics
  for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists "admin_read_blogger_posts" on public.blogger_posts;
create policy "admin_read_blogger_posts" on public.blogger_posts
  for select using (public.is_admin());

drop policy if exists "admin_write_blogger_posts" on public.blogger_posts;
create policy "admin_write_blogger_posts" on public.blogger_posts
  for all using (public.is_admin()) with check (public.is_admin());

-- blogger_config has no policy on purpose. Only service_role reads it.

grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.blogger_settings to authenticated;
grant select, insert, update, delete on public.blogger_topics to authenticated;
grant select, insert, update, delete on public.blogger_posts to authenticated;
grant all on public.blogger_settings, public.blogger_topics, public.blogger_posts, public.blogger_config to service_role;

-- ---------- Schedule now (if pg_cron is enabled) ----------
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform public.reschedule_blogger_cron();
  else
    raise notice 'pg_cron is not enabled. Enable it in Database -> Extensions, then run: select public.reschedule_blogger_cron();';
  end if;
exception when others then
  raise notice 'Could not schedule blogger-agent cron: %', sqlerrm;
end $$;
