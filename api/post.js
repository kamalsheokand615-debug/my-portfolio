const {
  fetchPublishedBlogs,
  fetchBlogBySlug,
  renderBlogPost,
  renderNotFound,
  renderError,
} = require('../lib/blog')

module.exports = async function handler(req, res) {
  const rawSlug = Array.isArray(req.query?.slug) ? req.query.slug[0] : req.query?.slug
  const slug = String(rawSlug || '').trim()

  if (!slug) {
    res.statusCode = 404
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    res.end(renderNotFound())
    return
  }

  try {
    const [blog, allBlogs] = await Promise.all([
      fetchBlogBySlug(slug),
      fetchPublishedBlogs(),
    ])

    if (!blog) {
      res.statusCode = 404
      res.setHeader('Content-Type', 'text/html; charset=utf-8')
      res.setHeader('Cache-Control', 'no-store')
      res.end(renderNotFound())
      return
    }

    if (String(blog.slug).toLowerCase() !== slug.toLowerCase()) {
      res.statusCode = 301
      res.setHeader('Location', `/blog/${encodeURIComponent(blog.slug)}`)
      res.end()
      return
    }

    const html = renderBlogPost({ blog, allBlogs })

    res.statusCode = 200
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=600')
    if (blog.noindex) res.setHeader('X-Robots-Tag', 'noindex, nofollow')
    res.end(html)
  } catch (error) {
    console.error('[blog] post failed', error)
    res.statusCode = 500
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    res.end(renderError('This post could not load right now. Please try again in a minute.'))
  }
}
