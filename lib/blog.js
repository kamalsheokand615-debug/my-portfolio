// Server-side blog rendering for the public /blog routes.
// Used by Vercel Functions in /api. No dependencies: plain fetch + templates.

const SITE_URL = (process.env.SITE_URL || 'https://kamal-sheokand-92.vercel.app').replace(/\/+$/, '')
const SUPABASE_URL = (process.env.SUPABASE_URL || 'https://zmzaagojbcdzrpmakddf.supabase.co').replace(/\/+$/, '')
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY ||
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InptemFhZ29qYmNkenJwbWFrZGRmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU0OTE3NDksImV4cCI6MjExMTA2Nzc0OX0.88AW5A6ClEvFz4pDlR6y-ll6CUaOvBNftvJ4Ub-ytVE'
const PLACEHOLDER = '/blog-placeholder.svg'

const POSTS_PER_PAGE = 24

// ---------- tiny helpers ----------
function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]))
}

function escapeAttr(value) {
  return escapeHtml(value)
}

function escapeXml(value) {
  return String(value == null ? '' : value).replace(/[<>&'"]/g, (c) => ({
    '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;',
  }[c]))
}

function safeUrl(raw, { image = false } = {}) {
  if (!raw) return ''
  const value = String(raw).trim()
  if (!value) return ''
  if (value.startsWith('#')) return image ? '' : value
  if (value.startsWith('//')) {
    try {
      return new URL(`https:${value}`).href
    } catch {
      return ''
    }
  }
  if (value.startsWith('/')) return value
  try {
    const url = new URL(value, SITE_URL)
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.href
    if (!image && url.protocol === 'mailto:') return url.href
    return ''
  } catch {
    return ''
  }
}

function absoluteImage(raw) {
  const safe = safeUrl(raw, { image: true })
  if (!safe) return `${SITE_URL}${PLACEHOLDER}`
  if (safe.startsWith('/')) return `${SITE_URL}${safe}`
  return safe
}

function asArray(value) {
  if (Array.isArray(value)) return value
  if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value)
      if (Array.isArray(parsed)) return parsed
    } catch { /* plain string below */ }
    return value.split(',').map((x) => x.trim()).filter(Boolean)
  }
  return []
}

function normalizeFaqs(value) {
  return asArray(value).map((item) => {
    if (!item || typeof item !== 'object') return null
    const q = item.q || item.question || item.title || ''
    const a = item.a || item.answer || item.body || ''
    if (!q || !a) return null
    return { q: String(q), a: String(a) }
  }).filter(Boolean)
}

function normalizeLinks(value) {
  return asArray(value).map((item) => {
    if (typeof item === 'string') return { label: item, url: item }
    if (!item || typeof item !== 'object') return null
    const url = item.url || (item.slug ? `/blog/${item.slug}` : '')
    if (!url) return null
    return { label: String(item.label || item.title || url), url: String(url) }
  }).filter(Boolean)
}

function normalizeFacts(value) {
  return asArray(value).map((item) => {
    if (typeof item === 'string') return { text: item, checked: false }
    if (!item || typeof item !== 'object') return null
    return { text: String(item.text || item.fact || ''), checked: !!item.checked }
  }).filter((x) => x && x.text)
}

function normalizeBlog(blog) {
  if (!blog) return null
  const content = String(blog.content || '')
  const words = wordCount(content)
  return {
    ...blog,
    title: String(blog.title || 'Untitled post'),
    slug: String(blog.slug || ''),
    meta_title: String(blog.meta_title || ''),
    meta_description: String(blog.meta_description || ''),
    excerpt: String(blog.excerpt || ''),
    content,
    tags: asArray(blog.tags).map((t) => String(t).trim()).filter(Boolean),
    faqs: normalizeFaqs(blog.faqs),
    internal_links: normalizeLinks(blog.internal_links),
    facts_to_check: normalizeFacts(blog.facts_to_check),
    cover_image_url: blog.cover_image_url || blog.cover_url || '',
    cover_image_alt: String(blog.cover_image_alt || blog.title || 'Blog cover image'),
    author_name: String(blog.author_name || 'Kamaldeep Sheokand'),
    reading_time: Number(blog.reading_time) > 0 ? Number(blog.reading_time) : Math.max(1, Math.ceil(words / 200)),
    noindex: !!blog.noindex,
    published_at: blog.published_at || blog.created_at || null,
    updated_at: blog.updated_at || blog.published_at || blog.created_at || null,
    category: String(blog.category || ''),
  }
}

