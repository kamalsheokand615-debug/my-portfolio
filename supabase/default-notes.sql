-- ============================================================
-- Auto Blog default experience notes (single permanent set)
-- Run AFTER supabase/auto-blog-schema.sql (needs
-- public.is_admin() and public.blog_topic_notes_valid()).
-- Supabase Dashboard -> SQL Editor -> paste -> Run.
-- Safe to re-run (idempotent).
--
-- The Add-topic form pre-fills notes from this table; when no
-- default is saved it falls back to the most recent topic.
-- Checked "save as default" on Save updates this row.
-- ============================================================

-- ---------- Admin check / updated_at helper (safe to re-run) ----------
create or replace function public.is_admin()
returns boolean language sql stable set search_path = '' as $$
  select coalesce(auth.jwt() ->> 'email', '') = 'kamalsheokand615@gmail.com'
$$;
grant execute on function public.is_admin() to anon, authenticated;

create or replace function public.auto_blog_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ---------- Default notes (single row, id = 1) ----------
create table if not exists public.auto_blog_default_notes (
  id integer primary key default 1 check (id = 1),
  experience_notes jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Empty means "no default saved yet"; once saved, the usual
  -- 3-5 notes / 15+ chars rule applies.
  constraint auto_blog_default_notes_valid check (
    experience_notes = '[]'::jsonb
    or public.blog_topic_notes_valid(experience_notes)
  )
);

insert into public.auto_blog_default_notes (id)
values (1)
on conflict (id) do nothing;

drop trigger if exists auto_blog_default_notes_touch on public.auto_blog_default_notes;
create trigger auto_blog_default_notes_touch
  before update on public.auto_blog_default_notes
  for each row execute function public.auto_blog_touch_updated_at();

-- ---------- Row level security: admin only ----------
alter table public.auto_blog_default_notes enable row level security;

drop policy if exists "admin_all_auto_blog_default_notes" on public.auto_blog_default_notes;
create policy "admin_all_auto_blog_default_notes" on public.auto_blog_default_notes
  for all using (public.is_admin()) with check (public.is_admin());

grant select, insert, update, delete on public.auto_blog_default_notes to authenticated;
grant all on public.auto_blog_default_notes to service_role;
