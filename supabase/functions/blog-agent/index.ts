// Supabase Edge Function: blog-agent
//
// Deploy:
//   supabase functions deploy blog-agent
//   supabase secrets set GROQ_API_KEY=...
//
// The Groq key is read only from Deno.env inside this function. It is never
// sent to the browser, never hardcoded and never logged.

import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import {
  ADMIN_EMAIL,
  AppError,
  MAX_BODY_BYTES,
  RATE_MAX_REQUESTS,
  RATE_WINDOW_MS,
  SUPABASE_ANON_KEY,
  SUPABASE_URL,
  corsHeaders,
  errorResponse,
  jsonResponse,
} from './config.ts'
import { runAction } from './actions.ts'
import type { PublishedPost } from './prompt.ts'
import type { AgentInput } from './types.ts'

const ACTIONS = new Set([
  'generate_outline',
  'write_full_blog',
  'fill_seo_fields',
  'regenerate_field',
  'check_my_blog',
])

const ALIASES: Record<string, string> = {
  outline: 'generate_outline',
  full: 'write_full_blog',
  seo: 'fill_seo_fields',
  field: 'regenerate_field',
  check: 'check_my_blog',
}

const buckets = new Map<string, { count: number; resetAt: number }>()

function checkRate(userId: string): void {
  const now = Date.now()
  if (buckets.size > 2000) {
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(key)
    }
  }
  const current = buckets.get(userId)
  if (!current || current.resetAt <= now) {
    buckets.set(userId, { count: 1, resetAt: now + RATE_WINDOW_MS })
    return
  }
  if (current.count >= RATE_MAX_REQUESTS) {
    const seconds = Math.max(1, Math.ceil((current.resetAt - now) / 1000))
    throw new AppError(429, 'RATE_LIMITED', `Bahut zyada AI requests. ${seconds} second baad try karo.`)
  }
  current.count += 1
}

async function readJson(req: Request): Promise<AgentInput> {
  const length = Number(req.headers.get('content-length') || 0)
  if (length > MAX_BODY_BYTES) {
    throw new AppError(413, 'BODY_TOO_LARGE', 'Request bahut bada hai. Chhota blog bhejo.')
  }
  const text = await req.text()
  if (text.length > MAX_BODY_BYTES) {
    throw new AppError(413, 'BODY_TOO_LARGE', 'Request bahut bada hai. Chhota blog bhejo.')
  }
  try {
    const parsed = JSON.parse(text)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object')
    return parsed as AgentInput
  } catch {
    throw new AppError(400, 'BAD_JSON', 'Request ka JSON invalid hai.')
  }
}

async function requireAdmin(supabase: SupabaseClient, email: string): Promise<void> {
  if (email.toLowerCase() !== ADMIN_EMAIL) {
    throw new AppError(403, 'NOT_ADMIN', 'Sirf admin account AI use kar sakta hai.')
  }

  const { data, error } = await supabase.rpc('is_admin')
  if (error) {
    // Older installs may not have public.is_admin yet. The email claim above is
    // still a server-side check against the ADMIN_EMAIL secret/default.
    console.error('[blog-agent] is_admin RPC unavailable', error.message)
    return
  }
  if (data !== true) {
    throw new AppError(403, 'NOT_ADMIN', 'Sirf admin account AI use kar sakta hai.')
  }
}

async function publishedPosts(
  supabase: SupabaseClient,
  currentId: string | null,
): Promise<PublishedPost[]> {
  let result = await supabase
    .from('blogs')
    .select('id,title,slug,category,tags,excerpt,focus_keyword')
    .eq('status', 'published')
    .order('published_at', { ascending: false })

  if (result.error) {
    result = await supabase
      .from('blogs')
      .select('id,title,slug,category,tags,excerpt,focus_keyword')
      .eq('published', true)
      .order('created_at', { ascending: false })
  }

  if (result.error || !Array.isArray(result.data)) return []
  return result.data
    .filter((row: Record<string, unknown>) => !currentId || String(row.id) !== currentId)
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

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(req) })
  if (req.method !== 'POST') return jsonResponse(req, { error: 'Method not allowed', code: 'METHOD' }, 405)

  try {
    if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
      throw new AppError(500, 'MISSING_SUPABASE_ENV', 'Supabase environment variables nahi mile.')
    }

    const authHeader = req.headers.get('Authorization') || ''
    const token = authHeader.replace(/^Bearer\s+/i, '').trim()
    if (!token) throw new AppError(401, 'NOT_SIGNED_IN', 'Pehle admin account se sign in karo.')

    const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: authHeader } },
    })

    const { data: userData, error: userError } = await supabase.auth.getUser(token)
    const user = userData?.user
    if (userError || !user) throw new AppError(401, 'NOT_SIGNED_IN', 'Session expire ho gaya. Dobara sign in karo.')

    checkRate(user.id)
    await requireAdmin(supabase, user.email || '')

    const input = await readJson(req)
    const rawAction = String(input.action || '')
    const action = ALIASES[rawAction] || rawAction
    if (!ACTIONS.has(action)) throw new AppError(400, 'UNKNOWN_ACTION', 'Ye AI action supported nahi hai.')
    input.action = action

    const blog = input.blog && typeof input.blog === 'object' ? input.blog : {}
    const currentId = blog.id ? String(blog.id) : null
    const published = await publishedPosts(supabase, currentId)

    console.log('[blog-agent]', { action, user: user.id.slice(0, 8) })
    const data = await runAction(input, published)
    return jsonResponse(req, data)
  } catch (error) {
    return errorResponse(req, error)
  }
})
