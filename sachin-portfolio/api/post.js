const {
  esc, absoluteUrl, formatDate, readingTime, renderPage, sbGet, getSiteUrl, truncate, displayTitle
} = require('./_layout');

function safeUrl(url) {
  var v = String(url || '').trim();
  if (!v) return '';
  if (/^(https?:|mailto:|\/|#)/i.test(v)) return v;
  return '';
}

function sanitize(html) {
  var ALLOWED = { h2:1,h3:1,h4:1,p:1,ul:1,ol:1,li:1,blockquote:1,pre:1,code:1,strong:1,em:1,a:1,img:1,hr:1,br:1 };
  var ALLOWED_ATTRS = { a:['href','title','rel','target'], img:['src','alt','title','width','height','loading','decoding'], code:['class'], pre:['class'] };
  var out = String(html || '');
  out = out.replace(/<\s*(script|style|iframe|object|embed|form)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '');
  out = out.replace(/<!--[\s\S]*?-->/g, '');
  out = out.replace(/<\s*\/?\s*([a-z0-9]+)([^>]*)>/gi, function(match, tag) {
    var t = tag.toLowerCase();
    var closing = /^\s*<\s*\//.test(match);
    if (!ALLOWED[t]) return '';
    if (closing) return '</' + t + '>';
    var attrs = match.slice(match.indexOf(tag) + tag.length, match.lastIndexOf('>'));
    var allowed = ALLOWED_ATTRS[t] || [];
    var clean = '';
    if (allowed.length && attrs) {
      var re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
      var m;
      while ((m = re.exec(attrs))) {
        var name = m[1].toLowerCase();
        if (allowed.indexOf(name) === -1) continue;
        var val = (m[2] != null ? m[2] : (m[3] != null ? m[3] : (m[4] != null ? m[4] : '')));
        if (name === 'href' || name === 'src') { val = safeUrl(val); if (!val) continue; }
        clean += ' ' + name + '="' + esc(val) + '"';
      }
    }
    if (t === 'a') {
      var hrefM = clean.match(/\shref="([^"]*)"/i);
      var href = hrefM ? hrefM[1] : '';
      if (/^https?:/i.test(href)) {
        if (!/\srel=/.test(clean)) clean += ' rel="noopener"';
        if (!/\starget=/.test(clean)) clean += ' target="_blank"';
      }
    }
    if (t === 'img') {
      if (!/\sloading=/.test(clean)) clean += ' loading="lazy"';
      if (!/\sdecoding=/.test(clean)) clean += ' decoding="async"';
      if (!/\salt=/.test(clean)) clean += ' alt=""';
      return '<img' + clean + '>';
    }
    if (t === 'hr' || t === 'br') return '<' + t + '>';
    return '<' + t + clean + '>';
  });
  return out;
}

function inlineMd(text) {
  var s = esc(String(text || ''));
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g, function(_, alt, url, title) {
    var u = safeUrl(url);
    if (!u) return esc(alt);
    return '<img src="' + esc(u) + '" alt="' + esc(alt) + '"' + (title ? ' title="' + esc(title) + '"' : '') + ' loading="lazy" decoding="async">';
  });
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g, function(_, label, url, title) {
    var u = safeUrl(url);
    if (!u) return label;
    var ext = /^https?:/i.test(u);
    return '<a href="' + esc(u) + '"' + (title ? ' title="' + esc(title) + '"' : '') + (ext ? ' rel="noopener" target="_blank"' : '') + '>' + label + '</a>';
  });
  s = s.replace(/`([^`]+)`/g, function(_, code) { return '<code>' + code + '</code>'; });
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/__([^_]+)__/g, '<strong>$1</strong>');
  s = s.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
  s = s.replace(/_([^_\n]+)_/g, '<em>$1</em>');
  return s;
}

function renderMarkdown(markdown) {
  var src = String(markdown || '').replace(/\r\n?/g, '\n');
  var lines = src.split('\n');
  var out = [];
  var i = 0;
  while (i < lines.length) {
    var line = lines[i];
    if (!line.trim()) { i++; continue; }
    var fence = line.match(/^```([\w-]*)\s*$/);
    if (fence) {
      var lang = fence[1] || '';
      var code = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) { code.push(lines[i]); i++; }
      if (i < lines.length) i++;
      out.push('<pre><code' + (lang ? ' class="language-' + esc(lang) + '"' : '') + '>' + esc(code.join('\n')) + '</code></pre>');
      continue;
    }
    var hm = line.match(/^(#{1,6})\s+(.*)$/);
    if (hm) {
      var level = hm[1].length;
      if (level < 2) level = 2;
      if (level > 4) level = 4;
      out.push('<h' + level + '>' + inlineMd(hm[2].trim()) + '</h' + level + '>');
      i++; continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line.trim())) { out.push('<hr>'); i++; continue; }
    if (/^>\s?/.test(line)) {
      var bq = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) { bq.push(lines[i].replace(/^>\s?/, '')); i++; }
      out.push('<blockquote><p>' + inlineMd(bq.join('\n').trim()).replace(/\n/g, '<br>') + '</p></blockquote>');
      continue;
    }
    if (/^[\s]*[-*+]\s+/.test(line)) {
      var items = [];
      while (i < lines.length && /^[\s]*[-*+]\s+/.test(lines[i])) { items.push('<li>' + inlineMd(lines[i].replace(/^[\s]*[-*+]\s+/, '').trim()) + '</li>'); i++; }
      out.push('<ul>' + items.join('') + '</ul>');
      continue;
    }
    if (/^[\s]*\d+\.\s+/.test(line)) {
      var oitems = [];
      while (i < lines.length && /^[\s]*\d+\.\s+/.test(lines[i])) { oitems.push('<li>' + inlineMd(lines[i].replace(/^[\s]*\d+\.\s+/, '').trim()) + '</li>'); i++; }
      out.push('<ol>' + oitems.join('') + '</ol>');
      continue;
    }
    var para = [line.trim()];
    i++;
    while (i < lines.length && lines[i].trim() && !/^(#{1,6})\s+/.test(lines[i]) && !/^```/.test(lines[i]) && !/^>\s?/.test(lines[i]) && !/^[\s]*[-*+]\s+/.test(lines[i]) && !/^[\s]*\d+\.\s+/.test(lines[i]) && !/^(-{3,}|\*{3,}|_{3,})\s*$/.test(lines[i].trim())) {
      para.push(lines[i].trim()); i++;
    }
    out.push('<p>' + inlineMd(para.join(' ')) + '</p>');
  }
  return out.join('\n');
}

