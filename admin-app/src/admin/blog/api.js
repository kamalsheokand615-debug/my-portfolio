import { supabase } from '../../lib/supabase'

export class AgentError extends Error {
  constructor(message, code = '', status = 0) {
    super(message)
    this.name = 'AgentError'
    this.code = code
    this.status = status
  }
}

async function readErrorBody(error) {
  try {
    const response = error?.context
    if (response && typeof response.json === 'function') {
      const body = await response.json()
      return body && typeof body === 'object' ? body : null
    }
  } catch {
    // The response body is optional; keep the SDK message below.
  }
  return null
}

// Har Edge Function call se pehle FRESH token lo (kabhi cached/purana token use na karo).
// Session na mile ya expire hone wala ho to refreshSession() se ek baar retry karo.
async function freshAccessToken() {
  const { data } = await supabase.auth.getSession()
  let session = data.session
  const token = session?.access_token
  const expiresAt = session?.expires_at
  const stale = !token || (expiresAt && Date.now() >= (Number(expiresAt) - 60) * 1000)
  if (stale) {
    const { data: refreshed, error } = await supabase.auth.refreshSession()
    if (!error && refreshed.session) session = refreshed.session
  }
  return session?.access_token || null
}

// Common helper: blog-agent aur auto-blog dono isse call karein.
// Headers: Authorization: Bearer <access_token> + apikey.
export async function callEdgeFunction(functionName, payload = {}) {
  const url = import.meta.env.VITE_SUPABASE_URL
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

  if (!url || !anonKey) {
    throw new AgentError(
      'Supabase settings (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY) Vercel mein set nahi hain.',
      'MISSING_SUPABASE_ENV',
      0,
    )
  }

  const token = await freshAccessToken()
  if (!token) {
    throw new AgentError(
      'Sign in ka token nahi mila. Pehle admin account se sign in karo.',
      'TOKEN_MISSING',
      401,
    )
  }

  let response
  try {
    response = await fetch(`${url.replace(/\/+$/, '')}/functions/v1/${functionName}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: anonKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    })
  } catch (error) {
    throw new AgentError(
      'Network error: Edge Function tak pahuch nahi hua. Internet connection check karke Retry dabao.',
      'NETWORK_ERROR',
      0,
    )
  }

  let body = null
  try {
    body = await response.json()
  } catch {
    // Body optional ho sakti hai.
  }

  if (!response.ok) {
    const code = body?.code || ''
    const status = response.status
    let message
    if (status === 401) {
      if (code === 'TOKEN_MISSING') message = 'Token missing. Pehle admin se sign in karo.'
      else if (code === 'TOKEN_EXPIRED' || code === 'NOT_SIGNED_IN')
        message = 'Session expire ho gaya. Page refresh karke dobara sign in karo.'
      else message = 'Session expire ho gaya. Dobara sign in karo.'
    } else if (status === 403) {
      message = body?.error || 'Sirf admin account ye action kar sakta hai.'
    } else {
      message = body?.error || `Edge Function error (HTTP ${status})`
    }
    throw new AgentError(message, code || (status === 403 ? 'NOT_ADMIN' : 'FUNCTION_ERROR'), status)
  }

  if (body?.error) throw new AgentError(body.error, body.code || '', 0)
  if (!body) throw new AgentError(`${functionName} se khaali response aaya. Dobara try karo.`, 'EMPTY_RESPONSE', 0)
  return body
}

export async function callAgent(payload) {
  return callEdgeFunction('blog-agent', payload)
}

export async function callAutoBlog(payload = { trigger: 'manual' }) {
  return callEdgeFunction('auto-blog', payload)
}

// Blogger Agent ka alag caller: har call se fresh token, 401 par ek baar
// refreshSession + retry, aur exact server error (generic "session expired" nahi).
async function readJson(response) {
  try {
    return await response.json()
  } catch {
    return null
  }
}

async function sendBloggerAgent(url, anonKey, token, payload) {
  return fetch(`${url.replace(/\/+$/, '')}/functions/v1/blogger-agent`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      apikey: anonKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  })
}

async function getBloggerAccessToken(allowRefresh) {
  const { data } = await supabase.auth.getSession()
  let session = data.session
  const expiresAt = session?.expires_at
  const stale = !session?.access_token || (expiresAt && Date.now() >= (Number(expiresAt) - 60) * 1000)
  if (stale && allowRefresh) {
    const { data: refreshed, error } = await supabase.auth.refreshSession()
    if (!error && refreshed.session) session = refreshed.session
  }
  return session?.access_token || null
}

async function refreshBloggerSession() {
  const { data, error } = await supabase.auth.refreshSession()
  if (error) return null
  return data.session || null
}

export async function callBloggerAgent(payload = { trigger: 'manual' }) {
  const url = import.meta.env.VITE_SUPABASE_URL
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

  if (!url || !anonKey) {
    throw new AgentError(
      'Supabase settings (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY) Vercel mein set nahi hain.',
      'MISSING_SUPABASE_ENV',
      0,
    )
  }

  let token = await getBloggerAccessToken(true)
  if (!token) {
    throw new AgentError('Dobara login karo.', 'TOKEN_MISSING', 401)
  }

  let response
  try {
    response = await sendBloggerAgent(url, anonKey, token, payload)
  } catch {
    throw new AgentError(
      'Network error: Edge Function tak pahuch nahi hua. Internet connection check karke Retry dabao.',
      'NETWORK_ERROR',
      0,
    )
  }

  let body = await readJson(response)

  if (response.status === 401) {
    const refreshed = await refreshBloggerSession()
    if (refreshed?.access_token) {
      try {
        response = await sendBloggerAgent(url, anonKey, refreshed.access_token, payload)
        body = await readJson(response)
      } catch {
        throw new AgentError(
          'Network error: Edge Function tak pahuch nahi hua. Internet connection check karke Retry dabao.',
          'NETWORK_ERROR',
          0,
        )
      }
    }
  }

  if (!response.ok) {
    const code = body?.code || ''
    if (response.status === 401) {
      const detail = body?.error
      throw new AgentError(
        detail ? `${detail} Dobara login karo.` : 'Dobara login karo.',
        code || 'NOT_SIGNED_IN',
        401,
      )
    }
    throw new AgentError(
      body?.error || `Edge Function error (HTTP ${response.status})`,
      code || (response.status === 403 ? 'NOT_ADMIN' : 'FUNCTION_ERROR'),
      response.status,
    )
  }

  if (body?.error) throw new AgentError(body.error, body.code || '', 0)
  if (!body) throw new AgentError('blogger-agent se khaali response aaya. Dobara try karo.', 'EMPTY_RESPONSE', 0)
  return body
}

export function agentErrorHelp(error) {
  const message = typeof error === 'string' ? error : error?.message || ''
  const code = typeof error === 'string' ? '' : error?.code || ''
  const status = typeof error === 'string' ? 0 : error?.status || 0

  if (code === 'MISSING_SUPABASE_ENV') {
    return message
  }
  if (code === 'TOKEN_MISSING') {
    return 'Token missing. Pehle admin account se sign in karo.'
  }
  if (code === 'TOKEN_EXPIRED' || code === 'NOT_SIGNED_IN') {
    return 'Session expire ho gaya. Page refresh karke dobara sign in karo.'
  }
  if (code === 'MISSING_GROQ_KEY') {
    return 'GROQ_API_KEY Supabase secret mein set nahi hai. Dashboard → Edge Functions → Secrets mein add karo.'
  }
  if (code === 'GROQ_AUTH') {
    return 'Groq key galat ya expired lag rahi hai. Supabase secret mein GROQ_API_KEY dobara save karo.'
  }
  if (code === 'GROQ_RATE_LIMIT' || code === 'RATE_LIMITED' || status === 429) {
    return 'AI rate limit ho gaya. Thodi der (1–2 minute) baad try karo.'
  }
  if (code === 'AI_BAD_JSON') {
    return 'AI ka jawab valid JSON nahi tha. Ek baar Retry karo.'
  }
  if (code === 'NOT_ADMIN' || status === 403) {
    return 'Sirf admin account Auto Blog chala sakta hai. Admin email se sign in karo.'
  }
  if (code === 'MISSING_OUTLINE' || code === 'OUTLINE_NOT_APPROVED') {
    return 'Pehle outline generate karo, review karo aur Approve dabao. Uske baad full blog likho.'
  }
  if (code === 'MISSING_CONTENT') {
    return 'Pehle blog content likho ya Write Full Blog se generate karo.'
  }
  if (code === 'UNKNOWN_ACTION' || code === 'UNKNOWN_FIELD') {
    return 'Admin panel purana build ho sakta hai. Page refresh karo; phir bhi error aaye to admin rebuild karo.'
  }
  if (code === 'AUTO_BLOG_SCHEMA_MISSING' || code === 'AUTO_BLOG_SETTINGS_MISSING' || code === 'AUTO_BLOG_CONFIG_MISSING') {
    return 'Auto Blog tables missing hain. Supabase SQL Editor me `supabase/auto-blog-schema.sql` run karo.'
  }
  if (code === 'BAD_CRON_SECRET') {
    return 'Cron secret match nahi hua. `supabase/auto-blog-schema.sql` dobara run karo (ya auto_blog_config check karo).'
  }
  if (code === 'KEYWORD_ALREADY_USED') {
    return message
  }
  if (code === 'AUTO_BLOG_FAILED') {
    return `Auto Blog run fail hua: ${message}`
  }
  if (code === 'NETWORK_ERROR') {
    return message
  }
  if (code === 'FUNCTION_ERROR') {
    return `Server error: ${message}`
  }
  if (/not found|404/i.test(message) || status === 404) {
    return 'blog-agent Edge Function deploy nahi hai. Terminal mein `supabase functions deploy blog-agent` chalao.'
  }
  if (/failed to send|network|fetch/i.test(message)) {
    return 'Network problem lag rahi hai. Internet check karke Retry karo.'
  }
  return message || 'AI request fail ho gayi. Thodi der baad Retry karo.'
}
