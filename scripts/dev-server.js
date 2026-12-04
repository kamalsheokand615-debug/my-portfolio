// Local dev server (no dependencies).
//
// python -m http.server only serves static files. This project needs more:
//   - vercel.json redirects + rewrites (e.g. /blog -> /api/blog, /blog/:slug -> /api/post)
//   - serverless functions in api/ (CommonJS, Vercel-style (req, res) handlers)
//
// Usage: node scripts/dev-server.js   (PORT env optional, default 8000)
//
// This is ONLY for local development. Production deploy target is Vercel.

const http = require('http')
const { promises: fs } = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '..')
const PORT = Number(process.env.PORT) || 8000

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
}

function safeJoin(root, urlPath) {
  const decoded = decodeURIComponent(urlPath)
  const resolved = path.resolve(root, '.' + path.posix.sep + decoded)
  if (resolved !== root && !resolved.startsWith(root + path.sep)) return null
  return resolved
}

// Minimal Vercel-style response shim.
function makeRes(nodeRes) {
  const headers = {}
  const res = {
    statusCode: 200,
    setHeader(name, value) { headers[name.toLowerCase()] = value },
    getHeader(name) { return headers[name.toLowerCase()] },
    removeHeader(name) { delete headers[name.toLowerCase()] },
    end(body) {
      nodeRes.writeHead(res.statusCode, headers)
      nodeRes.end(body == null ? '' : body)
    },
    status(code) { res.statusCode = code; return res },
    json(obj) {
      if (!headers['content-type']) headers['content-type'] = 'application/json; charset=utf-8'
      res.end(JSON.stringify(obj))
    },
    send(body) {
      if (typeof body === 'object' && body !== null) return res.json(body)
      res.end(body)
    },
    redirect(url) {
      headers.location = url
      res.statusCode = 302
      res.end('')
    },
  }
  return res
}

// Rewrites from vercel.json (only what this app uses) + slug capture.
// Returns null if no rewrite matches.
function matchRewrite(pathname) {
  if (pathname === '/sitemap.xml') return { handler: 'sitemap', query: {} }
  if (pathname === '/blog' || pathname === '/blog/') return { handler: 'blog', query: {} }
  const m = pathname.match(/^\/blog\/([^/]+)\/?$/)
  if (m) return { handler: 'post', query: { slug: decodeURIComponent(m[1]) } }
  return null
}

const API = {
  blog: 'api/blog.js',
  post: 'api/post.js',
  sitemap: 'api/sitemap.js',
}

async function runApi(handlerKey, req, nodeRes, url, extraQuery) {
  const modulePath = path.join(ROOT, API[handlerKey])
  let handler
  try {
    handler = require(modulePath)
  } catch (err) {
    nodeRes.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
    nodeRes.end('Failed to load API handler: ' + err.message)
    return
  }
  const query = {}
  for (const [k, v] of url.searchParams.entries()) query[k] = v
  req.query = { ...query, ...extraQuery }

  const res = makeRes(nodeRes)
  try {
    await handler(req, res)
  } catch (err) {
    console.error('[dev-server] API error', err)
    if (!nodeRes.headersSent) {
      nodeRes.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
      nodeRes.end('Internal server error: ' + err.message)
    } else {
      nodeRes.end()
    }
  }
}

async function serveStatic(nodeRes, pathname) {
  let filePath = safeJoin(ROOT, pathname)
  if (!filePath) {
    nodeRes.writeHead(403).end('Forbidden')
    return
  }
  try {
    const stat = await fs.stat(filePath)
    if (stat.isDirectory()) {
      // Redirect /dir -> /dir/ (like python http.server and Vercel).
      if (!pathname.endsWith('/')) {
        nodeRes.writeHead(301, { location: pathname + '/' }).end('')
        return
      }
      filePath = path.join(filePath, 'index.html')
    }
    const data = await fs.readFile(filePath)
    const type = MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream'
    nodeRes.writeHead(200, { 'content-type': type }).end(data)
  } catch {
    nodeRes.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('404 Not found')
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${PORT}`)
    let pathname = url.pathname

    // vercel.json redirect: / -> /portfolio/
    if (pathname === '/') {
      res.writeHead(302, { location: '/portfolio/' }).end('')
      return
    }

    // /admin (no trailing slash) -> /admin/ so prebuilt admin assets resolve.
    if (pathname === '/admin') {
      res.writeHead(301, { location: '/admin/' }).end('')
      return
    }

    // vercel.json rewrites -> serverless functions in api/
    const rewrite = matchRewrite(pathname)
    if (rewrite) {
      await runApi(rewrite.handler, req, res, url, rewrite.query)
      return
    }

    await serveStatic(res, pathname)
  } catch (err) {
    console.error('[dev-server]', err)
    if (!res.headersSent) res.writeHead(500).end('Internal server error')
    else res.end()
  }
})

server.listen(PORT, () => {
  console.log(`Local dev server: http://localhost:${PORT}`)
  console.log(`  Portfolio : http://localhost:${PORT}/portfolio/`)
  console.log(`  Admin     : http://localhost:${PORT}/admin/`)
  console.log(`  Blog      : http://localhost:${PORT}/blog`)
  console.log(`  Sitemap   : http://localhost:${PORT}/sitemap.xml`)
})
