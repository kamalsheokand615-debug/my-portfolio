-- Seed the three hardcoded certificates into Supabase so they can be edited
-- from /admin/ → Certifications.
--
-- Run in Supabase Dashboard → SQL Editor after `supabase-setup.sql`.
-- Safe to run more than once: rows are only inserted when the title is missing.
--
-- Issuer/date are intentionally left empty because the current fallback cards
-- do not have them. Fill those in from the admin panel once the rows exist.

INSERT INTO public.certifications (title, issuer, issued_on, image_url, link, sort_order, visible)
SELECT seed.title, seed.issuer, seed.issued_on, seed.image_url, seed.link, seed.sort_order, TRUE
FROM (VALUES
  ('Digital Marketing with AI', NULL::text, NULL::date, '', 'https://www.linkedin.com/in/kamal-sheokand-615-', 1),
  ('SEO Fundamentals',          NULL::text, NULL::date, '', 'https://www.linkedin.com/in/kamal-sheokand-615-', 2),
  ('Generative AI Basics',      NULL::text, NULL::date, '', 'https://www.linkedin.com/in/kamal-sheokand-615-', 3)
) AS seed (title, issuer, issued_on, image_url, link, sort_order)
WHERE NOT EXISTS (
  SELECT 1 FROM public.certifications existing WHERE existing.title = seed.title
);
