// Groq client with retries, JSON mode and friendly public errors.
//
// The API key is only used in the Authorization header below. It is never
// logged, returned to the browser or written to the database.

import {
  AppError,
  GROQ_API_KEY,
  GROQ_MODEL,
  GROQ_TIMEOUT_MS,
  GROQ_URL,
  requireGroqKey,
} from './config.ts'

export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string }

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function extractJson(text: string): unknown {
  const source = String(text || '').replace(/^\uFEFF/, '').trim()
  const withoutFence = source.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
  for (const candidate of [withoutFence, source]) {
    try {
      return JSON.parse(candidate)
    } catch {
      const start = candidate.indexOf('{')
      const end = candidate.lastIndexOf('}')
      if (start >= 0 && end > start) {
        try {
          return JSON.parse(candidate.slice(start, end + 1))
        } catch {
          // try the next candidate
        }
      }
    }
  }
  throw new Error('AI response was not valid JSON')
}

async function request(
  messages: ChatMessage[],
  maxTokens: number,
  temperature: number,
  jsonMode: boolean,
): Promise<{ ok: true; text: string } | { ok: false; status: number; retryAfter: number; body: string }> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), GROQ_TIMEOUT_MS)
  try {
    const response = await fetch(GROQ_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${GROQ_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: GROQ_MODEL,
        messages,
        temperature,
        top_p: 0.9,
        max_completion_tokens: maxTokens,
        ...(GROQ_MODEL.includes('gpt-oss') ? { reasoning_effort: 'low' } : {}),
        ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
      }),
      signal: controller.signal,
    })

    if (!response.ok) {
      const body = await response.text().catch(() => '')
      const retryAfter = Number(response.headers.get('retry-after') || 0)
      return { ok: false, status: response.status, retryAfter, body: body.slice(0, 800) }
    }

    const payload = await response.json().catch(() => null)
    const content = payload?.choices?.[0]?.message?.content
    if (!content) return { ok: false, status: 502, retryAfter: 0, body: 'Empty AI response' }
    return { ok: true, text: String(content) }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      return { ok: false, status: 504, retryAfter: 0, body: 'Groq request timed out' }
    }
    return { ok: false, status: 502, retryAfter: 0, body: String(error) }
  } finally {
    clearTimeout(timer)
  }
}

async function callGroq(
  messages: ChatMessage[],
  maxTokens: number,
  temperature: number,
  jsonMode: boolean,
): Promise<string> {
  requireGroqKey()
  const delays = [2000, 5000, 9000]
  let lastStatus = 500

  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    const result = await request(messages, maxTokens, temperature, jsonMode)

    if (result.ok) return result.text

    lastStatus = result.status
    console.error('[blog-agent] groq', { status: result.status, attempt, body: result.body.slice(0, 200) })

    if (result.status === 401 || result.status === 403) {
      throw new AppError(500, 'GROQ_AUTH', 'AI service ka access nahi mil raha. GROQ_API_KEY check karo.')
    }
    if (result.status === 400 && jsonMode) {
      // Some models/accounts reject JSON mode. The caller can still validate text.
      const text = await callGroq(messages, maxTokens, temperature, false)
      return text
    }
    if (result.status === 429) {
      if (attempt < delays.length) {
        const wait = Math.min(15000, Math.max(delays[attempt], result.retryAfter * 1000))
        await sleep(wait)
        continue
      }
      throw new AppError(429, 'GROQ_RATE_LIMIT', 'AI rate limit ho gaya. Thodi der baad try karo.')
    }
    if (result.status === 503 || result.status === 502 || result.status === 504) {
      if (attempt < delays.length) {
        await sleep(delays[attempt])
        continue
      }
    }
    if (result.status === 413) {
      throw new AppError(413, 'AI_TOO_LONG', 'Blog bahut lamba hai. Chhota karke dobara try karo.')
    }
    if (result.status >= 500 && attempt < delays.length) {
      await sleep(delays[attempt])
      continue
    }
    break
  }

  throw new AppError(
    502,
    'GROQ_UNAVAILABLE',
    `AI service se jawab nahi mila (${lastStatus}). Thodi der baad try karo.`,
  )
}

async function callGroqJson(
  messages: ChatMessage[],
  maxTokens: number,
  temperature: number,
): Promise<Record<string, unknown>> {
  let working = [...messages]
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const text = await callGroq(working, maxTokens, temperature, true)
    try {
      const parsed = extractJson(text)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('AI JSON was not an object')
      }
      return parsed as Record<string, unknown>
    } catch {
      if (attempt === 1) break
      working = [
        ...messages,
        { role: 'assistant', content: text.slice(0, 3000) },
        {
          role: 'user',
          content: 'That was not a valid JSON object. Return the same answer again as valid JSON only. No markdown fences, no explanation.',
        },
      ]
    }
  }
  throw new AppError(502, 'AI_BAD_JSON', 'AI ne valid JSON nahi diya. Ek baar dobara try karo.')
}

export async function generateJson<T>(options: {
  system: string
  user: string
  validate: (data: Record<string, unknown>) => string[]
  maxTokens?: number
  temperature?: number
}): Promise<{ data: T; warnings: string[] }> {
  const base: ChatMessage[] = [
    { role: 'system', content: options.system },
    { role: 'user', content: options.user },
  ]
  const maxTokens = options.maxTokens || 3500
  const temperature = options.temperature ?? 0.45

  const first = await callGroqJson(base, maxTokens, temperature)
  const firstIssues = options.validate(first)
  if (!firstIssues.length) return { data: first as T, warnings: [] }

  console.error('[blog-agent] validation retry', firstIssues.slice(0, 8))
  const repairMessages: ChatMessage[] = [
    ...base,
    { role: 'assistant', content: JSON.stringify(first).slice(0, 6000) },
    {
      role: 'user',
      content: `Your previous JSON failed these checks:\n- ${firstIssues.join('\n- ')}\n\nFix every check and return the corrected JSON only.`,
    },
  ]

  const second = await callGroqJson(repairMessages, maxTokens, Math.min(temperature, 0.35))
  const secondIssues = options.validate(second)
  return {
    data: second as T,
    warnings: secondIssues.map((issue) => `AI validation: ${issue}`),
  }
}

export async function generatePlainJson<T>(options: {
  system: string
  user: string
  maxTokens?: number
  temperature?: number
}): Promise<T> {
  const messages: ChatMessage[] = [
    { role: 'system', content: options.system },
    { role: 'user', content: options.user },
  ]
  return await callGroqJson(messages, options.maxTokens || 2500, options.temperature ?? 0.4) as T
}
