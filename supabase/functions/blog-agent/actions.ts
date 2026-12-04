// Action handlers for the blog-agent Edge Function.
//
// Every handler returns a draft-shaped JSON object. Nothing in this file
// writes to Supabase, so the AI can never publish or schedule a post.

import { AppError } from './config.ts'
import { generateJson, generatePlainJson } from './groq.ts'
import {
  SYSTEM_PROMPT,
  checkPrompt,
  factsPrompt,
  fieldPrompt,
  outlinePrompt,
  rewriteFullPrompt,
  seoPrompt,
  sectionChunkPrompt,
  type OutlineSection,
  type PublishedPost,
} from './prompt.ts'
import {
  asArray,
  clean,
  cleanContent,
  extractFactsFromContent,
  h1Count,
  h2Headings,
  localChecklist,
  mergeFacts,
  normalizeFaqs,
  normalizeLinks,
  normalizeOutline,
  normalizeSeo,
  normalizeTags,
  normalizeTitleOptions,
  slugify,
  stripStopWords,
} from './normalize.ts'
import {
  linkIssues,
  validateCheckData,
  validateContentData,
  validateFieldData,
  validateOutlineData,
  validateSeoData,
} from './validate.ts'
import type { AgentInput } from './types.ts'

const CONTENT_FIELDS = new Set([
  'title', 'slug', 'meta_title', 'meta_description', 'excerpt', 'tags',
  'cover_image_alt', 'content', 'faqs', 'facts_to_check', 'internal_links',
])

function focusOf(blog: Record<string, unknown>): string {
  return clean(blog.focus_keyword, 120)
}

function repairOf(input: AgentInput): string[] {
  return asArray(input.repair).map((item) => clean(item, 300)).filter(Boolean).slice(0, 12)
}

function outlineFromBlog(blog: Record<string, unknown>): OutlineSection[] {
  const stored = normalizeOutline(blog.outline)
  if (stored.length) return stored
  return h2Headings(blog.content).map((h2) => ({ h2, points: [] }))
}

function validateMarkdown(data: Record<string, unknown>): string[] {
  const markdown = cleanContent(data.markdown)
  const issues: string[] = []
  if (!markdown) issues.push('Put the Markdown text in the "markdown" field.')
  if (h1Count(markdown) > 0) issues.push('Remove every H1 from the Markdown. Start at H2.')
  return issues
}

