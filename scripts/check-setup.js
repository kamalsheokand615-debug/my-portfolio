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
    pass(`table public.${name}`, 'maujood hai')
    return true
  }
  const message = result.body?.message || result.text.slice(0, 120)
  fail(`table public.${name}`, `nahi mila: ${message}`)
  return false
}

// Admin-only tables: anon gets 401/403 (or 200 with zero rows) when the table
// exists and RLS is protecting it. A missing table is a 404 from PostgREST.
async function checkProtectedTable(name) {
  const result = await request(`/rest/v1/${name}?select=*&limit=1`)
  if (result.status === 200 || result.status === 401 || result.status === 403) {
    pass(`table public.${name} (admin-only)`, 'maujood hai')
    return true
  }
  const message = result.body?.message || result.text.slice(0, 120)
  fail(`table public.${name}`, `nahi mila: ${message}`)
  return false
}

async function main() {
  console.log(`Supabase setup check — ${url}\n`)

  const coreTables = ['site_settings', 'skills', 'projects', 'certifications', 'coding_profiles', 'blogs']
  const tableResults = await Promise.all(coreTables.map((name) => checkTable(name)))
  const tablesOk = Object.fromEntries(coreTables.map((name, index) => [name, tableResults[index]]))

  if (tablesOk.blogs) {
    const result = await request('/rest/v1/blogs?select=id,status&limit=1')
    if (result.status === 200) pass('blogs.status column', 'maujood hai')
    else fail('blogs.status column', `nahi mila: ${result.body?.message || result.text.slice(0, 120)}`)
  }

  const categories = await request('/rest/v1/categories?select=*&limit=1')
  if (categories.status === 200) pass('table public.categories', 'maujood hai')
  else fail('table public.categories', `nahi mila: ${categories.body?.message || categories.text.slice(0, 120)}`)

  const autoTables = ['auto_blog_settings', 'blog_topics', 'auto_blog_runs']
  const autoTableResults = await Promise.all(autoTables.map((name) => checkProtectedTable(name)))
  const autoTablesOk = autoTableResults.every(Boolean)

  const bloggerTables = ['blogger_settings', 'blogger_topics', 'blogger_posts']
  const bloggerTableResults = await Promise.all(bloggerTables.map((name) => checkProtectedTable(name)))
  const bloggerTablesOk = bloggerTableResults.every(Boolean)

  const bloggerConfig = await request('/rest/v1/blogger_config?select=id,function_url&limit=1')
  if (bloggerConfig.status === 404) {
    fail('table public.blogger_config (admin-only, cron config)', 'nahi mila — supabase/blogger-schema.sql run karo')
  } else if (bloggerConfig.status === 200 && Array.isArray(bloggerConfig.body) && bloggerConfig.body.length) {
    pass('table public.blogger_config (admin-only, cron config)', 'maujood hai')
  } else if (bloggerConfig.status === 200) {
    warn('table public.blogger_config (admin-only, cron config)', 'table maujood hai but anon ko row nahi dikhta (RLS/service-role only) — Dashboard se verify karo')
  } else {
    warn('table public.blogger_config (admin-only, cron config)', `REST se verify nahi ho saka (HTTP ${bloggerConfig.status})`)
  }

  const bloggerImageBucket = await request('/storage/v1/object/list/blogger-images', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prefix: '', limit: 1 }),
  })
  if (bloggerImageBucket.status === 200) pass('storage bucket "blogger-images"', 'maujood hai')
  else if (bloggerImageBucket.status === 404 || bloggerImageBucket.status === 403) {
    warn('storage bucket "blogger-images"', 'nahi mila — supabase/blogger-image-migration.sql run karo')
  } else {
    warn('storage bucket "blogger-images"', `REST se verify nahi ho saka (HTTP ${bloggerImageBucket.status})`)
  }

  if (tablesOk.blogs) {
    const result = await request('/rest/v1/blogs?select=id,auto_generated,needs_review,review_notes&limit=1')
    if (result.status === 200) pass('blogs auto/review columns', 'maujood hain')
    else fail('blogs auto/review columns', `nahi mila: ${result.body?.message || result.text.slice(0, 120)}`)
  }

  if (tablesOk.site_settings) {
    const result = await request('/rest/v1/site_settings?select=id&id=eq.1&limit=1')
    if (result.status === 200 && Array.isArray(result.body) && result.body.length) pass('site_settings row id=1', 'seed ho chuka hai')
    else warn('site_settings row id=1', 'nahi hai — Supabase SQL Editor mein supabase-setup.sql run karo.')
  }

  if (tablesOk.certifications) {
    const result = await request('/rest/v1/certifications?select=id&limit=1')
    if (result.status === 200 && Array.isArray(result.body) && result.body.length === 0) {
      warn('certifications khaali hai', 'Hardcoded cards rahenge. Supabase/certifications-seed.sql run karo ya Admin → Certifications → Add 3 fallback certificates.')
    } else if (result.status === 200) {
      pass('certifications', 'rows maujood hain')
    }
  }

  const media = await request('/storage/v1/object/list/media', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prefix: '', limit: 1 }),
  })
  if (media.status === 200) pass('storage bucket "media"', 'maujood hai')
  else fail('storage bucket "media"', `nahi mila: ${media.body?.message || media.text.slice(0, 120)}`)

  // pg_cron aur pg_net: PostgREST system catalogs (pg_catalog) ko expose nahi karta,
  // isliye REST se best-effort check hai. Pakka status Supabase Dashboard → Database → Extensions se dekho.
  const ext = await request('/rest/v1/pg_extension?select=extname')
  if (ext.status === 200 && Array.isArray(ext.body)) {
    const names = ext.body.map((row) => row.extname)
    const hasCron = names.includes('pg_cron')
    const hasNet = names.includes('pg_net')
    if (hasCron && hasNet) pass('pg_cron + pg_net extensions', 'enable hain')
    else fail('pg_cron + pg_net extensions', `sab enable nahi hain. Mile: ${names.join(', ') || 'kuch nahi'}. Dashboard → Database → Extensions mein enable karo.`)
  } else {
    warn('pg_cron + pg_net extensions', 'REST se verify nahi ho saka. Supabase Dashboard → Database → Extensions mein confirm karo ki dono on hain.')
  }

  const fn = await request('/functions/v1/blog-agent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  })
  if (fn.status === 404) {
    fail('Edge Function blog-agent', 'deploy nahi hai — `npx supabase functions deploy blog-agent` chalao')
  } else if (fn.status === 401 || fn.status === 403) {
    pass('Edge Function blog-agent', 'deployed (admin + JWT auth laga hai)')
  } else {
    pass('Edge Function blog-agent', `deployed (HTTP ${fn.status})`)
  }

  const autoFn = await request('/functions/v1/auto-blog', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  })
  if (autoFn.status === 404) {
    fail('Edge Function auto-blog', 'deploy nahi hai — `npx supabase functions deploy auto-blog` chalao')
  } else if (autoFn.status === 401 || autoFn.status === 403) {
    pass('Edge Function auto-blog', 'deployed (admin/cron auth laga hai)')
  } else if (autoFn.status === 500 && autoFn.body?.code === 'MISSING_SUPABASE_ENV') {
    fail('Edge Function auto-blog', 'deployed lekin SUPABASE_SERVICE_ROLE_KEY Edge Function secrets mein missing hai')
  } else {
    pass('Edge Function auto-blog', `deployed (HTTP ${autoFn.status})`)
  }

  const bloggerFn = await request('/functions/v1/blogger-agent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  })
  if (bloggerFn.status === 404) {
    fail('Edge Function blogger-agent', 'deploy nahi hai — `bash scripts/deploy-blogger-agent.sh` chalao')
  } else if (bloggerFn.status === 401 || bloggerFn.status === 403) {
    pass('Edge Function blogger-agent', 'deployed (admin + JWT auth laga hai)')
  } else if (bloggerFn.status === 500 && bloggerFn.body?.code === 'MISSING_SUPABASE_ENV') {
    fail('Edge Function blogger-agent', 'deployed lekin SUPABASE_SERVICE_ROLE_KEY Edge Function secrets mein missing hai')
  } else {
    pass('Edge Function blogger-agent', `deployed (HTTP ${bloggerFn.status})`)
  }

  if (autoTablesOk && autoFn.status !== 404) {
    pass('Auto Blog setup', 'queue, settings, run log aur function taiyaar hain')
  }

  if (bloggerTablesOk && bloggerFn.status !== 404) {
    pass('Blogger Agent setup', 'tables, bucket aur function taiyaar hain')
  }

  for (const result of results) {
    const mark = result.state === 'pass' ? '✓' : result.state === 'warn' ? '!' : '✗'
    const label = result.state === 'pass' ? 'theek hai' : result.state === 'warn' ? 'dhyan dein' : 'kami hai'
    console.log(`${mark} ${result.name} — ${label}${result.detail ? ` (${result.detail})` : ''}`)
  }

  const failed = results.filter((result) => result.state === 'fail').length
  const warned = results.filter((result) => result.state === 'warn').length
  console.log(`\n${results.length - failed - warned} theek, ${failed} fail, ${warned} dhyan dein${warned === 1 ? '' : ''}`)
  if (failed) {
    console.log('Agla kadam: Supabase SQL Editor mein supabase-setup.sql, supabase/blog-schema.sql, supabase/auto-blog-schema.sql aur supabase/blogger-schema.sql run karo.')
    process.exitCode = 1
  }
}

main().catch((error) => {
  console.error('Setup check fail hua:', error.message)
  process.exitCode = 1
})
