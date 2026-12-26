// Supabase Edge Function: blogger-agent
//
// Publishes blog posts to blogger.com. Completely separate from blog-agent /
// auto-blog. Uses its own tables (blogger_settings, blogger_topics, blogger_posts)
// and its own pg_cron schedule ('blogger-agent').
//
// Deploy:
//   bash scripts/deploy-blogger-agent.sh   (or: supabase functions deploy blogger-agent)
//   supabase secrets set GROQ_API_KEY=... BLOGGER_CLIENT_ID=... BLOGGER_CLIENT_SECRET=... BLOGGER_REFRESH_TOKEN=... BLOGGER_BLOG_ID=...
//
// Secrets are read only from Deno.env inside this function. Never sent to browser,
// never hardcoded, never logged.

import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || ''
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') || ''
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''
const GROQ_API_KEY = Deno.env.get('GROQ_API_KEY') || ''
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions'
const GROQ_MODEL = 'openai/gpt-oss-120b'
const BLOGGER_CLIENT_ID = Deno.env.get('BLOGGER_CLIENT_ID') || ''
const BLOGGER_CLIENT_SECRET = Deno.env.get('BLOGGER_CLIENT_SECRET') || ''
const BLOGGER_REFRESH_TOKEN = Deno.env.get('BLOGGER_REFRESH_TOKEN') || ''
const BLOGGER_BLOG_ID = Deno.env.get('BLOGGER_BLOG_ID') || ''

const DEFAULT_ORIGINS = [
  'https://kamal-sheokand-92.vercel.app',
  'http://localhost:5173',
  'http://localhost:8000',
]
const ALLOWED_ORIGINS = (Deno.env.get('ALLOWED_ORIGINS') || Deno.env.get('ALLOWED_ORIGIN') || DEFAULT_ORIGINS.join(','))
  .split(',')
  .map((o) => o.trim().replace(/\/+$/, ''))
  .filter(Boolean)

class AppError extends Error {
  status: number
  code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'AppError'
    this.status = status
    this.code = code
  }
}

function corsHeaders(req: Request): Record<string, string> {
  const origin = (req.headers.get('Origin') || '').replace(/\/+$/, '')
  const allowed = origin && (ALLOWED_ORIGINS.includes('*') || ALLOWED_ORIGINS.includes(origin))
    ? origin
    : (ALLOWED_ORIGINS.find((item) => item !== '*') || '*')
  return {
    'Access-Control-Allow-Origin': allowed,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  }
}

function jsonResponse(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(req), 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  })
}

function errorResponse(req: Request, error: unknown): Response {
  if (error instanceof AppError) {
    return jsonResponse(req, { error: error.message, code: error.code, reason: error.code }, error.status)
  }
  console.error('[blogger-agent] unexpected', error)
  return jsonResponse(req, { error: 'Kuch galat ho gaya. Thodi der baad try karo.', code: 'INTERNAL' }, 500)
}

function clean(value: unknown, max = 5000): string {
  return String(value ?? '').trim().slice(0, max)
}

function wordCount(html: string): number {
  const text = html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
  if (!text) return 0
  return text.split(' ').filter(Boolean).length
}

function isValidImageUrl(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'https:'
  } catch {
    return false
  }
}

let serviceClient: SupabaseClient | null = null
function db(): SupabaseClient {
  if (!serviceClient) {
    serviceClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
  }
  return serviceClient
}

function safeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

async function getCronSecret(): Promise<string> {
  const { data, error } = await db().from('blogger_config').select('cron_secret').eq('id', 1).maybeSingle()
  if (error) throw new AppError(500, 'CONFIG_MISSING', `blogger_config missing: ${error.message}`)
  return clean((data as Record<string, unknown> | null)?.cron_secret, 200)
}

function missingBloggerSecret(): string | null {
  if (!BLOGGER_CLIENT_ID) return 'BLOGGER_CLIENT_ID'
  if (!BLOGGER_CLIENT_SECRET) return 'BLOGGER_CLIENT_SECRET'
  if (!BLOGGER_REFRESH_TOKEN) return 'BLOGGER_REFRESH_TOKEN'
  if (!BLOGGER_BLOG_ID) return 'BLOGGER_BLOG_ID'
  return null
}

function assertBloggerSecrets(): void {
  const missing = missingBloggerSecret()
  if (missing) throw new AppError(500, 'BLOGGER_SECRET_MISSING', `Blogger secret missing: ${missing}`)
}

