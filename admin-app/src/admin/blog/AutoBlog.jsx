import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { agentErrorHelp, callAutoBlog } from './api'
import { clean, formatDateTime } from './checks'

const LANGUAGES = ['English', 'Hindi', 'Hinglish']
const FALLBACK_CATEGORIES = ['Web Development', 'AI', 'Video Editing', 'Digital Marketing']
const MAX_UPLOAD = 2 * 1024 * 1024
const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp']

const STATUS_LABEL = {
  queued: 'Queued',
  processing: 'Processing',
  done: 'Done',
  failed: 'Failed',
}

const BULK_EXAMPLE = 'ai video editing | I edited 3 reels for Cakes Villa Narwana. ; I added AI captions and checked them manually. ; I tracked views for 2 weeks. | small business owners in India | AI | Hinglish'

function words(value) {
  return clean(value).split(/\s+/).filter(Boolean)
}

function topicProblem(topic) {
  const keywordWords = words(topic?.focus_keyword)
  if (keywordWords.length < 2 || keywordWords.length > 5) return 'Focus keyword 2–5 words ka hona chahiye.'
  const notes = (topic?.experience_notes || []).map(clean).filter(Boolean)
  if (notes.length < 3 || notes.length > 5) return '3–5 experience notes chahiye.'
  if (notes.some((note) => note.length < 15)) return 'Har experience note kam se kam 15 characters ka ho.'
  if (clean(topic?.target_reader).length < 5) return 'Target reader likho (kam se kam 5 characters).'
  if (!LANGUAGES.includes(topic?.language)) return 'Language choose karo.'
  if (!clean(topic?.category)) return 'Category choose karo.'
  return ''
}

function blankTopic(categories) {
  return {
    focus_keyword: '',
    experience_notes: ['', '', ''],
    target_reader: '',
    language: 'Hinglish',
    category: categories[0]?.name || '',
    cover_image_url: '',
  }
}

function filledNotes(value) {
  return (Array.isArray(value) ? value : []).map(clean).filter(Boolean)
}

function paddedNotes(value) {
  const notes = filledNotes(value)
  if (notes.length >= 3) return notes
  return [...notes, '', '', ''].slice(0, 3)
}

function recentTopicNotes(topics) {
  const sorted = [...(topics || [])].sort((a, b) => {
    const bTime = new Date(b?.created_at || 0).getTime() || 0
    const aTime = new Date(a?.created_at || 0).getTime() || 0
    return bTime - aTime
  })
  for (const topic of sorted) {
    const notes = filledNotes(topic?.experience_notes)
    if (notes.length >= 3) return notes
  }
  return null
}

function nextRunLabel(settings, runs, topics) {
  if (!settings) return '—'
  if (!(topics || []).some((topic) => topic.status === 'queued')) return 'No queued topics'
  const lastSuccess = (runs || []).find((run) => run.result === 'success')
  const interval = Number(settings.interval_days) || 7
  const baseMs = lastSuccess ? new Date(lastSuccess.started_at).getTime() : Date.now()
  const next = new Date(Math.max(Date.now(), baseMs + interval * 24 * 60 * 60 * 1000))
  const [hour, minute] = String(settings.publish_time || '09:00').split(':').map(Number)
  next.setHours(hour || 9, minute || 0, 0, 0)
  if (next.getTime() < Date.now()) next.setDate(next.getDate() + 1)
  return formatDateTime(next)
}

function parseBulk(text) {
  const rows = []
  const errors = []
  text.split(/\r?\n/).forEach((line, index) => {
    const raw = line.trim()
    if (!raw) return
    const parts = raw.split('|').map((part) => part.trim())
    const language = LANGUAGES.includes(parts[4]) ? parts[4] : 'Hinglish'
    const topic = {
      focus_keyword: parts[0] || '',
      experience_notes: (parts[1] || '').split(';').map((note) => note.trim()).filter(Boolean),
      target_reader: parts[2] || '',
      category: parts[3] || '',
      language,
    }
    const problem = topicProblem(topic)
    if (problem) errors.push(`Line ${index + 1}: ${problem}`)
    else rows.push(topic)
  })
  return { rows, errors }
}