function cleanContent(markdown) {
  try {
    return sanitize(renderMarkdown(String(markdown || '')));
  } catch (err) {
    console.error('[post] Markdown render failed:', err && err.stack ? err.stack : err);
    var fallback = esc(String(markdown || '')).replace(/\n+/g, '</p><p>');
    return fallback ? '<p>' + fallback + '</p>' : '';
  }
}

function tagList(tags) {
  if (Array.isArray(tags)) return tags.filter(Boolean).map(String);
  if (typeof tags === 'string') {
    return tags.split(',').map(function (tag) { return tag.trim(); }).filter(Boolean);
  }
  return [];
}

function cleanFaq(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map(function (item) {
      return {
        q: String((item && item.q) || '').trim(),
        a: String((item && item.a) || '').trim()
      };
    })
    .filter(function (item) { return item.q && item.a; })
    .slice(0, 20);
}

function relatedCard(post) {
  var href = '/blog/' + encodeURIComponent(String(post.slug || ''));
  var category = post.category ? String(post.category) : '';
  var cover = post.cover_image_url
    ? '<img src="' + esc(post.cover_image_url) + '" alt="' + esc(post.cover_alt || post.title) + '" loading="lazy" decoding="async">'
    : '<span class="post-cover-fallback" aria-hidden="true">' + esc((category || 'Blog').slice(0, 1)) + '</span>';
  return [
    '<article class="related-card">',
    '<a class="related-media" href="' + esc(href) + '" aria-label="' + esc(post.title) + '">' + cover + '</a>',
    '<div class="related-body">',
    category ? '<span class="pill">' + esc(category) + '</span>' : '',
    '<h3><a href="' + esc(href) + '">' + esc(post.title) + '</a></h3>',
    '<div class="post-meta"><time datetime="' + esc(post.published_at) + '">' + esc(formatDate(post.published_at)) + '</time><span aria-hidden="true">·</span><span>' + esc(readingTime(post)) + '</span></div>',
    '</div>',
    '</article>'
  ].join('');
}

function send(res, status, html, cache) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', cache || 's-maxage=60, stale-while-revalidate=300');
  res.end(html);
}