async function authorize(req: Request): Promise<'cron' | 'admin'> {
  const secret = req.headers.get('x-cron-secret') || ''
  if (secret) {
    const expected = await getCronSecret()
    if (!expected || !safeEqual(secret, expected)) {
      throw new AppError(401, 'BAD_CRON_SECRET', 'Cron secret match nahi hua.')
    }
    return 'cron'
  }
  const authHeader = req.headers.get('Authorization') || ''
  const token = authHeader.replace(/^Bearer\s+/i, '').trim()
  if (!token) throw new AppError(401, 'INVALID_SESSION', 'invalid or expired session')
  const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: authHeader } },
  })
  const { data, error } = await client.auth.getUser(token)
  if (error || !data?.user) throw new AppError(401, 'INVALID_SESSION', 'invalid or expired session')
  const { data: admin, error: adminError } = await client.rpc('is_admin')
  if (adminError) throw new AppError(500, 'ADMIN_CHECK_FAILED', `Admin check fail: ${adminError.message}`)
  if (admin !== true) throw new AppError(403, 'NOT_ADMIN', 'not admin')
  return 'admin'
}

async function groq(messages: { role: string; content: string }[], maxTokens = 2000, temperature = 0.7): Promise<string> {
  if (!GROQ_API_KEY) throw new AppError(500, 'MISSING_GROQ_KEY', 'GROQ_API_KEY secret set nahi hai.')
  const res = await fetch(GROQ_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${GROQ_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: GROQ_MODEL, messages, max_tokens: maxTokens, temperature }),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new AppError(res.status === 429 ? 429 : 502, res.status === 429 ? 'GROQ_RATE_LIMIT' : 'GROQ_ERROR', `Groq error: ${text.slice(0, 300)}`)
  }
  const data = await res.json()
  const content = data?.choices?.[0]?.message?.content
  if (typeof content !== 'string' || !content.trim()) {
    throw new AppError(502, 'GROQ_EMPTY', 'Groq se khaali response aaya.')
  }
  return content
}

function extractJson(text: string): any {
  const trimmed = text.trim()
  try { return JSON.parse(trimmed) } catch { /* fall through */ }
  const match = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (match) { try { return JSON.parse(match[1].trim()) } catch { /* fall through */ } }
  const obj = trimmed.match(/\{[\s\S]*\}/)
  if (obj) { try { return JSON.parse(obj[0]) } catch { /* fall through */ } }
  throw new AppError(502, 'AI_BAD_JSON', 'AI ka jawab valid JSON nahi tha.')
}

const ALLOWED_TAGS = new Set(['h2', 'h3', 'p', 'ul', 'li'])
function sanitizeHtml(input: string): string {
  // Remove script/style and anything not allowed. Keep only allowed tags.
  let s = input.replace(/<script[\s\S]*?<\/script>/gi, '')
  s = s.replace(/<style[\s\S]*?<\/style>/gi, '')
  // Convert h1 -> h2
  s = s.replace(/<\/?h1[^>]*>/gi, (m) => m.replace(/h1/i, 'h2'))
  // Strip attributes from all tags
  s = s.replace(/<(\w+)(\s[^>]*)?>/g, (_, tag: string) => {
    const t = tag.toLowerCase()
    return ALLOWED_TAGS.has(t) ? `<${t}>` : ''
  })
  s = s.replace(/<\/(\w+)>/g, (_, tag: string) => {
    const t = tag.toLowerCase()
    return ALLOWED_TAGS.has(t) ? `</${t}>` : ''
  })
  // Remove any remaining tags
  s = s.replace(/<\/?(?!h2|h3|p|ul|li)[a-z0-9]+[^>]*>/gi, '')
  return s.trim()
}

async function generateTopicIdeas(niche: string, language: string, existing: Set<string>): Promise<string[]> {
  const prompt = `You are a blog topic idea generator. Generate 10 NEW, specific, SEO-friendly blog topic ideas about the niche: "${niche}".
Language preference: ${language}.
Rules:
- Each topic must be 2-6 words, a clear blog post title/topic (not a question necessarily).
- Topics must be distinct from each other and from the existing list provided.
- Avoid clickbait, fake stats, quotes, or overly broad topics.
Return ONLY a JSON array of 10 strings (topic titles). No markdown, no explanation.`

  const existingList = [...existing].slice(0, 200).join('\n- ')
  const user = `Existing topics/titles (avoid duplicates):\n- ${existingList || '(none)'}\n\nGenerate 10 new topic ideas now.`

  const raw = await groq([{ role: 'system', content: prompt }, { role: 'user', content: user }], 600, 0.8)
  let arr: unknown
  try { arr = extractJson(raw) } catch { arr = null }
  if (!Array.isArray(arr)) {
    // try parsing as array
    const m = raw.match(/\[[\s\S]*\]/)
    if (m) { try { arr = JSON.parse(m[0]) } catch { arr = [] } }
  }
  const ideas = (Array.isArray(arr) ? arr : [])
    .map((x) => clean(x, 120))
    .filter((x) => x.length >= 3)
  // dedupe against existing
  const out: string[] = []
  const seen = new Set(existing)
  for (const idea of ideas) {
    const key = idea.toLowerCase().trim()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(idea)
  }
  return out.slice(0, 10)
}

