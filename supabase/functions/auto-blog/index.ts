type Json = Record<string, unknown>

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret, x-auto-blog-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const IST_TZ = 'Asia/Kolkata'
const IST_OFFSET_MIN = 330
const STEP_ATTEMPT_LIMIT = 3
const SERP_MONTHLY_LIMIT = 240
const SERP_TIMEOUT_MS = 8000
const STEP_ORDER = ['topic', 'research', 'outline', 'sections', 'seo_fields', 'image', 'save'] as const
const STEP_ALIASES: Record<string, string> = { section: 'sections', seo: 'seo_fields' }
const DEFAULT_CATEGORIES = ['AI updates', 'Digital marketing', 'Vibe coding']
const SITE_FALLBACK = 'https://sachin-moun.vercel.app'
const SLOT_TARGETS = ['portfolio', 'blogger', 'both'] as const
const SLOT_STATUSES = ['planned', 'preparing', 'needs_approval', 'ready', 'published', 'failed', 'skipped'] as const
const DEFAULT_MODELS: Record<string, string> = {
  openai: 'gpt-4o-mini',
  groq: 'llama-3.3-70b-versatile',
  openrouter: 'openai/gpt-4o-mini',
  gemini: 'gemini-2.0-flash',
  anthropic: 'claude-3-5-sonnet-latest',
}

const PEOPLE_TAG_WORDS = new Set(['woman','women','girl','girls','man','men','boy','boys','people','person','portrait','face','faces','model','models','fashion','beauty','lady','ladies','couple','couples','child','children','kid','kids','baby','babies','sexy','bride','groom'])
const PEOPLE_QUERY_WORDS = ['woman','women','girl','man','men','boy','people','person','portrait','face','model','fashion','beauty','lady','couple','child','kid','baby','sexy']
const AI_TECH_TAG_WORDS = new Set(['ai','artificial','intelligence','robot','robotics','technology','tech','digital','computer','computers','network','networking','data','code','coding','programming','programmer','software','developer','cyber','futuristic','chip','chips','circuit','algorithm','algorithms','machine','learning','automation','analytics','seo','marketing','internet','laptop','app','apps','mobile','web','cloud','server','database','analytics'])
const DEFAULT_IMAGE_QUERIES = ['artificial intelligence', 'robot', 'neural network', 'digital technology', 'futuristic technology', 'data analytics', 'laptop code', 'social media marketing']
const PIXABAY_CACHE_TTL_MS = 24 * 60 * 60 * 1000
const PIXABAY_RATE_WINDOW_MS = 60 * 1000
const PIXABAY_RATE_LIMIT = 95
const pixabaySearchCache = new Map<string, { at: number; hits: any[] }>()
let pixabayRateWindowStart = 0
let pixabayRateCount = 0


function json(body: Json, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

function ok(extra: Json = {}): Response {
  return json({ ok: true, ...extra }, 200)
}

function bad(message: string, extra: Json = {}): Response {
  const reason = str((extra as any).reason) || 'error'
  return json({ ok: false, message, error: message, reason, ...extra }, 200)
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : ''
}

function asInt(v: unknown, fallback: number): number {
  const n = Number(v)
  return Number.isFinite(n) ? Math.floor(n) : fallback
}

function nowIso(): string {
  return new Date().toISOString()
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms))
}

function safeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false
  let out = 0
  for (let i = 0; i < a.length; i++) out |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return out === 0
}

function decodeJwtPayload(token: string): Json | null {
  try {
    const parts = token.split('.')
    if (parts.length !== 3) return null
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
    const data = JSON.parse(atob(padded))
    return data && typeof data === 'object' ? data as Json : null
  } catch {
    return null
  }
}

function getBearer(req: Request): string {
  const h = req.headers.get('Authorization') || req.headers.get('authorization') || ''
  const m = h.match(/^Bearer\s+(.+)$/i)
  return m ? m[1].trim() : ''
}

async function authenticate(req: Request): Promise<{ ok: true; via: 'cron' | 'admin'; email?: string } | { ok: false; message: string }> {
  const cronSecret = Deno.env.get('CRON_SECRET') || Deno.env.get('AUTO_BLOG_SECRET') || ''
  const provided = str(req.headers.get('x-cron-secret')) || str(req.headers.get('x-auto-blog-secret'))
  if (cronSecret && provided && safeEqual(provided, cronSecret)) {
    return { ok: true, via: 'cron' }
  }

  const token = getBearer(req)
  if (!token) return { ok: false, message: 'Missing authorization. Provide admin login or x-cron-secret.' }
  const payload = decodeJwtPayload(token)
  const exp = typeof payload?.exp === 'number' ? payload.exp : NaN
  if (!payload || !Number.isFinite(exp) || exp <= Math.floor(Date.now() / 1000)) {
    return { ok: false, message: 'Session expired or invalid token. Please log in again.' }
  }
  const role = str(payload.role).toLowerCase()
  if (role !== 'authenticated') return { ok: false, message: 'Not authenticated.' }
  const email = str(payload.email).toLowerCase()
  if (!email) return { ok: false, message: 'Invalid token (missing email).' }
  const adminEmail = (Deno.env.get('ADMIN_EMAIL') || 'sachinmoun22@gmail.com').trim().toLowerCase()
  if (email !== adminEmail) return { ok: false, message: 'This account is not allowed to run the auto-blog agent.' }
  return { ok: true, via: 'admin', email }
}

// ---------- Supabase REST (service role) ----------
function sbEnv() {
  const url = str(Deno.env.get('SUPABASE_URL')).replace(/\/+$/, '')
  const key = str(Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'))
  if (!url || !key) throw new Error('SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is missing.')
  return { url, key }
}

async function sbFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const { url, key } = sbEnv()
  const headers: Record<string, string> = {
    apikey: key,
    Authorization: `Bearer ${key}`,
    ...(init.headers as Record<string, string> || {}),
  }
  return await fetch(`${url}${path}`, { ...init, headers })
}

async function sbJson(path: string, init: RequestInit = {}): Promise<any> {
  const res = await sbFetch(path, init)
  const text = await res.text()
  let data: any = null
  try { data = text ? JSON.parse(text) : null } catch { data = text }
  if (!res.ok) {
    const msg = (data && (data.message || data.error || data.msg)) || text || `HTTP ${res.status}`
    throw new Error(String(msg).slice(0, 500))
  }
  return data
}

async function sbGetRows(table: string, query: string): Promise<any[]> {
  const data = await sbJson(`/rest/v1/${table}?${query}`, { method: 'GET', headers: { Accept: 'application/json' } })
  return Array.isArray(data) ? data : (data ? [data] : [])
}

async function sbGetSingle(table: string, query: string): Promise<any | null> {
  const rows = await sbGetRows(table, query)
  return rows.length ? rows[0] : null
}

async function sbInsert(table: string, row: Json): Promise<any> {
  const init = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
  }
  let clean = { ...row }
  for (let i = 0; i < 4; i++) {
    try {
      const data = await sbJson(`/rest/v1/${table}`, { ...init, body: JSON.stringify(clean) })
      return Array.isArray(data) ? data[0] : data
    } catch (err) {
      const col = missingColumnName(err)
      if (!col || !OPTIONAL_COLUMNS.has(col) || !(col in clean)) throw err
      clean = { ...clean }
      delete clean[col]
    }
  }
  throw new Error(`Could not insert into ${table} after dropping missing columns.`)
}

async function sbPatch(table: string, query: string, patch: Json): Promise<any[]> {
  const init = {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
  }
  let clean = { ...patch }
  for (let i = 0; i < 4; i++) {
    try {
      const data = await sbJson(`/rest/v1/${table}?${query}`, { ...init, body: JSON.stringify(clean) })
      return Array.isArray(data) ? data : (data ? [data] : [])
    } catch (err) {
      const col = missingColumnName(err)
      if (!col || !OPTIONAL_COLUMNS.has(col) || !(col in clean)) throw err
      clean = { ...clean }
      delete clean[col]
    }
  }
  throw new Error(`Could not patch ${table} after dropping missing columns.`)
}

async function sbUpload(bucket: string, path: string, bytes: Uint8Array, contentType: string): Promise<void> {
  const res = await sbFetch(`/storage/v1/object/${encodeURIComponent(bucket)}/${path.split('/').map(encodeURIComponent).join('/')}`, {
    method: 'POST',
    headers: { 'Content-Type': contentType, 'x-upsert': 'true' },
    body: bytes,
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`Storage upload failed (${res.status}): ${text.slice(0, 300)}`)
  }
}

function sbPublicUrl(bucket: string, path: string): string {
  const { url } = sbEnv()
  return `${url}/storage/v1/object/public/${bucket}/${path.split('/').map(encodeURIComponent).join('/')}`
}

// ---------- AI (same provider adapter style as ai-generate) ----------
async function readJson(res: Response): Promise<Json | null> {
  try { return await res.json() as Json } catch { return null }
}

function parseJsonText(text: string): Json {
  let value = str(text).replace(/^```(?:json)?/i, '').replace(/```$/, '').trim()
  try { return JSON.parse(value) as Json } catch { /* fallthrough */ }
  const start = value.indexOf('{')
  const end = value.lastIndexOf('}')
  if (start !== -1 && end > start) {
    try { return JSON.parse(value.slice(start, end + 1)) as Json } catch { /* fallthrough */ }
  }
  throw new Error('AI returned an invalid JSON response.')
}