async function uploadCoverImage(file) {
  if (!file) throw new Error('Choose an image first')
  if (!ALLOWED_TYPES.includes(file.type)) throw new Error('Sirf JPG, PNG, WebP allowed hain.')
  if (file.size > MAX_UPLOAD) throw new Error('Image 2MB se chhoti honi chahiye.')
  const path = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${file.name.replace(/[^\w.-]/g, '_')}`
  const { error } = await supabase.storage.from('blog-images').upload(path, file)
  if (error) throw error
  return supabase.storage.from('blog-images').getPublicUrl(path).data.publicUrl
}

export default function AutoBlog({ toast }) {
  const [settings, setSettings] = useState(null)
  const [topics, setTopics] = useState(null)
  const [runs, setRuns] = useState([])
  const [categories, setCategories] = useState(FALLBACK_CATEGORIES.map((name) => ({ name })))
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState('')
  const [form, setForm] = useState(null)
  const [requeueAfterSave, setRequeueAfterSave] = useState(false)
  const [q, setQ] = useState('')
  const [bulkOpen, setBulkOpen] = useState(false)
  const [bulkText, setBulkText] = useState('')
  const [bulkError, setBulkError] = useState('')
  const [coverUploadBusy, setCoverUploadBusy] = useState(false)
  const [coverPreview, setCoverPreview] = useState(null)
  const [editingNotes, setEditingNotes] = useState(null)
  const [defaultNotes, setDefaultNotes] = useState([])
  const [saveAsDefault, setSaveAsDefault] = useState(true)

  const loadDefaultNotes = async () => {
    const { data, error } = await supabase
      .from('auto_blog_default_notes')
      .select('experience_notes')
      .eq('id', 1)
      .maybeSingle()
    if (error) {
      // Table may not exist yet (supabase/default-notes.sql not run).
      // Non-fatal: Add form falls back to the most recent topic's notes.
      console.error('Failed to load default notes:', error.message)
      return []
    }
    return filledNotes(data?.experience_notes)
  }

  const load = useCallback(async () => {
    const [settingsRes, topicsRes, runsRes, categoriesRes] = await Promise.all([
      supabase.from('auto_blog_settings').select('*').eq('id', 1).maybeSingle(),
      supabase.from('blog_topics').select('*').order('sort_order', { ascending: true }).order('created_at', { ascending: true }),
      supabase.from('auto_blog_runs').select('*').order('started_at', { ascending: false }).limit(30),
      supabase.from('categories').select('*').order('sort_order', { ascending: true }),
    ])

    const firstError = settingsRes.error || topicsRes.error || runsRes.error
    if (firstError) {
      setErr(firstError.message)
      setTopics(topicsRes.data || [])
      setRuns(runsRes.data || [])
      return
    }

    setErr('')
    setSettings(settingsRes.data ? {
      ...settingsRes.data,
      publish_time: String(settingsRes.data.publish_time || '09:00').slice(0, 5),
      cover_image_url: settingsRes.data.cover_image_url || '/og-image.png',
    } : null)
    setTopics(topicsRes.data || [])
    setRuns(runsRes.data || [])
    setDefaultNotes(await loadDefaultNotes())
    if (Array.isArray(categoriesRes.data) && categoriesRes.data.length) {
      setCategories(categoriesRes.data)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const counts = useMemo(() => {
    const base = { queued: 0, processing: 0, done: 0, failed: 0 }
    for (const topic of topics || []) {
      if (base[topic.status] !== undefined) base[topic.status] += 1
    }
    return base
  }, [topics])

  const monthSuccesses = useMemo(() => {
    const now = new Date()
    return (runs || []).filter((run) => {
      if (run.result !== 'success') return false
      const date = new Date(run.started_at)
      return date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth()
    }).length
  }, [runs])

  const shownTopics = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return (topics || []).filter((topic) => {
      if (!needle) return true
      return `${topic.focus_keyword || ''} ${topic.category || ''} ${topic.status || ''}`
        .toLowerCase().includes(needle)
    })
  }, [topics, q])

  const lastRun = runs[0] || null

  const saveSettings = async () => {
    if (!settings) return
    setBusy('settings')
    const patch = {
      enabled: true,
      auto_publish: true,
      interval_days: Math.min(30, Math.max(1, Number(settings.interval_days) || 7)),
      monthly_limit: Math.min(31, Math.max(1, Number(settings.monthly_limit) || 4)),
      publish_time: settings.publish_time || '09:00',
      cover_image_url: clean(settings.cover_image_url) || '/og-image.png',
    }
    const { error } = await supabase.from('auto_blog_settings').update(patch).eq('id', 1)
    setBusy('')
    if (error) {
      toast(error.message, true)
      return
    }
    setSettings((current) => ({ ...current, ...patch }))
    toast('Settings saved. Auto Blog & Auto-publish hamesha ON rehenge.')
    load()
  }

  const runNow = async (retryTopic = null) => {
    if (busy) return
    if (!(topics || []).length) {
      toast('Pehle kam se kam ek topic add karo (keyword aur 3-5 experience notes).', true)
      return
    }
    setBusy('run')
    try {
      if (retryTopic) {
        const minOrder = Math.min(0, ...(topics || []).map((topic) => Number(topic.sort_order) || 0))
        const { error } = await supabase.from('blog_topics')
          .update({ status: 'queued', error_message: null, sort_order: minOrder - 1 })
          .eq('id', retryTopic.id)
        if (error) throw error
      }
      const data = await callAutoBlog({ trigger: 'manual' })
      if (data.result === 'skipped') {
        if (data.reason === 'no-topics') {
          toast('Pehle kam se kam ek topic add karo (keyword aur 3-5 experience notes).', true)
        } else {
          toast(data.message || `Run skipped: ${data.reason}`, true)
        }
      } else if (data.status === 'published') {
        toast(`Blog auto-publish ho gaya: ${data.slug}`)
      } else {
        toast(`Draft ban gaya${data.needs_review ? ' — review needed' : ''}. Blog Agent me kholkar check karo.`)
      }
    } catch (error) {
      toast(agentErrorHelp(error), true)
    } finally {
      setBusy('')
      load()
    }
  }

  const startNew = () => {
    const fromDefault = filledNotes(defaultNotes)
    const notes = fromDefault.length >= 3
      ? fromDefault
      : paddedNotes(recentTopicNotes(topics))
    setForm({ ...blankTopic(categories), experience_notes: notes })
    setCoverPreview(null)
    setEditingNotes(true)
    setSaveAsDefault(true)
    setRequeueAfterSave(false)
  }

  const loadSavedNotes = async (topicId) => {
    const { data, error } = await supabase
      .from('auto_blog_notes')
      .select('experience_notes')
      .eq('topic_id', topicId)
      .maybeSingle()
    if (error) console.error('Failed to load saved notes:', error.message)
    return data?.experience_notes || null
  }

  const startEdit = async (topic) => {
    const savedNotes = await loadSavedNotes(topic.id)
    const notes = savedNotes || (Array.isArray(topic.experience_notes)
      ? topic.experience_notes.map((note) => clean(note))
      : [])
    setForm({
      ...topic,
      experience_notes: notes.length >= 3 ? notes : [...notes, '', '', ''].slice(0, 3),
      cover_image_url: topic.cover_image_url || '',
    })
    setCoverPreview(topic.cover_image_url || null)
    setEditingNotes(true)
    setSaveAsDefault(true)
    setRequeueAfterSave(topic.status === 'done' || topic.status === 'failed')
  }

  const saveTopic = async () => {
    const problem = topicProblem(form)
    if (problem) {
      toast(problem, true)
      return
    }
    setBusy('topic')
    const notes = form.experience_notes.map(clean).filter(Boolean)
    const body = {
      focus_keyword: clean(form.focus_keyword),
      experience_notes: notes,
      target_reader: clean(form.target_reader),
      language: form.language,
      category: clean(form.category),
      cover_image_url: clean(form.cover_image_url) || null,
    }
    let topicId = form.id

    if (topicId) {
      const { error } = await supabase.from('blog_topics').update(body).eq('id', topicId)
      if (error) {
        setBusy('')
        toast(error.message, true)
        return
      }
      if (requeueAfterSave) {
        const { error: requeueError } = await supabase.from('blog_topics').update({
          status: 'queued',
          error_message: null,
        }).eq('id', topicId)
        if (requeueError) toast(requeueError.message, true)
      }
    } else {
      const { data, error } = await supabase.from('blog_topics').insert({
        ...body,
        status: 'queued',
        sort_order: Math.max(0, ...(topics || []).map((topic) => Number(topic.sort_order) || 0)) + 1,
      }).select('id').single()
      if (error) {
        setBusy('')
        toast(error.message, true)
        return
      }
      topicId = data.id
    }

    // Save experience notes to auto_blog_notes table
    const { error: notesError } = await supabase
      .from('auto_blog_notes')
      .upsert({
        topic_id: topicId,
        experience_notes: notes,
      }, { onConflict: 'topic_id' })
    if (notesError) {
      console.error('Failed to save experience notes:', notesError.message)
    }

    let defaultSaveFailed = false
    if (saveAsDefault) {
      const { error: defaultError } = await supabase
        .from('auto_blog_default_notes')
        .upsert({
          id: 1,
          experience_notes: notes,
        }, { onConflict: 'id' })
      if (defaultError) {
        defaultSaveFailed = true
        console.error('Failed to save default notes:', defaultError.message)
      } else {
        setDefaultNotes(notes)
      }
    }

    setBusy('')
    const savedMsg = form.id
      ? (requeueAfterSave ? 'Topic save kar ke queue me daal diya.' : 'Topic updated')
      : 'Topic queue me add ho gaya'
    if (defaultSaveFailed) {
      toast('Topic save ho gaya, lekin default notes save nahi hue — pehle supabase/default-notes.sql run karo.', true)
    } else {
      toast(savedMsg)
    }
    setForm(null)
    setCoverPreview(null)
    load()
  }

  const removeTopic = async (topic) => {
    if (!confirm(`Delete topic “${topic.focus_keyword}”?`)) return
    const { error } = await supabase.from('blog_topics').delete().eq('id', topic.id)
    if (error) toast(error.message, true)
    else toast('Topic deleted')
    load()
  }

  const moveTopic = async (topic, direction) => {
    const list = [...(topics || [])]
    const index = list.findIndex((item) => item.id === topic.id)
    const target = index + direction
    if (index < 0 || target < 0 || target >= list.length) return
    ;[list[index], list[target]] = [list[target], list[index]]
    const results = await Promise.all(list.map((item, position) => (
      supabase.from('blog_topics').update({ sort_order: position }).eq('id', item.id)
    )))
    const bad = results.find((result) => result.error)
    if (bad) toast(bad.error.message, true)
    load()
  }

  const addBulk = async () => {
    const { rows, errors } = parseBulk(bulkText)
    setBulkError(errors.join('\n'))
    if (!rows.length) {
      if (!errors.length) setBulkError('Kam se kam ek topic line likho.')
      return
    }
    if (errors.length) return

    setBusy('bulk')
    const base = Math.max(0, ...(topics || []).map((topic) => Number(topic.sort_order) || 0))
    const payload = rows.map((topic, index) => ({
      ...topic,
      status: 'queued',
      sort_order: base + index + 1,
    }))
    const { error } = await supabase.from('blog_topics').insert(payload)
    setBusy('')
    if (error) {
      toast(error.message, true)
      return
    }
    toast(`${rows.length} topics queue me add ho gaye`)
    setBulkText('')
    setBulkError('')
    setBulkOpen(false)
    load()
  }

  const setNote = (index, value) => {
    setForm((current) => ({
      ...current,
      experience_notes: current.experience_notes.map((note, noteIndex) => (noteIndex === index ? value : note)),
    }))
  }

  const handleCoverUpload = async (event) => {
    const file = event.target.files[0]
    if (!file) return
    setCoverUploadBusy(true)
    try {
      const url = await uploadCoverImage(file)
      setForm((current) => ({ ...current, cover_image_url: url }))
      setCoverPreview(url)
    } catch (error) {
      toast(error.message, true)
    } finally {
      setCoverUploadBusy(false)
      event.target.value = ''
    }
  }

  const handleCoverUrlChange = (url) => {
    setForm((current) => ({ ...current, cover_image_url: url }))
    setCoverPreview(url || null)
  }

  const removeCover = () => {
    setForm((current) => ({ ...current, cover_image_url: '' }))
    setCoverPreview(null)
  }

  const toggleEditNotes = () => {
    setEditingNotes((prev) => !prev)
  }

  if (err) {
    return (
      <div className="card empty">
        <b>Auto Blog load nahi hua.</b>
        <p>{err}</p>
        <p>Supabase SQL Editor me <code>supabase/auto-blog-enhancements.sql</code> run karo, phir reload karo.</p>
      </div>
    )
  }

  if (!settings) return <p>Loading…</p>

  return (
    <>
      <div className="card form auto-settings">
        <div className="section-title">
          <h3>Auto Blog Settings</h3>
          <p>Queue se AI blog banega, draft review hoga aur auto-publish hoga. Auto Blog & Auto-publish hamesha ON rehte hain.</p>
        </div>

        <div className="auto-toggles">
          <label className="auto-toggle">
            <span>
              <b>Auto Blog</b>
              <small>Cron queue se naya blog banayega.</small>
            </span>
            <span className="switch on always-on" aria-label="Auto Blog always ON" title="Always ON">
              <span />
              <span className="always-badge">Always ON</span>
            </span>
          </label>

          <label className="auto-toggle">
            <span>
              <b>Auto-publish</b>
              <small>Blog auto-publish hoga jab saare conditions pass honge.</small>
            </span>
            <span className="switch on always-on" aria-label="Auto-publish always ON" title="Always ON">
              <span />
              <span className="always-badge">Always ON</span>
            </span>
          </label>
        </div>

        <div className="card field-warn auto-warning">
          <b>Auto-publish warning:</b> Facts Checked checkbox automatic tick nahi hoga. Publish hone par bhi
          “Facts checked nahi hain” warning review notes me dikhegi. Sirf tab publish hoga jab saare SEO checks
          pass hon, content 800+ words ho, focus keyword sahi jagah ho, koi TODO/placeholder na ho aur
          Facts-to-Check list 5 items se zyada na ho.
        </div>

        <div className="grid-2">
          <div className="field">
            <label htmlFor="auto-interval">Kitne din me ek blog</label>
            <input
              id="auto-interval"
              type="number"
              min={1}
              max={30}
              value={settings.interval_days}
              onChange={(event) => setSettings((current) => ({ ...current, interval_days: event.target.value }))}
            />
            <span className="field-help">Default 7 din. Manual “Run now” is interval ko bypass karta hai.</span>
          </div>
          <div className="field">
            <label htmlFor="auto-monthly">Per month maximum blogs</label>
            <input
              id="auto-monthly"
              type="number"
              min={1}
              max={31}
              value={settings.monthly_limit}
              onChange={(event) => setSettings((current) => ({ ...current, monthly_limit: event.target.value }))}
            />
            <span className="field-help">Is month me {monthSuccesses} blog already generate hue hain.</span>
          </div>
          <div className="field">
            <label htmlFor="auto-time">Preferred publish time</label>
            <input
              id="auto-time"
              type="time"
              value={settings.publish_time}
              onChange={(event) => setSettings((current) => ({ ...current, publish_time: event.target.value }))}
            />
            <span className="field-help">Cron isi time par chalta hai (Asia/Kolkata).</span>
          </div>
          <div className="field">
            <label htmlFor="auto-cover">Default cover image URL</label>
            <input
              id="auto-cover"
              value={settings.cover_image_url}
              onChange={(event) => setSettings((current) => ({ ...current, cover_image_url: event.target.value }))}
              placeholder="/og-image.png"
            />
            <span className="field-help">AI cover nahi banata, isliye yahi fallback use hota hai.</span>
          </div>
        </div>

        <div className="actions">
          <button type="button" className="btn" onClick={saveSettings} disabled={!!busy}>
            {busy === 'settings' ? 'Saving…' : 'Save settings'}
          </button>
          <span className="field-help">pg_cron enable hona chahiye. Settings save karte hi cron job reschedule hota hai.</span>
        </div>
      </div>

      <div className="auto-stats">
        <div className="stat"><b>{counts.queued}</b><span>Queued topics</span></div>
        <div className="stat"><b>{counts.processing}</b><span>Processing</span></div>
        <div className="stat"><b>{counts.failed}</b><span>Failed</span></div>
        <div className="stat"><b>{monthSuccesses}/{settings.monthly_limit}</b><span>This month</span></div>
      </div>

      <div className="bar auto-bar">
        <input className="search" placeholder="Search queue…" aria-label="Search topic queue" value={q} onChange={(event) => setQ(event.target.value)} />
        <div className="actions">
          <button type="button" className="btn" onClick={() => runNow()} disabled={!!busy}>
            {busy === 'run' ? 'Running…' : '▶ Run now'}
          </button>
          <button type="button" className="btn ghost" onClick={startNew} disabled={!!busy}>+ Add topic</button>
          <button type="button" className="btn ghost" onClick={() => setBulkOpen((value) => !value)} disabled={!!busy}>
            {bulkOpen ? 'Hide bulk add' : 'Bulk add'}
          </button>
        </div>
      </div>

      <div className="grid-2 auto-status">
        <div className="card">
          <h3>Last run</h3>
          {!lastRun ? <p>Abhi koi run nahi hua.</p> : (
            <div className="run-detail">
              <span className={`status-pill status-${lastRun.result === 'success' ? 'published' : lastRun.result === 'failed' ? 'failed' : 'queued'}`}>
                {lastRun.result}
              </span>
              <b>{lastRun.topic_keyword || 'Global run'}</b>
              <span>{formatDateTime(lastRun.started_at)}</span>
              {lastRun.duration_ms != null && <span>{Math.round(lastRun.duration_ms / 1000)}s</span>}
              {lastRun.error_message && <p className="field-error-text">{lastRun.error_message}</p>}
            </div>
          )}
        </div>
        <div className="card">
          <h3>Next run</h3>
          <p className="auto-next">{nextRunLabel(settings, runs, topics)}</p>
          <p className="field-help">Daily cron chalta hai; function interval days aur monthly limit khud enforce karta hai.</p>
        </div>
      </div>

      {form && (
        <div className="card form auto-form">
          <div className="section-title">
            <h3>{form.id ? 'Edit topic' : 'Add topic'}</h3>
            <p>3–5 real experience notes zaroori hain. AI inke bahar kuch invent nahi karega.</p>
          </div>
          <div className="grid-2">
            <div className="field">
              <label>Focus keyword (2–5 words)</label>
              <input value={form.focus_keyword} onChange={(event) => setForm({ ...form, focus_keyword: event.target.value })} placeholder="e.g. ai video editing" />
            </div>
            <div className="field">
              <label>Target reader</label>
              <input value={form.target_reader} onChange={(event) => setForm({ ...form, target_reader: event.target.value })} placeholder="e.g. small business owners in India" />
            </div>
            <div className="field">
              <label>Category</label>
              <select value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })}>
                <option value="">Choose a category</option>
                {categories.map((category) => <option key={category.id || category.name} value={category.name}>{category.name}</option>)}
              </select>
            </div>
            <div className="field">
              <label>Language</label>
              <select value={form.language} onChange={(event) => setForm({ ...form, language: event.target.value })}>
                {LANGUAGES.map((language) => <option key={language}>{language}</option>)}
              </select>
            </div>
          </div>

          {editingNotes ? (
            <>
              <div className="field">
                <div className="field-head">
                  <label>Experience notes (3–5, each 15+ characters)</label>
                  <span className={'counter ' + (form.experience_notes.filter((note) => clean(note)).length >= 3 ? 'good' : 'bad')}>
                    {form.experience_notes.filter((note) => clean(note)).length}/5
                  </span>
                </div>
                <div className="repeat-list">
                  {form.experience_notes.map((note, index) => (
                    <div className="repeat-row" key={`topic-note-${index}`}>
                      <span className="repeat-index">{index + 1}</span>
                      <textarea rows={2} value={note} onChange={(event) => setNote(index, event.target.value)} placeholder="What did you actually do, see or learn?" />
                      <button
                        type="button"
                        className="btn ghost sm"
                        onClick={() => setForm({ ...form, experience_notes: form.experience_notes.filter((_, noteIndex) => noteIndex !== index) })}
                        disabled={form.experience_notes.length <= 3}
                        aria-label={`Remove note ${index + 1}`}
                      >×</button>
                    </div>
                  ))}
                </div>
                <button
                  type="button"
                  className="btn ghost sm"
                  onClick={() => setForm({ ...form, experience_notes: [...form.experience_notes, ''] })}
                  disabled={form.experience_notes.length >= 5}
                >+ Add note</button>
              </div>
              <div className="field">
                <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input
                    type="checkbox"
                    checked={saveAsDefault}
                    onChange={(event) => setSaveAsDefault(event.target.checked)}
                  />
                  <span>Ye notes default ke roop me save karo</span>
                </label>
                <span className="field-help">Checked rahega to Save par ye notes naye topics ke liye default ban jayenge.</span>
              </div>
            </>
          ) : (
            <>
              <div className="card saved-notes">
                <div className="saved-notes-head">
                  <h4>Saved experience notes</h4>
                  <button type="button" className="btn ghost sm" onClick={toggleEditNotes}>Edit notes</button>
                </div>
                <ul>
                  {form.experience_notes.map((note, index) => (
                    <li key={index}><span className="note-index">{index + 1}.</span> {clean(note)}</li>
                  ))}
                </ul>
                <p className="field-help">Ye notes is topic ke saath permanently save hain.</p>
              </div>
            </>
          )}

          <div className="field">
            <label>Cover image (optional)</label>
            <div className="imgfield">
              {coverPreview && (
                <div className="cover-preview">
                  <img src={coverPreview} alt="Cover preview" />
                  <button type="button" className="btn ghost sm" onClick={removeCover}>Remove</button>
                </div>
              )}
              <input
                placeholder="Image URL ya upload karo"
                value={form.cover_image_url || ''}
                onChange={(event) => handleCoverUrlChange(event.target.value)}
              />
              <label className="btn ghost">
                {coverUploadBusy ? 'Uploading…' : coverPreview ? 'Replace image' : 'Upload image'}
                <input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={handleCoverUpload} disabled={coverUploadBusy} />
              </label>
              <span className="field-help">JPG, PNG, WebP — max 2MB. Khaali chhodne par default cover use hoga.</span>
            </div>
          </div>

          {form.id && (form.status === 'done' || form.status === 'failed') && (
            <div className="field">
              <label className="btn ghost" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input
                  type="checkbox"
                  checked={requeueAfterSave}
                  onChange={(event) => setRequeueAfterSave(event.target.checked)}
                />
                <span>Save ke baad topic ko phir se queue me daalo (Requeue)</span>
              </label>
              <span className="field-help">Done ya Failed topic ko dobara process karne ke liye status 'queued' kar doonga.</span>
            </div>
          )}

          <div className="actions">
            <button type="button" className="btn" onClick={saveTopic} disabled={!!busy}>
              {busy === 'topic' ? 'Saving…' : form.id ? 'Save topic' : 'Add to queue'}
            </button>
            <button type="button" className="btn ghost" onClick={() => { setForm(null); setCoverPreview(null); setEditingNotes(false) }}>Cancel</button>
          </div>
        </div>
      )}

      {bulkOpen && (
        <div className="card form auto-form">
          <div className="section-title">
            <h3>Bulk add topics</h3>
            <p>Ek line = ek topic. Format: <code>keyword | note1 ; note2 ; note3 | target reader | category | language</code></p>
          </div>
          <textarea rows={6} value={bulkText} onChange={(event) => setBulkText(event.target.value)} placeholder={BULK_EXAMPLE} />
          <div className="actions">
            <button type="button" className="btn" onClick={addBulk} disabled={!!busy}>{busy === 'bulk' ? 'Adding…' : 'Add all topics'}</button>
            <button type="button" className="btn ghost" onClick={() => { setBulkText(BULK_EXAMPLE); setBulkError('') }}>Use example</button>
            <button type="button" className="btn ghost" onClick={() => { setBulkOpen(false); setBulkError('') }}>Cancel</button>
          </div>
          {bulkError && <pre className="bulk-error">{bulkError}</pre>}
        </div>
      )}

      {counts.failed > 0 && (
        <div className="card field-warn auto-failed">
          <b>{counts.failed} failed topic{counts.failed === 1 ? '' : 's'}:</b> neeche Retry dabao. Retry topic ko queue me daal kar turant run karega.
          <ul>
            {(topics || []).filter((topic) => topic.status === 'failed').map((topic) => (
              <li key={`failed-${topic.id}`}>
                <span>{topic.focus_keyword}</span>
                {topic.error_message && <small>{topic.error_message}</small>}
                <button type="button" className="btn ghost sm" onClick={() => runNow(topic)} disabled={!!busy}>Retry</button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="card auto-queue">
        <div className="outline-head">
          <h3>Topic Queue</h3>
          <span className="field-help">{shownTopics.length}/{topics?.length || 0} topics</span>
        </div>
        {topics === null ? <p>Loading…</p> : shownTopics.length === 0 ? (
          <div className="empty">
            <p>Queue khaali hai. “+ Add topic” ya “Bulk add” se topics banao.</p>
          </div>
        ) : (
          <div className="queue-list">
            {shownTopics.map((topic) => (
              <div className="queue-row" key={topic.id}>
                <div className="queue-main">
                  <b>{topic.focus_keyword}</b>
                  <span className={`status-pill status-${topic.status}`}>{STATUS_LABEL[topic.status] || topic.status}</span>
                  <span className="queue-meta">
                    {topic.category} · {(Array.isArray(topic.experience_notes) ? topic.experience_notes : []).length} notes · {topic.language}
                  </span>
                  {topic.error_message && <small className="field-error-text">{topic.error_message}</small>}
                </div>
                <div className="queue-actions">
                  <div className="reorder">
                    <button type="button" className="btn ghost sm" onClick={() => moveTopic(topic, -1)} disabled={topics.indexOf(topic) === 0} aria-label="Move up">↑</button>
                    <button type="button" className="btn ghost sm" onClick={() => moveTopic(topic, 1)} disabled={topics.indexOf(topic) === topics.length - 1} aria-label="Move down">↓</button>
                  </div>
                  {topic.status === 'failed' && (
                    <button type="button" className="btn ghost sm" onClick={() => runNow(topic)} disabled={!!busy}>Retry</button>
                  )}
                  <button type="button" className="btn ghost sm" onClick={() => startEdit(topic)}>Edit</button>
                  <button type="button" className="btn danger sm" onClick={() => removeTopic(topic)}>Delete</button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card auto-runs">
        <div className="outline-head">
          <h3>Recent runs</h3>
          <button type="button" className="btn ghost sm" onClick={load}>Refresh</button>
        </div>
        {runs.length === 0 ? <p>Abhi koi run log nahi hai.</p> : (
          <div className="run-list">
            {runs.slice(0, 12).map((run) => (
              <div className="run-row" key={run.id}>
                <span className={`status-pill status-${run.result === 'success' ? 'published' : run.result === 'failed' ? 'failed' : 'queued'}`}>{run.result}</span>
                <b>{run.topic_keyword || '—'}</b>
                <span>{formatDateTime(run.started_at)}</span>
                {run.duration_ms != null && <span>{Math.round(run.duration_ms / 1000)}s</span>}
                {run.error_message && <small className="field-error-text">{run.error_message}</small>}
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  )
}