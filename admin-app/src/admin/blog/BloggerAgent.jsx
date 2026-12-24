import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { callBloggerAgent } from './api'
import { clean, formatDateTime } from './checks'

const LANGUAGES = ['English', 'Hindi', 'Hinglish']
const FREQUENCIES = ['daily', '3-times-week']

const STATUS_LABEL = { pending: 'Pending', processing: 'Processing', done: 'Done', failed: 'Failed' }
const POST_STATUS_LABEL = { draft: 'Draft', live: 'Live', failed: 'Failed' }

const IMAGES_BUCKET = 'blogger-images'
const MAX_IMAGE_BYTES = 2 * 1024 * 1024

function validateImageFile(file) {
  if (!file) return 'Koi image nahi hai.'
  const allowed = ['image/jpeg', 'image/png', 'image/webp']
  if (!allowed.includes(file.type)) return 'Sirf jpg, png ya webp image upload karo.'
  if (file.size > MAX_IMAGE_BYTES) return 'Image 2 MB se bada ho sakta nahi.'
  return null
}

async function uploadBloggerImage(file) {
  const path = `blogger/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${file.name.replace(/[^\w.-]/g, '_')}`
  const { error } = await supabase.storage.from(IMAGES_BUCKET).upload(path, file, { cacheControl: '3600' })
  if (error) throw error
  return supabase.storage.from(IMAGES_BUCKET).getPublicUrl(path).data.publicUrl
}

