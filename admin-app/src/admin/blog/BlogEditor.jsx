import React, { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../../lib/supabase'
import {
  blankBlog,
  buildChecklist,
  clean,
  formatDateTime,
  h2Headings,
  normalizeChecklistBlog,
  readingTime,
  slugify,
  toLocalInput,
  wordCount,
} from './checks'
import { agentErrorHelp, callAgent } from './api'
import { shortIssues, validateAgentResult } from './agentRules'
import { IMAGE_FALLBACK, processCoverImage, uploadCover, validateCoverUrl } from './image'

const SITE_URL = (import.meta.env.VITE_SITE_URL || 'https://kamal-sheokand-92.vercel.app').replace(/\/+$/, '')
const LANGUAGES = ['English', 'Hindi', 'Hinglish']

function splitTags(value) {
  const seen = new Set()
  return String(value || '')
    .split(',')
    .map((tag) => tag.trim())
    .filter((tag) => {
      const key = tag.toLowerCase()
      if (!tag || seen.has(key)) return false
      seen.add(key)
      return true
    })
}

function payloadFor(form) {
  const notes = (form.experience_notes || []).map(clean).filter(Boolean)
  const tags = splitTags((form.tags || []).join(','))
  const faqs = (form.faqs || [])
    .map((faq) => ({ q: clean(faq.q), a: clean(faq.a) }))
    .filter((faq) => faq.q || faq.a)
  const links = (form.internal_links || [])
    .map((link) => ({ label: clean(link.label), url: clean(link.url) }))
    .filter((link) => link.url)
  const facts = (form.facts_to_check || [])
    .map((fact) => ({ text: clean(fact.text), checked: !!fact.checked }))
    .filter((fact) => fact.text)
  const outline = (form.outline || [])
    .map((section) => ({ h2: clean(section.h2), points: (section.points || []).map(clean).filter(Boolean) }))
    .filter((section) => section.h2)
  const slug = slugify(form.slug)
  const scheduled = form.scheduled_at ? new Date(form.scheduled_at) : null

  return {
    focus_keyword: clean(form.focus_keyword),
    experience_notes: notes,
    target_reader: clean(form.target_reader),
    language: form.language || 'Hinglish',
    title: clean(form.title),
    slug,
    meta_title: clean(form.meta_title),
    meta_description: clean(form.meta_description),
    excerpt: clean(form.excerpt),
    category: clean(form.category),
    tags,
    cover_image_url: clean(form.cover_image_url),
    cover_image_alt: clean(form.cover_image_alt),
    content: String(form.content || ''),
    faqs,
    internal_links: links,
    facts_to_check: facts,
    status: form.status || 'draft',
    scheduled_at: scheduled && !Number.isNaN(scheduled.getTime()) ? scheduled.toISOString() : null,
    facts_checked: !!form.facts_checked,
    noindex: !!form.noindex,
    author_name: clean(form.author_name) || 'Kamaldeep Sheokand',
    reading_time: readingTime(form.content),
    canonical_url: slug ? `${SITE_URL}/blog/${slug}` : null,
    title_options: (form.title_options || []).map(clean).filter(Boolean).slice(0, 3),
    outline,
    outline_approved: !!form.outline_approved,
  }
}

function Counter({ value, min, max }) {
  const length = String(value || '').length
  const bad = length < min || length > max
  return (
    <span className={'counter' + (bad ? ' bad' : ' good')}>
      {length}/{max}
    </span>
  )
}

function Regen({ field, busy, onClick, disabled = false }) {
  const loading = busy === `field:${field}`
  return (
    <button
      type="button"
      className="btn ghost sm"
      onClick={() => onClick(field)}
      disabled={disabled || !!busy}
      title={`Regenerate ${field.replace(/_/g, ' ')} with AI`}
    >
      {loading ? 'Regenerating…' : '↻ Regenerate'}
    </button>
  )
}

function fieldHead(label, counter) {
  return (
    <div className="field-head">
      <label>{label}</label>
      {counter || null}
    </div>
  )
}

function setupProblems(form) {
  const keywordWords = clean(form.focus_keyword).split(/\s+/).filter(Boolean)
  if (keywordWords.length < 2 || keywordWords.length > 5) return 'Add a focus keyword of 2–5 words.'
  const notes = (form.experience_notes || []).map(clean).filter(Boolean)
  if (notes.length < 3 || notes.length > 5) return 'Add 3–5 real experience notes first.'
  if (clean(form.target_reader).length < 5) return 'Describe the target reader first.'
  if (!clean(form.category)) return 'Choose a category first.'
  if (!LANGUAGES.includes(form.language)) return 'Choose a language first.'
  return ''
}

export default function BlogEditor({ initial, allBlogs, categories, onSaved, onClose, toast }) {
  const [form, setForm] = useState(() => normalizeChecklistBlog(initial || blankBlog(categories)))
  const [busy, setBusy] = useState('')
  const [coverState, setCoverState] = useState({ status: 'idle' })
  const [agentError, setAgentError] = useState('')
  const [agentWarning, setAgentWarning] = useState('')
  const [aiResult, setAiResult] = useState(null)
  const lastAction = useRef(null)
  const pinnedSlug = useRef(initial?.slug ? slugify(initial.slug) : '')
  const [scheduledInput, setScheduledInput] = useState(() => (
    initial?.scheduled_at ? toLocalInput(initial.scheduled_at) : ''
  ))

  const checklist = useMemo(
    () => buildChecklist(form, { allBlogs, coverState }),
    [form, allBlogs, coverState],
  )

  const isPublished = form.status === 'published'
  const isScheduled = form.status === 'scheduled'
  const factsReady = form.facts_to_check.length > 0 &&
    form.facts_to_check.every((fact) => clean(fact.text) && fact.checked)

  const update = (patch) => setForm((current) => ({ ...current, ...patch }))

  useEffect(() => {
    const raw = clean(form.cover_image_url)
    if (!raw) {
      setCoverState({ status: 'idle', message: 'Upload or link a cover image' })
      return undefined
    }
    let cancelled = false
    setCoverState((current) => ({ ...current, status: 'loading', message: 'Checking image…' }))
    const timer = setTimeout(async () => {
      const result = await validateCoverUrl(raw)
      if (!cancelled) setCoverState(result)
    }, 450)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [form.cover_image_url])

  async function runAgent(key, body, validate) {
    setBusy(key)
    setAgentError('')
    setAgentWarning('')
    try {
      const request = async (payload) => {
        const data = await callAgent(payload)
        return { data, issues: validate ? validate(data) : [] }
      }

      let result = await request(body)
      if (result.issues.length) {
        toast('AI output length rules se match nahi hua. Ek baar auto-regenerate kar raha hoon…')
        result = await request({ ...body, repair: result.issues })
      }

      if (result.issues.length) {
        const message = `AI output abhi bhi rules se match nahi hua: ${shortIssues(result.issues)} Aap fields manually edit karke checklist pass kar sakte hain.`
        setAgentWarning(message)
        toast(message, true)
      } else if (Array.isArray(result.data?.warnings) && result.data.warnings.length) {
        const message = `AI note: ${shortIssues(result.data.warnings, 2)}`
        setAgentWarning(message)
        toast(message, true)
      }
      return result.data
    } catch (error) {
      const message = agentErrorHelp(error)
      setAgentError(message)
      toast(message, true)
      return null
    } finally {
      setBusy('')
    }
  }

  function retryLast() {
    const action = lastAction.current
    if (!action) return
    setAgentError('')
    setAgentWarning('')
    if (action.type === 'outline') generateOutline()
    else if (action.type === 'full') writeFullBlog()
    else if (action.type === 'seo') fillSeo()
    else if (action.type === 'field') regenerate(action.field)
    else if (action.type === 'check') checkBlog()
  }

  async function persist(statusOverride) {
    const nextStatus = statusOverride || form.status
    if (nextStatus !== 'draft' && !checklist.canPublish) {
      const firstIssue = checklist.items.find((item) => !item.ok)
      toast(`Publish is locked. Fix: ${firstIssue?.label || 'the checklist'}`, true)
      return
    }
    if (nextStatus === 'scheduled') {
      if (!scheduledInput) {
        toast('Choose a schedule date and time first', true)
        return
      }
      if (new Date(scheduledInput).getTime() <= Date.now()) {
        toast('Schedule time must be in the future', true)
        return
      }
    }

    setBusy('save')
    try {
      const payload = payloadFor({ ...form, status: nextStatus, scheduled_at: scheduledInput })
      if (isPublished && pinnedSlug.current) payload.slug = pinnedSlug.current
      const request = form.id
        ? supabase.from('blogs').update(payload).eq('id', form.id)
        : supabase.from('blogs').insert(payload)
      const { data, error } = await request.select().single()
      if (error) throw error
      if (data.status === 'published') pinnedSlug.current = slugify(data.slug)
      const normalized = normalizeChecklistBlog(data)
      setForm(normalized)
      setScheduledInput(data.scheduled_at ? toLocalInput(data.scheduled_at) : scheduledInput)
      toast(
        nextStatus === 'published'
          ? 'Published. It is now on /blog and in the sitemap.'
          : nextStatus === 'scheduled'
            ? 'Scheduled. It will publish automatically at that time.'
            : 'Saved as draft',
      )
      onSaved?.(data)
    } catch (error) {
      toast(error.message || 'Could not save this post', true)
    } finally {
      setBusy('')
    }
  }

  async function changeStatus(nextStatus) {
    if (nextStatus === form.status) return
    if (nextStatus === 'draft' && isPublished && !confirm('Unpublish this post? It will disappear from /blog and the sitemap.')) return
    await persist(nextStatus)
  }

  async function generateOutline() {
    lastAction.current = { type: 'outline' }
    const problem = setupProblems(form)
    if (problem) {
      toast(problem, true)
      return
    }
    const data = await runAgent(
      'outline',
      { action: 'generate_outline', blog: form },
      (result) => validateAgentResult('generate_outline', result, form),
    )
    if (!data) return
    update({
      title_options: (data.title_options || []).slice(0, 3),
      outline: data.outline || [],
      outline_approved: false,
    })
    toast('Outline ready. Review it, then approve before writing the full blog.')
  }

  async function writeFullBlog() {
    lastAction.current = { type: 'full' }
    const problem = setupProblems(form)
    if (problem) {
      toast(problem, true)
      return
    }
    if (!form.outline.length) {
      toast('Generate an outline first', true)
      return
    }
    if (!form.outline_approved) {
      toast('Approve the outline before writing the full blog', true)
      return
    }
    const data = await runAgent(
      'full',
      {
        action: 'write_full_blog',
        blog: form,
        outline: form.outline,
        outline_approved: true,
      },
      (result) => validateAgentResult('write_full_blog', result, form),
    )
    if (!data) return
    const patch = {
      content: data.content || '',
      facts_to_check: data.facts_to_check || [],
      facts_checked: false,
    }
    if (Array.isArray(data.title_options) && data.title_options.length) patch.title_options = data.title_options
    update(patch)
    toast(`Full draft written (${data.word_count || '—'} words). Review every fact before publishing.`)
  }

  async function fillSeo() {
    lastAction.current = { type: 'seo' }
    if (!clean(form.content)) {
      toast('Write or generate the blog content first', true)
      return
    }
    const data = await runAgent(
      'seo',
      { action: 'fill_seo_fields', blog: form },
      (result) => validateAgentResult('fill_seo_fields', result, form),
    )
    if (!data) return
    const patch = {
      meta_title: data.meta_title || '',
      meta_description: data.meta_description || '',
      excerpt: data.excerpt || '',
      tags: data.tags || [],
      cover_image_alt: data.cover_image_alt || '',
      faqs: data.faqs || [],
      internal_links: data.internal_links || [],
      title_options: Array.isArray(data.title_options) && data.title_options.length
        ? data.title_options
        : form.title_options,
      facts_checked: false,
    }
    if (data.title) patch.title = data.title
    if (Array.isArray(data.facts_to_check) && data.facts_to_check.length) patch.facts_to_check = data.facts_to_check
    if (!isPublished && data.slug) patch.slug = data.slug
    update(patch)
    toast('SEO fields filled. Check the live checklist on the right.')
  }

  async function regenerate(field) {
    lastAction.current = { type: 'field', field }
    if (field === 'slug' && isPublished) {
      toast('Slug is locked after publishing', true)
      return
    }
    const data = await runAgent(
      `field:${field}`,
      { action: 'regenerate_field', field, blog: form },
      (result) => validateAgentResult('regenerate_field', result, form),
    )
    if (!data) return

    if (field === 'title') {
      update({ title_options: (data.options || []).slice(0, 3) })
      toast('3 title options are ready above the title field.')
      return
    }
    if (field === 'content') {
      update({
        content: String(data.value || ''),
        facts_to_check: Array.isArray(data.facts_to_check) && data.facts_to_check.length
          ? data.facts_to_check
          : form.facts_to_check,
        facts_checked: false,
      })
      toast('Content regenerated. Review Facts to Check again before publishing.', true)
      return
    }
    if (field === 'facts_to_check') {
      update({ facts_to_check: data.value || [], facts_checked: false })
      toast('Facts to Check refreshed. Verify each item.')
      return
    }
    if (field === 'faqs') {
      update({ faqs: data.value || [] })
      return
    }
    if (field === 'tags') {
      update({ tags: data.value || [] })
      return
    }
    if (field === 'internal_links') {
      update({ internal_links: data.value || [] })
      return
    }
    update({ [field]: data.value ?? '' })
  }

  async function checkBlog() {
    lastAction.current = { type: 'check' }
    if (!clean(form.content)) {
      toast('Write the blog content first', true)
      return
    }
    const data = await runAgent(
      'check',
      { action: 'check_my_blog', blog: form },
      (result) => validateAgentResult('check_my_blog', result, form),
    )
    if (data) setAiResult(data)
  }

  async function onCoverFile(file) {
    if (!file) return
    setBusy('cover')
    try {
      const processed = await processCoverImage(file)
      const url = await uploadCover(processed)
      update({ cover_image_url: url })
      setCoverState({
        status: 'ok',
        width: processed.width,
        height: processed.height,
        size: processed.size,
        dimensionsOk: true,
        sizeOk: true,
        message: `${processed.width}×${processed.height}px · ${Math.round(processed.size / 1024)} KB`,
      })
      toast('Cover compressed to 1200×630 and uploaded')
    } catch (error) {
      toast(error.message || 'Cover upload failed', true)
    } finally {
      setBusy('')
    }
  }

  function setNote(index, value) {
    update({ experience_notes: form.experience_notes.map((note, i) => (i === index ? value : note)) })
  }

  function addNote() {
    if (form.experience_notes.length >= 5) return
    update({ experience_notes: [...form.experience_notes, ''] })
  }

  function removeNote(index) {
    update({ experience_notes: form.experience_notes.filter((_, i) => i !== index) })
  }

  function setFaq(index, key, value) {
    const faqs = form.faqs.map((faq, i) => (i === index ? { ...faq, [key]: value } : faq))
    update({ faqs })
  }

  function setLink(index, key, value) {
    const internal_links = form.internal_links.map((link, i) => (i === index ? { ...link, [key]: value } : link))
    update({ internal_links })
  }

  function setFact(index, patch) {
    const facts_to_check = form.facts_to_check.map((fact, i) => (i === index ? { ...fact, ...patch } : fact))
    const allChecked = facts_to_check.length > 0 && facts_to_check.every((fact) => clean(fact.text) && fact.checked)
    const textChanged = Object.prototype.hasOwnProperty.call(patch, 'text')
    update({ facts_to_check, facts_checked: textChanged || !allChecked ? false : form.facts_checked })
  }

  function addFact() {
    update({ facts_to_check: [...form.facts_to_check, { text: '', checked: false }], facts_checked: false })
  }

  const canonical = form.slug ? `${SITE_URL}/blog/${slugify(form.slug)}` : `${SITE_URL}/blog/…`
  const contentWords = wordCount(form.content)
  const h2s = h2Headings(form.content)
  const canPublish = checklist.canPublish && !busy
  const statusClass = `status-pill status-${form.status}`

  return (
    <div className="blog-editor">
      <div className="blog-main">
        <div className="blog-top card">
          <button type="button" className="btn ghost sm" onClick={onClose}>← All posts</button>
          <div className="blog-top-name">
            <b>{form.title || 'New blog post'}</b>
            <span className={statusClass}>{form.status}</span>
            {form.noindex && <span className="status-pill status-noindex">noindex</span>}
          </div>
          <button type="button" className="btn" onClick={() => persist()} disabled={!!busy}>
            {busy === 'save' ? 'Saving…' : form.id ? 'Save changes' : 'Save draft'}
          </button>
        </div>

        {agentError && (
          <div className="card field-error agent-problem" role="alert">
            <div><b>AI error:</b> {agentError}</div>
            <div className="actions">
              <button type="button" className="btn sm" onClick={retryLast} disabled={!!busy}>Retry</button>
              <button type="button" className="btn ghost sm" onClick={() => setAgentError('')}>Dismiss</button>
            </div>
          </div>
        )}

        {agentWarning && (
          <div className="card field-warn agent-problem" role="status">
            <div><b>Review needed:</b> {agentWarning}</div>
            <div className="actions">
              <button type="button" className="btn sm" onClick={retryLast} disabled={!!busy}>Retry</button>
              <button type="button" className="btn ghost sm" onClick={() => setAgentWarning('')}>Dismiss</button>
            </div>
          </div>
        )}

        <div className="card form">
          <div className="section-title">
            <h3>1. Blog setup</h3>
            <p>These inputs guide the AI. Only real experience notes are allowed.</p>
          </div>

          <div className="grid-2">
            <div className="field">
              {fieldHead('Focus keyword (2–5 words)')}
              <input
                value={form.focus_keyword}
                onChange={(event) => update({ focus_keyword: event.target.value })}
                placeholder="e.g. ai video editing"
              />
              <span className="field-help">{clean(form.focus_keyword).split(/\s+/).filter(Boolean).length} words · must be unique</span>
            </div>
            <div className="field">
              {fieldHead('Language')}
              <select value={form.language} onChange={(event) => update({ language: event.target.value })}>
                {LANGUAGES.map((language) => <option key={language}>{language}</option>)}
              </select>
            </div>
            <div className="field">
              {fieldHead('Category')}
              <select value={form.category} onChange={(event) => update({ category: event.target.value })}>
                <option value="">Choose a category</option>
                {(categories || []).map((category) => (
                  <option key={category.id || category.slug || category.name} value={category.name}>{category.name}</option>
                ))}
              </select>
            </div>
            <div className="field">
              {fieldHead('Target reader')}
              <input
                value={form.target_reader}
                onChange={(event) => update({ target_reader: event.target.value })}
                placeholder="e.g. small business owners in India"
              />
            </div>
          </div>

          <div className="field">
            <div className="field-head">
              <label>True experience notes (3–5 required)</label>
              <span className={'counter ' + (form.experience_notes.filter((note) => clean(note)).length >= 3 && form.experience_notes.length <= 5 ? 'good' : 'bad')}>
                {form.experience_notes.filter((note) => clean(note)).length}/3–5
              </span>
            </div>
            <p className="field-help">Only real work, projects or observations. The AI is told not to invent anything here.</p>
            <div className="repeat-list">
              {form.experience_notes.map((note, index) => (
                <div className="repeat-row" key={`note-${index}`}>
                  <span className="repeat-index">{index + 1}</span>
                  <textarea
                    rows={2}
                    value={note}
                    onChange={(event) => setNote(index, event.target.value)}
                    placeholder="What did you actually do, see or learn? Keep it specific."
                  />
                  <button type="button" className="btn ghost sm" onClick={() => removeNote(index)} aria-label={`Remove experience note ${index + 1}`}>×</button>
                </div>
              ))}
            </div>
            <button type="button" className="btn ghost sm" onClick={addNote} disabled={form.experience_notes.length >= 5}>+ Add note</button>
          </div>
        </div>

        <div className="card form">
          <div className="section-title">
            <h3>2. AI Blog Agent</h3>
            <p>Outline → approve → full draft. The agent never publishes or schedules anything.</p>
          </div>

          <div className="agent-bar">
            <button type="button" className="btn" onClick={generateOutline} disabled={!!busy}>
              {busy === 'outline' ? 'Generating outline…' : 'Generate Outline'}
            </button>
            <button type="button" className="btn" onClick={writeFullBlog} disabled={!!busy || !form.outline.length || !form.outline_approved}>
              {busy === 'full' ? 'Writing full blog…' : 'Write Full Blog'}
            </button>
            <button type="button" className="btn ghost" onClick={fillSeo} disabled={!!busy || !clean(form.content)}>
              {busy === 'seo' ? 'Filling SEO…' : 'Fill SEO Fields'}
            </button>
            <button type="button" className="btn ghost" onClick={checkBlog} disabled={!!busy || !clean(form.content)}>
              {busy === 'check' ? 'Checking…' : 'Check My Blog'}
            </button>
          </div>

          {form.outline.length > 0 && (
            <div className={'outline-box' + (form.outline_approved ? ' approved' : '')}>
              <div className="outline-head">
                <b>Outline</b>
                <span className={'status-pill ' + (form.outline_approved ? 'status-published' : 'status-draft')}>
                  {form.outline_approved ? 'Approved' : 'Needs approval'}
                </span>
              </div>
              <ol>
                {form.outline.map((section, index) => (
                  <li key={`outline-${index}`}>
                    <b>{section.h2}</b>
                    {section.points?.length > 0 && <ul>{section.points.map((point, pointIndex) => <li key={`point-${index}-${pointIndex}`}>{point}</li>)}</ul>}
                  </li>
                ))}
              </ol>
              {!form.outline_approved ? (
                <button type="button" className="btn sm" onClick={() => update({ outline_approved: true })}>Approve this outline</button>
              ) : (
                <button type="button" className="btn ghost sm" onClick={() => update({ outline_approved: false })}>Un-approve</button>
              )}
            </div>
          )}

          {aiResult && (
            <div className="ai-result">
              <div className="outline-head">
                <b>Editorial check</b>
                <div className="field-tools">
                  {Number.isFinite(aiResult.score) && (
                    <span className={'counter ' + (aiResult.score >= 90 ? 'good' : 'bad')}>{aiResult.score}/100</span>
                  )}
                  <button type="button" className="btn ghost sm" onClick={() => setAiResult(null)}>Close</button>
                </div>
              </div>
              <p>{aiResult.summary || 'No summary returned.'}</p>
              {aiResult.issues?.length ? (
                <ul>
                  {aiResult.issues.map((issue, index) => (
                    <li key={`issue-${index}`}><span className={`severity ${issue.severity}`}>{issue.severity}</span> {issue.message}</li>
                  ))}
                </ul>
              ) : <p className="good-copy">No issues found by the editor pass.</p>}
              {aiResult.checklist?.length > 0 && (
                <p className="field-help">
                  Local checklist: {aiResult.checklist.filter((item) => item.ok).length}/{aiResult.checklist.length} items pass.
                </p>
              )}
            </div>
          )}

          <p className="field-help">Tip: every AI action only fills this editor. Nothing goes live until you pass the checklist and press Publish.</p>
        </div>

        <div className="card form">
          <div className="section-title">
            <h3>3. Content &amp; SEO fields</h3>
            <p>Every field has its own Regenerate button. Length limits are checked live.</p>
          </div>

          <div className="field">
            <div className="field-head">
              <label>Blog title</label>
              <div className="field-tools">
                <Counter value={form.title} min={40} max={65} />
                <Regen field="title" busy={busy} onClick={regenerate} />
              </div>
            </div>
            <input value={form.title} onChange={(event) => update({ title: event.target.value })} placeholder="40–65 characters, includes the focus keyword" />
            {form.title_options.length > 0 && (
              <div className="ai-options">
                <span className="field-help">Pick an AI title option:</span>
                {form.title_options.map((option, index) => (
                  <button
                    type="button"
                    key={`title-option-${index}`}
                    className={'option' + (form.title === option ? ' on' : '')}
                    onClick={() => update({ title: option, slug: form.slug || slugify(option) })}
                  >
                    {option} <small>{option.length}</small>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="grid-2">
            <div className="field">
              <div className="field-head">
                <label>Slug</label>
                <div className="field-tools">
                  {isPublished && <span className="field-help">Locked after publish</span>}
                  <Regen field="slug" busy={busy} onClick={regenerate} disabled={isPublished} />
                </div>
              </div>
              <input value={form.slug} disabled={isPublished} onChange={(event) => update({ slug: event.target.value })} placeholder="3–6 words, lowercase, hyphens" />
              <span className="field-help">{form.slug.split('-').filter(Boolean).length} words · {canonical}</span>
            </div>
            <div className="field">
              <div className="field-head"><label>Tags</label><Regen field="tags" busy={busy} onClick={regenerate} /></div>
              <input
                value={(form.tags || []).join(', ')}
                onChange={(event) => update({ tags: splitTags(event.target.value) })}
                placeholder="3–6 tags, comma separated"
              />
              <span className={'field-help ' + ((form.tags.length >= 3 && form.tags.length <= 6) ? 'good-copy' : '')}>{form.tags.length}/3–6 tags</span>
            </div>
          </div>

          <div className="field">
            <div className="field-head">
              <label>Meta title</label>
              <div className="field-tools">
                <Counter value={form.meta_title} min={1} max={60} />
                <Regen field="meta_title" busy={busy} onClick={regenerate} />
              </div>
            </div>
            <input value={form.meta_title} onChange={(event) => update({ meta_title: event.target.value })} placeholder="60 characters or fewer" />
          </div>

          <div className="field">
            <div className="field-head">
              <label>Meta description</label>
              <div className="field-tools">
                <Counter value={form.meta_description} min={140} max={160} />
                <Regen field="meta_description" busy={busy} onClick={regenerate} />
              </div>
            </div>
            <textarea rows={3} value={form.meta_description} onChange={(event) => update({ meta_description: event.target.value })} placeholder="140–160 characters, includes the focus keyword once" />
          </div>

          <div className="field">
            <div className="field-head">
              <label>Excerpt</label>
              <div className="field-tools">
                <Counter value={form.excerpt} min={1} max={200} />
                <Regen field="excerpt" busy={busy} onClick={regenerate} />
              </div>
            </div>
            <textarea rows={2} value={form.excerpt} onChange={(event) => update({ excerpt: event.target.value })} placeholder="Short card summary, 200 characters max" />
          </div>

          <div className="field">
            <div className="field-head">
              <label>Content (Markdown)</label>
              <div className="field-tools">
                <span className={'field-help ' + ((contentWords >= 800 && contentWords <= 1500) ? 'good-copy' : '')}>{contentWords} words · {h2s.length} H2</span>
                <Regen field="content" busy={busy} onClick={regenerate} />
              </div>
            </div>
            <textarea
              className="content-area"
              rows={22}
              value={form.content}
              onChange={(event) => update({ content: event.target.value })}
              placeholder={'## Your first section\n\nWrite the post here. Use ## for H2 and ### for H3, never H1.'}
            />
            <span className="field-help">Target: 800–1500 words, 5–8 H2 sections, no H1. Reading time: {readingTime(form.content)} min.</span>
          </div>
        </div>

        <div className="card form">
          <div className="section-title">
            <h3>4. Cover image</h3>
            <p>Upload is auto-cropped to 1200×630 and compressed under 300 KB. Linked images are checked.</p>
          </div>

          <div className="cover-editor">
            <div className="cover-preview">
              <img
                src={form.cover_image_url || IMAGE_FALLBACK}
                alt=""
                onError={(event) => { event.currentTarget.onerror = null; event.currentTarget.src = IMAGE_FALLBACK }}
              />
            </div>
            <div className="cover-controls">
              <div className="field">
                {fieldHead('Cover image URL')}
                <input
                  value={form.cover_image_url}
                  onChange={(event) => update({ cover_image_url: event.target.value })}
                  placeholder="https://… or upload a JPG, PNG, WEBP"
                />
              </div>
              <div className="actions">
                <label className={'btn' + (busy === 'cover' ? ' disabled' : '')}>
                  {busy === 'cover' ? 'Compressing…' : 'Upload & compress'}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    hidden
                    disabled={busy === 'cover'}
                    onChange={(event) => {
                      const file = event.target.files?.[0]
                      event.target.value = ''
                      onCoverFile(file)
                    }}
                  />
                </label>
                {form.cover_image_url && (
                  <button type="button" className="btn ghost sm" onClick={() => update({ cover_image_url: '' })}>Remove</button>
                )}
              </div>
              <p className={'cover-status ' + (coverState.status === 'ok' ? 'good-copy' : coverState.status === 'error' ? 'field-error-text' : '')}>
                {coverState.message || 'No cover image yet.'}
              </p>
              <div className="field">
                <div className="field-head">
                  <label>Cover image alt text</label>
                  <Regen field="cover_image_alt" busy={busy} onClick={regenerate} />
                </div>
                <input value={form.cover_image_alt} onChange={(event) => update({ cover_image_alt: event.target.value })} placeholder="5–15 words describing the image" />
              </div>
            </div>
          </div>
        </div>

        <div className="card form">
          <div className="section-title">
            <h3>5. FAQs (3–5)</h3>
            <p>These become the FAQPage schema on the public post.</p>
          </div>
          <div className="actions">
            <button type="button" className="btn ghost sm" onClick={() => update({ faqs: [...form.faqs, { q: '', a: '' }] })} disabled={form.faqs.length >= 5}>+ Add FAQ</button>
            <Regen field="faqs" busy={busy} onClick={regenerate} />
          </div>
          <div className="repeat-list">
            {form.faqs.map((faq, index) => (
              <div className="faq-editor" key={`faq-${index}`}>
                <div className="field">
                  <input value={faq.q} onChange={(event) => setFaq(index, 'q', event.target.value)} placeholder={`Question ${index + 1}`} />
                </div>
                <div className="field">
                  <textarea rows={2} value={faq.a} onChange={(event) => setFaq(index, 'a', event.target.value)} placeholder="2–4 line answer" />
                </div>
                <button type="button" className="btn ghost sm" onClick={() => update({ faqs: form.faqs.filter((_, i) => i !== index) })}>Remove</button>
              </div>
            ))}
          </div>
        </div>

        <div className="card form">
          <div className="section-title">
            <h3>6. Internal links</h3>
            <p>Only links to published posts are allowed. The public page drops anything else.</p>
          </div>
          <div className="actions">
            <button type="button" className="btn ghost sm" onClick={() => update({ internal_links: [...form.internal_links, { label: '', url: '' }] })} disabled={form.internal_links.length >= 3}>+ Add link</button>
            <Regen field="internal_links" busy={busy} onClick={regenerate} />
          </div>
          <div className="repeat-list">
            {form.internal_links.map((link, index) => (
              <div className="link-editor" key={`link-${index}`}>
                <input value={link.label} onChange={(event) => setLink(index, 'label', event.target.value)} placeholder="Link label" />
                <input value={link.url} onChange={(event) => setLink(index, 'url', event.target.value)} placeholder="/blog/published-slug" />
                <button type="button" className="btn ghost sm" onClick={() => update({ internal_links: form.internal_links.filter((_, i) => i !== index) })}>Remove</button>
              </div>
            ))}
          </div>
        </div>

        <div className="card form">
          <div className="section-title">
            <h3>7. Facts to Check</h3>
            <p>Every number, date, name, price or measurement must be listed and checked before publishing.</p>
          </div>
          <div className="actions">
            <button type="button" className="btn ghost sm" onClick={addFact}>+ Add fact</button>
            <Regen field="facts_to_check" busy={busy} onClick={regenerate} />
          </div>
          <div className="repeat-list">
            {form.facts_to_check.map((fact, index) => (
              <div className="fact-row" key={`fact-${index}`}>
                <input
                  type="checkbox"
                  checked={!!fact.checked}
                  onChange={(event) => setFact(index, { checked: event.target.checked })}
                  aria-label={`Fact ${index + 1} checked`}
                />
                <input value={fact.text} onChange={(event) => setFact(index, { text: event.target.value })} placeholder="Exact claim used in the post" />
                <button type="button" className="btn ghost sm" onClick={() => update({ facts_to_check: form.facts_to_check.filter((_, i) => i !== index), facts_checked: false })}>×</button>
              </div>
            ))}
          </div>
          <label className={'fact-approval' + (factsReady ? '' : ' disabled')}>
            <input
              type="checkbox"
              checked={!!form.facts_checked}
              disabled={!factsReady}
              onChange={(event) => update({ facts_checked: event.target.checked })}
            />
            I checked every fact above and confirm they are true.
          </label>
        </div>
      </div>

      <aside className="blog-side">
        <div className="card checklist-card">
          <div className="outline-head">
            <h3>Live SEO checklist</h3>
            <span className={'counter ' + (checklist.passed ? 'good' : 'bad')}>{checklist.passedCount}/{checklist.total}</span>
          </div>
          <div className="progress"><span style={{ width: `${Math.round((checklist.passedCount / checklist.total) * 100)}%` }} /></div>
          <ul className="checklist">
            {checklist.items.map((item) => (
              <li key={item.id} className={item.ok ? 'ok' : 'todo'}>
                <span className="dot" aria-hidden="true">{item.ok ? '✓' : '•'}</span>
                <span><b>{item.label}</b>{item.detail && <small>{item.detail}</small>}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="card form publish-card">
          <h3>Publishing</h3>
          <div className="field">
            {fieldHead('Status')}
            <select value={form.status} onChange={(event) => changeStatus(event.target.value)} disabled={!!busy}>
              <option value="draft">Draft</option>
              <option value="scheduled" disabled={!checklist.canPublish && form.status !== 'scheduled'}>Scheduled (locked)</option>
              <option value="published" disabled={!checklist.canPublish && form.status !== 'published'}>Published (locked)</option>
            </select>
          </div>

          <div className="field">
            {fieldHead('Schedule date & time')}
            <input
              type="datetime-local"
              value={scheduledInput}
              onChange={(event) => setScheduledInput(event.target.value)}
            />
            <span className="field-help">Scheduled posts publish automatically every 5 minutes (pg_cron).</span>
          </div>

          <div className="actions actions-stack">
            <button type="button" className="btn" onClick={() => persist('published')} disabled={!canPublish}>
              {busy === 'save' ? 'Saving…' : isPublished ? 'Update live post' : 'Publish now'}
            </button>
            <button type="button" className="btn ghost" onClick={() => persist('scheduled')} disabled={!canPublish || !scheduledInput}>
              Schedule
            </button>
            {form.status !== 'draft' && (
              <button type="button" className="btn ghost sm" onClick={() => changeStatus('draft')} disabled={!!busy}>
                Move to draft
              </button>
            )}
          </div>

          {!checklist.passed && (
            <p className="field-help field-error-text">Publishing is locked until all {checklist.total} checklist items pass.</p>
          )}

          <dl className="auto-fields">
            <div><dt>Author</dt><dd>{form.author_name}</dd></div>
            <div><dt>Reading time</dt><dd>{readingTime(form.content)} min</dd></div>
            <div><dt>Canonical</dt><dd>{canonical}</dd></div>
            {form.published_at && <div><dt>Published</dt><dd>{formatDateTime(form.published_at)}</dd></div>}
            {form.updated_at && <div><dt>Updated</dt><dd>{formatDateTime(form.updated_at)}</dd></div>}
            {isScheduled && <div><dt>Scheduled for</dt><dd>{formatDateTime(scheduledInput)}</dd></div>}
          </dl>

          <label className="fact-approval">
            <input
              type="checkbox"
              checked={!!form.noindex}
              onChange={(event) => update({ noindex: event.target.checked })}
            />
            Hide from Google (noindex) — also removed from sitemap
          </label>

          {isPublished && form.slug && (
            <a className="btn ghost sm" target="_blank" rel="noopener" href={canonical}>View live post ↗</a>
          )}
        </div>
      </aside>
    </div>
  )
}
