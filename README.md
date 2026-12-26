# Kamaldeep Portfolio + Admin Panel

Animated static portfolio supported by a Supabase-backed no-code admin panel. Both portfolio pages (`portfolio/index.html` and `portfolio-zip/index.html`) keep the same section IDs, visual enhancements, `#portfolio-enhance` style block and enhancement script before `admin-data.js`; only their SEO metadata differs per route.

## Local preview

Run the local dev server (no dependencies; serves static files, applies `vercel.json` rewrites/redirects, and runs the `api/` serverless functions):

```bash
node scripts/dev-server.js        # port 8000 (PORT env optional)
```

- Site root: `http://localhost:8000/` redirects to the portfolio
- Portfolio: `http://localhost:8000/portfolio/`
- Zip version: `http://localhost:8000/portfolio-zip/`
- Admin panel: `http://localhost:8000/admin/`
- Blog: `http://localhost:8000/blog` and `http://localhost:8000/blog/<slug>`
- Sitemap: `http://localhost:8000/sitemap.xml`

Do **not** use `python -m http.server`: it only serves static files and cannot run `api/` or `vercel.json`, so `/blog` and `/blog/<slug>` return 404. The official Vercel equivalent is `npx vercel dev`.

`/blog` reads published posts from Supabase and needs network access. Run `supabase-setup.sql` + `supabase/blog-schema.sql` for the full blog; without the blog schema it falls back to the legacy `published` flag so the public page still loads, but the admin Blog Agent stays disabled. If Supabase is unreachable it renders an error page. `/admin` is the prebuilt static `admin/` output (rebuild with `cd admin-app && npm run build:admin` after editing source); the React source can also be run standalone with `cd admin-app && npm run dev` (Vite port 5173).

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
3. Run `supabase/blog-schema.sql` next. It adds the blog agent columns, the `categories` table, unique slug/keyword indexes, the publish/slug-lock/reading-time triggers, RLS and `publish_scheduled_blogs()`.
4. Run `supabase/auto-blog-schema.sql`. It adds the topic queue, auto-blog settings, run log, `needs_review` columns on `blogs`, the atomic claim/cron functions and the admin-only RLS. It also schedules the weekly job **if** `pg_cron` is enabled.
5. Run `supabase/blogger-schema.sql` for the separate Blogger Agent (blogger.com) pipeline, then `supabase/blogger-image-migration.sql` for its cover images and `blogger-images` storage bucket. Both are safe to re-run.
6. Authentication → Users → Add user with email `kamalsheokand615@gmail.com` and a password. Confirm the email (or disable confirmation for dev).
7. Optional: run `supabase/certifications-seed.sql` to move the three hardcoded certificates into Supabase so they can be edited from the admin panel. Alternatively, when `certifications` is empty, open **Admin → Certifications** and click **Add 3 fallback certificates**.
8. Sign in at `/admin/` and open **Blog Agent** (manual editor) or **Auto Blog** (queue + scheduler) / **Blogger Agent** (blogger.com queue + cron).

Verify the whole setup from the repo root (uses the public anon key from `admin-app/.env`):

```bash
node scripts/check-setup.js
```

It checks the required tables/columns, the `media` and `blogger-images` buckets, the seeded settings row, certifications, and the deployed `blog-agent` / `auto-blog` / `blogger-agent` Edge Functions, and prints the exact next step for anything missing.

Do **not** re-run the kit's `supabase/schema.sql`; the tables are already there.

Scheduled publishing uses `pg_cron`. Enable it in Supabase → Database → Extensions, then re-run the cron block at the bottom of `supabase/blog-schema.sql` (or run `select public.publish_scheduled_blogs();` manually). The cron job runs every 5 minutes.

## AI Blog Agent

The admin **Blog Agent** page is a full editor, not a bulk generator. It is designed for 2–4 careful posts per month.

