// Supabase Edge Function: auto-blog
//
// Picks the oldest queued topic and runs the same AI actions as blog-agent:
// generate_outline -> auto-approve -> write_full_blog -> fill_seo_fields.
// Then it validates the result, saves a draft or publishes it (when the
// auto-publish conditions pass) and logs every run in auto_blog_runs.
//
// Auth:
//   - cron: public.run_auto_blog_cron() sends x-cron-secret from auto_blog_config
//   - admin: a normal Supabase admin session (Run now / Retry in the admin UI)
// There is no public/anonymous path.
//
// Deploy:
//   supabase functions deploy auto-blog
//   (pg_cron/pg_net and the tables come from supabase/auto-blog-schema.sql)

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import {
  ADMIN_EMAIL,
  AppError,
  AUTHOR_NAME,
  SITE_URL,
  SUPABASE_ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY,
  SUPABASE_URL,
  corsHeaders,
  errorResponse,
  jsonResponse,
} from '../blog-agent/config.ts'
import { runAction } from '../blog-agent/actions.ts'
import {
  asArray,
  clean,
  localChecklist,
  normalizeFacts,
  wordCount,
} from '../blog-agent/normalize.ts'
import type { PublishedPost } from '../blog-agent/prompt.ts'

const IST = 'Asia/Kolkata'
const MAX_FACTS_FOR_AUTOPUBLISH = 5
const DAILY_SUCCESS_LIMIT = 1
const MAX_ATTEMPTS = 2
const STUCK_THRESHOLD_MINUTES = 10
const MAX_RETRIES_PER_TOPIC = 3

type Settings = {
  id: number
  enabled: boolean
  interval_days: number
  monthly_limit: number
  publish_time: string
  auto_publish: boolean
  cover_image_url: string
  timezone: string
}

type Topic = {
  id: string
  focus_keyword: string
  experience_notes: unknown
  target_reader: string
  language: string
  category: string
  status: string
  sort_order?: number
  cover_image_url?: string
  retry_count?: number
}

type RunRow = {
  started_at: string
  result: string
  topic_id?: string | null
  topic_keyword?: string | null
}

type Trigger = 'cron' | 'admin'

let serviceClient: ReturnType<typeof createClient> | null = null

function db(): ReturnType<typeof createClient> {
  if (!serviceClient) {
    serviceClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
  }
  return serviceClient
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function safeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false
  let diff = 0
  for (let index = 0; index < a.length; index += 1) {
    diff |= a.charCodeAt(index) ^ b.charCodeAt(index)
  }
  return diff === 0
}

function istParts(date = new Date()): { year: string; month: string; day: string } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: IST,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const get = (type: string) => parts.find((part) => part.type === type)?.value || ''
  return { year: get('year'), month: get('month'), day: get('day') }
}

function startOfIstDay(date = new Date()): Date {
  const { year, month, day } = istParts(date)
  return new Date(`${year}-${month}-${day}T00:00:00+05:30`)
}

function startOfIstMonth(date = new Date()): Date {
  const { year, month } = istParts(date)
  return new Date(`${year}-${month}-01T00:00:00+05:30`)
}

function resolveCover(settings: Settings): string {
  const raw = clean(settings.cover_image_url, 500) || '/og-image.png'
  if (/^https?:\/\//i.test(raw)) return raw
  return `${SITE_URL.replace(/\/+$/, '')}${raw.startsWith('/') ? raw : `/${raw}`}`
}

function fallbackAlt(focus: string): string {
  return `Cover image for ${focus || 'portfolio'} blog post`
}

function findPlaceholders(blog: Record<string, unknown>): string[] {
  const faqs = Array.isArray(blog.faqs) ? blog.faqs : []
  const facts = Array.isArray(blog.facts_to_check) ? blog.facts_to_check : []
  const fields = [
    blog.title,
    blog.meta_title,
    blog.meta_description,
    blog.excerpt,
    blog.content,
    ...faqs.flatMap((faq) => {
      const row = (faq || {}) as Record<string, unknown>
      return [row.q ?? row.question, row.a ?? row.answer]
    }),
    ...facts.map((fact) => (fact && typeof fact === 'object' ? (fact as Record<string, unknown>).text : fact)),
  ]

  const patterns: [string, RegExp][] = [
    ['TODO', /\bTODO\b/i],
    ['TBD', /\bTBD\b/i],
    ['lorem ipsum', /lorem\s+ipsum/i],
    ['[insert …]', /\[\s*(insert|your|add|keyword|topic|placeholder)[^\]]*\]/i],
    ['xxx', /\bxxx+\b/i],
    ['placeholder', /\bplaceholder\b/i],
  ]

  const hits = new Set<string>()
  for (const value of fields) {
    const text = String(value || '')
    if (!text) continue
    for (const [label, pattern] of patterns) {
      if (pattern.test(text)) hits.add(label)
    }
  }
  return [...hits]
}