function wordCount(text) {
  const words = String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*_`~\-[\]()]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  return words.length
}

function readingTime(blog) {
  return Number(blog.reading_time) > 0 ? Number(blog.reading_time) : Math.max(1, Math.ceil(wordCount(blog.content) / 200))
}

function formatDate(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }).format(date)
}

function isoDate(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toISOString()
}

function postUrl(blog) {
  return `${SITE_URL}/blog/${encodeURIComponent(blog.slug)}`
}

// ---------- markdown -> safe HTML ----------
function blogSlugFromUrl(url) {
  try {
    const parsed = new URL(url, SITE_URL)
    const match = parsed.pathname.match(/^\/blog\/([a-z0-9-]+)\/?$/i)
    return match ? match[1].toLowerCase() : ''
  } catch {
    return ''
  }
}

function inlineMarkdown(text, options = {}) {
  const tokens = []
  const stash = (html) => {
    const key = `\u0000${tokens.length}\u0000`
    tokens.push(html)
    return key
  }

  let value = String(text == null ? '' : text)

  value = value.replace(/`([^`]+)`/g, (_, code) => stash(`<code>${escapeHtml(code)}</code>`))

  value = value.replace(/!\[([^\]]*)\]\(\s*([^\s)]+)(?:\s+"[^"]*")?\s*\)/g, (_, alt, url) => {
    const safe = safeUrl(url, { image: true })
    if (!safe) return stash(escapeHtml(alt || 'image'))
    return stash(
      `<img src="${escapeAttr(safe)}" alt="${escapeAttr(alt || '')}" loading="lazy" decoding="async"` +
      ` onerror="this.onerror=null;this.src='${PLACEHOLDER}'">`
    )
  })

  value = value.replace(/\[([^\]]+)\]\(\s*([^\s)]+)(?:\s+"[^"]*")?\s*\)/g, (_, label, url) => {
    const safe = safeUrl(url)
    if (!safe) return stash(escapeHtml(label))
    const blogSlug = blogSlugFromUrl(safe)
    if (blogSlug && !options.publishedSlugs?.has(blogSlug)) {
      return stash(escapeHtml(label))
    }
    const external = /^https?:\/\//i.test(safe) && !safe.startsWith(SITE_URL)
    return stash(
      `<a href="${escapeAttr(safe)}"${external ? ' target="_blank" rel="noopener"' : ''}>${inlineMarkdown(label, options)}</a>`
    )
  })

  value = escapeHtml(value)
  value = value.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  value = value.replace(/__([^_]+)__/g, '<strong>$1</strong>')
  value = value.replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<em>$2</em>')
  value = value.replace(/\u0000(\d+)\u0000/g, (_, index) => tokens[Number(index)] || '')
  return value
}

function markdownToHtml(markdown, options = {}) {
  const lines = String(markdown || '').replace(/\r\n?/g, '\n').split('\n')
  const out = []
  let paragraph = []
  let list = null
  let quote = []
  let code = null

  const flushParagraph = () => {
    if (!paragraph.length) return
    out.push(`<p>${inlineMarkdown(paragraph.join(' '), options)}</p>`)
    paragraph = []
  }
  const flushList = () => {
    if (!list) return
    out.push(`<${list.tag}>${list.items.map((item) => `<li>${inlineMarkdown(item, options)}</li>`).join('')}</${list.tag}>`)
    list = null
  }
  const flushQuote = () => {
    if (!quote.length) return
    out.push(`<blockquote><p>${inlineMarkdown(quote.join(' '), options)}</p></blockquote>`)
    quote = []
  }
  const flushAll = () => { flushParagraph(); flushList(); flushQuote() }

  for (const rawLine of lines) {
    const line = rawLine.replace(/\s+$/, '')

    if (code !== null) {
      if (/^```/.test(line)) {
        out.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`)
        code = null
      } else {
        code.push(rawLine)
      }
      continue
    }

    if (/^```/.test(line)) {
      flushAll()
      code = []
      continue
    }

    if (!line.trim()) {
      flushAll()
      continue
    }

    const heading = line.match(/^(#{1,4})\s+(.*)$/)
    if (heading) {
      flushAll()
      const level = heading[1].length === 1 ? 2 : heading[1].length
      out.push(`<h${level}>${inlineMarkdown(heading[2], options)}</h${level}>`)
      continue
    }

    if (/^([-*_])\1{2,}$/.test(line.trim())) {
      flushAll()
      out.push('<hr>')
      continue
    }

    const unordered = line.match(/^\s*[-*]\s+(.*)$/)
    const ordered = line.match(/^\s*\d+\.\s+(.*)$/)
    if (unordered || ordered) {
      flushParagraph()
      flushQuote()
      const tag = unordered ? 'ul' : 'ol'
      const item = unordered ? unordered[1] : ordered[1]
      if (!list || list.tag !== tag) {
        flushList()
        list = { tag, items: [] }
      }
      list.items.push(item)
      continue
    }

    const quoted = line.match(/^\s*>\s?(.*)$/)
    if (quoted) {
      flushParagraph()
      flushList()
      quote.push(quoted[1])
      continue
    }

    flushList()
    flushQuote()
    paragraph.push(line.trim())
  }

  if (code !== null) out.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`)
  flushAll()
  return out.join('\n')
}

