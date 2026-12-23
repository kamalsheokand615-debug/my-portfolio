import React, { useEffect, useState, useCallback, useId } from 'react'
import {
  supabase,
  supabaseMissing,
  supabaseMissingMessage,
} from '../lib/supabase'
import Blogs from './blog/Blogs'
import AutoBlog from './blog/AutoBlog'
import BloggerAgent from './blog/BloggerAgent'
import './admin.css'
import './blog/blog.css'

// Local static server: ../portfolio/. On Vercel set VITE_PORTFOLIO_URL to the portfolio site URL.
const PORTFOLIO_URL = import.meta.env.VITE_PORTFOLIO_URL || '../portfolio/'

// ---- Har section ki config: yahan se form aur list apne aap bante hain ----
const SECTIONS = {
  skills: {
    label: 'Skills & Tools', table: 'skills', title: 'title', sub: 'category', flag: 'visible',
    fields: [
      ['title', 'Skill name', 'text'], ['category', 'Category', 'text'],
      ['level', 'Level (0-100)', 'number'], ['icon_url', 'Icon', 'image'],
      ['sort_order', 'Order', 'number'], ['visible', 'Show on portfolio', 'toggle'],
    ],
  },
  projects: {
    label: 'Projects', table: 'projects', title: 'title', sub: 'live_url', flag: 'visible', img: 'image_url',
    fields: [
      ['title', 'Project title', 'text'], ['description', 'Description', 'textarea'],
      ['problem', 'Problem', 'textarea'], ['outcome', 'Outcome', 'textarea'],
      ['image_url', 'Cover image', 'image'], ['live_url', 'Live link', 'url'],
      ['github_url', 'GitHub link', 'url'],
      ['tags', 'Tags (comma separated)', 'tags'], ['sort_order', 'Order', 'number'],
      ['visible', 'Show on portfolio', 'toggle'],
    ],
  },
  certifications: {
    label: 'Certifications', table: 'certifications', title: 'title', sub: 'issuer', flag: 'visible', img: 'image_url',
    fields: [
      ['title', 'Certificate name', 'text'], ['issuer', 'Issued by', 'text'],
      ['issued_on', 'Date', 'date'], ['image_url', 'Certificate image', 'image'],
      ['link', 'Verify link', 'url'], ['sort_order', 'Order', 'number'],
      ['visible', 'Show on portfolio', 'toggle'],
    ],
  },
  coding_profiles: {
    label: 'Coding Profiles', table: 'coding_profiles', title: 'platform', sub: 'url', flag: 'visible',
    fields: [
      ['platform', 'Platform (GitHub, LinkedIn...)', 'text'], ['url', 'Profile link', 'url'],
      ['username', 'Username', 'text'], ['sort_order', 'Order', 'number'],
      ['visible', 'Show on portfolio', 'toggle'],
    ],
  },
}

// Certifications table khaali ho to admin ek click me ye starter rows add kar sakta hai.
const FALLBACK_CERTS = [
  { title: 'Digital Marketing with AI', link: 'https://www.linkedin.com/in/kamal-sheokand-615-' },
  { title: 'SEO Fundamentals', link: 'https://www.linkedin.com/in/kamal-sheokand-615-' },
  { title: 'Generative AI Basics', link: 'https://www.linkedin.com/in/kamal-sheokand-615-' },
]

const SETTINGS_FIELDS = [
  ['name', 'Your name', 'text'], ['tagline', 'Tagline', 'text'], ['bio', 'About you', 'textarea-lg'],
  ['photo_url', 'Profile photo', 'image'], ['resume_url', 'Resume (PDF link)', 'url'],
  ['email', 'Email', 'text'], ['phone', 'Phone', 'text'],
  ['primary_color', 'Theme color', 'color'],
]

