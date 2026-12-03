const {
  fetchPublishedBlogs,
  fetchCategories,
  renderBlogIndex,
  renderError,
} = require('../lib/blog')

module.exports = async function handler(req, res) {
  try {
    const [blogs, categories] = await Promise.all([
      fetchPublishedBlogs(),
      fetchCategories(),
    ])
    const first = (value) => (Array.isArray(value) ? value[0] : value)
    const html = renderBlogIndex({
      blogs,
      categories,
      category: first(req.query?.category),
      tag: first(req.query?.tag),
    })

    res.statusCode = 200
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=600')
    res.end(html)
  } catch (error) {
    console.error('[blog] list failed', error)
    res.statusCode = 500
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    res.end(renderError('The blog could not load right now. Please try again in a minute.'))
  }
}