// ---------- HTML shell ----------
const STYLES = `
:root{--bg:#01030a;--bg2:#070a12;--card:rgba(120,190,255,.06);--bd:rgba(125,200,255,.16);--tx:#eef6ff;--mu:#9db6d4;--a:#2563eb;--b:#38bdf8;--c:#7dd3fc;color-scheme:dark}
*{box-sizing:border-box}
html{scroll-behavior:smooth}
body{margin:0;background:#070a12;color:var(--tx);font-family:Inter,system-ui,-apple-system,sans-serif;line-height:1.7;overflow-x:hidden}
body:before{content:"";position:fixed;inset:0;z-index:-2;background:radial-gradient(900px 500px at 20% -10%,rgba(37,99,235,.32),transparent 60%),radial-gradient(700px 450px at 95% 10%,rgba(56,189,248,.22),transparent 60%),linear-gradient(180deg,#01030a,#070a12 45%,#04060c)}
a{color:var(--c);text-decoration:none}
a:hover{color:#fff}
img{max-width:100%}
.skip{position:absolute;left:-9999px;top:0;background:#fff;color:#000;padding:10px 14px;z-index:99;border-radius:0 0 8px 0}
.skip:focus{left:0}
:focus-visible{outline:2px solid var(--b);outline-offset:3px}
.site-nav{position:sticky;top:0;z-index:20;display:flex;align-items:center;justify-content:space-between;gap:18px;padding:14px clamp(16px,5vw,56px);backdrop-filter:blur(16px);background:rgba(1,3,10,.74);border-bottom:1px solid rgba(125,200,255,.12)}
.brand{font-family:'Space Grotesk',system-ui,sans-serif;font-size:1.15rem;font-weight:700;color:#fff;letter-spacing:-.02em}
.grad{background:linear-gradient(90deg,var(--a),var(--b),var(--c),var(--a));background-size:300% 100%;-webkit-background-clip:text;background-clip:text;color:transparent}
.site-nav nav{display:flex;align-items:center;gap:18px;font-size:.92rem;overflow-x:auto}
.site-nav nav a{color:var(--mu);white-space:nowrap}
.site-nav nav a:hover,.site-nav nav a[aria-current=page]{color:#fff}
.site-nav nav a[aria-current=page]{position:relative}
.site-nav nav a[aria-current=page]:after{content:"";position:absolute;left:0;right:0;bottom:-6px;height:2px;background:linear-gradient(90deg,var(--a),var(--b));border-radius:2px}
main{max-width:1050px;margin:0 auto;padding:clamp(36px,7vw,72px) clamp(16px,5vw,32px) 80px}
.hero{padding:12px 0 clamp(28px,5vw,48px)}
.eyebrow{display:inline-flex;align-items:center;gap:8px;padding:6px 13px;border:1px solid var(--bd);border-radius:99px;background:var(--card);color:var(--mu);font-size:.82rem;margin-bottom:18px}
h1,h2,h3,h4{font-family:'Space Grotesk',system-ui,sans-serif;line-height:1.18;letter-spacing:-.02em;margin:0}
h1{font-size:clamp(2rem,5vw,3.4rem);margin-bottom:16px}
h2{font-size:clamp(1.35rem,3vw,1.9rem);margin-bottom:14px}
h3{font-size:1.18rem;margin:26px 0 10px}
.lede{color:var(--mu);font-size:1.04rem;max-width:720px}
.filters{display:flex;flex-wrap:wrap;gap:8px;margin:22px 0 28px}
.chip{display:inline-flex;align-items:center;padding:7px 13px;border-radius:99px;border:1px solid var(--bd);background:var(--card);color:var(--mu);font-size:.84rem}
.chip:hover,.chip.on{color:#fff;border-color:rgba(125,200,255,.45);background:rgba(56,189,248,.12)}
.post-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:20px}
.post-card{display:flex;flex-direction:column;background:var(--card);border:1px solid var(--bd);border-radius:18px;overflow:hidden;color:inherit;transition:transform .25s,border-color .25s,box-shadow .25s}
.post-card:hover{transform:translateY(-5px);border-color:rgba(56,189,248,.45);box-shadow:0 18px 50px rgba(37,99,235,.22);color:inherit}
.cover{aspect-ratio:1200/630;background:#08101f;overflow:hidden}
.cover img{width:100%;height:100%;object-fit:cover;display:block}
.post-card .body{padding:18px 18px 20px;display:flex;flex-direction:column;gap:10px;flex:1}
.post-card h2{font-size:1.16rem;margin:0}
.post-card p{color:var(--mu);font-size:.94rem;margin:0;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.meta{display:flex;flex-wrap:wrap;gap:10px;align-items:center;color:var(--mu);font-size:.8rem}
.meta .pill{padding:3px 9px;border-radius:99px;background:rgba(56,189,248,.12);border:1px solid rgba(56,189,248,.22);color:var(--c)}
.read{margin-top:auto;color:var(--c);font-weight:600;font-size:.87rem}
.empty{border:1px dashed var(--bd);border-radius:18px;padding:42px 20px;text-align:center;color:var(--mu)}
.article{max-width:780px;margin:0 auto}
.article-head{margin-bottom:26px}
.article-head h1{margin-bottom:16px}
.article-meta{display:flex;flex-wrap:wrap;gap:12px;color:var(--mu);font-size:.86rem;align-items:center}
.article-cover{margin:26px 0 34px;border-radius:18px;overflow:hidden;border:1px solid var(--bd);background:#08101f}
.article-cover img{display:block;width:100%;aspect-ratio:1200/630;object-fit:cover}
.prose{font-size:1.02rem;color:#dbe9f7}
.prose p{margin:0 0 18px}
.prose h2{margin:38px 0 14px;font-size:clamp(1.4rem,3vw,1.85rem)}
.prose h3{margin:30px 0 10px;font-size:1.22rem}
.prose h4{margin:24px 0 8px;font-size:1.05rem}
.prose ul,.prose ol{margin:0 0 20px;padding-left:24px}
.prose li{margin:7px 0}
.prose blockquote{margin:22px 0;padding:14px 18px;border-left:3px solid var(--b);background:rgba(56,189,248,.08);border-radius:0 12px 12px 0;color:var(--mu)}
.prose code{background:rgba(125,200,255,.12);padding:2px 6px;border-radius:6px;font-size:.9em}
.prose pre{background:#050a14;border:1px solid var(--bd);border-radius:12px;padding:16px;overflow:auto;margin:0 0 20px}
.prose pre code{background:none;padding:0}
.prose img{border-radius:14px;border:1px solid var(--bd);margin:8px 0 18px}
.prose hr{border:0;border-top:1px solid var(--bd);margin:30px 0}
.prose strong{color:#fff}
.faq{margin:46px 0 0;border-top:1px solid var(--bd);padding-top:30px}
.faq details{border:1px solid var(--bd);border-radius:12px;background:var(--card);padding:14px 16px;margin:10px 0}
.faq summary{cursor:pointer;font-weight:600;color:#fff}
.faq p{margin:10px 0 0;color:var(--mu)}
.links-box{margin:36px 0 0;border:1px solid var(--bd);border-radius:16px;background:var(--card);padding:20px}
.links-box ul{margin:10px 0 0;padding-left:20px}
.links-box li{margin:8px 0}
.author-box{display:flex;gap:16px;align-items:flex-start;margin:46px 0 0;padding:22px;border:1px solid var(--bd);border-radius:18px;background:linear-gradient(135deg,rgba(37,99,235,.12),rgba(56,189,248,.07))}
.author-avatar{width:58px;height:58px;flex:none;border-radius:50%;display:grid;place-items:center;font-weight:800;font-family:'Space Grotesk',sans-serif;background:linear-gradient(135deg,var(--a),var(--b));color:#fff}
.author-box h3{margin:0 0 4px;font-size:1.05rem}
.author-box p{margin:0;color:var(--mu);font-size:.92rem}
.author-box a{display:inline-block;margin-top:8px;font-weight:600}
.related{margin:52px 0 0}
.related h2{font-size:1.4rem;margin-bottom:16px}
.related .post-grid{grid-template-columns:repeat(auto-fill,minmax(240px,1fr))}
.breadcrumb{color:var(--mu);font-size:.84rem;margin-bottom:18px}
.breadcrumb a{color:var(--mu)}
footer{border-top:1px solid rgba(125,200,255,.12);padding:28px clamp(16px,5vw,56px);color:var(--mu);font-size:.86rem;display:flex;justify-content:space-between;gap:14px;flex-wrap:wrap}
footer a{color:var(--mu)}
.center{text-align:center}
@media(max-width:640px){.site-nav{align-items:flex-start;flex-direction:column;gap:10px}.site-nav nav{gap:14px;width:100%}.post-grid{grid-template-columns:1fr}.author-box{flex-direction:column}}
@media(prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important;scroll-behavior:auto!important}}
`

