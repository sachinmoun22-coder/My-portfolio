import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { callAI, parseJson, type Json } from '../_shared/ai.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-auto-blog-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const AUTO_CATEGORY = 'Auto Blog'
const AI_NOTE = '\n\n---\n\n*AI-assisted: This post was written and published automatically by an AI workflow. It shares general information only.*'

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'of', 'to', 'in', 'on', 'for', 'and', 'is', 'are',
  'with', 'at', 'by', 'from',
])

const SYSTEM = [
  'You are an SEO blog writer for "AI Marketing Notes by Sachin Moun", a beginner-friendly blog about AI-powered digital marketing.',
  'Follow EVERY rule below, without exception:',
  '- Write in simple, clear English for beginners.',
  '- Use only general, widely known advice. Never invent statistics, numbers, prices, quotes, studies, dates, rewards or personal experiences.',
  '- Do not mention or make any claims about Sachin Moun or any real person.',
  '- Do not include external links, website URLs, internal links or markdown links. Never invent a link.',
  '- Do not promise guaranteed results and do not give legal, medical or financial advice.',
  '- Do not write an H1. Start with a short introduction, then use ## and ### headings.',
  '- Return ONLY valid JSON with the exact shape requested. No markdown fences, no extra commentary.',
].join('\n')

type Draft = {
  title: string
  slug: string
  excerpt: string
  metaTitle: string
  metaDescription: string
  content: string
  faq: Array<{ q: string; a: string }>
  tags: string[]
  coverAlt: string
  words: number
}

type Settings = {
  id: number
  enabled: boolean
  interval_hours: number
  running: boolean
  running_at: string | null
  last_run_at: string | null
}

type Topic = {
  id: string
  topic: string
  status: string
}

function json(body: Json, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

function fail(message: string, status = 400): Response {
  return json({ ok: false, error: message }, status)
}

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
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
  if (Array.isArray(value)) return value.map(item => str(item)).filter(Boolean)
  if (typeof value === 'string') return value.split(',').map(item => item.trim()).filter(Boolean)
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

function cleanFaq(value: unknown, max = 4): Array<{ q: string; a: string }> {
  if (!Array.isArray(value)) return []
  return value
    .map(item => ({
      q: clamp((item as Json)?.q, 220),
      a: clamp((item as Json)?.a, 900),
    }))
    .filter(item => item.q && item.a)
    .slice(0, max)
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

function hasLink(text: string): boolean {
  return /\]\([^)]*\)/.test(text) || /https?:\/\//i.test(text) || /www\./i.test(text) || /<a\s/i.test(text)
}

function fitMetaDescription(value: unknown, fallback: string): string {
  let text = clamp(value || fallback, 160)
  if (!text) return ''
  if (text.length < 140) {
    const extra = ' Learn simple, beginner-friendly tips in this guide.'
    if (!text.includes('beginner-friendly tips in this guide')) {
      const joined = `${text.replace(/\s+$/, '')}${extra}`
      text = joined.length <= 160 ? joined : joined.slice(0, 160).trim()
    }
  }
  if (text.length < 100 && fallback) {
    text = clamp(`${fallback} Learn simple, beginner-friendly tips in this guide.`, 160)
  }
  return text
}