- **Setup inputs:** focus keyword, 3–5 true experience notes, target reader, language (English/Hindi/Hinglish), one category, cover image, status, `facts_checked`, and a noindex toggle.
- **AI buttons:** Generate Outline → approve the outline → Write Full Blog; Fill SEO Fields; per-field Regenerate; Check My Blog.
- **AI fields:** 3 title options, slug, meta title, meta description, excerpt, tags, cover alt text, Markdown content, FAQs, internal links and Facts to Check.
- **Publish lock:** every live SEO checklist item must pass and `facts_checked` must be ticked. The Publish and Schedule buttons stay disabled until then.
- **Slug lock:** the database rejects slug changes after a post is published.
- **Images:** uploads are centre-cropped to 1200×630 and compressed under 300 KB; linked images are checked for dimensions and size. The public renderer falls back to `/blog-placeholder.svg` if a linked image breaks.
- **Internal links:** only existing published posts are allowed. For the very first post there are no other published posts, so the checklist allows zero links; later posts need 2–3.
- **No auto-publish:** the AI only fills the editor. It never publishes or schedules a post. Scheduled posts publish from the database cron job at the chosen time.

The AI runs in the Supabase Edge Function `supabase/functions/blog-agent/` and calls Groq's OpenAI-compatible API. The `GROQ_API_KEY` stays in Edge Function secrets and never reaches the browser. The model is the single `GROQ_MODEL` constant in `config.ts` (currently `openai/gpt-oss-120b`).

The function verifies the Supabase JWT, checks that the user is the admin (`public.is_admin()` plus the `ADMIN_EMAIL` secret), rate-limits each user to 12 requests per minute, retries Groq 429/5xx responses with backoff, validates every JSON answer and retries once with a repair note. Long blogs are written in two section chunks so a single request cannot time out.

### Deploy the Edge Function

```bash
supabase login
supabase link --project-ref zmzaagojbcdzrpmakddf
supabase secrets set GROQ_API_KEY=your-groq-key
supabase functions deploy blog-agent
```

Optional secrets:

```bash
# Lock browser CORS to the admin origin (comma-separated list is allowed)
supabase secrets set ALLOWED_ORIGINS=https://kamal-sheokand-92.vercel.app,http://localhost:5173,http://localhost:8000
# If the public domain or admin email changes
supabase secrets set SITE_URL=https://kamal-sheokand-92.vercel.app ADMIN_EMAIL=kamalsheokand615@gmail.com
```

The key is read only through `Deno.env.get('GROQ_API_KEY')`. Do not add it to `admin-app/.env`, a `VITE_` variable, the console or the source. To switch Groq models later, edit `GROQ_MODEL` in `supabase/functions/blog-agent/config.ts` and redeploy.

### Test with a sample keyword

Sign in at `/admin/`, open **Blog Agent**, enter focus keyword `ai video editing`, 3 real experience notes, target reader `small business owners in India`, language `Hinglish`, and category `AI`. Then click **Generate Outline** → **Approve this outline** → **Write Full Blog** → **Fill SEO Fields** → **Check My Blog**.

You can also call the function directly with an admin access token:

```bash
curl -i -X POST "$SUPABASE_URL/functions/v1/blog-agent" \
  -H "Authorization: Bearer $ADMIN_ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "action": "generate_outline",
    "blog": {
      "focus_keyword": "ai video editing",
      "experience_notes": ["I edited 3 short videos for Cakes Villa Narwana.", "I used AI captions and checked them manually.", "I tracked views and watch time for 2 weeks."],
      "target_reader": "small business owners in India",
      "language": "Hinglish",
      "category": "AI"
    }
  }'
```

`ADMIN_ACCESS_TOKEN` is the Supabase session access token from the signed-in admin, not the anon key. A missing token returns `401`; a non-admin token returns `403`.

## Auto Blog (queue + scheduler)

**Admin → Auto Blog** turns the Blog Agent into a scheduled draft machine. It reuses the same `generate_outline` → `write_full_blog` → `fill_seo_fields` actions and the same validation/checklist. AI still cannot invent facts, numbers or experiences: every topic needs 3–5 real experience notes.