async function callOpenAICompatible(baseUrl: string, system: string, user: string, jsonMode: boolean, extraHeaders: Record<string, string> = {}): Promise<string> {
  const apiKey = Deno.env.get('AI_API_KEY') || ''
  const provider = (Deno.env.get('AI_PROVIDER') || 'openai').toLowerCase()
  const model = Deno.env.get('AI_MODEL') || (DEFAULT_MODELS[provider] || DEFAULT_MODELS.openai)
  const res = await fetch(baseUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}`, ...extraHeaders },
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
    const msg = str((data?.error as Json)?.message) || str(data?.message) || `AI provider error (${res.status})`
    const err = new Error(msg)
    ;(err as any).status = res.status
    throw err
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
      generationConfig: { temperature: 0.6, maxOutputTokens: 4096, ...(jsonMode ? { responseMimeType: 'application/json' } : {}) },
    }),
  })
  const data = await readJson(res)
  if (!res.ok) {
    const msg = str((data?.error as Json)?.message) || `AI provider error (${res.status})`
    const err = new Error(msg); (err as any).status = res.status; throw err
  }
  const candidates = data?.candidates as Array<Json> | undefined
  const parts = (candidates?.[0]?.content as Json)?.parts as Array<Json> | undefined
  return (parts || []).map((p) => str(p.text)).join('')
}

async function callAnthropic(system: string, user: string): Promise<string> {
  const apiKey = Deno.env.get('AI_API_KEY') || ''
  const model = Deno.env.get('AI_MODEL') || DEFAULT_MODELS.anthropic
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model, max_tokens: 4096, temperature: 0.6, system, messages: [{ role: 'user', content: user }] }),
  })
  const data = await readJson(res)
  if (!res.ok) {
    const msg = str((data?.error as Json)?.message) || `AI provider error (${res.status})`
    const err = new Error(msg); (err as any).status = res.status; throw err
  }
  const content = data?.content as Array<Json> | undefined
  return (content || []).map((b) => str(b.text)).join('')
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
        'HTTP-Referer': Deno.env.get('SITE_URL') || SITE_FALLBACK,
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

function isRateLimit(err: unknown): boolean {
  const anyErr = err as any
  const status = Number(anyErr?.status || 0)
  const msg = str(anyErr?.message || err).toLowerCase()
  return status === 429 || msg.includes('429') || msg.includes('rate limit') || msg.includes('too many requests')
}

function classifyError(err: unknown): string {
  const msg = str((err as any)?.message || err).toLowerCase()
  if (isRateLimit(err)) return 'groq_rate_limited'
  if (msg.includes('supabase_url') || msg.includes('service_role') || msg.includes('missing service role')) return 'no_service_key'
  if (msg.includes('ai_api_key') || (msg.includes('ai is not configured'))) return 'missing_secret:AI_API_KEY'
  if (msg.includes('serpapi_key')) return 'missing_secret:SERPAPI_KEY'
  if (msg.includes('pixabay_key')) return 'missing_secret:PIXABAY_KEY'
  if (msg.includes('google_client_id')) return 'missing_secret:GOOGLE_CLIENT_ID'
  if (msg.includes('google_client_secret')) return 'missing_secret:GOOGLE_CLIENT_SECRET'
  if (msg.includes('google_refresh_token')) return 'missing_secret:GOOGLE_REFRESH_TOKEN'
  if (msg.includes('blogger_blog_id')) return 'missing_secret:BLOGGER_BLOG_ID'
  if (msg.includes('serpapi')) return 'serp_failed'
  if (msg.includes('pixabay')) return 'pixabay_failed'
  if (msg.includes('groq') || msg.includes('ai provider') || msg.includes('openai') || msg.includes('anthropic') || msg.includes('gemini')) return 'groq_failed'
  if (msg.includes('relation') || msg.includes('does not exist') || msg.includes('schema cache') || msg.includes('column') || msg.includes('storage upload')) return 'db_error'
  return 'db_error'
}

function reasonFromMessage(message: string, fallback = 'error'): string {
  const msg = str(message).toLowerCase()
  if (!msg) return fallback
  if (msg.includes('no_service_key') || msg.includes('service_role')) return 'no_service_key'
  const m = msg.match(/missing[_ ]secret[:\s]+([a-z0-9_]+)/i)
  if (m) return `missing_secret:${m[1].toUpperCase()}`
  if (msg.includes('rate limit') || msg.includes('429')) return 'groq_rate_limited'
  if (msg.includes('serp')) return msg.includes('missing') ? 'missing_secret:SERPAPI_KEY' : 'serp_failed'
  if (msg.includes('pixabay')) return msg.includes('missing') ? 'missing_secret:PIXABAY_KEY' : 'pixabay_failed'
  if (msg.includes('locked')) return 'locked'
  if (msg.includes('ai api key') || msg.includes('ai_api_key')) return 'missing_secret:AI_API_KEY'
  if (msg.includes('groq') || msg.includes('ai provider')) return 'groq_failed'
  return fallback
}

// ---------- helpers ----------
function istParts(date = new Date()): { year: string; month: string; day: string; hour: string; minute: string } {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: IST_TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  })
  const parts = Object.fromEntries(fmt.formatToParts(date).filter((p) => p.type !== 'literal').map((p) => [p.type, p.value]))
  return { year: parts.year, month: parts.month, day: parts.day, hour: parts.hour, minute: parts.minute }
}
function istDateKey(d = new Date()): string { const p = istParts(d); return `${p.year}-${p.month}-${p.day}` }
function istHour(d = new Date()): number { return Number(istParts(d).hour) }
function monthKey(d = new Date()): string { const p = istParts(d); return `${p.year}-${p.month}` }
function istDateTimeToUtcIso(dateStr: string, hhmm: string): string {
  const [y, m, d] = str(dateStr).split('-').map(Number)
  const [hh, mm] = str(hhmm).split(':').map(Number)
  const utcMs = Date.UTC(y, (m || 1) - 1, d || 1, (hh || 0), (mm || 0), 0) - (IST_OFFSET_MIN * 60 * 1000)
  return new Date(utcMs).toISOString()
}
function addDaysDateKey(dateStr: string, days: number): string {
  const [y, m, d] = str(dateStr).split('-').map(Number)
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + days, 12, 0, 0))
  return dt.toISOString().slice(0, 10)
}
function dateDiffDays(a: string, b: string): number {
  const [ay, am, ad] = a.split('-').map(Number)
  const [by, bm, bd] = b.split('-').map(Number)
  return Math.round((Date.UTC(ay, am - 1, ad) - Date.UTC(by, bm - 1, bd)) / 86400000)
}
function normalizePattern(raw: unknown): string[] {
  let arr: unknown[] = []
  if (Array.isArray(raw)) arr = raw
  else if (typeof raw === 'string') { try { const p = JSON.parse(raw); if (Array.isArray(p)) arr = p } catch { arr = raw.split(',') } }
  const out = arr.map((x) => str(x).toLowerCase()).filter((x): x is string => (SLOT_TARGETS as readonly string[]).includes(x))
  return out.length ? out : ['portfolio', 'blogger']
}
function pickPatternTarget(pattern: string[], startDate: string, slotDate: string): 'portfolio' | 'blogger' | 'both' {
  const safe = pattern.length ? pattern : ['portfolio', 'blogger']
  const diff = dateDiffDays(slotDate, startDate)
  const idx = ((diff % safe.length) + safe.length) % safe.length
  return (safe[idx] as any) || 'portfolio'
}
function normalizeTarget(v: unknown): 'portfolio' | 'blogger' | 'both' {
  const t = str(v).toLowerCase()
  return (SLOT_TARGETS as readonly string[]).includes(t) ? (t as any) : 'portfolio'
}
function normalizeSlotStatus(v: unknown): string {
  const s = str(v).toLowerCase()
  return (SLOT_STATUSES as readonly string[]).includes(s as any) ? s : 'planned'
}
function normalizeStep(v: unknown): string {
  const s = str(v).toLowerCase()
  const mapped = STEP_ALIASES[s] || s
  return (STEP_ORDER as readonly string[]).includes(mapped) ? mapped : 'topic'
}
function assertOneRow(rows: any[], what: string): void {
  if (!Array.isArray(rows) || rows.length !== 1) {
    const count = Array.isArray(rows) ? rows.length : 0
    throw new Error(`Database update affected ${count} row(s) in ${what}; expected exactly 1.`)
  }
}
function attemptKeyFor(step: string, state: Json): string {
  return step === 'sections' ? `sections:${asInt(state.section_index, 0)}` : step
}
function isMissingColumnError(err: unknown): boolean {
  const msg = str((err as any)?.message || err).toLowerCase()
  return msg.includes('column') && (msg.includes('does not exist') || msg.includes('schema cache'))
}
const OPTIONAL_COLUMNS = new Set(['updated_at', 'post_id', 'run_id'])
function missingColumnName(err: unknown): string {
  const msg = str((err as any)?.message || err)
  const m = msg.match(/could not find the '([^']+)' column/i)
  return m ? m[1] : ''
}
function normalizeSlot(row: any): SlotRow {
  return {
    id: str(row?.id),
    slot_date: str(row?.slot_date),
    scheduled_at: str(row?.scheduled_at) || null,
    target: normalizeTarget(row?.target),
    category: str(row?.category) || null,
    custom_topic: str(row?.custom_topic) || null,
    status: normalizeSlotStatus(row?.status),
    run_id: str(row?.run_id) || null,
    post_id: str(row?.post_id) || null,
    message: str(row?.message) || null,
  }
}
function isMissingTableError(err: unknown): boolean {
  const msg = str((err as any)?.message || err).toLowerCase()
  return msg.includes('does not exist') || msg.includes('relation') || msg.includes('schema cache') || msg.includes('could not find')
}

async function resolveSlotPostId(slot: SlotRow): Promise<string> {
  const direct = str(slot?.post_id)
  if (direct) return direct
  try {
    const runs = await sbGetRows('auto_blog_runs', `select=post_id,state&slot_id=eq.${encodeURIComponent(str(slot?.id))}&order=started_at.desc&limit=5`)
    for (const r of runs) {
      const id = str(r?.post_id || (r?.state as Json)?.saved_post_id)
      if (id) return id
    }
  } catch { /* ignore */ }
  return ''
}
function siteUrl(): string {
  return (str(Deno.env.get('SITE_URL')) || SITE_FALLBACK).replace(/\/+$/, '')
}

function slugify(value: unknown): string {
  return str(value).toLowerCase().replace(/[^a-z0-9\s-]/g, '').replace(/\s+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 80)
}
function seoSlug(value: unknown): string {
  const stop = new Set(['a','an','the','of','to','in','on','for','and','is','are','with','at','by','from','how','what','why'])
  const words = slugify(value).split('-').filter(Boolean)
  const kept = words.filter((w) => !stop.has(w))
  const chosen = (kept.length >= 3 ? kept : words).slice(0, 6)
  return chosen.join('-')
}
function countWords(text: string): number { const m = str(text).match(/\S+/g); return m ? m.length : 0 }
function clamp(value: unknown, max: number): string { return str(value).replace(/\s+/g, ' ').slice(0, max).trim() }

function escapeHtml(v: unknown): string {
  return String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}
function safeHref(url: string): string {
  const u = str(url)
  if (/^https?:\/\//i.test(u)) return escapeHtml(u)
  if (u.startsWith('/') && !u.startsWith('//')) return escapeHtml(u)
  return '#'
}

function mdToHtml(md: string): string {
  const lines = String(md || '').replace(/\r\n/g, '\n').split('\n')
  const out: string[] = []
  let para: string[] = []
  let listType: 'ul' | 'ol' | null = null

  const flushPara = () => {
    if (!para.length) return
    out.push(`<p>${inlineMd(para.join(' ').trim())}</p>`)
    para = []
  }
  const closeList = () => {
    if (listType) { out.push(`</${listType}>`); listType = null }
  }

  for (const raw of lines) {
    const line = raw.trimEnd()
    const t = line.trim()
    if (!t) { flushPara(); closeList(); continue }
    const h = /^(#{1,6})\s+(.*)$/.exec(t)
    if (h) {
      flushPara(); closeList()
      const level = Math.min(h[1].length, 6)
      out.push(`<h${level}>${inlineMd(h[2].trim())}</h${level}>`)
      continue
    }
    const ul = /^[-*]\s+(.*)$/.exec(t)
    if (ul) {
      flushPara()
      if (listType !== 'ul') { closeList(); out.push('<ul>'); listType = 'ul' }
      out.push(`<li>${inlineMd(ul[1].trim())}</li>`)
      continue
    }
    const ol = /^\d+\.\s+(.*)$/.exec(t)
    if (ol) {
      flushPara()
      if (listType !== 'ol') { closeList(); out.push('<ol>'); listType = 'ol' }
      out.push(`<li>${inlineMd(ol[1].trim())}</li>`)
      continue
    }
    closeList()
    para.push(t)
  }
  flushPara(); closeList()
  return out.join('\n')
}

function inlineMd(text: string): string {
  let s = escapeHtml(text)
  s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label, href) => `<a href="${safeHref(String(href))}">${String(label)}</a>`)
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>')
  s = s.replace(/\*([^*\n]+)\*/g, '<em>$1</em>')
  return s
}

function normalizeCategory(value: unknown, allowed: string[]): string {
  const wanted = str(value).toLowerCase()
  if (!wanted) return allowed[0] || 'Digital marketing'
  const match = allowed.find((c) => c.toLowerCase() === wanted)
  return match || allowed[0] || str(value) || 'Digital marketing'
}

function cleanTags(value: unknown): string[] {
  const raw = Array.isArray(value) ? value : str(value).split(',')
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of raw) {
    const tag = str(item).toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').replace(/\s+/g, ' ').trim()
    if (!tag || seen.has(tag)) continue
    seen.add(tag)
    out.push(tag)
    if (out.length >= 6) break
  }
  return out
}

function cleanFaq(value: unknown): Array<{ q: string; a: string }> {
  if (!Array.isArray(value)) return []
  return value
    .map((item) => ({ q: clamp((item as Json)?.q, 220), a: clamp((item as Json)?.a, 900) }))
    .filter((x) => x.q && x.a)
    .slice(0, 5)
}

// ---------- settings / runs ----------
type Settings = {
  id: number
  enabled: boolean
  mode: 'review' | 'auto'
  run_hour: number
  categories: string[]
  language: string
  blogger_enabled: boolean
  blogger_mode: string
  blogger_draft: boolean
  use_serpapi: boolean
  serp_month: string | null
  serp_used: number
  last_category_index: number
  extra_instructions: string | null
  image_style: 'illustration' | 'photo' | 'any'
  allow_people: boolean
  start_date: string
  publish_time: string
  interval_days: number
  pattern: string[]
  lead_hours: number
  paused: boolean
}

type RunRow = {
  id: string
  status: string
  step: string | null
  state: Json
  topic: string | null
  post_id: string | null
  serp_used: boolean
  image_credit: string | null
  message: string | null
  retries: number
  started_at: string
  locked_until?: string | null
  slot_id?: string | null
}

type SlotRow = {
  id: string
  slot_date: string
  scheduled_at: string | null
  target: 'portfolio' | 'blogger' | 'both'
  category: string | null
  custom_topic: string | null
  status: string
  run_id: string | null
  post_id: string | null
  message: string | null
}

function normalizeSettings(row: any): Settings {
  let cats = DEFAULT_CATEGORIES
  if (Array.isArray(row?.categories)) {
    cats = row.categories.map((c: unknown) => str(c)).filter(Boolean)
  } else if (typeof row?.categories === 'string') {
    try {
      const parsed = JSON.parse(row.categories)
      if (Array.isArray(parsed)) cats = parsed.map((c: unknown) => str(c)).filter(Boolean)
    } catch { /* keep default */ }
  }
  if (!cats.length) cats = DEFAULT_CATEGORIES
  const mode = row?.mode === 'auto' ? 'auto' : 'review'
  const imageStyle = ['illustration', 'photo', 'any'].includes(str(row?.image_style)) ? str(row?.image_style) as 'illustration' | 'photo' | 'any' : 'illustration'
  const pattern = normalizePattern(row?.pattern)
  const startDate = str(row?.start_date) || istDateKey(new Date())
  const publishTime = /^([01]\d|2[0-3]):([0-5]\d)$/.test(str(row?.publish_time)) ? str(row?.publish_time) : '11:00'
  return {
    id: 1,
    enabled: row?.enabled !== false,
    mode,
    run_hour: Math.min(23, Math.max(0, asInt(row?.run_hour, 9))),
    categories: cats.slice(0, 10),
    language: str(row?.language) || 'English',
    blogger_enabled: row?.blogger_enabled !== false,
    blogger_mode: str(row?.blogger_mode) || 'teaser',
    blogger_draft: row?.blogger_draft !== false,
    use_serpapi: row?.use_serpapi !== false,
    serp_month: str(row?.serp_month) || null,
    serp_used: Math.max(0, asInt(row?.serp_used, 0)),
    last_category_index: asInt(row?.last_category_index, 0),
    extra_instructions: str(row?.extra_instructions) || null,
    image_style: imageStyle,
    allow_people: row?.allow_people === true,
    start_date: startDate,
    publish_time: publishTime,
    interval_days: Math.max(1, Math.min(30, asInt(row?.interval_days, 1))),
    pattern,
    lead_hours: Math.max(1, Math.min(24, asInt(row?.lead_hours, 3))),
    paused: row?.paused === true,
  }
}

async function ensureSettings(): Promise<Settings> {
  let row = await sbGetSingle('auto_blog_settings', 'select=*&id=eq.1')
  if (!row) {
    try {
      row = await sbInsert('auto_blog_settings', { id: 1 })
    } catch {
      row = await sbGetSingle('auto_blog_settings', 'select=*&id=eq.1')
    }
  }
  if (!row) throw new Error('Could not read auto_blog_settings. Run supabase-auto-blog-agent.sql in SQL Editor.')
  return normalizeSettings(row)
}

async function patchSettings(patch: Json): Promise<Settings> {
  const rows = await sbPatch('auto_blog_settings', 'id=eq.1', { ...patch, updated_at: nowIso() })
  return normalizeSettings(rows[0] || await ensureSettings())
}

async function getRun(id: string): Promise<RunRow | null> {
  const row = await sbGetSingle('auto_blog_runs', `select=*&id=eq.${encodeURIComponent(id)}`)
  return row as RunRow | null
}

async function patchRun(id: string, patch: Json): Promise<RunRow> {
  const rows = await sbPatch('auto_blog_runs', `id=eq.${encodeURIComponent(id)}`, { ...patch, updated_at: nowIso() })
  return (rows[0] || await getRun(id)) as RunRow
}

async function patchRunStrict(id: string, patch: Json): Promise<RunRow> {
  const rows = await sbPatch('auto_blog_runs', `id=eq.${encodeURIComponent(id)}`, { ...patch, updated_at: nowIso() })
  assertOneRow(rows, 'auto_blog_runs')
  return rows[0] as RunRow
}

async function patchSettingsStrict(patch: Json): Promise<Settings> {
  const rows = await sbPatch('auto_blog_settings', 'id=eq.1', { ...patch, updated_at: nowIso() })
  assertOneRow(rows, 'auto_blog_settings')
  return normalizeSettings(rows[0])
}

async function createRun(settings: Settings, extra: Json = {}): Promise<RunRow> {
  const row = await sbInsert('auto_blog_runs', {
    status: 'pending',
    step: 'topic',
    state: {},
    retries: 0,
    message: 'Run created',
    started_at: nowIso(),
    updated_at: nowIso(),
    ...extra,
  })
  if (!row || !str(row.id)) throw new Error('Database insert affected 0 row(s) in auto_blog_runs; expected exactly 1.')
  return row as RunRow
}

async function findActiveRun(): Promise<RunRow | null> {
  const rows = await sbGetRows('auto_blog_runs', "select=*&status=in.(pending,running)&order=created_at.desc&limit=1")
  return (rows[0] as RunRow) || null
}

async function acquireRunLock(runId: string): Promise<{ ok: boolean; staleReleased?: boolean; lockedUntil?: string | null }> {
  const now = nowIso()
  const lockUntil = new Date(Date.now() + 2 * 60 * 1000).toISOString()
  try {
    // release stale lock opportunistically (safe: only if expired)
    await sbPatch('auto_blog_runs', `id=eq.${encodeURIComponent(runId)}&locked_until=lt.${encodeURIComponent(now)}`, { locked_until: null, updated_at: now })
    const rows = await sbPatch('auto_blog_runs', `id=eq.${encodeURIComponent(runId)}&or=(locked_until.is.null,locked_until.lt.${encodeURIComponent(now)})`, { locked_until: lockUntil, updated_at: now })
    if (Array.isArray(rows) && rows.length > 0) return { ok: true }
    const current = await getRun(runId)
    return { ok: false, lockedUntil: (current as any)?.locked_until || null }
  } catch {
    // locked_until column missing in old env: allow
    return { ok: true }
  }
}

async function releaseRunLock(runId: string): Promise<void> {
  try { await sbPatch('auto_blog_runs', `id=eq.${encodeURIComponent(runId)}`, { locked_until: null, updated_at: nowIso() }) } catch { /* ignore */ }
}

async function getSlot(id: string): Promise<SlotRow | null> {
  try {
    const row = await sbGetSingle('auto_blog_slots', `select=*&id=eq.${encodeURIComponent(id)}`)
    return row ? (normalizeSlot(row) as SlotRow) : null
  } catch (err) {
    if (isMissingTableError(err)) return null
    throw err
  }
}

async function patchSlot(id: string, patch: Json): Promise<SlotRow | null> {
  try {
    const rows = await sbPatch('auto_blog_slots', `id=eq.${encodeURIComponent(id)}`, { ...patch, updated_at: nowIso() })
    return rows[0] ? (normalizeSlot(rows[0]) as SlotRow) : null
  } catch (err) {
    if (isMissingTableError(err) && !isMissingColumnError(err)) return null
    throw err
  }
}

async function patchSlotStrict(id: string, patch: Json): Promise<SlotRow> {
  const rows = await sbPatch('auto_blog_slots', `id=eq.${encodeURIComponent(id)}`, { ...patch, updated_at: nowIso() })
  assertOneRow(rows, 'auto_blog_slots')
  return normalizeSlot(rows[0]) as SlotRow
}

async function findSlotRun(slotId: string): Promise<RunRow | null> {
  if (!slotId) return null
  const id = encodeURIComponent(slotId)
  const rows = await sbGetRows('auto_blog_runs', `select=*&slot_id=eq.${id}&status=in.(pending,running)&order=created_at.desc&limit=1`)
  if (rows.length) return rows[0] as RunRow
  const legacy = await sbGetRows('auto_blog_runs', `select=*&state->>slot_id=eq.${id}&status=in.(pending,running)&order=created_at.desc&limit=1`)
  return (legacy[0] as RunRow) || null
}

async function listSlots(limit = 14): Promise<SlotRow[]> {
  try {
    const rows = await sbGetRows('auto_blog_slots', `select=*&order=slot_date.asc&limit=${Math.max(1, Math.min(60, limit))}`)
    return rows.map((r: any) => normalizeSlot(r) as SlotRow)
  } catch (err) {
    if (isMissingTableError(err)) return []
    throw err
  }
}

async function listUpcomingSlots(fromDate: string, limit = 20): Promise<SlotRow[]> {
  try {
    const rows = await sbGetRows('auto_blog_slots', `select=*&slot_date=gte.${encodeURIComponent(fromDate)}&order=slot_date.asc&limit=${Math.max(1, Math.min(60, limit))}`)
    return rows.map((r: any) => normalizeSlot(r) as SlotRow)
  } catch (err) {
    if (isMissingTableError(err)) return []
    throw err
  }
}

async function hasRunStartedTodayIst(): Promise<boolean> {
  const today = istDateKey(new Date())
  // fetch recent runs and check IST date (small table; safe/simple)
  const rows = await sbGetRows('auto_blog_runs', 'select=id,started_at,status&order=started_at.desc&limit=30')
  return rows.some((r) => {
    const s = str(r?.started_at)
    if (!s) return false
    const d = new Date(s)
    if (Number.isNaN(d.getTime())) return false
    return istDateKey(d) === today
  })
}

async function planSlots(settings: Settings, days = 14): Promise<Json> {
  const start = settings.start_date || istDateKey(new Date())
  const today = istDateKey(new Date())
  const from = start > today ? start : today
  const pattern = normalizePattern(settings.pattern)
  const cats = settings.categories.length ? settings.categories : DEFAULT_CATEGORIES
  let created = 0
  let skipped = 0
  for (let i = 0; i < Math.max(1, Math.min(60, days)); i++) {
    const slotDate = addDaysDateKey(from, i * Math.max(1, settings.interval_days || 1))
    if (slotDate < today) { skipped++; continue }
    const existing = await sbGetSingle('auto_blog_slots', `select=id,status,slot_date&slot_date=eq.${encodeURIComponent(slotDate)}`)
    if (existing) { skipped++; continue }
    const target = pickPatternTarget(pattern, start, slotDate)
    const diff = Math.max(0, dateDiffDays(slotDate, start))
    const category = cats[diff % cats.length] || cats[0] || 'Digital marketing'
    const scheduledAt = istDateTimeToUtcIso(slotDate, settings.publish_time || '09:00')
    if (new Date(scheduledAt).getTime() < Date.now() - 60_000) { skipped++; continue }
    try {
      await sbInsert('auto_blog_slots', {
        slot_date: slotDate,
        scheduled_at: scheduledAt,
        target,
        category,
        status: 'planned',
        message: 'Planned',
      })
      created++
    } catch (err) {
      if (isMissingTableError(err)) return { ok: false, missing_table: true, error: 'auto_blog_slots table missing. Run SQL first.' }
      const msg = str((err as any)?.message || err).toLowerCase()
      if (msg.includes('duplicate') || msg.includes('unique')) { skipped++; continue }
      throw err
    }
  }
  return { ok: true, created, skipped, from, days, pattern, interval_days: settings.interval_days, publish_time: settings.publish_time }
}

async function recentTitles(limit = 100): Promise<string[]> {
  const rows = await sbGetRows('blog_posts', `select=title&order=created_at.desc&limit=${limit}`)
  return rows.map((r) => str(r?.title)).filter(Boolean)
}

async function ensureUniqueSlug(base: string): Promise<string> {
  let slug = seoSlug(base) || `post-${Date.now().toString(36)}`
  for (let i = 0; i < 40; i++) {
    const rows = await sbGetRows('blog_posts', `select=id&slug=eq.${encodeURIComponent(slug)}&limit=1`)
    if (!rows.length) return slug
    slug = `${seoSlug(base)}-${i + 2}`.replace(/-+$/, '').slice(0, 80)
  }
  return `${seoSlug(base)}-${Date.now().toString(36)}`.slice(0, 80)
}

async function hasDuplicateTitle(title: string): Promise<boolean> {
  const rows = await sbGetRows('blog_posts', `select=id&title=ilike.${encodeURIComponent(title)}&limit=1`)
  return rows.length > 0
}

// ---------- SerpApi ----------
type SerpItem = { title: string; snippet: string; source: string; link: string; date: string }

async function serpSearch(query: string): Promise<{ items: SerpItem[]; used: number; note: string }> {
  const key = Deno.env.get('SERPAPI_KEY') || ''
  if (!key) return { items: [], used: 0, note: 'SERPAPI_KEY missing. Continuing without research.' }
  const q = encodeURIComponent(query)
  const url = `https://serpapi.com/search.json?engine=google_news&q=${q}&api_key=${encodeURIComponent(key)}`
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), SERP_TIMEOUT_MS)
  try {
    const res = await fetch(url, { signal: controller.signal })
    const data = await readJson(res)
    if (!res.ok) {
      const raw = str((data as any)?.error) || `HTTP ${res.status}`
      const clean = raw.replace(/api_key=[^\s&]+/gi, 'api_key=REDACTED').slice(0, 180)
      return { items: [], used: 0, note: `SerpApi failed (${res.status}): ${clean}. Continuing without research.` }
    }
    const items = pickSerpNews(data)
    return {
      items: items.slice(0, 5),
      used: 1,
      note: items.length ? `Found ${items.length} research items.` : 'No SerpApi results; using general knowledge.',
    }
  } catch (err) {
    const raw = err instanceof Error ? err.message : 'request failed'
    const clean = raw.replace(/api_key=[^\s&]+/gi, 'api_key=REDACTED').slice(0, 180)
    return { items: [], used: 0, note: `SerpApi unavailable (${clean}). Continuing without research.` }
  } finally {
    clearTimeout(timer)
  }
}

