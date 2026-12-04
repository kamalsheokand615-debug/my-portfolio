// Client-side mirror of the hard length rules. The Edge Function validates
// first; this is the second guard so the editor can show a clear Hinglish
// message and auto-regenerate once if a field still breaks a rule.

import { clean, h2Headings, wordCount } from './checks'

const H1_LINE = /^#\s+/
const STOP_WORDS = new Set(['a', 'an', 'the', 'of', 'to', 'in', 'for', 'and', 'or', 'on', 'with', 'is', 'are'])

function slugWords(value) {
  return String(value || '')
    .split('-')
    .filter((word) => word && !STOP_WORDS.has(word))
    .length
}

function keywordSlug(value) {
  return clean(value)
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .split('-')
    .filter((word) => word && !STOP_WORDS.has(word))
    .join('-')
}

function firstLines(value) {
  return String(value || '')
    .split(/\r?\n/)
    .map((line) => line.replace(/^[#>*_\-\s]+/, '').trim())
    .filter(Boolean)
    .slice(0, 3)
    .join(' ')
}

function occurrences(haystack, needle) {
  const text = String(haystack || '').toLowerCase()
  const term = clean(needle).toLowerCase()
  if (!term) return 0
  let count = 0
  let index = text.indexOf(term)
  while (index !== -1) {
    count += 1
    index = text.indexOf(term, index + term.length)
  }
  return count
}

function titleIssues(options) {
  const titles = (options || []).map(clean).filter(Boolean)
  const issues = []
  if (titles.length < 3) issues.push('AI ne 3 title options nahi diye.')
  for (const title of titles) {
    if (title.length < 40 || title.length > 65) issues.push(`Title "${title}" ${title.length} characters ka hai; 40–65 chahiye.`)
  }
  return issues
}

function contentIssues(content, keyword) {
  const text = String(content || '')
  const words = wordCount(text)
  const h2s = h2Headings(text)
  const h1 = text.split(/\r?\n/).filter((line) => H1_LINE.test(line)).length
  const issues = []
  if (words < 800 || words > 1500) issues.push(`Content ${words} words ka hai; 800–1500 chahiye.`)
  if (h2s.length < 5 || h2s.length > 8) issues.push(`Content mein ${h2s.length} H2 hain; 5–8 chahiye.`)
  if (h1 > 0) issues.push('Content mein H1 hai; sirf ## aur ### allowed hain.')
  if (clean(keyword)) {
    if (!firstLines(text).toLowerCase().includes(clean(keyword).toLowerCase())) {
      issues.push('Focus keyword pehli 2–3 lines mein nahi hai.')
    }
    if (!h2s.some((heading) => heading.toLowerCase().includes(clean(keyword).toLowerCase()))) {
      issues.push('Focus keyword kisi ek H2 mein nahi hai.')
    }
    const used = occurrences(text, keyword)
    if (used < 4 || used > 6) issues.push(`Focus keyword ${used} baar use hua; 4–6 chahiye.`)
  }
  return issues
}

function seoIssues(data, keyword) {
  const issues = [...titleIssues(data.title_options)]
  const title = clean(data.title)
  if (title.length < 40 || title.length > 65) issues.push(`Chuna hua title ${title.length} characters ka hai; 40–65 chahiye.`)
  if (clean(keyword) && !title.toLowerCase().includes(clean(keyword).toLowerCase())) issues.push('Title mein focus keyword nahi hai.')
  if (slugWords(data.slug) < 3 || slugWords(data.slug) > 6) issues.push('Slug 3–6 words ka lowercase hyphenated hona chahiye.')
  if (clean(keyword) && !clean(data.slug).includes(keywordSlug(keyword))) issues.push('Slug mein focus keyword nahi hai.')
  if (!clean(data.meta_title) || clean(data.meta_title).length > 60) issues.push('Meta title 1–60 characters ka hona chahiye.')
  else if (!clean(data.meta_title).includes('|')) issues.push('Meta title format "Blog Title | Author Name" hona chahiye.')
  const metaDescription = clean(data.meta_description)
  if (metaDescription.length < 140 || metaDescription.length > 160) issues.push(`Meta description ${metaDescription.length} characters ka hai; 140–160 chahiye.`)
  if (clean(keyword) && !metaDescription.toLowerCase().includes(clean(keyword).toLowerCase())) issues.push('Meta description mein focus keyword nahi hai.')
  const excerpt = clean(data.excerpt)
  if (!excerpt || excerpt.length > 200) issues.push('Excerpt 1–200 characters ka hona chahiye.')
  if (!Array.isArray(data.tags) || data.tags.length < 3 || data.tags.length > 6) issues.push('Tags 3–6 hone chahiye.')
  const altWords = clean(data.cover_image_alt).split(/\s+/).filter(Boolean).length
  if (altWords < 5 || altWords > 15) issues.push('Cover alt text 5–15 words ka hona chahiye.')
  if (!Array.isArray(data.faqs) || data.faqs.length < 3 || data.faqs.length > 5) issues.push('FAQs 3–5 hone chahiye.')
  return issues
}

function fieldIssues(field, data, keyword) {
  if (field === 'title') return titleIssues(data.options)
  if (field === 'content') return contentIssues(data.value, keyword)
  if (field === 'slug') {
    const value = clean(data.value)
    if (slugWords(value) < 3 || slugWords(value) > 6) return ['Slug 3–6 words ka lowercase hyphenated hona chahiye.']
    if (clean(keyword) && !value.includes(keywordSlug(keyword))) return ['Slug mein focus keyword nahi hai.']
    return []
  }
  if (field === 'meta_title') {
    const value = clean(data.value)
    if (!value || value.length > 60) return ['Meta title 1–60 characters ka hona chahiye.']
    return value.includes('|') ? [] : ['Meta title format "Blog Title | Author Name" hona chahiye.']
  }
  if (field === 'meta_description') {
    const value = clean(data.value)
    return value.length >= 140 && value.length <= 160 ? [] : [`Meta description ${value.length} characters ka hai; 140–160 chahiye.`]
  }
  if (field === 'excerpt') {
    return clean(data.value).length > 0 && clean(data.value).length <= 200 ? [] : ['Excerpt 1–200 characters ka hona chahiye.']
  }
  if (field === 'tags') {
    return Array.isArray(data.value) && data.value.length >= 3 && data.value.length <= 6 ? [] : ['Tags 3–6 hone chahiye.']
  }
  if (field === 'cover_image_alt') {
    const words = clean(data.value).split(/\s+/).filter(Boolean).length
    return words >= 5 && words <= 15 ? [] : ['Cover alt text 5–15 words ka hona chahiye.']
  }
  if (field === 'faqs') {
    return Array.isArray(data.value) && data.value.length >= 3 && data.value.length <= 5 ? [] : ['FAQs 3–5 hone chahiye.']
  }
  if (field === 'facts_to_check') {
    return Array.isArray(data.value) && data.value.length ? [] : ['Facts to Check list khaali hai.']
  }
  return []
}

export function validateAgentResult(action, data, form = {}) {
  if (!data || typeof data !== 'object') return ['AI se khaali response aaya.']
  const keyword = form.focus_keyword || ''
  if (action === 'generate_outline') {
    const issues = [...titleIssues(data.title_options)]
    const outline = Array.isArray(data.outline) ? data.outline : []
    if (outline.length < 5 || outline.length > 8) issues.push(`Outline mein ${outline.length} H2 hain; 5–8 chahiye.`)
    if (clean(keyword) && !outline.some((section) => clean(section?.h2).toLowerCase().includes(clean(keyword).toLowerCase()))) {
      issues.push('Outline ke kisi H2 mein focus keyword nahi hai.')
    }
    return issues
  }
  if (action === 'write_full_blog') return contentIssues(data.content, keyword)
  if (action === 'fill_seo_fields') return seoIssues(data, keyword)
  if (action === 'regenerate_field') return fieldIssues(data.field, data, keyword)
  if (action === 'check_my_blog') {
    return clean(data.summary) ? [] : ['AI check ka summary khaali hai.']
  }
  return []
}

export function shortIssues(issues, limit = 3) {
  const list = (issues || []).filter(Boolean)
  if (!list.length) return ''
  const shown = list.slice(0, limit).join(' ')
  return list.length > limit ? `${shown} (+${list.length - limit} more)` : shown
}
