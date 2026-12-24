-- ============================================================
-- Blogger Agent: cover image support
-- Supabase Dashboard -> SQL Editor -> paste -> Run.
--
-- 1) Public storage bucket 'blogger-images' (sabko read, sirf admin write)
-- 2) blogger_topics mein cover_image_url column
-- 3) blogger_settings mein default_cover_image_url aur add_cover_image
-- 4) blogger_posts mein cover_image_url (posted blog ki image track karne ke liye)
-- Purane columns/tables ko nahi chheda gaya.
-- ============================================================

-- 5) Image storage bucket 'blogger-images'
INSERT INTO storage.buckets (id, name, public)
VALUES ('blogger-images', 'blogger-images', true)
ON CONFLICT (id) DO UPDATE SET public = true;

GRANT USAGE ON SCHEMA storage TO anon, authenticated;
GRANT SELECT ON storage.objects TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON storage.objects TO authenticated;

DROP POLICY IF EXISTS "blogger_images_public_read" ON storage.objects;
CREATE POLICY "blogger_images_public_read" ON storage.objects FOR SELECT USING (bucket_id = 'blogger-images');
DROP POLICY IF EXISTS "blogger_images_admin_insert" ON storage.objects;
CREATE POLICY "blogger_images_admin_insert" ON storage.objects FOR INSERT WITH CHECK (bucket_id = 'blogger-images' AND public.is_admin());
DROP POLICY IF EXISTS "blogger_images_admin_update" ON storage.objects;
CREATE POLICY "blogger_images_admin_update" ON storage.objects FOR UPDATE USING (bucket_id = 'blogger-images' AND public.is_admin());
DROP POLICY IF EXISTS "blogger_images_admin_delete" ON storage.objects;
CREATE POLICY "blogger_images_admin_delete" ON storage.objects FOR DELETE USING (bucket_id = 'blogger-images' AND public.is_admin());

-- 2) blogger_topics: per-topic cover image
ALTER TABLE public.blogger_topics ADD COLUMN IF NOT EXISTS cover_image_url text;

-- 3) blogger_settings: default cover image + toggle
ALTER TABLE public.blogger_settings ADD COLUMN IF NOT EXISTS default_cover_image_url text;
ALTER TABLE public.blogger_settings ADD COLUMN IF NOT EXISTS add_cover_image boolean NOT NULL DEFAULT true;

-- 4) blogger_posts: track whether the posted blog had a cover image
ALTER TABLE public.blogger_posts ADD COLUMN IF NOT EXISTS cover_image_url text;
