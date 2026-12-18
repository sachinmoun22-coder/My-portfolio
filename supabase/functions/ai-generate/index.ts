type Json = Record<string, unknown>

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const DEFAULT_MODELS: Record<string, string> = {
  openai: 'gpt-4o-mini',
  groq: 'llama-3.3-70b-versatile',
  openrouter: 'openai/gpt-4o-mini',
  gemini: 'gemini-2.0-flash',
  anthropic: 'claude-3-5-sonnet-latest',
}

const LENGTH_WORDS: Record<string, string> = {
  short: 'about 800 words',
  medium: 'about 1000 words',
  long: 'about 1400 words',
}

const LENGTH_FAQ: Record<string, number> = { short: 4, medium: 5, long: 6 }

const RATE_LIMIT = 60
const RATE_WINDOW_MS = 10 * 60 * 1000
const rateBuckets = new Map<string, number[]>()

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'of', 'to', 'in', 'on', 'for', 'and', 'is', 'are',
  'with', 'at', 'by', 'from',
])

const FIELD_TASKS = new Set([
  'title', 'slug', 'meta_title', 'meta_description', 'excerpt',
  'tags', 'alt_text', 'faq', 'category', 'focus_keyword',
])

function json(body: Json, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

function fail(message: string, reason = 'error', status = 200): Response {
  return json({ ok: false, message, reason }, status)
}

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function getBearerToken(req: Request): string {
  const header = req.headers.get('Authorization') || req.headers.get('authorization') || ''
  const match = header.match(/^Bearer\s+(.+)$/i)
  return match ? match[1].trim() : ''
}

async function fetchJson(url: string, init: RequestInit): Promise<{ res: Response; data: any; text: string }> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 20000)
  try {
    const res = await fetch(url, { ...init, signal: controller.signal })
    const text = await res.text()
    let data: any = null
    try { data = text ? JSON.parse(text) : null } catch { data = null }
    return { res, data, text }
  } finally {
    clearTimeout(timer)
  }
}

function decodeJwtPayload(token: string): Json | null {
  try {
    const parts = token.split('.')
    if (parts.length !== 3) return null
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
    const json = atob(padded)
    const data = JSON.parse(json)
    return data && typeof data === 'object' ? data as Json : null
  } catch {
    return null
  }
}

async function verifyAdmin(req: Request): Promise<{ ok: true; email: string } | { ok: false; message: string; reason: string }> {
  const token = getBearerToken(req)
  if (!token) return { ok: false, reason: 'no_token', message: 'Please log in again (no_token).' }

  const payload = decodeJwtPayload(token)
  const exp = typeof payload?.exp === 'number' ? payload.exp : NaN
  if (!payload || !Number.isFinite(exp) || exp <= Math.floor(Date.now() / 1000)) {
    return { ok: false, reason: 'bad_token', message: 'Please log in again (bad_token).' }
  }

  const role = str(payload.role).toLowerCase()
  if (role !== 'authenticated') {
    return { ok: false, reason: 'not_authenticated', message: 'Please log in again (not_authenticated).' }
  }

  const email = str(payload.email).toLowerCase()
  if (!email) {
    return { ok: false, reason: 'bad_token', message: 'Please log in again (bad_token).' }
  }

  const adminEmail = (Deno.env.get('ADMIN_EMAIL') || 'sachinmoun22@gmail.com').trim().toLowerCase()
  if (email !== adminEmail) {
    return { ok: false, reason: 'email_mismatch', message: 'This account is not the admin (email_mismatch).' }
  }

  return { ok: true, email }
}

function clamp(value: unknown, max: number): string {
  return str(value).replace(/\s+/g, ' ').slice(0, max).trim()
}

function countWords(value: unknown): number {
  const matches = str(value).match(/\S+/g)
  return matches ? matches.length : 0
}

function slugify(value: unknown): string {
  return str(value)
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80)
}

function seoSlug(value: unknown): string {
  const words = slugify(value).split('-').filter(Boolean)
  const kept = words.filter(word => !STOP_WORDS.has(word))
  const chosen = (kept.length >= 3 ? kept : words).slice(0, 6)
  return chosen.join('-')
}

function toArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map(item => str(item)).filter(Boolean)
  }
  if (typeof value === 'string') {
    return value.split(',').map(item => item.trim()).filter(Boolean)
  }
  return []
}

