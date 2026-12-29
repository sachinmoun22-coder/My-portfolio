import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { stripTypeScriptTypes } from 'node:module'

const root = path.resolve(import.meta.dirname, '..')
const src = fs.readFileSync(path.join(root, 'supabase/functions/auto-blog/index.ts'), 'utf8')
const code = stripTypeScriptTypes(src)

const env = {
  SUPABASE_URL: 'https://fake.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'fake-service-key',
  ADMIN_EMAIL: 'sachinmoun22@gmail.com',
  AI_PROVIDER: 'openai',
  AI_API_KEY: 'fake-ai-key',
  SERPAPI_KEY: 'fake-serp-key',
  PIXABAY_KEY: 'fake-pixabay-key',
}
const logs = []
let handler = null
const Deno = {
  env: { get: (k) => env[k] || '' },
  serve: (fn) => { handler = fn },
}

const monthKey = () => new Date().toISOString().slice(0, 7)
const now = () => new Date().toISOString()
const db = {
  auto_blog_settings: [{ id: 1, enabled: true, mode: 'auto', categories: ['Vibe coding'], use_serpapi: true, serp_month: monthKey(), serp_used: 0, language: 'English', image_style: 'illustration', last_category_index: 0, extra_instructions: '' }],
  auto_blog_slots: [{ id: 'slot-1', slot_date: '2026-12-29', scheduled_at: '2026-12-29T09:00:00Z', status: 'planned', run_id: null, category: 'Vibe coding', target: 'portfolio', custom_topic: '', message: '' }],
  auto_blog_runs: [],
  blog_posts: [],
  used_images: [],
}
const counters = { run: 0, post: 0, serp: 0, pixabay: 0, ai: 0, topic: 0, storage: 0 }
let failSerp = false

function matchOp(row, key, val) {
  const getVal = (k) => {
    const m = k.match(/^(.+?)->>(.+)$/)
    if (!m) return row[k]
    const obj = row[m[1]]
    return obj && typeof obj === 'object' ? obj[m[2]] : undefined
  }
  const col = key.replace(/->>.+$/, '')
  const actual = getVal(key)
  const s = (v) => (v === undefined || v === null ? '' : String(v))
  if (val.startsWith('eq.')) return s(actual) === val.slice(3)
  if (val.startsWith('neq.')) return s(actual) !== val.slice(4)
  if (val.startsWith('ilike.')) return s(actual).toLowerCase().includes(val.slice(6).replace(/%/g, '').toLowerCase())
  if (val === 'is.null') return actual === null || actual === undefined || actual === ''
  if (val.startsWith('lt.')) return s(actual) < val.slice(3)
  if (val.startsWith('lte.')) return s(actual) <= val.slice(4)
  if (val.startsWith('gt.')) return s(actual) > val.slice(3)
  if (val.startsWith('gte.')) return s(actual) >= val.slice(4)
  if (val.startsWith('in.(') && val.endsWith(')')) return val.slice(4, -1).split(',').includes(s(actual))
  if (val.startsWith('or=(') && val.endsWith(')')) {
    return val.slice(4, -1).split(',').some((part) => matchOp(row, col, part.trim()))
  }
  return true
}

function filterRows(table, params) {
  let rows = (db[table] || []).slice()
  for (const [key, val] of params.entries()) {
    if (['select', 'order', 'limit'].includes(key) || key.startsWith('eq.id')) continue
    rows = rows.filter((r) => matchOp(r, key, val))
  }
  const order = params.get('order')
  if (order) {
    const [col, dir] = order.split('.')
    rows.sort((a, b) => {
      const av = String(a[col] ?? ''), bv = String(b[col] ?? '')
      return av < bv ? (dir === 'desc' ? 1 : -1) : av > bv ? (dir === 'desc' ? -1 : 1) : 0
    })
  }
  const limit = Number(params.get('limit'))
  if (Number.isFinite(limit) && limit > 0) rows = rows.slice(0, limit)
  const select = params.get('select')
  if (select && select !== '*') {
    const cols = select.split(',').map((c) => c.trim())
    rows = rows.map((r) => Object.fromEntries(cols.filter((c) => c in r).map((c) => [c, r[c]])))
  }
  return rows
}

