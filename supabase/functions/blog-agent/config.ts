// Shared configuration and HTTP helpers for the blog-agent Edge Function.
//
// Secrets are read from Deno.env only. Nothing here is imported by the
// browser, so GROQ_API_KEY never leaves the Supabase function runtime.

export const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || ''
export const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') || ''
// Only used by the auto-blog scheduler (cron claims + writes). Never sent to the browser.
export const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''

export const GROQ_API_KEY = Deno.env.get('GROQ_API_KEY') || ''
export const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions'

// Groq's current best production text model (console.groq.com/docs/models).
// Change this ONE constant when you want a different model.
export const GROQ_MODEL = 'openai/gpt-oss-120b'

export const ADMIN_EMAIL = (Deno.env.get('ADMIN_EMAIL') || 'kamalsheokand615@gmail.com').toLowerCase()
export const AUTHOR_NAME = Deno.env.get('BLOG_AUTHOR') || 'Kamaldeep Sheokand'
export const SITE_URL = (Deno.env.get('SITE_URL') || 'https://kamal-sheokand-92.vercel.app').replace(/\/+$/, '')

const DEFAULT_ORIGINS = [
  'https://kamal-sheokand-92.vercel.app',
  'http://localhost:5173',
  'http://localhost:8000',
]
export const ALLOWED_ORIGINS = (Deno.env.get('ALLOWED_ORIGINS') || Deno.env.get('ALLOWED_ORIGIN') || DEFAULT_ORIGINS.join(','))
  .split(',')
  .map((origin) => origin.trim().replace(/\/+$/, ''))
  .filter(Boolean)

export const RATE_WINDOW_MS = 60_000
export const RATE_MAX_REQUESTS = 12
export const MAX_BODY_BYTES = 200_000
export const GROQ_TIMEOUT_MS = 40_000

export class AppError extends Error {
  status: number
  code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'AppError'
    this.status = status
    this.code = code
  }
}

export function resolveOrigin(req: Request): string {
  const origin = (req.headers.get('Origin') || '').replace(/\/+$/, '')
  if (origin && (ALLOWED_ORIGINS.includes('*') || ALLOWED_ORIGINS.includes(origin))) return origin
  return ALLOWED_ORIGINS.find((item) => item !== '*') || '*'
}

export function corsHeaders(req: Request): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': resolveOrigin(req),
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  }
}

export function jsonResponse(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders(req),
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  })
}

export function errorResponse(req: Request, error: unknown): Response {
  if (error instanceof AppError) {
    return jsonResponse(req, { error: error.message, code: error.code, reason: error.code }, error.status)
  }
  console.error('[blog-agent] unexpected', error)
  return jsonResponse(req, {
    error: 'Kuch galat ho gaya. Thodi der baad try karo.',
    code: 'INTERNAL',
  }, 500)
}

export function requireGroqKey(): void {
  if (!GROQ_API_KEY) {
    throw new AppError(500, 'MISSING_GROQ_KEY', 'GROQ_API_KEY secret set nahi hai. Supabase secrets mein add karo.')
  }
}
