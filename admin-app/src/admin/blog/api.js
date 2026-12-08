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

export async function callAgent(payload) {
  const { data, error } = await supabase.functions.invoke('blog-agent', { body: payload })

  if (error) {
    const body = await readErrorBody(error)
    throw new AgentError(
      body?.error || error.message || 'AI request failed',
      body?.code || '',
      Number(error?.context?.status || 0),
    )
  }
  if (data?.error) throw new AgentError(data.error, data.code || '', 0)
  if (!data) throw new AgentError('AI se khaali response aaya. Dobara try karo.', 'EMPTY_RESPONSE')
  return data
}

export async function callAutoBlog(payload = { trigger: 'manual' }) {
  const { data, error } = await supabase.functions.invoke('auto-blog', { body: payload })

  if (error) {
    const body = await readErrorBody(error)
    throw new AgentError(
      body?.error || error.message || 'Auto Blog request failed',
      body?.code || '',
      Number(error?.context?.status || 0),
    )
  }
  if (data?.error) throw new AgentError(data.error, data.code || '', 0)
  if (!data) throw new AgentError('Auto Blog se khaali response aaya.', 'EMPTY_RESPONSE')
  return data
}

export function agentErrorHelp(error) {
  const message = typeof error === 'string' ? error : error?.message || ''
  const code = typeof error === 'string' ? '' : error?.code || ''
  const status = typeof error === 'string' ? 0 : error?.status || 0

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
    return 'Sirf admin account AI use kar sakta hai. Admin email se sign in karo.'
  }
  if (code === 'NOT_SIGNED_IN' || status === 401) {
    return 'Session expire ho gaya. Page refresh karke dobara sign in karo.'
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
  if (/not found|404/i.test(message) || status === 404) {
    return 'blog-agent Edge Function deploy nahi hai. Terminal mein `supabase functions deploy blog-agent` chalao.'
  }
  if (/failed to send|network|fetch/i.test(message)) {
    return 'Network problem lag rahi hai. Internet check karke Retry karo.'
  }
  return message || 'AI request fail ho gayi. Thodi der baad Retry karo.'
}