function jsonLdScript(objects) {
  return objects.map((object) => (
    `<script type="application/ld+json">${JSON.stringify(object).replace(/</g, '\\u003c')}</script>`
  )).join('\n')
}

function layout({
  title,
  description,
  canonical,
  image,
  noindex = false,
  type = 'website',
  published = '',
  modified = '',
  author = 'Kamaldeep Sheokand',
  section = '',
  tags = [],
  body,
  jsonLd = [],
}) {
  const safeTitle = escapeHtml(title)
  const safeDescription = escapeHtml(description)
  const safeCanonical = escapeAttr(canonical)
  const safeImage = escapeAttr(image)
  const ogImage = image

  return `<!DOCTYPE html>
<html lang="en">
<head>
<script async src="https://www.googletagmanager.com/gtm.js?id=GTM-T3G6PDQ4"></script>
<script>
  window.dataLayer = window.dataLayer || [];
  function gtag(){dataLayer.push(arguments);}
  gtag('js', new Date());
</script>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#070a12">
<meta name="author" content="${escapeAttr(author)}">
<meta name="robots" content="${noindex ? 'noindex, nofollow' : 'index, follow, max-image-preview:large'}">
<title>${safeTitle}</title>
<meta name="description" content="${safeDescription}">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="canonical" href="${safeCanonical}">
<meta property="og:type" content="${type === 'article' ? 'article' : 'website'}">
<meta property="og:site_name" content="Kamaldeep Sheokand">
<meta property="og:locale" content="en_IN">
<meta property="og:url" content="${safeCanonical}">
<meta property="og:title" content="${safeTitle}">
<meta property="og:description" content="${safeDescription}">
<meta property="og:image" content="${safeImage}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${escapeAttr(title)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${safeTitle}">
<meta name="twitter:description" content="${safeDescription}">
<meta name="twitter:image" content="${safeImage}">
${published ? `<meta property="article:published_time" content="${escapeAttr(published)}">` : ''}
${modified ? `<meta property="article:modified_time" content="${escapeAttr(modified)}">` : ''}
${author ? `<meta property="article:author" content="${escapeAttr(author)}">` : ''}
${section ? `<meta property="article:section" content="${escapeAttr(section)}">` : ''}
${tags.map((tag) => `<meta property="article:tag" content="${escapeAttr(tag)}">`).join('\n')}
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;600;700&family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
<style>${STYLES}</style>
${jsonLdScript(jsonLd)}
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="site-nav">
  <a class="brand" href="/portfolio/"><span class="grad">Kamaldeep</span></a>
  <nav aria-label="Primary">
    <a href="/portfolio/">Portfolio</a>
    <a href="/blog" aria-current="page">Blog</a>
    <a href="/portfolio/#contact">Contact</a>
    <a href="/admin/">Admin</a>
  </nav>
</header>
<main id="main" tabindex="-1">
${body}
</main>
<footer>
  <span>© ${new Date().getFullYear()} Kamaldeep Sheokand · Digital Marketing with AI</span>
  <span><a href="/portfolio/#contact">Work with me</a> · <a href="/blog">All blogs</a></span>
</footer>
</body>
</html>`
}

