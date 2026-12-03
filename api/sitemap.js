const {
  fetchPublishedBlogs,
  renderSitemap,
} = require('../lib/blog')

module.exports = async function handler(req, res) {
  let blogs = []
  try {
    blogs = await fetchPublishedBlogs()
  } catch (error) {
    // A sitemap should still be available if Supabase is briefly down.
    console.error('[sitemap] blog fetch failed, serving base routes only', error)
  }

  res.statusCode = 200
  res.setHeader('Content-Type', 'application/xml; charset=utf-8')
  res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=3600')
  res.end(renderSitemap(blogs))
}
