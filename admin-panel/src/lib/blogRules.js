const STOP_WORDS = new Set([
  'a', 'an', 'the', 'of', 'to', 'in', 'on', 'for', 'and', 'is', 'are',
  'with', 'at', 'by', 'from'
])

export function slugify(value) {
  const words = String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/[\s-]+/)
    .filter(Boolean)
  const kept = words.filter(word => !STOP_WORDS.has(word))
  const finalWords = (kept.length ? kept : words).slice(0, 6)
  return finalWords.join('-')
}

export function countWords(text) {
  const matches = String(text || '').trim().match(/\S+/g)
  return matches ? matches.length : 0
}

export function readingTime(value) {
  const words = typeof value === 'number' ? value : countWords(value)
  return Math.max(1, Math.round(words / 200))
}

export function extractHeadings(markdown) {
  const headings = []
  for (const line of String(markdown || '').split(/\r?\n/)) {
    const match = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line)
    if (match) headings.push({ level: match[1].length, text: match[2].trim() })
  }
  return headings
}

export function checkHeadingOrder(markdown) {
  const headings = Array.isArray(markdown) ? markdown : extractHeadings(markdown)
  const issues = []
  let previous = 0
  headings.forEach((heading, index) => {
    if (heading.level === 1) issues.push('H1 is not allowed inside the content')
    if (index === 0 && heading.level > 2) issues.push('Start headings with H2')
    if (previous && heading.level - previous > 1) {
      issues.push(`Heading jumps from H${previous} to H${heading.level}`)
    }
    previous = heading.level
  })
  return { ok: issues.length === 0, issues: [...new Set(issues)] }
}

export function extractInternalLinks(markdown) {
  const links = []
  const pattern = /\]\(\s*(\/blog\/[^\s)]+)\s*(?:"[^"]*")?\s*\)/g
  let match
  while ((match = pattern.exec(String(markdown || ''))) !== null) {
    links.push(match[1])
  }
  return links
}

export function countInternalLinks(markdown) {
  return extractInternalLinks(markdown).length
}

export function imagesWithoutAlt(markdown) {
  const images = []
  const pattern = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g
  let match
  while ((match = pattern.exec(String(markdown || ''))) !== null) {
    if (!match[1].trim()) images.push(match[2])
  }
  return images
}

export function metaTitleFrom(title) {
  const base = String(title || '').trim()
  if (!base) return ''
  const value = `${base} | Sachin Moun`
  return value.length <= 60 ? value : value.slice(0, 60).trimEnd()
}

export function keywordWords(keyword) {
  return String(keyword || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/[\s-]+/)
    .filter(Boolean)
}

export function includesKeyword(text, keyword) {
  const words = keywordWords(keyword)
  if (!words.length) return false
  return String(text || '').toLowerCase().includes(words.join(' '))
}

export function slugHasKeyword(slug, keyword) {
  const words = keywordWords(keyword)
  if (!words.length) return false
  const value = String(slug || '').toLowerCase()
  return words.every(word => value.includes(word))
}