function cleanTags(value: unknown): string[] {
  const seen = new Set<string>()
  const tags: string[] = []
  for (const raw of toArray(value)) {
    const words = raw
      .toLowerCase()
      .replace(/^#/, '')
      .replace(/[^a-z0-9\s-]/g, ' ')
      .split(/[\s-]+/)
      .filter(Boolean)
    if (!words.length || words.length > 3) continue
    const tag = words.join(' ')
    if (seen.has(tag)) continue
    seen.add(tag)
    tags.push(tag)
    if (tags.length >= 6) break
  }
  return tags
}

function cleanFaq(value: unknown, max = 5): Array<{ q: string; a: string }> {
  if (!Array.isArray(value)) return []
  return value
    .map(item => ({
      q: clamp((item as Json)?.q, 220),
      a: clamp((item as Json)?.a, 900),
    }))
    .filter(item => item.q && item.a)
    .slice(0, max)
}

function cleanFacts(value: unknown): Array<{ text: string }> {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const facts: Array<{ text: string }> = []
  for (const item of value) {
    const text = clamp(typeof item === 'string' ? item : (item as Json)?.text, 240)
    const key = text.toLowerCase()
    if (!text || seen.has(key)) continue
    seen.add(key)
    facts.push({ text })
    if (facts.length >= 50) break
  }
  return facts
}

function cleanTitleOptions(value: unknown, keyword: string): string[] {
  const seen = new Set<string>()
  const titles: string[] = []
  const key = keyword.toLowerCase()
  for (const item of toArray(value)) {
    const title = clamp(item, 65)
    if (title.length < 40 || title.length > 65) continue
    if (key && !title.toLowerCase().includes(key)) continue
    if (seen.has(title.toLowerCase())) continue
    seen.add(title.toLowerCase())
    titles.push(title)
    if (titles.length >= 3) break
  }
  return titles
}

function cleanOutline(value: unknown): Array<{ h2: string; h3: string[] }> {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const outline: Array<{ h2: string; h3: string[] }> = []
  for (const item of value) {
    const h2 = clamp((item as Json)?.h2, 140)
    if (!h2 || seen.has(h2.toLowerCase())) continue
    seen.add(h2.toLowerCase())
    const rawH3 = (item as Json)?.h3
    const h3 = (Array.isArray(rawH3) ? rawH3 : rawH3 ? [rawH3] : [])
      .map(part => clamp(part, 120))
      .filter(Boolean)
      .slice(0, 6)
    outline.push({ h2, h3 })
    if (outline.length >= 8) break
  }
  return outline
}

function pickCategory(value: unknown, categories: string[]): string {
  const wanted = str(value).toLowerCase()
  const match = categories.find(item => item.toLowerCase() === wanted)
  if (match) return match
  if (!categories.length) return clamp(value, 60)
  return categories[0] || ''
}

function cleanMetaTitle(value: unknown, title: string): string {
  const suffix = ' | Sachin Moun'
  let source = clamp(value || title, 60)
  if (!source) return ''
  if (source.toLowerCase().includes('sachin moun')) return source.slice(0, 60).trim()
  const maxBase = 60 - suffix.length
  source = source.slice(0, maxBase).trim()
  return `${source}${suffix}`
}

function fitMetaDescription(value: unknown, keyword: string): string {
  let text = clamp(value, 160)
  if (!text) return ''
  if (text.length < 140) {
    const topic = clamp(keyword, 50)
    const extras = [
      topic ? ` Learn ${topic} with a simple, practical guide.` : '',
      ' Read the full guide for clear, step-by-step tips.',
    ].filter(Boolean)
    for (const extra of extras) {
      if (text.length >= 140) break
      const joined = `${text}${extra}`
      text = joined.length <= 160 ? joined : joined.slice(0, 160).trim()
    }
  }
  return text.slice(0, 160).trim()
}

function cleanAlt(value: unknown): string {
  const words = clamp(value, 160).split(/\s+/).filter(Boolean).slice(0, 15)
  return words.join(' ')
}

function stripH1(text: string): string {
  return text
    .split(/\r?\n/)
    .filter(line => !/^\s*#\s+/.test(line))
    .join('\n')
    .trim()
}

function cleanSection(text: unknown, kind: string, h2: string): string {
  let value = stripH1(str(text)).trim()
  if (!value) return ''
  if (kind === 'section') {
    const lines = value.split(/\r?\n/)
    if (/^##\s+/.test(lines[0] || '')) {
      lines[0] = `## ${h2}`
      value = lines.join('\n')
    } else {
      value = `## ${h2}\n\n${value}`
    }
  } else {
    value = value.replace(/^#{2,6}\s+.*\r?\n?/, '').trim()
  }
  if (kind === 'conclusion' && !/\[Contact me\]\(\/#contact\)/i.test(value)) {
    value = `${value}\n\n[Contact me](/#contact)`
  }
  return value
}

function jsonSafe(value: unknown): string {
  try {
    return JSON.stringify(value)
  } catch {
    return '[]'
  }
}



function rateLimitHit(email: string): boolean {
  const key = `email:${email.toLowerCase()}`
  const now = Date.now()
  const recent = (rateBuckets.get(key) || []).filter(stamp => now - stamp < RATE_WINDOW_MS)
  if (recent.length >= RATE_LIMIT) {
    rateBuckets.set(key, recent)
    return true
  }
  recent.push(now)
  rateBuckets.set(key, recent)
  if (rateBuckets.size > 2000) {
    for (const [bucketKey, stamps] of rateBuckets) {
      if (!stamps.length || now - stamps[stamps.length - 1] > RATE_WINDOW_MS) rateBuckets.delete(bucketKey)
    }
  }
  return false
}

function parseJson(text: string): Json {
  let value = str(text)
  value = value.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim()
  try {
    return JSON.parse(value) as Json
  } catch {
    /* try to extract the first JSON object */
  }
  const start = value.indexOf('{')
  const end = value.lastIndexOf('}')
  if (start !== -1 && end > start) {
    try {
      return JSON.parse(value.slice(start, end + 1)) as Json
    } catch {
      /* fall through */
    }
  }
  throw new Error('AI returned an invalid response. Please try again.')
}

async function readJson(res: Response): Promise<Json | null> {
  try {
    return await res.json() as Json
  } catch {
    return null
  }
}

async function callOpenAICompatible(baseUrl: string, system: string, user: string, jsonMode: boolean, extraHeaders: Record<string, string> = {}): Promise<string> {
  const apiKey = Deno.env.get('AI_API_KEY') || ''
  const model = Deno.env.get('AI_MODEL') || DEFAULT_MODELS.openai
  const res = await fetch(baseUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      ...extraHeaders,
    },
    body: JSON.stringify({
      model,
      temperature: 0.6,
      max_tokens: 4096,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
    }),
  })
  const data = await readJson(res)
  if (!res.ok) {
    const message = str((data?.error as Json)?.message) || str(data?.message) || `AI provider error (${res.status})`
    throw new Error(message)
  }
  const choices = data?.choices as Array<Json> | undefined
  return str(choices?.[0]?.message ? (choices[0].message as Json).content : '')
}

async function callGemini(system: string, user: string, jsonMode: boolean): Promise<string> {
  const apiKey = Deno.env.get('AI_API_KEY') || ''
  const model = Deno.env.get('AI_MODEL') || DEFAULT_MODELS.gemini
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: {
        temperature: 0.6,
        maxOutputTokens: 4096,
        ...(jsonMode ? { responseMimeType: 'application/json' } : {}),
      },
    }),
  })
  const data = await readJson(res)
  if (!res.ok) {
    const message = str((data?.error as Json)?.message) || `AI provider error (${res.status})`
    throw new Error(message)
  }
  const candidates = data?.candidates as Array<Json> | undefined
  const parts = (candidates?.[0]?.content as Json)?.parts as Array<Json> | undefined
  return (parts || []).map(part => str(part.text)).join('')
}

