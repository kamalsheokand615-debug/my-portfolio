// Server-side validation. If a model answer breaks a hard rule, the caller
// retries once with these messages as a "repair" note.

import type { PublishedPost } from './prompt.ts'
import {
  asArray,
  clean,
  countOccurrences,
  firstLines,
  h1Count,
  h2Headings,
  normalizeFaqs,
  normalizeLinks,
  normalizeOutline,
  normalizeTags,
  slugWords,
  stripStopWords,
  wordCount,
} from './normalize.ts'

function titleIssues(options: unknown[]): string[] {
  const issues: string[] = []
  const titles = options.map((title) => clean(title)).filter(Boolean)
  if (titles.length < 3) issues.push(`Give exactly 3 title options (got ${titles.length}).`)
  for (const title of titles) {
    if (title.length < 40 || title.length > 65) {
      issues.push(`Title "${title}" is ${title.length} characters; every title must be 40-65 characters.`)
    }
  }
  return issues
}

export function validateOutlineData(data: Record<string, unknown>, focusKeyword: string): string[] {
  const issues = titleIssues(asArray(data.title_options))
  const outline = normalizeOutline(data.outline)
  if (outline.length < 5 || outline.length > 8) {
    issues.push(`The outline must have 5-8 H2 sections (got ${outline.length}).`)
  }
  if (outline.some((section) => !section.h2 || !section.points.length)) {
    issues.push('Every outline section needs an H2 and at least one short point.')
  }
  const keyword = clean(focusKeyword).toLowerCase()
  if (keyword && !outline.some((section) => section.h2.toLowerCase().includes(keyword))) {
    issues.push(`Put the focus keyword "${focusKeyword}" in at least one H2.`)
  }
  return issues
}

export function validateContentData(content: string, focusKeyword: string): string[] {
  const issues: string[] = []
  const words = wordCount(content)
  if (words < 800 || words > 1500) issues.push(`Content is ${words} words; it must be 800-1500 words.`)
  const h2s = h2Headings(content)
  if (h2s.length < 5 || h2s.length > 8) issues.push(`Content has ${h2s.length} H2 sections; it must have 5-8.`)
  if (h1Count(content) > 0) issues.push('Remove every H1 from the content. Use ## for H2 only.')
  const keyword = clean(focusKeyword).toLowerCase()
  if (keyword) {
    if (!firstLines(content).toLowerCase().includes(keyword)) {
      issues.push(`Put the focus keyword "${focusKeyword}" in the first 2-3 lines.`)
    }
    if (!h2s.some((heading) => heading.toLowerCase().includes(keyword))) {
      issues.push(`Put the focus keyword "${focusKeyword}" in exactly one H2.`)
    }
    const used = countOccurrences(content, keyword)
    if (used < 4 || used > 6) {
      issues.push(`Use the focus keyword 4-6 times in the content (currently ${used}).`)
    }
  }
  return issues
}

export function validateSeoData(data: Record<string, unknown>, focusKeyword: string): string[] {
  const issues = titleIssues(asArray(data.title_options))
  const title = clean(data.title)
  if (title.length < 40 || title.length > 65) {
    issues.push(`The chosen title is ${title.length} characters; it must be 40-65.`)
  }
  if (clean(focusKeyword) && !title.toLowerCase().includes(clean(focusKeyword).toLowerCase())) {
    issues.push(`Put the focus keyword "${focusKeyword}" in the chosen title.`)
  }
  const slug = stripStopWords(data.slug)
  if (slugWords(slug) < 3 || slugWords(slug) > 6) {
    issues.push(`The slug must be 3-6 words in lowercase with hyphens (got "${slug}").`)
  }
  if (clean(focusKeyword) && !slug.includes(stripStopWords(focusKeyword))) {
    issues.push(`Put the focus keyword "${focusKeyword}" in the slug.`)
  }
  const metaTitle = clean(data.meta_title)
  if (!metaTitle || metaTitle.length > 60) {
    issues.push(`Meta title must be 1-60 characters (got ${metaTitle.length}).`)
  } else if (!metaTitle.includes('|')) {
    issues.push('Meta title must use the format "Blog Title | Author Name".')
  }
  const metaDescription = clean(data.meta_description)
  if (metaDescription.length < 140 || metaDescription.length > 160) {
    issues.push(`Meta description must be 140-160 characters (got ${metaDescription.length}).`)
  }
  if (clean(focusKeyword) && !metaDescription.toLowerCase().includes(clean(focusKeyword).toLowerCase())) {
    issues.push(`Put the focus keyword "${focusKeyword}" in the meta description.`)
  }
  const excerpt = clean(data.excerpt)
  if (!excerpt || excerpt.length > 200) issues.push(`Excerpt must be 1-200 characters (got ${excerpt.length}).`)
  const tags = normalizeTags(data.tags)
  if (tags.length < 3 || tags.length > 6) issues.push(`Add 3-6 tags (got ${tags.length}).`)
  const alt = clean(data.cover_image_alt)
  const altWords = alt.split(/\s+/).filter(Boolean).length
  if (altWords < 5 || altWords > 15) issues.push(`Cover alt text must be 5-15 words (got ${altWords}).`)
  const faqs = normalizeFaqs(data.faqs)
  if (faqs.length < 3 || faqs.length > 5) issues.push(`Add 3-5 FAQs (got ${faqs.length}).`)
  return issues
}