async function getSettings(): Promise<Settings> {
  const { data, error } = await db()
    .from('auto_blog_settings')
    .select('*')
    .eq('id', 1)
    .maybeSingle()

  if (error) {
    throw new AppError(
      500,
      'AUTO_BLOG_SCHEMA_MISSING',
      `auto_blog_settings table nahi mili. supabase/auto-blog-schema.sql run karo. (${error.message})`,
    )
  }
  if (!data) {
    throw new AppError(500, 'AUTO_BLOG_SETTINGS_MISSING', 'auto_blog_settings row id=1 nahi mili. Schema SQL dobara run karo.')
  }
  return data as Settings
}

async function getCronSecret(): Promise<string> {
  const { data, error } = await db()
    .from('auto_blog_config')
    .select('cron_secret')
    .eq('id', 1)
    .maybeSingle()

  if (error) {
    throw new AppError(
      500,
      'AUTO_BLOG_CONFIG_MISSING',
      `auto_blog_config table nahi mili. supabase/auto-blog-schema.sql run karo. (${error.message})`,
    )
  }
  return clean((data as Record<string, unknown> | null)?.cron_secret, 200)
}

async function requireAdmin(req: Request): Promise<void> {
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim()
  if (!token) throw new AppError(401, 'NOT_SIGNED_IN', 'Pehle admin account se sign in karo.')

  const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  })

  const { data: userData, error: userError } = await client.auth.getUser(token)
  const user = userData?.user
  if (userError || !user) throw new AppError(401, 'NOT_SIGNED_IN', 'Session expire ho gaya. Dobara sign in karo.')
  if ((user.email || '').toLowerCase() !== ADMIN_EMAIL) {
    throw new AppError(403, 'NOT_ADMIN', 'Sirf admin account Auto Blog chala sakta hai.')
  }

  const { data: isAdmin, error: rpcError } = await client.rpc('is_admin')
  if (!rpcError && isAdmin !== true) {
    throw new AppError(403, 'NOT_ADMIN', 'Sirf admin account Auto Blog chala sakta hai.')
  }
}

async function authorize(req: Request): Promise<Trigger> {
  const secret = req.headers.get('x-cron-secret') || ''
  if (secret) {
    const expected = await getCronSecret()
    if (!expected || !safeEqual(secret, expected)) {
      throw new AppError(401, 'BAD_CRON_SECRET', 'Cron secret match nahi hua.')
    }
    return 'cron'
  }

  await requireAdmin(req)
  return 'admin'
}

async function successfulRunsSince(date: Date): Promise<number> {
  const { count, error } = await db()
    .from('auto_blog_runs')
    .select('id', { count: 'exact', head: true })
    .eq('result', 'success')
    .gte('started_at', date.toISOString())
  if (error) throw new AppError(500, 'RUN_LOG_ERROR', `auto_blog_runs read failed: ${error.message}`)
  return count ?? 0
}