function autoPrompt(topic: string, strict: boolean): string {
  const lines = [
    `Write a complete, publish-ready blog post in Markdown about: ${topic}`,
    '',
    'Requirements:',
    '- Body length: 600-750 words.',
    `- Category: ${AUTO_CATEGORY}`,
    '- Title: clear, beginner-friendly, 40-65 characters, based on the topic.',
    '- Slug: 3-6 lowercase words, hyphens only, no small words like a/an/the/of/to/in/on/for/and.',
    '- Excerpt: maximum 200 characters.',
    '- Meta title: maximum 60 characters.',
    '- Meta description: 140-160 characters.',
    '- Cover alt: 5-15 words describing the cover image.',
    '- FAQ: 3 to 4 real reader questions, each answer 2-4 lines.',
    '- Tags: 3 to 6 lowercase tags, 1-3 words each.',
    '- Use the topic keywords naturally in the title, intro, at least one H2 and the meta description.',
    '- Do not include any links, URLs or markdown link syntax.',
    '- Do not mention Sachin Moun or invent personal stories.',
    '',
    'Return JSON with exactly this shape:',
    '{"title":"...","slug":"...","excerpt":"...","meta_title":"...","meta_description":"...","content":"full markdown article","faq":[{"q":"...","a":"..."}],"tags":["..."],"cover_alt":"..."}',
  ]
  if (strict) {
    lines.push('', 'The previous answer broke a rule. Follow every rule exactly this time.')
  }
  return lines.join('\n')
}

function normalizeDraft(data: Json): Draft {
  const title = clamp(data.title, 90)
  if (!title || title.length < 20) {
    throw new Error('AI did not return a valid title')
  }
  if (/sachin\s+moun/i.test(title)) {
    throw new Error('AI title mentioned the author')
  }

  let content = stripH1(str(data.content))
  if (!content) throw new Error('AI did not return any content')
  if (hasLink(content)) throw new Error('AI content contained a link')
  if (/sachin\s+moun/i.test(content)) throw new Error('AI content made claims about the author')

  const words = countWords(content)
  if (words < 600 || words > 780) {
    throw new Error(`AI body was ${words} words; expected 600-780`)
  }

  const faq = cleanFaq((data.faq ?? data.faqs), 4)
  if (faq.length < 3) throw new Error('AI did not return 3 valid FAQs')

  const tags = cleanTags(data.tags)
  if (tags.length < 3) throw new Error('AI did not return 3 valid tags')

  const slug = seoSlug(data.slug || title)
  if (!slug) throw new Error('AI did not return a valid slug')

  const fallbackExcerpt = clamp(content.replace(/[#*_>`]/g, ' '), 200)
  const excerpt = clamp(data.excerpt, 200) || fallbackExcerpt
  if (!excerpt) throw new Error('AI did not return an excerpt')

  const metaTitle = clamp(data.meta_title || title, 60)
  if (!metaTitle) throw new Error('AI did not return a meta title')

  const metaDescription = fitMetaDescription(data.meta_description, excerpt)
  if (!metaDescription || metaDescription.length < 100) {
    throw new Error('AI did not return a valid meta description')
  }

  const coverAlt = cleanAlt(data.cover_alt)
  if (!coverAlt) throw new Error('AI did not return cover alt text')

  const finalContent = /AI-assisted/i.test(content) ? content : `${content}${AI_NOTE}`

  return {
    title,
    slug,
    excerpt,
    metaTitle,
    metaDescription,
    content: finalContent,
    faq,
    tags,
    coverAlt,
    words,
  }
}

async function generateDraft(topic: string): Promise<Draft> {
  let lastError: Error | null = null
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const raw = await callAI(SYSTEM, autoPrompt(topic, attempt > 0), true)
      const data = parseJson(raw)
      return normalizeDraft(data)
    } catch (err) {
      lastError = err instanceof Error ? err : new Error('AI generation failed')
    }
  }
  throw lastError || new Error('AI generation failed')
}

function safeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false
  let result = 0
  for (let i = 0; i < a.length; i += 1) {
    result |= a.charCodeAt(i) ^ b.charCodeAt(i)
  }
  return result === 0
}

