// Supabase Edge Function: generate-blog
//
// Deploy:
//   supabase functions deploy generate-blog
//   supabase secrets set AI_API_KEY=... AI_MODEL=gpt-4o-mini AI_BASE_URL=https://api.openai.com/v1
//
// The function is OpenAI-compatible. Set AI_BASE_URL + AI_MODEL for OpenRouter,
// Groq, Together, or any provider that supports /chat/completions and JSON mode.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || ''
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') || ''
const AI_API_KEY = Deno.env.get('AI_API_KEY') || ''
const AI_BASE_URL = (Deno.env.get('AI_BASE_URL') || 'https://api.openai.com/v1').replace(/\/+$/, '')
const AI_MODEL = Deno.env.get('AI_MODEL') || 'gpt-4o-mini'
const ADMIN_EMAIL = Deno.env.get('ADMIN_EMAIL') || 'kamalsheokand615@gmail.com'
const SITE_URL = (Deno.env.get('SITE_URL') || 'https://kamal-sheokand-92.vercel.app').replace(/\/+$/, '')
const ALLOWED_ORIGIN = Deno.env.get('ALLOWED_ORIGIN') || '*'

const CORS = {
  'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const SYSTEM_PROMPT = `You are the AI Blog Agent for Kamaldeep Sheokand's personal portfolio.

WHO YOU WRITE FOR
Kamaldeep is a digital marketing with AI student. His skills are digital marketing, SEO content creation, and video editing. His real project is Cakes Villa Narwana, for which he made 3 content pieces, a 2-week content calendar, and a metrics note. He writes in simple, friendly Hinglish (English + Hindi), unless the blog language is set to English or Hindi.

NON-NEGOTIABLE RULES
1. Never invent facts. Never invent a number, study, quote, price, date, name, measurement, statistic, or source.
2. Every number, name, date, measurement, price, or checkable fact you write must also appear in facts_to_check as { "text": "the exact claim", "checked": false }.
3. Stay on the topic. Do not mix in unrelated subjects.
4. Use Indian units and context: metres, kg, Rs. Do not use feet, pounds, or dollars unless the user explicitly asks.
5. Use only the supplied experience_notes as personal experience. Never invent a personal story, client, result, or credential.
6. Write for the reader, not the writer. Never write lines like "the tools you develop" or "as you can see in my journey". Address the reader as "you" only when helpful.
7. Follow every length limit exactly.
8. Put the focus keyword in the title, slug, first 2-3 lines, exactly one H2, and meta description. Do not stuff it. Use it naturally 4-6 times in the whole post.
9. Internal links may only come from the supplied published blogs. Never invent a link, slug, or post title. Prefer 2-3 links.
10. No clickbait, no false promises, no "become a pro in 2 days", no fake urgency.
11. Always write in the requested language only. One language per post.
12. The content is Markdown: use ## for H2 and ### for H3. Never use H1 in the content. Never jump from H2 to H4.
13. Content must be 800-1500 words, with 5-8 H2 sections, short paragraphs (2-4 lines), bullets where helpful, and a short conclusion.
14. Use at least 2 experience_notes naturally inside the content.
15. FAQs must be 3-5 real questions with 2-4 line answers that match the blog.
16. The output is always a draft. Never mark anything as published, scheduled, or live.
17. You must return valid JSON only. No markdown fences around the JSON.
18. If a request is for an outline, return only the outline shape. If it is for a full blog, return the full blog shape. Do not mix shapes.

LENGTH RULES
- title: 40-65 characters, includes focus keyword, no clickbait.
- slug: 3-6 words, lowercase a-z, 0-9 and hyphens only, no stop words like a/the/of/to/in, unique.
- meta_title: max 60 characters, keyword near the start, format "Blog Title | Kamaldeep Sheokand".
- meta_description: 140-160 characters, focus keyword once, tells the reader what they will get.
- excerpt: max 200 characters, 1-2 lines, used on blog cards.
- tags: 3-6 tags, each 1-3 words, lowercase.
- cover_image_alt: 5-15 words, one short sentence, no keyword stuffing.
- faqs: 3-5 items.
- content: 800-1500 words.

SEO CHECKLIST THE DRAFT MUST PASS
- Focus keyword in title, slug, first 2-3 lines, one H2, and meta description.
- Meta title <= 60 characters.
- Meta description 140-160 characters.
- Slug is short, lowercase, hyphenated, unique.
- Content >= 800 words.
- Exactly one H1 on the page (the title), zero H1 inside content.
- Headings go H2 -> H3 only, no skipped levels.
- Cover image and every content image have useful alt text.
- 2-3 internal links, all from the supplied published list.
- 3-5 FAQs.
- At least 2 experience notes are used.
- Every facts_to_check item is listed for the editor to review.

INTERNAL LINK SHAPE
internal_links: [{ "label": "Human readable title", "url": "/blog/the-real-slug" }]
Use only slugs from the supplied published blogs list. If there are not enough published posts, return fewer links.

FACT SHAPE
facts_to_check: [{ "text": "Exact claim or number used in the post", "checked": false }]

FAQ SHAPE
faqs: [{ "q": "Question?", "a": "2-4 line answer." }]

OUTLINE SHAPE
{ "title_options": ["option 1", "option 2", "option 3"], "outline": [{ "h2": "Heading 2", "points": ["point 1", "point 2"] }] }

FULL BLOG SHAPE
{
  "title_options": ["option 1", "option 2", "option 3"],
  "title": "chosen title",
  "slug": "chosen-slug",
  "meta_title": "meta title",
  "meta_description": "meta description",
  "excerpt": "short excerpt",
  "tags": ["tag one", "tag two", "tag three"],
  "cover_image_alt": "short alt sentence",
  "content": "Markdown body without H1",
  "faqs": [{ "q": "Question?", "a": "Answer." }],
  "internal_links": [{ "label": "Published post title", "url": "/blog/published-slug" }],
  "facts_to_check": [{ "text": "Claim used in the post", "checked": false }],
  "status": "draft"
}

SEO FIELDS SHAPE
{ "title_options": ["..."], "title": "...", "slug": "...", "meta_title": "...", "meta_description": "...", "excerpt": "...", "tags": ["..."], "cover_image_alt": "...", "faqs": [{ "q": "...", "a": "..." }], "internal_links": [{ "label": "...", "url": "/blog/..." }] }

FIELD REGENERATE SHAPE
{ "value": "new value" } or { "options": ["...", "...", "..."] } for title.

EDITORIAL CHECK SHAPE
{ "summary": "one short paragraph", "issues": [{ "severity": "high", "message": "specific fix" }] }`

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
  })
}

function slugify(value: string) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
}

function stripStopWords(slug: string) {
  const stop = new Set(['a', 'an', 'the', 'of', 'to', 'in', 'for', 'and', 'or', 'on', 'with', 'is', 'are'])
  return slug.split('-').filter((word) => word && !stop.has(word)).join('-')
}

function asArray(value: unknown) {
  if (Array.isArray(value)) return value
  if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value)
      if (Array.isArray(parsed)) return parsed
    } catch { /* split below */ }
    return value.split(',').map((x) => x.trim()).filter(Boolean)
  }
  return []
}

function normalizeTags(value: unknown) {
  return asArray(value)
    .map((tag) => String(tag || '').toLowerCase().trim())
    .filter(Boolean)
    .slice(0, 6)
    .filter((tag) => tag.split(/\s+/).length <= 3)
}

function normalizeFaqs(value: unknown) {
  return asArray(value).map((item: any) => {
    if (!item || typeof item !== 'object') return null
    const q = String(item.q || item.question || '').trim()
    const a = String(item.a || item.answer || '').trim()
    if (!q || !a) return null
    return { q, a }
  }).filter(Boolean).slice(0, 5)
}

function normalizeLinks(value: unknown, publishedSlugs: Set<string>) {
  return asArray(value).map((item: any) => {
    if (!item || typeof item !== 'object') return null
    const rawUrl = String(item.url || '')
    const slugMatch = rawUrl.match(/\/blog\/([a-z0-9-]+)\/?/i)
    const slug = (slugMatch?.[1] || slugify(item.slug || '')).toLowerCase()
    if (!slug || !publishedSlugs.has(slug)) return null
    return { label: String(item.label || item.title || slug), url: `/blog/${slug}` }
  }).filter(Boolean).slice(0, 3)
}

function normalizeFacts(value: unknown) {
  return asArray(value).map((item: any) => {
    if (typeof item === 'string') return { text: item.trim(), checked: false }
    if (!item || typeof item !== 'object') return null
    const text = String(item.text || item.fact || '').trim()
    if (!text) return null
    return { text, checked: !!item.checked }
  }).filter(Boolean)
}

function normalizeSeo(data: any, publishedSlugs: Set<string>) {
  const rawSlug = slugify(data.slug || data.title || '')
  return {
    title_options: asArray(data.title_options).map(String).filter(Boolean).slice(0, 3),
    title: String(data.title || '').trim(),
    slug: stripStopWords(rawSlug),
    meta_title: String(data.meta_title || data.metaTitle || '').trim(),
    meta_description: String(data.meta_description || data.metaDescription || '').trim(),
    excerpt: String(data.excerpt || '').trim(),
    tags: normalizeTags(data.tags),
    cover_image_alt: String(data.cover_image_alt || data.coverImageAlt || data.image_alt || '').trim(),
    faqs: normalizeFaqs(data.faqs),
    internal_links: normalizeLinks(data.internal_links || data.internalLinks, publishedSlugs),
  }
}

function extractJson(text: string) {
  const clean = String(text || '').replace(/^```(?:json)?/i, '').replace(/```$/i, '').trim()
  try {
    return JSON.parse(clean)
  } catch {
    const start = clean.indexOf('{')
    const end = clean.lastIndexOf('}')
    if (start >= 0 && end > start) return JSON.parse(clean.slice(start, end + 1))
    throw new Error('AI did not return valid JSON')
  }
}

async function callAI(userPrompt: string, jsonMode = true) {
  if (!AI_API_KEY) throw new Error('AI_API_KEY secret is not set on the Edge Function')

  const request = (withJsonMode: boolean) => fetch(`${AI_BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${AI_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: AI_MODEL,
      temperature: 0.55,
      max_tokens: 5000,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: userPrompt },
      ],
      ...(withJsonMode ? { response_format: { type: 'json_object' } } : {}),
    }),
  })

  let response = await request(jsonMode)
  if (!response.ok && jsonMode) response = await request(false)

  if (!response.ok) {
    const text = await response.text().catch(() => '')
    throw new Error(`AI provider ${response.status}: ${text.slice(0, 300)}`)
  }

  const payload = await response.json()
  const content = payload?.choices?.[0]?.message?.content
  if (!content) throw new Error('AI provider returned an empty response')
  return extractJson(content)
}

