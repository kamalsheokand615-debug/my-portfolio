# Kamaldeep Portfolio + Admin Panel

Animated static portfolio supported by a Supabase-backed no-code admin panel. Both portfolio pages (`portfolio/index.html` and `portfolio-zip/index.html`) keep the same section IDs, visual enhancements, `#portfolio-enhance` style block and enhancement script before `admin-data.js`; only their SEO metadata differs per route.

## Local preview

With the HTTP server running on port 8000:

- Site root: `http://localhost:8000/` redirects to the portfolio
- Portfolio: `http://localhost:8000/portfolio/`
- Zip version: `http://localhost:8000/portfolio-zip/`
- Admin panel: `http://localhost:8000/admin/`

Codespaces public URLs use the same paths with `https://<codespace>-8000.app.github.dev/`.

## Current Vercel deployment

Live site: **https://kamal-sheokand-92.vercel.app**

- Portfolio: https://kamal-sheokand-92.vercel.app/portfolio/
- **Admin panel: https://kamal-sheokand-92.vercel.app/admin/**
- Zip version: https://kamal-sheokand-92.vercel.app/portfolio-zip/

The live Vercel project is deployed from the **repository root** as a static site (no build command): `/` serves the root redirect, `/portfolio/` serves `portfolio/index.html`, and `/admin/` serves the prebuilt `admin/` folder. Because of this:

- Root `vercel.json` redirects `/` to `/portfolio/` and adds basic security/cache headers. Root `.vercelignore` keeps `admin-app/node_modules`, build output, ZIP archives and the legacy admin out of the deployment.
- The Google Search Console file lives at the repo root (`google76daa3dd43d14135.html`) so it is served at `https://kamal-sheokand-92.vercel.app/google76daa3dd43d14135.html`. `admin-app/public/` keeps a copy for the separate admin-only Vercel setup described below.
- The GTM snippet is in `portfolio/index.html`, `portfolio-zip/index.html` and `admin/index.html` (the prebuilt admin page). After editing the admin source, rebuild with `npm run build:admin` so `admin/index.html` stays in sync.
- A future Vercel project pointed at `admin-app/` would use `admin-app/index.html`, `admin-app/public/` and `admin-app/vercel.json` instead.

## Supabase setup (one time)

1. Open Supabase Dashboard → SQL Editor.
2. Run `supabase-setup.sql` from this folder. It grants read access, fixes RLS policies, creates the `media` bucket and seeds the site settings row.
3. Authentication → Users → Add user with email `kamalsheokand615@gmail.com` and a password. Confirm the email (or disable confirmation for dev).
4. Sign in at `/admin/`.

Do **not** re-run the kit's `supabase/schema.sql`; the tables are already there.

## What the admin can edit

Hero/about, skills, projects, certifications, coding profiles, blog posts, media library and contact messages. Portfolio sections hide automatically when they have no published data; if Supabase is unreachable, the original hardcoded content stays visible.

The admin also includes search, ordered up/down reordering for sortable sections, read/unread message filters, image upload validation and keyboard-friendly labels.

## SEO metadata

Each portfolio route keeps its own title, description, Open Graph and Twitter tags in its HTML `<head>` (`portfolio/index.html` and `portfolio-zip/index.html`). Both use a self-referencing canonical URL, `og:image`/`twitter:image` (`og-image.png`), a schema.org `ProfilePage`/`Person` JSON-LD block and an inline SVG favicon. These are static and unique per route, so the admin panel no longer overrides them. Sections stay in the same single page with their existing `id` and `h2`/`h3` headings.

`robots.txt` allows the public pages and blocks the admin, legacy admin and ZIP files. `sitemap.xml` lists both portfolio routes and the social share image.

## Files

- `index.html` — root page that redirects visitors to `/portfolio/`
- `portfolio/index.html`, `portfolio-zip/index.html` — portfolio pages
- `portfolio/admin-data.js` — shared Supabase data layer for both pages
- `admin-app/` — React admin source built from `portfolio-admin-kit.zip` (`Admin.jsx`, `admin.css`, `lib/supabase.js`)
- `admin/` — built admin output; served at `/admin/`
- `og-image.png`, `favicon.svg` — social share image and site icon (copied into both portfolio folders for standalone use)
- `sitemap.xml`, `robots.txt` — crawl metadata
- `vercel.json`, `.vercelignore` — root deployment redirect, headers and ignored files
- `supabase-setup.sql` — permissions/policies fix
- `admin-legacy/` — older static admin (kept for reference, not used by the current setup)

## Rebuild admin after edits

Create `admin-app/.env` first (it is git-ignored), using the URL and anon key from Supabase → Project Settings → API:

```
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=your-anon-key
# Optional: full URL of the deployed portfolio for the "View portfolio" link
VITE_PORTFOLIO_URL=https://your-portfolio-domain/
```

Then build:

```bash
cd admin-app
npm install
npm run build          # Vercel output: admin-app/dist
npm run build:admin    # local static-server output: ../admin/
```

`dist/` is git-ignored; `admin/` is the built output served at `/admin/` by the local HTTP server. Both portfolio pages load the same `admin-data.js`; `portfolio-zip/` keeps its own copy so the folder stays self-contained.

## Deploy the React admin to Vercel

The Vite/React app lives in `admin-app/` (the repository root has only a redirect `index.html` and no `package.json`), so Vercel must be pointed at that subfolder. `admin-app/vercel.json` contains the SPA rewrite to `/index.html`.

Vercel project settings:

| Setting | Value |
| --- | --- |
| Root Directory | `admin-app` |
| Framework Preset | Vite |
| Install Command | `npm install` |
| Build Command | `npm run build` |
| Output Directory | `dist` |

Add these Environment Variables in Vercel → Project Settings → Environment Variables (Production, Preview and Development), using the values from Supabase → Project Settings → API. They are read at **build time**, so redeploy after adding/changing them:

```
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=your-anon-key
# Optional but recommended: portfolio site URL for the "View portfolio" link.
# Without it the link resolves to /portfolio/ on the admin domain and will 404.
VITE_PORTFOLIO_URL=https://your-portfolio-domain/
```

This deploys the admin panel at the domain root. The public portfolio is a separate static site: deploy it with Root Directory `portfolio` (or `portfolio-zip`), Framework Preset "Other"/static, no build command and no output directory override.

Also set Supabase → Authentication → URL Configuration → **Site URL** to the deployed admin URL (e.g. `https://your-admin.vercel.app/`) and add that URL to **Redirect URLs**, so email confirmation and sign-in links return to the admin panel.