async function authenticate(req: Request, supabase: ReturnType<typeof createClient>): Promise<{ ok: boolean; isAdmin: boolean; status?: number; error?: string }> {
  const secret = Deno.env.get('AUTO_BLOG_SECRET') || ''
  const provided = req.headers.get('x-auto-blog-secret') || ''
  if (secret && safeEqual(provided, secret)) {
    return { ok: true, isAdmin: false }
  }

  const header = req.headers.get('Authorization') || req.headers.get('authorization') || ''
  const token = header.replace(/^Bearer\s+/i, '').trim()
  if (!token) return { ok: false, isAdmin: false, status: 401, error: 'Missing authorization' }

  const { data, error } = await supabase.auth.getUser(token)
  const email = data?.user?.email?.toLowerCase() || ''
  if (error || !email) return { ok: false, isAdmin: false, status: 401, error: 'Invalid session' }

  const adminEmail = (Deno.env.get('ADMIN_EMAIL') || '').toLowerCase()
  if (!adminEmail) {
    return { ok: false, isAdmin: false, status: 500, error: 'ADMIN_EMAIL is not configured in Edge Function secrets' }
  }
  if (email !== adminEmail) {
    return { ok: false, isAdmin: false, status: 403, error: 'Only the site admin can run Auto Blog' }
  }

  return { ok: true, isAdmin: true }
}

async function ensureSettings(supabase: ReturnType<typeof createClient>): Promise<Settings> {
  const { data, error } = await supabase
    .from('blog_automation_settings')
    .select('*')
    .eq('id', 1)
    .maybeSingle()

  if (error) {
    throw new Error(`Could not read automation settings: ${error.message}. Run supabase-auto-blog-setup.sql first.`)
  }
  if (data) return data as Settings

  const { data: created, error: insertError } = await supabase
    .from('blog_automation_settings')
    .insert({ id: 1, enabled: false, interval_hours: 24 })
    .select()
    .single()

  if (insertError || !created) {
    throw new Error(`Could not create automation settings: ${insertError?.message || 'unknown error'}`)
  }
  return created as Settings
}

async function acquireLock(supabase: ReturnType<typeof createClient>): Promise<boolean> {
  const now = new Date().toISOString()
  const stale = new Date(Date.now() - 15 * 60 * 1000).toISOString()
  const { data, error } = await supabase
    .from('blog_automation_settings')
    .update({ running: true, running_at: now })
    .eq('id', 1)
    .or(`running.eq.false,running_at.is.null,running_at.lt.${stale}`)
    .select('id')
    .maybeSingle()

  if (error) throw new Error(`Could not start Auto Blog: ${error.message}`)
  return !!data
}

async function releaseLock(supabase: ReturnType<typeof createClient>): Promise<void> {
  await supabase
    .from('blog_automation_settings')
    .update({ running: false, updated_at: new Date().toISOString() })
    .eq('id', 1)
}

async function uniqueSlug(supabase: ReturnType<typeof createClient>, base: string): Promise<string> {
  let slug = base
  for (let i = 0; i < 20; i += 1) {
    const { data, error } = await supabase.from('blog_posts').select('id').eq('slug', slug).limit(1)
    if (error) throw new Error(`Could not check slug: ${error.message}`)
    if (!data || data.length === 0) return slug
    slug = `${base}-${i + 2}`
  }
  return `${base}-${Date.now().toString(36)}`
}

