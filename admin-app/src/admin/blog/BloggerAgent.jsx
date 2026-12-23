import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { callBloggerAgent } from './api'
import { clean, formatDateTime } from './checks'

const LANGUAGES = ['English', 'Hindi', 'Hinglish']
const FREQUENCIES = ['daily', '3-times-week']

const STATUS_LABEL = { pending: 'Pending', processing: 'Processing', done: 'Done', failed: 'Failed' }
const POST_STATUS_LABEL = { draft: 'Draft', live: 'Live', failed: 'Failed' }

export default function BloggerAgent({ toast }) {
  const [settings, setSettings] = useState(null)
  const [topics, setTopics] = useState(null)
  const [posts, setPosts] = useState([])
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState('')
  const [topicText, setTopicText] = useState('')
  const [notesText, setNotesText] = useState('')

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
  }, [])

  useEffect(() => { load() }, [load])

  const counts = useMemo(() => {
    const base = { pending: 0, processing: 0, done: 0, failed: 0 }
    for (const t of topics || []) if (base[t.status] !== undefined) base[t.status] += 1
    return base
  }, [topics])

  const saveSettings = async () => {
    if (!settings) return
    setBusy('settings')
    const notes = notesText.split('\n').map(clean).filter(Boolean)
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
    }
    const { error } = await supabase.from('blogger_settings').update(patch).eq('id', 1)
    setBusy('')
    if (error) { toast(error.message, true); return }
    setSettings((c) => ({ ...c, ...patch, experience_notes: notes }))
    toast('Settings saved. Auto-run & Auto-publish always ON.')
    load()
  }

  const addTopic = async () => {
    const t = clean(topicText)
    if (!t) { toast('Topic likho pehle.', true); return }
    setBusy('topic-add')
    const { error } = await supabase.from('blogger_topics').insert({ topic: t, source: 'user', status: 'pending' })
    setBusy('')
    if (error) { toast(error.message, true); return }
    setTopicText('')
    toast('Topic added.')
    load()
  }

  const removeTopic = async (topic) => {
    if (!confirm(`Delete topic “${topic.topic}”?`)) return
    const { error } = await supabase.from('blogger_topics').delete().eq('id', topic.id)
    toast(error ? error.message : 'Deleted', !!error)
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
                  <b>{t.topic}</b>
                  <span className={`status-pill status-${t.status}`}>{STATUS_LABEL[t.status] || t.status}</span>
                  <span className="queue-meta">{t.source === 'ai' ? 'AI-generated' : 'Manual'} · {formatDateTime(t.created_at)}</span>
                  {t.error_message && <small className="field-error-text">{t.error_message}</small>}
                </div>
                <div className="queue-actions">
                  <button type="button" className="btn danger sm" onClick={() => removeTopic(t)} disabled={!!busy}>Delete</button>
                </div>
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
