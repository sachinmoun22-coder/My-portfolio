export const BLOG_CATEGORIES = [
  'Digital Marketing',
  'AI',
  'SEO',
  'Social Media',
  'Web Development',
  'Video Editing'
]

export function slugifyCategory(name) {
  return String(name || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60)
}

export function mergeCategories(rows, extras = []) {
  const names = []
  const seen = new Set()
  for (const value of [...BLOG_CATEGORIES, ...(Array.isArray(rows) ? rows : []), ...(Array.isArray(extras) ? extras : [])]) {
    const name = typeof value === 'string' ? value.trim() : String(value?.name || '').trim()
    if (!name) continue
    const key = name.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    names.push(name)
  }
  return names
}
