#!/usr/bin/env node
// Check the live Supabase setup used by the portfolio, admin and blog.
//
// Usage:
//   node scripts/check-setup.js
//
// Reads admin-app/.env (or SUPABASE_URL/SUPABASE_ANON_KEY from the
// environment). Only the public anon key is used, so this is safe to run
// locally and never needs a service-role key.

const fs = require('fs')
const path = require('path')

function loadEnv(file) {
  if (!fs.existsSync(file)) return
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (!match || process.env[match[1]]) continue
    process.env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2')
  }
}

loadEnv(path.join(__dirname, '..', 'admin-app', '.env'))

const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').replace(/\/+$/, '')
const key = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY

if (!url || !key) {
  console.error('Set SUPABASE_URL and SUPABASE_ANON_KEY, or create admin-app/.env first.')
  process.exit(1)
}

const headers = {
  apikey: key,
  Authorization: `Bearer ${key}`,
  Accept: 'application/json',
}

async function request(endpoint, options = {}) {
  const response = await fetch(`${url}${endpoint}`, { ...options, headers: { ...headers, ...options.headers } })
  const text = await response.text()
  let body = null
  try { body = text ? JSON.parse(text) : null } catch { /* keep text */ }
  return { status: response.status, body, text }
}

const results = []
const pass = (name, detail = '') => results.push({ state: 'pass', name, detail })
const fail = (name, detail = '') => results.push({ state: 'fail', name, detail })
const warn = (name, detail = '') => results.push({ state: 'warn', name, detail })

async function checkTable(name) {
  const result = await request(`/rest/v1/${name}?select=*&limit=1`)
  if (result.status === 200) {
    pass(`table public.${name}`)
    return true
  }
  const message = result.body?.message || result.text.slice(0, 120)
  fail(`table public.${name}`, message)
  return false
}

// Admin-only tables: anon gets 401/403 (or 200 with zero rows) when the table
// exists and RLS is protecting it. A missing table is a 404 from PostgREST.
async function checkProtectedTable(name) {
  const result = await request(`/rest/v1/${name}?select=*&limit=1`)
  if (result.status === 200 || result.status === 401 || result.status === 403) {
    pass(`table public.${name} (admin-only)`)
    return true
  }
  const message = result.body?.message || result.text.slice(0, 120)
  fail(`table public.${name}`, message)
  return false
}

async function main() {
  console.log(`Supabase setup check — ${url}\n`)

  const coreTables = ['site_settings', 'skills', 'projects', 'certifications', 'coding_profiles', 'blogs']
  const tableResults = await Promise.all(coreTables.map((name) => checkTable(name)))
  const tablesOk = Object.fromEntries(coreTables.map((name, index) => [name, tableResults[index]]))

  if (tablesOk.blogs) {
    const result = await request('/rest/v1/blogs?select=id,status&limit=1')
    if (result.status === 200) pass('blogs.status column (blog-schema.sql)')
    else fail('blogs.status column (blog-schema.sql)', result.body?.message || result.text.slice(0, 120))
  }

  const categories = await request('/rest/v1/categories?select=*&limit=1')
  if (categories.status === 200) pass('table public.categories (blog-schema.sql)')
  else fail('table public.categories (blog-schema.sql)', categories.body?.message || categories.text.slice(0, 120))

  const autoTables = ['auto_blog_settings', 'blog_topics', 'auto_blog_runs']
  const autoTableResults = await Promise.all(autoTables.map((name) => checkProtectedTable(name)))
  const autoTablesOk = autoTableResults.every(Boolean)

  if (tablesOk.blogs) {
    const result = await request('/rest/v1/blogs?select=id,auto_generated,needs_review,review_notes&limit=1')
    if (result.status === 200) pass('blogs auto/review columns (auto-blog-schema.sql)')
    else fail('blogs auto/review columns (auto-blog-schema.sql)', result.body?.message || result.text.slice(0, 120))
  }

  if (tablesOk.site_settings) {
    const result = await request('/rest/v1/site_settings?select=id&id=eq.1&limit=1')
    if (result.status === 200 && Array.isArray(result.body) && result.body.length) pass('site_settings row id=1')
    else warn('site_settings row id=1', 'Run supabase-setup.sql to seed it.')
  }

  if (tablesOk.certifications) {
    const result = await request('/rest/v1/certifications?select=id&limit=1')
    if (result.status === 200 && Array.isArray(result.body) && result.body.length === 0) {
      warn('certifications is empty', 'Hardcoded cards stay visible. Run supabase/certifications-seed.sql or use Admin → Certifications → Add 3 fallback certificates.')
    } else if (result.status === 200) {
      pass('certifications has rows')
    }
  }

  const media = await request('/storage/v1/object/list/media', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prefix: '', limit: 1 }),
  })
  if (media.status === 200) pass('storage bucket "media"')
  else fail('storage bucket "media"', media.body?.message || media.text.slice(0, 120))

  const fn = await request('/functions/v1/blog-agent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  })
  if (fn.status === 404) {
    fail('Edge Function blog-agent', 'Deploy it: npx supabase functions deploy blog-agent')
  } else if (fn.status === 401 || fn.status === 403) {
    pass('Edge Function blog-agent', 'deployed (JWT + admin required)')
  } else {
    pass('Edge Function blog-agent', `deployed (HTTP ${fn.status})`)
  }

  const autoFn = await request('/functions/v1/auto-blog', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  })
  if (autoFn.status === 404) {
    fail('Edge Function auto-blog', 'Deploy it: npx supabase functions deploy auto-blog')
  } else if (autoFn.status === 401 || autoFn.status === 403) {
    pass('Edge Function auto-blog', 'deployed (admin/cron auth required)')
  } else if (autoFn.status === 500 && autoFn.body?.code === 'MISSING_SUPABASE_ENV') {
    fail('Edge Function auto-blog', 'deployed but SUPABASE_SERVICE_ROLE_KEY is missing in Edge Function secrets')
  } else {
    pass('Edge Function auto-blog', `deployed (HTTP ${autoFn.status})`)
  }

  if (autoTablesOk && autoFn.status !== 404) {
    pass('Auto Blog setup', 'Queue, settings, run log and function are ready')
  }

  for (const result of results) {
    const mark = result.state === 'pass' ? '✓' : result.state === 'warn' ? '!' : '✗'
    console.log(`${mark} ${result.name}${result.detail ? ` — ${result.detail}` : ''}`)
  }

  const failed = results.filter((result) => result.state === 'fail').length
  const warned = results.filter((result) => result.state === 'warn').length
  console.log(`\n${results.length - failed - warned} passed, ${failed} failed, ${warned} warning${warned === 1 ? '' : 's'}`)
  if (failed) {
    console.log('Next: run supabase-setup.sql, supabase/blog-schema.sql, then supabase/auto-blog-schema.sql in the Supabase SQL Editor.')
    process.exitCode = 1
  }
}

main().catch((error) => {
  console.error('Setup check failed:', error.message)
  process.exitCode = 1
})