const NAV = [
  ['dashboard', 'Dashboard'], ['settings', 'Hero & About'],
  ...Object.entries(SECTIONS).map(([k, v]) => [k, v.label]),
  ['blogs', 'Blog Agent'], ['blogger', 'Blogger Agent'], ['autoblog', 'Auto Blog'], ['messages', 'Messages'], ['media', 'Media Library'],
]

// ---- Chhote helpers ----
function useToast() {
  const [t, setT] = useState(null)
  const show = (msg, bad) => { setT({ msg, bad }); setTimeout(() => setT(null), 2800) }
  return [t, show]
}

const MAX_UPLOAD = 5 * 1024 * 1024

async function uploadImage(file) {
  if (!file) throw new Error('Choose an image first')
  if (!file.type.startsWith('image/')) throw new Error('Only image files are allowed')
  if (file.size > MAX_UPLOAD) throw new Error('Image must be smaller than 5 MB')
  const path = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${file.name.replace(/[^\w.-]/g, '_')}`
  const { error } = await supabase.storage.from('media').upload(path, file)
  if (error) throw error
  return supabase.storage.from('media').getPublicUrl(path).data.publicUrl
}

function Field({ def, value, onChange, toast }) {
  const [key, label, type] = def
  const [busy, setBusy] = useState(false)
  const fid = useId()
  const set = (v) => onChange(key, v)
  let input
  if (type === 'textarea' || type === 'textarea-lg')
    input = <textarea id={fid} rows={type === 'textarea' ? 3 : 9} value={value ?? ''} onChange={(e) => set(e.target.value)} />
  else if (type === 'toggle')
    input = (
      <button type="button" className={'switch' + (value ? ' on' : '')} onClick={() => set(!value)} aria-label={label} aria-pressed={!!value}>
        <span />
      </button>
    )
  else if (type === 'tags')
    input = <input id={fid} value={(value || []).join(', ')} onChange={(e) => set(e.target.value.split(',').map((s) => s.trim()).filter(Boolean))} />
  else if (type === 'image')
    input = (
      <div className="imgfield">
        {value && <img src={value} alt="" />}
        <input id={fid} placeholder="Image link ya upload karo" value={value ?? ''} onChange={(e) => set(e.target.value)} />
        <label className="btn ghost">
          {busy ? 'Uploading…' : 'Upload'}
          <input type="file" accept="image/*" hidden onChange={async (e) => {
            const f = e.target.files[0]; if (!f) return
            setBusy(true)
            try { set(await uploadImage(f)) } catch (err) { toast(err.message, true) }
            setBusy(false)
            e.target.value = ''
          }} />
        </label>
      </div>
    )
  else
    input = <input id={fid} type={type === 'number' ? 'number' : type === 'date' ? 'date' : type === 'color' ? 'color' : type === 'url' ? 'url' : 'text'}
      value={value ?? ''} onChange={(e) => set(type === 'number' ? Number(e.target.value) : e.target.value)} />
  return <div className={'field' + (type === 'toggle' ? ' row' : '')}><label htmlFor={type === 'toggle' ? undefined : fid}>{label}</label>{input}</div>
}

// ---- Login ----
function Login() {
  const [email, setEmail] = useState(''), [pw, setPw] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const go = async (e) => {
    e.preventDefault()
    setBusy(true); setErr('')
    const { error } = await supabase.auth.signInWithPassword({ email, password: pw }, {
      redirectTo: window.location.origin,
    })
    if (error) setErr(error.message)
    setBusy(false)
  }
  return (
    <div className="login">
      <form onSubmit={go} className="card">
        <h1>Portfolio Admin</h1>
        <p>Apna portfolio yahan se manage karo.</p>
        <input type="email" placeholder="Email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <input type="password" placeholder="Password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} required />
        {err && <div className="err" role="alert">{err}</div>}
        <button className="btn" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </div>
  )
}

// ---- Dashboard ----
function Dashboard({ go }) {
  const [n, setN] = useState({})
  useEffect(() => {
    const tables = ['skills', 'projects', 'certifications', 'coding_profiles', 'blogs']
    Promise.all([
      ...tables.map((t) => supabase.from(t).select('*', { count: 'exact', head: true })),
      supabase.from('messages').select('*', { count: 'exact', head: true }).eq('is_read', false),
      supabase.from('blogs').select('*', { count: 'exact', head: true }).eq('needs_review', true),
    ]).then((r) => setN(Object.fromEntries([...tables, 'unread', 'review'].map((k, i) => [k, r[i].count ?? 0]))))
  }, [])
  const cards = [
    ['projects', 'Projects'], ['skills', 'Skills'], ['certifications', 'Certifications'],
    ['coding_profiles', 'Coding profiles'], ['blogs', 'Blog posts'], ['unread', 'Unread messages'],
    ['review', 'Review needed'],
  ]
  return (
    <>
      {n.review > 0 && (
        <button type="button" className="card field-warn review-banner" onClick={() => go('blogs')}>
          <b>{n.review} blog post{n.review === 1 ? '' : 's'} need review.</b>
          <span>Auto Blog se bane drafts / unchecked facts dekhne ke liye click karo.</span>
        </button>
      )}
      <div className="stats">
        {cards.map(([k, l]) => (
          <button key={k} className="stat" onClick={() => go(k === 'unread' ? 'messages' : k === 'review' ? 'blogs' : k)}>
            <b>{n[k] ?? '–'}</b><span>{l}</span>
          </button>
        ))}
      </div>
      <div className="card">
        <h3>Shuruat kaise karein</h3>
        <p>Left menu se koi bhi section kholo, content add ya edit karo aur Save dabao. Portfolio me change turant dikhega. Kisi item ko chhupana ho to uska “Show on portfolio” switch band kar do.</p>
      </div>
    </>
  )
}

// ---- Settings (single row) ----
function Settings({ toast }) {
  const [v, setV] = useState(null)
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    supabase.from('site_settings').select('*').eq('id', 1).single().then(({ data, error }) => {
      if (error) setErr(error.message); else setV(data)
      setLoading(false)
    })
  }, [])
  if (loading) return <p>Loading…</p>
  if (!v) return <div className="card empty">{err || 'Settings row not found. Run supabase-setup.sql first.'}</div>
  const save = async () => {
    setBusy(true)
    const { error } = await supabase.from('site_settings').update({ ...v, updated_at: new Date() }).eq('id', 1)
    toast(error ? error.message : 'Saved', !!error)
    setBusy(false)
  }
  return (
    <div className="card form">
      {SETTINGS_FIELDS.map((d) => <Field key={d[0]} def={d} value={v[d[0]]} onChange={(k, x) => setV({ ...v, [k]: x })} toast={toast} />)}
      <button className="btn" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button>
    </div>
  )
}

// ---- Generic CRUD list + form ----
function Crud({ cfg, toast }) {
  const [rows, setRows] = useState(null), [edit, setEdit] = useState(null), [q, setQ] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [importing, setImporting] = useState(false)
  const canOrder = (cfg.order || 'sort_order') === 'sort_order'
  const load = useCallback(async () => {
    const order = cfg.order || 'sort_order'
    const { data, error } = await supabase.from(cfg.table).select('*').order(order, { ascending: order === 'sort_order' })
    if (error) { setErr(error.message); setRows([]); return }
    setErr('')
    setRows(data || [])
  }, [cfg])
  useEffect(() => { setRows(null); setEdit(null); load() }, [load])

  const save = async () => {
    setBusy(true)
    const { id, created_at, ...body } = edit
    const { error } = id ? await supabase.from(cfg.table).update(body).eq('id', id) : await supabase.from(cfg.table).insert(body)
    setBusy(false)
    if (error) return toast(error.message, true)
    toast('Saved'); setEdit(null); load()
  }
  const remove = async (r) => {
    if (!confirm('Ye item delete kar du?')) return
    const { error } = await supabase.from(cfg.table).delete().eq('id', r.id)
    toast(error ? error.message : 'Deleted', !!error); load()
  }
  const flip = async (r) => {
    const { error } = await supabase.from(cfg.table).update({ [cfg.flag]: !r[cfg.flag] }).eq('id', r.id)
    if (error) toast(error.message, true)
    load()
  }
  const move = async (r, dir) => {
    const list = rows || []
    const i = list.findIndex((x) => x.id === r.id), j = i + dir
    if (i < 0 || j < 0 || j >= list.length) return
    const updates = list.map((x, idx) => ({ id: x.id, sort_order: idx }))
    ;[updates[i].sort_order, updates[j].sort_order] = [updates[j].sort_order, updates[i].sort_order]
    const results = await Promise.all(updates.map((u) => supabase.from(cfg.table).update({ sort_order: u.sort_order }).eq('id', u.id)))
    const bad = results.find((x) => x.error)
    if (bad) toast(bad.error.message, true)
    load()
  }
  const importFallbackCerts = async () => {
    setImporting(true)
    const existing = new Set((rows || []).map((r) => r[cfg.title]))
    const baseOrder = Math.max(0, ...(rows || []).map((r) => Number(r.sort_order) || 0))
    const missing = FALLBACK_CERTS.filter((c) => !existing.has(c.title)).map((c, i) => ({
      title: c.title, issuer: null, issued_on: null, image_url: '', link: c.link, sort_order: baseOrder + i + 1, visible: true,
    }))
    if (!missing.length) {
      setImporting(false)
      toast('Fallback certificates already added')
      return
    }
    const { error } = await supabase.from(cfg.table).insert(missing)
    setImporting(false)
    toast(error ? error.message : `${missing.length} certificates added`, !!error)
    if (!error) load()
  }

  if (edit) return (
    <div className="card form">
      <h3>{edit.id ? 'Edit' : 'Add new'} · {cfg.label}</h3>
      {cfg.fields.map((d) => <Field key={d[0]} def={d} value={edit[d[0]]} onChange={(k, x) => setEdit({ ...edit, [k]: x })} toast={toast} />)}
      <div className="actions">
        <button className="btn" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button>
        <button className="btn ghost" onClick={() => setEdit(null)}>Cancel</button>
      </div>
    </div>
  )

  const newRow = () => {
    const blank = Object.fromEntries(cfg.fields.map((f) => [f[0], f[2] === 'toggle' ? cfg.flag === f[0] && f[0] === 'visible' : f[2] === 'tags' ? [] : f[2] === 'number' ? 0 : '']))
    if (canOrder) blank.sort_order = Math.max(0, ...(rows || []).map((r) => Number(r.sort_order) || 0)) + 1
    setEdit(blank)
  }

  const shown = (rows || []).filter((r) => (r[cfg.title] || '').toLowerCase().includes(q.toLowerCase()))
  return (
    <>
      <div className="bar">
        <input className="search" placeholder="Search…" aria-label="Search items" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn" onClick={newRow}>Add new</button>
      </div>
      {err && <div className="card empty">Could not load {cfg.label}: {err}</div>}
      {rows === null ? <p>Loading…</p> : shown.length === 0 ? (
        <div className="card empty">
          <p>{q ? 'No matching items.' : 'Abhi kuch nahi hai. “Add new” dabakar pehla item banao.'}</p>
          {!q && !err && cfg.table === 'certifications' && (
            <button className="btn" style={{ marginTop: 14 }} onClick={importFallbackCerts} disabled={importing}>
              {importing ? 'Adding…' : 'Add 3 fallback certificates'}
            </button>
          )}
        </div>
      ) : (
        <div className="list">
          {shown.map((r) => (
            <div className="item" key={r.id}>
              {cfg.img && r[cfg.img] ? <img src={r[cfg.img]} alt="" /> : <div className="ph" />}
              <div className="txt"><b>{r[cfg.title]}</b><span>{r[cfg.sub]}</span></div>
              {canOrder && !q && (
                <div className="reorder">
                  <button type="button" className="btn ghost sm" onClick={() => move(r, -1)} disabled={rows.indexOf(r) === 0} aria-label="Move up" title="Move up">↑</button>
                  <button type="button" className="btn ghost sm" onClick={() => move(r, 1)} disabled={rows.indexOf(r) === rows.length - 1} aria-label="Move down" title="Move down">↓</button>
                </div>
              )}
              <button type="button" className={'switch' + (r[cfg.flag] ? ' on' : '')} onClick={() => flip(r)} aria-label="Show or hide" aria-pressed={!!r[cfg.flag]}><span /></button>
              <button className="btn ghost sm" onClick={() => setEdit(r)}>Edit</button>
              <button className="btn danger sm" onClick={() => remove(r)}>Delete</button>
            </div>
          ))}
        </div>
      )}
    </>
  )
}

// ---- Messages ----
function Messages({ toast }) {
  const [rows, setRows] = useState([])
  const [q, setQ] = useState('')
  const load = () => supabase.from('messages').select('*').order('created_at', { ascending: false }).then(({ data, error }) => {
    if (error) toast(error.message, true)
    setRows(data || [])
  })
  useEffect(() => { load() }, [])
  const unread = rows.filter((m) => !m.is_read).length
  const markAll = async () => {
    const { error } = await supabase.from('messages').update({ is_read: true }).eq('is_read', false)
    if (error) toast(error.message, true); else toast('All messages marked read')
    load()
  }
  const shown = rows.filter((m) => `${m.name || ''} ${m.email || ''} ${m.message || ''}`.toLowerCase().includes(q.toLowerCase()))
  return (
    <>
      <div className="bar">
        <input className="search" placeholder="Search messages…" aria-label="Search messages" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn ghost" onClick={markAll} disabled={!unread}>{unread ? `Mark all read (${unread})` : 'All read'}</button>
      </div>
      {rows.length === 0 ? <div className="card empty">Abhi koi message nahi aaya.</div> : shown.length === 0 ? (
        <div className="card empty">No messages match “{q}”.</div>
      ) : (
        <div className="list">
          {shown.map((m) => (
            <div className={'card msg' + (m.is_read ? '' : ' unread')} key={m.id}>
              <div className="top"><b>{m.name}</b><a href={`mailto:${m.email}`}>{m.email}</a><span>{new Date(m.created_at).toLocaleString()}</span></div>
              <p>{m.message}</p>
              <div className="actions">
                <button className="btn ghost sm" onClick={async () => { await supabase.from('messages').update({ is_read: !m.is_read }).eq('id', m.id); load() }}>
                  {m.is_read ? 'Mark unread' : 'Mark read'}
                </button>
                <button className="btn danger sm" onClick={async () => { if (confirm('Delete message?')) { await supabase.from('messages').delete().eq('id', m.id); toast('Deleted'); load() } }}>Delete</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  )
}

// ---- Media Library ----
function Media({ toast }) {
  const [files, setFiles] = useState([])
  const [busy, setBusy] = useState(false)
  const load = () => supabase.storage.from('media').list('', { sortBy: { column: 'created_at', order: 'desc' } }).then(({ data }) => setFiles(data || []))
  useEffect(() => { load() }, [])
  const url = (n) => supabase.storage.from('media').getPublicUrl(n).data.publicUrl
  const shown = files.filter((f) => f.name !== '.emptyFolderPlaceholder')
  return (
    <>
      <div className="bar">
        <span className="muted">{shown.length} file{shown.length === 1 ? '' : 's'}</span>
        <label className={'btn' + (busy ? ' disabled' : '')}>{busy ? 'Uploading…' : 'Upload image'}
          <input type="file" accept="image/*" hidden disabled={busy} onChange={async (e) => {
            const f = e.target.files[0]; if (!f) return
            setBusy(true)
            try { await uploadImage(f); toast('Uploaded'); load() } catch (err) { toast(err.message, true) }
            setBusy(false); e.target.value = ''
          }} />
        </label>
      </div>
      {shown.length === 0 ? <div className="card empty">Media library khali hai. Pehli image upload karo.</div> : (
        <div className="grid">
          {shown.map((f) => (
            <div className="card thumb" key={f.name}>
              <img src={url(f.name)} alt={f.name} loading="lazy" />
              <div className="actions">
                <button className="btn ghost sm" onClick={() => { navigator.clipboard.writeText(url(f.name)); toast('Link copied') }}>Copy link</button>
                <button className="btn danger sm" onClick={async () => { if (!confirm('Delete this image?')) return; await supabase.storage.from('media').remove([f.name]); load() }}>Delete</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  )
}

// ---- Shell ----
export default function Admin() {
  const [session, setSession] = useState(undefined)
  const [page, setPage] = useState('dashboard')
  const [open, setOpen] = useState(false)
  const [toastObj, toast] = useToast()
  useEffect(() => {
    if (supabaseMissing) return
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s))
    return () => data.subscription.unsubscribe()
  }, [])
  if (supabaseMissing) {
    return (
      <div className="card empty" style={{ padding: 24, maxWidth: 560, margin: '40px auto' }}>
        <b>Supabase settings nahi hain.</b>
        <p>{supabaseMissingMessage}</p>
        <p>
          Vercel project Settings → Environment Variables mein dono variables (VITE_SUPABASE_URL aur
          VITE_SUPABASE_ANON_KEY) add karo, phir Redeploy dabao. Koi key code mein hardcode nahi hai.
        </p>
      </div>
    )
  }
  if (session === undefined) return null
  if (!session) return <Login />

  const go = (p) => { setPage(p); setOpen(false) }
  const label = NAV.find((n) => n[0] === page)?.[1] || 'Dashboard'
  let body
  if (page === 'dashboard') body = <Dashboard go={go} />
  else if (page === 'settings') body = <Settings toast={toast} />
else if (page === 'blogs') body = <Blogs toast={toast} />
else if (page === 'blogger') body = <BloggerAgent toast={toast} />
else if (page === 'autoblog') body = <AutoBlog toast={toast} />
  else if (page === 'messages') body = <Messages toast={toast} />
  else if (page === 'media') body = <Media toast={toast} />
  else body = <Crud key={page} cfg={SECTIONS[page]} toast={toast} />

  return (
    <div className="shell">
      <aside id="admin-nav" className={open ? 'open' : ''} aria-label="Admin navigation">
        <div className="brand">Portfolio Admin</div>
        <nav>{NAV.map(([k, l]) => <button key={k} className={page === k ? 'on' : ''} aria-current={page === k ? 'page' : undefined} onClick={() => go(k)}>{l}</button>)}</nav>
        <a className="out" href={PORTFOLIO_URL} target="_blank" rel="noopener">View portfolio ↗</a>
        <button className="out" onClick={() => supabase.auth.signOut()}>Sign out</button>
      </aside>
      {open && <div className="scrim" onClick={() => setOpen(false)} />}
      <main>
        <header>
          <button className="burger" onClick={() => setOpen(true)} aria-label="Menu" aria-controls="admin-nav" aria-expanded={open}>☰</button>
          <h2>{label}</h2>
        </header>
        <section className={page === 'blogs' || page === 'autoblog' || page === 'blogger' ? 'wide' : ''}>{body}</section>
      </main>
      {toastObj && <div className={'toast' + (toastObj.bad ? ' bad' : '')} role="status" aria-live="polite">{toastObj.msg}</div>}
    </div>
  )
}
