type Json = Record<string, unknown>

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const RATE_LIMIT = 10
const RATE_WINDOW_MS = 10 * 60 * 1000
const rateBuckets = new Map<string, number[]>()

function json(body: Json, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

function ok(data: Json): Response {
  return json({ ok: true, data })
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

function safeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false
  let out = 0
  for (let i = 0; i < a.length; i++) out |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return out === 0
}

async function verifyAdmin(req: Request): Promise<{ ok: true; email: string; via: 'admin' | 'cron' } | { ok: false; message: string; reason: string }> {
  const cronSecret = str(Deno.env.get('CRON_SECRET'))
  const provided = str(req.headers.get('x-cron-secret'))
  if (cronSecret && provided && safeEqual(provided, cronSecret)) {
    return { ok: true, email: 'cron@local', via: 'cron' }
  }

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

  return { ok: true, email, via: 'admin' }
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

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function normalizeSiteUrl(value: string): string {
  const clean = str(value).replace(/\/+$/, '')
  return clean || 'https://sachin-moun.vercel.app'
}

function absolutizeHtml(html: string, siteUrl: string): string {
  return String(html || '')
    .replace(/(href|src)=(["'])\/(?!\/)/gi, (_m, attr, quote) => `${attr}=${quote}${siteUrl}/`)
}

function stripTags(value: string): string {
  return String(value || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
}

function extractH2Texts(html: string): string[] {
  const out: string[] = []
  const re = /<h2\b[^>]*>([\s\S]*?)<\/h2>/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(String(html || '')))) {
    const text = stripTags(m[1] || '')
    if (text) out.push(text)
  }
  return out
}

function cleanLabels(category: unknown, tags: unknown): string[] {
  const raw: string[] = []
  const cat = str(category)
  if (cat) raw.push(cat)
  if (Array.isArray(tags)) {
    for (const t of tags) {
      const s = str(t)
      if (s) raw.push(s)
    }
  }
  const seen = new Set<string>()
  const labels: string[] = []
  let total = 0
  for (const item of raw) {
    const label = item.replace(/,/g, ' ').replace(/\s+/g, ' ').trim()
    if (!label) continue
    const key = label.toLowerCase()
    if (seen.has(key)) continue
    const nextLen = total + (labels.length ? 1 : 0) + label.length
    if (nextLen > 190) continue
    seen.add(key)
    labels.push(label)
    total = nextLen
  }
  return labels
}

async function fetchJson(url: string, init: RequestInit): Promise<{ res: Response; data: any; text: string }> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 55000)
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

function googleErrorText(data: any, text: string): string {
  const err = str((data as Json)?.error?.message) || str((data as Json)?.error_description) || str((data as Json)?.message) || str(text)
  return err.replace(/\s+/g, ' ').trim().slice(0, 300)
}

function googleErrorMessage(status: number, data: any, text: string): string {
  const detail = googleErrorText(data, text)
  return `Blogger request failed (HTTP ${status}${detail ? `: ${detail}` : ''}).`
}

async function getAccessToken(env: Record<string, string>): Promise<string> {
  const body = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    client_secret: env.GOOGLE_CLIENT_SECRET,
    refresh_token: env.GOOGLE_REFRESH_TOKEN,
    grant_type: 'refresh_token',
  })
  const { res, data } = await fetchJson('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  })
  if (!res.ok) {
    const err = str((data as Json)?.error)
    const desc = str((data as Json)?.error_description)
    const parts = [err ? `error: ${err}` : '', desc ? `error_description: ${desc}` : ''].filter(Boolean).join(', ')
    throw new Error(`Google token request failed (${parts || `HTTP ${res.status}`}) (google_token_error)`)
  }
  const token = str((data as Json)?.access_token)
  if (!token) throw new Error('Could not get Google access token (google_token_error).')
  return token
}

async function supabaseGetPost(env: Record<string, string>, authHeader: string, postId: string): Promise<Json> {
  const url = `${env.SUPABASE_URL}/rest/v1/blog_posts?id=eq.${encodeURIComponent(postId)}&select=*`
  const { res, data } = await fetchJson(url, {
    method: 'GET',
    headers: {
      apikey: env.SUPABASE_ANON_KEY,
      Authorization: authHeader,
      Accept: 'application/json',
    },
  })
  if (res.status === 401) throw new Error('Please log in again.')
  if (!res.ok) throw new Error('Could not load the post. Please try again.')
  const row = Array.isArray(data) ? data[0] : data
  if (!row) throw new Error('Post not found.')
  return row as Json
}

async function supabasePatchPost(env: Record<string, string>, authHeader: string, postId: string, patch: Json, useServiceRole = false): Promise<void> {
  const url = `${env.SUPABASE_URL}/rest/v1/blog_posts?id=eq.${encodeURIComponent(postId)}`
  const key = useServiceRole ? env.SUPABASE_SERVICE_ROLE_KEY : env.SUPABASE_ANON_KEY
  const auth = useServiceRole ? `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` : authHeader
  await fetchJson(url, {
    method: 'PATCH',
    headers: {
      apikey: key,
      Authorization: auth,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal',
    },
    body: JSON.stringify(patch),
  })
}

function isLivePost(post: Json): boolean {
  const status = str(post.status)
  if (status === 'published') return true
  if (status === 'scheduled') {
    const t = Date.parse(str(post.published_at))
    return Number.isFinite(t) && t <= Date.now()
  }
  return false
}

function buildBloggerHtml(post: Json, siteUrl: string): string {
  const title = str(post.title)
  const slug = str(post.slug)
  const excerpt = str(post.excerpt)
  const cover = str(post.cover_image_url)
  const coverAlt = str(post.cover_alt) || title
  const contentHtml = absolutizeHtml(str(post.content_html), siteUrl)
  const publishTarget = str(post.publish_target) || 'portfolio'
  const isBloggerOnly = publishTarget === 'blogger'
  const mode = isBloggerOnly ? 'full' : (str(post.blogger_mode) === 'teaser' ? 'teaser' : 'full')
  const canonical = `${siteUrl}/blog/${encodeURIComponent(slug)}`
  const faq = Array.isArray(post.faq) ? post.faq as Json[] : []

  const parts: string[] = []
  if (cover) {
    const coverSrc = absolutizeHtml(cover, siteUrl)
    parts.push(`<p><img src="${escapeHtml(coverSrc)}" alt="${escapeHtml(coverAlt)}" style="max-width:100%;height:auto;" /></p>`)
  }

  if (mode === 'full') {
    if (!isBloggerOnly) {
      parts.push(`<p>Originally published on <a href="${escapeHtml(canonical)}">my portfolio</a>.</p>`)
    }
    parts.push(contentHtml)
    const cleanFaq = faq
      .map(item => ({ q: str(item?.q), a: str(item?.a) }))
      .filter(item => item.q && item.a)
    if (cleanFaq.length) {
      parts.push('<h2>Frequently Asked Questions</h2>')
      for (const item of cleanFaq) {
        parts.push(`<h3>${escapeHtml(item.q)}</h3>`)
        parts.push(`<p>${escapeHtml(item.a)}</p>`)
      }
    }
    if (isBloggerOnly) {
      parts.push(`<p>More from Sachin Moun: <a href="${escapeHtml(siteUrl)}">my portfolio</a></p>`)
    } else {
      parts.push(`<p><a href="${escapeHtml(canonical)}">Read this article on my website</a></p>`)
    }
  } else {
    if (excerpt) parts.push(`<p>${escapeHtml(excerpt)}</p>`)
    const h2s = extractH2Texts(contentHtml)
    if (h2s.length) {
      parts.push('<p><strong>In this article</strong></p>')
      parts.push('<ul>')
      for (const h of h2s) parts.push(`<li>${escapeHtml(h)}</li>`)
      parts.push('</ul>')
    }
    parts.push(`<p><a href="${escapeHtml(canonical)}" style="display:inline-block;padding:12px 20px;background:#111827;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600;">Read the full article</a></p>`)
    parts.push(`<p>Originally published on <a href="${escapeHtml(canonical)}">my portfolio</a>.</p>`)
  }

  parts.push('<p>By Sachin Moun</p>')
  return parts.filter(Boolean).join('\n')
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  let body: Json = {}
  if (req.method === 'POST') {
    try { body = await req.json() as Json } catch { body = {} }
  }
  const action = str(body.action)
  const postId = str(body.post_id)

  if (req.method !== 'POST') {
    console.log('[blogger-publish]', { action, reason: 'method_not_allowed' })
    return fail('Use POST.', 'method_not_allowed')
  }

  const auth = await verifyAdmin(req)
  if (!auth.ok) {
    console.log('[blogger-publish]', { action, reason: auth.reason })
    return fail(auth.message, auth.reason)
  }
  const email = auth.email
  const authHeader = req.headers.get('Authorization') || req.headers.get('authorization') || ''
  const useServiceRole = auth.via === 'cron'

  if (auth.via !== 'cron' && rateLimitHit(email)) {
    console.log('[blogger-publish]', { action, reason: 'rate_limited' })
    return fail('Too many requests, wait a few minutes (rate_limited).', 'rate_limited')
  }

  const env = {
    GOOGLE_CLIENT_ID: str(Deno.env.get('GOOGLE_CLIENT_ID')),
    GOOGLE_CLIENT_SECRET: str(Deno.env.get('GOOGLE_CLIENT_SECRET')),
    GOOGLE_REFRESH_TOKEN: str(Deno.env.get('GOOGLE_REFRESH_TOKEN')),
    BLOGGER_BLOG_ID: str(Deno.env.get('BLOGGER_BLOG_ID')),
    SITE_URL: normalizeSiteUrl(str(Deno.env.get('SITE_URL'))),
    SUPABASE_URL: str(Deno.env.get('SUPABASE_URL')).replace(/\/+$/, ''),
    SUPABASE_ANON_KEY: str(Deno.env.get('SUPABASE_ANON_KEY')),
    SUPABASE_SERVICE_ROLE_KEY: str(Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')),
  }

  const missingGoogle = (['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REFRESH_TOKEN', 'BLOGGER_BLOG_ID'] as const)
    .filter((name) => !str(env[name]))
  if (missingGoogle.length) {
    console.log('[blogger-publish]', { action, reason: 'missing_secrets' })
    return fail(`Missing secrets: ${missingGoogle.join(', ')} (missing_secrets)`, 'missing_secrets')
  }

  try {
    if (action === 'test') {
      const accessToken = await getAccessToken(env)
      const url = `https://www.googleapis.com/blogger/v3/blogs/${encodeURIComponent(env.BLOGGER_BLOG_ID)}`
      const { res, data, text: raw } = await fetchJson(url, {
        method: 'GET',
        headers: { Authorization: `Bearer ${accessToken}` },
      })
      if (!res.ok) {
        console.log('[blogger-publish]', { action, reason: 'blogger_error' })
        return fail(googleErrorMessage(res.status, data, raw) + ' (blogger_error)', 'blogger_error')
      }
      console.log('[blogger-publish]', { action, reason: 'ok' })
      return ok({
        name: str((data as Json)?.name),
        url: str((data as Json)?.url),
        posts_total: Number(((data as Json)?.posts as Json)?.totalItems || 0),
      })
    }

    if (action !== 'publish') {
      console.log('[blogger-publish]', { action, reason: 'unknown_action' })
      return fail('Unknown action (unknown_action).', 'unknown_action')
    }

    if (!postId) {
      console.log('[blogger-publish]', { action, reason: 'missing_post_id' })
      return fail('Post is missing (missing_post_id).', 'missing_post_id')
    }
    if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) {
      console.log('[blogger-publish]', { action, reason: 'missing_secrets' })
      return fail('Missing secrets: SUPABASE_URL, SUPABASE_ANON_KEY (missing_secrets)', 'missing_secrets')
    }

    if (useServiceRole && !env.SUPABASE_SERVICE_ROLE_KEY) {
      console.log('[blogger-publish]', { action, reason: 'missing_secrets' })
      return fail('Missing secrets: SUPABASE_SERVICE_ROLE_KEY (missing_secrets)', 'missing_secrets')
    }

    const post = await supabaseGetPost(env, authHeader, postId, useServiceRole)
    if (!isLivePost(post)) {
      console.log('[blogger-publish]', { action, reason: 'not_live' })
      return fail('This post is not live yet. Publish it (or wait for schedule time) before posting to Blogger (not_live).', 'not_live')
    }
    if (post.noindex === true) {
      console.log('[blogger-publish]', { action, reason: 'noindex' })
      return fail('This post is hidden from Google (noindex). Turn that off before posting to Blogger (noindex).', 'noindex')
    }
    if (!str(post.content_html)) {
      console.log('[blogger-publish]', { action, reason: 'missing_content' })
      return fail('Open the post in the editor and press Save once (missing_content).', 'missing_content')
    }
    if (!str(post.title)) {
      console.log('[blogger-publish]', { action, reason: 'missing_title' })
      return fail('Post title is empty (missing_title).', 'missing_title')
    }

    const accessToken = await getAccessToken(env)
    const content = buildBloggerHtml(post, env.SITE_URL)
    const labels = cleanLabels(post.category, post.tags)
    const bloggerPostId = str(post.blogger_post_id)
    const forceLive = body.force_live === true || (auth.via === 'cron')
    const wantsDraft = forceLive ? false : post.blogger_draft === true

    const saveError = async (message: string) => {
      await supabasePatchPost(env, authHeader, postId, {
        blogger_error: message.slice(0, 500),
      }, useServiceRole)
    }

    if (!bloggerPostId) {
      const url = `https://www.googleapis.com/blogger/v3/blogs/${encodeURIComponent(env.BLOGGER_BLOG_ID)}/posts?isDraft=${wantsDraft ? 'true' : 'false'}`
      const { res, data, text: raw } = await fetchJson(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          kind: 'blogger#post',
          title: str(post.title),
          content,
          labels,
        }),
      })
      if (!res.ok) {
        const message = googleErrorMessage(res.status, data, raw)
        await saveError(message)
        console.log('[blogger-publish]', { action, reason: 'blogger_error' })
        return fail(message + ' (blogger_error)', 'blogger_error')
      }
      const newId = str((data as Json)?.id)
      const newUrl = str((data as Json)?.url)
      await supabasePatchPost(env, authHeader, postId, {
        blogger_post_id: newId || null,
        blogger_url: newUrl || null,
        blogger_is_live: !wantsDraft,
        blogger_synced_at: new Date().toISOString(),
        blogger_error: null,
      }, useServiceRole)
      console.log('[blogger-publish]', { action, reason: 'ok' })
      return ok({ blogger_post_id: newId, blogger_url: newUrl, blogger_is_live: !wantsDraft })
    }

    const patchUrl = `https://www.googleapis.com/blogger/v3/blogs/${encodeURIComponent(env.BLOGGER_BLOG_ID)}/posts/${encodeURIComponent(bloggerPostId)}`
    const { res, data, text: raw } = await fetchJson(patchUrl, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        kind: 'blogger#post',
        id: bloggerPostId,
        title: str(post.title),
        content,
        labels,
      }),
    })
    if (res.status === 404) {
      await supabasePatchPost(env, authHeader, postId, {
        blogger_post_id: null,
        blogger_url: null,
        blogger_is_live: false,
        blogger_error: 'The Blogger post was deleted, press Post to Blogger again.',
      }, useServiceRole)
      console.log('[blogger-publish]', { action, reason: 'blogger_post_missing' })
      return fail('The Blogger post was deleted, press Post to Blogger again (blogger_post_missing).', 'blogger_post_missing')
    }
    if (!res.ok) {
      const message = googleErrorMessage(res.status, data, raw)
      await saveError(message)
      console.log('[blogger-publish]', { action, reason: 'blogger_error' })
      return fail(message + ' (blogger_error)', 'blogger_error')
    }

    let isLive = post.blogger_is_live === true
    const wasDraft = post.blogger_is_live === false
    if (wasDraft && !wantsDraft) {
      const pubUrl = `https://www.googleapis.com/blogger/v3/blogs/${encodeURIComponent(env.BLOGGER_BLOG_ID)}/posts/${encodeURIComponent(bloggerPostId)}/publish`
      const pub = await fetchJson(pubUrl, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}` },
      })
      if (!pub.res.ok) {
        const message = googleErrorMessage(pub.res.status, pub.data, pub.text)
        await saveError(message)
        console.log('[blogger-publish]', { action, reason: 'blogger_error' })
        return fail(message + ' (blogger_error)', 'blogger_error')
      }
      isLive = true
    }

    const finalUrl = str((data as Json)?.url) || str(post.blogger_url)
    await supabasePatchPost(env, authHeader, postId, {
      blogger_post_id: bloggerPostId,
      blogger_url: finalUrl || null,
      blogger_is_live: isLive || !wantsDraft,
      blogger_synced_at: new Date().toISOString(),
      blogger_error: null,
    }, useServiceRole)
    console.log('[blogger-publish]', { action, reason: 'ok' })
    return ok({ blogger_post_id: bloggerPostId, blogger_url: finalUrl, blogger_is_live: isLive || !wantsDraft })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Something went wrong. Please try again.'
    if (postId && env.SUPABASE_URL && (useServiceRole ? env.SUPABASE_SERVICE_ROLE_KEY : env.SUPABASE_ANON_KEY)) {
      try {
        await supabasePatchPost(env, authHeader, postId, { blogger_error: String(message).slice(0, 500) }, useServiceRole)
      } catch { /* ignore secondary failure */ }
    }
    const reason = /\(google_token_error\)/.test(message) ? 'google_token_error' : 'error'
    console.log('[blogger-publish]', { action, reason })
    const msg = /\([a-z_]+\)\s*$/.test(message) ? message : message + ' (error)'
    return fail(msg, reason)
  }
})
