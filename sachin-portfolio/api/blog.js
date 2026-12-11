const { esc, formatDate, readingTime, renderPage, sbGet, sbGetTable, getSiteUrl, truncate, displayTitle } = require('./_layout');

const PAGE_SIZE = 9;

const BLOG_IDENTITY_DEFAULTS = {
  name: 'AI Marketing Notes by Sachin Moun',
  tagline: 'Simple AI-powered digital marketing for beginners',
  about: "I'm Sachin Moun, a digital marketing student at Zed-King Institute, Kaithal. This blog shares simple, beginner-friendly ideas on using AI tools for SEO, content, social media and ads. Posts are written and published automatically by an AI workflow I built as part of my course project."
};

function pageHref(page, category) {
  var params = new URLSearchParams();
  if (page > 1) params.set('page', String(page));
  if (category) params.set('category', category);
  var query = params.toString();
  return '/blog' + (query ? '?' + query : '');
}

function card(post, blogName) {
  var slug = encodeURIComponent(String(post.slug || ''));
  var href = '/blog/' + slug;
  var cover = post.cover_image_url ? String(post.cover_image_url) : '';
  var alt = post.cover_alt || post.title || 'Blog post cover';
  var category = post.category ? String(post.category) : '';
  var fallbackLabel = (blogName || category || 'Blog');
  var fallback = '<span class="post-cover-fallback" aria-hidden="true"><span class="post-cover-fallback-inner">' + esc(fallbackLabel) + '</span></span>';
  var coverHtml = cover
    ? '<img src="' + esc(cover) + '" alt="' + esc(alt) + '" loading="lazy" decoding="async" width="1200" height="630" onerror="this.style.display=\'none\';var f=this.nextElementSibling;if(f)f.style.display=\'grid\';">' + '<span class="post-cover-fallback post-cover-fallback-hidden" aria-hidden="true"><span class="post-cover-fallback-inner">' + esc(fallbackLabel) + '</span></span>'
    : fallback;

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
  try {
    var site = getSiteUrl();
    var query = req.query || {};
    var page = parseInt(query.page, 10);
    if (!isFinite(page) || page < 1) page = 1;
    var category = typeof query.category === 'string' ? query.category.trim() : '';

    var posts = [];
    var categories = [];
    var failed = false;
    var now = new Date().toISOString();
    var identity = {
      blog_name: BLOG_IDENTITY_DEFAULTS.name,
      blog_tagline: BLOG_IDENTITY_DEFAULTS.tagline,
      blog_about: BLOG_IDENTITY_DEFAULTS.about
    };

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
      console.error('[blog] Failed to load posts:', err && err.stack ? err.stack : err);
      failed = true;
    }

    try {
      var identityParams = new URLSearchParams();
      identityParams.set('select', 'key,value');
      identityParams.set('key', 'in.(blog_name,blog_tagline,blog_about)');
      var identityRows = await sbGetTable('site_content', identityParams.toString());
      (Array.isArray(identityRows) ? identityRows : []).forEach(function (row) {
        if (row && identity[row.key] != null && String(row.value || '').trim()) {
          identity[row.key] = String(row.value).trim();
        }
      });
    } catch (err) {
      console.error('[blog] Failed to load blog identity:', err && err.stack ? err.stack : err);
      /* keep the default blog identity */
    }

  var blogName = identity.blog_name || BLOG_IDENTITY_DEFAULTS.name;
  var blogTagline = identity.blog_tagline || BLOG_IDENTITY_DEFAULTS.tagline;
  var blogAbout = identity.blog_about || BLOG_IDENTITY_DEFAULTS.about;

  var hasNext = posts.length > PAGE_SIZE;
  if (hasNext) posts = posts.slice(0, PAGE_SIZE);

  var heading = category ? esc(category) + ' posts' : esc(blogName);
  var pageTitle = (category ? category + ' posts' : blogName) + (page > 1 ? ' – Page ' + page : '');
  if (category) pageTitle += ' | ' + blogName;
  var description = category
    ? 'Articles about ' + category + ' by Sachin Moun — digital marketing with AI.'
    : blogTagline + ' Read beginner-friendly guides on SEO, content, social media and ads.';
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
    list = '<div class="post-grid">' + posts.map(function (p) { return card(p, blogName); }).join('') + '</div>';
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
    '<p class="eyebrow">Blog</p>',
    '<h1>' + heading + '</h1>',
    '<p class="lede">' + esc(category ? description : blogTagline) + '</p>',
    '</header>',
    '<section class="wrap blog-about" aria-labelledby="blog-about-title">',
    '<h2 id="blog-about-title">About this blog</h2>',
    '<p>' + esc(blogAbout) + '</p>',
    '</section>',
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
  } catch (err) {
    console.error('[blog] Unhandled error:', err && err.stack ? err.stack : err);
    try {
      var site = getSiteUrl();
      var body = '<main id="main" class="wrap"><section class="error-page"><p class="eyebrow">Error</p><h1>Blog unavailable</h1><p>We could not load the blog right now. Please try again shortly.</p><a class="btn" href="/">Go home</a></section></main>';
      res.statusCode = 500;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(renderPage({ title: 'Blog unavailable | Sachin Moun', description: 'The blog is temporarily unavailable.', canonical: site + '/blog', noindex: true, active: 'blog', body: body }));
    } catch (inner) {
      console.error('[blog] Failed to render error page:', inner && inner.stack ? inner.stack : inner);
      res.statusCode = 500;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('Blog unavailable');
    }
  }
};
