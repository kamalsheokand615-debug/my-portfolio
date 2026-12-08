import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { blankBlog, formatDateTime, readingTime, slugify } from './checks'
import { IMAGE_FALLBACK } from './image'
import BlogEditor from './BlogEditor'

const PUBLIC_SITE = (import.meta.env.VITE_SITE_URL || 'https://kamal-sheokand-92.vercel.app').replace(/\/+$/, '')
const FALLBACK_CATEGORIES = ['Web Development', 'AI', 'Video Editing', 'Digital Marketing']
  .map((name) => ({ name, slug: slugify(name) }))

const FILTERS = [
  ['all', 'All'],
  ['draft', 'Draft'],
  ['scheduled', 'Scheduled'],
  ['published', 'Published'],
  ['review', 'Review needed'],
]

function statusLabel(status) {
  if (status === 'published') return 'Published'
  if (status === 'scheduled') return 'Scheduled'
  return 'Draft'
}

export default function Blogs({ toast }) {
  const [rows, setRows] = useState(null)
  const [categories, setCategories] = useState(FALLBACK_CATEGORIES)
  const [err, setErr] = useState('')
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState('all')
  const [editor, setEditor] = useState(null)
  const [seq, setSeq] = useState(0)
  const [catOpen, setCatOpen] = useState(false)
  const [catEdits, setCatEdits] = useState({})
  const [newCategory, setNewCategory] = useState('')

  const load = useCallback(async () => {
    let { data, error } = await supabase.from('blogs').select('*').order('updated_at', { ascending: false })
    if (error) {
      const fallback = await supabase.from('blogs').select('*').order('created_at', { ascending: false })
      data = fallback.data
      error = fallback.error
    }
    if (error) {
      setErr(error.message)
      setRows([])
      return
    }
    setErr('')
    setRows(data || [])
  }, [])

  const loadCategories = useCallback(async () => {
    const { data, error } = await supabase.from('categories').select('*').order('sort_order', { ascending: true })
    if (!error && Array.isArray(data) && data.length) {
      setCategories(data)
      setCatEdits({})
    }
  }, [])

  useEffect(() => {
    load()
    loadCategories()
  }, [load, loadCategories])

  const counts = useMemo(() => {
    const base = { all: rows?.length || 0, draft: 0, scheduled: 0, published: 0, noindex: 0, review: 0 }
    for (const row of rows || []) {
      if (base[row.status] !== undefined) base[row.status] += 1
      if (row.noindex) base.noindex += 1
      if (row.needs_review) base.review += 1
    }
    return base
  }, [rows])

  const shown = (rows || []).filter((row) => {
    if (filter === 'review' && !row.needs_review) return false
    if (filter !== 'all' && filter !== 'review' && row.status !== filter) return false
    const needle = q.toLowerCase().trim()
    if (!needle) return true
    return `${row.title || ''} ${row.focus_keyword || ''} ${row.category || ''} ${row.excerpt || ''}`
      .toLowerCase()
      .includes(needle)
  })

  const startNew = () => {
    setSeq((value) => value + 1)
    setEditor({ key: `new-${Date.now()}-${seq}`, blog: blankBlog(categories) })
  }

  const startEdit = (row) => {
    setSeq((value) => value + 1)
    setEditor({ key: `edit-${row.id}-${seq}`, blog: row })
  }

  const remove = async (row) => {
    if (!confirm(`Delete “${row.title || 'this post'}”? This cannot be undone.`)) return
    const { error } = await supabase.from('blogs').delete().eq('id', row.id)
    if (error) toast(error.message, true)
    else toast('Post deleted')
    load()
  }

  const catValue = (category, key) => catEdits[category.id]?.[key] ?? category[key]
  const setCatValue = (category, key, value) => {
    setCatEdits((current) => ({
      ...current,
      [category.id]: { ...(current[category.id] || {}), [key]: value },
    }))
  }

  const saveCategory = async (category) => {
    const name = String(catValue(category, 'name') || '').trim()
    const slug = slugify(catValue(category, 'slug') || name)
    if (!category.id) {
      toast('This category is not in the database yet. Add it with the box below.', true)
      return
    }
    if (!name || !slug) {
      toast('Category name and slug are required', true)
      return
    }
    const { error } = await supabase.from('categories').update({
      name,
      slug,
      visible: !!catValue(category, 'visible'),
    }).eq('id', category.id)
    if (error) toast(error.message, true)
    else toast('Category saved')
    loadCategories()
  }

  const addCategory = async () => {
    const name = newCategory.trim()
    if (!name) return
    const { error } = await supabase.from('categories').insert({
      name,
      slug: slugify(name),
      sort_order: categories.length + 1,
      visible: true,
    })
    if (error) toast(error.message, true)
    else {
      toast('Category added')
      setNewCategory('')
      loadCategories()
    }
  }

  const removeCategory = async (category) => {
    if (!category.id) {
      toast('This category is only a fallback option. Add real categories in Supabase first.', true)
      return
    }
    if (!confirm(`Delete category “${category.name}”? Existing posts keep the old category text.`)) return
    const { error } = await supabase.from('categories').delete().eq('id', category.id)
    if (error) toast(error.message, true)
    else toast('Category deleted')
    loadCategories()
  }

  if (editor) {
    return (
      <BlogEditor
        key={editor.key}
        initial={editor.blog}
        allBlogs={rows || []}
        categories={categories}
        toast={toast}
        onClose={() => { setEditor(null); load() }}
        onSaved={() => load()}
      />
    )
  }

  return (
    <>
      <div className="bar blog-bar">
        <input className="search" placeholder="Search title, keyword, category…" aria-label="Search blogs" value={q} onChange={(event) => setQ(event.target.value)} />
        <button type="button" className="btn" onClick={startNew}>+ New blog post</button>
      </div>

      <div className="chip-row" aria-label="Filter by status">
        {FILTERS.map(([key, label]) => (
          <button
            type="button"
            key={key}
            className={'chip' + (filter === key ? ' on' : '')}
            onClick={() => setFilter(key)}
          >
            {label} <span>{counts[key] ?? 0}</span>
          </button>
        ))}
        {counts.noindex > 0 && <span className="chip muted-chip">{counts.noindex} noindex</span>}
        <button type="button" className={'chip' + (catOpen ? ' on' : '')} onClick={() => setCatOpen((value) => !value)}>
          {catOpen ? 'Hide categories' : 'Manage categories'}
        </button>
      </div>

      {catOpen && (
        <div className="card form cat-panel">
          <div className="section-title">
            <h3>Categories</h3>
            <p>Shown as public filters on /blog. Deleting one does not change older posts that still use its name.</p>
          </div>
          <div className="repeat-list">
            {categories.map((category) => (
              <div className="cat-row" key={category.id || category.slug || category.name}>
                <input
                  value={catValue(category, 'name')}
                  onChange={(event) => setCatValue(category, 'name', event.target.value)}
                  aria-label="Category name"
                  placeholder="Category name"
                />
                <input
                  value={catValue(category, 'slug')}
                  onChange={(event) => setCatValue(category, 'slug', event.target.value)}
                  aria-label="Category slug"
                  placeholder="category-slug"
                />
                <label className="cat-visible">
                  <input
                    type="checkbox"
                    checked={!!catValue(category, 'visible')}
                    onChange={(event) => setCatValue(category, 'visible', event.target.checked)}
                  />
                  Visible
                </label>
                <button type="button" className="btn ghost sm" onClick={() => saveCategory(category)}>Save</button>
                <button type="button" className="btn danger sm" onClick={() => removeCategory(category)}>Delete</button>
              </div>
            ))}
          </div>
          <div className="cat-row">
            <input
              value={newCategory}
              onChange={(event) => setNewCategory(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter') addCategory() }}
              placeholder="New category name"
              aria-label="New category name"
            />
            <button type="button" className="btn sm" onClick={addCategory} disabled={!newCategory.trim()}>+ Add category</button>
          </div>
        </div>
      )}

      {err && (
        <div className="card empty">
          <b>Could not load blogs.</b>
          <p>{err}</p>
          <p>Run <code>supabase/blog-schema.sql</code> in the Supabase SQL Editor, then reload.</p>
        </div>
      )}

      {rows === null ? <p>Loading…</p> : !err && shown.length === 0 ? (
        <div className="card empty">
          <p>{rows.length === 0 ? 'No blog posts yet. Create the first one — the AI agent can draft it, but you review and publish.' : `No posts match ${filter === 'all' ? '' : `${filter === 'review' ? 'Review needed' : statusLabel(filter)} `}“${q}”.`}</p>
          {rows.length === 0 && <button type="button" className="btn" onClick={startNew}>+ New blog post</button>}
        </div>
      ) : !err && (
        <div className="blog-list">
          {shown.map((row) => {
            const cover = row.cover_image_url || row.cover_url
            const words = readingTime(row.content)
            return (
              <div className="blog-row" key={row.id}>
                <div className="blog-thumb">
                  <img
                    src={cover || IMAGE_FALLBACK}
                    alt=""
                    loading="lazy"
                    onError={(event) => { event.currentTarget.onerror = null; event.currentTarget.src = IMAGE_FALLBACK }}
                  />
                </div>
                <div className="blog-row-main">
                  <div className="blog-row-title">
                    <b>{row.title || 'Untitled post'}</b>
                    <span className={`status-pill status-${row.status || 'draft'}`}>{statusLabel(row.status)}</span>
                    {row.auto_generated && <span className="status-pill status-auto">auto</span>}
                    {row.needs_review && <span className="status-pill status-review">Review needed</span>}
                    {row.noindex && <span className="status-pill status-noindex">noindex</span>}
                  </div>
                  <div className="blog-row-meta">
                    <span>{row.category || 'No category'}</span>
                    {row.focus_keyword && <span>· {row.focus_keyword}</span>}
                    <span>· {words} min read</span>
                    <span>· {row.updated_at ? formatDateTime(row.updated_at) : 'Not saved yet'}</span>
                  </div>
                  {(row.excerpt || row.meta_description) && <p>{row.excerpt || row.meta_description}</p>}
                </div>
                <div className="blog-row-actions">
                  {row.status === 'published' && row.slug && (
                    <a className="btn ghost sm" href={`${PUBLIC_SITE}/blog/${row.slug}`} target="_blank" rel="noopener">View ↗</a>
                  )}
                  <button type="button" className="btn ghost sm" onClick={() => startEdit(row)}>Edit</button>
                  <button type="button" className="btn danger sm" onClick={() => remove(row)}>Delete</button>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </>
  )
}