function postJsonLd(blog, publishedSlugs) {
  const url = postUrl(blog)
  const image = absoluteImage(blog.cover_image_url)
  const article = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    mainEntityOfPage: { '@type': 'WebPage', '@id': url },
    headline: blog.title,
    description: blog.meta_description || blog.excerpt || '',
    image: [image],
    datePublished: isoDate(blog.published_at),
    dateModified: isoDate(blog.updated_at || blog.published_at),
    author: { '@type': 'Person', name: blog.author_name, url: `${SITE_URL}/portfolio/` },
    publisher: {
      '@type': 'Person',
      name: 'Kamaldeep Sheokand',
      url: `${SITE_URL}/portfolio/`,
    },
    articleSection: blog.category || undefined,
    keywords: blog.tags.join(', ') || undefined,
    inLanguage: blog.language === 'Hindi' ? 'hi-IN' : 'en-IN',
  }

  const breadcrumb = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Portfolio', item: `${SITE_URL}/portfolio/` },
      { '@type': 'ListItem', position: 2, name: 'Blog', item: `${SITE_URL}/blog` },
      { '@type': 'ListItem', position: 3, name: blog.title, item: url },
    ],
  }

  const objects = [article, breadcrumb]

  if (blog.faqs.length >= 1) {
    objects.push({
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: blog.faqs.map((faq) => ({
        '@type': 'Question',
        name: faq.q,
        acceptedAnswer: { '@type': 'Answer', text: faq.a },
      })),
    })
  }

  return objects
}

function validInternalLinks(blog, publishedSlugs) {
  return blog.internal_links.filter((link) => {
    const safe = safeUrl(link.url)
    if (!safe) return false
    const match = safe.match(/\/blog\/([a-z0-9-]+)\/?$/i)
    return match ? publishedSlugs.has(match[1].toLowerCase()) : false
  }).map((link) => {
    const match = link.url.match(/\/blog\/([a-z0-9-]+)\/?$/i)
    const slug = match[1].toLowerCase()
    return { label: link.label || slug, url: `/blog/${slug}` }
  })
}