- **Topic Queue:** add, edit, delete, reorder, bulk add. A topic needs a 2–5 word focus keyword, 3–5 experience notes (15+ characters each), target reader, language and category. Empty/invalid topics are rejected by both the UI and the database.
- **Settings:** ON/OFF, interval days (default 7), max blogs per month (default 4), preferred publish time (Asia/Kolkata), default cover image, and Auto-publish (default **OFF**).
- **Run now** processes the next queued topic immediately (it skips the interval, but still respects the 1-blog-per-day and monthly caps). Failed topics have a **Retry** button.
- **No public access:** the function accepts only the cron secret (`x-cron-secret`, supplied by `pg_net`) or a signed-in admin session. The gateway JWT check is off only so the cron call can reach the function; the function checks auth itself.
- **Limits and retries:** one successful blog per IST day, monthly cap, one automatic retry per run, then the topic becomes `failed` with `error_message`. Every run is logged in `auto_blog_runs`.
- **Auto-publish OFF (default):** every generated post is saved as a draft with a **Review needed** badge and review notes. **Auto-publish ON:** a post is published only when all SEO checks pass, content is 800–1500 words, the focus keyword is correct, there is no `TODO`/placeholder text, and Facts to Check has at most 5 items. Otherwise it stays a draft with **Needs review**. Facts are never auto-ticked — the review notes always list unchecked facts.

### Deploy

```bash
supabase functions deploy auto-blog
```