async function callAnthropic(system: string, user: string): Promise<string> {
  const apiKey = Deno.env.get('AI_API_KEY') || ''
  const model = Deno.env.get('AI_MODEL') || DEFAULT_MODELS.anthropic
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model,
      max_tokens: 4096,
      temperature: 0.6,
      system,
      messages: [{ role: 'user', content: user }],
    }),
  })
  const data = await readJson(res)
  if (!res.ok) {
    const message = str((data?.error as Json)?.message) || `AI provider error (${res.status})`
    throw new Error(message)
  }
  const content = data?.content as Array<Json> | undefined
  return (content || []).map(block => str(block.text)).join('')
}

async function callAI(system: string, user: string, jsonMode = true): Promise<string> {
  const provider = (Deno.env.get('AI_PROVIDER') || 'openai').toLowerCase()
  if (!Deno.env.get('AI_API_KEY')) {
    throw new Error('AI is not configured. Add AI_API_KEY in Supabase Edge Function secrets.')
  }
  switch (provider) {
    case 'groq':
      return callOpenAICompatible('https://api.groq.com/openai/v1/chat/completions', system, user, jsonMode)
    case 'openrouter':
      return callOpenAICompatible('https://openrouter.ai/api/v1/chat/completions', system, user, jsonMode, {
        'HTTP-Referer': Deno.env.get('SITE_URL') || 'https://sachin-moun.vercel.app',
        'X-Title': 'Sachin Moun Portfolio Admin',
      })
    case 'gemini':
    case 'google':
      return callGemini(system, user, jsonMode)
    case 'anthropic':
    case 'claude':
      return callAnthropic(system, user)
    case 'openai':
    default:
      return callOpenAICompatible('https://api.openai.com/v1/chat/completions', system, user, jsonMode)
  }
}

function languageRule(language: string): string {
  const value = language.toLowerCase()
  if (value === 'hindi') return 'Write in Hindi using Devanagari script.'
  if (value === 'hinglish') return 'Write in Hinglish (Hindi words in Latin script mixed with English), the way Indian professionals speak.'
  return 'Write in clear English.'
}

function contextLines(body: Json): string {
  const existing = (body.existing as Json) || {}
  const lines: string[] = []
  if (str(body.title)) lines.push(`Topic / title: ${str(body.title)}`)
  if (str(body.keywords)) lines.push(`Target keywords: ${str(body.keywords)}`)
  if (str(body.audience)) lines.push(`Audience: ${str(body.audience)}`)
  lines.push(`Tone: ${str(body.tone) || 'Simple'}`)
  lines.push(languageRule(str(body.language) || 'English'))
  lines.push(`Length: ${LENGTH_WORDS[str(body.length).toLowerCase()] || LENGTH_WORDS.medium}`)
  if (str(existing.category)) lines.push(`Existing category: ${str(existing.category)}`)
  if (str(existing.excerpt)) lines.push(`Existing excerpt: ${clamp(existing.excerpt, 300)}`)
  return lines.join('\n')
}