async function writeBlogContent(topic: string, niche: string, language: string, notes: string[]): Promise<{ title: string; html: string; labels: string[]; description: string }> {
  const notesText = notes.length ? notes.map((n, i) => `${i + 1}. ${n}`).join('\n') : '(no notes provided — keep general)'
  const system = `You are an expert SEO blog writer writing a blog post for blogger.com.
You write in ${language} (human, conversational tone). You MUST use the real experience notes provided — never invent statistics, quotes, or fake facts.
Output ONLY valid JSON with keys: title, html, labels, description.
Constraints:
- title: under 60 characters, includes the topic keyword naturally.
- html: ONLY these tags: h2, h3, p, ul, li. NO h1. 800-1200 words. Use h2 for main sections (5-8), p for paragraphs, ul/li for lists.
- labels: array of 3-5 short labels/tags.
- description: under 155 characters, SEO meta description.
No markdown, no code fences, no extra text. JSON only.`

  const user = `Topic: ${topic}
Niche: ${niche}
Language: ${language}
Real experience notes (use these, do not invent facts):
${notesText}

Write the full SEO blog post now. Return JSON only.`

  const raw = await groq([{ role: 'system', content: system }, { role: 'user', content: user }], 3000, 0.7)
  const obj = extractJson(raw)
  const title = clean(obj?.title, 60)
  const html = sanitizeHtml(String(obj?.html || ''))
  const labels = (Array.isArray(obj?.labels) ? obj.labels : []).map((x: unknown) => clean(x, 40)).filter(Boolean).slice(0, 5)
  const description = clean(obj?.description, 155)

  // validations
  if (!title || title.length > 60) throw new AppError(502, 'AI_BAD_TITLE', 'Title invalid ya 60 chars se bada.')
  if (!html) throw new AppError(502, 'AI_EMPTY_HTML', 'HTML empty hai.')
  if (labels.length < 3 || labels.length > 5) throw new AppError(502, 'AI_BAD_LABELS', 'Labels 3-5 nahi hain.')
  if (!description || description.length > 155) throw new AppError(502, 'AI_BAD_DESC', 'Description invalid ya 155 chars se bada.')
  const wc = wordCount(html)
  if (wc < 600 || wc > 1400) throw new AppError(502, 'AI_BAD_LENGTH', `Word count ${wc} out of range (target 800-1200).`)
  return { title, html, labels, description }
}

async function refreshBloggerAccessToken(): Promise<string> {
  assertBloggerSecrets()
  const body = new URLSearchParams({
    client_id: BLOGGER_CLIENT_ID,
    client_secret: BLOGGER_CLIENT_SECRET,
    refresh_token: BLOGGER_REFRESH_TOKEN,
    grant_type: 'refresh_token',
  })
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new AppError(502, 'BLOGGER_AUTH_FAILED', `Blogger auth failed: ${text.slice(0, 300)}`)
  }
  const data = await res.json()
  if (!data?.access_token) throw new AppError(502, 'BLOGGER_AUTH_FAILED', 'Blogger auth failed: access token nahi mila.')
  return String(data.access_token)
}

async function postToBlogger(accessToken: string, title: string, html: string, labels: string[], isDraft: boolean): Promise<{ id: string; url: string }> {
  assertBloggerSecrets()
  const url = `https://www.googleapis.com/blogger/v3/blogs/${encodeURIComponent(BLOGGER_BLOG_ID)}/posts/?isDraft=${isDraft}`
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind: 'blogger#post', title, content: html, labels }),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    if (res.status === 401 || res.status === 403) {
      throw new AppError(502, 'BLOGGER_AUTH_FAILED', `Blogger auth failed: post request ${res.status}`)
    }
    throw new AppError(502, 'BLOGGER_POST_FAILED', `Blogger post fail (${res.status}): ${text.slice(0, 500)}`)
  }
  const data = await res.json()
  return { id: String(data?.id || ''), url: String(data?.url || '') }
}

