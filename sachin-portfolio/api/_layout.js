const DEFAULT_SITE = 'https://my-portfolio-sachin-portfolio.vercel.app';

function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getSiteUrl() {
  var raw = (process.env.SITE_URL || DEFAULT_SITE).trim();
  if (!/^https?:\/\//i.test(raw)) raw = 'https://' + raw;
  return raw.replace(/\/+$/, '');
}

function absoluteUrl(url, site) {
  var value = String(url || '').trim();
  if (!value) return '';
  if (/^https?:\/\//i.test(value)) return value;
  return String(site).replace(/\/+$/, '') + '/' + value.replace(/^\/+/, '');
}

function formatDate(value) {
  var date = new Date(value);
  if (isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC'
  });
}

function readingTime(post) {
  var stored = parseInt(post && post.reading_time, 10);
  if (stored > 0) return stored + ' min read';
  var words = String((post && post.content) || '').replace(/<[^>]*>/g, ' ').trim().split(/\s+/).filter(Boolean).length;
  if (!words) words = String((post && post.excerpt) || '').trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words / 200)) + ' min read';
}

function truncate(value, length) {
  var text = String(value || '').replace(/\s+/g, ' ').trim();
  if (text.length <= length) return text;
  return text.slice(0, length - 1).replace(/\s+\S*$/, '') + '…';
}

function sbGet(query) {
  var url = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
  var key = process.env.SUPABASE_ANON_KEY || '';
  if (!url || !key) return Promise.reject(new Error('Missing SUPABASE_URL or SUPABASE_ANON_KEY'));
  return fetch(url + '/rest/v1/blog_posts?' + query, {
    headers: {
      apikey: key,
      Authorization: 'Bearer ' + key
    }
  }).then(function (res) {
    if (!res.ok) throw new Error('Supabase request failed with ' + res.status);
    return res.json();
  });
}

function jsonLdScript(data) {
  if (!data) return '';
  var json = JSON.stringify(data).replace(/</g, '\\u003c');
  return '<script type="application/ld+json">' + json + '</script>';
}

function navItem(href, label, active) {
  var isActive = active && ((label === 'Blog' && href === '/blog') || (label === 'Home' && href === '/'));
  return '<a href="' + esc(href) + '"' + (isActive ? ' class="active"' : '') + '>' + esc(label) + '</a>';
}

function renderPage(options) {
  var opts = options || {};
  var site = getSiteUrl();
  var title = opts.title || 'Sachin Moun';
  var description = opts.description || 'Sachin Moun — Digital Marketing with AI expert.';
  var canonical = opts.canonical || site + '/';
  var ogImage = absoluteUrl(opts.ogImage || '/og-image.png', site);
  var ogType = opts.ogType || 'website';
  var noindex = !!opts.noindex;
  var active = opts.active || '';
  var body = opts.body || '';

  var head = [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<script>',
    '  window.dataLayer = window.dataLayer || [];',
    '  function gtag(){dataLayer.push(arguments);}',
    "  gtag('js', new Date());",
    '</script>',
    '<script async src="https://www.googletagmanager.com/gtm.js?id=GTM-5997HQ5W"></script>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
    '<title>' + esc(title) + '</title>',
    '<meta name="description" content="' + esc(description) + '">',
    '<meta name="robots" content="' + (noindex ? 'noindex,follow' : 'index,follow') + '">',
    '<link rel="canonical" href="' + esc(canonical) + '">',
    '<meta name="theme-color" content="#3b82f6">',
    '<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' viewBox=\'0 0 100 100\'%3E%3Ctext y=\'.9em\' font-size=\'90\'%3E🤖%3C/text%3E%3C/svg%3E">',
    '<link rel="manifest" href="/site.webmanifest">',
    '<meta property="og:type" content="' + esc(ogType) + '">',
    '<meta property="og:url" content="' + esc(canonical) + '">',
    '<meta property="og:title" content="' + esc(title) + '">',
    '<meta property="og:description" content="' + esc(description) + '">',
    '<meta property="og:image" content="' + esc(ogImage) + '">',
    '<meta property="og:image:alt" content="' + esc(title) + '">',
    '<meta property="og:site_name" content="Sachin Moun Portfolio">',
    '<meta name="twitter:card" content="summary_large_image">',
    '<meta name="twitter:url" content="' + esc(canonical) + '">',
    '<meta name="twitter:title" content="' + esc(title) + '">',
    '<meta name="twitter:description" content="' + esc(description) + '">',
    '<meta name="twitter:image" content="' + esc(ogImage) + '">',
    '<meta name="twitter:image:alt" content="' + esc(title) + '">',
    jsonLdScript(opts.jsonLd),
    '<link rel="preconnect" href="https://fonts.googleapis.com">',
    '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>',
    '<link href="https://fonts.googleapis.com/css2?family=Outfit:wght@400;600;700;800&family=Plus+Jakarta+Sans:wght@400;500;600&display=swap" rel="stylesheet">',
    '<link rel="stylesheet" href="/blog.css">',
    '</head>'
  ].filter(Boolean).join('\n');

  var nav = [
    '<nav class="site-nav">',
    '<a class="brand" href="/">Sachin Moun<span class="dot">.</span></a>',
    '<button class="nav-toggle" type="button" aria-label="Menu" aria-expanded="false" aria-controls="navlinks"><i></i><i></i><i></i></button>',
    '<div class="nav-links" id="navlinks">',
    navItem('/', 'Home', active),
    navItem('/#about', 'About', active),
    navItem('/#services', 'Services', active),
    navItem('/#exp', 'Experience', active),
    navItem('/#work', 'Work', active),
    navItem('/#tools', 'Tools', active),
    navItem('/blog', 'Blog', active),
    navItem('/#contact', 'Contact', active),
    '</div>',
    '</nav>'
  ].join('');

  var footer = [
    '<footer class="site-footer">',
    '<p>© 2026 Sachin Moun · Digital Marketing with AI · <a href="/blog">Blog</a></p>',
    '</footer>'
  ].join('');

  var navScript = [
    '<script>',
    '(function(){',
    '  var toggle = document.querySelector(".nav-toggle");',
    '  var panel = document.getElementById("navlinks");',
    '  if (!toggle || !panel) return;',
    '  toggle.addEventListener("click", function(){',
    '    var open = panel.classList.toggle("open");',
    '    toggle.setAttribute("aria-expanded", open ? "true" : "false");',
    '  });',
    '  panel.addEventListener("click", function(e){',
    '    if (e.target && e.target.tagName === "A") {',
    '      panel.classList.remove("open");',
    '      toggle.setAttribute("aria-expanded", "false");',
    '    }',
    '  });',
    '  document.addEventListener("keydown", function(e){',
    '    if (e.key === "Escape") {',
    '      panel.classList.remove("open");',
    '      toggle.setAttribute("aria-expanded", "false");',
    '    }',
    '  });',
    '})();',
    '</script>'
  ].join('\n');

  return head + '\n<body>\n<div class="ambient" aria-hidden="true"></div>\n' + nav + '\n' + body + '\n' + footer + '\n' + navScript + '\n</body>\n</html>';
}

module.exports = {
  esc: esc,
  getSiteUrl: getSiteUrl,
  absoluteUrl: absoluteUrl,
  formatDate: formatDate,
  readingTime: readingTime,
  truncate: truncate,
  sbGet: sbGet,
  renderPage: renderPage
};
