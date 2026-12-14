-- Publish existing draft blogs so they appear on the public blog.
-- The public blog renderer lists rows with status = 'published'
-- (legacy installs: published = true). This migration flips the
-- draft row that is meant to be public.
update public.blogs
   set status = 'published',
       published = true,
       published_at = coalesce(published_at, created_at, now())
 where status = 'draft'
   and slug = 'digital-marketing-students-guide';