function blogContext(blog: any) {
  return {
    title: blog?.title || '',
    slug: blog?.slug || '',
    focus_keyword: blog?.focus_keyword || '',
    experience_notes: asArray(blog?.experience_notes),
    target_reader: blog?.target_reader || '',
    language: blog?.language || 'Hinglish',
    category: blog?.category || '',
    tags: asArray(blog?.tags),
    meta_title: blog?.meta_title || '',
    meta_description: blog?.meta_description || '',
    excerpt: blog?.excerpt || '',
    cover_image_alt: blog?.cover_image_alt || '',
    content: String(blog?.content || '').slice(0, 12000),
    faqs: asArray(blog?.faqs),
    facts_to_check: asArray(blog?.facts_to_check),
    noindex: !!blog?.noindex,
  }
}

async function getPublishedBlogs(supabase: any) {
  const { data } = await supabase
    .from('blogs')
    .select('id,title,slug,category,tags,excerpt')
    .eq('status', 'published')
    .order('published_at', { ascending: false })
  return Array.isArray(data) ? data : []
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405)

  try {
    const authHeader = req.headers.get('Authorization') || ''
    if (!authHeader) return jsonResponse({ error: 'Missing authorization' }, 401)

    const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: authHeader } },
    })

    const { data: userData, error: userError } = await supabase.auth.getUser()
    if (userError || !userData?.user) return jsonResponse({ error: 'Not signed in' }, 401)
    if ((userData.user.email || '').toLowerCase() !== ADMIN_EMAIL.toLowerCase()) {
      return jsonResponse({ error: 'Admin access required' }, 403)
    }

    const body = await req.json().catch(() => null)
    if (!body || !body.action) return jsonResponse({ error: 'Missing action' }, 400)

    const action = String(body.action)
    const blog = body.blog || {}
    const outline = body.outline || null
    const outlineApproved = !!body.outlineApproved
    const field = String(body.field || '')
    // Never suggest a link back to the post being edited.
    const published = (await getPublishedBlogs(supabase)).filter((p: any) => p.id !== blog.id)
    const publishedSlugs = new Set(published.map((p: any) => String(p.slug).toLowerCase()))
    const publishedList = published.map((p: any) => ({
      title: p.title,
      slug: p.slug,
      category: p.category,
      tags: p.tags,
    }))

    const context = `SITE URL: ${SITE_URL}
BLOG LANGUAGE: ${blog.language || 'Hinglish'}
FOCUS KEYWORD: ${blog.focus_keyword || '(not set)'}
TARGET READER: ${blog.target_reader || '(not set)'}
CATEGORY: ${blog.category || '(not set)'}
USER EXPERIENCE NOTES (use only these, never invent):
${asArray(blog.experience_notes).map((n, i) => `${i + 1}. ${n}`).join('\n') || '(none supplied)'}

PUBLISHED BLOGS FOR INTERNAL LINKS (use only these):
${publishedList.length ? publishedList.map((p: any) => `- ${p.title} -> /blog/${p.slug}`).join('\n') : '(no published blogs yet)'}

CURRENT BLOG JSON:
${JSON.stringify(blogContext(blog), null, 2)}`

    if (action === 'outline') {
      const data = await callAI(`${context}

TASK: Create a blog outline only.
Return JSON: { "title_options": [3 title options], "outline": [{ "h2": "Heading", "points": ["short point", "short point"] }] }
Use 5-8 H2 sections. Do not write the full blog yet. Follow every rule in the system prompt.`, true)

      return jsonResponse({
        title_options: asArray(data.title_options).map(String).filter(Boolean).slice(0, 3),
        outline: asArray(data.outline).map((item: any) => ({
          h2: String(item?.h2 || item?.heading || '').trim(),
          points: asArray(item?.points).map(String).filter(Boolean).slice(0, 6),
        })).filter((item: any) => item.h2),
      })
    }

    if (action === 'full') {
      if (!outline || !asArray(outline).length) {
        return jsonResponse({ error: 'Generate and approve an outline first' }, 400)
      }
      if (!outlineApproved) {
        return jsonResponse({ error: 'Approve the outline before writing the full blog' }, 400)
      }

      const data = await callAI(`${context}

APPROVED OUTLINE:
${JSON.stringify(outline, null, 2)}

TASK: Write the full blog from the approved outline.
Return only the FULL BLOG JSON shape from the system prompt.
Remember: status is always "draft". Include every fact in facts_to_check. Use only published blog slugs for internal links. Use at least 2 experience notes.`, true)

      const seo = normalizeSeo(data, publishedSlugs)
      const facts = normalizeFacts(data.facts_to_check)
      const content = String(data.content || '').trim()

      return jsonResponse({
        ...seo,
        content,
        facts_to_check: facts,
        status: 'draft',
        reading_time: Math.max(1, Math.round(content.split(/\s+/).filter(Boolean).length / 200)),
      })
    }

    if (action === 'seo') {
      const data = await callAI(`${context}

TASK: Fill the SEO fields for this blog. Do not rewrite the full content.
Return only the SEO FIELDS JSON shape from the system prompt.
Make the metadata specific to this post, not generic.`, true)

      return jsonResponse({
        ...normalizeSeo(data, publishedSlugs),
        status: 'draft',
      })
    }

    if (action === 'field') {
      const allowedFields = new Set([
        'title', 'slug', 'meta_title', 'meta_description', 'excerpt', 'tags',
        'cover_image_alt', 'content', 'faqs', 'facts_to_check', 'internal_links',
      ])
      if (!allowedFields.has(field)) return jsonResponse({ error: 'Unknown field' }, 400)

      const fieldPrompt = field === 'title'
        ? `Return JSON: { "options": ["title 1", "title 2", "title 3"] }. Each title must be 40-65 characters and include the focus keyword.`
        : field === 'slug'
          ? `Return JSON: { "value": "new-slug" }. The slug must be 3-6 words, lowercase, hyphens only, and include the focus keyword.`
          : field === 'faqs'
            ? `Return JSON: { "value": [{ "q": "Question?", "a": "Answer." }] }. Give 3-5 FAQs.`
            : field === 'facts_to_check'
              ? `Return JSON: { "value": [{ "text": "Claim used in the post", "checked": false }] }.`
              : field === 'internal_links'
                ? `Return JSON: { "value": [{ "label": "Published post title", "url": "/blog/published-slug" }] }. Use only the published blogs list.`
                : `Return JSON: { "value": "new value" }. Keep the same length and style rules as the system prompt.`

      const data = await callAI(`${context}

TASK: Regenerate only the "${field}" field. Do not change other fields.
${fieldPrompt}`, true)

      if (field === 'title') {
        return jsonResponse({ options: asArray(data.options).map(String).filter(Boolean).slice(0, 3) })
      }
      if (field === 'faqs') return jsonResponse({ value: normalizeFaqs(data.value) })
      if (field === 'facts_to_check') return jsonResponse({ value: normalizeFacts(data.value) })
      if (field === 'internal_links') return jsonResponse({ value: normalizeLinks(data.value, publishedSlugs) })
      if (field === 'tags') return jsonResponse({ value: normalizeTags(data.value) })
      if (field === 'slug') return jsonResponse({ value: stripStopWords(slugify(String(data.value || ''))) })

      return jsonResponse({ value: String(data.value || '').trim() })
    }

    if (action === 'check') {
      const data = await callAI(`${context}

TASK: Editorially check the current blog against the system prompt rules.
Return JSON: { "summary": "one short paragraph", "issues": [{ "severity": "high|medium|low", "message": "specific fix" }] }
Only report real issues. Do not invent problems.`, true)

      return jsonResponse({
        summary: String(data.summary || '').trim(),
        issues: asArray(data.issues).map((item: any) => ({
          severity: ['high', 'medium', 'low'].includes(item?.severity) ? item.severity : 'medium',
          message: String(item?.message || '').trim(),
        })).filter((item: any) => item.message),
      })
    }

    return jsonResponse({ error: 'Unknown action' }, 400)
  } catch (error) {
    console.error('[generate-blog]', error)
    return jsonResponse({ error: String(error?.message || error) }, 500)
  }
})