function card(blog) {
  const image = absoluteImage(blog.cover_image_url)
  const date = formatDate(blog.published_at)
  const excerpt = blog.excerpt || blog.meta_description || ''
  return `<a class="post-card" href="/blog/${encodeURIComponent(blog.slug)}">
  <div class="cover"><img src="${escapeAttr(image)}" alt="${escapeAttr(blog.cover_image_alt)}" loading="lazy" decoding="async" onerror="this.onerror=null;this.src='${PLACEHOLDER}'"></div>
  <div class="body">
    <div class="meta">${blog.category ? `<span class="pill">${escapeHtml(blog.category)}</span>` : ''}<span>${readingTime(blog)} min read</span></div>
    <h2>${escapeHtml(blog.title)}</h2>
    <p>${escapeHtml(excerpt)}</p>
    <div class="meta"><span>${escapeHtml(date)}</span><span class="read">Read article →</span></div>
  </div>
</a>`
}

function renderBlogIndex({ blogs, categories, category, tag }) {
  const all = (blogs || []).map(normalizeBlog).filter((b) => b && b.slug)
  const cats = (categories || []).filter((c) => c && c.visible !== false)
  const activeCategory = category ? String(category).trim() : ''
  const activeTag = tag ? String(tag).trim() : ''

  let filtered = all
  if (activeCategory) {
    const needle = activeCategory.toLowerCase()
    filtered = filtered.filter((blog) => (
      blog.category.toLowerCase() === needle ||
      blog.category.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') === needle
    ))
  }
  if (activeTag) {
    const needle = activeTag.toLowerCase()
    filtered = filtered.filter((blog) => blog.tags.some((t) => t.toLowerCase() === needle))
  }

  const tagCounts = new Map()
  for (const blog of all) {
    for (const tagName of blog.tags) {
      const key = tagName.toLowerCase()
      tagCounts.set(key, (tagCounts.get(key) || 0) + 1)
    }
  }
  const topTags = [...tagCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([name]) => name)

  const filterChips = [
    `<a class="chip${!activeCategory && !activeTag ? ' on' : ''}" href="/blog">All posts</a>`,
    ...cats.map((c) => {
      const slug = c.slug || String(c.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-')
      const on = activeCategory.toLowerCase() === String(c.name).toLowerCase() || activeCategory.toLowerCase() === slug
      return `<a class="chip${on ? ' on' : ''}" href="/blog?category=${encodeURIComponent(slug)}">${escapeHtml(c.name)}</a>`
    }),
  ].join('')

  const tagChips = topTags.length ? `<div class="filters" aria-label="Filter by tag">${topTags.map((tagName) => {
    const on = activeTag.toLowerCase() === tagName
    return `<a class="chip${on ? ' on' : ''}" href="/blog?tag=${encodeURIComponent(tagName)}">#${escapeHtml(tagName)}</a>`
  }).join('')}</div>` : ''

  const cards = filtered.length
    ? `<div class="post-grid">${filtered.map(card).join('\n')}</div>`
    : `<div class="empty"><h2>No posts found</h2><p>Try a different category or tag.</p><p><a href="/blog">View all blogs →</a></p></div>`

  const description = filtered.length
    ? 'Practical notes on digital marketing with AI, SEO content, video editing and building real projects. Written by Kamaldeep Sheokand.'
    : 'Blog posts by Kamaldeep Sheokand on digital marketing with AI, SEO content and video editing.'

  const body = `<section class="hero">
  <span class="eyebrow">✦ Notes, experiments &amp; practical guides</span>
  <h1>Blog &amp; <span class="grad">Writing</span></h1>
  <p class="lede">${escapeHtml(description)}</p>
  <div class="filters" aria-label="Filter by category">${filterChips}</div>
  ${tagChips}
</section>
<section aria-label="Blog posts">
  <div class="meta" style="margin-bottom:16px"><span>${filtered.length} post${filtered.length === 1 ? '' : 's'}</span>${activeCategory ? `<span>· ${escapeHtml(activeCategory)}</span>` : ''}${activeTag ? `<span>· #${escapeHtml(activeTag)}</span>` : ''}</div>
  ${cards}