function pickSerpNews(data: any): SerpItem[] {
  const arr = Array.isArray(data?.news_results) ? data.news_results : []
  return arr.map((n: any) => ({
    title: clamp(n?.title, 180),
    snippet: clamp(n?.snippet || n?.highlight?.snippet || '', 400),
    source: clamp(n?.source?.name || n?.source || '', 120),
    link: str(n?.link),
    date: clamp(n?.date || '', 60),
  })).filter((x: SerpItem) => x.title && x.link && /^https?:\/\//i.test(x.link))
}

function pickSerpOrganic(data: any): SerpItem[] {
  const arr = Array.isArray(data?.organic_results) ? data.organic_results : []
  return arr.map((n: any) => ({
    title: clamp(n?.title, 180),
    snippet: clamp(n?.snippet || '', 400),
    source: clamp(n?.source || n?.displayed_link || '', 120),
    link: str(n?.link),
    date: clamp(n?.date || '', 60),
  })).filter((x: SerpItem) => x.title && x.link && /^https?:\/\//i.test(x.link))
}

// ---------- Pixabay + Storage ----------
type PixabayPick = {
  id: number
  imageUrl: string
  pageUrl: string
  user: string
  width: number
  height: number
  tags: string[]
  score: number
  previewURL: string
  webformatURL: string
  likes: number
  downloads: number
}

function splitTags(value: unknown): string[] {
  return str(value).toLowerCase().split(/[^a-z0-9]+/).map((t) => t.trim()).filter(Boolean)
}

function hasPeopleTag(tags: string[]): boolean {
  return tags.some((t) => PEOPLE_TAG_WORDS.has(t))
}

function cleanImageQueries(value: unknown): string[] {
  const raw = Array.isArray(value) ? value : str(value).split(',')
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    const q = str(item).toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').replace(/\s+/g, ' ').trim()
    if (!q) continue
    const words = q.split(' ').filter(Boolean).filter((w) => !PEOPLE_QUERY_WORDS.includes(w))
    const cleaned = words.slice(0, 4).join(' ').trim()
    if (!cleaned || seen.has(cleaned)) continue
    seen.add(cleaned)
    out.push(cleaned)
    if (out.length >= 4) break
  }
  return out
}

function titleKeywords(title: unknown, focus: unknown): string[] {
  const stop = new Set(['a','an','the','of','to','in','on','for','and','is','are','with','at','by','from','how','what','why','your','you','can','this','that','simple','guide','beginner','beginners'])
  const words = `${str(title)} ${str(focus)}`.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length >= 3 && !stop.has(w))
  const out: string[] = []
  const seen = new Set<string>()
  for (const w of words) { if (seen.has(w)) continue; seen.add(w); out.push(w); if (out.length >= 8) break }
  return out
}

function categoryHints(category: unknown): string[] {
  const c = str(category).toLowerCase()
  if (c.includes('ai')) return ['artificial intelligence', 'robot', 'neural network', 'machine learning']
  if (c.includes('digital') || c.includes('marketing') || c.includes('seo')) return ['digital marketing', 'seo', 'analytics', 'social media marketing']
  if (c.includes('vibe') || c.includes('coding') || c.includes('program')) return ['coding', 'programming', 'laptop code', 'software development']
  return ['digital technology', 'computer', 'technology']
}

function buildImageQueries(state: Json): string[] {
  const fromAi = cleanImageQueries(state.image_queries)
  const fromSingle = cleanImageQueries(state.image_query)
  const hints = categoryHints(state.category)
  const titleWords = titleKeywords(state.title, state.focus_keyword)
  const title = titleWords.slice(0, 3).join(' ')
  const focus = titleKeywords('', state.focus_keyword).slice(0, 3).join(' ')
  const titleHints = [title, focus].filter(Boolean)
  // Prefer AI-provided + title/focus-derived queries first; category/generic only as fallback.
  const primary = [...fromAi, ...fromSingle, ...titleHints]
  const fallback = [...hints, ...DEFAULT_IMAGE_QUERIES]
  const out: string[] = []
  const seen = new Set<string>()
  const push = (q: string) => {
    const clean = str(q).toLowerCase().replace(/\s+/g, ' ').trim()
    if (!clean || seen.has(clean)) return
    seen.add(clean)
    out.push(clean)
  }
  for (const q of primary) { push(q); if (out.length >= 6) break }
  if (out.length < 3) { for (const q of fallback) { push(q); if (out.length >= 6) break } }
  else { for (const q of fallback) { push(q); if (out.length >= 8) break } }
  return out.length ? out : DEFAULT_IMAGE_QUERIES.slice(0, 4)
}

function pixabayIdFromUrl(value: unknown): string {
  const m = str(value).match(/-(\d+)(?:\/?(?:\?.*)?)?$/)
  return m ? m[1] : ''
}

function scorePixabayHit(hit: any, title: unknown, focus: unknown): { score: number; tags: string[] } {
  const tags = splitTags(hit?.tags)
  const keywords = titleKeywords(title, focus)
  let score = 0
  let keywordHits = 0
  for (const kw of keywords) {
    if (tags.includes(kw)) { score += 4; keywordHits += 1 }
    else if (tags.some((t) => t.includes(kw) || kw.includes(t))) { score += 2; keywordHits += 1 }
  }
  // small generic tech bonus, but don't let it dominate topic relevance
  let techBonus = 0
  for (const t of tags) if (AI_TECH_TAG_WORDS.has(t)) techBonus += 1
  score += Math.min(2, techBonus)
  const type = str(hit?.type).toLowerCase()
  if (type === 'photo' || type === 'illustration' || type === 'vector' || type === 'vector/svg') score += 1
  if (Number(hit?.imageWidth || 0) >= 1280) score += 1
  score += Math.min(1, Math.floor(Number(hit?.likes || 0) / 200))
  score += Math.min(1, Math.floor(Number(hit?.downloads || 0) / 5000))
  // Penalize completely off-topic generic results when we have topic keywords
  if (keywords.length > 0 && keywordHits === 0) score -= 2
  return { score, tags }
}

async function reservePixabaySlot(): Promise<void> {
  const now = Date.now()
  if (!pixabayRateWindowStart || now - pixabayRateWindowStart >= PIXABAY_RATE_WINDOW_MS) {
    pixabayRateWindowStart = now
    pixabayRateCount = 0
  }
  if (pixabayRateCount >= PIXABAY_RATE_LIMIT) {
    const wait = Math.max(250, PIXABAY_RATE_WINDOW_MS - (now - pixabayRateWindowStart) + 250)
    await sleep(wait)
    pixabayRateWindowStart = Date.now()
    pixabayRateCount = 0
  }
  pixabayRateCount += 1
}

async function pixabaySearch(params: { q: string; category?: string; imageType?: string; page?: number }): Promise<any[]> {
  const key = Deno.env.get('PIXABAY_KEY') || ''
  if (!key) throw new Error('PIXABAY_KEY missing.')
  const cacheKey = JSON.stringify({ q: params.q.toLowerCase(), category: params.category || '', imageType: params.imageType || 'all', page: params.page || 1 })
  const cached = pixabaySearchCache.get(cacheKey)
  if (cached && (Date.now() - cached.at) < PIXABAY_CACHE_TTL_MS) return cached.hits
  await reservePixabaySlot()
  const u = new URL('https://pixabay.com/api/')
  u.searchParams.set('key', key)
  u.searchParams.set('q', params.q)
  u.searchParams.set('orientation', 'horizontal')
  u.searchParams.set('safesearch', 'true')
  u.searchParams.set('min_width', '1000')
  u.searchParams.set('per_page', '30')
  u.searchParams.set('order', 'popular')
  u.searchParams.set('page', String(params.page || 1))
  if (params.category) u.searchParams.set('category', params.category)
  if (params.imageType) u.searchParams.set('image_type', params.imageType)
  const res = await fetch(u.toString())
  const data = await readJson(res)
  if (!res.ok) {
    const msg = str((data as any)?.error) || `Pixabay error (${res.status})`
    throw new Error(msg)
  }
  const hits = Array.isArray((data as any)?.hits) ? (data as any).hits : []
  pixabaySearchCache.set(cacheKey, { at: Date.now(), hits })
  return hits
}

async function getUsedPixabayIds(): Promise<Set<string>> {
  const ids = new Set<string>()
  try {
    const rows = await sbGetRows('used_images', 'select=source,source_id&source=eq.pixabay&limit=2000')
    for (const r of rows) { const id = str(r?.source_id); if (id) ids.add(id) }
  } catch { /* table may be missing in older env */ }
  try {
    const posts = await sbGetRows('blog_posts', 'select=cover_source_id,image_credit,cover_image_url&order=created_at.desc&limit=500')
    for (const p of posts) {
      const sid = str(p?.cover_source_id); if (sid) ids.add(sid)
      const fromCredit = pixabayIdFromUrl(p?.image_credit)
      const fromUrl = pixabayIdFromUrl(p?.cover_image_url)
      if (fromCredit) ids.add(fromCredit)
      if (fromUrl) ids.add(fromUrl)
    }
  } catch { /* ignore */ }
  return ids
}

async function isPixabayIdUsed(id: string): Promise<boolean> {
  const clean = str(id)
  if (!clean) return false
  const used = await getUsedPixabayIds()
  return used.has(clean)
}

function makePixabayPick(hit: any, title: unknown, focus: unknown): PixabayPick | null {
  const id = Number(hit?.id || 0)
  const imageUrl = str(hit?.largeImageURL)
  const pageUrl = str(hit?.pageURL)
  if (!id || !imageUrl || !pageUrl) return null
  const { score, tags } = scorePixabayHit(hit, title, focus)
  return {
    id,
    imageUrl,
    pageUrl,
    user: str(hit?.user) || 'Pixabay',
    width: Number(hit?.imageWidth || 0),
    height: Number(hit?.imageHeight || 0),
    tags,
    score,
    previewURL: str(hit?.previewURL) || str(hit?.webformatURL) || imageUrl,
    webformatURL: str(hit?.webformatURL) || str(hit?.largeImageURL) || imageUrl,
    likes: Number(hit?.likes || 0),
    downloads: Number(hit?.downloads || 0),
  }
}

async function findBestPixabayImage(opts: {
  queries: string[]
  category: string
  title: string
  focusKeyword: string
  imageStyle: 'illustration' | 'photo' | 'any'
  allowPeople: boolean
  disallowIds?: Set<string>
  minScore?: number
  limit?: number
}): Promise<{ picks: PixabayPick[]; tried: string[]; note: string }> {
  const tried: string[] = []
  const disallow = opts.disallowIds || new Set<string>()
  const minScore = Number.isFinite(opts.minScore) ? Number(opts.minScore) : 3
  const maxPicks = Math.max(1, Math.min(12, opts.limit || 1))
  const found: PixabayPick[] = []
  const seenIds = new Set<number>()

  const c = str(opts.category).toLowerCase()
  const catA: string = 'computer'
  const catB: string = (c.includes('digital') || c.includes('marketing') || c.includes('seo')) ? 'business' : 'science'
  const catC: string = catB === 'business' ? 'science' : 'business'

  const style = opts.imageStyle || 'illustration'
  const preferredTypes: Array<string | undefined> = style === 'photo' ? ['photo'] : style === 'any' ? ['all'] : ['illustration', 'vector', 'all']
  const passes: Array<{ category?: string; imageType?: string; label: string }> = []
  const pushPass = (category: string | undefined, imageType: string | undefined, label: string) => {
    const key = `${category || 'none'}|${imageType || 'all'}|${label}`
    if (passes.some((p) => `${p.category || 'none'}|${p.imageType || 'all'}` === key)) return
    passes.push({ category, imageType, label })
  }
  // (a) no category first — topic relevance matters most
  for (const t of preferredTypes) pushPass(undefined, t, 'a')
  pushPass(undefined, 'all', 'a')
  // (b) category hints (secondary)
  for (const t of preferredTypes) pushPass(catA, t, 'b')
  for (const t of preferredTypes) pushPass(catB, t, 'b')
  for (const t of preferredTypes) pushPass(catC, t, 'b2')
  // (c) photo fallback
  pushPass(catA, 'photo', 'c')
  pushPass(catB, 'photo', 'c')
  pushPass(undefined, 'photo', 'c')

  const queries = opts.queries.length ? opts.queries : DEFAULT_IMAGE_QUERIES.slice(0, 4)
  const tiers = Array.from(new Set([Math.max(0, minScore), 2, 0]))
  for (const tier of tiers) {
    for (const q of queries) {
      for (const pass of passes) {
        const label = `q="${q}" cat=${pass.category || 'any'} type=${pass.imageType || 'all'}`
        if (!tried.includes(label)) tried.push(label)
        let hits: any[] = []
        try {
          hits = await pixabaySearch({ q, category: pass.category, imageType: pass.imageType })
        } catch {
          continue
        }
        for (const hit of hits) {
          const pick = makePixabayPick(hit, opts.title, opts.focusKeyword)
          if (!pick || seenIds.has(pick.id)) continue
          if (disallow.has(String(pick.id))) continue
          if (!opts.allowPeople && hasPeopleTag(pick.tags)) continue
          // Require at least one topic-keyword match on strict tiers
          const keywords = titleKeywords(opts.title, opts.focusKeyword)
          const hasKeyword = keywords.some((kw) => pick.tags.includes(kw) || pick.tags.some((t) => t.includes(kw) || kw.includes(t)))
          if (tier >= 2 && keywords.length > 0 && !hasKeyword) continue
          if (pick.score < tier) continue
          seenIds.add(pick.id)
          found.push(pick)
          if (found.length >= maxPicks) {
            found.sort((a, b) => b.score - a.score || b.downloads - a.downloads || b.likes - a.likes)
            return { picks: found, tried, note: `Found ${found.length} image candidate(s).` }
          }
        }
        if (tried.length >= 80) {
          found.sort((a, b) => b.score - a.score || b.downloads - a.downloads || b.likes - a.likes)
          return { picks: found, tried, note: found.length ? `Found ${found.length} image candidate(s).` : 'No good image found.' }
        }
      }
    }
    if (found.length) break
  }
  found.sort((a, b) => b.score - a.score || b.downloads - a.downloads || b.likes - a.likes)
  return { picks: found, tried, note: found.length ? `Found ${found.length} image candidate(s).` : 'No good image found.' }
}

