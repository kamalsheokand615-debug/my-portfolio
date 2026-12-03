import { supabase } from '../../lib/supabase'

export async function callAgent(payload) {
  const { data, error } = await supabase.functions.invoke('generate-blog', { body: payload })
  if (error) {
    let message = error.message || 'AI request failed'
    try {
      const body = await error.context?.json?.()
      if (body?.error) message = body.error
    } catch { /* keep the default message */ }
    throw new Error(message)
  }
  if (data?.error) throw new Error(data.error)
  if (!data) throw new Error('The AI function returned an empty response')
  return data
}

export function agentErrorHelp(message) {
  if (/not found|404/i.test(message)) {
    return 'Deploy the generate-blog Edge Function first: supabase functions deploy generate-blog'
  }
  if (/AI_API_KEY/i.test(message)) {
    return 'Add the AI secret: supabase secrets set AI_API_KEY=...'
  }
  if (/Admin access|403/i.test(message)) {
    return 'Sign in with the admin account, then try again.'
  }
  return message
}