export function innerLinkSlug(href) {
  const clean = String(href || '').split(/[?#]/)[0].replace(/\/+$/, '')
  const parts = clean.split('/').filter(Boolean)
  return parts[parts.length - 1] || ''
}

export function experiencePoints(notes) {
  return String(notes || '')
    .split(/\r?\n/)
    .map(line => line.replace(/^\s*[-*]\s*/, '').trim())
    .filter(Boolean)
}

function cleanFaqItems(value) {
  if (!Array.isArray(value)) return []
  return value.filter(item => item && String(item.q || '').trim() && String(item.a || '').trim())
}

function cleanFactItems(value) {
  if (!Array.isArray(value)) return []
  return value.filter(item => item && String(item.text || '').trim())
}

export function buildSeoChecks(post = {}, context = {}) {
  const title = String(post.title || '')
  const slug = String(post.slug || '')
  const content = String(post.content || '')
  const keyword = String(post.focus_keyword || '').trim()
  const metaTitle = String(post.seo_title || '').trim()
  const metaDescription = String(post.seo_description || '').trim()
  const words = countWords(content)
  const headings = extractHeadings(content)
  const headingOrder = checkHeadingOrder(headings)
  const firstLines = content.split(/\r?\n/).map(line => line.trim()).filter(Boolean).slice(0, 3).join(' ')
  const internalLinks = extractInternalLinks(content)
  const missingAlt = imagesWithoutAlt(content)
  const faqs = cleanFaqItems(post.faq)
  const facts = cleanFactItems(post.facts)
  const points = experiencePoints(post.experience_notes)
  const slugUnique = context.slugUnique !== false
  const hasPublishedList = Array.isArray(context.publishedSlugs)
  const publishedSlugs = new Set((context.publishedSlugs || []).map(item => String(item).toLowerCase()))
  const slugWords = slug ? slug.split('-').filter(Boolean).length : 0
  const slugSyntax = /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)
  const slugQuality = !!slug && slugSyntax && slugWords <= 6 && slugUnique
  const linksExist = !hasPublishedList || internalLinks.every(href => publishedSlugs.has(innerLinkSlug(href).toLowerCase()))
  const linksCount = internalLinks.length
  const linksOkay = linksCount >= 2 && linksCount <= 3 && linksExist
  const factsOkay = facts.length === 0 || facts.every(item => item.checked)
  const hasKeyword = keywordWords(keyword).length > 0
  const h2Match = headings.some(heading => heading.level === 2 && includesKeyword(heading.text, keyword))

  const checks = []

  checks.push({
    key: 'keyword_title',
    label: 'Focus keyword in title',
    ok: hasKeyword && includesKeyword(title, keyword),
    reason: hasKeyword
      ? (includesKeyword(title, keyword) ? 'Found in title' : 'Add the focus keyword to the title')
      : 'Add a focus keyword first'
  })

  checks.push({
    key: 'keyword_slug',
    label: 'Focus keyword in slug',
    ok: hasKeyword && slugHasKeyword(slug, keyword),
    reason: hasKeyword
      ? (slugHasKeyword(slug, keyword) ? 'Found in slug' : 'Add keyword words to the slug')
      : 'Add a focus keyword first'
  })

  checks.push({
    key: 'keyword_intro',
    label: 'Focus keyword in first 2-3 lines',
    ok: hasKeyword && includesKeyword(firstLines, keyword),
    reason: hasKeyword
      ? (includesKeyword(firstLines, keyword) ? 'Found in the intro' : 'Use the keyword in the first 2-3 lines')
      : 'Add a focus keyword first'
  })

  checks.push({
    key: 'keyword_h2',
    label: 'Focus keyword in an H2',
    ok: hasKeyword && h2Match,
    reason: hasKeyword
      ? (h2Match ? 'Found in an H2' : 'Add an H2 that contains the keyword')
      : 'Add a focus keyword first'
  })

  checks.push({
    key: 'keyword_meta',
    label: 'Focus keyword in meta description',
    ok: hasKeyword && includesKeyword(metaDescription, keyword),
    reason: hasKeyword
      ? (includesKeyword(metaDescription, keyword) ? 'Found in meta description' : 'Add the keyword to the meta description')
      : 'Add a focus keyword first'
  })

  checks.push({
    key: 'meta_title_length',
    label: 'Meta title 60 characters or less',
    ok: metaTitle.length > 0 && metaTitle.length <= 60,
    reason: !metaTitle ? 'Add a meta title' : (metaTitle.length <= 60 ? `${metaTitle.length}/60 characters` : `${metaTitle.length}/60 — shorten it`)
  })

  checks.push({
    key: 'meta_description_length',
    label: 'Meta description 140-160 characters',
    ok: metaDescription.length >= 140 && metaDescription.length <= 160,
    reason: !metaDescription
      ? 'Add a meta description'
      : (metaDescription.length >= 140 && metaDescription.length <= 160
        ? `${metaDescription.length} characters`
        : `${metaDescription.length}/160 — aim for 140-160`)
  })

  checks.push({
    key: 'slug_quality',
    label: 'Slug short, lowercase, hyphens only and unique',
    ok: slugQuality,
    reason: !slug
      ? 'Add a slug'
      : !slugUnique
        ? 'This slug is already used'
        : !slugSyntax
          ? 'Use only a-z, 0-9 and hyphens'
          : slugWords > 6
            ? 'Keep the slug to 6 words or less'
            : 'Slug looks good'
  })

  checks.push({
    key: 'word_count',
    label: 'At least 800 words',
    ok: words >= 800,
    reason: words >= 800 ? `${words} words` : `${words}/800 words`
  })

  checks.push({
    key: 'headings',
    label: 'No H1 in content and headings go H2 then H3',
    ok: headingOrder.ok,
    reason: headingOrder.ok ? 'Heading order is clean' : headingOrder.issues[0]
  })

  checks.push({
    key: 'images',
    label: 'Cover image added and every image has alt text',
    ok: !!post.cover_image_url && missingAlt.length === 0,
    reason: !post.cover_image_url
      ? 'Add a cover image'
      : missingAlt.length
        ? `Add alt text to ${missingAlt.length} image(s)`
        : 'Cover and alt text look good'
  })

  checks.push({
    key: 'internal_links',
    label: '2-3 internal links to published posts',
    ok: linksOkay,
    reason: linksCount < 2
      ? `Add at least 2 internal links (${linksCount} now)`
      : linksCount > 3
        ? `Use no more than 3 internal links (${linksCount} now)`
        : !linksExist
          ? 'Some links point to unpublished or missing posts'
          : `${linksCount} internal links`
  })

  checks.push({
    key: 'faqs',
    label: '3-5 FAQ items',
    ok: faqs.length >= 3 && faqs.length <= 5,
    reason: faqs.length >= 3 && faqs.length <= 5 ? `${faqs.length} FAQs` : `${faqs.length}/5 — add 3-5 FAQs`
  })

  checks.push({
    key: 'experience',
    label: 'Experience notes filled (3-5 points)',
    ok: points.length >= 3 && points.length <= 5,
    reason: points.length >= 3 && points.length <= 5 ? `${points.length} points` : `${points.length}/5 — add 3-5 points`
  })

  checks.push({
    key: 'facts',
    label: 'Every fact is ticked',
    ok: factsOkay,
    reason: facts.length === 0
      ? 'No facts to check'
      : factsOkay
        ? `${facts.length} facts checked`
        : `${facts.filter(item => !item.checked).length} fact(s) still unchecked`
  })

  return checks
}

export function seoScoreOf(checks) {
  if (!Array.isArray(checks)) return 0
  return checks.filter(check => check.ok).length
}
