// Pure, synchronous checks used by the blog editor and the publish lock.
// Everything the editor shows in the live checklist is calculated here.

export const MAX_COVER_BYTES = 300 * 1024
export const COVER_WIDTH = 1200
export const COVER_HEIGHT = 630

export function clean(value) {
  return String(value ?? '').trim()
}

export function words(value) {
  return clean(value).split(/\s+/).filter(Boolean)
}

export function wordCount(value) {
  return String(value || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~\-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean).length
}

export function h2Headings(value) {
  return String(value || '')
    .split(/\r?\n/)
    .map((line) => line.match(/^##\s+(.+)$/))
    .filter(Boolean)
    .map((match) => match[1].trim())
}

export function slugify(value) {
  return clean(value)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
}

// Slugs drop filler words, so the keyword check must drop them too.
const SLUG_STOP_WORDS = new Set([
  'a', 'an', 'the', 'of', 'to', 'in', 'for', 'and', 'or', 'on', 'with', 'is', 'are',
])

export function keywordSlug(value) {
  return slugify(value)
    .split('-')
    .filter((word) => word && !SLUG_STOP_WORDS.has(word))
    .join('-')
}

export function toLocalInput(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function formatDateTime(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit',
  }).format(date)
}

export function readingTime(value) {
  return Math.max(1, Math.ceil(wordCount(value) / 200))
}

function occurrences(haystack, needle) {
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

function slugFromLink(url) {
  const match = String(url || '').match(/\/blog\/([a-z0-9-]+)\/?/i)
  return match ? match[1].toLowerCase() : ''
}

function statusLabel(ok, detail) {
  return { ok: !!ok, detail: detail || '' }
}

export function buildChecklist(blog, { allBlogs = [], coverState = null } = {}) {
  const items = []
  const add = (id, label, ok, detail) => {
    const { detail: text } = statusLabel(ok, detail)
    items.push({ id, label, ok: !!ok, detail: text })
  }

  const currentId = blog?.id
  const others = (allBlogs || []).filter((row) => row && row.id !== currentId)
  const publishedOthers = others.filter((row) => row.status === 'published' && row.slug)
  const publishedSlugs = new Set(publishedOthers.map((row) => String(row.slug).toLowerCase()))

  const focus = clean(blog?.focus_keyword)
  const focusWords = words(focus)
  const focusLower = focus.toLowerCase()

  const notes = (blog?.experience_notes || []).map(clean).filter(Boolean)
  const tags = (blog?.tags || []).map(clean).filter(Boolean)
  const faqs = (blog?.faqs || []).filter((faq) => clean(faq?.q) && clean(faq?.a))
  const facts = (blog?.facts_to_check || []).filter((fact) => clean(fact?.text))
  const links = (blog?.internal_links || []).filter((link) => clean(link?.url))
  const validLinks = links.filter((link) => publishedSlugs.has(slugFromLink(link.url)))
  const requiredLinks = Math.min(2, publishedOthers.length)

  const title = clean(blog?.title)
  const slug = slugify(blog?.slug)
  const slugWords = slug ? slug.split('-').filter(Boolean).length : 0
  const keywordForSlug = keywordSlug(focus)
  const metaTitle = clean(blog?.meta_title)
  const metaDescription = clean(blog?.meta_description)
  const excerpt = clean(blog?.excerpt)
  const content = String(blog?.content || '')
  const contentWords = wordCount(content)
  const h2s = h2Headings(content)
  const h1Count = content.split(/\r?\n/).filter((line) => /^#\s+/.test(line)).length
  const firstLines = content
    .split(/\r?\n/)
    .map((line) => line.replace(/^[#>*_\-\s]+/, '').trim())
    .filter(Boolean)
    .slice(0, 3)
    .join(' ')
  const keywordInContent = occurrences(content, focus)
  const alt = clean(blog?.cover_image_alt)
  const altWords = words(alt)

  const duplicateKeyword = focus
    ? others.find((row) => clean(row.focus_keyword).toLowerCase() === focusLower)
    : null
  const duplicateSlug = slug
    ? others.find((row) => clean(row.slug).toLowerCase() === slug.toLowerCase())
    : null

  add('focus', 'Focus keyword is 2–5 words', focusWords.length >= 2 && focusWords.length <= 5,
    focus ? `${focusWords.length} word${focusWords.length === 1 ? '' : 's'}` : 'Add a focus keyword')

  add('focus-unique', 'Focus keyword is unique', !!focus && !duplicateKeyword,
    duplicateKeyword ? `Already used by “${duplicateKeyword.title || 'another post'}”` : 'Not used by any other post')

  add('experience', '3–5 real experience notes', notes.length >= 3 && notes.length <= 5,
    `${notes.length} note${notes.length === 1 ? '' : 's'} added`)

  add('experience-specific', 'Each experience note is specific', notes.length >= 3 && notes.every((note) => note.length >= 15),
    'Write at least 15 characters per note, from real work only')

  add('reader', 'Target reader is defined', clean(blog?.target_reader).length >= 5,
    clean(blog?.target_reader) ? '' : 'Describe who this post is for')

  add('language', 'Language is selected', ['English', 'Hindi', 'Hinglish'].includes(blog?.language),
    blog?.language || 'Choose a language')

  add('category', 'One category is selected', !!clean(blog?.category),
    clean(blog?.category) || 'Choose a category')

  add('title-length', 'Title is 40–65 characters', title.length >= 40 && title.length <= 65,
    `${title.length} characters`)

  add('title-keyword', 'Focus keyword is in the title', !!focus && title.toLowerCase().includes(focusLower),
    focus ? '' : 'Add a focus keyword first')

  add('slug-words', 'Slug is 3–6 words', slugWords >= 3 && slugWords <= 6,
    slug ? `${slugWords} word${slugWords === 1 ? '' : 's'}` : 'Add a slug')

  add('slug-unique', 'Slug is unique', !!slug && !duplicateSlug,
    duplicateSlug ? `Already used by “${duplicateSlug.title || 'another post'}”` : 'Not used by any other post')

  add('slug-keyword', 'Focus keyword is in the slug', !!focus && !!keywordForSlug && slug.includes(keywordForSlug),
    !focus ? 'Add a focus keyword first' : slug || 'Add a slug')

  add('meta-title', 'Meta title is 60 characters or fewer and uses "|"', metaTitle.length > 0 && metaTitle.length <= 60 && metaTitle.includes('|'),
    `${metaTitle.length}/60 characters`)

  add('meta-description', 'Meta description is 140–160 characters', metaDescription.length >= 140 && metaDescription.length <= 160,
    `${metaDescription.length}/160 characters`)

  add('meta-keyword', 'Focus keyword is in the meta description',
    !!focus && metaDescription.toLowerCase().includes(focusLower),
    focus ? '' : 'Add a focus keyword first')

  add('excerpt', 'Excerpt is 200 characters or fewer', excerpt.length > 0 && excerpt.length <= 200,
    `${excerpt.length}/200 characters`)

  add('tags', '3–6 tags are added', tags.length >= 3 && tags.length <= 6,
    `${tags.length} tag${tags.length === 1 ? '' : 's'}`)

  add('cover', 'Cover image is 1200×630 and under 300 KB',
    coverState?.status === 'ok' && coverState?.dimensionsOk !== false && coverState?.sizeOk !== false,
    coverState?.message || (clean(blog?.cover_image_url) ? 'Checking image…' : 'Upload or link a cover image'))

  add('cover-alt', 'Cover image has useful alt text', altWords.length >= 5 && altWords.length <= 15,
    `${altWords.length} words`)

  add('content-length', 'Content is 800–1500 words', contentWords >= 800 && contentWords <= 1500,
    `${contentWords} words`)

  add('h2', 'Content has 5–8 H2 sections', h2s.length >= 5 && h2s.length <= 8,
    `${h2s.length} H2 section${h2s.length === 1 ? '' : 's'}`)

  add('no-h1', 'Content has no H1 (the page title is the only H1)', h1Count === 0,
    `${h1Count} H1 heading${h1Count === 1 ? '' : 's'} inside content`)

  add('keyword-intro', 'Focus keyword appears in the first 2–3 lines', !!focus && firstLines.toLowerCase().includes(focusLower),
    focus ? '' : 'Add a focus keyword first')

  add('keyword-h2', 'Focus keyword appears in one H2', !!focus && h2s.some((heading) => heading.toLowerCase().includes(focusLower)),
    focus ? '' : 'Add a focus keyword first')

  add('keyword-count', 'Focus keyword appears 4–6 times in content',
    !!focus && keywordInContent >= 4 && keywordInContent <= 6,
    `${keywordInContent} occurrence${keywordInContent === 1 ? '' : 's'}`)

  add('faqs', '3–5 FAQs are added', faqs.length >= 3 && faqs.length <= 5,
    `${faqs.length} FAQ${faqs.length === 1 ? '' : 's'}`)

  add('links', requiredLinks === 0 ? 'Internal links (none possible yet)' : 'Internal links use 2–3 published posts',
    requiredLinks === 0 ? links.length === 0 : validLinks.length >= requiredLinks && validLinks.length <= 3,
    requiredLinks === 0
      ? 'Publish this post first; later posts can link to it'
      : `${validLinks.length} valid link${validLinks.length === 1 ? '' : 's'} · ${publishedOthers.length} published post${publishedOthers.length === 1 ? '' : 's'} available`)

  add('facts-list', 'Facts to Check list is filled', facts.length >= 1,
    `${facts.length} fact${facts.length === 1 ? '' : 's'} listed`)

  add('facts-checked', 'Every fact is checked', facts.length >= 1 && facts.every((fact) => fact.checked),
    `${facts.filter((fact) => fact.checked).length}/${facts.length} checked`)

  add('facts-approval', 'Facts checkbox is ticked', !!blog?.facts_checked,
    'Tick “I checked every fact” before publishing')

  const passedCount = items.filter((item) => item.ok).length
  return {
    items,
    passedCount,
    total: items.length,
    passed: passedCount === items.length,
    canPublish: passedCount === items.length && !!blog?.facts_checked,
  }
}

export function normalizeChecklistBlog(row) {
  const list = (value) => {
    if (Array.isArray(value)) return value
    if (typeof value === 'string' && value.trim()) {
      try {
        const parsed = JSON.parse(value)
        if (Array.isArray(parsed)) return parsed
      } catch { /* fall through */ }
    }
    return []
  }
  return {
    ...row,
    cover_image_url: clean(row?.cover_image_url || row?.cover_url || ''),
    experience_notes: list(row?.experience_notes).map((note) => clean(note)),
    tags: list(row?.tags).map((tag) => clean(tag)),
    faqs: list(row?.faqs).map((faq) => ({ q: clean(faq?.q || faq?.question), a: clean(faq?.a || faq?.answer) })),
    internal_links: list(row?.internal_links).map((link) => ({ label: clean(link?.label || link?.title), url: clean(link?.url || (link?.slug ? `/blog/${link.slug}` : '')) })),
    facts_to_check: list(row?.facts_to_check).map((fact) => (
      typeof fact === 'string'
        ? { text: clean(fact), checked: false }
        : { text: clean(fact?.text || fact?.fact), checked: !!fact?.checked }
    )),
    title_options: list(row?.title_options).map((title) => clean(title)),
    outline: list(row?.outline).map((section) => ({
      h2: clean(section?.h2 || section?.heading),
      points: (Array.isArray(section?.points) ? section.points : []).map((point) => clean(point)).filter(Boolean),
    })).filter((section) => section.h2),
    facts_checked: !!row?.facts_checked,
    noindex: !!row?.noindex,
    outline_approved: !!row?.outline_approved,
  }
}

export function blankBlog(categories = []) {
  return normalizeChecklistBlog({
    focus_keyword: '',
    experience_notes: ['', '', ''],
    target_reader: '',
    language: 'Hinglish',
    category: categories[0]?.name || '',
    title: '',
    slug: '',
    meta_title: '',
    meta_description: '',
    excerpt: '',
    tags: [],
    cover_image_url: '',
    cover_image_alt: '',
    content: '',
    faqs: [],
    internal_links: [],
    facts_to_check: [],
    status: 'draft',
    scheduled_at: null,
    facts_checked: false,
    noindex: false,
    author_name: 'Kamaldeep Sheokand',
    title_options: [],
    outline: [],
    outline_approved: false,
  })
}