</section>`

  const jsonLd = [{
    '@context': 'https://schema.org',
    '@type': 'Blog',
    name: 'Kamaldeep Sheokand — Blog',
    url: `${SITE_URL}/blog`,
    description,
    author: { '@type': 'Person', name: 'Kamaldeep Sheokand', url: `${SITE_URL}/portfolio/` },
    blogPost: all.slice(0, 20).map((blog) => ({
      '@type': 'BlogPosting',
      headline: blog.title,
      url: postUrl(blog),
      datePublished: isoDate(blog.published_at),
    })),
  }]

  return layout({
    title: activeCategory || activeTag
      ? `${activeCategory || activeTag} posts | Kamaldeep Sheokand Blog`
      : 'Blog | Kamaldeep Sheokand — Digital Marketing with AI',
    description,
    canonical: `${SITE_URL}/blog`,
    image: `${SITE_URL}/og-image.png`,
    noindex: !!(activeCategory || activeTag),
    body,
    jsonLd,
  })
}

function renderBlogPost({ blog, allBlogs }) {
  const post = normalizeBlog(blog)
  if (!post) return renderNotFound()

  const all = (allBlogs || []).map(normalizeBlog).filter((b) => b && b.id !== post.id)
  const publishedSlugs = new Set(all.map((b) => b.slug.toLowerCase()))
  const internal = validInternalLinks(post, publishedSlugs)
  // Canonical is always this post. A stale or external stored URL must never win.
  const url = postUrl(post)
  const cover = absoluteImage(post.cover_image_url)

  const related = all
    .filter((b) => b.category && b.category === post.category)
    .slice(0, 3)
  const relatedFill = all.filter((b) => !related.some((r) => r.id === b.id)).slice(0, Math.max(0, 3 - related.length))
  const relatedPosts = [...related, ...relatedFill].slice(0, 3)

  const faqHtml = post.faqs.length ? `<section class="faq" id="faqs">
  <h2>FAQs</h2>
  ${post.faqs.map((faq) => `<details><summary>${escapeHtml(faq.q)}</summary><p>${escapeHtml(faq.a)}</p></details>`).join('\n')}
</section>` : ''

  const linksHtml = internal.length ? `<section class="links-box">
  <h2>Related reading</h2>
  <ul>${internal.map((link) => `<li><a href="${escapeAttr(link.url)}">${escapeHtml(link.label)}</a></li>`).join('')}</ul>
</section>` : ''

  const relatedHtml = relatedPosts.length ? `<section class="related">
  <h2>More from the blog</h2>
  <div class="post-grid">${relatedPosts.map(card).join('\n')}</div>
</section>` : ''

  const body = `<article class="article">
  <nav class="breadcrumb" aria-label="Breadcrumb"><a href="/portfolio/">Portfolio</a> / <a href="/blog">Blog</a> / ${escapeHtml(post.title)}</nav>
  <header class="article-head">
    <div class="meta" style="margin-bottom:12px">${post.category ? `<span class="pill">${escapeHtml(post.category)}</span>` : ''}<span>${readingTime(post)} min read</span>${post.noindex ? '<span>· preview</span>' : ''}</div>
    <h1>${escapeHtml(post.title)}</h1>
    ${post.excerpt ? `<p class="lede">${escapeHtml(post.excerpt)}</p>` : ''}
    <div class="article-meta">
      <span>By ${escapeHtml(post.author_name)}</span>
      <span>·</span>
      <span>Published ${escapeHtml(formatDate(post.published_at))}</span>
      ${post.updated_at && isoDate(post.updated_at) !== isoDate(post.published_at) ? `<span>· Updated ${escapeHtml(formatDate(post.updated_at))}</span>` : ''}
    </div>
  </header>
  ${post.cover_image_url ? `<figure class="article-cover"><img src="${escapeAttr(cover)}" alt="${escapeAttr(post.cover_image_alt)}" width="1200" height="630" onerror="this.onerror=null;this.src='${PLACEHOLDER}'"></figure>` : ''}
  <div class="prose">
    ${markdownToHtml(post.content, { publishedSlugs })}
  </div>
  ${linksHtml}
  ${faqHtml}
  <aside class="author-box">
    <div class="author-avatar" aria-hidden="true">KS</div>
    <div>
      <h3>${escapeHtml(post.author_name)}</h3>
      <p>Digital marketing with AI student. I write about SEO content, AI tools, video editing and the projects I build while learning.</p>
      <a href="/portfolio/#contact">Work with me →</a>
    </div>
  </aside>
  ${relatedHtml}
</article>`

  return layout({
    title: post.meta_title || `${post.title} | ${post.author_name}`,
    description: post.meta_description || post.excerpt || '',
    canonical: url,
    image: cover,
    noindex: post.noindex,
    type: 'article',
    published: isoDate(post.published_at),
    modified: isoDate(post.updated_at),
    author: post.author_name,
    section: post.category,
    tags: post.tags,
    body,
    jsonLd: postJsonLd(post, publishedSlugs),
  })
}

function renderNotFound() {
  return layout({
    title: 'Post not found | Kamaldeep Sheokand',
    description: 'This blog post could not be found.',
    canonical: `${SITE_URL}/blog`,
    image: `${SITE_URL}/og-image.png`,
    noindex: true,
    body: `<section class="hero center">
  <span class="eyebrow">404</span>
  <h1>Post not <span class="grad">found</span></h1>
  <p class="lede" style="margin:0 auto 22px">This article may have moved, or the link is wrong.</p>
  <p><a class="chip on" href="/blog">← Back to all blogs</a></p>