async function writeRun(
  supabase: ReturnType<typeof createClient>,
  row: {
    topic_id: string
    topic: string
    status: 'success' | 'error'
    message: string
    post_id?: string | null
    post_title?: string | null
    post_slug?: string | null
  },
): Promise<void> {
  const { error } = await supabase.from('blog_runs').insert({
    ...row,
    created_at: new Date().toISOString(),
  })
  if (error) console.error('Could not write auto-blog run log:', error.message)
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }
  if (req.method !== 'POST') {
    return fail('Method not allowed', 405)
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') || ''
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''
  if (!supabaseUrl || !serviceKey) {
    return fail('Supabase environment is not configured', 500)
  }
  const supabase = createClient(supabaseUrl, serviceKey)

  const auth = await authenticate(req, supabase)
  if (!auth.ok) {
    return fail(auth.error || 'Not allowed', auth.status || 401)
  }

  let body: Json = {}
  try {
    const raw = await req.json()
    body = raw && typeof raw === 'object' ? raw as Json : {}
  } catch {
    body = {}
  }
  const force = auth.isAdmin && body.force === true

  let settings: Settings
  try {
    settings = await ensureSettings(supabase)
  } catch (err) {
    return fail(err instanceof Error ? err.message : 'Could not load settings', 500)
  }

  if (!settings.enabled && !force) {
    return json({ ok: true, skipped: 'disabled' })
  }

  let locked = false
  try {
    locked = await acquireLock(supabase)
  } catch (err) {
    return fail(err instanceof Error ? err.message : 'Could not start Auto Blog', 500)
  }
  if (!locked) {
    return json({ ok: true, skipped: 'busy' })
  }

  let topic: Topic | null = null
  try {
    const { data, error } = await supabase
      .from('blog_topics')
      .select('id,topic,status')
      .eq('status', 'queued')
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle()

    if (error) throw new Error(`Could not read the topic queue: ${error.message}`)
    topic = data as Topic | null
  } catch (err) {
    await releaseLock(supabase)
    return fail(err instanceof Error ? err.message : 'Could not read the topic queue', 500)
  }

  if (!topic) {
    await releaseLock(supabase)
    return json({ ok: true, skipped: 'no_topics' })
  }

  const startedAt = new Date().toISOString()

  try {
    const draft = await generateDraft(topic.topic)
    const slug = await uniqueSlug(supabase, draft.slug)
    const readingTime = Math.max(1, Math.round(draft.words / 200))

    const payload = {
      title: draft.title,
      slug,
      excerpt: draft.excerpt,
      content: draft.content,
      cover_image_url: null,
      cover_alt: draft.coverAlt,
      category: AUTO_CATEGORY,
      tags: draft.tags,
      status: 'published',
      published_at: startedAt,
      seo_title: draft.metaTitle,
      seo_description: draft.metaDescription,
      faq: draft.faq,
      author: 'Sachin Moun',
      reading_time: readingTime,
      focus_keyword: topic.topic,
      experience_notes: null,
      target_reader: 'Beginners learning AI-powered digital marketing',
      language: 'English',
      outline: [],
      facts: [],
      facts_checked: true,
      checklist: { auto_generated: true },
      internal_links: [],
      noindex: true,
      updated_at: startedAt,
    }

    const { data: post, error: insertError } = await supabase
      .from('blog_posts')
      .insert(payload)
      .select('id,title,slug')
      .single()

    if (insertError || !post) {
      throw new Error(`Could not publish the post: ${insertError?.message || 'unknown error'}`)
    }

    await supabase
      .from('blog_topics')
      .update({
        status: 'published',
        post_id: post.id,
        error: null,
        published_at: startedAt,
        updated_at: startedAt,
      })
      .eq('id', topic.id)

    await writeRun(supabase, {
      topic_id: topic.id,
      topic: topic.topic,
      status: 'success',
      message: 'Published',
      post_id: post.id,
      post_title: post.title,
      post_slug: post.slug,
    })

    await supabase
      .from('blog_automation_settings')
      .update({ last_run_at: startedAt, updated_at: startedAt })
      .eq('id', 1)

    return json({
      ok: true,
      data: {
        topic: topic.topic,
        title: post.title,
        slug: post.slug,
        link: `/blog/${post.slug}`,
      },
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Auto Blog failed'
    const failedAt = new Date().toISOString()

    await supabase
      .from('blog_topics')
      .update({ status: 'failed', error: message, updated_at: failedAt })
      .eq('id', topic.id)

    await writeRun(supabase, {
      topic_id: topic.id,
      topic: topic.topic,
      status: 'error',
      message,
    })

    await supabase
      .from('blog_automation_settings')
      .update({ last_run_at: failedAt, updated_at: failedAt })
      .eq('id', 1)

    return fail(message, 500)
  } finally {
    await releaseLock(supabase)
  }
})
