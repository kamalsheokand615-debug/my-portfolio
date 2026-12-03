-- ============================================================
-- AI Blog Agent schema for Kamaldeep's portfolio
-- Run this once in Supabase Dashboard -> SQL Editor.
-- Run order: supabase-setup.sql first, then this file.
-- ============================================================

create extension if not exists pgcrypto;

-- ---------- Admin check (same rule as supabase-setup.sql) ----------
create or replace function public.is_admin()
returns boolean language sql stable set search_path = '' as $$
  select coalesce(auth.jwt() ->> 'email', '') = 'kamalsheokand615@gmail.com'
$$;
grant execute on function public.is_admin() to anon, authenticated;

-- ---------- Fixed category list ----------
create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null,
  sort_order integer not null default 0,
  visible boolean not null default true,
  created_at timestamptz not null default now()
);

create unique index if not exists categories_slug_key on public.categories (slug);
create unique index if not exists categories_name_key on public.categories (lower(name));

insert into public.categories (name, slug, sort_order) values
  ('Web Development', 'web-development', 1),
  ('AI', 'ai', 2),
  ('Video Editing', 'video-editing', 3),
  ('Digital Marketing', 'digital-marketing', 4)
on conflict do nothing;

-- ---------- Blogs ----------
create table if not exists public.blogs (
  id uuid primary key default gen_random_uuid(),
  focus_keyword text,
  experience_notes jsonb not null default '[]'::jsonb,
  target_reader text,
  language text not null default 'Hinglish',
  title text,
  slug text,
  meta_title text,
  meta_description text,
  excerpt text,
  category text,
  tags text[] not null default '{}',
  cover_image_url text,
  cover_image_alt text,
  content text,
  faqs jsonb not null default '[]'::jsonb,
  internal_links jsonb not null default '[]'::jsonb,
  facts_to_check jsonb not null default '[]'::jsonb,
  status text not null default 'draft',
  scheduled_at timestamptz,
  facts_checked boolean not null default false,
  noindex boolean not null default false,
  author_name text not null default 'Kamaldeep Sheokand',
  published_at timestamptz,
  updated_at timestamptz not null default now(),
  reading_time integer not null default 0,
  canonical_url text,
  title_options jsonb not null default '[]'::jsonb,
  outline jsonb not null default '[]'::jsonb,
  outline_approved boolean not null default false,
  created_at timestamptz not null default now()
);

-- Upgrade an older blogs table in place.
alter table public.blogs add column if not exists focus_keyword text;
alter table public.blogs add column if not exists experience_notes jsonb not null default '[]'::jsonb;
alter table public.blogs add column if not exists target_reader text;
alter table public.blogs add column if not exists language text not null default 'Hinglish';
alter table public.blogs add column if not exists title text;
alter table public.blogs add column if not exists slug text;
alter table public.blogs add column if not exists meta_title text;
alter table public.blogs add column if not exists meta_description text;
alter table public.blogs add column if not exists excerpt text;
alter table public.blogs add column if not exists category text;
alter table public.blogs add column if not exists tags text[] not null default '{}';
alter table public.blogs add column if not exists cover_image_url text;
alter table public.blogs add column if not exists cover_image_alt text;
alter table public.blogs add column if not exists content text;
alter table public.blogs add column if not exists faqs jsonb not null default '[]'::jsonb;
alter table public.blogs add column if not exists internal_links jsonb not null default '[]'::jsonb;
alter table public.blogs add column if not exists facts_to_check jsonb not null default '[]'::jsonb;
alter table public.blogs add column if not exists status text not null default 'draft';
alter table public.blogs add column if not exists scheduled_at timestamptz;
alter table public.blogs add column if not exists facts_checked boolean not null default false;
alter table public.blogs add column if not exists noindex boolean not null default false;
alter table public.blogs add column if not exists author_name text not null default 'Kamaldeep Sheokand';
alter table public.blogs add column if not exists published_at timestamptz;
alter table public.blogs add column if not exists updated_at timestamptz not null default now();
alter table public.blogs add column if not exists reading_time integer not null default 0;
alter table public.blogs add column if not exists canonical_url text;
alter table public.blogs add column if not exists title_options jsonb not null default '[]'::jsonb;
alter table public.blogs add column if not exists outline jsonb not null default '[]'::jsonb;
alter table public.blogs add column if not exists outline_approved boolean not null default false;
alter table public.blogs add column if not exists created_at timestamptz not null default now();

-- Legacy columns kept so the old portfolio code keeps working during migration.
alter table public.blogs add column if not exists published boolean not null default false;
alter table public.blogs add column if not exists cover_url text;

