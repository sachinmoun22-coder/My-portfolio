const { getSiteUrl, sbGet } = require('./_layout');

function xmlEsc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function urlEntry(loc, lastmod, changefreq, priority) {
  return [
    '  <url>',
    '    <loc>' + xmlEsc(loc) + '</loc>',
    lastmod ? '    <lastmod>' + xmlEsc(lastmod) + '</lastmod>' : '',
    changefreq ? '    <changefreq>' + xmlEsc(changefreq) + '</changefreq>' : '',
    priority ? '    <priority>' + xmlEsc(priority) + '</priority>' : '',
    '  </url>'
  ].filter(Boolean).join('\n');
}

module.exports = async function handler(req, res) {
  try {
    var site = getSiteUrl();
    var posts = [];

    try {
      var params = new URLSearchParams();
      params.set('select', 'slug,updated_at,noindex');
      params.set('status', 'in.(published,scheduled)');
      params.set('published_at', 'lte.' + new Date().toISOString());
      params.set('order', 'published_at.desc');
      var rows = await sbGet(params.toString());
      if (Array.isArray(rows)) posts = rows.filter(function (row) { return row && row.slug && !row.noindex; });
    } catch (err) {
      console.error('[sitemap] Failed to load posts:', err && err.stack ? err.stack : err);
      posts = [];
    }

    var newest = posts.length && posts[0].updated_at ? posts[0].updated_at : '';

    var urls = [
      urlEntry(site + '/', newest, 'monthly', '1.0'),
      urlEntry(site + '/blog', newest, 'weekly', '0.9')
    ];

    posts.forEach(function (post) {
      urls.push(urlEntry(site + '/blog/' + encodeURIComponent(String(post.slug)), post.updated_at || '', 'monthly', '0.8'));
    });

    var xml = '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
      urls.join('\n') + '\n' +
      '</urlset>\n';

    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
    res.end(xml);
  } catch (err) {
    console.error('[sitemap] Unhandled error:', err && err.stack ? err.stack : err);
    res.statusCode = 500;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end('Sitemap unavailable');
  }
};