const slotColumns = new Set(['id', 'slot_date', 'scheduled_at', 'target', 'category', 'custom_topic', 'status', 'run_id', 'message'])
function checkColumns(table, body) {
  if (table !== 'auto_blog_slots') return null
  for (const k of Object.keys(body)) {
    if (!slotColumns.has(k)) return jsonResponse({ message: `Could not find the '${k}' column of '${table}' in the schema cache` }, 400)
  }
  return null
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
}

function fakeFetch(input, init = {}) {
  const url = typeof input === 'string' ? input : String(input.url)
  const method = (init.method || 'GET').toUpperCase()
  const u = new URL(url)

  if (u.origin === 'https://fake.supabase.co') {
    if (u.pathname.startsWith('/rest/v1/')) {
      const table = u.pathname.split('/')[3]
      if (!db[table]) return Promise.resolve(jsonResponse({ message: `relation "public.${table}" does not exist` }, 404))
      if (method === 'GET') return Promise.resolve(jsonResponse(filterRows(table, u.searchParams)))
      if (method === 'PATCH') {
        const body = JSON.parse(init.body || '{}')
        const bad = checkColumns(table, body)
        if (bad) return Promise.resolve(bad)
        const matches = db[table].filter((r) => [...u.searchParams.entries()].every(([k, v]) => ['select', 'order', 'limit'].includes(k) || matchOp(r, k, v)))
        for (const row of matches) Object.assign(row, body)
        return Promise.resolve(jsonResponse(matches))
      }
      if (method === 'POST') {
        const body = JSON.parse(init.body || '{}')
        const bad = checkColumns(table, body)
        if (bad) return Promise.resolve(bad)
        const prefix = table === 'auto_blog_runs' ? 'run' : table === 'blog_posts' ? 'post' : 'row'
        const row = { ...body, id: body.id || `${prefix}-${++counters[prefix === 'row' ? 'run' : prefix]}`, created_at: now(), updated_at: now(), locked_until: null, retries: 0 }
        if (table === 'auto_blog_slots') delete row.updated_at
        db[table].push(row)
        const prefer = String(init.headers?.Prefer || '')
        return Promise.resolve(jsonResponse(prefer.includes('return=representation') ? [row] : '', 201))
      }
    }
    if (u.pathname.startsWith('/storage/v1/object/')) {
      counters.storage += 1
      return Promise.resolve(new Response('', { status: 200 }))
    }
  }

  if (u.host === 'serpapi.com') {
    counters.serp += 1
    if (failSerp) return Promise.resolve(jsonResponse({ error: 'SerpApi failed with api_key=fake-secret-here' }, 500))
    return Promise.resolve(jsonResponse({ news_results: [{
      title: 'Beginner guide to Vibe coding',
      snippet: 'A practical introduction to vibe coding and AI-assisted development.',
      source: { name: 'Example News' },
      link: 'https://example.test/vibe-coding-guide',
      date: '2 days ago',
    }] }))
  }

  if (u.host === 'pixabay.com') {
    counters.pixabay += 1
    const pid = 987654 + counters.pixabay
    return Promise.resolve(jsonResponse({ hits: [{
      id: pid,
      largeImageURL: `https://images.example.test/cover-${pid}.jpg`,
      webformatURL: `https://images.example.test/thumb-${pid}.jpg`,
      pageURL: `https://pixabay.com/images/id-${pid}/`,
      user: 'TestArtist',
      tags: 'artificial intelligence, robot, technology, futuristic, digital',
      imageWidth: 1600,
      imageHeight: 900,
      likes: 120,
      downloads: 500,
    }] }))
  }

  if (u.host === 'images.example.test') {
    return Promise.resolve(new Response(new Uint8Array(2048).fill(0xff), { status: 200, headers: { 'Content-Type': 'image/jpeg' } }))
  }

  if (u.host === 'api.openai.com') {
    counters.ai += 1
    const body = JSON.parse(init.body || '{}')
    const user = body.messages?.[1]?.content || ''
    let content
    if (user.includes('Pick ONE specific, beginner-friendly blog topic')) {
      counters.topic += 1
      content = JSON.stringify({
        title: `Vibe Coding for Beginners: A Practical Starter Guide${counters.topic > 1 ? ` (Part ${counters.topic})` : ''}`,
        focus_keyword: 'vibe coding',
        target_reader: 'Beginners',
        image_query: 'artificial intelligence',
        image_queries: ['artificial intelligence', 'robot', 'neural network', 'digital technology'],
      })
    } else if (user.includes('Create an outline for this blog post')) {
      content = JSON.stringify({
        h2: ['What is Vibe Coding', 'Why It Matters', 'Getting Started', 'Common Mistakes', 'Next Steps'],
        intro_hook: 'Start with a simple idea.',
        conclusion_angle: 'Keep practicing small projects.',
      })
    } else if (user.includes('Create SEO fields for this blog post')) {
      content = JSON.stringify({
        slug: 'vibe-coding-beginner-guide',
        meta_title: 'Vibe Coding for Beginners: A Practical Starter Guide',
        meta_description: 'Learn vibe coding step by step with a clear beginner friendly workflow, practical habits, and simple examples you can try today in your own projects.',
        excerpt: 'A clear beginner friendly guide to vibe coding.',
        tags: ['vibe coding', 'ai', 'beginners'],
        category: 'Vibe coding',
        cover_alt: 'Abstract technology and artificial intelligence artwork',
        faq: [{ q: 'What is vibe coding?', a: 'A workflow where you guide AI tools with plain language.' }],
        facts: [],
      })
    } else {
      const filler = Array.from({ length: 26 }, (_, i) => `Step ${i + 1}: keep your prompt clear, test the result carefully, and improve one small piece at a time while learning how the code works.`).join(' ')
      content = JSON.stringify({ markdown: `## Generated Section\n\n${filler}` })
    }
    return Promise.resolve(jsonResponse({ choices: [{ message: { role: 'assistant', content } }] }))
  }

  return Promise.resolve(jsonResponse({ message: `Unexpected fetch: ${url}` }, 500))
}