const BASE_SYSTEM = [
  'You are an expert SEO blog writer, editor and fact checker for Sachin Moun, a digital marketing with AI expert.',
  'Follow EVERY rule below, without exception:',
  '- Never make up facts. No fake numbers, studies, quotes, prices, dates or links.',
  '- Stay on the topic of the title and focus keyword. Never mix in terms or examples from unrelated subjects.',
  '- Use Indian units: metres, kilograms and rupees.',
  '- Use ONLY the writer\'s Experience Notes for personal experience. Never invent experiences. If the notes are short, write in general terms instead of inventing details.',
  '- Write for the reader. Never talk to the writer inside the blog (no "you should write", "aap likhiye" style instructions).',
  '- No clickbait and no false promises. Use simple language in the chosen language: English, Hindi in Devanagari, or Hinglish. Use only one language per post.',
  '- Put the focus keyword in the title, slug, first 2-3 lines, at least one H2 and the meta description, without repeating it too much.',
  '- Use internal links ONLY from the candidate list given in the request. Never invent a link.',
  '- Return ONLY valid JSON with the exact shape requested. No markdown fences, no extra commentary.',
].join('\n')

function outlinePrompt(body: Json): string {
  const categories = toArray(body.categories)
  return [
    'Plan a practical blog post for the target reader.',
    `Focus keyword: ${str(body.focus_keyword) || str(body.keywords) || str(body.title)}`,
    `Target reader: ${str(body.target_reader) || str(body.audience) || 'General Indian readers'}`,
    languageRule(str(body.language) || 'English'),
    `Tone: ${str(body.tone) || 'Simple'}`,
    `Writer's real experience notes:\n${str(body.experience_notes) || 'No notes provided. Keep personal claims general.'}`,
    `Choose exactly one category from: ${jsonSafe(categories)}`,
    'Create 3 title options. Each title must be 40-65 characters and must contain the focus keyword.',
    'Create an outline with 5 to 8 H2 sections. Add H3 sub-points only where they genuinely help.',
    'Return JSON with exactly this shape:',
    '{"title_options":["title one","title two","title three"],"outline":[{"h2":"section heading","h3":["sub point"]}],"category":"one category from the list"}',
  ].join('\n')
}

function sectionPrompt(body: Json): string {
  const outline = cleanOutline(body.outline)
  const kind = str(body.kind)
  const index = Number(body.index)
  const words = Math.max(120, Math.min(600, Number(body.words) || 220))
  const target = kind === 'section' ? (outline[index] || { h2: '', h3: [] }) : null
  return [
    `Write the ${kind === 'intro' ? 'introduction' : kind === 'conclusion' ? 'conclusion' : 'next H2 section'} for this blog.`,
    `Title: ${str(body.title)}`,
    `Focus keyword: ${str(body.focus_keyword) || str(body.keywords)}`,
    `Target reader: ${str(body.target_reader) || str(body.audience) || 'General Indian readers'}`,
    languageRule(str(body.language) || 'English'),
    `Length for this part: about ${words} words.`,
    `Writer's real experience notes (use only these, never invent):\n${str(body.experience_notes) || 'No notes provided. Do not invent personal experience.'}`,
    `Full approved outline:\n${jsonSafe(outline)}`,
    target ? `Write this section now: ${jsonSafe(target)}` : '',
    str(body.previous_tail) ? `Previous text ends with:\n${str(body.previous_tail).slice(-1200)}` : '',
    kind === 'intro'
      ? 'The intro must be 2-3 lines and must naturally include the focus keyword. Do not use any heading.'
      : kind === 'conclusion'
        ? 'The conclusion must be short. End with a line that contains exactly [Contact me](/#contact). Do not use any heading.'
        : 'Start with "## <the exact H2 heading>". Then optional "### <H3 heading>" parts. Use short paragraphs of 2-4 lines and bullets where helpful. Across the whole blog, use the writer\'s experience notes in at least 2 sections.',
    'Never write an H1.',
    'Return JSON with exactly this shape: {"text":"markdown text"}',
  ].filter(Boolean).join('\n')
}

function seoFieldsPrompt(body: Json): string {
  const categories = toArray(body.categories)
  const existingTags = toArray(body.existing_tags)
  return [
    'Create complete SEO fields for this finished blog post.',
    `Title: ${str(body.title)}`,
    `Focus keyword: ${str(body.focus_keyword) || str(body.keywords)}`,
    languageRule(str(body.language) || 'English'),
    `Allowed categories: ${jsonSafe(categories)}`,
    `Existing reusable tags: ${jsonSafe(existingTags)}`,
    'Slug: 3-6 words, lowercase, hyphens only, no small words like a/an/the/of/to/in/on/for/and.',
    'Meta title: maximum 60 characters in the format "Title | Sachin Moun".',
    'Meta description: 140-160 characters and include the focus keyword naturally.',
    'Excerpt: maximum 200 characters.',
    'Tags: 3-6 tags, lowercase, 1-3 words each. Reuse existing tags when they fit.',
    'Cover alt: 5-15 words describing a cover image for this topic.',
    'FAQ: 3-5 real reader questions with 2-4 line answers that match the blog.',
    'Category: exactly one value from the allowed categories.',
    'Return JSON with exactly this shape:',
    '{"slug":"...","meta_title":"...","meta_description":"...","excerpt":"...","tags":["..."],"cover_alt":"...","faq":[{"q":"...","a":"..."}],"category":"..."}',
    'Article:',
    str(body.content).slice(0, 12000),
  ].join('\n')
}