</section>`,
  })
}

function renderError(message = 'Something went wrong while loading the blog.') {
  return layout({
    title: 'Blog temporarily unavailable | Kamaldeep Sheokand',
    description: 'The blog is temporarily unavailable.',
    canonical: `${SITE_URL}/blog`,
    image: `${SITE_URL}/og-image.png`,
    noindex: true,
    body: `<section class="hero center">
  <span class="eyebrow">Blog</span>
  <h1>Temporarily <span class="grad">unavailable</span></h1>
  <p class="lede" style="margin:0 auto 22px">${escapeHtml(message)}</p>
  <p><a class="chip on" href="/portfolio/">← Back to portfolio</a></p>
</section>`,
  })
}

function renderSitemap(blogs) {
  const base = [
    { loc: `${SITE_URL}/portfolio/`, changefreq: 'weekly', priority: '1.0' },
    { loc: `${SITE_URL}/portfolio-zip/`, changefreq: 'monthly', priority: '0.6' },
    { loc: `${SITE_URL}/blog`, changefreq: 'weekly', priority: '0.9' },
  ]

  const posts = (blogs || [])
    .map(normalizeBlog)
    .filter((blog) => blog && blog.slug && !blog.noindex)
    .map((blog) => ({
      loc: postUrl(blog),
      lastmod: (isoDate(blog.updated_at || blog.published_at) || '').slice(0, 10),
      changefreq: 'monthly',
      priority: '0.8',
      image: absoluteImage(blog.cover_image_url),
    }))

  const urls = [...base, ...posts].map((entry) => `  <url>
    <loc>${escapeXml(entry.loc)}</loc>
    ${entry.lastmod ? `<lastmod>${escapeXml(entry.lastmod)}</lastmod>` : ''}
    ${entry.changefreq ? `<changefreq>${entry.changefreq}</changefreq>` : ''}
    ${entry.priority ? `<priority>${entry.priority}</priority>` : ''}
    ${entry.image ? `<image:image><image:loc>${escapeXml(entry.image)}</image:loc></image:image>` : ''}
  </url>`).join('\n')

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${urls}
</urlset>`
}

// ---------- data access ----------
async function sbGet(path) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      Accept: 'application/json',
    },
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`Supabase ${res.status}: ${text.slice(0, 200)}`)
  }
  return res.json()
}

async function fetchPublishedBlogs() {
  // Prefer the explicit published filters, but keep falling back to a
  // plain select when those filters match nothing (for example when the
  // row is still stored as a draft in an unmigrated database).
  const queries = [
    'blogs?select=*&status=eq.published&order=published_at.desc.nullslast',
    'blogs?select=*&status=eq.published&order=created_at.desc',
    'blogs?select=*&published=eq.true&order=created_at.desc',
    'blogs?select=*&order=published_at.desc.nullslast',
  ]
  let lastResult = null
  let lastError = null
  for (const path of queries) {
    try {
      const rows = await sbGet(path)
      if (Array.isArray(rows) && rows.length > 0) return rows
      if (lastResult === null) lastResult = Array.isArray(rows) ? rows : []
    } catch (error) {
      lastError = error
    }
  }
  if (lastResult) return lastResult
  throw lastError || new Error('Supabase blogs query failed')
}

async function fetchBlogBySlug(slug) {
  const clean = String(slug || '').trim()
  if (!clean) return null
  const queries = [
    `blogs?select=*&slug=eq.${encodeURIComponent(clean)}&status=eq.published&limit=1`,
    // Older installs that have not run blog-schema.sql only have `published`.
    `blogs?select=*&slug=eq.${encodeURIComponent(clean)}&published=eq.true&limit=1`,
    // Last resort: do not filter by publication status at all.
    `blogs?select=*&slug=eq.${encodeURIComponent(clean)}&limit=1`,
  ]
  for (const path of queries) {
    try {
      const rows = await sbGet(path)
      if (Array.isArray(rows) && rows.length > 0) return rows[0]
    } catch {
      // try the next query
    }
  }
  return null
}

async function fetchCategories() {
  try {
    return await sbGet('categories?select=*&visible=eq.true&order=sort_order.asc')
  } catch {
    return []
  }
}

module.exports = {
  SITE_URL,
  PLACEHOLDER,
  POSTS_PER_PAGE,
  escapeHtml,
  escapeAttr,
  escapeXml,
  safeUrl,
  absoluteImage,
  normalizeBlog,
  wordCount,
  readingTime,
  markdownToHtml,
  renderBlogIndex,
  renderBlogPost,
  renderNotFound,
  renderError,
  renderSitemap,
  fetchPublishedBlogs,
  fetchBlogBySlug,
  fetchCategories,
}