`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and the `GROQ_API_KEY` are injected by Supabase; no extra secret is needed. The shared blog-agent secrets (`GROQ_API_KEY`, `ADMIN_EMAIL`, `SITE_URL`) are already used.

### Enable pg_cron

1. Supabase Dashboard → **Database → Extensions** → enable `pg_cron` (and `pg_net` if it is listed separately).
2. Re-run `supabase/auto-blog-schema.sql` (safe to re-run), or run:

```sql
select public.reschedule_auto_blog_cron();
```

Saving the settings in **Admin → Auto Blog** re-runs that function automatically. The job runs once a day at the preferred time; the function itself enforces the interval, monthly cap and one-per-day rule.

### Test

1. Add one topic in **Admin → Auto Blog** (3 real experience notes).
2. Click **Run now**. The first time, Groq can take 1–3 minutes (outline + content + SEO).
3. Open **Blog Agent**: a new draft with the `auto` + `Review needed` badges should be there, and **Last run** should show `success`.
4. Turn **Auto Blog** ON only after the queue and draft look right. Leave **Auto-publish** OFF until you have checked facts for a few posts.

If `Run now` says the tables are missing, run `supabase/auto-blog-schema.sql`. If it says `SERVICE_ROLE_KEY` is missing, redeploy the function (Supabase injects it automatically). After editing the admin UI, rebuild with `cd admin-app && npm run build:admin`.

## Blogger Agent (blogger.com)

### Setup

1. Supabase SQL Editor mein `supabase/blogger-schema.sql` run karo (is se `blogger_settings`, `blogger_topics`, `blogger_posts`, `blogger_config` aur `claim_next_blogger_topic` / `run_blogger_cron` / `reschedule_blogger_cron` ban jate hain).
2. Image cover feature ke liye `supabase/blogger-image-migration.sql` run karo (is se public `blogger-images` storage bucket, `blogger_topics.cover_image_url`, `blogger_settings.default_cover_image_url` + `add_cover_image`, aur `blogger_posts.cover_image_url` add hote hain). Dono files idempotent hain — dobara chalane se kuch toot nahi.
3. Admin panel mein sign in karke **Blogger Agent** open karke niche, language, experience notes aur schedule set karke **Save settings** dabao. Settings save karte hi `reschedule_blogger_cron()` cron job ko dobara schedule karta hai (agar `pg_cron` enabled ho).
4. Pehli baar **▶ Post now (test)** se ek post publish karke check karo. Agar table/functions missing hain to message mein exact next step aata hai.

> Note: Blogger Agent auto-run aur auto-publish hamesha ON hote hain (UI mein toggle disabled/description se). Draft mode chuno to posts Blogger ke drafts mein jayenge, live nahi. `blogger-agent` function `verify_jwt = false` ke saath deploy hota hai kyunki pg_net cron call JWT bina maangta hai; function khud admin JWT ya `x-cron-secret` check karta hai.

Admin **Blogger Agent** page alag hai — ye `blog-agent` / Auto Blog se independent hai kyunki iska destination `blogger.com` hai, iske liye alag Supabase tables (`blogger_settings`, `blogger_topics`, `blogger_posts`, `blogger_config`) aur alag Edge Function (`supabase/functions/blogger-agent/`) use hota hai. AI ko Groq (`openai/gpt-oss-120b`) ke saath seedha call kiya jata hai; `GROQ_API_KEY` sirf Edge Function secrets mein rehta hai.

- **Settings:** niche, language (English/Hindi/Hinglish), posts per run (1–5), schedule frequency (daily ya Mon/Wed/Fri), publish time (IST), draft mode, per-post cover image on/off, default cover image (URL ya upload), aur ek baar save hone ke baad re-use hone wale experience notes.
- **Topics:** ek topic add karo (optional cover image URL ya upload). Queue mein pending/processing/done/failed status, error message, delete aur per-topic cover edit/remove milta hai. Duplicate topic lower-case/trim ke aadhar par unique index se roka jata hai.
- **Run:** **▶ Post now (test)** function ko manual trigger karta hai. Koi pending topic nahi ho to function AI se naye topic ideas generate karke queue mein daal deta hai. Har topic ke liye content + SEO generate hota hai, cover image (topic ka, phir default) content ke aage lagta hai, phir Blogger API par publish/draft save hota hai.
- **Cron:** `blogger_settings` update hone par `reschedule_blogger_cron()` schedule ko dobara set karta hai. Daily ya 3×/week (Mon/Wed/Fri) IST time par `run_blogger_cron()` → Edge Function call karta hai. `pg_cron` + `pg_net` enable hone zaruri hain.
- **Images:** `blogger-images` bucket public read hai, write/delete sirf admin (`public.is_admin()`) ke liye. Jpg/png/webp, max 2 MB. Topic cover ya default cover post ke `<img>` mein aati hai; `add_cover_image = false` hone par koi image nahi lagti.
- **Tracking:** har attempt `blogger_posts` mein saved hota hai (topic, title, html, labels, description, Blogger post id/URL, cover URL, draft/live/failed status). ye admin UI mein "Posted logs" mein dikhta hai.
- **Auth:** function admin JWT (`public.is_admin()` + `ADMIN_EMAIL` secret) ya `x-cron-secret` (`blogger_config.cron_secret`) accept karta hai. Gateway JWT check off hai taaki pg_net cron call pahunch sake.

### Deploy the Edge Function

`scripts/deploy-blogger-agent.sh` token ko hidden input se leta hai, `supabase link` karta hai aur function deploy karta hai. Equivalent manual command:

```bash
supabase link --project-ref zmzaagojbcdzrpmakddf
supabase secrets set GROQ_API_KEY=... BLOGGER_CLIENT_ID=... BLOGGER_CLIENT_SECRET=... BLOGGER_REFRESH_TOKEN=... BLOGGER_BLOG_ID=...
supabase functions deploy blogger-agent
```

Function ke secrets Supabase by default inject karte hain (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`). Optional `ALLOWED_ORIGINS` secret se CORS lock karo (comma-separated), jaise `https://kamal-sheokand-92.vercel.app,http://localhost:5173,http://localhost:8000`.

### Test

1. Supabase mein `blogger-schema.sql` aur (images ke liye) `blogger-image-migration.sql` run karo.
2. Function deploy karo aur secrets set karo.
3. Admin → Blogger Agent: niche/notes/language set karke **Save settings**.
4. Ek topic add karo, phir **▶ Post now (test)**. Topic `processing` se `done` jayega, `blogger_posts` mein row aayegi, aur Blogger dashboard/post link mein post dikhega.
5. Schedule test ke liye `select public.reschedule_blogger_cron();` chalao (ya settings save karo); `pg_cron` list mein `blogger-agent` job dikhni chahiye.
6. `node scripts/check-setup.js` se tables, `blogger-images` bucket, `blogger_config` aur Edge Function deploy status verify karo.