function fieldPrompt(body: Json): string {
  const field = str(body.field)
  const categories = toArray(body.categories)
  return [
    `Regenerate ONLY the "${field}" field for this blog post.`,
    `Title: ${str(body.title)}`,
    `Focus keyword: ${str(body.focus_keyword) || str(body.keywords)}`,
    `Target reader: ${str(body.target_reader) || str(body.audience) || 'General Indian readers'}`,
    languageRule(str(body.language) || 'English'),
    `Allowed categories: ${jsonSafe(categories)}`,
    `Existing tags: ${jsonSafe(toArray(body.existing_tags))}`,
    `Current value: ${jsonSafe(body.current)}`,
    'Field rules:',
    '- title: 40-65 characters, includes the focus keyword.',
    '- slug: 3-6 lowercase words, hyphens only, no small words.',
    '- meta_title: max 60 characters, format "Title | Sachin Moun".',
    '- meta_description: 140-160 characters, includes the focus keyword.',
    '- excerpt: max 200 characters.',
    '- tags: 3-6 lowercase tags, 1-3 words each.',
    '- alt_text: 5-15 words describing a cover image.',
    '- faq: 3-5 question and answer pairs with 2-4 line answers.',
    '- category: exactly one value from allowed categories.',
    '- focus_keyword: 2-6 words, the main search phrase for this post.',
    'Return JSON with exactly this shape: {"value":"..."} or {"value":[...]} for tags and faq.',
    str(body.content) ? `Article context:\n${str(body.content).slice(0, 9000)}` : '',
  ].filter(Boolean).join('\n')
}

function factsPrompt(body: Json): string {
  return [
    'List every factual claim in this blog that should be independently checked.',
    'Include every number, name, date, measurement, price, statistic, study, quote or factual claim. One short item per fact.',
    'Do not add new facts and do not judge whether they are true. If there are no factual claims, return an empty list.',
    'Return JSON with exactly this shape: {"facts":[{"text":"short fact from the article"}]}',
    'Article:',
    str(body.content).slice(0, 14000),
  ].join('\n')
}

function internalLinksPrompt(body: Json): string {
  const candidates = Array.isArray(body.candidates)
    ? body.candidates.map(item => ({
        title: clamp((item as Json)?.title, 180),
        slug: slugify((item as Json)?.slug),
      })).filter(item => item.title && item.slug)
    : []
  return [
    'Suggest 2-3 internal links from the candidate list for this blog.',
    'Use ONLY candidates from the list. Never invent a slug or a title.',
    'The anchor text must be a short natural phrase from the article.',
    `Candidates: ${jsonSafe(candidates)}`,
    'Return JSON with exactly this shape:',
    '{"links":[{"anchor":"short phrase","slug":"candidate-slug","reason":"why this link helps the reader"}]}',
    'Article:',
    str(body.content).slice(0, 12000),
  ].join('\n')
}

function checkBlogPrompt(body: Json): string {
  return [
    'Review this blog against the writer\'s quality rules.',
    'Check for: off-topic text, invented-looking facts, clickbait, talking to the writer inside the blog, missing focus keyword placements, fake experience, wrong units, broken structure and weak SEO.',
    'Return issues with severity "error" or "warning". Use a specific field name such as title, slug, content, meta_description, excerpt, tags, faq, category, experience_notes.',
    'If something is fine, do not invent a problem. If there are no problems, return an empty issues list.',
    'Return JSON with exactly this shape:',
    '{"issues":[{"severity":"error","field":"content","message":"what is wrong"}],"summary":"one short sentence"}',
    `Title: ${str(body.title)}`,
    `Focus keyword: ${str(body.focus_keyword) || str(body.keywords)}`,
    `Target reader: ${str(body.target_reader) || str(body.audience)}`,
    `Language: ${str(body.language) || 'English'}`,
    `Experience notes: ${str(body.experience_notes)}`,
    `Tags: ${jsonSafe(body.tags)}`,
    `Meta description: ${str(body.seo_description)}`,
    `FAQ: ${jsonSafe(body.faq)}`,
    'Content:',
    str(body.content).slice(0, 16000),
  ].join('\n')
}