function buildCoverAltText(title: unknown, focus: unknown, tags: string[], _fallback: unknown = ''): string {
  const topic = clamp(str(focus) || str(title), 80).toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim()
  // pick 1-2 descriptive tags that relate to the topic, not generic noise
  const topicWords = new Set(titleKeywords(title, focus))
  const descriptive = tags
    .map((t) => str(t).toLowerCase().replace(/[^a-z0-9\s]/g, '').trim())
    .filter((t) => t && !topicWords.has(t) && !['image', 'photo', 'picture', 'free', 'pixabay'].includes(t))
    .slice(0, 2)
  let alt = topic
  if (descriptive.length) alt = `${topic} ${descriptive.join(' ')}`
  // ensure it reads like an image alt, not a keyword dump
  if (countWords(alt) < 3) alt = `${topic || 'digital technology'} concept illustration`
  if (countWords(alt) > 14) alt = titleKeywords(title, focus).slice(0, 10).join(' ')
  alt = alt.replace(/\s+/g, ' ').trim()
  return clamp(alt, 125)
}

async function downloadImage(url: string): Promise<{ bytes: Uint8Array; contentType: string }> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Image download failed (${res.status})`)
  const ct = str(res.headers.get('content-type')).toLowerCase() || 'image/jpeg'
  const ab = await res.arrayBuffer()
  const bytes = new Uint8Array(ab)
  if (bytes.length < 1024) throw new Error('Downloaded image is too small.')
  if (bytes.length > 5 * 1024 * 1024) throw new Error('Downloaded image is too large.')
  return { bytes, contentType: ct.includes('png') ? 'image/png' : ct.includes('webp') ? 'image/webp' : 'image/jpeg' }
}

async function uploadCoverToStorage(slug: string, srcUrl: string, pixabayId: number | string): Promise<string> {
  const { bytes, contentType } = await downloadImage(srcUrl)
  const cleanSlug = seoSlug(slug) || `post-${Date.now().toString(36)}`
  const suffix = str(pixabayId) || Date.now().toString(36)
  const ext = contentType === 'image/png' ? 'png' : contentType === 'image/webp' ? 'webp' : 'jpg'
  const path = `blog/${cleanSlug}-${suffix}.${ext}`
  await sbUpload('portfolio', path, bytes, contentType || 'image/jpeg')
  return sbPublicUrl('portfolio', path)
}

function hashString(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) }
  return Math.abs(h >>> 0)
}

function wrapCoverTitle(title: string, maxChars = 26): string[] {
  const words = str(title).split(/\s+/).filter(Boolean)
  const lines: string[] = []
  let line = ''
  for (const w of words) {
    if (line && (line.length + 1 + w.length) > maxChars) { lines.push(line); line = w }
    else line = line ? `${line} ${w}` : w
  }
  if (line) lines.push(line)
  return lines.slice(0, 3)
}

function generateTopicCover(state: Json): { bytes: Uint8Array; path: string; sourceId: string } {
  const title = str(state.title) || 'Auto Blog'
  const category = str(state.category) || 'Technology'
  const focus = str(state.focus_keyword) || category
  const seed = hashString(`${title}|${category}|${focus}|${str(state.slug)}`)
  const hue = seed % 360
  const hue2 = (hue + 58) % 360
  const titleSvg = wrapCoverTitle(title).map((l, i) => `<text x="72" y="${300 + i * 62}" font-family="Arial,Helvetica,sans-serif" font-size="46" font-weight="700" fill="#ffffff">${escapeHtml(l)}</text>`).join('')
  const circles = Array.from({ length: 6 }, (_, i) => {
    const cx = 760 + ((seed >> (i * 3)) % 340)
    const cy = 110 + ((seed >> (i * 4)) % 420)
    const r = 40 + ((seed >> (i * 2)) % 90)
    return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="hsla(${hue2 + i * 15},85%,65%,0.22)" stroke="hsla(${hue2},90%,80%,0.45)" stroke-width="2"/>`
  }).join('')
  const badgeWidth = Math.min(520, category.length * 14 + 60)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="hsl(${hue},65%,22%)"/><stop offset="100%" stop-color="hsl(${hue2},70%,38%)"/></linearGradient></defs><rect width="1200" height="630" fill="url(#g)"/>${circles}<rect x="72" y="72" width="${badgeWidth}" height="44" rx="22" fill="rgba(255,255,255,0.16)"/><text x="96" y="102" font-family="Arial,Helvetica,sans-serif" font-size="22" font-weight="600" fill="#ffffff">${escapeHtml(clamp(category.toUpperCase(), 36))}</text>${titleSvg}<text x="72" y="560" font-family="Arial,Helvetica,sans-serif" font-size="20" fill="rgba(255,255,255,0.82)">Sachin Moun · ${escapeHtml(clamp(focus, 45))}</text></svg>`
  const path = `blog/${seoSlug(str(state.slug) || title) || 'post'}-${seed.toString(36)}.svg`
  return { bytes: new TextEncoder().encode(svg), path, sourceId: `svg-${seed.toString(36)}` }
}

async function recordUsedImage(pick: PixabayPick, postId: string | null, storagePath: string): Promise<void> {
  try {
    await sbFetch('/rest/v1/used_images', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: JSON.stringify({
        source: 'pixabay',
        source_id: String(pick.id),
        page_url: pick.pageUrl,
        author: pick.user,
        post_id: postId,
        storage_path: storagePath,
        used_at: nowIso(),
      }),
    })
  } catch { /* non-fatal */ }
}

function storagePathFromPublicUrl(url: string): string {
  const m = str(url).match(/\/storage\/v1\/object\/public\/portfolio\/(.+)$/)
  if (!m) return ''
  try { return decodeURIComponent(m[1]) } catch { return m[1] }
}

// ---------- content generation (step machine) ----------
function systemPrompt(language: string, extra: string | null): string {
  const base = [
    `You are an SEO blog writer for Sachin Moun's blog.`,
    `Write in ${language || 'English'}, simple and honest, for beginners.`,
    'Rules:',
    '- Use ONLY the provided research items and widely known general knowledge.',
    '- Never invent statistics, versions, dates, prices, quotes, or links.',
    '- Never copy sentences from sources; rewrite in your own words.',
    '- NEVER write first-person experience claims like "I tested", "in my class", "I tried".',
    '- Do not promise guaranteed results. No legal/medical/financial advice.',
    '- Use Markdown. No H1. Use H2 and H3. Short paragraphs and bullet lists.',
    '- Return ONLY valid JSON when asked for JSON. No markdown fences.',
  ]
  if (str(extra)) base.push(`Extra instructions (follow if safe): ${str(extra).slice(0, 500)}`)
  return base.join('\n')
}