export async function runAction(input: AgentInput, published: PublishedPost[]): Promise<Record<string, unknown>> {
  const action = String(input.action || '')
  const blog = (input.blog && typeof input.blog === 'object') ? input.blog : {}
  const focus = focusOf(blog)
  const repair = repairOf(input)

  if (action === 'generate_outline') {
    const result = await generateJson<Record<string, unknown>>({
      system: SYSTEM_PROMPT,
      user: outlinePrompt(blog, published, repair),
      validate: (data) => validateOutlineData(data, focus),
      maxTokens: 2600,
      temperature: 0.5,
    })
    const outline = normalizeOutline(result.data.outline)
    const titleOptions = normalizeTitleOptions(result.data.title_options)
    if (outline.length < 5) {
      throw new AppError(502, 'AI_INVALID_OUTLINE', 'AI ne valid 5-8 section outline nahi diya. Retry karo.')
    }
    if (titleOptions.length < 3) {
      throw new AppError(502, 'AI_INVALID_TITLE', 'AI ne 3 title options nahi diye. Retry karo.')
    }
    if (focus && !outline.some((section) => section.h2.toLowerCase().includes(focus.toLowerCase()))) {
      throw new AppError(502, 'AI_INVALID_OUTLINE', 'Outline ke kisi H2 mein focus keyword nahi aaya. Retry karo.')
    }
    return {
      title_options: titleOptions,
      outline,
      status: 'draft',
      warnings: result.warnings,
    }
  }

  if (action === 'write_full_blog') {
    const outline = normalizeOutline(input.outline || blog.outline)
    if (outline.length < 5) throw new AppError(400, 'MISSING_OUTLINE', 'Pehle 5-8 section ka outline generate aur approve karo.')
    if (outline.length > 8) throw new AppError(400, 'BAD_OUTLINE', 'Outline mein 5-8 se zyada sections hain. Chhota karo.')
    if (!(input.outline_approved ?? input.outlineApproved)) {
      throw new AppError(400, 'OUTLINE_NOT_APPROVED', 'Full blog likhne se pehle outline approve karo.')
    }

    const warnings: string[] = []
    const splitAt = Math.ceil(outline.length / 2)
    const chunks = [outline.slice(0, splitAt), outline.slice(splitAt)].filter((chunk) => chunk.length)
    const parts: string[] = []
    const writtenHeadings: string[] = []

    for (let index = 0; index < chunks.length; index += 1) {
      const isFirst = index === 0
      const isLast = index === chunks.length - 1
      const chunk = chunks[index]
      const result = await generateJson<Record<string, unknown>>({
        system: SYSTEM_PROMPT,
        user: sectionChunkPrompt({
          blog,
          published,
          sections: chunk,
          includeIntro: isFirst,
          includeConclusion: isLast,
          targetWords: Math.max(350, Math.round(1100 / chunks.length)),
          previousHeadings: writtenHeadings,
          repair,
        }),
        validate: validateMarkdown,
        maxTokens: 3600,
        temperature: 0.5,
      })
      const markdown = cleanContent(result.data.markdown)
      warnings.push(...result.warnings)
      if (markdown) parts.push(markdown)
      writtenHeadings.push(...chunk.map((section) => section.h2))
    }

    let content = cleanContent(parts.join('\n\n'))
    let facts = extractFactsFromContent(content)
    let contentIssues = validateContentData(content, focus)

    if (contentIssues.length) {
      const rewritten = await generateJson<Record<string, unknown>>({
        system: SYSTEM_PROMPT,
        user: rewriteFullPrompt({ blog, published, outline, issues: contentIssues }),
        validate: (data) => {
          const issues = validateContentData(cleanContent(data.content), focus)
          return issues
        },
        maxTokens: 7000,
        temperature: 0.4,
      })
      warnings.push(...rewritten.warnings)
      content = cleanContent(rewritten.data.content)
      facts = mergeFacts(rewritten.data.facts_to_check, content)
      contentIssues = validateContentData(content, focus)
    }

    try {
      const factResult = await generatePlainJson<Record<string, unknown>>({
        system: SYSTEM_PROMPT,
        user: factsPrompt(content),
        maxTokens: 1800,
        temperature: 0.2,
      })
      facts = mergeFacts(factResult.facts_to_check, content)
    } catch (error) {
      console.error('[blog-agent] facts extraction fell back', error)
      warnings.push('Facts AI se nahi nikle, lekin numbers/units ka automatic list ready hai. Har item manually check karo.')
    }

    if (contentIssues.length) {
      warnings.push(...contentIssues.map((issue) => `Content: ${issue}`))
    }
    if (!content) throw new AppError(502, 'EMPTY_CONTENT', 'AI ne khaali content diya. Dobara try karo.')

    return {
      content,
      facts_to_check: facts,
      word_count: content.split(/\s+/).filter(Boolean).length,
      h2_count: h2Headings(content).length,
      status: 'draft',
      warnings,
    }
  }

  if (action === 'fill_seo_fields') {
    const content = String(blog.content || '')
    if (!clean(content)) throw new AppError(400, 'MISSING_CONTENT', 'Pehle blog content likho ya generate karo.')
    const result = await generateJson<Record<string, unknown>>({
      system: SYSTEM_PROMPT,
      user: seoPrompt(blog, published, repair),
      validate: (data) => [...validateSeoData(data, focus), ...linkIssues(data, published)],
      maxTokens: 3200,
      temperature: 0.45,
    })
    const seo = normalizeSeo(result.data, published)
    return {
      ...seo,
      facts_to_check: mergeFacts(seo.facts_to_check, content),
      title: seo.title || normalizeTitleOptions(seo.title_options)[0] || '',
      status: 'draft',
      warnings: result.warnings,
    }
  }

  if (action === 'regenerate_field') {
    const field = String(input.field || '')
    if (!CONTENT_FIELDS.has(field)) throw new AppError(400, 'UNKNOWN_FIELD', 'Ye field regenerate nahi ho sakti.')
    const content = String(blog.content || '')

    if (field === 'content') {
      const outline = outlineFromBlog(blog)
      if (outline.length < 3) throw new AppError(400, 'MISSING_OUTLINE', 'Pehle outline banao, phir content regenerate karo.')
      const result = await generateJson<Record<string, unknown>>({
        system: SYSTEM_PROMPT,
        user: rewriteFullPrompt({ blog, published, outline, issues: repair }),
        validate: (data) => validateContentData(cleanContent(data.content ?? data.value), focus),
        maxTokens: 7000,
        temperature: 0.45,
      })
      const value = cleanContent(result.data.content ?? result.data.value)
      if (!value) throw new AppError(502, 'EMPTY_CONTENT', 'AI ne khaali content diya. Dobara try karo.')
      return {
        field,
        value,
        facts_to_check: mergeFacts(result.data.facts_to_check, value),
        status: 'draft',
        warnings: result.warnings,
      }
    }

    if (field === 'facts_to_check') {
      const warnings: string[] = []
      let aiFacts: unknown[] = []
      try {
        const result = await generatePlainJson<Record<string, unknown>>({
          system: SYSTEM_PROMPT,
          user: factsPrompt(content || String(blog.title || '')),
          maxTokens: 1800,
          temperature: 0.2,
        })
        aiFacts = asArray(result.facts_to_check)
      } catch (error) {
        console.error('[blog-agent] field facts fallback', error)
        warnings.push('AI facts ke bina automatic list use ho rahi hai. Har item check karo.')
      }
      return { field, value: mergeFacts(aiFacts, content), status: 'draft', warnings }
    }

    if (field === 'internal_links') {
      const result = await generateJson<Record<string, unknown>>({
        system: SYSTEM_PROMPT,
        user: fieldPrompt(field, blog, published, repair),
        validate: (data) => linkIssues({ internal_links: data.value }, published),
        maxTokens: 1600,
        temperature: 0.35,
      })
      return { field, value: normalizeLinks(result.data.value, published), status: 'draft', warnings: result.warnings }
    }

    const result = await generateJson<Record<string, unknown>>({
      system: SYSTEM_PROMPT,
      user: fieldPrompt(field, blog, published, repair),
      validate: (data) => validateFieldData(field, data, focus),
      maxTokens: field === 'faqs' ? 2600 : 1600,
      temperature: 0.45,
    })

    if (field === 'title') {
      const options = normalizeTitleOptions(result.data.options)
      if (options.length < 3) throw new AppError(502, 'AI_INVALID_TITLE', 'AI ne 3 title options nahi diye. Retry karo.')
      return { field, options, status: 'draft', warnings: result.warnings }
    }
    if (field === 'tags') {
      return { field, value: normalizeTags(result.data.value), status: 'draft', warnings: result.warnings }
    }
    if (field === 'faqs') {
      return { field, value: normalizeFaqs(result.data.value), status: 'draft', warnings: result.warnings }
    }
    if (field === 'slug') {
      return { field, value: stripStopWords(result.data.value || slugify(result.data.value)), status: 'draft', warnings: result.warnings }
    }
    return { field, value: clean(result.data.value, field === 'meta_description' ? 240 : 6000), status: 'draft', warnings: result.warnings }
  }

  if (action === 'check_my_blog') {
    const local = localChecklist(blog, published)
    const failed = local.items.filter((item) => !item.ok)
    const localSummary = failed.length
      ? failed.map((item) => `- ${item.label}${item.detail ? ` (${item.detail})` : ''}`).join('\n')
      : 'All local checks passed.'

    try {
      const result = await generateJson<Record<string, unknown>>({
        system: SYSTEM_PROMPT,
        user: checkPrompt(blog, published, localSummary),
        validate: validateCheckData,
        maxTokens: 2200,
        temperature: 0.35,
      })
      return {
        summary: clean(result.data.summary, 1200),
        issues: asArray(result.data.issues).map((issue) => {
          const row = (issue || {}) as Record<string, unknown>
          return {
            severity: ['high', 'medium', 'low'].includes(String(row.severity)) ? String(row.severity) : 'medium',
            message: clean(row.message, 600),
          }
        }).filter((issue) => issue.message),
        score: local.score,
        checklist: local.items,
        status: 'draft',
        warnings: result.warnings,
      }
    } catch (error) {
      if (error instanceof AppError && ['MISSING_GROQ_KEY', 'GROQ_AUTH', 'RATE_LIMITED', 'GROQ_RATE_LIMIT'].includes(error.code)) {
        throw error
      }
      console.error('[blog-agent] check fell back to local checklist', error)
      return {
        summary: failed.length
          ? `AI check abhi available nahi hai. ${failed.length} local checklist items fix karne hain.`
          : 'AI check abhi available nahi hai, lekin saare local checklist items pass hain.',
        issues: failed.map((item) => ({
          severity: item.id === 'facts-approval' || item.id === 'facts-checked' ? 'high' : 'medium',
          message: `${item.label}${item.detail ? ` — ${item.detail}` : ''}`,
        })),
        score: local.score,
        checklist: local.items,
        status: 'draft',
        warnings: ['AI editorial check unavailable; local checklist shown.'],
      }
    }
  }

  throw new AppError(400, 'UNKNOWN_ACTION', 'Ye AI action supported nahi hai.')
}