function fullPostPrompt(body: Json): string {
  const existing = (body.existing as Json) || {}
  const content = str(existing.content)
  const reference = content ? `\n\nExisting draft to rewrite fresh (do not copy it verbatim):\n${content.slice(0, 4000)}` : ''
  return [
    'Write a complete, publish-ready blog post in Markdown.',
    contextLines(body),
    'Follow the system rules. Use short paragraphs, descriptive ## and ### headings, bullet lists where helpful, and a strong introduction and conclusion.',
    'Keep it practical for business owners. Add a short FAQ with accurate, concise answers.',
    'Return JSON with exactly this shape:',
    '{"slug":"kebab-case-slug","excerpt":"max 200 characters","content":"full markdown article","category":"one short category","tags":["3 to 6 lowercase tags"],"seo_title":"max 60 characters","seo_description":"max 160 characters","cover_alt":"short image alt text","faq":[{"q":"question","a":"answer"}]}',
    'The slug must be URL friendly and based on the topic.',
  ].join('\n') + reference
}

function improvePrompt(body: Json): string {
  const existing = (body.existing as Json) || {}
  const selection = str(body.selection)
  const target = selection || str(existing.content)
  const scope = selection ? 'Improve only the following excerpt.' : 'Improve the full article below.'
  return [
    scope,
    contextLines(body),
    'Improve clarity, grammar, flow and readability while keeping the meaning, facts and language. Keep Markdown formatting. Do not add new fake facts or experiences.',
    'Return JSON with this shape: {"text":"the complete improved Markdown text"}',
    'Text to improve:',
    target.slice(0, 8000),
  ].join('\n')
}

function continuePrompt(body: Json): string {
  const existing = (body.existing as Json) || {}
  return [
    'Continue the blog post naturally from where the existing content ends.',
    contextLines(body),
    'Write 2 to 4 new paragraphs in Markdown. Do not repeat or restate the existing text. Do not add a heading that already exists.',
    'Never invent facts or personal experiences.',
    'Return JSON with this shape: {"text":"the markdown continuation"}',
    'Existing content:',
    str(existing.content).slice(-6000) || str(body.title),
  ].join('\n')
}

function faqPrompt(body: Json): string {
  const existing = (body.existing as Json) || {}
  const count = LENGTH_FAQ[str(body.length).toLowerCase()] || 5
  return [
    `Generate ${count} frequently asked questions with concise, helpful answers for this blog post.`,
    contextLines(body),
    'Questions should be what real readers search for. Answers should be 2-4 lines, accurate and practical. Do not invent statistics.',
    'Return JSON with this shape: {"faq":[{"q":"question","a":"answer"}]}',
    str(existing.content) ? `Article context:\n${str(existing.content).slice(0, 5000)}` : `Base the questions on the topic: ${str(body.title)}`,
  ].join('\n')
}

function excerptPrompt(body: Json): string {
  const existing = (body.existing as Json) || {}
  return [
    'Write a compelling blog excerpt (summary) of at most 200 characters.',
    contextLines(body),
    'Return JSON with this shape: {"excerpt":"..."}',
    str(existing.content) ? `Article:\n${str(existing.content).slice(0, 5000)}` : `Topic: ${str(body.title)}`,
  ].join('\n')
}

function tagsPrompt(body: Json): string {
  const existing = (body.existing as Json) || {}
  return [
    'Suggest 3 to 6 short lowercase SEO tags for this blog post. Each tag must be 1-3 words. No hashtags.',
    contextLines(body),
    'Return JSON with this shape: {"tags":["tag1","tag2","tag3"]}',
    str(existing.content) ? `Article:\n${str(existing.content).slice(0, 4000)}` : `Topic: ${str(body.title)}`,
  ].join('\n')
}

function seoPrompt(body: Json): string {
  const existing = (body.existing as Json) || {}
  return [
    'Write SEO metadata for this blog post.',
    contextLines(body),
    'The SEO title must be 60 characters or fewer in the format "Title | Sachin Moun". The meta description must be 140-160 characters and include the main keyword naturally.',
    'Return JSON with this shape: {"seo_title":"...","seo_description":"..."}',
    str(existing.content) ? `Article:\n${str(existing.content).slice(0, 5000)}` : `Topic: ${str(body.title)}`,
  ].join('\n')
}

function altPrompt(body: Json): string {
  return [
    'Write a descriptive alt text of 5-15 words for the cover image of this blog post. Base it on the topic, since the image is unknown.',
    contextLines(body),
    'Return JSON with this shape: {"cover_alt":"..."}',
  ].join('\n')
}