const origFetch = globalThis.fetch
globalThis.fetch = fakeFetch
try {
  new Function('Deno', 'fetch', 'Request', 'Response', 'atob', 'setTimeout', 'clearTimeout', code)(Deno, fakeFetch, Request, Response, atob, setTimeout, clearTimeout)
  assert.ok(handler, 'Deno.serve handler was not registered')
  const token = Buffer.from(JSON.stringify({ email: env.ADMIN_EMAIL, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url')
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer header.${token}.signature` }
  const call = async (body) => {
    const res = await handler(new Request('https://auto-blog.test/', { method: 'POST', headers, body: JSON.stringify(body) }))
    const payload = await res.json()
    logs.push(payload)
    return payload
  }

  const seenSteps = []
  const seenIdx = []
  let runId = null
  let final = null
  for (let i = 0; i < 20; i++) {
    const p = await call({ action: 'prepare', slot_id: 'slot-1', ...(runId ? { run_id: runId } : {}) })
    assert.equal(p.ok, true, `prepare failed: ${p.message} (${p.reason})`)
    if (!runId) runId = p.run_id
    assert.equal(p.run_id, runId, 'prepare created a second run for the same slot')
    seenSteps.push(p.step_after)
    seenIdx.push(p.section_index)
    if (p.done === true) { final = p; break }
  }

  assert.ok(final, 'prepare never finished')
  assert.equal(db.auto_blog_runs.length, 1, 'more than one run created')
  assert.equal(db.auto_blog_slots[0].run_id, runId, 'run_id not stored on slot')
  assert.deepEqual(seenSteps, ['research', 'outline', 'sections', 'sections', 'sections', 'sections', 'sections', 'sections', 'sections', 'seo_fields', 'image', 'save', 'save'], `unexpected step sequence: ${seenSteps.join(' -> ')}`)
  assert.equal(counters.serp, 1, 'SerpApi called more than once')
  assert.equal(db.auto_blog_settings[0].serp_used, 1, 'monthly SerpApi counter not incremented')
  assert.equal(final.status, 'done', `expected final status done, got ${final.status}: ${final.message}`)
  assert.ok(final.post_id, 'no blog post created')
  assert.equal(final.step_before, 'save')
  assert.equal(final.step_after, 'save')
  assert.equal(final.done, true)
  assert.deepEqual(seenIdx.filter((x) => Number.isFinite(x)), [0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 7, 7, 7], `unexpected section_index progression: ${seenIdx.join(',')}`)
  const savedPost = db.blog_posts.find((p) => p.id === final.post_id)
  assert.ok(savedPost.content.includes('https://sachin-moun.vercel.app/#work'), 'missing internal portfolio work link')
  assert.ok(savedPost.content.includes('https://sachin-moun.vercel.app/#services'), 'missing internal portfolio services link')
  assert.ok(savedPost.content_html.includes('href="https://sachin-moun.vercel.app/#work"'), 'internal work link not rendered in HTML')
  assert.ok(savedPost.content_html.includes('href="https://sachin-moun.vercel.app/#services"'), 'internal services link not rendered in HTML')
  console.log('SIM OK:', seenSteps.join(' -> '))
  console.log('run:', runId, 'post:', final.post_id, 'serp calls:', counters.serp, 'ai calls:', counters.ai, 'pixabay calls:', counters.pixabay)

  failSerp = true
  db.auto_blog_settings[0].serp_used = 0
  db.auto_blog_slots.push({ id: 'slot-2', slot_date: '2026-12-30', scheduled_at: '2026-12-30T09:00:00Z', status: 'planned', run_id: null, category: 'Vibe coding', target: 'portfolio', custom_topic: '', message: '' })
  const beforeSerp = counters.serp
  let seenNoSerp = false
  let final2 = null
  for (let i = 0; i < 20; i++) {
    const p = await call({ action: 'prepare', slot_id: 'slot-2' })
    assert.equal(p.ok, true, `SerpApi failure blocked run: ${p.message}`)
    if (p.step_after === 'outline' && /SerpApi failed/.test(p.message)) seenNoSerp = true
    if (p.done === true) { final2 = p; break }
  }
  assert.ok(seenNoSerp, 'SerpApi failure did not write a readable note')
  assert.equal(counters.serp - beforeSerp, 1, 'SerpApi retried after failure')
  assert.equal(db.auto_blog_settings[0].serp_used, 0, 'counter incremented on failed SerpApi call')
  assert.equal(final2?.status, 'done', `SerpApi failure did not let run finish: ${final2?.message}`)
  console.log('SIM OK (SerpApi failure non-blocking):', final2.post_id)

  slotColumns.delete('run_id')
  db.auto_blog_slots.push({ id: 'slot-3', slot_date: '2026-12-31', scheduled_at: '2026-12-31T09:00:00Z', status: 'planned', category: 'Vibe coding', target: 'portfolio', custom_topic: '', message: '' })
  const runsBefore3 = db.auto_blog_runs.length
  let final3 = null
  for (let i = 0; i < 20; i++) {
    const p = await call({ action: 'prepare', slot_id: 'slot-3' })
    assert.equal(p.ok, true, `missing run_id column blocked run: ${p.message}`)
    if (p.done === true) { final3 = p; break }
  }
  assert.equal(db.auto_blog_runs.length, runsBefore3 + 1, 'missing run_id column created duplicate runs')
  assert.equal(final3?.status, 'done', `missing run_id column did not let run finish: ${final3?.message}`)
  console.log('SIM OK (missing run_id column, continues via auto_blog_runs.slot_id):', final3.post_id)

  env.PIXABAY_KEY = ''
  db.auto_blog_settings[0].enabled = true
  db.auto_blog_settings[0].paused = false
  db.auto_blog_settings[0].publish_time = '11:00'
  db.auto_blog_settings[0].lead_hours = 3
  db.auto_blog_slots.push({ id: 'slot-4', slot_date: '2026-12-29', scheduled_at: new Date(Date.now() + 3600_000).toISOString(), status: 'planned', category: 'Vibe coding', target: 'portfolio', custom_topic: '', message: '' })
  const tick = await call({ action: 'tick' })
  assert.equal(tick.ok, true, `auto tick failed: ${tick.message}`)
  assert.equal(tick.done, true, `auto tick did not finish blog: ${tick.message}`)
  assert.equal(tick.status, 'done', `auto tick status ${tick.status}: ${tick.message}`)
  assert.ok(tick.steps >= 10, `auto tick stopped early after ${tick.steps} steps`)
  const tickPost = db.blog_posts.find((p) => p.id === tick.post_id)
  assert.ok(tickPost?.cover_image_url?.endsWith('.svg'), `missing generated topic cover: ${tickPost?.cover_image_url}`)
  const covers = new Set(db.blog_posts.map((p) => p.cover_image_url))
  assert.equal(covers.size, db.blog_posts.length, 'duplicate cover image across blogs')
  assert.ok(tickPost.content.includes('https://sachin-moun.vercel.app/#work'), 'auto tick blog missing internal portfolio links')
  console.log('SIM OK (auto tick before 11:00, unique topic cover with no Pixabay):', tick.steps, 'steps,', tickPost.cover_image_url)
} finally {
  globalThis.fetch = origFetch
}