### Troubleshooting

- `blogger_settings missing` / table error: `supabase/blogger-schema.sql` run karo.
- Image upload error ya bucket missing: `supabase/blogger-image-migration.sql` run karo.
- `NOT_ADMIN`: admin email se sign in karo, ya `ADMIN_EMAIL` secret update karke function redeploy karo.
- `MISSING_GROQ_KEY` / `GROQ_AUTH`: Groq key secret mein check karo.
- Blogger OAuth error (`401`/invalid token): `BLOGGER_REFRESH_TOKEN`/Client ID/Secret dobara set karke redeploy karo.
- `no-topics`: topic add karo ya ek run karo (function khud ideas generate karta hai).
- Cron nahi chal raha: `pg_cron`/`pg_net` extensions enable karo, phir `select public.reschedule_blogger_cron();` chalao.

## Public blog routes

The Vercel root project serves real server-rendered HTML, so blog text, titles, canonical tags and JSON-LD are in **View Page Source** (not injected by client-side JavaScript).

- `/blog` — list with category and tag filters.
- `/blog/<slug>` — full post, author box, FAQs, internal/related links and updated date.
- `/sitemap.xml` — generated from the database; published posts are added automatically, noindex posts are excluded.

Files: `api/blog.js`, `api/post.js`, `api/sitemap.js` and the shared renderer `lib/blog.js`. The portfolio `#blog` section also reads published posts and links to the matching `/blog/<slug>` route.

## What the admin can edit

Hero/about, skills, projects, certifications, coding profiles, blog posts with the AI agent, media library and contact messages. Portfolio sections hide automatically when they have no published data; if Supabase is unreachable, the original hardcoded content stays visible. Certifications are the exception: an empty `certifications` table keeps the section and its hardcoded cards visible, so the `#certs` nav link never dead-ends.

The admin also includes search, ordered up/down reordering for sortable sections, read/unread message filters, image upload validation and keyboard-friendly labels.

## SEO metadata

Each portfolio route keeps its own title, description, Open Graph and Twitter tags in its HTML `<head>` (`portfolio/index.html` and `portfolio-zip/index.html`). Both use a self-referencing canonical URL, `og:image`/`twitter:image` (`og-image.png`), a schema.org `ProfilePage`/`Person` JSON-LD block and an inline SVG favicon. Public blog routes create their own metadata from the database fields.

`robots.txt` allows the public pages and blocks the admin, legacy admin, API and ZIP files. `sitemap.xml` is generated at `/sitemap.xml` and lists both portfolio routes plus every published, indexable blog post.

## Files