async function lastSuccessfulRun(): Promise<RunRow | null> {
  const { data, error } = await db()
    .from('auto_blog_runs')
    .select('started_at,result,topic_id,topic_keyword')
    .eq('result', 'success')
    .order('started_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) return null
  return (data as RunRow | null) || null
}

async function claimTopic(): Promise<Topic | null> {
  const { data, error } = await db().rpc('claim_next_blog_topic')
  if (error) {
    throw new AppError(
      500,
      'CLAIM_FAILED',
      `Topic claim nahi hua. supabase/auto-blog-schema.sql run karo. (${error.message})`,
    )
  }
  const row = data as (Topic & { id?: string | null }) | null
  return row && row.id ? (row as Topic) : null
}

async function markTopicFailed(topic: Topic, message: string): Promise<void> {
  const { error } = await db()
    .from('blog_topics')
    .update({
      status: 'failed',
      error_message: clean(message, 2000) || 'Unknown error',
      updated_at: new Date().toISOString(),
    })
    .eq('id', topic.id)
  if (error) console.error('[auto-blog] could not mark topic failed', error.message)
}

async function markTopicDone(topic: Topic, blogId: string): Promise<void> {
  const { error } = await db()
    .from('blog_topics')
    .update({
      status: 'done',
      blog_id: blogId,
      error_message: null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', topic.id)
  if (error) console.error('[auto-blog] could not mark topic done', error.message)
}

async function releaseStuckTopics(): Promise<number> {
  const { data, error } = await db()
    .from('blog_topics')
    .update({
      status: 'queued',
      error_message: `Auto-released from stuck processing (>${STUCK_THRESHOLD_MINUTES} min)`,
      updated_at: new Date().toISOString(),
    })
    .eq('status', 'processing')
    .lt('updated_at', new Date(Date.now() - STUCK_THRESHOLD_MINUTES * 60 * 1000).toISOString())
    .select('id')

  if (error) {
    console.error('[auto-blog] failed to release stuck topics', error.message)
    return 0
  }
  const count = data?.length || 0
  if (count > 0) {
    console.log('[auto-blog] released stuck topics', { count, ids: data.map((d) => d.id) })
  }
  return count
}

async function writeRun(row: {
  startedAt: Date
  finishedAt: Date
  topic?: Topic | null
  result: 'success' | 'failed' | 'skipped'
  blogId?: string | null
  errorMessage?: string | null
  details?: Record<string, unknown>
}): Promise<void> {
  const durationMs = Math.max(0, row.finishedAt.getTime() - row.startedAt.getTime())
  const { error } = await db().from('auto_blog_runs').insert({
    started_at: row.startedAt.toISOString(),
    finished_at: row.finishedAt.toISOString(),
    topic_id: row.topic?.id || null,
    topic_keyword: row.topic?.focus_keyword || null,
    result: row.result,
    blog_id: row.blogId || null,
    error_message: row.errorMessage ? clean(row.errorMessage, 2000) : null,
    details: row.details || {},
    duration_ms: durationMs,
  })
  if (error) console.error('[auto-blog] could not write run log', error.message)
}

async function publishedPosts(): Promise<PublishedPost[]> {
  const { data, error } = await db()
    .from('blogs')
    .select('id,title,slug,category,tags,excerpt,focus_keyword')
    .eq('status', 'published')
    .order('published_at', { ascending: false })

  if (error || !Array.isArray(data)) return []
  return data
    .filter((row: Record<string, unknown>) => row.slug && row.title)
    .map((row: Record<string, unknown>) => ({
      id: row.id ? String(row.id) : undefined,
      title: String(row.title || ''),
      slug: String(row.slug || ''),
      category: row.category ? String(row.category) : null,
      tags: Array.isArray(row.tags) ? row.tags.map((tag) => String(tag)) : [],
      excerpt: row.excerpt ? String(row.excerpt) : null,
      focus_keyword: row.focus_keyword ? String(row.focus_keyword) : null,
    }))
}

async function uniqueSlug(slug: string): Promise<string> {
  const base = clean(slug, 120)
  if (!base) return base
  let candidate = base
  for (let index = 2; index <= 6; index += 1) {
    const { data, error } = await db().from('blogs').select('id').eq('slug', candidate).maybeSingle()
    if (error) return candidate
    if (!data) return candidate
    candidate = `${base}-${index}`
  }
  return `${base}-${Date.now().toString(36).slice(-4)}`
}

async function keywordAlreadyUsed(keyword: string): Promise<boolean> {
  const { data, error } = await db()
    .from('blogs')
    .select('id,title,status')
    .ilike('focus_keyword', keyword)
    .limit(1)
  if (error) return false
  return Array.isArray(data) && data.length > 0
}

function topicBlog(topic: Topic, settings: Settings): Record<string, unknown> {
  const language = ['English', 'Hindi', 'Hinglish'].includes(topic.language) ? topic.language : 'Hinglish'
  const topicCover = clean((topic as Record<string, unknown>).cover_image_url as string, 500)
  return {
    focus_keyword: clean(topic.focus_keyword, 120),
    experience_notes: asArray(topic.experience_notes).map((note) => clean(note, 500)).filter(Boolean),
    target_reader: clean(topic.target_reader, 300),
    language,
    category: clean(topic.category, 120),
    cover_image_url: topicCover || resolveCover(settings),
    cover_image_alt: '',
  }
}

async function generateDraft(
  topic: Topic,
  settings: Settings,
  published: PublishedPost[],
): Promise<{ blog: Record<string, unknown>; warnings: string[] }> {
  const base = topicBlog(topic, settings)
  const warnings: string[] = []

  if (await keywordAlreadyUsed(base.focus_keyword as string)) {
    throw new AppError(
      409,
      'KEYWORD_ALREADY_USED',
      `"${base.focus_keyword}" keyword ka blog pehle se maujood hai. Topic ka keyword badal kar retry karo.`,
    )
  }

  const outlineResult = await runAction({ action: 'generate_outline', blog: base }, published)
  const outline = Array.isArray(outlineResult.outline) ? outlineResult.outline : []
  if (outline.length < 5 || outline.length > 8) {
    throw new AppError(502, 'OUTLINE_FAILED', 'AI ne 5-8 section ka valid outline nahi diya.')
  }
  warnings.push(...(Array.isArray(outlineResult.warnings) ? outlineResult.warnings.map(String) : []))

  const titleOptions = Array.isArray(outlineResult.title_options) ? outlineResult.title_options : []
  const draftBase = {
    ...base,
    outline,
    outline_approved: true,
    title_options: titleOptions,
  }

  const full = await runAction(
    { action: 'write_full_blog', blog: draftBase, outline, outline_approved: true },
    published,
  )
  warnings.push(...(Array.isArray(full.warnings) ? full.warnings.map(String) : []))

  const content = String(full.content || '')
  if (!clean(content)) throw new AppError(502, 'EMPTY_CONTENT', 'AI ne khaali content diya.')

  const withContent = {
    ...draftBase,
    content,
    facts_to_check: Array.isArray(full.facts_to_check) ? full.facts_to_check : [],
  }

  const seo = await runAction({ action: 'fill_seo_fields', blog: withContent }, published)
  warnings.push(...(Array.isArray(seo.warnings) ? seo.warnings.map(String) : []))

  const title = clean(seo.title, 160) || clean(titleOptions[0], 160)
  const slug = await uniqueSlug(clean(seo.slug, 120))
  const facts = Array.isArray(seo.facts_to_check) && seo.facts_to_check.length
    ? seo.facts_to_check
    : (Array.isArray(full.facts_to_check) ? full.facts_to_check : [])

  return {
    warnings,
    blog: {
      ...base,
      ...seo,
      title,
      slug,
      content,
      facts_to_check: facts,
      cover_image_url: base.cover_image_url,
      cover_image_alt: clean(seo.cover_image_alt, 200) || fallbackAlt(base.focus_keyword as string),
      language: base.language,
      category: base.category,
      target_reader: base.target_reader,
      experience_notes: base.experience_notes,
      status: 'draft',
      facts_checked: false,
      noindex: false,
      author_name: AUTHOR_NAME,
      title_options: titleOptions,
      outline,
      outline_approved: true,
    },
  }
}

async function saveDraft(
  blog: Record<string, unknown>,
  status: 'draft' | 'published',
  needsReview: boolean,
  reviewNotes: string[],
): Promise<{ id: string; slug: string }> {
  const slug = clean(blog.slug, 120)
  const payload = {
    focus_keyword: clean(blog.focus_keyword, 120),
    experience_notes: Array.isArray(blog.experience_notes) ? blog.experience_notes : [],
    target_reader: clean(blog.target_reader, 300),
    language: blog.language || 'Hinglish',
    title: clean(blog.title, 200),
    slug,
    meta_title: clean(blog.meta_title, 160),
    meta_description: clean(blog.meta_description, 240),
    excerpt: clean(blog.excerpt, 240),
    category: clean(blog.category, 120),
    tags: Array.isArray(blog.tags) ? blog.tags : [],
    cover_image_url: clean(blog.cover_image_url, 600),
    cover_image_alt: clean(blog.cover_image_alt, 200),
    content: String(blog.content || ''),
    faqs: Array.isArray(blog.faqs) ? blog.faqs : [],
    internal_links: Array.isArray(blog.internal_links) ? blog.internal_links : [],
    facts_to_check: Array.isArray(blog.facts_to_check) ? blog.facts_to_check : [],
    status,
    scheduled_at: null,
    facts_checked: false,
    noindex: false,
    author_name: AUTHOR_NAME,
    canonical_url: slug ? `${SITE_URL.replace(/\/+$/, '')}/blog/${slug}` : null,
    title_options: Array.isArray(blog.title_options) ? blog.title_options : [],
    outline: Array.isArray(blog.outline) ? blog.outline : [],
    outline_approved: true,
    auto_generated: true,
    needs_review: needsReview,
    review_notes: reviewNotes,
  }

  const { data, error } = await db().from('blogs').insert(payload).select('id,slug').single()
  if (error) {
    throw new AppError(500, 'BLOG_SAVE_FAILED', `Blog save nahi hua: ${error.message}`)
  }
  return { id: String(data.id), slug: String(data.slug || slug) }
}

function json(req: Request, body: Record<string, unknown>, status = 200): Response {
  return jsonResponse(req, body, status)
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(req) })
  if (req.method !== 'POST') return json(req, { error: 'Method not allowed', code: 'METHOD' }, 405)

  const startedAt = new Date()
  let trigger: Trigger | 'unknown' = 'unknown'
  let topic: Topic | null = null

  try {
    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
      throw new AppError(500, 'MISSING_SUPABASE_ENV', 'SUPABASE_URL ya SUPABASE_SERVICE_ROLE_KEY nahi mila.')
    }

    // 1. Release any stuck topics from previous runs (>10 min in processing)
    await releaseStuckTopics()

    trigger = await authorize(req)
    const settings = await getSettings()

    if (trigger === 'cron' && !settings.enabled) {
      const finishedAt = new Date()
      await writeRun({
        startedAt, finishedAt, result: 'skipped',
        details: { trigger, reason: 'disabled' },
      })
      return json(req, { ok: true, result: 'skipped', reason: 'disabled', message: 'Auto Blog OFF hai.' })
    }

    // Hard safety: never generate more than one successful blog per IST day.
    const todayCount = await successfulRunsSince(startOfIstDay())
    if (todayCount >= DAILY_SUCCESS_LIMIT) {
      const finishedAt = new Date()
      await writeRun({
        startedAt, finishedAt, result: 'skipped',
        details: { trigger, reason: 'daily-limit', today_count: todayCount },
      })
      return json(req, {
        ok: true,
        result: 'skipped',
        reason: 'daily-limit',
        message: 'Aaj ka 1 blog pehle hi generate ho chuka hai. Kal dobara try karo.',
      })
    }

    const monthCount = await successfulRunsSince(startOfIstMonth())
    if (monthCount >= Number(settings.monthly_limit || 4)) {
      const finishedAt = new Date()
      await writeRun({
        startedAt, finishedAt, result: 'skipped',
        details: { trigger, reason: 'monthly-limit', month_count: monthCount, monthly_limit: settings.monthly_limit },
      })
      return json(req, {
        ok: true,
        result: 'skipped',
        reason: 'monthly-limit',
        message: `Is month ka limit (${settings.monthly_limit}) pura ho gaya hai.`,
      })
    }

    // Cron respects interval_days. Manual "Run now" skips it so you can test.
    if (trigger === 'cron') {
      const last = await lastSuccessfulRun()
      if (last) {
        const lastAt = new Date(last.started_at).getTime()
        const intervalMs = Math.max(1, Number(settings.interval_days || 7)) * 24 * 60 * 60 * 1000
        if (Number.isFinite(lastAt) && Date.now() - lastAt < intervalMs) {
          const finishedAt = new Date()
          await writeRun({
            startedAt, finishedAt, result: 'skipped',
            details: { trigger, reason: 'not-due', interval_days: settings.interval_days, last_success: last.started_at },
          })
          return json(req, {
            ok: true,
            result: 'skipped',
            reason: 'not-due',
            message: `Interval ${settings.interval_days} din ka hai. Abhi due nahi hai.`,
          })
        }
      }
    }

    topic = await claimTopic()
    if (!topic) {
      const finishedAt = new Date()
      await writeRun({
        startedAt, finishedAt, result: 'skipped',
        details: { trigger, reason: 'no-topics' },
      })
      return json(req, { ok: true, result: 'skipped', reason: 'no-topics', message: 'Queue me koi topic nahi hai.' })
    }

    console.log('[auto-blog] claimed topic', { id: topic.id, keyword: topic.focus_keyword, trigger })
    const published = await publishedPosts()

    let draft: { blog: Record<string, unknown>; warnings: string[] } | null = null
    let lastError: unknown = null
    let attempt = 1

    // Process with retry logic - each attempt wrapped in try/catch
    for (attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      try {
        draft = await generateDraft(topic, settings, published)
        break
      } catch (error) {
        lastError = error
        console.error('[auto-blog] generation attempt failed', { attempt, message: String(error) })
        
        // Check if we should retry
        const isRetryable = error instanceof AppError && 
          ['GROQ_RATE_LIMIT', 'RATE_LIMITED', 'AI_BAD_JSON', 'OUTLINE_FAILED', 'EMPTY_CONTENT', 'GROQ_UNAVAILABLE', 'GROQ_AUTH'].includes(error.code)
        
        if (attempt < MAX_ATTEMPTS && isRetryable) {
          await sleep(2000 * attempt) // exponential backoff
          continue
        }
        break
      }
    }

    if (!draft) {
      const message = lastError instanceof AppError
        ? lastError.message
        : `Auto blog generate nahi hua: ${String(lastError)}`
      
      // Increment retry_count on topic, mark failed if max retries reached
      const retryCount = (topic.retry_count || 0) + 1
      if (retryCount >= MAX_RETRIES_PER_TOPIC) {
        await markTopicFailed(topic, `${message} (Max retries ${MAX_RETRIES_PER_TOPIC} reached)`)
      } else {
        const { error: updateError } = await db()
          .from('blog_topics')
          .update({
            status: 'queued',
            error_message: clean(message, 2000),
            retry_count: retryCount,
            updated_at: new Date().toISOString(),
          })
          .eq('id', topic.id)
        if (updateError) console.error('[auto-blog] failed to update retry_count', updateError.message)
      }

      const finishedAt = new Date()
      await writeRun({
        startedAt, finishedAt, topic, result: 'failed', errorMessage: message,
        details: { trigger, attempts: attempt - 1, retry_count: retryCount },
      })
      return json(req, { ok: false, result: 'failed', error: message, code: 'AUTO_BLOG_FAILED' }, 500)
    }

    const blog = draft.blog
    const checklist = localChecklist(blog, published)
    const autoExcluded = new Set(['facts-checked', 'facts-approval'])
    const failures = checklist.items.filter((item) => !item.ok && !autoExcluded.has(item.id))
    const facts = normalizeFacts(blog.facts_to_check, 40, true)
    const unchecked = facts.filter((fact) => !fact.checked)
    const placeholders = findPlaceholders(blog)
    const factsTooMany = facts.length > MAX_FACTS_FOR_AUTOPUBLISH
    const words = wordCount(blog.content)

    const canAutoPublish = failures.length === 0
      && facts.length > 0
      && !factsTooMany
      && placeholders.length === 0
      && words >= 800

    const autoPublishOn = !!settings.auto_publish
    const willPublish = autoPublishOn && canAutoPublish
    const status: 'draft' | 'published' = willPublish ? 'published' : 'draft'

    const reviewNotes: string[] = []
    if (!autoPublishOn) {
      reviewNotes.push('Auto-publish OFF hai, isliye post draft me rakha gaya. Facts check karke manually publish karo.')
    } else if (!canAutoPublish) {
      reviewNotes.push('Auto-publish ON hai, lekin neeche diye conditions pass nahi hue — post draft me hai.')
    }
    if (failures.length) {
      reviewNotes.push(...failures.map((item) => `${item.label}${item.detail ? ` — ${item.detail}` : ''}`))
    }
    if (factsTooMany) {
      reviewNotes.push(`Facts to Check me ${facts.length} items hain; auto-publish ke liye max ${MAX_FACTS_FOR_AUTOPUBLISH} allowed hain.`)
    }
    if (placeholders.length) {
      reviewNotes.push(`Placeholder/TODO text mila: ${placeholders.join(', ')}`)
    }
    if (unchecked.length) {
      const list = unchecked.slice(0, 10).map((fact) => fact.text).join(' | ')
      reviewNotes.push(`Facts checked nahi hain (${unchecked.length}): ${list}${unchecked.length > 10 ? ' …' : ''}`)
    }
    if (draft.warnings.length) {
      reviewNotes.push(...draft.warnings.slice(0, 6).map((warning) => `AI note: ${warning}`))
    }

    const needsReview = status !== 'published' || unchecked.length > 0
    const saved = await saveDraft(blog, status, needsReview, reviewNotes)
    await markTopicDone(topic, saved.id)

    const finishedAt = new Date()
    await writeRun({
      startedAt,
      finishedAt,
      topic,
      result: 'success',
      blogId: saved.id,
      details: {
        trigger,
        status,
        published: status === 'published',
        auto_publish: autoPublishOn,
        can_auto_publish: canAutoPublish,
        word_count: words,
        facts_count: facts.length,
        unchecked_facts: unchecked.length,
        checklist_failed: failures.map((item) => item.id),
        placeholders,
        review_notes: reviewNotes,
        warnings: draft.warnings,
      },
    })

    return json(req, {
      ok: true,
      result: status === 'published' ? 'published' : 'draft',
      topic: { id: topic.id, focus_keyword: topic.focus_keyword },
      blog_id: saved.id,
      slug: saved.slug,
      status,
      needs_review: needsReview,
      auto_publish: autoPublishOn,
      can_auto_publish: canAutoPublish,
      word_count: words,
      facts_count: facts.length,
      unchecked_facts: unchecked.length,
      review_notes: reviewNotes,
    })
  } catch (error) {
    const finishedAt = new Date()
    const message = error instanceof AppError
      ? error.message
      : `Auto blog unexpected error: ${String(error)}`
    
    // Always mark topic as failed (or re-queue with retry) on ANY error
    if (topic) {
      const retryCount = (topic.retry_count || 0) + 1
      if (retryCount >= MAX_RETRIES_PER_TOPIC) {
        await markTopicFailed(topic, message)
      } else {
        const { error: updateError } = await db()
          .from('blog_topics')
          .update({
            status: 'queued',
            error_message: clean(message, 2000),
            retry_count: retryCount,
            updated_at: new Date().toISOString(),
          })
          .eq('id', topic.id)
        if (updateError) console.error('[auto-blog] failed to update retry_count in catch', updateError.message)
      }
    }
    
    await writeRun({
      startedAt,
      finishedAt,
      topic,
      result: 'failed',
      errorMessage: message,
      details: { trigger, code: error instanceof AppError ? error.code : 'UNEXPECTED' },
    })
    return errorResponse(req, error)
  }
})