async function releaseStuckTopics(): Promise<void> {
  await db().from('blogger_topics')
    .update({ status: 'pending', error_message: 'Reset after stuck processing run', updated_at: new Date().toISOString() })
    .eq('status', 'processing')
    .lt('updated_at', new Date(Date.now() - 30 * 60 * 1000).toISOString())
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(req) })
  if (req.method !== 'POST') return jsonResponse(req, { error: 'Method not allowed', code: 'METHOD' }, 405)

  const startedAt = new Date()
  let trigger: 'cron' | 'admin' = 'admin'
  let topic: { id: string; topic: string; status: string; cover_image_url: string | null } | null = null

  try {
    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
      throw new AppError(500, 'MISSING_SUPABASE_ENV', 'SUPABASE_URL ya SUPABASE_SERVICE_ROLE_KEY nahi mila.')
    }

    await releaseStuckTopics()
    trigger = await authorize(req)

    // Read settings
    const { data: settings, error: settingsErr } = await db().from('blogger_settings').select('*').eq('id', 1).maybeSingle()
    if (settingsErr) throw new AppError(500, 'SETTINGS_MISSING', `blogger_settings missing: ${settingsErr.message}`)
    const s = (settings as Record<string, unknown>) || {}
    const niche = clean(s.niche, 200)
    const language = (['English', 'Hindi', 'Hinglish'].includes(String(s.language)) ? String(s.language) : 'Hinglish')
    const notes = Array.isArray(s.experience_notes) ? (s.experience_notes as unknown[]).map((x) => clean(x, 500)).filter(Boolean) : []
    const postsPerRun = Math.min(5, Math.max(1, Number(s.posts_per_run) || 1))
    const autoRun = s.auto_run !== false
    const autoPublish = s.auto_publish !== false
    const draftMode = s.draft_mode === true
    const addCoverImage = s.add_cover_image !== false
    const defaultCoverImage = clean(s.default_cover_image_url, 500)

    if (trigger === 'cron' && !autoRun) {
      return jsonResponse(req, { ok: true, result: 'skipped', reason: 'disabled', message: 'Blogger Agent OFF hai.' })
    }

    // Claim a pending topic; if none, auto-generate ideas (cron or admin) and retry
    async function claimOne(): Promise<{ id: string; topic: string; cover_image_url: string | null } | null> {
      const { data, error } = await db().rpc('claim_next_blogger_topic')
      if (error) throw new AppError(500, 'CLAIM_FAILED', `Topic claim nahi hua: ${error.message}`)
      const row = data as { id?: string | null; topic?: string | null; cover_image_url?: string | null } | null
      return row && row.id ? { id: String(row.id), topic: String(row.topic || ''), cover_image_url: row.cover_image_url || null } : null
    }

    let claimed = await claimOne()
    if (!claimed) {
      // Generate new topic ideas
      const { data: existingTopics } = await db().from('blogger_topics').select('topic')
      const { data: existingPosts } = await db().from('blogger_posts').select('title')
      const existingSet = new Set<string>()
      for (const r of (existingTopics || []) as { topic: string }[]) existingSet.add(String(r.topic || '').toLowerCase().trim())
      for (const r of (existingPosts || []) as { title: string }[]) existingSet.add(String(r.title || '').toLowerCase().trim())

      const ideas = await generateTopicIdeas(niche || 'general', language, existingSet)
      if (ideas.length > 0) {
        const rows = ideas.map((idea) => ({ topic: idea, source: 'ai', status: 'pending' }))
        const { error: insErr } = await db().from('blogger_topics').insert(rows)
        if (insErr) console.error('[blogger-agent] topic insert error', insErr.message)
      }
      claimed = await claimOne()
    }

    if (!claimed) {
      return jsonResponse(req, { ok: true, result: 'skipped', reason: 'no-topics', message: 'Koi topic nahi mila. Pehle topic add karo.' })
    }
    topic = claimed

    // Process up to postsPerRun topics sequentially
    const results: { topic: string; status: string; title?: string; url?: string; error?: string }[] = []
    let processed = 0
    let currentTopic: { id: string; topic: string; cover_image_url: string | null } | null = topic

    while (currentTopic && processed < postsPerRun) {
      processed += 1
      const topicId = currentTopic.id
      const topicText = currentTopic.topic
      let postResult: { title: string; html: string; labels: string[]; description: string } | null = null
      let lastError: unknown = null
      let coverImageUrl: string | null = null

      for (let attempt = 1; attempt <= 2; attempt += 1) {
        try {
          postResult = await writeBlogContent(topicText, niche, language, notes)
          break
        } catch (err) {
          lastError = err
          if (attempt < 2) await new Promise((r) => setTimeout(r, 1500 * attempt))
        }
      }

      if (!postResult) {
        const message = lastError instanceof AppError ? lastError.message : `Blog generate nahi hua: ${String(lastError)}`
        // keep topic pending so next schedule retries; save failure log
        await db().from('blogger_topics').update({ status: 'pending', error_message: clean(message, 2000), updated_at: new Date().toISOString() }).eq('id', topicId)
        await db().from('blogger_posts').insert({
          topic_id: topicId,
          title: topicText,
          html: '',
          labels: [],
          description: '',
          cover_image_url: '',
          status: 'failed',
          error_message: clean(message, 2000),
        })
        results.push({ topic: topicText, status: 'failed', error: message })
        // claim next
        const next = await claimOne()
        currentTopic = next
        continue
      }

      // Cover image: topic ki image, phir default image. Koi na ho to bina image ke.
      if (addCoverImage) {
        const topicCover = clean(currentTopic.cover_image_url, 500)
        const candidate = topicCover || defaultCoverImage
        if (isValidImageUrl(candidate)) {
          coverImageUrl = candidate
        }
      }
      if (coverImageUrl) {
        postResult.html = `<img src="${coverImageUrl}" alt="${clean(postResult.title, 200)}" style="width:100%;height:auto">` + postResult.html
      }

      // Blogger publish
      const isDraft = draftMode || !autoPublish
      let bloggerId = ''
      let bloggerUrl = ''
      let publishError: string | null = null
      try {
        const accessToken = await refreshBloggerAccessToken()
        const posted = await postToBlogger(accessToken, postResult.title, postResult.html, postResult.labels, isDraft)
        bloggerId = posted.id
        bloggerUrl = posted.url
      } catch (err) {
        publishError = err instanceof AppError ? err.message : `Blogger publish fail: ${String(err)}`
      }

      if (publishError) {
        await db().from('blogger_topics').update({ status: 'pending', error_message: clean(publishError, 2000), updated_at: new Date().toISOString() }).eq('id', topicId)
        await db().from('blogger_posts').insert({
          topic_id: topicId,
          title: postResult.title,
          html: postResult.html,
          labels: postResult.labels,
          description: postResult.description,
          cover_image_url: coverImageUrl || '',
          status: 'failed',
          error_message: clean(publishError, 2000),
        })
        results.push({ topic: topicText, status: 'failed', error: publishError })
      } else {
        await db().from('blogger_topics').update({ status: 'done', error_message: null, updated_at: new Date().toISOString() }).eq('id', topicId)
        await db().from('blogger_posts').insert({
          topic_id: topicId,
          title: postResult.title,
          html: postResult.html,
          labels: postResult.labels,
          description: postResult.description,
          cover_image_url: coverImageUrl || '',
          blogger_post_id: bloggerId,
          blogger_url: bloggerUrl,
          status: isDraft ? 'draft' : 'live',
          posted_at: new Date().toISOString(),
        })
        results.push({ topic: topicText, status: isDraft ? 'draft' : 'live', title: postResult.title, url: bloggerUrl })
      }

      const next = await claimOne()
      currentTopic = next
    }

    const finishedAt = new Date()
    return jsonResponse(req, {
      ok: true,
      result: results.length ? (results.every((r) => r.status === 'failed') ? 'failed' : 'success') : 'skipped',
      trigger,
      processed: results.length,
      results,
      duration_ms: finishedAt.getTime() - startedAt.getTime(),
    })
  } catch (error) {
    const message = error instanceof AppError ? error.message : `Blogger agent unexpected error: ${String(error)}`
    if (topic) {
      try {
        await db().from('blogger_topics').update({ status: 'pending', error_message: clean(message, 2000), updated_at: new Date().toISOString() }).eq('id', topic.id)
        await db().from('blogger_posts').insert({
          topic_id: topic.id,
          title: topic.topic,
          html: '',
          labels: [],
          description: '',
          cover_image_url: '',
          status: 'failed',
          error_message: clean(message, 2000),
        })
      } catch { /* ignore */ }
    }
    return errorResponse(req, error)
  }
})