function notFound(res, site) {
  var body = [
    '<main id="main" class="wrap">',
    '<section class="error-page">',
    '<p class="eyebrow">404</p>',
    '<h1>Post not found</h1>',
    '<p>This post does not exist or is no longer published.</p>',
    '<a class="btn" href="/blog">Back to blog</a>',
    '</section>',
    '</main>'
  ].join('');
  send(res, 404, renderPage({
    title: 'Post not found | Sachin Moun',
    description: 'The requested blog post could not be found.',
    canonical: site + '/blog',
    noindex: true,
    active: 'blog',
    body: body
  }));
}

function errorPage(res, site, message, detail) {
  var body = [
    '<main id="main" class="wrap">',
    '<section class="error-page">',
    '<p class="eyebrow">Error</p>',
    '<h1>' + esc(message || 'Blog unavailable') + '</h1>',
    '<p>We could not load this post right now. Please try again shortly.</p>',
    detail ? '<p style="font-size:12px;opacity:.65;word-break:break-word">' + esc(detail) + '</p>' : '',
    '<a class="btn" href="/blog">Back to blog</a>',
    '</section>',
    '</main>'
  ].join('');
  send(res, 500, renderPage({
    title: 'Blog unavailable | Sachin Moun',
    description: 'The blog is temporarily unavailable.',
    canonical: site + '/blog',
    noindex: true,
    active: 'blog',
    body: body
  }), 'no-store');
}

