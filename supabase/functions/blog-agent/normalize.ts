// Normalisation helpers. These keep AI output predictable before it reaches
// the editor, and they also power the server-side validation/checklist.

import type { OutlineSection, PublishedPost } from './prompt.ts'

export const STOP_WORDS = new Set([
  'a', 'an', 'the', 'of', 'to', 'in', 'for', 'and', 'or', 'on', 'with', 'is', 'are', 'at', 'by', 'from',
])

export function clean(value: unknown, max = 5000): string {
  return String(value ?? '').trim().slice(0, max)
}

export function asArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value)
      if (Array.isArray(parsed)) return parsed
    } catch {
      return value.split(',').map((item) => item.trim()).filter(Boolean)
    }
  }
  return []
}

export function uniqueStrings(values: unknown[], limit = 50): string[] {
  const seen = new Set<string>()
  const output: string[] = []
  for (const value of values) {
    const text = clean(value, 500)
    const key = text.toLowerCase()
    if (!text || seen.has(key)) continue
    seen.add(key)
    output.push(text)
    if (output.length >= limit) break
  }
  return output
}

export function wordCount(value: unknown): number {
  return String(value || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~\-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean).length
}

export function h2Headings(value: unknown): string[] {
  return String(value || '')
    .split(/\r?\n/)
    .map((line) => line.match(/^##\s+(.+)$/))
    .filter((match): match is RegExpMatchArray => Boolean(match))
    .map((match) => match[1].trim())
}

export function h1Count(value: unknown): number {
  return String(value || '')
    .split(/\r?\n/)
    .filter((line) => /^#\s+/.test(line)).length
}

export function countOccurrences(haystack: unknown, needle: unknown): number {
  const text = String(haystack || '').toLowerCase()
  const term = String(needle || '').toLowerCase().trim()
  if (!term) return 0
  let count = 0
  let index = text.indexOf(term)
  while (index !== -1) {
    count += 1
    index = text.indexOf(term, index + term.length)
  }
  return count
}

export function firstLines(value: unknown, count = 3): string {
  return String(value || '')
    .split(/\r?\n/)
    .map((line) => line.replace(/^[#>*_\-\s]+/, '').trim())
    .filter(Boolean)
    .slice(0, count)
    .join(' ')
}

export function slugify(value: unknown): string {
  return clean(value, 300)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
}

export function stripStopWords(slug: unknown): string {
  return slugify(slug)
    .split('-')
    .filter((word) => word && !STOP_WORDS.has(word))
    .join('-')
}

export function slugWords(value: unknown): number {
  const slug = slugify(value)
  return slug ? slug.split('-').filter(Boolean).length : 0
}

export function normalizeTags(value: unknown): string[] {
  return uniqueStrings(asArray(value).map((tag) => clean(tag, 60).toLowerCase()), 12)
    .filter((tag) => tag.split(/\s+/).length <= 3)
    .slice(0, 6)
}

export function normalizeFaqs(value: unknown): { q: string; a: string }[] {
  return asArray(value).map((item) => {
    if (!item || typeof item !== 'object') return null
    const row = item as Record<string, unknown>
    const q = clean(row.q ?? row.question, 300)
    const a = clean(row.a ?? row.answer, 1200)
    if (!q || !a) return null
    return { q, a }
  }).filter(Boolean).slice(0, 5) as { q: string; a: string }[]
}

export function normalizeLinks(value: unknown, published: PublishedPost[]): { label: string; url: string }[] {
  const slugs = new Set(published.map((post) => String(post.slug || '').toLowerCase()).filter(Boolean))
  return asArray(value).map((item) => {
    if (!item || typeof item !== 'object') return null
    const row = item as Record<string, unknown>
    const rawUrl = clean(row.url, 500)
    const match = rawUrl.match(/\/blog\/([a-z0-9-]+)\/?/i)
    const slug = (match?.[1] || slugify(row.slug)).toLowerCase()
    if (!slug || !slugs.has(slug)) return null
    return { label: clean(row.label ?? row.title, 200) || slug, url: `/blog/${slug}` }
  }).filter(Boolean).slice(0, 3) as { label: string; url: string }[]
}

export function normalizeFacts(
  value: unknown,
  limit = 40,
  preserveChecked = false,
): { text: string; checked: boolean }[] {
  return asArray(value).map((item) => {
    if (typeof item === 'string') return { text: clean(item, 400), checked: false }
    if (!item || typeof item !== 'object') return null
    const row = item as Record<string, unknown>
    const text = clean(row.text ?? row.fact, 400)
    if (!text) return null
    return { text, checked: preserveChecked ? row.checked === true : false }
  }).filter(Boolean).slice(0, limit) as { text: string; checked: boolean }[]
}

export function normalizeOutline(value: unknown): OutlineSection[] {
  return asArray(value).map((item) => {
    if (!item || typeof item !== 'object') return null
    const row = item as Record<string, unknown>
    const h2 = clean(row.h2 ?? row.heading, 300)
    if (!h2) return null
    return { h2, points: uniqueStrings(asArray(row.points), 6) }
  }).filter(Boolean).slice(0, 10) as OutlineSection[]
}

export function normalizeTitleOptions(value: unknown): string[] {
  return uniqueStrings(asArray(value), 6)
    .filter((title) => title.length >= 20 && title.length <= 90)
    .slice(0, 3)
}

export function normalizeSeo(data: Record<string, unknown>, published: PublishedPost[]): Record<string, unknown> {
  const rawSlug = stripStopWords(data.slug || data.title || '')
  return {
    title_options: normalizeTitleOptions(data.title_options),
    title: clean(data.title, 160),
    slug: rawSlug,
    meta_title: clean(data.meta_title ?? data.metaTitle, 160),
    meta_description: clean(data.meta_description ?? data.metaDescription, 240),
    excerpt: clean(data.excerpt, 240),
    tags: normalizeTags(data.tags),
    cover_image_alt: clean(data.cover_image_alt ?? data.coverImageAlt ?? data.image_alt, 200),
    faqs: normalizeFaqs(data.faqs),
    internal_links: normalizeLinks(data.internal_links ?? data.internalLinks, published),
    facts_to_check: normalizeFacts(data.facts_to_check ?? data.facts),
  }
}

export function cleanContent(value: unknown): string {
  return String(value || '')
    .replace(/\r\n/g, '\n')
    .replace(/^```(?:markdown|md)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .split('\n')
    .filter((line) => !/^#\s+/.test(line))
    .map((line) => line.replace(/^####\s+/, '### '))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 40000)
}

const FACT_MONTHS = /\b(January|February|March|April|May|June|July|August|September|October|November|December)\b/i
const FACT_PATTERN = /(\d|₹|\bRs\b\.?|\bINR\b|%|\bpercent\b|\bkg\b|\bkm\b|\bmetres?\b|\bmeters?\b)/i

export function extractFactsFromContent(content: unknown): { text: string; checked: boolean }[] {
  const body = String(content || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .split(/\r?\n/)
    .filter((line) => !/^#{1,6}\s+/.test(line.trim()))
    .join('\n')
  const sentences = body
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.replace(/^[>*\-+\s]+/, '').trim())
    .filter(Boolean)
  const facts: { text: string; checked: boolean }[] = []
  const seen = new Set<string>()
  for (const sentence of sentences) {
    if (!FACT_PATTERN.test(sentence) && !FACT_MONTHS.test(sentence)) continue
    const text = clean(sentence, 300)
    const key = text.toLowerCase()
    if (!text || seen.has(key)) continue
    seen.add(key)
    facts.push({ text, checked: false })
    if (facts.length >= 40) break
  }
  return facts
}

export function mergeFacts(
  primary: unknown,
  content: unknown,
  limit = 40,
): { text: string; checked: boolean }[] {
  const merged = [...normalizeFacts(primary, limit), ...extractFactsFromContent(content)]
  const seen = new Set<string>()
  const output: { text: string; checked: boolean }[] = []
  for (const fact of merged) {
    const key = fact.text.toLowerCase()
    if (!key || seen.has(key)) continue
    seen.add(key)
    output.push(fact)
    if (output.length >= limit) break
  }
  return output
}

export function localChecklist(blog: Record<string, unknown>, published: PublishedPost[]) {
  const focus = clean(blog.focus_keyword, 120)
  const focusLower = focus.toLowerCase()
  const title = clean(blog.title, 200)
  const slug = slugify(blog.slug)
  const content = String(blog.content || '')
  const h2s = h2Headings(content)
  const tags = normalizeTags(blog.tags)
  const faqs = normalizeFaqs(blog.faqs)
  const facts = normalizeFacts(blog.facts_to_check, 40, true)
  const notes = asArray(blog.experience_notes).map((note) => clean(note)).filter(Boolean)
  const links = normalizeLinks(blog.internal_links, published)
  const otherSlugs = new Set(published.map((post) => String(post.slug || '').toLowerCase()))
  const otherKeywords = new Set(published.map((post) => String(post.focus_keyword || '').toLowerCase()).filter(Boolean))
  const otherTitles = published.map((post) => String(post.title || '').toLowerCase())
  const items: { id: string; label: string; ok: boolean; detail: string }[] = []
  const add = (id: string, label: string, ok: boolean, detail = '') => {
    items.push({ id, label, ok: !!ok, detail })
  }

  add('focus', 'Focus keyword is 2-5 words', focus.split(/\s+/).filter(Boolean).length >= 2 && focus.split(/\s+/).filter(Boolean).length <= 5)
  add('focus-unique', 'Focus keyword is unique', !!focus && !otherKeywords.has(focusLower))
  add('experience', '3-5 real experience notes are added', notes.length >= 3 && notes.length <= 5)
  add('experience-specific', 'Each experience note is specific', notes.length >= 3 && notes.every((note) => note.length >= 15))
  add('reader', 'Target reader is defined', clean(blog.target_reader).length >= 5)
  add('language', 'Language is selected', ['English', 'Hindi', 'Hinglish'].includes(String(blog.language || '')))
  add('category', 'One category is selected', !!clean(blog.category))
  add('title', 'Title is 40-65 characters', title.length >= 40 && title.length <= 65, `${title.length}/65`)
  add('title-keyword', 'Focus keyword is in the title', !!focus && title.toLowerCase().includes(focusLower))
  add('slug', 'Slug is 3-6 words', slugWords(slug) >= 3 && slugWords(slug) <= 6)
  add('slug-keyword', 'Focus keyword is in the slug', !!focus && slug.includes(stripStopWords(focus)))
  add('slug-unique', 'Slug is unique', !!slug && (!otherSlugs.has(slug) || clean(blog.slug).toLowerCase() === slug))
  add('meta-title', 'Meta title is 60 characters or fewer and uses "|"', clean(blog.meta_title).length > 0 && clean(blog.meta_title).length <= 60 && clean(blog.meta_title).includes('|'))
  add('meta-description', 'Meta description is 140-160 characters', clean(blog.meta_description).length >= 140 && clean(blog.meta_description).length <= 160)
  add('meta-keyword', 'Focus keyword is in the meta description', !!focus && clean(blog.meta_description).toLowerCase().includes(focusLower))
  add('excerpt', 'Excerpt is 200 characters or fewer', clean(blog.excerpt).length > 0 && clean(blog.excerpt).length <= 200)
  add('tags', '3-6 tags are added', tags.length >= 3 && tags.length <= 6)
  add('cover', 'Cover image is added', !!clean(blog.cover_image_url))
  add('cover-alt', 'Cover image has useful alt text', (() => {
    const words = clean(blog.cover_image_alt).split(/\s+/).filter(Boolean).length
    return words >= 5 && words <= 15
  })())
  add('content-length', 'Content is 800-1500 words', wordCount(content) >= 800 && wordCount(content) <= 1500, `${wordCount(content)} words`)
  add('h2', 'Content has 5-8 H2 sections', h2s.length >= 5 && h2s.length <= 8, `${h2s.length} H2`)
  add('no-h1', 'Content has no H1', h1Count(content) === 0)
  add('keyword-intro', 'Focus keyword is in the first 2-3 lines', !!focus && firstLines(content).toLowerCase().includes(focusLower))
  add('keyword-h2', 'Focus keyword is in one H2', !!focus && h2s.some((heading) => heading.toLowerCase().includes(focusLower)))
  add('keyword-count', 'Focus keyword appears 4-6 times in content', !!focus && countOccurrences(content, focus) >= 4 && countOccurrences(content, focus) <= 6)
  add('faqs', '3-5 FAQs are added', faqs.length >= 3 && faqs.length <= 5)
  const requiredLinks = Math.min(2, otherSlugs.size)
  add('links', 'Internal links use only published posts', requiredLinks === 0
    ? links.length === 0
    : links.length >= requiredLinks && links.length <= 3)
  add('facts-list', 'Facts to Check list is filled', facts.length >= 1)
  add('facts-checked', 'Every fact is checked', facts.length >= 1 && facts.every((fact) => fact.checked))
  add('facts-approval', 'Facts checkbox is ticked', !!blog.facts_checked)

  const passed = items.filter((item) => item.ok).length
  return {
    items,
    passed,
    total: items.length,
    score: Math.round((passed / items.length) * 100),
    otherTitles,
  }
}

export function snippet(value: unknown, max = 220): string {
  const text = clean(value, max + 20).replace(/\s+/g, ' ')
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}