function cleanSources(items: unknown): SerpItem[] {
  if (!Array.isArray(items)) return []
  const out: SerpItem[] = []
  const seen = new Set<string>()
  for (const it of items) {
    const link = str((it as any)?.link)
    if (!/^https?:\/\//i.test(link) || seen.has(link)) continue
    seen.add(link)
    out.push({
      title: clamp((it as any)?.title, 180),
      snippet: clamp((it as any)?.snippet, 400),
      source: clamp((it as any)?.source, 120),
      link,
      date: clamp((it as any)?.date, 60),
    })
    if (out.length >= 5) break
  }
  return out
}

function topicPrompt(category: string, language: string, research: SerpItem[], recent: string[], extra: string | null): string {
  const researchBlock = research.length
    ? research.map((r, i) => `${i + 1}. ${r.title} | ${r.source} | ${r.date}\n${r.snippet}\n${r.link}`).join('\n\n')
    : '(no live research; pick an evergreen beginner topic in this category)'
  const recentBlock = recent.slice(0, 100).map((t) => `- ${t}`).join('\n')
  return [
    `Pick ONE specific, beginner-friendly blog topic for category: ${category}.`,
    `Language: ${language || 'English'}.`,
    'Avoid duplicating or being too similar to these existing titles:',
    recentBlock || '(none)',
    '',
    'Research items (only use these as sources; you may ignore irrelevant ones):',
    researchBlock,
    '',
    'Return JSON with this exact shape:',
    '{"title":"40-65 char SEO title","focus_keyword":"2-5 words","target_reader":"who this is for","image_query":"2-4 English words for stock photo","image_queries":["topic specific visual","related concept visual","broader category visual","simple broad visual"],"research_used":[{"title":"...","snippet":"...","source":"...","link":"...","date":"..."}]}',
    'Rules: title 40-65 chars. image_query and image_queries must describe a VISUAL that matches this exact topic (not generic). Use concrete stock-photo friendly terms like "chatbot laptop", "social media phone", "seo analytics dashboard", "email marketing computer". Avoid abstract-only terms. Never include people words (woman, man, girl, face, portrait, model). research_used must be a subset of the provided research items (empty array if none used). No extra keys.',
    extra ? `Extra instructions: ${str(extra).slice(0, 300)}` : '',
  ].filter(Boolean).join('\n')
}

function outlinePrompt(state: Json): string {
  const research = cleanSources(state.research_items)
  const rb = research.length ? research.map((r, i) => `${i + 1}. ${r.title} - ${r.snippet} (${r.source}) ${r.link}`).join('\n') : '(no live research; use general knowledge)'
  return [
    `Create an outline for this blog post.`,
    `Title: ${str(state.title)}`,
    `Focus keyword: ${str(state.focus_keyword)}`,
    `Target reader: ${str(state.target_reader)}`,
    `Language: ${str(state.language) || 'English'}`,
    'Research:',
    rb,
    '',
    'Return JSON:',
    '{"h2":["...","...","...","...","..."],"intro_hook":"one sentence hook","conclusion_angle":"one sentence angle"}',
    'Rules: 5-7 H2 items. Practical, beginner-friendly. No H1. No links. No invented facts.',
  ].join('\n')
}

function sectionPrompt(state: Json, section: { kind: string; h2?: string; index?: number; total?: number }): string {
  const research = cleanSources(state.research_items)
  const rb = research.length ? research.map((r) => `- ${r.title}: ${r.snippet}`).join('\n') : '(no live research; use general knowledge only)'
  const prev = str(state.draft_so_far)
  const prevTail = prev.length > 1200 ? prev.slice(-1200) : prev
  const common = [
    `Title: ${str(state.title)}`,
    `Focus keyword: ${str(state.focus_keyword)}`,
    `Target reader: ${str(state.target_reader)}`,
    `Language: ${str(state.language) || 'English'}`,
    `Research notes (do not copy; do not invent facts):`,
    rb,
    prevTail ? `\nAlready written (continue, do not repeat):\n${prevTail}` : '',
  ].join('\n')

  if (section.kind === 'intro') {
    return `${common}\n\nWrite the INTRO section in Markdown (no H1). 80-140 words. Include the focus keyword naturally in the first 2-3 lines. Be clear and useful for beginners. Return JSON: {"markdown":"..."}`
  }
  if (section.kind === 'conclusion') {
    return `${common}\n\nWrite the CONCLUSION section in Markdown with H2 heading "## Conclusion" (or a natural equivalent in ${str(state.language) || 'English'}). 80-140 words. End with this exact final line: [Contact me](/#contact)\nReturn JSON: {"markdown":"..."}`
  }
  // h2 section
  return `${common}\n\nWrite section ${Number(section.index) + 1} of ${section.total} as Markdown starting with this exact H2 heading: ## ${str(section.h2)}\n120-180 words. Simple, practical, beginner-friendly. Use bullets if helpful. No links. No invented stats/dates/prices/quotes. Return JSON: {"markdown":"..."}`
}

function seoPrompt(state: Json, fullMarkdown: string): string {
  const research = cleanSources(state.research_items)
  const rb = research.length ? research.map((r) => `- ${r.title} (${r.source}) ${r.link}`).join('\n') : '(no research links)'
  return [
    'Create SEO fields for this blog post.',
    `Title: ${str(state.title)}`,
    `Focus keyword: ${str(state.focus_keyword)}`,
    `Language: ${str(state.language) || 'English'}`,
    `Research links available:\n${rb}`,
    '',
    'Article (for context):',
    fullMarkdown.slice(0, 6000),
    '',
    'Return JSON with this exact shape:',
    '{"slug":"3-6-words","meta_title":"max 60 chars, format: Title | Sachin Moun","meta_description":"140-160 chars","excerpt":"max 200 chars","tags":["lowercase","tags"],"category":"one category name","cover_alt":"describe the image for this topic in 6-12 plain words","faq":[{"q":"...","a":"..."},{"q":"...","a":"..."},{"q":"...","a":"..."}],"facts":["fact 1","fact 2"]}',
    `Rules: 3-6 lowercase tags. slug 3-6 words. cover_alt must clearly describe a cover image that matches the topic "${str(state.focus_keyword) || str(state.title)}" (example style: "chatbot conversation on laptop screen", not generic "ai technology"). FAQ 3-5 items with short honest answers. facts = list any numbers/names/dates mentioned (empty array if none). No invented facts.`,
  ].join('\n')
}

// ---------- step implementations ----------
type StepResult = { state: Json; step: string; message: string; status?: string; extra?: Json; done?: boolean }

async function stepTopic(run: RunRow, settings: Settings): Promise<StepResult> {
  const state0 = (run.state || {}) as Json
  const slotId = str((run as any).slot_id || state0.slot_id)
  let slot: SlotRow | null = null
  if (slotId) slot = await getSlot(slotId)
  const cats = settings.categories.length ? settings.categories : DEFAULT_CATEGORIES
  const idx = Math.abs(asInt(settings.last_category_index, 0)) % cats.length
  const category = str(slot?.category) || str(state0.category) || cats[idx]
  const nextIndex = (idx + 1) % cats.length

  const mKey = monthKey(new Date())
  let serpMonth = settings.serp_month || mKey
  let serpUsed = settings.serp_used || 0
  if (serpMonth !== mKey) { serpMonth = mKey; serpUsed = 0 }

  await patchSettingsStrict({ last_category_index: nextIndex, serp_month: serpMonth, serp_used: serpUsed })

  const state: Json = {
    ...state0,
    category,
    category_index: idx,
    language: settings.language || 'English',
    serp_month: serpMonth,
    serp_used_before: serpUsed,
    serp_done: false,
    serp_calls: 0,
    research_items: [],
    research_note: '',
    draft_so_far: '',
    sections: [],
    section_index: 0,
    slot_id: slotId || str(state0.slot_id) || null,
    slot_target: normalizeTarget(slot?.target || state0.slot_target || 'portfolio'),
    slot_scheduled_at: str(slot?.scheduled_at || state0.slot_scheduled_at) || null,
    custom_topic: str(slot?.custom_topic || state0.custom_topic) || '',
  }

  if (slotId) await patchSlotStrict(slotId, { status: 'preparing', run_id: run.id, message: 'Preparing content...' })

  const customTopic = str(state.custom_topic)
  let title = ''
  let focus = ''
  let targetReader = 'Beginners'
  let imageQuery = ''
  let finalImageQueries: string[] = []
  if (customTopic) {
    title = clamp(customTopic, 90)
    focus = clamp(title.split(' ').slice(0, 5).join(' '), 80)
    imageQuery = category.split(/\s+/).slice(0, 2).join(' ')
    finalImageQueries = buildImageQueries({ ...state, title, focus_keyword: focus, category, image_query: imageQuery })
  } else {
    const recent = await recentTitles(100)
    const prompt = topicPrompt(category, str(state.language) || settings.language, [], recent, settings.extra_instructions)
    const raw = await callAI(systemPrompt(str(state.language) || settings.language, settings.extra_instructions), prompt, true)
    const data = parseJsonText(raw)
    title = clamp(data.title, 90)
    if (!title || title.length < 20) throw new Error('AI did not return a valid topic title.')
    focus = clamp(data.focus_keyword, 80) || clamp(title.split(' ').slice(0, 4).join(' '), 80)
    targetReader = clamp(data.target_reader, 120) || 'Beginners'
    imageQuery = clamp(data.image_query, 60).split(/\s+/).slice(0, 3).join(' ') || category.split(/\s+/).slice(0, 2).join(' ')
    const imageQueries = cleanImageQueries((data as any).image_queries)
    finalImageQueries = imageQueries.length ? imageQueries : buildImageQueries({ ...state, title, focus_keyword: focus, category, image_query: imageQuery })
  }

  const nextState: Json = {
    ...state,
    title,
    focus_keyword: focus,
    target_reader: targetReader,
    image_query: imageQuery,
    image_queries: finalImageQueries,
  }
  return { state: nextState, step: 'research', status: 'running', message: `Topic selected: ${title}. Starting research...`, extra: { topic: title } }
}

async function stepResearch(run: RunRow, settings: Settings): Promise<StepResult> {
  const state = (run.state || {}) as Json
  const category = str(state.category) || (settings.categories[0] || DEFAULT_CATEGORIES[0])
  const title = str(state.title) || str(run.topic) || category

  const mKey = monthKey(new Date())
  let serpMonth = str(state.serp_month) || settings.serp_month || mKey
  let serpUsed = asInt(state.serp_used_before, settings.serp_used || 0)
  if (serpMonth !== mKey) { serpMonth = mKey; serpUsed = 0 }

  let research: SerpItem[] = []
  let serpCalls = 0
  let serpNote = 'Research skipped (disabled or limit reached).'
  let newSerpUsed = serpUsed

  if (!state.serp_done) {
    await patchRunStrict(run.id, { state: { ...state, serp_done: true } })
    const canSerp = settings.use_serpapi && !!Deno.env.get('SERPAPI_KEY') && (serpUsed + 1) <= SERP_MONTHLY_LIMIT
    if (canSerp) {
      const r = await serpSearch(`${title} ${category} beginner tips`)
      research = r.items
      serpCalls = r.used
      serpNote = r.note
      if (serpCalls > 0) {
        newSerpUsed = serpUsed + serpCalls
        await patchSettingsStrict({ serp_month: serpMonth, serp_used: newSerpUsed })
      }
    } else if (!settings.use_serpapi) {
      serpNote = 'SerpApi disabled in settings. Continuing without research.'
    } else if (!Deno.env.get('SERPAPI_KEY')) {
      serpNote = 'SERPAPI_KEY missing. Continuing without research.'
    } else {
      serpNote = `SerpApi monthly limit reached (${SERP_MONTHLY_LIMIT}). Continuing without research.`
    }
  } else {
    serpNote = str(state.serp_note) || 'Research already attempted for this run; continuing without another SerpApi call.'
  }

  const nextState: Json = {
    ...state,
    research_items: research,
    research_note: serpNote,
    serp_done: true,
    serp_calls: serpCalls,
    serp_used_after: newSerpUsed,
  }
  return { state: nextState, step: 'outline', status: 'running', message: `Research done: ${serpNote}`, extra: { serp_used: serpCalls > 0 } }
}

async function stepOutline(run: RunRow, settings: Settings): Promise<Json> {
  const state = (run.state || {}) as Json
  const prompt = outlinePrompt(state)
  const raw = await callAI(systemPrompt(str(state.language) || settings.language, settings.extra_instructions), prompt, true)
  const data = parseJsonText(raw)
  const h2 = Array.isArray(data.h2) ? data.h2.map((x: unknown) => clamp(x, 120)).filter(Boolean).slice(0, 7) : []
  const finalH2 = h2.length >= 3 ? h2 : [`What is ${str(state.focus_keyword) || 'this topic'}`, `Why it matters`, `How to get started`, `Common mistakes to avoid`, `Tips for beginners`]
  const sections: Array<{ kind: string; h2?: string }> = [{ kind: 'intro' }, ...finalH2.map((x) => ({ kind: 'h2', h2: x })), { kind: 'conclusion' }]
  const nextState = { ...state, outline: finalH2, sections, section_index: 0, draft_so_far: '' }
  return { state: nextState, step: 'sections', status: 'running', message: `Outline ready (${finalH2.length} sections).` }
}

async function stepSections(run: RunRow, settings: Settings): Promise<StepResult> {
  const state = (run.state || {}) as Json
  const sections = Array.isArray(state.sections) ? state.sections as any[] : []
  const idx = asInt(state.section_index, 0)
  if (!sections.length) throw new Error('Missing outline sections.')
  if (idx >= sections.length) {
    return { state, step: 'seo_fields', status: 'running', message: 'All sections written.' }
  }
  const sec = sections[idx] || {}
  const prompt = sectionPrompt(state, { kind: str(sec.kind) || 'h2', h2: str(sec.h2), index: idx, total: sections.length })
  const raw = await callAI(systemPrompt(str(state.language) || settings.language, settings.extra_instructions), prompt, true)
  const data = parseJsonText(raw)
  let md = str(data.markdown).trim()
  if (!md) throw new Error('AI returned empty section.')
  // strip accidental H1
  md = md.replace(/^#\s+.*$/m, '').trim()
  // ensure H2 heading for h2 sections
  if (sec.kind === 'h2') {
    const want = `## ${str(sec.h2)}`
    if (!/^##\s+/m.test(md)) md = `${want}\n\n${md}`
  }
  if (sec.kind === 'intro') {
    md = md.replace(/^##\s+.*$/m, '').trim() // intro should not start with H2
  }
  if (sec.kind === 'conclusion') {
    if (!/^##\s+/m.test(md)) md = `## Conclusion\n\n${md}`
    if (!md.includes('/#contact')) md = md.trimEnd() + '\n\n[Contact me](/#contact)'
  }

  const prev = str(state.draft_so_far)
  const combined = prev ? `${prev}\n\n${md.trim()}` : md.trim()
  const nextIndex = idx + 1
  const nextState = { ...state, draft_so_far: combined, section_index: nextIndex }
  const nextStep = nextIndex >= sections.length ? 'seo_fields' : 'sections'
  return { state: nextState, step: nextStep, status: 'running', message: `Section ${nextIndex}/${sections.length} done.` }
}

function buildSourcesMarkdown(state: Json): string {
  const research = cleanSources(state.research_items)
  const lines: string[] = []
  lines.push('## Sources')
  if (research.length) {
    for (const r of research) {
      const label = r.title || r.source || r.link
      lines.push(`- [${label.replace(/\[/g, '(').replace(/\]/g, ')')}](${r.link})${r.source ? ` (${r.source})` : ''}`)
    }
  } else {
    lines.push('- No live web sources used for this post. It is based on general, widely known information.')
  }
  return lines.join('\n')
}

function buildCoverCreditMarkdown(state: Json): string | null {
  const credit = (state.image_credit as Json | null) || null
  const user = str(credit?.user)
  const page = str(credit?.pageUrl)
  if (!user || !page) return null
  return `Cover image: photo by [${user}](${page}) on [Pixabay](https://pixabay.com/)`
}

function addInternalPortfolioLinks(md: string): string {
  let out = str(md).trim()
  const base = siteUrl().replace(/\/+$/, '')
  const workLink = `[selected work in my portfolio](${base}/#work)`
  const serviceLink = `[AI and automation services](${base}/#services)`
  const workSentence = `If you want to see these ideas in real builds, browse ${workLink}.`
  const serviceSentence = `For hands-on help applying this step by step, explore my ${serviceLink}.`
  if (!out.includes(`${base}/#work`)) {
    const placed = out.replace(/(^##\s+[^\n]+\n)([\s\S]*?\n\n)/m, (_m, h: string, body: string) => `${h}${body}${workSentence}\n\n`)
    out = placed !== out ? placed : `${workSentence}\n\n${out}`
  }
  if (!out.includes(`${base}/#services`)) {
    if (/^##\s+Sources\b/im.test(out)) out = out.replace(/^##\s+Sources\b/im, `${serviceSentence}\n\n## Sources`)
    else out = `${out}\n\n${serviceSentence}`
  }
  return out.replace(/\n{3,}/g, '\n\n').trim()
}

async function stepSeoFields(run: RunRow, settings: Settings): Promise<StepResult> {
  const state = (run.state || {}) as Json
  let draft = str(state.draft_so_far).trim()
  if (!draft) throw new Error('Draft is empty before SEO step.')
  // make sure conclusion has contact line
  if (!draft.includes('/#contact')) {
    draft = draft.trimEnd() + '\n\n[Contact me](/#contact)'
  }
  // attach sources/credit (will be finalized after image step too, but safe to keep)
  const sourcesMd = buildSourcesMarkdown(state)
  if (!/##\s+Sources\b/i.test(draft)) {
    draft = `${draft.trim()}\n\n${sourcesMd}`
  }
  const credit = buildCoverCreditMarkdown(state)
  if (credit && !/Cover image:/i.test(draft)) {
    draft = `${draft.trim()}\n\n${credit}`
  }
  state.draft_so_far = draft

  const prompt = seoPrompt(state, draft)
  const raw = await callAI(systemPrompt(str(state.language) || settings.language, settings.extra_instructions), prompt, true)
  const data = parseJsonText(raw)

  const metaTitleRaw = clamp(data.meta_title, 80) || clamp(state.title, 60)
  const metaTitle = metaTitleRaw.includes('Sachin Moun') ? metaTitleRaw.slice(0, 60).trim() : `${clamp(metaTitleRaw, 60 - ' | Sachin Moun'.length)} | Sachin Moun`.slice(0, 70)
  let metaDesc = clamp(data.meta_description, 170)
  if (metaDesc.length < 140) {
    const extra = ` Learn ${str(state.focus_keyword) || 'this topic'} in simple steps.`
    metaDesc = clamp(metaDesc + extra, 160)
  }
  if (metaDesc.length > 160) metaDesc = metaDesc.slice(0, 160).trim()
  const excerpt = clamp(data.excerpt, 200) || clamp(metaDesc, 200)
  const slug = await ensureUniqueSlug(str(data.slug) || str(state.title))
  const tags = cleanTags(data.tags)
  const category = normalizeCategory(data.category || state.category, settings.categories.length ? settings.categories : DEFAULT_CATEGORIES)
  const coverAlt = buildCoverAltText(state.title, state.focus_keyword, [], clamp(data.cover_alt, 125) || `${str(state.title)} cover image`)
  const faq = cleanFaq(data.faq)
  const facts = Array.isArray(data.facts) ? data.facts.map((f: unknown) => clamp(f, 240)).filter(Boolean).slice(0, 30) : []

  const nextState = {
    ...state,
    draft_so_far: draft,
    slug,
    meta_title: metaTitle,
    meta_description: metaDesc,
    excerpt,
    tags: tags.length ? tags : [str(state.focus_keyword).toLowerCase()].filter(Boolean).slice(0, 3),
    category,
    cover_alt: coverAlt,
    faq: faq.length ? faq : defaultFaq(str(state.title), str(state.focus_keyword)),
    facts,
  }
  return { state: nextState, step: 'image', status: 'running', message: 'SEO fields ready.' }
}

function defaultFaq(title: string, keyword: string): Array<{ q: string; a: string }> {
  const k = keyword || title || 'this topic'
  return [
    { q: `What is ${k}?`, a: `${k} is explained in simple terms in this post so beginners can understand it clearly.` },
    { q: `Who should read this guide?`, a: `This guide is for beginners who want a simple, practical overview of ${k}.` },
    { q: `How do I get started?`, a: `Start with the basics, follow the steps in this article, and keep your approach simple and consistent.` },
  ]
}

async function stepImage(run: RunRow, settings: Settings): Promise<StepResult> {
  const state = (run.state || {}) as Json
  const queries = buildImageQueries(state)
  const usedIds = await getUsedPixabayIds()
  let image: PixabayPick | null = null
  let note = ''
  let tried: string[] = []
  try {
    const r = await findBestPixabayImage({
      queries,
      category: str(state.category),
      title: str(state.title),
      focusKeyword: str(state.focus_keyword),
      imageStyle: settings.image_style || 'illustration',
      allowPeople: !!settings.allow_people,
      disallowIds: usedIds,
      minScore: 3,
      limit: 1,
    })
    image = r.picks[0] || null
    tried = r.tried
    note = image ? `Image selected (score ${image.score}) for "${queries[0] || 'query'}".` : 'No unused Pixabay match; using topic cover.'
  } catch (err) {
    note = `Pixabay lookup failed (${err instanceof Error ? err.message : 'error'}); using topic cover.`
  }

  let coverUrl: string | null = null
  let imageCredit: { user: string; pageUrl: string } | null = null
  let coverSourceId: string | null = null
  let coverAlt = buildCoverAltText(state.title, state.focus_keyword, [], state.cover_alt)
  if (image) {
    try {
      coverUrl = await uploadCoverToStorage(str(state.slug) || str(state.title) || 'post', image.imageUrl, image.id)
      imageCredit = { user: image.user, pageUrl: image.pageUrl }
      coverSourceId = String(image.id)
      coverAlt = buildCoverAltText(state.title, state.focus_keyword, image.tags, state.cover_alt)
      note = `Image uploaded to Storage (${image.user}, #${image.id}).`
    } catch (err) {
      note = `Pixabay upload failed (${err instanceof Error ? err.message : 'error'}); using direct photo URL.`
      coverUrl = image.imageUrl
      imageCredit = { user: image.user, pageUrl: image.pageUrl }
      coverSourceId = String(image.id)
      coverAlt = buildCoverAltText(state.title, state.focus_keyword, image.tags, state.cover_alt)
    }
  }
  if (!coverUrl) {
    const generated = generateTopicCover(state)
    try {
      await sbUpload('portfolio', generated.path, generated.bytes, 'image/svg+xml')
      coverUrl = sbPublicUrl('portfolio', generated.path)
      coverSourceId = generated.sourceId
      note = `Topic-specific cover generated for "${str(state.title) || 'post'}".`
    } catch (err) {
      note = `Cover upload failed: ${err instanceof Error ? err.message : 'error'}`
    }
  }

  let draft = str(state.draft_so_far)
  draft = draft.replace(/\n?Cover image:.*$/im, '').trim()
  const creditLine = imageCredit ? `Cover image: photo by [${imageCredit.user}](${imageCredit.pageUrl}) on [Pixabay](https://pixabay.com/)` : ''
  if (creditLine) draft = `${draft}\n\n${creditLine}`
  if (!/##\s+Sources\b/i.test(draft)) {
    draft = `${draft}\n\n${buildSourcesMarkdown(state)}`
    if (creditLine) draft = `${draft}\n\n${creditLine}`
  }

  const nextState = {
    ...state,
    draft_so_far: draft,
    cover_image_url: coverUrl,
    cover_source_id: coverSourceId,
    image_credit: imageCredit,
    image_note: note,
    image_queries_tried: tried.slice(0, 30),
    image_queries: queries,
    cover_alt: coverAlt,
    image_missing: !coverUrl,
  }
  return {
    state: nextState,
    step: 'save',
    status: 'running',
    message: note,
    extra: { image_credit: imageCredit ? `${imageCredit.user} (${imageCredit.pageUrl})` : null },
  }
}

function contentChecks(state: Json): { ok: boolean; reasons: string[] } {
  const reasons: string[] = []
  const md = str(state.draft_so_far)
  const words = countWords(md)
  const h2Count = (md.match(/^##\s+/gm) || []).length
  if (words < 700) reasons.push(`too short (${words} words)`)
  if (h2Count < 3) reasons.push(`only ${h2Count} H2 headings`)
  if (!str(state.cover_image_url)) reasons.push('missing cover image')
  if (!str(state.slug)) reasons.push('missing slug')
  if (!str(state.title)) reasons.push('missing title')
  return { ok: reasons.length === 0, reasons }
}

async function stepSave(run: RunRow, settings: Settings): Promise<StepResult> {
  const state = (run.state || {}) as Json
  const title = str(state.title)
  const slug = await ensureUniqueSlug(str(state.slug) || title)
  state.slug = slug

  // final markdown/html
  let md = str(state.draft_so_far).trim()
  // ensure sources and contact
  if (!/##\s+Sources\b/i.test(md)) md = `${md}\n\n${buildSourcesMarkdown(state)}`
  const credit = (state.image_credit as Json | null)
  if (credit?.user && credit?.pageUrl && !/Cover image:/i.test(md)) {
    md = `${md}\n\nCover image: photo by [${str(credit.user)}](${str(credit.pageUrl)}) on [Pixabay](https://pixabay.com/)`
  }
  if (!md.includes('/#contact')) md = md + '\n\n[Contact me](/#contact)'
  md = addInternalPortfolioLinks(md)

  const slotId = str((run as any).slot_id || (state as any).slot_id)
  const slotTarget = normalizeTarget((state as any).slot_target || 'portfolio')
  const slotScheduledAt = str((state as any).slot_scheduled_at) || null
  const isSlotRun = !!slotId

  if (slotId) {
    const existingSlot = await getSlot(slotId)
    if (existingSlot?.post_id) {
      const existingPost = await sbGetSingle('blog_posts', `select=id,status,slug,title&id=eq.${encodeURIComponent(str(existingSlot.post_id))}`)
      if (existingPost) {
        return {
          state,
          step: 'save',
          status: str(existingSlot.status) === 'ready' ? 'done' : 'needs_approval',
          message: 'Post already exists for this slot.',
          done: true,
          extra: { post_id: existingSlot.post_id },
        }
      }
    }
  }

  // one final duplicate guard
  if (await hasDuplicateTitle(title)) {
    const msg = `Duplicate title detected: ${title}`
    if (slotId) await patchSlotStrict(slotId, { status: 'failed', run_id: run.id, message: msg })
    return { state, step: 'save', status: 'failed', message: msg, done: true }
  }

  const checks = contentChecks({ ...state, draft_so_far: md })
  const imageMissing = !str(state.cover_image_url)
  const triedQueries = Array.isArray(state.image_queries_tried) ? (state.image_queries_tried as unknown[]).map((x) => str(x)).filter(Boolean).slice(0, 30) : []
  let status: 'draft' | 'published' | 'scheduled' = 'draft'
  let runStatus: 'needs_approval' | 'done' | 'failed' = 'needs_approval'
  let slotStatus: string = 'needs_approval'
  let message = ''
  let publishedAt: string | null = null

  if (isSlotRun) {
    if (imageMissing) {
      status = 'draft'; runStatus = 'failed'; slotStatus = 'failed'
      message = `no good image found. Queries tried: ${triedQueries.join(' | ') || 'none'}`
    } else if (settings.mode === 'auto' && checks.ok) {
      status = 'scheduled'; runStatus = 'done'; slotStatus = 'ready'
      publishedAt = slotScheduledAt || nowIso()
      message = `Scheduled for ${publishedAt} (IST slot).`
    } else if (settings.mode === 'auto' && !checks.ok) {
      status = 'draft'; runStatus = 'failed'; slotStatus = 'failed'
      message = `Auto checks failed: ${checks.reasons.join(', ')}`
    } else {
      status = 'draft'; runStatus = 'needs_approval'; slotStatus = 'needs_approval'
      message = 'Draft ready for review. Approve to schedule.'
    }
  } else {
    if (imageMissing) {
      status = 'draft'; runStatus = 'needs_approval'
      message = `no good image found. Queries tried: ${triedQueries.join(' | ') || 'none'}`
    } else if (settings.mode === 'auto' && checks.ok) {
      status = 'published'; runStatus = 'done'
      publishedAt = nowIso()
      message = 'Auto-published (passed checks).'
    } else if (settings.mode === 'auto' && !checks.ok) {
      status = 'draft'; runStatus = 'needs_approval'
      message = `Kept as draft (auto checks failed: ${checks.reasons.join(', ')}).`
    } else {
      status = 'draft'; runStatus = 'needs_approval'
      message = 'Draft ready for review.'
    }
  }

  const now = nowIso()
  const words = countWords(md)
  const readingTime = Math.max(1, Math.round(words / 200))
  const faq = cleanFaq(state.faq)
  const tags = cleanTags(state.tags)
  const sources = cleanSources(state.research_items)
  const coverUrl = str(state.cover_image_url) || null
  const imageCreditText = credit?.user && credit?.pageUrl ? `Photo by ${str(credit.user)} on Pixabay (${str(credit.pageUrl)})` : null
  const coverSourceId = str((state as any).cover_source_id) || null

  const payload: Json = {
    title,
    slug,
    excerpt: clamp(state.excerpt, 200) || clamp(str(state.meta_description), 200),
    content: md,
    content_html: mdToHtml(md),
    cover_image_url: coverUrl,
    cover_alt: clamp(state.cover_alt, 160) || clamp(`${title} cover image`, 120),
    cover_source_id: coverSourceId,
    category: str(state.category) || (settings.categories[0] || 'Digital marketing'),
    tags,
    status,
    published_at: publishedAt || (status === 'published' ? now : null),
    seo_title: clamp(state.meta_title, 70) || `${clamp(title, 45)} | Sachin Moun`,
    seo_description: clamp(state.meta_description, 160),
    faq,
    author: 'Sachin Moun',
    reading_time: readingTime,
    focus_keyword: str(state.focus_keyword) || title,
    target_reader: str(state.target_reader) || 'Beginners',
    language: str(state.language) || 'English',
    facts: (Array.isArray(state.facts) ? state.facts : []).map((f: unknown) => ({ text: clamp(f, 240) })).filter((x: any) => x.text),
    facts_checked: false,
    noindex: status !== 'published',
    auto_generated: true,
    sources,
    image_credit: imageCreditText,
    post_to_blogger: !!settings.blogger_enabled || (isSlotRun && (slotTarget === 'blogger' || slotTarget === 'both')),
    blogger_mode: settings.blogger_mode || 'teaser',
    blogger_draft: settings.blogger_draft !== false,
    publish_target: isSlotRun ? slotTarget : 'portfolio',
    updated_at: now,
  }

  const post = await sbInsert('blog_posts', payload)
  if (!post || !str(post.id)) throw new Error('Database insert affected 0 row(s) in blog_posts; expected exactly 1.')

  if (coverSourceId && coverUrl) {
    await recordUsedImage(
      { id: Number(coverSourceId), imageUrl: coverUrl, pageUrl: str((credit as any)?.pageUrl), user: str((credit as any)?.user) || 'Pixabay', width: 0, height: 0, tags: [], score: 0, previewURL: '', webformatURL: '', likes: 0, downloads: 0 },
      str((post as any)?.id) || null,
      storagePathFromPublicUrl(coverUrl),
    )
  }

  if (slotId) {
    await patchSlotStrict(slotId, { status: slotStatus, run_id: run.id, post_id: str((post as any)?.id) || null, message })
  }

  return {
    state: { ...state, saved_post_id: post?.id || null, saved_status: status, content_checks: checks, image_queries_tried: triedQueries, slot_id: slotId || null, slot_target: slotTarget },
    step: 'save',
    status: runStatus,
    message,
    done: true,
    extra: { post_id: str(post?.id) || null, image_credit: imageCreditText },
  }
}

// ---------- dispatcher ----------
async function runStep(run: RunRow, settings: Settings): Promise<StepResult> {
  const step = normalizeStep(run.step)
  if (step === 'topic') return stepTopic(run, settings)
  if (step === 'research') return stepResearch(run, settings)
  if (step === 'outline') return stepOutline(run, settings)
  if (step === 'sections') return stepSections(run, settings)
  if (step === 'seo_fields') return stepSeoFields(run, settings)
  if (step === 'image') return stepImage(run, settings)
  if (step === 'save') return stepSave(run, settings)
  throw new Error(`Unknown step "${str(run.step)}" in run state.`)
}

async function processRun(run: RunRow, settings: Settings): Promise<Json> {
  const stepBefore = normalizeStep(run.step)
  const slotId = str((run as any)?.slot_id || (run.state as Json)?.slot_id)
  try {
    const current = await getRun(run.id)
    if (!current) {
      const msg = `Run ${run.id} not found.`
      return { ok: false, done: true, reason: 'db_error', message: msg, error: msg, step_before: stepBefore, step_after: stepBefore, run_id: run.id, slot_id: slotId || null }
    }
    const currentStep = normalizeStep(current.step)
    const state = (current.state || {}) as Json
    const rawAttempts = state.attempts && typeof state.attempts === 'object' ? state.attempts as Record<string, unknown> : {}
    const attempts: Record<string, number> = {}
    for (const [k, v] of Object.entries(rawAttempts)) {
      const n = Number(v)
      if (Number.isFinite(n)) attempts[k] = n
    }
    const attemptKey = attemptKeyFor(currentStep, state)
    const attempt = Number(attempts[attemptKey] || 0) + 1

    const failStuck = async (lastError: string, stateOverride?: Json): Promise<Json> => {
      const msg = `Stopped: ${currentStep} did not finish. Last error: ${lastError}`.slice(0, 900)
      await patchRunStrict(current.id, {
        status: 'failed',
        step: currentStep,
        retries: attempt,
        finished_at: nowIso(),
        message: msg,
        state: { ...(stateOverride || state), last_error: lastError },
      })
      if (slotId) await patchSlotStrict(slotId, { status: 'planned', run_id: null, message: 'Reset to planned after stuck step.' })
      return {
        ok: false,
        done: true,
        reason: `step_stuck:${currentStep}`,
        step_before: stepBefore,
        step_after: currentStep,
        status: 'failed',
        run_id: current.id,
        slot_id: slotId || null,
        attempts: attempt,
        message: msg,
        error: msg,
      }
    }

    if (['done', 'failed', 'needs_approval'].includes(str(current.status))) {
      return {
        ok: true,
        done: true,
        reason: 'ok',
        run_id: current.id,
        status: current.status,
        step_before: stepBefore,
        step_after: currentStep,
        topic: current.topic || null,
        post_id: current.post_id || null,
        slot_id: (current as any).slot_id || slotId || null,
        message: current.message || 'Run already finished.',
      }
    }

    const lock = await acquireRunLock(current.id)
    if (!lock.ok) {
      return {
        ok: true,
        done: false,
        reason: 'locked',
        run_id: current.id,
        status: current.status,
        step_before: stepBefore,
        step_after: currentStep,
        skipped: 'locked',
        locked_until: lock.lockedUntil || null,
        slot_id: (current as any).slot_id || slotId || null,
        message: 'Another step is running for this slot. Please wait a moment and retry.',
      }
    }

    try {
      const before: RunRow = { ...current, step: currentStep, state: { ...state, attempts: { ...attempts, [attemptKey]: attempt } } }
      const result = await runStep(before, settings)
      const stepAfter = normalizeStep(result.step || currentStep)
      const messageAfter = str(result.message) || 'Step completed.'
      const messageBefore = str(current.message)

      if (stepAfter === currentStep && messageAfter && messageAfter === messageBefore) {
        return await failStuck(messageAfter)
      }

      const nextState: Json = {
        ...(result.state || {}),
        attempts: {},
        last_step: stepAfter,
        last_message: messageAfter,
        last_error: null,
      }
      const patch: Json = {
        status: result.status || 'running',
        step: stepAfter,
        message: messageAfter,
        state: nextState,
        retries: 0,
        ...(result.extra || {}),
      }
      if (result.done) patch.finished_at = nowIso()
      await patchRunStrict(current.id, patch)
      const after = await getRun(current.id)
      if (!after || normalizeStep(after.step) !== stepAfter) {
        throw new Error(`Database update for run ${current.id} did not persist step ${stepAfter}.`)
      }
      await releaseRunLock(current.id)
      const status = str(after.status)
      const afterState = (after.state || {}) as Json
      return {
        ok: true,
        done: ['done', 'failed', 'needs_approval'].includes(status),
        reason: 'ok',
        run_id: current.id,
        status,
        step_before: stepBefore,
        step_after: stepAfter,
        section_index: asInt(afterState.section_index, 0),
        sections_total: Array.isArray(afterState.sections) ? afterState.sections.length : 0,
        topic: after.topic || null,
        post_id: after.post_id || null,
        slot_id: (after as any).slot_id || slotId || null,
        message: str(after.message) || messageAfter,
        image_credit: after.image_credit || null,
      }
    } catch (err) {
      await releaseRunLock(current.id)
      const msg = str((err as any)?.message || err) || 'Step failed.'
      const reason = classifyError(err)
      const rateLimited = isRateLimit(err)
      const attemptsState: Json = { ...state, attempts: { ...attempts, [attemptKey]: attempt }, last_error: msg }
      if (attempt >= STEP_ATTEMPT_LIMIT) {
        return await failStuck(msg, attemptsState)
      }
      try {
        await patchRunStrict(current.id, {
          status: 'pending',
          retries: attempt,
          message: `Retrying (${attempt}/${STEP_ATTEMPT_LIMIT}): ${msg}`.slice(0, 500),
          state: attemptsState,
        })
      } catch (dbErr) {
        const dbMsg = `Database update failed while recording step error: ${str((dbErr as any)?.message || dbErr)}`.slice(0, 500)
        return { ok: false, done: true, reason: 'db_error', message: dbMsg, error: dbMsg, step_before: stepBefore, step_after: currentStep, run_id: current.id, slot_id: slotId || null }
      }
      return {
        ok: true,
        done: false,
        run_id: current.id,
        status: 'pending',
        step_before: stepBefore,
        step_after: currentStep,
        slot_id: (current as any).slot_id || slotId || null,
        will_retry: true,
        rate_limited: rateLimited,
        retry_after_ms: rateLimited ? 20000 : undefined,
        reason: rateLimited ? 'groq_rate_limited' : reason,
        message: rateLimited
          ? `Groq rate limit (429). Waiting 20s then retrying same step (${attempt}/${STEP_ATTEMPT_LIMIT}).`
          : msg,
        attempts: attempt,
        section_index: asInt(state.section_index, 0),
        sections_total: Array.isArray(state.sections) ? state.sections.length : 0,
      }
    }
  } catch (err) {
    await releaseRunLock(run.id)
    const msg = str((err as any)?.message || err) || 'Auto-blog step failed.'
    return {
      ok: false,
      done: true,
      reason: classifyError(err),
      message: msg,
      error: msg,
      step_before: stepBefore,
      step_after: stepBefore,
      run_id: run.id,
      slot_id: slotId || null,
    }
  }
}

async function handleStatus() {
  const settings = await ensureSettings()
  const runs = await sbGetRows('auto_blog_runs', 'select=id,status,step,topic,post_id,message,serp_used,image_credit,retries,started_at,finished_at,updated_at,slot_id,locked_until&order=started_at.desc&limit=10')
  const active = runs.find((r) => ['pending', 'running'].includes(str(r.status))) || null
  const now = new Date()
  let slots: any[] = []
  try { slots = await listUpcomingSlots(istDateKey(now), 20) } catch { slots = [] }
  const nextSlot = slots.find((s) => ['planned','preparing','needs_approval','ready'].includes(str(s.status)) && str(s.scheduled_at)) || null
  return ok({
    settings: {
      enabled: settings.enabled,
      mode: settings.mode,
      run_hour: settings.run_hour,
      categories: settings.categories,
      language: settings.language,
      blogger_enabled: settings.blogger_enabled,
      blogger_mode: settings.blogger_mode,
      blogger_draft: settings.blogger_draft,
      use_serpapi: settings.use_serpapi,
      serp_month: settings.serp_month,
      serp_used: settings.serp_used,
      serp_limit: 250,
      last_category_index: settings.last_category_index,
      image_style: settings.image_style,
      allow_people: settings.allow_people,
      start_date: settings.start_date,
      publish_time: settings.publish_time,
      interval_days: settings.interval_days,
      pattern: settings.pattern,
      lead_hours: settings.lead_hours,
      paused: settings.paused,
    },
    server_time_ist: istParts(now),
    next_slot: nextSlot,
    active_run: active,
    recent_runs: runs,
    upcoming_slots: slots.slice(0, 14),
  })
}

async function dueSlotForPrepare(settings: Settings): Promise<SlotRow | null> {
  try {
    const now = Date.now()
    const rows = await sbGetRows('auto_blog_slots', "select=*&status=in.(planned,preparing)&order=scheduled_at.asc&limit=20")
    for (const r of rows) {
      const slot = normalizeSlot(r) as SlotRow
      if (slot.status === 'preparing') {
        // allow resume if run exists pending; if run done/failed, skip (needs manual)
        if (slot.run_id) {
          const run = await getRun(slot.run_id)
          if (run && ['pending','running'].includes(str(run.status))) return slot
        }
        continue
      }
      if (slot.status !== 'planned') continue
      if (!slot.scheduled_at) continue
      const t = new Date(slot.scheduled_at).getTime()
      if (!Number.isFinite(t)) continue
      const leadMs = Math.max(1, settings.lead_hours || 3) * 60 * 60 * 1000
      if (t - leadMs <= now) return slot
    }
    return null
  } catch (err) {
    if (isMissingTableError(err)) return null
    throw err
  }
}

async function startSlotRun(slot: SlotRow, settings: Settings): Promise<RunRow> {
  // don't create duplicate run for slot
  if (slot.run_id) {
    const existing = await getRun(slot.run_id)
    if (existing && ['pending', 'running', 'needs_approval', 'done'].includes(str(existing.status))) return existing
  }
  const run = await createRun(settings, { slot_id: slot.id, message: `Run created for slot ${slot.slot_date}` , state: { slot_id: slot.id, slot_target: slot.target, slot_scheduled_at: slot.scheduled_at, custom_topic: slot.custom_topic || '', category: slot.category || '' } })
  await patchSlot(slot.id, { status: 'preparing', run_id: run.id, message: 'Preparing content...' })
  return run
}

async function bloggerPublishPost(postId: string, authMode: { via: 'cron' | 'admin'; email?: string }): Promise<Json> {
  const { url, key } = sbEnv()
  const fnUrl = `${url}/functions/v1/blogger-publish`
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'apikey': Deno.env.get('SUPABASE_ANON_KEY') || key }
  const cronSecret = Deno.env.get('CRON_SECRET') || Deno.env.get('AUTO_BLOG_SECRET') || ''
  if (authMode.via === 'cron') {
    if (cronSecret) headers['x-cron-secret'] = cronSecret
    headers['Authorization'] = `Bearer ${Deno.env.get('SUPABASE_ANON_KEY') || key}`
  } else {
    // shouldn't be used; admin flow uses UI button directly
    headers['Authorization'] = `Bearer ${Deno.env.get('SUPABASE_ANON_KEY') || key}`
    if (cronSecret) headers['x-cron-secret'] = cronSecret
  }
  const res = await fetch(fnUrl, { method: 'POST', headers, body: JSON.stringify({ action: 'publish', post_id: postId }) })
  const data = await readJson(res)
  if (!data) return { ok: false, error: `blogger-publish returned non-JSON (${res.status})` }
  return data as Json
}

async function handlePublishDue(auth: { via: 'cron' | 'admin'; email?: string }): Promise<Response> {
  const now = Date.now()
  let slots: SlotRow[] = []
  try {
    const rows = await sbGetRows('auto_blog_slots', `select=*&status=eq.ready&scheduled_at=lte.${encodeURIComponent(nowIso())}&order=scheduled_at.asc&limit=10`)
    slots = rows.map((r: any) => normalizeSlot(r) as SlotRow)
  } catch (err) {
    if (isMissingTableError(err)) return bad('auto_blog_slots table missing. Run SQL first.')
    throw err
  }
  if (!slots.length) return ok({ message: 'No due slots.', published: 0 })

  const results: any[] = []
  for (const slot of slots) {
    const slotTime = slot.scheduled_at ? new Date(slot.scheduled_at).getTime() : NaN
    if (!Number.isFinite(slotTime) || slotTime > now) continue
    const postId = await resolveSlotPostId(slot)
    if (!postId) { await patchSlot(slot.id, { status: 'failed', message: 'Slot has no post_id.' }); results.push({ slot_id: slot.id, ok:false, error:'no post' }); continue }
    const post = await sbGetSingle('blog_posts', `select=id,status,published_at,publish_target,blogger_post_id,blogger_is_live,blogger_error,noindex,content_html,title&id=eq.${encodeURIComponent(postId)}`)
    if (!post) { await patchSlot(slot.id, { status: 'failed', message: 'Post not found.' }); results.push({ slot_id: slot.id, ok:false, error:'post not found' }); continue }

    // Calendar/slot target is the source of truth for scheduled slots.
    const target = normalizeTarget(slot.target || post.publish_target || 'portfolio')
    try {
      // keep post.publish_target in sync with the slot calendar
      if (str(post.publish_target) !== target) {
        await sbPatch('blog_posts', `id=eq.${encodeURIComponent(postId)}`, { publish_target: target, updated_at: nowIso() })
      }

      // portfolio/both: make sure it's live on portfolio once time passed
      if (target === 'portfolio' || target === 'both') {
        const patch: Json = { updated_at: nowIso() }
        const pubAt = str(post.published_at)
        if (!pubAt || new Date(pubAt).getTime() > now) patch.published_at = nowIso()
        if (str(post.status) === 'scheduled' || str(post.status) === 'draft') patch.status = 'published'
        if (post.noindex !== false) patch.noindex = false
        if (Object.keys(patch).length > 1) await sbPatch('blog_posts', `id=eq.${encodeURIComponent(postId)}`, patch)
      } else {
        // blogger-only: keep status 'scheduled' + past published_at so RLS hides it
        // from the portfolio, while blogger-publish's isLivePost check still passes.
        const patch: Json = { updated_at: nowIso() }
        const pubAt = str(post.published_at)
        if (!pubAt || new Date(pubAt).getTime() > now) patch.published_at = nowIso()
        if (str(post.status) === 'draft' || str(post.status) === 'published') patch.status = 'scheduled'
        if (post.noindex === true) patch.noindex = false
        if (Object.keys(patch).length > 1) await sbPatch('blog_posts', `id=eq.${encodeURIComponent(postId)}`, patch)
      }

      let bloggerOk = true
      let bloggerMsg = ''
      if (target === 'blogger' || target === 'both') {
        // never send twice
        if (str(post.blogger_post_id)) {
          bloggerOk = true
          bloggerMsg = 'Already on Blogger.'
        } else {
          // retry up to 3 attempts with 5-min backoff tracked in slot.message/state-like counters
          const prevMsg = str(slot.message)
          const m = prevMsg.match(/retry (\d+)\/3/i)
          const attempt = m ? Math.min(3, Number(m[1]) || 0) : 0
          if (attempt >= 3) {
            await patchSlot(slot.id, { status: 'failed', message: `Blogger publish failed after 3 tries. ${prevMsg}`.slice(0, 400) })
            results.push({ slot_id: slot.id, ok:false, error:'blogger retries exhausted' })
            continue
          }
          const nextAttempt = attempt + 1
          await patchSlot(slot.id, { status: 'ready', message: `Publishing to Blogger (retry ${nextAttempt}/3)...` })
          const r = await bloggerPublishPost(postId, auth)
          if (r && r.ok === true) {
            bloggerOk = true
            bloggerMsg = 'Posted to Blogger.'
          } else {
            const errMsg = str((r as any)?.message || (r as any)?.error || 'Blogger publish failed')
            // schedule retry by leaving slot ready; cron runs every minute but we respect 5-min gap via message timestamp
            const last = str(slot.message).match(/last_try=([0-9T:\.\-Z]+)/)
            const lastTry = last ? new Date(last[1]).getTime() : 0
            const canRetryNow = !lastTry || (now - lastTry) >= 5 * 60 * 1000
            if (!canRetryNow) {
              results.push({ slot_id: slot.id, ok:false, retry_wait:true, error: errMsg })
              continue
            }
            const msg = `Blogger error (retry ${nextAttempt}/3, last_try=${new Date().toISOString()}): ${errMsg}`.slice(0, 450)
            if (nextAttempt >= 3) {
              await patchSlot(slot.id, { status: 'failed', message: msg })
            } else {
              await patchSlot(slot.id, { status: 'ready', message: msg })
            }
            results.push({ slot_id: slot.id, ok:false, error: errMsg, retry: nextAttempt })
            continue
          }
        }
      }

      // mark slot published (respect target)
      if (target === 'blogger') {
        // status stays 'scheduled' so RLS keeps blogger-only off the portfolio
        await patchSlot(slot.id, { status: 'published', post_id: postId, message: bloggerMsg || 'Posted to Blogger.' })
      } else {
        const finalPatch: Json = { status: 'published', noindex: false, updated_at: nowIso() }
        if (!str(post.published_at)) finalPatch.published_at = nowIso()
        await sbPatch('blog_posts', `id=eq.${encodeURIComponent(postId)}`, finalPatch)
        await patchSlot(slot.id, { status: 'published', post_id: postId, message: bloggerMsg || 'Published on portfolio.' })
      }
      results.push({ slot_id: slot.id, ok:true, target, post_id: postId })
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Publish failed'
      await patchSlot(slot.id, { status: 'ready', message: `Publish error (will retry): ${msg}`.slice(0, 450) })
      results.push({ slot_id: slot.id, ok:false, error: msg })
    }
  }

  const okResults = results.filter(r => r.ok)
  const msg = okResults.length
    ? okResults.map(r => `${r.target === 'blogger' ? 'Blogger' : r.target === 'both' ? 'Portfolio + Blogger' : 'Portfolio'}: ${str(r.slot_id).slice(0, 8)}`).join(', ')
    : 'No due slots published.'
  return ok({ published: okResults.length, results, message: msg })
}

async function finishRunLoop(run: RunRow, settings: Settings, budgetMs = 100000): Promise<{ result: Json; steps: number }> {
  const startedAt = Date.now()
  let result: Json = {}
  let steps = 0
  for (let i = 0; i < 20 && Date.now() - startedAt < budgetMs; i++) {
    result = await processRun(run, settings)
    steps += 1
    if (result.done === true || result.ok === false || result.skipped === 'locked') break
    if (result.rate_limited) {
      const wait = Math.min(Number(result.retry_after_ms) || 20000, Math.max(0, budgetMs - (Date.now() - startedAt)))
      if (wait <= 0) break
      await sleep(wait)
      continue
    }
    if (result.will_retry) await sleep(600)
  }
  return { result, steps }
}

async function handleTick(trigger: 'tick' | 'run', auth: { via: 'cron' | 'admin'; email?: string }) {
  const settings = await ensureSettings()
  const active = await findActiveRun()

  if (active) {
    const { result, steps } = await finishRunLoop(active, settings)
    return json({ ...result, tick: true, continued: true, steps }, 200)
  }

  const scheduleEnabled = !!settings.enabled && !settings.paused && !!settings.start_date
  if (scheduleEnabled) {
    try { await planSlots(settings, 14) } catch (err) { if (!isMissingTableError(err)) console.error('[auto-blog] planSlots', err) }

    const due = await dueSlotForPrepare(settings)
    if (due) {
      const run = await startSlotRun(due, settings)
      const { result, steps } = await finishRunLoop(run, settings)
      return json({ ...result, tick: true, started_new: !due.run_id, slot_id: due.id, slot_date: due.slot_date, scheduled: true, steps }, 200)
    }

    // 3) publish due ready slots
    const pub = await handlePublishDue(auth)
    const pubBody = await pub.clone().json().catch(() => ({}))
    if ((pubBody as any)?.published > 0 || ((pubBody as any)?.results || []).length > 0) {
      return json({ ok: true, tick: true, publish_due: pubBody }, 200)
    }
  }

  // legacy fallback (old run_hour daily behavior) when scheduler not configured
  if (trigger === 'tick') {
    if (!settings.enabled) return ok({ skipped: 'disabled', message: 'Auto blog is disabled.' })
    if (scheduleEnabled) return ok({ skipped: 'nothing_due', message: 'No slot needs preparation or publishing right now.' })
    const hourNow = istHour(new Date())
    if (hourNow < settings.run_hour) {
      return ok({ skipped: 'not_time', message: `Not time yet (IST hour ${hourNow}, scheduled ${settings.run_hour}:00).` })
    }
    const startedToday = await hasRunStartedTodayIst()
    if (startedToday) return ok({ skipped: 'already_ran_today', message: 'A run already started today (IST).' })
  }

  // trigger=run (manual) OR tick is due (legacy)
  const run = await createRun(settings)
  const result = await processRun(run, settings)
  return json({ ...result, tick: true, started_new: true }, 200)
}

async function handleTestSerp() {
  const settings = await ensureSettings()
  const key = Deno.env.get('SERPAPI_KEY') || ''
  if (!key) return bad('SERPAPI_KEY is missing in function secrets.')
  const mKey = monthKey(new Date())
  let serpUsed = settings.serp_month === mKey ? (settings.serp_used || 0) : 0
  const q = encodeURIComponent('AI marketing news')
  const url = `https://serpapi.com/search.json?engine=google_news&q=${q}&api_key=${encodeURIComponent(key)}`
  const res = await fetch(url)
  const data = await readJson(res)
  if (!res.ok) {
    const msg = str((data as any)?.error) || `SerpApi error (${res.status})`
    return bad(`SerpApi test failed: ${msg}`)
  }
  const count = Array.isArray((data as any)?.news_results) ? (data as any).news_results.length : 0
  // count this test as 1 usage
  serpUsed = serpUsed + 1
  await patchSettings({ serp_month: mKey, serp_used: serpUsed })
  const remaining = Math.max(0, 250 - serpUsed)
  return ok({ test: 'serpapi', results: count, serp_used: serpUsed, remaining, month: mKey, message: `SerpApi OK. Results: ${count}. Remaining this month: ${remaining}.` })
}

async function handleTestPixabay() {
  const key = Deno.env.get('PIXABAY_KEY') || ''
  if (!key) return bad('PIXABAY_KEY is missing in function secrets.', { reason: 'missing_secret:PIXABAY_KEY' })
  const url = `https://pixabay.com/api/?key=${encodeURIComponent(key)}&q=${encodeURIComponent('digital marketing')}&image_type=photo&orientation=horizontal&safesearch=true&per_page=5`
  const res = await fetch(url)
  const data = await readJson(res)
  if (!res.ok) {
    const msg = str((data as any)?.error) || `Pixabay error (${res.status})`
    return bad(`Pixabay test failed: ${msg}`, { reason: 'pixabay_failed' })
  }
  const hits = Array.isArray((data as any)?.hits) ? (data as any).hits.length : 0
  return ok({ test: 'pixabay', hits, message: `Pixabay OK. Hits: ${hits}.` })
}

async function handleDiagnostics() {
  const checks: Array<Json> = []
  const has = (name: string) => !!str(Deno.env.get(name))
  const secretNames = ['AI_PROVIDER','AI_API_KEY','AI_MODEL','SERPAPI_KEY','PIXABAY_KEY','CRON_SECRET','SITE_URL','GOOGLE_CLIENT_ID','GOOGLE_CLIENT_SECRET','GOOGLE_REFRESH_TOKEN','BLOGGER_BLOG_ID']
  for (const name of secretNames) {
    const present = has(name)
    checks.push({ name: `secret:${name}`, ok: present, message: present ? 'present' : 'missing' })
  }

  // db access
  try {
    const settings = await sbGetSingle('auto_blog_settings', 'select=id,enabled,mode,run_hour&eq.id=1')
    checks.push({ name: 'db:auto_blog_settings', ok: !!settings, message: settings ? 'read ok' : 'no row (will be created on first run)' })
  } catch (err) {
    checks.push({ name: 'db:auto_blog_settings', ok: false, message: str((err as any)?.message || err).slice(0, 200), reason: classifyError(err) })
  }
  try {
    const slots = await sbGetRows('auto_blog_slots', 'select=id,status&limit=200')
    const planned = slots.filter((s:any)=>str(s.status)==='planned').length
    const preparing = slots.filter((s:any)=>str(s.status)==='preparing').length
    const ready = slots.filter((s:any)=>str(s.status)==='ready').length
    checks.push({ name: 'db:auto_blog_slots', ok: true, message: `read ok (planned ${planned}, preparing ${preparing}, ready ${ready})`, planned, preparing, ready })
  } catch (err) {
    checks.push({ name: 'db:auto_blog_slots', ok: false, message: str((err as any)?.message || err).slice(0, 200), reason: classifyError(err) })
  }

  // Groq tiny test
  try {
    const provider = (Deno.env.get('AI_PROVIDER') || 'openai').toLowerCase()
    if (!Deno.env.get('AI_API_KEY')) {
      checks.push({ name: 'groq:test', ok: false, message: 'AI_API_KEY missing', reason: 'missing_secret:AI_API_KEY' })
    } else {
      const raw = await callAI('Reply with only the word ok.', 'Reply with only: ok', false)
      const text = str(raw).toLowerCase().replace(/[^a-z]/g, '').slice(0, 10)
      const okReply = text.includes('ok')
      checks.push({ name: `${provider}:test`, ok: okReply, message: okReply ? 'reply ok' : `unexpected reply: ${str(raw).slice(0, 60)}` , reason: okReply ? undefined : 'groq_failed' })
    }
  } catch (err) {
    checks.push({ name: 'groq:test', ok: false, message: str((err as any)?.message || err).slice(0, 200), reason: classifyError(err) })
  }

  // SerpApi test
  try {
    const key = Deno.env.get('SERPAPI_KEY') || ''
    if (!key) {
      checks.push({ name: 'serpapi:test', ok: false, message: 'SERPAPI_KEY missing', reason: 'missing_secret:SERPAPI_KEY' })
    } else {
      const url = `https://serpapi.com/search.json?engine=google&q=${encodeURIComponent('test')}&api_key=${encodeURIComponent(key)}`
      const res = await fetch(url)
      const data = await readJson(res)
      if (!res.ok) {
        checks.push({ name: 'serpapi:test', ok: false, message: str((data as any)?.error || `HTTP ${res.status}`).slice(0, 200), reason: 'serp_failed' })
      } else {
        const account = (data as any)?.search_information || {}
        const total = (data as any)?.search_metadata || {}
        checks.push({ name: 'serpapi:test', ok: true, message: 'search ok', usage: { engine: 'google', status: str(total?.status) || 'ok' } })
      }
    }
  } catch (err) {
    checks.push({ name: 'serpapi:test', ok: false, message: str((err as any)?.message || err).slice(0, 200), reason: classifyError(err) })
  }

  // Pixabay test
  try {
    const key = Deno.env.get('PIXABAY_KEY') || ''
    if (!key) {
      checks.push({ name: 'pixabay:test', ok: false, message: 'PIXABAY_KEY missing', reason: 'missing_secret:PIXABAY_KEY' })
    } else {
      const url = `https://pixabay.com/api/?key=${encodeURIComponent(key)}&q=${encodeURIComponent('technology')}&image_type=photo&per_page=3&safesearch=true`
      const res = await fetch(url)
      const data = await readJson(res)
      if (!res.ok) checks.push({ name: 'pixabay:test', ok: false, message: str((data as any)?.error || `HTTP ${res.status}`).slice(0, 200), reason: 'pixabay_failed' })
      else checks.push({ name: 'pixabay:test', ok: true, message: `ok (${Array.isArray((data as any)?.hits) ? (data as any).hits.length : 0} hits)` })
    }
  } catch (err) {
    checks.push({ name: 'pixabay:test', ok: false, message: str((err as any)?.message || err).slice(0, 200), reason: classifyError(err) })
  }

  // last cron net._http_response (best effort)
  try {
    const { url, key } = sbEnv()
    const res = await fetch(`${url}/rest/v1/rpc/`, { method: 'POST', headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({}) })
    // ignore - rpc root not useful; try direct table via postgrest if exposed
    void res
  } catch { /* ignore */ }
  try {
    // try reading via SQL endpoint not available; fallback to pg_net schema via rest is usually not exposed.
    // best-effort: query net._http_response through exposed view name is unlikely; report unknown.
    checks.push({ name: 'cron:last_http_response', ok: true, message: 'Not readable from edge function (pg_net not exposed via REST). Check Supabase SQL: select status_code,created from net._http_response order by id desc limit 1;' })
  } catch {
    checks.push({ name: 'cron:last_http_response', ok: false, message: 'Could not read cron response.' })
  }

  const okAll = checks.every((c) => c.ok === true || str(c.name).startsWith('cron:'))
  return ok({ checks, ok_all: okAll, message: okAll ? 'Diagnostics complete.' : 'Diagnostics found issues.' })
}

async function handleImageCandidates(body: Json) {
  const settings = await ensureSettings()
  const postId = str((body as any).post_id)
  let post: any = null
  if (postId) post = await sbGetSingle('blog_posts', `select=id,title,slug,category,focus_keyword,excerpt,cover_source_id&id=eq.${encodeURIComponent(postId)}`)
  const title = str((body as any).title) || str(post?.title)
  const focus = str((body as any).focus_keyword) || str(post?.focus_keyword) || title
  const category = str((body as any).category) || str(post?.category) || (settings.categories[0] || 'Digital marketing')
  const customQuery = str((body as any).query)
  if (!title && !customQuery) return bad('Provide post_id, title, or query to find images.')

  const state: Json = { title, focus_keyword: focus, category, image_query: customQuery, image_queries: customQuery ? [customQuery] : [] }
  const queries = customQuery ? cleanImageQueries([customQuery, ...buildImageQueries(state)]).slice(0, 8) : buildImageQueries(state)
  const usedIds = await getUsedPixabayIds()
  if (post?.cover_source_id) usedIds.delete(str(post.cover_source_id))
  const result = await findBestPixabayImage({
    queries,
    category,
    title,
    focusKeyword: focus,
    imageStyle: settings.image_style || 'illustration',
    allowPeople: !!settings.allow_people,
    disallowIds: usedIds,
    minScore: 3,
    limit: 8,
  })
  const candidates = result.picks.slice(0, 8).map((p) => ({
    id: p.id,
    thumb_url: p.webformatURL || p.previewURL,
    preview_url: p.previewURL,
    tags: p.tags.join(', '),
    author: p.user,
    page_url: p.pageUrl,
    width: p.width,
    height: p.height,
    score: p.score,
  }))
  return ok({
    candidates,
    queries_tried: result.tried.slice(0, 30),
    message: candidates.length ? `Found ${candidates.length} image options.` : 'No good image found. Try different words.',
  })
}

async function handlePlan(body: Json) {
  const settings = await ensureSettings()
  const days = Math.max(1, Math.min(60, asInt((body as any).days, 14)))
  const res = await planSlots(settings, days)
  if ((res as any).ok === false) return bad(str((res as any).error || 'Could not plan slots.'), res as Json)
  return ok(res as Json)
}

async function handlePublishDueAction(auth: { via: 'cron' | 'admin'; email?: string }) {
  return await handlePublishDue(auth)
}

async function handleSlotUpdate(body: Json) {
  const id = str((body as any).id)
  if (!id) return bad('Slot id missing.')
  const slot = await getSlot(id)
  if (!slot) return bad('Slot not found.')
  if (['preparing', 'ready', 'published'].includes(str(slot.status))) {
    // allow limited edits? only message/skip not here
    const allow = ['failed','planned','needs_approval','skipped'].includes(str(slot.status))
    if (!allow) return bad(`Slot is ${slot.status}; cannot edit now.`)
  }
  const patch: Json = { updated_at: nowIso() }
  if ((body as any).target != null) patch.target = normalizeTarget((body as any).target)
  if ((body as any).category != null) patch.category = clamp((body as any).category, 80) || null
  if ((body as any).custom_topic != null) patch.custom_topic = clamp((body as any).custom_topic, 200) || null
  if ((body as any).slot_date != null || (body as any).date != null) {
    const slotDate = str((body as any).slot_date || (body as any).date)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(slotDate)) return bad('slot_date must be YYYY-MM-DD.')
    patch.slot_date = slotDate
    const time = str((body as any).time || (body as any).publish_time) || '09:00'
    patch.scheduled_at = istDateTimeToUtcIso(slotDate, time)
  } else if ((body as any).time != null || (body as any).publish_time != null) {
    const time = str((body as any).time || (body as any).publish_time) || '09:00'
    patch.scheduled_at = istDateTimeToUtcIso(str(slot.slot_date), time)
  }
  if ((body as any).status === 'planned' && ['failed','skipped','needs_approval'].includes(str(slot.status))) {
    patch.status = 'planned'; patch.message = 'Planned (reset).'; patch.run_id = null; patch.post_id = null
  }
  const updated = await patchSlot(id, patch)
  return ok({ slot: updated, message: 'Slot updated.' })
}

async function handleSlotSkip(body: Json) {
  const id = str((body as any).id)
  if (!id) return bad('Slot id missing.', { reason: 'bad_request' })
  const slot = await getSlot(id)
  if (!slot) return bad('Slot not found.', { reason: 'db_error' })
  if (str(slot.status) === 'published') return bad('Published slot cannot be skipped.', { reason: 'bad_request' })
  const updated = await patchSlot(id, { status: 'skipped', message: 'Skipped by admin.', updated_at: nowIso() })
  return ok({ slot: updated, message: 'Slot skipped.' })
}

async function handleSkipPastSlots() {
  let slots: SlotRow[] = []
  try {
    slots = (await sbGetRows('auto_blog_slots', "select=*&order=slot_date.asc&limit=200")).map((r:any)=>normalizeSlot(r) as SlotRow)
  } catch (err) {
    return bad(err instanceof Error ? err.message : 'Could not read slots.', { reason: classifyError(err) })
  }
  const now = Date.now()
  let skipped = 0
  for (const slot of slots) {
    if (['published','skipped'].includes(str(slot.status))) continue
    const t = slot.scheduled_at ? new Date(slot.scheduled_at).getTime() : NaN
    const isPast = Number.isFinite(t) ? t < now - 60_000 : (str(slot.slot_date) < istDateKey(new Date()))
    if (!isPast) continue
    await patchSlot(slot.id, { status: 'skipped', message: 'Skipped (past slot).', updated_at: nowIso() })
    // release any stale run lock
    if (slot.run_id) { try { await sbPatch('auto_blog_runs', `id=eq.${encodeURIComponent(slot.run_id)}`, { locked_until: null, status: str(slot.status)==='preparing' ? 'failed' : undefined, message: 'Skipped because slot was in the past.', updated_at: nowIso() }) } catch { /* ignore */ } }
    skipped++
  }
  return ok({ skipped, message: skipped ? `Skipped ${skipped} past slot(s).` : 'No past slots to skip.' })
}

async function handleResetStuck(body: Json) {
  const slotId = str((body as any).slot_id || (body as any).id)
  const runId = str((body as any).run_id)
  let slot: SlotRow | null = null
  if (slotId) slot = await getSlot(slotId)
  let run: RunRow | null = null
  const rid = runId || str(slot?.run_id)
  if (rid) run = await getRun(rid)
  if (!slot && !run) return bad('Provide slot_id or run_id to reset.', { reason: 'bad_request' })
  const now = nowIso()
  if (run?.id) {
    try {
      await sbPatch('auto_blog_runs', `id=eq.${encodeURIComponent(run.id)}`, { status: 'failed', locked_until: null, finished_at: now, message: 'Reset manually (stuck run cleared).', updated_at: now })
    } catch (err) {
      return bad(err instanceof Error ? err.message : 'Could not reset run.', { reason: classifyError(err) })
    }
  }
  if (slot?.id) {
    try {
      await patchSlot(slot.id, { status: 'planned', run_id: null, message: 'Reset to planned. Ready to prepare again.', updated_at: now })
    } catch (err) {
      return bad(err instanceof Error ? err.message : 'Could not reset slot.', { reason: classifyError(err) })
    }
  } else if (run?.slot_id) {
    try { await patchSlot(str(run.slot_id), { status: 'planned', run_id: null, message: 'Reset to planned. Ready to prepare again.', updated_at: now }) } catch { /* ignore */ }
  }
  return ok({ message: 'Stuck run cleared. Slot is back to planned.', slot_id: slot?.id || run?.slot_id || null, run_id: run?.id || null })
}

function prepareFail(message: string, reason: string, extra: Json = {}): Response {
  const msg = str(message) || 'Could not prepare slot.'
  return json({
    ok: false,
    step_before: null,
    step_after: null,
    message: msg,
    error: msg,
    done: true,
    reason: str(reason) || 'db_error',
    ...extra,
  }, 200)
}

async function handlePrepare(body: Json) {
  const slotId = str((body as any).slot_id || (body as any).id)
  if (!slotId) return prepareFail('slot_id is required for prepare.', 'bad_request')
  const requestedRunId = str((body as any).run_id)
  let settings: Settings
  try { settings = await ensureSettings() } catch (err) {
    return prepareFail(err instanceof Error ? err.message : 'Could not read settings.', classifyError(err), { slot_id: slotId })
  }
  const slot = await getSlot(slotId)
  if (!slot) return prepareFail('Slot not found.', 'db_error', { slot_id: slotId })
  if (str(slot.status) === 'published') {
    return json({ ok: true, step_before: null, step_after: null, message: 'Slot is already published.', done: true, reason: 'ok', slot_id: slotId, status: 'published' }, 200)
  }

  try {
    let run: RunRow | null = null
    if (requestedRunId) {
      const requested = await getRun(requestedRunId)
      if (requested && (str((requested as any).slot_id) === slotId || str((requested.state as Json)?.slot_id) === slotId)) run = requested
    }
    if (!run && slot.run_id) run = await getRun(slot.run_id)
    if (!run) run = await findSlotRun(slotId)

    if (run && ['done', 'needs_approval', 'failed'].includes(str(run.status))) {
      const step = normalizeStep(run.step)
      const st = str(slot.status)
      const msg = str(run.message) || 'Run finished.'
      if (str(run.status) === 'failed' && requestedRunId === run.id && ['planned', 'preparing'].includes(st)) {
        run = await patchRunStrict(run.id, {
          status: 'pending',
          locked_until: null,
          finished_at: null,
          message: `Retrying step: ${step}`,
          state: { ...(run.state || {}), attempts: {}, last_error: null },
        })
      } else {
        return json({
          ok: str(run.status) !== 'failed',
          step_before: step,
          step_after: step,
          message: msg,
          error: msg,
          done: true,
          reason: str(run.status) === 'failed' ? reasonFromMessage(msg, 'step_failed') : 'ok',
          run_id: run.id,
          slot_id: slotId,
          status: run.status,
          step,
          post_id: run.post_id || null,
          slot_status: st,
        }, 200)
      }
    }

    if (!run) {
      run = await createRun(settings, {
        slot_id: slotId,
        message: `Run created for slot ${slot.slot_date}`,
        state: {
          slot_id: slotId,
          slot_target: normalizeTarget(slot.target),
          slot_scheduled_at: str(slot.scheduled_at) || null,
          custom_topic: str(slot.custom_topic) || '',
          category: str(slot.category) || '',
        },
      })
    }

    await patchSlotStrict(slotId, { status: 'preparing', run_id: run.id, message: str(run.message) || 'Preparing content...' })

    const result = await processRun(run, settings)
    const slotAfter = await getSlot(slotId)
    const stepBefore = normalizeStep(str(result.step_before) || run.step)
    const stepAfter = normalizeStep(str(result.step_after) || run.step)
    const message = str(result.message) || ''
    const payload: Json = {
      ...result,
      ok: result.ok !== false,
      step_before: stepBefore,
      step_after: stepAfter,
      message,
      done: result.done === true,
      run_id: run.id,
      slot_id: slotId,
      slot_status: slotAfter?.status || null,
      slot_date: slotAfter?.slot_date || slot.slot_date,
    }
    if (result.ok === false) {
      payload.reason = str(result.reason) || classifyError(new Error(message))
      payload.error = message
    }
    return json(payload, 200)
  } catch (err) {
    const msg = str((err as any)?.message || err) || 'Could not prepare slot.'
    return prepareFail(msg, classifyError(err), { slot_id: slotId, run_id: requestedRunId || null })
  }
}

async function handleSlotPrepare(body: Json) {
  // backward compat: do one step and return (UI loop handles the rest)
  return await handlePrepare(body)
}

async function handleSlotApprove(body: Json, auth?: { via: 'cron' | 'admin'; email?: string }) {
  const id = str((body as any).id)
  if (!id) return bad('Slot id missing.', { reason: 'bad_request' })
  const slot = await getSlot(id)
  if (!slot) return bad('Slot not found.', { reason: 'db_error' })
  const postId = str(slot.post_id)
  if (!postId) return bad('Slot has no post yet.', { reason: 'bad_request' })
  const post = await sbGetSingle('blog_posts', `select=id,status,published_at,title,noindex,content_html,cover_image_url,content,publish_target&id=eq.${encodeURIComponent(postId)}`)
  if (!post) return bad('Post not found for this slot.', { reason: 'db_error' })
  if (!str(post.title)) return bad('Post title missing.', { reason: 'bad_request' })
  if (!str(post.content_html) && !str((post as any).content)) return bad('Post content missing.', { reason: 'bad_request' })
  const sched = str(slot.scheduled_at)
  const now = Date.now()
  const schedTime = sched ? new Date(sched).getTime() : NaN
  const isPastOrNow = !Number.isFinite(schedTime) || schedTime <= now
  const publishAt = isPastOrNow ? nowIso() : new Date(schedTime).toISOString()
  const target = normalizeTarget(slot.target || post.publish_target || 'portfolio')

  // Always sync target from slot calendar; then schedule and let publishDue handle
  // the actual destination (portfolio/blogger/both) so targets are never mixed up.
  await sbPatch('blog_posts', `id=eq.${encodeURIComponent(postId)}`, { status: 'scheduled', published_at: publishAt, publish_target: target, updated_at: nowIso(), noindex: false })
  await patchSlot(id, { status: 'ready', scheduled_at: publishAt, post_id: postId, message: isPastOrNow ? 'Approved. Publishing now...' : `Approved. Scheduled for ${publishAt}.` })

  if (isPastOrNow) {
    return await handlePublishDue(auth || { via: 'admin' })
  }
  return ok({ slot_id: id, post_id: postId, scheduled_at: publishAt, target, message: 'Slot approved and scheduled.' })
}

async function handleSlotPostNow(body: Json, auth: { via: 'cron' | 'admin'; email?: string }) {
  const id = str((body as any).id)
  if (!id) return bad('Slot id missing.')
  const slot = await getSlot(id)
  if (!slot) return bad('Slot not found.')
  const postId = await resolveSlotPostId(slot)
  if (!postId) return bad('Slot has no post yet. Prepare it first.')
  const target = normalizeTarget(slot.target || 'portfolio')
  await sbPatch('blog_posts', `id=eq.${encodeURIComponent(postId)}`, { status: 'scheduled', published_at: nowIso(), publish_target: target, updated_at: nowIso(), noindex: false })
  await patchSlot(id, { status: 'ready', scheduled_at: nowIso(), message: 'Post now requested.' })
  return await handlePublishDue(auth)
}

async function handleImageApply(body: Json) {
  const postId = str((body as any).post_id)
  const pixabayId = String((body as any).pixabay_id || '').trim()
  if (!postId) return bad('post_id is required.')
  if (!/^\d+$/.test(pixabayId)) return bad('A valid pixabay_id is required.')

  const post = await sbGetSingle('blog_posts', `select=id,title,slug,category,focus_keyword,cover_alt,cover_source_id&id=eq.${encodeURIComponent(postId)}`)
  if (!post) return bad('Post not found.')

  if (str(post.cover_source_id) !== pixabayId && await isPixabayIdUsed(pixabayId)) {
    return bad('This image is already used by another post. Pick a different image.')
  }

  const key = Deno.env.get('PIXABAY_KEY') || ''
  if (!key) return bad('PIXABAY_KEY is missing in function secrets.')
  await reservePixabaySlot()
  const url = `https://pixabay.com/api/?key=${encodeURIComponent(key)}&id=${encodeURIComponent(pixabayId)}`
  const res = await fetch(url)
  const data = await readJson(res)
  if (!res.ok) {
    const msg = str((data as any)?.error) || `Pixabay error (${res.status})`
    throw new Error(msg)
  }
  const hit = Array.isArray((data as any)?.hits) ? (data as any).hits[0] : null
  if (!hit) return bad('Image not found on Pixabay.')

  const pick = makePixabayPick(hit, post.title, post.focus_keyword)
  if (!pick) return bad('Could not read this Pixabay image.')
  const settings = await ensureSettings()
  if (!settings.allow_people && hasPeopleTag(pick.tags)) {
    return bad('This image contains people and is blocked by settings.')
  }

  const coverUrl = await uploadCoverToStorage(str(post.slug) || str(post.title) || 'post', pick.imageUrl, pick.id)
  const imageCreditText = `Photo by ${pick.user} on Pixabay (${pick.pageUrl})`
  const coverAlt = buildCoverAltText(post.title, post.focus_keyword, pick.tags, post.cover_alt)
  await sbPatch('blog_posts', `id=eq.${encodeURIComponent(postId)}`, {
    cover_image_url: coverUrl,
    cover_source_id: String(pick.id),
    cover_alt: coverAlt,
    image_credit: imageCreditText,
    updated_at: nowIso(),
  })
  await recordUsedImage(pick, postId, storagePathFromPublicUrl(coverUrl))

  return ok({
    post_id: postId,
    cover_image_url: coverUrl,
    cover_source_id: String(pick.id),
    cover_alt: coverAlt,
    image_credit: imageCreditText,
    page_url: pick.pageUrl,
    author: pick.user,
    message: 'Cover image updated.',
  })
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return bad('Method not allowed. Use POST.')

  const auth = await authenticate(req)
  if (!auth.ok) return bad(auth.message)

  let body: Json = {}
  try {
    const raw = await req.json()
    body = raw && typeof raw === 'object' ? raw as Json : {}
  } catch {
    body = {}
  }

  const actionRaw = str(body.action).toLowerCase()
  const action = actionRaw || (body.force === true ? 'run' : 'run')
  const log = (reason: string, stepBefore: string, stepAfter: string) => {
    try { console.log(`[auto-blog] action=${action} step_before=${stepBefore || 'none'} step_after=${stepAfter || 'none'} reason=${reason}`) } catch { /* ignore */ }
  }
  let logStepBefore = 'none'
  let logStepAfter = 'none'
  try {
    let res: Response
    if (action === 'status') res = await handleStatus()
    else if (action === 'diagnostics') res = await handleDiagnostics()
    else if (action === 'test_serp') res = await handleTestSerp()
    else if (action === 'test_pixabay') res = await handleTestPixabay()
    else if (action === 'image_candidates') res = await handleImageCandidates(body)
    else if (action === 'image_apply') res = await handleImageApply(body)
    else if (action === 'plan') res = await handlePlan(body)
    else if (action === 'publish_due') res = await handlePublishDueAction(auth)
    else if (action === 'slot_update') res = await handleSlotUpdate(body)
    else if (action === 'slot_skip') res = await handleSlotSkip(body)
    else if (action === 'skip_past_slots') res = await handleSkipPastSlots()
    else if (action === 'slot_reset' || action === 'reset_stuck') res = await handleResetStuck(body)
    else if (action === 'prepare' || action === 'slot_prepare') res = await handleSlotPrepare(body)
    else if (action === 'slot_approve') res = await handleSlotApprove(body, auth)
    else if (action === 'slot_post_now') res = await handleSlotPostNow(body, auth)
    else if (action === 'tick') res = await handleTick('tick', auth)
    else if (action === 'run') res = await handleTick('run', auth)
    else res = bad(`Unknown action: ${action}.`, { reason: 'bad_request' })

    try {
      const clone = res.clone()
      const payload = await clone.json().catch(() => null) as any
      const reason = payload?.ok === false ? str(payload?.reason || 'error') : 'ok'
      logStepBefore = str(payload?.step_before) || 'none'
      logStepAfter = str(payload?.step_after) || 'none'
      log(reason, logStepBefore, logStepAfter)
    } catch { log('ok', logStepBefore, logStepAfter) }
    return res
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Auto-blog agent failed.'
    const reason = classifyError(err)
    log(reason, logStepBefore, logStepAfter)
    return bad(message, { reason, step_before: logStepBefore, step_after: logStepAfter })
  }
})