module.exports = async function handler(req, res) {
  var site = getSiteUrl();
  try {
    var query = (req && req.query) || {};
    var slug = typeof query.slug === 'string' ? query.slug.trim() : '';
    if (!slug) { notFound(res, site); return; }

    var now = new Date().toISOString();
    var post = null;
    try {
      var params = new URLSearchParams();
      params.set('select', '*');
      params.set('slug', 'eq.' + slug);
      params.set('status', 'in.(published,scheduled)');
      params.set('published_at', 'lte.' + now);
      params.set('limit', '1');
      var rows = await sbGet(params.toString());
      if (Array.isArray(rows) && rows.length) post = rows[0];
    } catch (err) {
      console.error('[post] Supabase fetch failed:', err && err.stack ? err.stack : err);
      errorPage(res, site, 'Blog unavailable');
      return;
    }

    if (!post) {
      try {
        var rp = new URLSearchParams();
        rp.set('select', 'post_id,old_slug,blog_posts(slug,status,published_at,noindex)');
        rp.set('old_slug', 'eq.' + slug.toLowerCase());
        rp.set('limit', '1');
        var rrows = await sbGetTable('blog_slug_redirects', rp.toString());
        var redir = Array.isArray(rrows) && rrows[0];
        var target = redir && redir.blog_posts;
        var targetSlug = target && target.slug ? String(target.slug) : '';
        var live = target && (target.status === 'published' || target.status === 'scheduled') && (!target.published_at || new Date(target.published_at).getTime() <= Date.now());
        if (targetSlug && live) {
          res.statusCode = 301;
          res.setHeader('Location', site + '/blog/' + encodeURIComponent(targetSlug));
          res.setHeader('Cache-Control', 's-maxage=0, stale-while-revalidate=60');
          res.end();
          return;
        }
      } catch (rerr) {
        console.error('[post] Redirect lookup failed:', rerr && rerr.stack ? rerr.stack : rerr);
      }
      notFound(res, site);
      return;
    }

    post.title = displayTitle(post.title);
    var postSlug = String(post.slug || slug);
    var canonical = site + '/blog/' + encodeURIComponent(postSlug);
    var title = post.seo_title ? String(post.seo_title) : String(post.title) + ' | Sachin Moun';
    var description = post.seo_description ? String(post.seo_description) : (post.excerpt ? String(post.excerpt) : truncate(post.content, 160));
    var ogImage = post.cover_image_url ? absoluteUrl(post.cover_image_url, site) : site + '/og-image.png';
    var author = post.author ? String(post.author) : 'Sachin Moun';
    var category = post.category ? String(post.category) : '';
    var contentHtml = cleanContent(post.content);
    var tags = tagList(post.tags);
    var faqs = cleanFaq(post.faq);

    var related = [];
    try {
      var relatedParams = new URLSearchParams();
      relatedParams.set('select', 'id,title,slug,excerpt,cover_image_url,cover_alt,category,published_at,reading_time');
      relatedParams.set('status', 'in.(published,scheduled)');
      relatedParams.set('published_at', 'lte.' + now);
      relatedParams.set('order', 'published_at.desc');
      relatedParams.set('limit', '3');
      if (post.category) relatedParams.set('category', 'eq.' + post.category);
      if (post.id != null) relatedParams.set('id', 'neq.' + post.id);
      var relatedRows = await sbGet(relatedParams.toString());
      if (Array.isArray(relatedRows)) related = relatedRows;
      if (!related.length) {
        var fallbackParams = new URLSearchParams();
        fallbackParams.set('select', 'id,title,slug,excerpt,cover_image_url,cover_alt,category,published_at,reading_time');
        fallbackParams.set('status', 'in.(published,scheduled)');
        fallbackParams.set('published_at', 'lte.' + now);
        fallbackParams.set('order', 'published_at.desc');
        fallbackParams.set('limit', '3');
        if (post.id != null) fallbackParams.set('id', 'neq.' + post.id);
        var fallbackRows = await sbGet(fallbackParams.toString());
        if (Array.isArray(fallbackRows)) related = fallbackRows;
      }
    } catch (err) {
      console.error('[post] Related posts fetch failed:', err && err.stack ? err.stack : err);
      related = [];
    }
    related = related.slice(0, 3).map(function (item) { if (item) item.title = displayTitle(item.title); return item; });

    var coverAlt = post.cover_alt || post.title || 'Blog post cover';
  var fallbackLabel = (post.category || 'Blog');
  var cover = post.cover_image_url
    ? '<figure class="post-cover"><img src="' + esc(post.cover_image_url) + '" alt="' + esc(coverAlt) + '" loading="eager" decoding="async" fetchpriority="high" width="1200" height="630" onerror="this.style.display=\'none\';var f=this.nextElementSibling;if(f)f.style.display=\'grid\';"><span class="post-cover-fallback post-cover-fallback-hero post-cover-fallback-hidden" aria-hidden="true"><span class="post-cover-fallback-inner">' + esc(fallbackLabel) + '</span></span></figure>'
    : '<figure class="post-cover"><span class="post-cover-fallback post-cover-fallback-hero" aria-hidden="true"><span class="post-cover-fallback-inner">' + esc(fallbackLabel) + '</span></span></figure>';

    var metaLine = [
      '<div class="post-meta post-meta-line">',
      '<time datetime="' + esc(post.published_at) + '">' + esc(formatDate(post.published_at)) + '</time>',
      '<span aria-hidden="true">·</span>',
      '<span>' + esc(readingTime(post)) + '</span>',
      category ? '<span aria-hidden="true">·</span><a class="meta-link" href="/blog?category=' + encodeURIComponent(category) + '">' + esc(category) + '</a>' : '',
      '<span aria-hidden="true">·</span>',
      '<span>By ' + esc(author) + '</span>',
      '</div>'
    ].join('');

    var shareUrl = canonical;
    var shareText = String(post.title) + ' ' + shareUrl;
    var share = [
      '<section class="share" aria-label="Share this post">',
      '<h2>Share this post</h2>',
      '<div class="share-actions">',
      '<a class="share-btn wa" href="' + esc('https://wa.me/?text=' + encodeURIComponent(shareText)) + '" target="_blank" rel="noopener">WhatsApp</a>',
      '<a class="share-btn li" href="' + esc('https://www.linkedin.com/sharing/share-offsite/?url=' + encodeURIComponent(shareUrl)) + '" target="_blank" rel="noopener">LinkedIn</a>',
      '<button class="share-btn copy-link" type="button" data-url="' + esc(shareUrl) + '">Copy link</button>',
      '</div>',
      '</section>'
    ].join('');

    var copyScript = [
      '<script>',
      '(function(){',
      '  var button = document.querySelector(".copy-link");',
      '  if (!button) return;',
      '  function fallback(text) {',
      '    try {',
      '      var area = document.createElement("textarea");',
      '      area.value = text;',
      '      document.body.appendChild(area);',
      '      area.select();',
      '      document.execCommand("copy");',
      '      document.body.removeChild(area);',
      '      return true;',
      '    } catch (err) { return false; }',
      '  }',
      '  button.addEventListener("click", function(){',
      '    var url = button.getAttribute("data-url");',
      '    function done(){ button.textContent = "Link copied"; setTimeout(function(){ button.textContent = "Copy link"; }, 2000); }',
      '    if (navigator.clipboard && navigator.clipboard.writeText) {',
      '      navigator.clipboard.writeText(url).then(done).catch(function(){ if (fallback(url)) done(); });',
      '    } else if (fallback(url)) { done(); }',
      '  });',
      '})();',
      '</script>'
    ].join('\n');

    var tagsHtml = tags.length
      ? '<div class="tags" aria-label="Tags">' + tags.map(function (tag) { return '<span class="tag">#' + esc(tag) + '</span>'; }).join('') + '</div>'
      : '';
    var faqHtml = faqs.length
      ? '<section class="post-faq" aria-label="Frequently asked questions" itemscope itemtype="https://schema.org/FAQPage">' +
        '<h2>Frequently asked questions</h2>' +
        faqs.map(function (item) {
          return [
            '<div class="faq-item" itemprop="mainEntity" itemscope itemtype="https://schema.org/Question">',
            '<h3 itemprop="name">' + esc(item.q) + '</h3>',
            '<div itemprop="acceptedAnswer" itemscope itemtype="https://schema.org/Answer"><p itemprop="text">' + esc(item.a) + '</p></div>',
            '</div>'
          ].join('');
        }).join('') +
        '</section>'
      : '';
    var relatedHtml = related.length
      ? '<section class="related"><h2>Related posts</h2><div class="related-grid">' + related.map(relatedCard).join('') + '</div></section>'
      : '';

    var body = [
      '<main id="main">',
      '<article class="post">',
      '<div class="wrap post-wrap">',
      '<nav class="breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a><span aria-hidden="true">/</span><a href="/blog">Blog</a><span aria-hidden="true">/</span><span aria-current="page">' + esc(post.title) + '</span></nav>',
      '<header class="post-header">',
      category ? '<a class="pill" href="/blog?category=' + encodeURIComponent(category) + '">' + esc(category) + '</a>' : '',
      '<h1>' + esc(post.title) + '</h1>',
      metaLine,
      '</header>',
      cover,
      '<div class="post-content">' + contentHtml + '</div>',
      tagsHtml,
      faqHtml,
      share,
      '<div class="author-box">',
      '<span class="author-avatar" aria-hidden="true">S</span>',
      '<div><p class="author-name">' + esc(author) + '</p><p class="author-role">Digital Marketing with AI Expert</p><p class="author-bio">Sachin helps brands grow with SEO, paid ads, content and AI-powered automation.</p><a class="author-link" href="/#contact">Work with Sachin →</a></div>',
      '</div>',
      '<div class="post-footer"><a class="btn ghost" href="/blog">&larr; Back to blog</a></div>',
      '</div>',
      relatedHtml,
      '</article>',
      '</main>'
    ].join('');

    var jsonLdGraph = [
      {
        '@type': 'Article',
        headline: post.seo_title || post.title,
        description: description,
        image: [ogImage],
        datePublished: post.published_at,
        dateModified: post.updated_at || post.published_at,
        author: { '@type': 'Person', name: author, url: site + '/' },
        publisher: { '@type': 'Person', name: 'Sachin Moun', url: site + '/' },
        mainEntityOfPage: { '@type': 'WebPage', '@id': canonical },
        keywords: tags.join(', ')
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: site + '/' },
          { '@type': 'ListItem', position: 2, name: 'Blog', item: site + '/blog' },
          { '@type': 'ListItem', position: 3, name: post.title, item: canonical }
        ]
      }
    ];
    if (faqs.length) {
      jsonLdGraph.push({
        '@type': 'FAQPage',
        mainEntity: faqs.map(function (item) {
          return { '@type': 'Question', name: item.q, acceptedAnswer: { '@type': 'Answer', text: item.a } };
        })
      });
    }
    var jsonLd = { '@context': 'https://schema.org', '@graph': jsonLdGraph };

    send(res, 200, renderPage({
      title: title,
      description: description,
      canonical: canonical,
      ogType: 'article',
      ogImage: ogImage,
      jsonLd: jsonLd,
      noindex: !!post.noindex,
      active: 'blog',
      body: body + copyScript
    }));
  } catch (err) {
    console.error('[post] Unhandled error:', err && err.stack ? err.stack : err);
    try {
      errorPage(res, getSiteUrl(), 'Blog unavailable');
    } catch (inner) {
      console.error('[post] Failed to render error page:', inner && inner.stack ? inner.stack : inner);
      res.statusCode = 500;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('Blog unavailable');
    }
  }
};