- `index.html` — root page that redirects visitors to `/portfolio/`
- `portfolio/index.html`, `portfolio-zip/index.html` — portfolio pages
- `portfolio/admin-data.js` — shared Supabase data layer for both pages
- `admin-app/` — React admin source (`Admin.jsx`, `admin/blog/*`, `admin.css`, `lib/supabase.js`)
- `admin/` — built admin output; served at `/admin/`
- `api/`, `lib/blog.js` — Vercel Functions and server-side blog renderer
- `scripts/check-setup.js` — verifies the live Supabase tables, bucket and Edge Function
- `supabase/blog-schema.sql` — blog tables, categories, RLS, triggers and scheduled publishing
- `supabase/auto-blog-schema.sql` — topic queue, auto-blog settings/run log, admin RLS, claim + pg_cron/pg_net functions
- `supabase/blogger-schema.sql` — separate Blogger Agent (blogger.com) settings/topic/posts tables, claim + cron functions and admin RLS
- `supabase/blogger-image-migration.sql` — Blogger Agent `blogger-images` storage bucket and cover-image columns
- `supabase/functions/blog-agent/` — Groq-powered AI Edge Function (outline, full draft, SEO, field regenerate, editorial check)
- `supabase/functions/auto-blog/` — queue worker that reuses blog-agent actions and saves/publishes drafts on a schedule
- `supabase/functions/blogger-agent/` — standalone Blogger Agent that writes posts to blogger.com on a schedule
- `scripts/deploy-blogger-agent.sh` — deploy helper for the `blogger-agent` Edge Function (prompts for a Supabase token without echoing it)
- `supabase/functions/generate-blog/` — legacy generic AI function (the admin now uses `blog-agent`)
- `blog-placeholder.svg` — fallback cover image for broken links
- `og-image.png`, `favicon.svg` — social share image and site icon (copied into both portfolio folders for standalone use)
- `robots.txt` — crawl rules; the sitemap is generated at `/sitemap.xml`
- `vercel.json`, `.vercelignore` — root rewrites, headers and ignored files
- `supabase-setup.sql` — base permissions/policies fix
- `admin-legacy/` — older static admin (kept for reference, not used by the current setup)

## Rebuild admin after edits

Create `admin-app/.env` first (it is git-ignored), using the URL and anon key from Supabase → Project Settings → API:

```
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=your-anon-key
# Optional: full URL of the deployed portfolio for the "View portfolio" link
VITE_PORTFOLIO_URL=https://your-portfolio-domain/
# Optional: public site URL used for canonical links and "View post" links
VITE_SITE_URL=https://kamal-sheokand-92.vercel.app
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
# Optional: public site URL used for canonical links and "View post" links.
VITE_SITE_URL=https://kamal-sheokand-92.vercel.app
```

Agar Ye environment variables Vercel mein missing hain to admin panel crash nahi karta, balki ye saaf message dikhata hai:

> Supabase settings (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY) Vercel mein set nahi hain

Dono variables add karne ke baad **Redeploy** dabao.

For the **root** Vercel project (the one serving `/blog` and `/sitemap.xml`), the server renderer has safe defaults for `https://zmzaagojbcdzrpmakddf.supabase.co` and the live site. Add these as runtime Environment Variables only if you move to another Supabase project or domain:

```
SITE_URL=https://kamal-sheokand-92.vercel.app
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_ANON_KEY=your-anon-key
```

This deploys the admin panel at the domain root. The public portfolio is a separate static site: deploy it with Root Directory `portfolio` (or `portfolio-zip`), Framework Preset "Other"/static, no build command and no output directory override.

Also set Supabase → Authentication → URL Configuration → **Site URL** to the deployed admin URL (e.g. `https://your-admin.vercel.app/`) and add that URL to **Redirect URLs**, so email confirmation and sign-in links return to the admin panel.

## Verify a published blog (6 checks)

1. **Content is in the source:** open `https://kamal-sheokand-92.vercel.app/blog/<slug>`, press `Ctrl+U` and search for a sentence from the post. It must appear in the raw HTML, not only after JavaScript runs.
2. **Title is the meta title:** in View Page Source, `<title>` must equal the post's Meta title; the `<h1>` can be the blog title.
3. **Canonical is the post itself:** `<link rel="canonical" href="https://kamal-sheokand-92.vercel.app/blog/<slug>">`.
4. **Sitemap lists it:** open `https://kamal-sheokand-92.vercel.app/sitemap.xml` and find `/blog/<slug>`. A noindex post must be absent.
5. **WhatsApp preview:** paste the post URL into WhatsApp (or use a preview debugger). The title should match the meta title, the description should match the meta description, and the cover should be the 1200×630 image. To force a refresh, append `?v=2` while testing, then use the clean URL.
6. **Request indexing:** in Google Search Console → URL Inspection, paste the clean post URL → **Request Indexing**. Do this once the post is live.

Quick local checks:

```bash
node --check api/blog.js
node --check api/post.js
node --check api/sitemap.js
node --check lib/blog.js
cd admin-app && npm run build:admin
```