export default function BloggerAgent({ toast }) {
  const [settings, setSettings] = useState(null)
  const [topics, setTopics] = useState(null)
  const [posts, setPosts] = useState([])
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState('')
  const [topicText, setTopicText] = useState('')
  const [notesText, setNotesText] = useState('')
  const [topicCoverUrl, setTopicCoverUrl] = useState('')
  const [topicCoverFile, setTopicCoverFile] = useState(null)
  const [topicCoverPreview, setTopicCoverPreview] = useState(null)
  const [defaultCoverUrl, setDefaultCoverUrl] = useState('')
  const [defaultCoverFile, setDefaultCoverFile] = useState(null)
  const [defaultCoverPreview, setDefaultCoverPreview] = useState(null)
  const [coverBusy, setCoverBusy] = useState(false)
  const [editingCoverId, setEditingCoverId] = useState(null)
  const [editingCoverUrl, setEditingCoverUrl] = useState('')
  const [editingCoverPreview, setEditingCoverPreview] = useState(null)
  const [editingCoverFile, setEditingCoverFile] = useState(null)
  const defaultCoverInitRef = useRef(false)

  const load = useCallback(async () => {
    const [settingsRes, topicsRes, postsRes] = await Promise.all([
      supabase.from('blogger_settings').select('*').eq('id', 1).maybeSingle(),
      supabase.from('blogger_topics').select('*').order('created_at', { ascending: false }),
      supabase.from('blogger_posts').select('*').order('created_at', { ascending: false }).limit(50),
    ])
    const firstError = settingsRes.error || topicsRes.error || postsRes.error
    if (firstError) {
      setErr(firstError.message)
      setTopics(topicsRes.data || [])
      setPosts(postsRes.data || [])
      return
    }
    setErr('')
    const s = settingsRes.data
    setSettings(s ? {
      ...s,
      experience_notes: Array.isArray(s.experience_notes) ? s.experience_notes : [],
      publish_time: String(s.publish_time || '09:00').slice(0, 5),
    } : null)
    setTopics(topicsRes.data || [])
    setPosts(postsRes.data || [])
    if (s && Array.isArray(s.experience_notes)) {
      setNotesText(s.experience_notes.join('\n'))
    }
    if (s && !defaultCoverInitRef.current) {
      defaultCoverInitRef.current = true
      setDefaultCoverUrl(s.default_cover_image_url || '')
      setDefaultCoverPreview(s.default_cover_image_url || null)
    }
  }, [])

  useEffect(() => { load() }, [load])

  function revokePreview(url) {
    if (typeof url === 'string' && url.startsWith('blob:')) URL.revokeObjectURL(url)
  }

  function onTopicFile(file) {
    const err = validateImageFile(file)
    if (err) { toast(err, true); return }
    revokePreview(topicCoverPreview)
    setTopicCoverFile(file)
    setTopicCoverUrl('')
    setTopicCoverPreview(URL.createObjectURL(file))
  }

  function onTopicUrl(value) {
    setTopicCoverUrl(value)
    setTopicCoverFile(null)
    setTopicCoverPreview(value || null)
  }

  function onDefaultFile(file) {
    const err = validateImageFile(file)
    if (err) { toast(err, true); return }
    revokePreview(defaultCoverPreview)
    setDefaultCoverFile(file)
    setDefaultCoverUrl('')
    setDefaultCoverPreview(URL.createObjectURL(file))
  }

  function onDefaultUrl(value) {
    setDefaultCoverUrl(value)
    setDefaultCoverFile(null)
    setDefaultCoverPreview(value || null)
  }

  function onEditingFile(file) {
    const err = validateImageFile(file)
    if (err) { toast(err, true); return }
    revokePreview(editingCoverPreview)
    setEditingCoverFile(file)
    setEditingCoverUrl('')
    setEditingCoverPreview(URL.createObjectURL(file))
  }

  function onEditingUrl(value) {
    setEditingCoverUrl(value)
    setEditingCoverFile(null)
    setEditingCoverPreview(value || null)
  }

  function startEditingCover(t) {
    setEditingCoverId(t.id)
    setEditingCoverUrl(t.cover_image_url || '')
    setEditingCoverFile(null)
    setEditingCoverPreview(t.cover_image_url || null)
  }

  const counts = useMemo(() => {
    const base = { pending: 0, processing: 0, done: 0, failed: 0 }
    for (const t of topics || []) if (base[t.status] !== undefined) base[t.status] += 1
    return base
  }, [topics])

  const saveSettings = async () => {
    if (!settings) return
    setBusy('settings')
    const notes = notesText.split('\n').map(clean).filter(Boolean)

    let finalDefaultUrl = defaultCoverUrl || ''
    if (defaultCoverFile) {
      setCoverBusy(true)
      try {
        finalDefaultUrl = await uploadBloggerImage(defaultCoverFile)
      } catch (err) {
        setCoverBusy(false)
        toast(err.message || 'Upload fail hua', true)
        setBusy('')
        return
      }
      setCoverBusy(false)
    }

    const patch = {
      niche: clean(settings.niche),
      language: settings.language,
      experience_notes: notes,
      posts_per_run: Math.min(5, Math.max(1, Number(settings.posts_per_run) || 1)),
      schedule_frequency: settings.schedule_frequency,
      publish_time: settings.publish_time || '09:00',
      draft_mode: !!settings.draft_mode,
      auto_run: true,
      auto_publish: true,
      add_cover_image: settings.add_cover_image !== false,
      default_cover_image_url: finalDefaultUrl,
    }
    const { error } = await supabase.from('blogger_settings').update(patch).eq('id', 1)
    setBusy('')
    if (error) { toast(error.message, true); return }
    setDefaultCoverUrl(finalDefaultUrl)
    setDefaultCoverPreview(finalDefaultUrl || null)
    setDefaultCoverFile(null)
    setSettings((c) => ({ ...c, ...patch, experience_notes: notes }))
    toast('Settings saved. Auto-run & Auto-publish always ON.')
    load()
  }

  const addTopic = async () => {
    const t = clean(topicText)
    if (!t) { toast('Topic likho pehle.', true); return }
    setBusy('topic-add')
    let coverUrl = topicCoverUrl || ''
    if (topicCoverFile) {
      setCoverBusy(true)
      try {
        coverUrl = await uploadBloggerImage(topicCoverFile)
      } catch (err) {
        setCoverBusy(false)
        toast(err.message || 'Upload fail hua', true)
        setBusy('')
        return
      }
      setCoverBusy(false)
    }
    const { error } = await supabase.from('blogger_topics').insert({ topic: t, source: 'user', status: 'pending', cover_image_url: coverUrl })
    setBusy('')
    if (error) { toast(error.message, true); return }
    setTopicText('')
    setTopicCoverUrl('')
    setTopicCoverFile(null)
    setTopicCoverPreview(null)
    toast('Topic added.')
    load()
  }

  const removeTopic = async (topic) => {
    if (!confirm(`Delete topic “${topic.topic}”?`)) return
    const { error } = await supabase.from('blogger_topics').delete().eq('id', topic.id)
    toast(error ? error.message : 'Deleted', !!error)
    load()
  }

  const saveTopicCover = async () => {
    if (!editingCoverId) return
    setBusy('cover-save')
    let coverUrl = editingCoverUrl || ''
    if (editingCoverFile) {
      setCoverBusy(true)
      try {
        coverUrl = await uploadBloggerImage(editingCoverFile)
      } catch (err) {
        setCoverBusy(false)
        toast(err.message || 'Upload fail hua', true)
        setBusy('')
        return
      }
      setCoverBusy(false)
    }
    const { error } = await supabase.from('blogger_topics').update({ cover_image_url: coverUrl }).eq('id', editingCoverId)
    setBusy('')
    if (error) { toast(error.message, true); return }
    setEditingCoverId(null)
    setEditingCoverUrl('')
    setEditingCoverFile(null)
    setEditingCoverPreview(null)
    toast('Cover image update ho gaya.')
    load()
  }

  const clearTopicCover = async (topic) => {
    if (!confirm('Is topic ka cover image hata do?')) return
    const { error } = await supabase.from('blogger_topics').update({ cover_image_url: '' }).eq('id', topic.id)
    toast(error ? error.message : 'Cover image hata diya', !!error)
    load()
  }

  const runNow = async () => {
    if (busy) return
    setBusy('run')
    try {
      const data = await callBloggerAgent({ trigger: 'manual' })
      if (data.result === 'skipped') {
        toast(data.message || `Skipped: ${data.reason}`, true)
      } else if (data.results && data.results.length) {
        const live = data.results.filter((r) => r.status === 'live').length
        const draft = data.results.filter((r) => r.status === 'draft').length
        const failed = data.results.filter((r) => r.status === 'failed').length
        toast(`Run done — Live: ${live}, Draft: ${draft}, Failed: ${failed}${failed ? ' (next schedule retry)' : ''}`, failed > 0)
      } else {
        toast('Run complete.')
      }
    } catch (error) {
      toast(error?.message || 'Run failed', true)
    } finally {
      setBusy('')
      load()
    }
  }

  if (err) {
    return (
      <div className="card empty">
        <b>Blogger Agent load nahi hua.</b>
        <p>{err}</p>
        <p>Supabase SQL Editor me <code>supabase/blogger-schema.sql</code> run karo, phir reload karo.</p>
      </div>
    )
  }
  if (!settings) return <p>Loading…</p>

  return (
    <>
      <div className="card form auto-settings">
        <div className="section-title">
          <h3>Blogger Agent Settings</h3>
          <p>Posts automatically blogger.com par jayenge. Auto-run & Auto-publish hamesha ON.</p>
        </div>

        <div className="auto-toggles">
          <label className="auto-toggle">
            <span><b>Auto-run</b><small>Cron se automatic chalega.</small></span>
            <span className="switch on always-on" aria-label="Auto-run always ON" title="Always ON"><span /><span className="always-badge">Always ON</span></span>
          </label>
          <label className="auto-toggle">
            <span><b>Auto-publish (Live)</b><small>Posts live publish honge.</small></span>
            <span className="switch on always-on" aria-label="Auto-publish always ON" title="Always ON"><span /><span className="always-badge">Always ON</span></span>
          </label>
        </div>

        <div className="grid-2">
          <div className="field">
            <label>Niche</label>
            <input value={settings.niche || ''} onChange={(e) => setSettings((c) => ({ ...c, niche: e.target.value }))} placeholder="e.g. digital marketing, AI, video editing" />
          </div>
          <div className="field">
            <label>Language</label>
            <select value={settings.language} onChange={(e) => setSettings((c) => ({ ...c, language: e.target.value }))}>
              {LANGUAGES.map((l) => <option key={l}>{l}</option>)}
            </select>
          </div>
          <div className="field">
            <label>Posts per run</label>
            <input type="number" min={1} max={5} value={settings.posts_per_run} onChange={(e) => setSettings((c) => ({ ...c, posts_per_run: e.target.value }))} />
          </div>
          <div className="field">
            <label>Schedule frequency</label>
            <select value={settings.schedule_frequency} onChange={(e) => setSettings((c) => ({ ...c, schedule_frequency: e.target.value }))}>
              <option value="daily">Daily</option>
              <option value="3-times-week">3 times per week (Mon/Wed/Fri)</option>
            </select>
          </div>
          <div className="field">
            <label>Time (IST)</label>
            <input type="time" value={settings.publish_time} onChange={(e) => setSettings((c) => ({ ...c, publish_time: e.target.value }))} />
          </div>
          <div className="field" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0 }}>
              <input type="checkbox" checked={!!settings.draft_mode} onChange={(e) => setSettings((c) => ({ ...c, draft_mode: e.target.checked }))} />
              <span>Draft mode (posts as drafts, not live)</span>
            </label>
          </div>
        </div>

        <div className="grid-2">
          <div className="field" style={{ gridColumn: '1 / -1' }}>
            <label>Default cover image (URL ya upload)</label>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <input value={defaultCoverUrl || ''} onChange={(e) => onDefaultUrl(e.target.value)} placeholder="https://... (ya khaali rakho)" style={{ flex: 1, minWidth: 200 }} />
              <label className="btn ghost sm">
                {coverBusy ? 'Uploading…' : 'Upload image'}
                <input type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={coverBusy}
                  onChange={(e) => { const f = e.target.files[0]; if (f) onDefaultFile(f); e.target.value = '' }} />
              </label>
              {defaultCoverPreview && (
                <div style={{ position: 'relative', width: 120, height: 60, border: '1px solid var(--line)', borderRadius: 8, overflow: 'hidden', background: '#eef2f2' }}>
                  <img src={defaultCoverPreview} alt="Default cover preview" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  {defaultCoverFile && (
                    <button type="button" className="btn danger sm" style={{ position: 'absolute', top: 2, right: 2, padding: '0 6px' }}
                      onClick={() => { setDefaultCoverFile(null); setDefaultCoverUrl(''); setDefaultCoverPreview(null) }} title="Remove new image">✕</button>
                  )}
                </div>
              )}
            </div>
            <span className="field-help">Jis topic ki apni image na ho, usme ye image lagegi. Jpg/png/webp, max 2 MB. URL khaali karne se default image hati hai.</span>
          </div>
          <div className="field" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0 }}>
              <input type="checkbox" checked={settings.add_cover_image !== false} onChange={(e) => setSettings((c) => ({ ...c, add_cover_image: e.target.checked }))} />
              <span>Add cover image in every post</span>
            </label>
            <span className="field-help">Default ON. OFF karo to post bina image ke publish hoga.</span>
          </div>
        </div>

        <div className="field">
          <label>Experience notes (ek baar save; baar-baar nahi poochhe jayenge)</label>
          <textarea rows={5} value={notesText} onChange={(e) => setNotesText(e.target.value)} placeholder="Ek line = ek note. Real experience." />
          <span className="field-help">Save ke baad ye notes har post ke liye reuse honge. Edit karke phir save kar sakte ho.</span>
        </div>

        <div className="actions">
          <button type="button" className="btn" onClick={saveSettings} disabled={busy === 'settings'}>
            {busy === 'settings' ? 'Saving…' : 'Save settings'}
          </button>
        </div>
      </div>

      <div className="auto-stats">
        <div className="stat"><b>{counts.pending}</b><span>Pending topics</span></div>
        <div className="stat"><b>{counts.processing}</b><span>Processing</span></div>
        <div className="stat"><b>{counts.done}</b><span>Done</span></div>
        <div className="stat"><b>{counts.failed}</b><span>Failed</span></div>
      </div>

      <div className="bar auto-bar">
        <input className="search" placeholder="Add topic…" value={topicText} onChange={(e) => setTopicText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') addTopic() }} />
        <div className="actions">
          <button type="button" className="btn ghost" onClick={addTopic} disabled={busy === 'topic-add'}>{busy === 'topic-add' ? 'Adding…' : '+ Add topic'}</button>
          <button type="button" className="btn" onClick={runNow} disabled={!!busy}>{busy === 'run' ? 'Running…' : '▶ Post now (test)'}</button>
        </div>
      </div>

      <div className="bar auto-bar topic-cover-bar">
        <span className="field-help" style={{ margin: 0, whiteSpace: 'nowrap' }}>Topic cover image (optional):</span>
        <input value={topicCoverUrl || ''} onChange={(e) => onTopicUrl(e.target.value)} placeholder="https://... image URL" style={{ flex: 1, minWidth: 180 }} />
        <label className="btn ghost sm">
          {coverBusy ? 'Uploading…' : 'Upload image'}
          <input type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={coverBusy}
            onChange={(e) => { const f = e.target.files[0]; if (f) onTopicFile(f); e.target.value = '' }} />
        </label>
        {topicCoverPreview && (
          <div style={{ position: 'relative', width: 90, height: 45, border: '1px solid var(--line)', borderRadius: 8, overflow: 'hidden', background: '#eef2f2' }}>
            <img src={topicCoverPreview} alt="Topic cover preview" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            <button type="button" className="btn danger sm" style={{ position: 'absolute', top: 0, right: 0, padding: '0 6px' }}
              onClick={() => { setTopicCoverFile(null); setTopicCoverUrl(''); setTopicCoverPreview(null) }} title="Remove cover">✕</button>
          </div>
        )}
      </div>

      <div className="card auto-queue">
        <div className="outline-head">
          <h3>Topics</h3>
          <span className="field-help">{topics?.length || 0} total</span>
        </div>
        {topics === null ? <p>Loading…</p> : (topics || []).length === 0 ? (
          <div className="empty"><p>Koi topic nahi. Agent khud bhi generate karega, ya upar se add karo.</p></div>
        ) : (
          <div className="queue-list">
            {(topics || []).map((t) => (
              <div className="queue-row" key={t.id}>
                <div className="queue-main">
                  {t.cover_image_url && <img src={t.cover_image_url} alt="" className="queue-cover-thumb" loading="lazy" />}
                  <b>{t.topic}</b>
                  <span className={`status-pill status-${t.status}`}>{STATUS_LABEL[t.status] || t.status}</span>
                  <span className="queue-meta">{t.source === 'ai' ? 'AI-generated' : 'Manual'} · {formatDateTime(t.created_at)}</span>
                  {t.error_message && <small className="field-error-text">{t.error_message}</small>}
                </div>
                <div className="queue-actions">
                  <button type="button" className="btn ghost sm" onClick={() => startEditingCover(t)} disabled={!!busy}>
                    {t.cover_image_url ? 'Edit cover' : '+ Cover'}
                  </button>
                  <button type="button" className="btn danger sm" onClick={() => removeTopic(t)} disabled={!!busy}>Delete</button>
                </div>
                {editingCoverId === t.id && (
                  <div className="queue-edit">
                    <input value={editingCoverUrl || ''} onChange={(e) => onEditingUrl(e.target.value)} placeholder="Image URL (https)" style={{ flex: 1, minWidth: 200 }} />
                    <label className="btn ghost sm">
                      {coverBusy ? 'Uploading…' : 'Upload image'}
                      <input type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={coverBusy}
                        onChange={(e) => { const f = e.target.files[0]; if (f) onEditingFile(f); e.target.value = '' }} />
                    </label>
                    {editingCoverPreview && <img src={editingCoverPreview} alt="" className="queue-cover-thumb" loading="lazy" />}
                    <div className="actions">
                      <button type="button" className="btn sm" onClick={saveTopicCover} disabled={coverBusy}>{coverBusy ? 'Saving…' : 'Save cover'}</button>
                      <button type="button" className="btn ghost sm" onClick={() => clearTopicCover(t)} disabled={!!busy}>Remove</button>
                      <button type="button" className="btn ghost sm" onClick={() => { setEditingCoverId(null); setEditingCoverUrl(''); setEditingCoverFile(null); setEditingCoverPreview(null) }}>Cancel</button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card auto-runs">
        <div className="outline-head">
          <h3>Posted blogs</h3>
          <button type="button" className="btn ghost sm" onClick={load}>Refresh</button>
        </div>
        {posts.length === 0 ? <p>Abhi koi post nahi hua.</p> : (
          <div className="run-list">
            {posts.map((p) => (
              <div className="run-row" key={p.id} style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', width: '100%' }}>
                  <span className={`status-pill status-${p.status === 'live' ? 'published' : p.status === 'failed' ? 'failed' : 'queued'}`}>{POST_STATUS_LABEL[p.status] || p.status}</span>
                  <b>{p.title}</b>
                  {p.cover_image_url ? (
                    <>
                      <img src={p.cover_image_url} alt="" className="queue-cover-thumb" loading="lazy" />
                      <span className="status-pill status-published">Cover: yes</span>
                    </>
                  ) : (
                    <span className="status-pill status-draft">Cover: no</span>
                  )}
                  <span style={{ marginLeft: 'auto', color: 'var(--mute)', fontSize: 13 }}>{formatDateTime(p.posted_at || p.created_at)}</span>
                </div>
                {p.blogger_url && (
                  <a href={p.blogger_url} target="_blank" rel="noopener" style={{ fontSize: 13, color: 'var(--accent)' }}>Open on Blogger ↗</a>
                )}
                {p.description && <small style={{ color: 'var(--mute)' }}>{p.description}</small>}
                {p.error_message && <small className="field-error-text">{p.error_message}</small>}
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  )
}
