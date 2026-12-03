const { esc, formatDate, readingTime, renderPage, sbGet, getSiteUrl, truncate, displayTitle } = require('./_layout');

const PAGE_SIZE = 9;

function pageHref(page, category) {
  var params = new URLSearchParams();
  if (page > 1) params.set('page', String(page));
  if (category) params.set('category', category);
  var query = params.toString();
  return '/blog' + (query ? '?' + query : '');
}

function card(post) {
  var slug = encodeURIComponent(String(post.slug || ''));
  var href = '/blog/' + slug;
  var cover = post.cover_image_url ? String(post.cover_image_url) : '';
  var alt = post.cover_alt || post.title || 'Blog post cover';
  var category = post.category ? String(post.category) : '';
  var coverHtml = cover
    ? '<img src="' + esc(cover) + '" alt="' + esc(alt) + '" loading="lazy" decoding="async">'
    : '<span class="post-cover-fallback" aria-hidden="true">' + esc((category || 'Blog').slice(0, 1)) + '</span>';

  return [
    '<article class="post-card">',
    '<a class="post-card-media" href="' + esc(href) + '" aria-label="' + esc(post.title) + '">' + coverHtml + '</a>',
    '<div class="post-card-body">',
    category ? '<a class="pill" href="' + esc(pageHref(1, category)) + '">' + esc(category) + '</a>' : '',
    '<h2><a href="' + esc(href) + '">' + esc(post.title) + '</a></h2>',
    '<p class="post-excerpt">' + esc(truncate(post.excerpt, 150)) + '</p>',
    '<div class="post-meta"><time datetime="' + esc(post.published_at) + '">' + esc(formatDate(post.published_at)) + '</time><span aria-hidden="true">·</span><span>' + esc(readingTime(post)) + '</span></div>',
    '<a class="read-more" href="' + esc(href) + '">Read more <span aria-hidden="true">→</span></a>',
    '</div>',
    '</article>'
  ].join('');
}

module.exports = async function handler(req, res) {
  var site = getSiteUrl();
  var query = req.query || {};
  var page = parseInt(query.page, 10);
  if (!isFinite(page) || page < 1) page = 1;
  var category = typeof query.category === 'string' ? query.category.trim() : '';

  var posts = [];
  var categories = [];
  var failed = false;
  var now = new Date().toISOString();

  try {
    var params = new URLSearchParams();
    params.set('select', 'id,title,slug,excerpt,cover_image_url,cover_alt,category,published_at,reading_time');
    params.set('status', 'in.(published,scheduled)');
    params.set('published_at', 'lte.' + now);
    params.set('order', 'published_at.desc');
    params.set('limit', String(PAGE_SIZE + 1));
    params.set('offset', String((page - 1) * PAGE_SIZE));
    if (category) params.set('category', 'eq.' + category);
    posts = await sbGet(params.toString());
    if (!Array.isArray(posts)) posts = [];
    posts = posts.map(function (post) {
      if (post) post.title = displayTitle(post.title);
      return post;
    });

    var categoryParams = new URLSearchParams();
    categoryParams.set('select', 'category');
    categoryParams.set('status', 'in.(published,scheduled)');
    categoryParams.set('published_at', 'lte.' + now);
    categoryParams.set('order', 'category.asc');
    var rows = await sbGet(categoryParams.toString());
    var seen = {};
    (Array.isArray(rows) ? rows : []).forEach(function (row) {
      if (row && row.category && !seen[row.category]) {
        seen[row.category] = true;
        categories.push(row.category);
      }
    });
  } catch (err) {
    failed = true;
  }

  var hasNext = posts.length > PAGE_SIZE;
  if (hasNext) posts = posts.slice(0, PAGE_SIZE);

  var heading = category ? esc(category) + ' posts' : 'Blog';
  var pageTitle = (category ? category + ' posts' : 'Blog') + (page > 1 ? ' – Page ' + page : '') + ' | Sachin Moun';
  var description = category
    ? 'Articles about ' + category + ' by Sachin Moun — digital marketing with AI.'
    : 'Insights on SEO, paid ads, social media and AI-powered marketing by Sachin Moun.';
  var canonical = site + pageHref(page, category);

  var filters = '';
  if (categories.length) {
    filters = '<nav class="filters" aria-label="Filter posts by category">' +
      '<a class="filter' + (category ? '' : ' active') + '" href="/blog">All</a>' +
      categories.map(function (item) {
        return '<a class="filter' + (item === category ? ' active' : '') + '" href="' + esc(pageHref(1, item)) + '">' + esc(item) + '</a>';
      }).join('') +
      '</nav>';
  }

  var list = '';
  if (posts.length) {
    list = '<div class="post-grid">' + posts.map(card).join('') + '</div>';
  } else if (failed) {
    list = '<div class="empty-state"><p>We could not load posts right now. Please try again shortly.</p></div>';
  } else {
    list = '<div class="empty-state"><p>No posts yet. Coming soon.</p></div>';
  }

  var pager = '';
  if (page > 1 || hasNext) {
    pager = '<nav class="pager" aria-label="Pagination">' +
      (page > 1 ? '<a class="pager-btn" href="' + esc(pageHref(page - 1, category)) + '">&larr; Newer posts</a>' : '<span class="pager-btn disabled" aria-disabled="true">&larr; Newer posts</span>') +
      '<span class="pager-status">Page ' + page + '</span>' +
      (hasNext ? '<a class="pager-btn" href="' + esc(pageHref(page + 1, category)) + '">Older posts &rarr;</a>' : '<span class="pager-btn disabled" aria-disabled="true">Older posts &rarr;</span>') +
      '</nav>';
  }

  var jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: pageTitle,
    url: canonical,
    description: description,
    isPartOf: { '@type': 'WebSite', name: 'Sachin Moun Portfolio', url: site + '/' },
    mainEntity: {
      '@type': 'ItemList',
      itemListElement: posts.map(function (post, index) {
        return {
          '@type': 'ListItem',
          position: index + 1,
          url: site + '/blog/' + encodeURIComponent(String(post.slug || '')),
          name: post.title
        };
      })
    }
  };

  var body = [
    '<main id="main">',
    '<header class="blog-hero wrap">',
    '<p class="eyebrow">Insights</p>',
    '<h1>' + (category ? heading : 'Latest from the <span class="grad">blog</span>') + '</h1>',
    '<p class="lede">' + esc(description) + '</p>',
    '</header>',
    '<div class="wrap blog-list">',
    filters,
    list,
    pager,
    '</div>',
    '</main>'
  ].join('');

  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
  res.end(renderPage({
    title: pageTitle,
    description: description,
    canonical: canonical,
    ogType: 'website',
    jsonLd: jsonLd,
    active: 'blog',
    body: body
  }));
};