-- Migrate old rows.
update public.blogs set status = 'published' where coalesce(published, false) and status = 'draft';
update public.blogs set published_at = coalesce(published_at, created_at, now()) where status = 'published';
update public.blogs set cover_image_url = coalesce(cover_image_url, cover_url) where cover_image_url is null;
update public.blogs set author_name = 'Kamaldeep Sheokand' where author_name is null or btrim(author_name) = '';

-- ---------- Status / language constraints ----------
do $$
begin
  alter table public.blogs add constraint blogs_status_check
    check (status in ('draft', 'scheduled', 'published'));
exception when duplicate_object then null;
  when others then raise notice 'Could not add blogs_status_check: %', sqlerrm;
end $$;

do $$
begin
  alter table public.blogs add constraint blogs_language_check
    check (language in ('English', 'Hindi', 'Hinglish'));
exception when duplicate_object then null;
  when others then raise notice 'Could not add blogs_language_check: %', sqlerrm;
end $$;

-- ---------- Indexes ----------
create unique index if not exists blogs_slug_key
  on public.blogs (slug) where slug is not null and btrim(slug) <> '';

do $$
begin
  create unique index if not exists blogs_focus_keyword_key
    on public.blogs (lower(focus_keyword))
    where focus_keyword is not null and btrim(focus_keyword) <> '';
exception when unique_violation then
  raise notice 'Duplicate focus_keyword rows found. Clean them up, then create blogs_focus_keyword_key manually.';
end $$;

create index if not exists blogs_status_idx on public.blogs (status);
create index if not exists blogs_published_at_idx on public.blogs (published_at desc);
create index if not exists blogs_scheduled_at_idx on public.blogs (scheduled_at)
  where status = 'scheduled';
create index if not exists blogs_category_idx on public.blogs (category);
create index if not exists blogs_tags_idx on public.blogs using gin (tags);

-- ---------- Triggers: reading time, updated_at, slug lock, legacy published flag ----------
create or replace function public.blogs_before_write()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  new.published := (new.status = 'published');

  if new.slug is not null then
    new.slug := lower(btrim(new.slug));
  end if;

  if new.status = 'published' and new.published_at is null then
    new.published_at := now();
  end if;

  if new.status = 'scheduled' and new.scheduled_at is null then
    raise exception 'scheduled_at is required for scheduled posts';
  end if;

  if tg_op = 'UPDATE' and old.status = 'published'
     and new.slug is distinct from old.slug then
    raise exception 'Slug is locked after publishing. Create a redirect if you need a new URL.';
  end if;

  new.reading_time := greatest(
    1,
    ceil(coalesce(array_length(regexp_split_to_array(btrim(coalesce(new.content, '')), '\s+'), 1), 0) / 200.0)::int
  );

  return new;
end $$;

drop trigger if exists blogs_before_write on public.blogs;
create trigger blogs_before_write
  before insert or update on public.blogs
  for each row execute function public.blogs_before_write();

-- ---------- Row level security ----------
alter table public.blogs enable row level security;
alter table public.categories enable row level security;

drop policy if exists "public_read_blogs" on public.blogs;
create policy "public_read_blogs" on public.blogs
  for select using (status = 'published');

drop policy if exists "admin_write_blogs" on public.blogs;
create policy "admin_write_blogs" on public.blogs
  for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists "public_read_categories" on public.categories;
create policy "public_read_categories" on public.categories
  for select using (visible = true);

drop policy if exists "admin_write_categories" on public.categories;
create policy "admin_write_categories" on public.categories
  for all using (public.is_admin()) with check (public.is_admin());

-- ---------- Grants ----------
grant usage on schema public to anon, authenticated;
grant select on public.blogs, public.categories to anon, authenticated;
grant select, insert, update, delete on public.blogs, public.categories to authenticated;

-- ---------- Scheduled publishing ----------
create or replace function public.publish_scheduled_blogs()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  changed integer;
begin
  update public.blogs
     set status = 'published',
         published_at = coalesce(published_at, scheduled_at, now())
   where status = 'scheduled'
     and scheduled_at is not null
     and scheduled_at <= now();

  get diagnostics changed = row_count;
  return changed;
end $$;

revoke all on function public.publish_scheduled_blogs() from public;
grant execute on function public.publish_scheduled_blogs() to authenticated;

-- pg_cron runs the publisher every 5 minutes. If pg_cron is not enabled,
-- enable it in Database -> Extensions first, then re-run this block.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    begin
      perform cron.unschedule('publish-scheduled-blogs');
    exception when others then null;
    end;
    perform cron.schedule(
      'publish-scheduled-blogs',
      '*/5 * * * *',
      'select public.publish_scheduled_blogs();'
    );
  else
    raise notice 'pg_cron is not enabled. Enable it, then re-run the cron block, or call publish_scheduled_blogs() manually.';
  end if;
exception when others then
  raise notice 'Could not schedule pg_cron job: %', sqlerrm;
end $$;