async function runTask(body: Json): Promise<Json> {
  const task = str(body.task) || 'full_post'
  switch (task) {
    case 'outline': {
      const data = parseJson(await callAI(BASE_SYSTEM, outlinePrompt(body)))
      const keyword = str(body.focus_keyword) || str(body.keywords)
      const categories = toArray(body.categories)
      const titles = cleanTitleOptions(data.title_options, keyword)
      const outline = cleanOutline(data.outline)
      if (titles.length < 3) throw new Error('AI did not return 3 valid title options (40-65 characters with the focus keyword). Please try again.')
      if (outline.length < 5) throw new Error('AI returned a short outline. Please try again.')
      return {
        title_options: titles,
        outline,
        category: pickCategory(data.category, categories),
      }
    }
    case 'section': {
      const data = parseJson(await callAI(BASE_SYSTEM, sectionPrompt(body)))
      const kind = str(body.kind) || 'section'
      const outline = cleanOutline(body.outline)
      const index = Number(body.index) || 0
      const h2 = str((outline[index] as Json | undefined)?.h2) || `Section ${index + 1}`
      const text = cleanSection(data.text, kind, h2)
      if (!text) throw new Error('AI did not return text for this section')
      return { text }
    }
    case 'seo_fields': {
      const data = parseJson(await callAI(BASE_SYSTEM, seoFieldsPrompt(body)))
      const keyword = str(body.focus_keyword) || str(body.keywords)
      const categories = toArray(body.categories)
      const existingTags = toArray(body.existing_tags)
      const slug = seoSlug(data.slug || data.meta_title || body.title)
      const slugWords = slug.split('-').filter(Boolean)
      const metaTitle = cleanMetaTitle(data.meta_title, str(body.title) || keyword)
      const metaDescription = fitMetaDescription(data.meta_description, keyword)
      const excerpt = clamp(data.excerpt, 200)
      const tags = cleanTags([...(Array.isArray(data.tags) ? data.tags : []), ...existingTags]).slice(0, 6)
      const coverAlt = cleanAlt(data.cover_alt)
      const faq = cleanFaq(data.faq, 5)
      const category = pickCategory(data.category, categories)
      if (!slug || slugWords.length < 3 || slugWords.length > 6) throw new Error('AI did not return a valid 3-6 word slug')
      if (!metaTitle) throw new Error('AI did not return a meta title')
      if (!metaDescription || metaDescription.length < 140) throw new Error('AI did not return a 140-160 character meta description')
      if (!excerpt) throw new Error('AI did not return an excerpt')
      if (tags.length < 3) throw new Error('AI did not return 3 valid tags')
      if (!coverAlt || countWords(coverAlt) < 5) throw new Error('AI did not return valid cover alt text')
      if (faq.length < 3) throw new Error('AI did not return 3 valid FAQs')
      if (categories.length && !category) throw new Error('AI did not return a valid category')
      return {
        slug,
        meta_title: metaTitle,
        meta_description: metaDescription,
        excerpt,
        tags,
        cover_alt: coverAlt,
        faq,
        category,
      }
    }
    case 'field': {
      const field = str(body.field)
      if (!FIELD_TASKS.has(field)) throw new Error(`Unknown field: ${field}`)
      const data = parseJson(await callAI(BASE_SYSTEM, fieldPrompt(body)))
      const keyword = str(body.focus_keyword) || str(body.keywords)
      const categories = toArray(body.categories)
      let value: unknown = data.value
      if (field === 'title') {
        const title = clamp(value, 65)
        if (title.length < 40 || title.length > 65) throw new Error('AI title was not 40-65 characters. Please try again.')
        if (keyword && !title.toLowerCase().includes(keyword.toLowerCase())) throw new Error('AI title did not include the focus keyword. Please try again.')
        value = title
      } else if (field === 'slug') {
        value = seoSlug(value || body.title)
        const slugWords = String(value).split('-').filter(Boolean)
        if (slugWords.length < 3 || slugWords.length > 6) throw new Error('AI did not return a valid 3-6 word slug')
      } else if (field === 'meta_title') {
        value = cleanMetaTitle(value, str(body.title) || keyword)
      } else if (field === 'meta_description') {
        value = fitMetaDescription(value, keyword)
        if (String(value).length < 140) throw new Error('AI did not return a 140-160 character meta description')
      } else if (field === 'excerpt') {
        value = clamp(value, 200)
      } else if (field === 'tags') {
        const tags = cleanTags(value)
        if (tags.length < 3) throw new Error('AI did not return 3 valid tags')
        value = tags
      } else if (field === 'alt_text') {
        const alt = cleanAlt(value)
        if (!alt || countWords(alt) < 5) throw new Error('AI did not return valid alt text')
        value = alt
      } else if (field === 'faq') {
        const faq = cleanFaq(value, 5)
        if (faq.length < 3) throw new Error('AI did not return 3 valid FAQs')
        value = faq
      } else if (field === 'category') {
        value = pickCategory(value, categories)
        if (!value) throw new Error('AI did not return a valid category')
      } else if (field === 'focus_keyword') {
        value = clamp(value, 80)
        const wc = countWords(value)
        if (wc < 2 || wc > 6) throw new Error('AI did not return a valid 2-6 word focus keyword')
      }
      if (value === undefined || value === null || value === '') throw new Error('AI did not return a value')
      return { value }
    }
    case 'facts': {
      const data = parseJson(await callAI(BASE_SYSTEM, factsPrompt(body)))
      return { facts: cleanFacts(data.facts) }
    }
    case 'internal_links': {
      const data = parseJson(await callAI(BASE_SYSTEM, internalLinksPrompt(body)))
      const candidates = Array.isArray(body.candidates)
        ? body.candidates.map(item => ({ title: str((item as Json)?.title), slug: slugify((item as Json)?.slug) }))
        : []
      const allowed = new Set(candidates.map(item => item.slug).filter(Boolean))
      const seen = new Set<string>()
      const links: Array<{ anchor: string; slug: string; reason: string }> = []
      if (Array.isArray(data.links)) {
        for (const item of data.links) {
          const slug = slugify((item as Json)?.slug)
          const anchor = clamp((item as Json)?.anchor, 120)
          const reason = clamp((item as Json)?.reason, 180)
          if (!slug || !allowed.has(slug) || !anchor || seen.has(slug)) continue
          seen.add(slug)
          links.push({ anchor, slug, reason })
          if (links.length >= 3) break
        }
      }
      if (!links.length) throw new Error('AI did not return a valid internal link from the candidate list')
      return { links }
    }
    case 'check_blog': {
      const data = parseJson(await callAI(BASE_SYSTEM, checkBlogPrompt(body)))
      const issues = Array.isArray(data.issues)
        ? data.issues.map(item => ({
            severity: str((item as Json)?.severity).toLowerCase() === 'error' ? 'error' : 'warning',
            field: clamp((item as Json)?.field, 60) || 'content',
            message: clamp((item as Json)?.message, 300),
          })).filter(item => item.message).slice(0, 30)
        : []
      return { issues, summary: clamp(data.summary, 300) }
    }
    case 'full_post': {
      const data = parseJson(await callAI(BASE_SYSTEM, fullPostPrompt(body)))
      return {
        slug: slugify(data.slug || body.title || ''),
        excerpt: clamp(data.excerpt, 200),
        content: str(data.content),
        category: clamp(data.category, 60),
        tags: cleanTags(data.tags),
        seo_title: clamp(data.seo_title, 60),
        seo_description: clamp(data.seo_description, 160),
        cover_alt: cleanAlt(data.cover_alt),
        faq: cleanFaq(data.faq, 6),
      }
    }
    case 'faq': {
      const data = parseJson(await callAI(BASE_SYSTEM, faqPrompt(body)))
      const faq = cleanFaq(data.faq, 6)
      if (!faq.length) throw new Error('AI did not return any FAQ items')
      return { faq }
    }
    case 'excerpt': {
      const data = parseJson(await callAI(BASE_SYSTEM, excerptPrompt(body)))
      const excerpt = clamp(data.excerpt || data.text, 200)
      if (!excerpt) throw new Error('AI did not return an excerpt')
      return { excerpt }
    }
    case 'tags': {
      const data = parseJson(await callAI(BASE_SYSTEM, tagsPrompt(body)))
      const tags = cleanTags(data.tags)
      if (!tags.length) throw new Error('AI did not return any tags')
      return { tags }
    }
    case 'seo': {
      const data = parseJson(await callAI(BASE_SYSTEM, seoPrompt(body)))
      return {
        seo_title: cleanMetaTitle(data.seo_title, str(body.title)),
        seo_description: fitMetaDescription(data.seo_description, str(body.keywords)),
      }
    }
    case 'alt_text': {
      const data = parseJson(await callAI(BASE_SYSTEM, altPrompt(body)))
      const cover_alt = cleanAlt(data.cover_alt || data.text)
      if (!cover_alt) throw new Error('AI did not return alt text')
      return { cover_alt }
    }
    case 'improve': {
      const data = parseJson(await callAI(BASE_SYSTEM, improvePrompt(body)))
      const text = str(data.text)
      if (!text) throw new Error('AI did not return improved text')
      return { text }
    }
    case 'continue': {
      const data = parseJson(await callAI(BASE_SYSTEM, continuePrompt(body)))
      const text = str(data.text)
      if (!text) throw new Error('AI did not return a continuation')
      return { text }
    }
    default:
      throw new Error(`Unknown task: ${task}`)
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  let body: Json = {}
  if (req.method === 'POST') {
    try {
      const raw = await req.json()
      body = (raw && typeof raw === 'object') ? raw as Json : {}
    } catch {
      body = {}
    }
  }
  const task = str(body.task || 'full_draft').toLowerCase()

  if (req.method !== 'POST') {
    console.log('[ai-generate]', { action: task, reason: 'method_not_allowed' })
    return fail('Use POST (method_not_allowed).', 'method_not_allowed')
  }

  const auth = await verifyAdmin(req)
  if (!auth.ok) {
    console.log('[ai-generate]', { action: task, reason: auth.reason })
    return fail(auth.message, auth.reason)
  }
  const email = auth.email

  if (rateLimitHit(email)) {
    console.log('[ai-generate]', { action: task, reason: 'rate_limited' })
    return fail('Free limit reached: 60 AI requests per 10 minutes. Please wait and try again (rate_limited).', 'rate_limited')
  }

  try {
    const data = await runTask(body)
    console.log('[ai-generate]', { action: task, reason: 'ok' })
    return json({ ok: true, data })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'AI request failed'
    console.log('[ai-generate]', { action: task, reason: 'error' })
    return fail(`${message} (error)`, 'error')
  }
})