export function validateFieldData(field: string, data: Record<string, unknown>, focusKeyword: string): string[] {
  if (field === 'title') return titleIssues(asArray(data.options))
  if (field === 'slug') {
    const value = stripStopWords(data.value)
    const issues = slugWords(value) >= 3 && slugWords(value) <= 6
      ? []
      : [`The slug must be 3-6 lowercase hyphenated words (got "${value}").`]
    if (clean(focusKeyword) && !value.includes(stripStopWords(focusKeyword))) {
      issues.push(`Put the focus keyword "${focusKeyword}" in the slug.`)
    }
    return issues
  }
  if (field === 'meta_title') {
    const value = clean(data.value)
    if (value.length === 0 || value.length > 60) return [`Meta title must be 1-60 characters (got ${value.length}).`]
    if (!value.includes('|')) return ['Meta title must use the format "Blog Title | Author Name".']
    return []
  }
  if (field === 'meta_description') {
    const value = clean(data.value)
    const issues = value.length >= 140 && value.length <= 160 ? [] : [`Meta description must be 140-160 characters (got ${value.length}).`]
    if (clean(focusKeyword) && !value.toLowerCase().includes(clean(focusKeyword).toLowerCase())) {
      issues.push(`Include the focus keyword "${focusKeyword}" in the meta description.`)
    }
    return issues
  }
  if (field === 'excerpt') {
    const value = clean(data.value)
    return value.length > 0 && value.length <= 200 ? [] : [`Excerpt must be 1-200 characters (got ${value.length}).`]
  }
  if (field === 'tags') {
    const tags = normalizeTags(data.value)
    return tags.length >= 3 && tags.length <= 6 ? [] : [`Add 3-6 tags (got ${tags.length}).`]
  }
  if (field === 'cover_image_alt') {
    const words = clean(data.value).split(/\s+/).filter(Boolean).length
    return words >= 5 && words <= 15 ? [] : [`Cover alt text must be 5-15 words (got ${words}).`]
  }
  if (field === 'content') {
    return validateContentData(String(data.value || ''), focusKeyword)
  }
  if (field === 'faqs') {
    const faqs = normalizeFaqs(data.value)
    return faqs.length >= 3 && faqs.length <= 5 ? [] : [`Add 3-5 FAQs (got ${faqs.length}).`]
  }
  if (field === 'facts_to_check') {
    return asArray(data.value).length >= 1 ? [] : ['List at least one checkable fact.']
  }
  return []
}

export function validateCheckData(data: Record<string, unknown>): string[] {
  const issues: string[] = []
  if (!clean(data.summary, 1000)) issues.push('Return a one-paragraph summary.')
  const rows = asArray(data.issues)
  for (const row of rows) {
    if (!row || typeof row !== 'object') {
      issues.push('Every issue must be an object with severity and message.')
      continue
    }
    const issue = row as Record<string, unknown>
    if (!['high', 'medium', 'low'].includes(String(issue.severity))) {
      issues.push('Issue severity must be high, medium or low.')
    }
    if (!clean(issue.message, 500)) issues.push('Every issue needs a specific message.')
  }
  return issues
}

export function linkIssues(data: Record<string, unknown>, published: PublishedPost[]): string[] {
  return normalizeLinks(data.internal_links, published).length === asArray(data.internal_links).length
    ? []
    : ['Remove every internal link that is not in the published blog list.']
}
