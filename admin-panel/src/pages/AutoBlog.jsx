import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Check, AlertTriangle, ExternalLink, Eye, Pencil, Play, Plus, RefreshCw, RotateCcw, Search, Sparkles, Trash2, Unlock, Upload, X } from 'lucide-react'
import { marked } from 'marked'
import DOMPurify from 'dompurify'
import { supabase } from '../supabase'
import { Confirm, EmptyState, ErrorBanner, Spinner } from '../components/ui'
import { Field, FormCard, FormGrid, Input, Select, StickyActions, Textarea } from '../components/Form'
import { BLOG_CATEGORIES, mergeCategories, slugifyCategory } from '../config/blogCategories'
import { metaTitleFrom, readingTime, slugify } from '../lib/blogRules'

const SITE_URL = (import.meta.env.VITE_SITE_URL || '').replace(/\/+$/, '')
const IST_TZ = 'Asia/Kolkata'
const MAX_IMAGE_BYTES = 2 * 1024 * 1024
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']
const REVISION_LIMIT = 5
const POST_STATUSES = ['published', 'draft', 'archived', 'scheduled']
const MAX_PREPARE_CALLS = 60

const DEFAULT_IDENTITY = {
  blog_name: 'AI Marketing Notes by Sachin Moun',
  blog_tagline: 'Simple AI-powered digital marketing for beginners',
  blog_about: "I'm Sachin Moun, a digital marketing student at Zed-King Institute, Kaithal. This blog shares simple, beginner-friendly ideas on using AI tools for SEO, content, social media and ads. Posts are written and published automatically by an AI workflow I built as part of my course project."
}

const IDENTITY_KEYS = ['blog_name', 'blog_tagline', 'blog_about']
const INTERVALS = [6, 12, 24, 48, 72]
const SCHEDULE_MODES = [
  { value: 'interval', label: 'Every X hours' },
  { value: 'daily', label: 'Daily at a fixed time' },
  { value: 'exact', label: 'Exact date and time per topic' }
]

const DEFAULT_SETTINGS = {
  enabled: false,
  interval_hours: 24,
  schedule_mode: 'interval',
  daily_time: '09:00',
  daily_start_date: '',
  target_reader: '',
  default_category: '',
  last_run_at: null,
  running: false
}

function formatDateTime(value) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: IST_TZ, month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true
  }).format(date) + ' IST'
}

function relativeTime(value) {
  if (!value) return '—'
  const diff = Date.now() - new Date(value).getTime()
  if (Number.isNaN(diff)) return '—'
  const minutes = Math.floor(diff / 60000)
  if (minutes < 1) return 'Just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  if (days < 7) return `${days}d ago`
  return formatDateTime(value)
}

function topicStatus(status) {
  if (status === 'published') return { label: 'Published', className: 'success' }
  if (status === 'failed') return { label: 'Failed', className: 'danger' }
  return { label: 'Queued', className: 'warning' }
}

function partsInIst(date = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: IST_TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  })
  const parts = Object.fromEntries(fmt.formatToParts(date).filter(p => p.type !== 'literal').map(p => [p.type, p.value]))
  return { year: parts.year, month: parts.month, day: parts.day, hour: parts.hour, minute: parts.minute }
}

function todayIst() {
  const p = partsInIst(new Date())
  return `${p.year}-${p.month}-${p.day}`
}

function istLocalToUtcIso(dateStr, timeStr) {
  if (!dateStr || !timeStr) return null
  const [y, m, d] = dateStr.split('-').map(Number)
  const [hh, mm] = timeStr.split(':').map(Number)
  if (!y || !m || !d || Number.isNaN(hh) || Number.isNaN(mm)) return null
  const guess = new Date(Date.UTC(y, m - 1, d, hh, mm, 0))
  const p = partsInIst(guess)
  const asUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), 0)
  const wantUtc = Date.UTC(y, m - 1, d, hh, mm, 0)
  return new Date(guess.getTime() + (wantUtc - asUtc)).toISOString()
}

function utcIsoToIstInput(value) {
  if (!value) return { date: '', time: '' }
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return { date: '', time: '' }
  const p = partsInIst(date)
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` }
}

function isPastIst(dateStr, timeStr) {
  const iso = istLocalToUtcIso(dateStr, timeStr)
  if (!iso) return false
  return new Date(iso).getTime() < Date.now() - 60000
}

function nextDailyRunIso(settings) {
  const time = settings.daily_time || '09:00'
  const start = settings.daily_start_date || todayIst()
  const now = new Date()
  const today = todayIst()
  let candidateDate = start > today ? start : today
  let iso = istLocalToUtcIso(candidateDate, time)
  if (!iso) return null
  if (new Date(iso).getTime() <= now.getTime()) {
    const d = new Date(`${candidateDate}T00:00:00Z`)
    d.setUTCDate(d.getUTCDate() + 1)
    candidateDate = d.toISOString().slice(0, 10)
    iso = istLocalToUtcIso(candidateDate, time)
  }
  return iso
}

function nextExactRunIso(topics) {
  const times = topics
    .filter(t => t.status === 'queued' && t.scheduled_at)
    .map(t => new Date(t.scheduled_at).getTime())
    .filter(t => !Number.isNaN(t) && t >= Date.now() - 60000)
    .sort((a, b) => a - b)
  return times.length ? new Date(times[0]).toISOString() : null
}

function invokeErrorMessage(error) {
  const status = error?.context?.status || error?.status
  const message = error?.message || ''
  if (status === 404 || /not found|failed to send/i.test(message)) {
    return 'auto-blog function is not deployed yet. Deploy it with: supabase functions deploy auto-blog --no-verify-jwt'
  }
  if (/does not exist|relation|column/i.test(message)) {
    return 'Auto Blog DB is not up to date. Run supabase-auto-blog-v2.sql in the Supabase SQL Editor (after setup).'
  }
  return message || 'Auto Blog request failed'
}

async function runAutoBlog(body = { action: 'run' }) {
  const { data: sessionData } = await supabase.auth.getSession()
  let session = sessionData?.session
  const invoke = (token) => supabase.functions.invoke('auto-blog', {
    body,
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })
  let { data, error } = await invoke(session?.access_token)
  let payload = null
  let message = ''
  if (error) {
    try {
      payload = await error?.context?.json?.()
      message = payload?.message || payload?.error || ''
    } catch { /* ignore unreadable error body */ }
    if (!message) message = error?.message || 'Auto Blog request failed'
    if (/invalid jwt|expired|401/i.test(message) && session?.refresh_token) {
      const refreshed = await supabase.auth.refreshSession()
      const token = refreshed.data?.session?.access_token
      if (token) {
        session = refreshed.data.session
        ;({ data, error } = await invoke(token))
        payload = null
        message = ''
      }
    }
  }
  if (error) {
    if (!message) {
      try {
        payload = await error?.context?.json?.()
        message = payload?.message || payload?.error || ''
      } catch { /* ignore unreadable error body */ }
      if (!message) message = error?.message || 'Auto Blog request failed'
    }
    const err = new Error(message)
    err.payload = payload
    err.reason = payload?.reason || ''
    throw err
  }
  if (!data) throw new Error('Auto Blog request failed (empty response)')
  if (data.ok !== true) {
    const err = new Error(data?.message || data?.error || 'Auto Blog request failed')
    err.payload = data
    err.reason = data?.reason || ''
    throw err
  }
  return data
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const DEFAULT_AGENT = {
  enabled: false,
  mode: 'review',
  run_hour: 9,
  categories: ['AI updates', 'Digital marketing', 'Vibe coding'],
  language: 'English',
  blogger_enabled: true,
  blogger_mode: 'teaser',
  blogger_draft: true,
  use_serpapi: true,
  serp_month: '',
  serp_used: 0,
  last_category_index: 0,
  extra_instructions: '',
  image_style: 'illustration',
  allow_people: false,
  start_date: '',
  publish_time: '09:00',
  interval_days: 1,
  pattern: ['portfolio', 'blogger'],
  lead_hours: 3,
  paused: false
}

const TARGET_LABELS = { portfolio: 'Portfolio', blogger: 'Blogger', both: 'Both' }
const TARGET_CLASS = { portfolio: 'info', blogger: 'warning', both: 'success' }

const STEP_LABELS = {
  topic: 'Choosing topic...',
  research: 'Researching with SerpApi...',
  outline: 'Writing outline...',
  sections: 'Writing article sections...',
  section: 'Writing article sections...',
  seo_fields: 'Creating SEO fields...',
  seo: 'Creating SEO fields...',
  image: 'Finding image on Pixabay...',
  save: 'Saving post...',
}
function stepLabel(step, state) {
  if (step === 'sections' || step === 'section') {
    const idx = Number(state?.section_index || 0)
    const total = Array.isArray(state?.sections) ? state.sections.length : 0
    if (total > 0) return `Writing section ${Math.min(idx + 1, total)} of ${total}...`
    return 'Writing sections...'
  }
  return STEP_LABELS[step] || (step ? `Working: ${step}...` : 'Starting...')
}

function extForFile(file) {
  if (file.type === 'image/png') return 'png'
  if (file.type === 'image/webp') return 'webp'
  return 'jpg'
}

async function uploadTopicImage(file) {
  if (!IMAGE_TYPES.includes(file.type)) throw new Error('Only JPG, PNG or WEBP images are allowed')
  if (file.size > MAX_IMAGE_BYTES) throw new Error('Image is too large. Max size is 2 MB.')
  const safe = file.name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 40) || 'image'
  const path = `auto/${Date.now()}-${safe}.${extForFile(file)}`
  const { error } = await supabase.storage.from('blog-images').upload(path, file, {
    contentType: file.type,
    cacheControl: '31536000',
    upsert: false
  })
  if (error) throw error
  const { data } = supabase.storage.from('blog-images').getPublicUrl(path)
  return data.publicUrl
}

function isValidHttpUrl(value) {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:'
  } catch {
    return false
  }
}

function isHttpsUrl(value) {
  try { return new URL(value).protocol === 'https:' } catch { return false }
}

function asText(value) { return String(value ?? '') }

function cleanFaqItems(items) {
  if (!Array.isArray(items)) return []
  return items.map(item => ({ q: asText(item?.q).trim(), a: asText(item?.a).trim() })).filter(item => item.q || item.a)
}

function cleanTags(value) {
  const raw = Array.isArray(value) ? value : asText(value).split(',')
  const seen = new Set()
  const tags = []
  raw.forEach(item => {
    const tag = asText(item).trim().toLowerCase().replace(/\s+/g, ' ')
    if (!tag || seen.has(tag)) return
    seen.add(tag)
    tags.push(tag)
  })
  return tags
}

function normalizePost(row) {
  return {
    id: row.id,
    title: asText(row.title),
    slug: asText(row.slug),
    excerpt: asText(row.excerpt),
    focus_keyword: asText(row.focus_keyword),
    seo_title: asText(row.seo_title),
    seo_description: asText(row.seo_description),
    category: asText(row.category),
    tags: cleanTags(row.tags),
    target_reader: asText(row.target_reader),
    cover_image_url: asText(row.cover_image_url),
    cover_alt: asText(row.cover_alt),
    cover_source_id: asText(row.cover_source_id),
    content: asText(row.content),
    content_html: asText(row.content_html),
    faq: cleanFaqItems(row.faq),
    facts: Array.isArray(row.facts) ? row.facts : [],
    noindex: !!row.noindex,
    status: asText(row.status) || 'draft',
    published_at: row.published_at || '',
    created_at: row.created_at || null,
    updated_at: row.updated_at || null,
    author: asText(row.author) || 'Sachin Moun',
    reading_time: Number(row.reading_time) || 1,
    auto_generated: !!row.auto_generated,
    sources: Array.isArray(row.sources) ? row.sources : [],
    image_credit: asText(row.image_credit),
  }
}

function countWords(value) {
  const m = asText(value).trim().match(/\S+/g)
  return m ? m.length : 0
}

function postSnapshot(form) {
  return {
    title: form.title,
    slug: form.slug,
    excerpt: form.excerpt,
    focus_keyword: form.focus_keyword,
    seo_title: form.seo_title,
    seo_description: form.seo_description,
    category: form.category,
    tags: cleanTags(form.tags),
    target_reader: form.target_reader,
    cover_image_url: form.cover_image_url,
    cover_alt: form.cover_alt,
    image_credit: form.image_credit || '',
    cover_source_id: form.cover_source_id || '',
    content: form.content,
    faq: cleanFaqItems(form.faq),
    noindex: !!form.noindex,
    status: form.status,
    published_at: form.published_at || null,
    author: form.author || 'Sachin Moun',
    reading_time: Number(form.reading_time) || 1
  }
}

function missingPostWarnings(form) {
  const warnings = []
  if (!asText(form.cover_image_url).trim()) warnings.push('No image')
  if (!asText(form.focus_keyword).trim()) warnings.push('No focus keyword')
  if (!asText(form.category).trim()) warnings.push('No category')
  if (cleanTags(form.tags).length === 0) warnings.push('No tags')
  if (!asText(form.cover_alt).trim()) warnings.push('No alt text')
  if (!asText(form.seo_description).trim()) warnings.push('No meta description')
  return warnings
}

function postDisplayDate(value) {
  if (!value) return '—'
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return '—'
  return new Intl.DateTimeFormat('en-IN', { timeZone: IST_TZ, month: 'short', day: 'numeric', year: 'numeric' }).format(d)
}

function toLocalInput(value) {
  if (!value) return ''
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  const p = partsInIst(d)
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`
}

function localInputToIso(value) {
  if (!value) return null
  const [dateStr, timeStr] = value.split('T')
  return istLocalToUtcIso(dateStr, timeStr)
}

async function invokeAuthedFunction(name, body) {
  const { data: sessionData } = await supabase.auth.getSession()
  let session = sessionData?.session
  if (!session?.access_token) throw new Error('Please log in again (no_session).')
  const invoke = (token) => supabase.functions.invoke(name, { body, headers: { Authorization: `Bearer ${token}` } })
  let { data, error } = await invoke(session.access_token)
  let payload = null
  if (error) { try { payload = await error?.context?.json?.() } catch { /* ignore */ } }
  if ((payload?.reason === 'bad_token' || payload?.reason === 'no_token') && session.refresh_token) {
    const refreshed = await supabase.auth.refreshSession()
    const nextToken = refreshed.data?.session?.access_token
    if (nextToken) { ({ data, error } = await invoke(nextToken)); payload = null }
  }
  if (error) {
    let message = error?.message || 'Request failed.'
    try { const p = payload || await error?.context?.json?.(); if (p?.message) message = p.message; else if (p?.error) message = p.error } catch { /* ignore */ }
    throw new Error(message)
  }
  return data
}

async function invokeAI(body) {
  const data = await invokeAuthedFunction('ai-generate', body)
  if (!data || data.ok !== true) throw new Error(data?.message || data?.error || 'AI request failed')
  return data.data || {}
}

function postValidation(form) {
  const warnings = []
  const errors = []
  const title = asText(form.title).trim()
  const meta = asText(form.seo_description).trim()
  const excerpt = asText(form.excerpt).trim()
  const tags = cleanTags(form.tags)
  const category = asText(form.category).trim()
  const image = asText(form.cover_image_url).trim()
  if (!title) errors.push('Title is required.')
  if (!asText(form.slug).trim()) errors.push('Slug is required.')
  if (image && !isHttpsUrl(image)) errors.push('Image URL must be https.')
  if (title && (title.length < 40 || title.length > 65)) warnings.push(`Title is ${title.length} chars (SEO target 40-65).`)
  if (meta && (meta.length < 140 || meta.length > 160)) warnings.push(`Meta description is ${meta.length} chars (SEO target 140-160).`)
  if (excerpt.length > 200) warnings.push(`Excerpt is ${excerpt.length} chars (max 200).`)
  if (tags.length > 0 && (tags.length < 3 || tags.length > 6)) warnings.push(`Tags count is ${tags.length} (SEO target 3-6).`)
  if (!category) warnings.push('Category is missing.')
  if (category && !category.trim()) warnings.push('Category is missing.')
  return { warnings, errors }
}


class AutoBlogBoundary extends React.Component {
  constructor(props) { super(props); this.state = { error: null } }
  static getDerivedStateFromError(error) { return { error } }
  componentDidCatch(error) { try { console.error('[AutoBlog] render error', error) } catch {} }
  render() {
    if (this.state.error) {
      return (
        <div className="auto-blog-page">
          <div className="page-header"><div><p className="eyebrow">Automation</p><h1 className="page-title">Auto Blog</h1></div></div>
          <div className="error-banner" role="alert" style={{padding:16,margin:16, border:'1px solid #fca5a5', borderRadius:10, background:'#fef2f2'}}>
            <strong>Auto Blog page error</strong>
            <p style={{marginTop:8}}>{String(this.state.error?.message || this.state.error || 'Unknown error')}</p>
            <button type="button" className="button" style={{marginTop:12}} onClick={() => this.setState({ error: null })}>Try again</button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

function AutoBlogInner({ notify }) {
  const [identity, setIdentity] = useState(DEFAULT_IDENTITY)
  const [identityBase, setIdentityBase] = useState(DEFAULT_IDENTITY)
  const [settings, setSettings] = useState(DEFAULT_SETTINGS)
  const [settingsBase, setSettingsBase] = useState(DEFAULT_SETTINGS)
  const [topics, setTopics] = useState([])
  const [runs, setRuns] = useState([])
  const [categories, setCategories] = useState(BLOG_CATEGORIES)
  const [newTopic, setNewTopic] = useState('')
  const [newCategory, setNewCategory] = useState('default')
  const [newScheduledAt, setNewScheduledAt] = useState({ date: '', time: '' })
  const [newImageUrl, setNewImageUrl] = useState('')
  const [newImageAlt, setNewImageAlt] = useState('')
  const [newTargetReader, setNewTargetReader] = useState('')
  const [, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [identityTick, setIdentityTick] = useState(0)
  const [, setSettingsTick] = useState(0)
  const [confirmTopic, setConfirmTopic] = useState(null)
  const [drafts, setDrafts] = useState({})
  const imageInputs = useRef({})

  const [agent, setAgent] = useState(DEFAULT_AGENT)
  const [agentBase, setAgentBase] = useState(DEFAULT_AGENT)
  const [agentRuns, setAgentRuns] = useState([])
  const [agentBusy, setAgentBusy] = useState('')
  const [agentMsg, setAgentMsg] = useState('')
  const [agentMsgType, setAgentMsgType] = useState('ok')
  const [runProgress, setRunProgress] = useState({ active: false, step: '', stepBefore: '', stepAfter: '', message: '', log: [], percent: 0, runId: null, slotId: null, failed: false, stuck: false, reason: '' })
  const [newCategoryName, setNewCategoryName] = useState('')
  const runAbortRef = useRef(false)
  const [diagnostics, setDiagnostics] = useState(null)
  const [diagBusy, setDiagBusy] = useState(false)

  const [posts, setPosts] = useState([])
  const [postsLoading, setPostsLoading] = useState(true)
  const [postQuery, setPostQuery] = useState('')
  const [postStatusFilter, setPostStatusFilter] = useState('all')
  const [missingOnly, setMissingOnly] = useState(false)
  const [editorOpen, setEditorOpen] = useState(false)
  const [editor, setEditor] = useState(null)
  const [editorBase, setEditorBase] = useState(null)
  const [editorOriginalSlug, setEditorOriginalSlug] = useState('')
  const [editorSlugUnlocked, setEditorSlugUnlocked] = useState(false)
  const [editorBusy, setEditorBusy] = useState('')
  const [editorNotice, setEditorNotice] = useState('')
  const [editorTab, setEditorTab] = useState('write')
  const [aiPreview, setAiPreview] = useState(null)
  const [revisions, setRevisions] = useState([])
  const [confirmDeletePost, setConfirmDeletePost] = useState(null)
  const [confirmCloseEditor, setConfirmCloseEditor] = useState(false)
  const editorImageRef = useRef(null)

  const [imagePicker, setImagePicker] = useState({ openFor: '', post: null, candidates: [], loading: false, applyingId: null, query: '', error: '', message: '' })
  const [repeatedCovers, setRepeatedCovers] = useState({ open: false, loading: false, groups: [], error: '' })
  const [slots, setSlots] = useState([])
  const [slotsLoading, setSlotsLoading] = useState(false)
  const [slotBusy, setSlotBusy] = useState('')
  const [slotEdits, setSlotEdits] = useState({})

  const load = async (showSpinner = true) => {
    if (showSpinner) setLoading(true)
    setError('')
    setConfirmTopic(null)
    try {
      const [contentRes, settingsRes, topicsRes, runsRes, categoriesRes, agentRes, agentRunsRes] = await Promise.all([
        supabase.from('site_content').select('key,value').in('key', IDENTITY_KEYS),
        supabase.from('blog_automation_settings').select('*').eq('id', 1).maybeSingle(),
        supabase.from('blog_topics').select('*').order('created_at', { ascending: false }).limit(100),
        supabase.from('blog_runs').select('*').order('created_at', { ascending: false }).limit(20),
        supabase.from('blog_categories').select('name').order('name', { ascending: true }),
        supabase.from('auto_blog_settings').select('*').eq('id', 1).maybeSingle(),
        supabase.from('auto_blog_runs').select('id,started_at,finished_at,status,step,state,topic,post_id,serp_used,image_credit,message,retries').order('started_at', { ascending: false }).limit(20)
      ])
      if (contentRes.error) throw contentRes.error
      if (settingsRes.error) throw settingsRes.error
      if (topicsRes.error) throw topicsRes.error
      if (runsRes.error) throw runsRes.error
      if (categoriesRes.error && !/does not exist|relation/i.test(categoriesRes.error.message || '')) throw categoriesRes.error
      if (agentRes.error && !/does not exist|relation|schema cache/i.test(agentRes.error.message || '')) throw agentRes.error
      if (agentRunsRes.error && !/does not exist|relation|schema cache/i.test(agentRunsRes.error.message || '')) throw agentRunsRes.error

      const map = Object.fromEntries((contentRes.data || []).map(row => [row.key, row.value || '']))
      const nextIdentity = { ...DEFAULT_IDENTITY, ...map }
      setIdentity(nextIdentity)
      setIdentityBase(nextIdentity)

      let nextSettings = settingsRes.data
      if (!nextSettings) {
        const { data, error: insertError } = await supabase
          .from('blog_automation_settings')
          .insert({ id: 1, enabled: false, interval_hours: 24, schedule_mode: 'interval' })
          .select()
          .single()
        if (insertError) throw insertError
        nextSettings = data
      }
      const mergedSettings = {
        ...DEFAULT_SETTINGS,
        ...nextSettings,
        schedule_mode: nextSettings.schedule_mode || 'interval',
        interval_hours: nextSettings.interval_hours || 24
      }
      setSettings(mergedSettings)
      setSettingsBase({
        enabled: !!mergedSettings.enabled,
        interval_hours: mergedSettings.interval_hours || 24,
        schedule_mode: mergedSettings.schedule_mode || 'interval',
        daily_time: mergedSettings.daily_time || '09:00',
        daily_start_date: mergedSettings.daily_start_date || '',
        target_reader: mergedSettings.target_reader || '',
        default_category: mergedSettings.default_category || ''
      })
      setTopics(topicsRes.data || [])
      setRuns(runsRes.data || [])
      setCategories(mergeCategories(categoriesRes.data || []))

      if (agentRes.data) {
        const a = agentRes.data
        const cats = Array.isArray(a.categories) ? a.categories.map(v => String(v || '').trim()).filter(Boolean) : DEFAULT_AGENT.categories
        const nextAgent = {
          ...DEFAULT_AGENT,
          ...a,
          categories: cats.length ? cats : DEFAULT_AGENT.categories,
          run_hour: Number.isFinite(Number(a.run_hour)) ? Number(a.run_hour) : 9,
          serp_used: Number(a.serp_used || 0),
          image_style: ['illustration', 'photo', 'any'].includes(a.image_style) ? a.image_style : 'illustration',
          allow_people: a.allow_people === true,
          start_date: a.start_date || '',
          publish_time: a.publish_time || '09:00',
          interval_days: Number(a.interval_days || 1),
          pattern: Array.isArray(a.pattern) ? a.pattern : (typeof a.pattern === 'string' ? (()=>{try{const p=JSON.parse(a.pattern); return Array.isArray(p)?p:['portfolio','blogger']}catch{return ['portfolio','blogger']}})() : ['portfolio','blogger']),
          lead_hours: Number(a.lead_hours || 3),
          paused: a.paused === true,
        }
        setAgent(nextAgent)
        setAgentBase(nextAgent)
      } else {
        setAgent(DEFAULT_AGENT)
        setAgentBase(DEFAULT_AGENT)
      }
      setAgentRuns(agentRunsRes.data || [])
      await loadSlots()
    } catch (err) {
      console.error('Auto Blog load failed:', err)
      const message = /does not exist|relation|column|schema cache/i.test(err.message || '')
        ? 'Auto Blog DB is not up to date. Run supabase-auto-blog-agent.sql in the Supabase SQL Editor.'
        : err.message || 'Could not load Auto Blog data.'
      setError(message)
    } finally {
      if (showSpinner) setLoading(false)
    }
  }

  const loadPosts = async (showSpinner = true) => {
    if (showSpinner) setPostsLoading(true)
    try {
      const { data, error: e } = await supabase.from('blog_posts').select('*').order('updated_at', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false })
      if (e) throw e
      setPosts((data || []).map(normalizePost))
    } catch (err) {
      console.error('Posts load failed:', err)
      notify(err.message || 'Could not load posts', 'error')
    } finally {
      if (showSpinner) setPostsLoading(false)
    }
  }

  const loadSlots = async (showSpinner = false) => {
    if (showSpinner) setSlotsLoading(true)
    try {
      const { data, error } = await supabase
        .from('auto_blog_slots')
        .select('id,slot_date,scheduled_at,target,category,custom_topic,status,run_id,post_id,message')
        .order('slot_date', { ascending: true })
        .limit(40)
      if (error) {
        if (/does not exist|relation|schema cache/i.test(error.message || '')) { setSlots([]); return }
        throw error
      }
      const rows = (data || []).map(s => ({ ...s, target: TARGET_LABELS[s.target] ? s.target : 'portfolio' }))
      setSlots(rows)
      setSlotEdits(prev => {
        const next = { ...prev }
        rows.forEach(s => { if (!next[s.id]) next[s.id] = { target: s.target, date: (s.slot_date || '').slice(0,10), time: utcIsoToIstInput(s.scheduled_at).time || (agent.publish_time || '09:00'), custom_topic: s.custom_topic || '', category: s.category || '' } })
        return next
      })
    } catch (err) {
      console.error('Slots load failed:', err)
    } finally {
      if (showSpinner) setSlotsLoading(false)
    }
  }

  const refreshSchedule = async () => {
    await Promise.all([load(false), loadSlots(false), loadPosts(false)])
  }

  const runSlotAction = async (action, body = {}, busyKey = action) => {
    setSlotBusy(busyKey)
    setAgentMsg('')
    try {
      const data = await runAutoBlog({ action, ...body })
      setAgentMsgType('ok')
      setAgentMsg(data.message || 'Done.')
      await refreshSchedule()
      return data
    } catch (err) {
      setAgentMsgType('error')
      setAgentMsg(err.message || 'Action failed.')
      return null
    } finally {
      setSlotBusy('')
    }
  }

  const saveSlotEdit = async (slot) => {
    const edit = slotEdits[slot.id] || {}
    await runSlotAction('slot_update', { id: slot.id, target: edit.target, slot_date: edit.date, time: edit.time, custom_topic: edit.custom_topic || '', category: edit.category || '' }, `save-${slot.id}`)
  }

  const approveSlot = async (slot) => { await runSlotAction('slot_approve', { id: slot.id }, `approve-${slot.id}`) }
  const skipSlot = async (slot) => { await runSlotAction('slot_skip', { id: slot.id }, `skip-${slot.id}`) }
  const postNowSlot = async (slot) => { await runSlotAction('slot_post_now', { id: slot.id }, `postnow-${slot.id}`) }

  const appendRunLog = (line) => setRunProgress(prev => {
    const next = (prev.log || []).concat([line]).slice(-40)
    return { ...prev, log: next }
  })

  const runPrepareLoop = async (slot, { resume = false, runId = null } = {}) => {
    if (!slot?.id) return
    runAbortRef.current = false
    setSlotBusy(`prepare-${slot.id}`)
    setAgentBusy('run')
    setAgentMsg('')
    setRunProgress({ active: true, step: 'starting', stepBefore: '', stepAfter: '', message: resume ? 'Resuming...' : 'Starting prepare...', log: [resume ? `Resuming ${slot.slot_date || ''}...` : `Starting prepare for ${slot.slot_date || 'slot'}...`], percent: 5, runId: runId || null, slotId: slot.id, failed: false, stuck: false, reason: '' })
    let attempt429 = 0
    let activeRunId = runId || null
    let lastStepKey = ''
    let sameStepCalls = 0
    let stopped = null
    try {
      for (let i = 0; i < MAX_PREPARE_CALLS; i++) {
        if (runAbortRef.current) { stopped = { message: 'Stopped by user.', reason: 'aborted', stuck: false }; break }
        let data
        try {
          data = await runAutoBlog({ action: 'prepare', slot_id: slot.id, ...(activeRunId ? { run_id: activeRunId } : {}) })
        } catch (e) {
          const p = e?.payload || {}
          const msg = e?.message || 'Prepare failed.'
          const reason = e?.reason || p?.reason || ''
          const rateLimited = p?.rate_limited || reason === 'groq_rate_limited' || /429|rate limit/i.test(msg)
          if (p?.run_id && !activeRunId) activeRunId = p.run_id
          const pb = p?.step_before || ''
          const pa = p?.step_after || ''
          setRunProgress(prev => ({ ...prev, log: (prev.log || []).concat([`[${pb || '?'} → ${pa || '?'}] Error: ${msg}${reason ? ` (${reason})` : ''}`]).slice(-40) }))
          if (rateLimited && attempt429 < 3) {
            attempt429 += 1
            const waitMs = Number(p?.retry_after_ms) || 20000
            setRunProgress(prev => ({ ...prev, active: true, message: `Groq rate limit (429). Waiting 20s then retrying same step (${attempt429}/3)...`, failed: false, reason: 'groq_rate_limited' }))
            await sleep(waitMs)
            continue
          }
          stopped = { message: msg, reason: reason || 'error', stuck: true, stepBefore: pb, stepAfter: pa, runId: p?.run_id || activeRunId }
          break
        }

        attempt429 = 0
        if (!activeRunId && data?.run_id) activeRunId = data.run_id
        const stepBefore = String(data?.step_before || '')
        const stepAfter = String(data?.step_after || data?.step || '')
        const state = data?.state || {}
        const serverMsg = data?.message || ''
        const label = stepLabel(stepAfter, state)
        const total = Number(data?.sections_total) || (Array.isArray(state?.sections) ? state.sections.length : 0)
        const idx = Number.isFinite(Number(data?.section_index)) ? Number(data.section_index) : Number(state?.section_index || 0)
        let percent = 10
        if (stepAfter === 'topic') percent = 10
        else if (stepAfter === 'research') percent = 20
        else if (stepAfter === 'outline') percent = 30
        else if (stepAfter === 'sections' || stepAfter === 'section') percent = 30 + Math.round((total ? (idx / Math.max(total, 1)) : 0) * 45)
        else if (stepAfter === 'seo_fields' || stepAfter === 'seo') percent = 80
        else if (stepAfter === 'image') percent = 90
        else if (stepAfter === 'save') percent = 98
        const status = String(data?.status || data?.slot_status || '')
        if (['done', 'needs_approval', 'failed', 'published', 'ready'].includes(status) || data?.done === true) percent = 100

        const stepKey = `${stepAfter}|${stepAfter === 'sections' || stepAfter === 'section' ? idx : ''}|${serverMsg}`
        if (stepAfter && stepKey === lastStepKey) sameStepCalls += 1
        else { sameStepCalls = stepAfter ? 1 : 0; lastStepKey = stepKey }

        const logLine = `[${stepBefore || '?'} → ${stepAfter || '?'}] ${serverMsg || label}`
        setRunProgress(prev => ({
          active: !(data?.done === true || ['done', 'needs_approval', 'failed', 'published', 'ready'].includes(status)),
          step: stepAfter,
          stepBefore,
          stepAfter,
          message: serverMsg || label,
          log: (prev.log || []).concat([logLine]).slice(-40),
          percent,
          runId: data?.run_id || prev.runId,
          slotId: slot.id,
          failed: status === 'failed' || data?.ok === false,
          stuck: false,
          reason: data?.reason || prev.reason || '',
        }))

        if (sameStepCalls >= 3 && !(data?.done === true || ['done', 'needs_approval', 'failed', 'published', 'ready'].includes(status))) {
          stopped = { message: serverMsg || `Step ${stepAfter || 'unknown'} did not advance.`, reason: data?.reason || 'step_stuck', stuck: true, stepBefore, stepAfter }
          break
        }
        if (data?.rate_limited) {
          attempt429 += 1
          if (attempt429 > 3) { stopped = { message: serverMsg || 'Rate limited.', reason: 'groq_rate_limited', stuck: true, stepBefore, stepAfter }; break }
          await sleep(Number(data?.retry_after_ms) || 20000)
          continue
        }
        if (data?.skipped === 'locked') {
          appendRunLog('Locked by another step. Waiting...')
          await sleep(800)
          continue
        }
        if (data?.done === true || ['done', 'needs_approval', 'failed', 'published', 'ready'].includes(status)) {
          const postId = data?.post_id || data?.state?.saved_post_id
          if (status === 'failed' || data?.ok === false || (!postId && status !== 'published')) {
            stopped = { message: serverMsg || 'Run failed.', reason: data?.reason || 'failed', stuck: true, stepBefore, stepAfter }
            break
          }
          if (status === 'published') {
            setAgentMsgType('ok')
            setAgentMsg(serverMsg || 'Slot is already published.')
            await Promise.all([load(false), loadSlots(false), loadPosts(false)])
            return
          }
          setRunProgress(prev => ({ ...prev, active: true, step: 'publish', message: 'Prepare done. Publishing automatically...', percent: 99, log: (prev.log || []).concat(['Prepare done. Publishing automatically...']).slice(-40) }))
          try {
            const pub = await runAutoBlog({ action: 'slot_post_now', id: slot.id })
            const pubMsg = Number(pub?.published) > 0 ? 'Prepared and published automatically.' : `Prepared. Publish pending: ${pub?.results?.[0]?.error || 'use Post now'}`
            setAgentMsgType('ok')
            setAgentMsg(pubMsg)
            notify(pubMsg)
            setRunProgress(prev => ({ ...prev, active: false, step: 'published', message: pubMsg, percent: 100, log: (prev.log || []).concat([pubMsg]).slice(-40) }))
          } catch (e) {
            const pubErr = e?.message || 'Could not publish automatically. Use Post now.'
            setAgentMsgType('error')
            setAgentMsg(pubErr)
            notify(pubErr, 'error')
            setRunProgress(prev => ({ ...prev, active: false, failed: true, message: pubErr, log: (prev.log || []).concat([`Publish error: ${pubErr}`]).slice(-40) }))
          }
          await Promise.all([load(false), loadSlots(false), loadPosts(false)])
          return
        }
        await sleep(150)
      }
      if (stopped) {
        setRunProgress(prev => ({
          ...prev,
          active: false,
          failed: true,
          stuck: !!stopped.stuck,
          message: stopped.message,
          reason: stopped.reason || prev.reason || '',
          stepBefore: stopped.stepBefore || prev.stepBefore,
          stepAfter: stopped.stepAfter || prev.stepAfter,
          runId: stopped.runId || activeRunId || prev.runId,
          log: (prev.log || []).concat([`Stopped: ${stopped.message}${stopped.reason ? ` (${stopped.reason})` : ''}`]).slice(-40),
        }))
        if (stopped.stuck) {
          setAgentMsgType('error')
          setAgentMsg(stopped.message)
          notify(stopped.message, 'error')
        }
      } else if (runAbortRef.current) {
        setRunProgress(prev => ({ ...prev, active: false, message: 'Stopped.', log: (prev.log || []).concat(['Stopped by user.']).slice(-40) }))
      } else {
        setRunProgress(prev => ({ ...prev, active: false, failed: true, stuck: true, message: 'Stopped before finish. You can resume.', log: (prev.log || []).concat(['Stopped before finish. Click Retry this step or Reset stuck run.']).slice(-40) }))
      }
    } finally {
      setAgentBusy('')
      setSlotBusy('')
      await Promise.all([load(false), loadSlots(false), loadPosts(false)])
    }
  }

  const prepareSlot = async (slot) => { await runPrepareLoop(slot, { resume: false }) }
  const retryCurrentStep = async () => {
    const slot = slots.find(s => s.id === runProgress.slotId)
    if (!slot) { notify('Slot not found. Refresh and try Prepare now.', 'error'); return }
    await runPrepareLoop(slot, { resume: true, runId: runProgress.runId || slot.run_id || null })
  }
  const resumePrepare = async () => {
    const slot = slots.find(s => s.id === runProgress.slotId)
    if (slot) { await runPrepareLoop(slot, { resume: true, runId: runProgress.runId || slot.run_id || null }); return }
    if (runProgress.slotId) { notify('Slot not found. Refresh and try Prepare now.', 'error'); return }
    await startRun()
  }

  const resetStuckSlot = async (slot) => {
    if (!slot?.id) return
    setSlotBusy(`reset-${slot.id}`)
    try {
      const data = await runAutoBlog({ action: 'reset_stuck', slot_id: slot.id, ...(slot.run_id || runProgress.runId ? { run_id: slot.run_id || runProgress.runId } : {}) })
      notify(data.message || 'Stuck run cleared')
      setRunProgress(prev => ({ ...prev, active: false, failed: false, stuck: false, message: 'Stuck run cleared. Ready to prepare again.' }))
      await Promise.all([load(false), loadSlots(false)])
    } catch (err) {
      notify(err.message || 'Could not reset slot', 'error')
    } finally {
      setSlotBusy('')
    }
  }

  const skipPastSlots = async () => {
    setSlotBusy('skip-past')
    try {
      const data = await runAutoBlog({ action: 'skip_past_slots' })
      notify(data.message || 'Done')
      await loadSlots(false)
    } catch (err) {
      notify(err.message || 'Could not skip past slots', 'error')
    } finally {
      setSlotBusy('')
    }
  }

  const runDiagnostics = async () => {
    setDiagBusy(true)
    try {
      const data = await runAutoBlog({ action: 'diagnostics' })
      setDiagnostics(data)
    } catch (err) {
      setDiagnostics({ ok: false, message: err.message || 'Diagnostics failed', checks: [{ name: 'diagnostics', ok: false, message: err.message || 'Diagnostics failed', reason: err.reason || 'error' }] })
    } finally {
      setDiagBusy(false)
    }
  }

  const openImagePicker = async (post, customQuery = '') => {
    if (!post?.id) return
    setImagePicker({ openFor: post.id, post, candidates: [], loading: true, applyingId: null, query: customQuery, error: '', message: '' })
    try {
      const data = await runAutoBlog({
        action: 'image_candidates',
        post_id: post.id,
        title: post.title || '',
        focus_keyword: post.focus_keyword || '',
        category: post.category || '',
        query: customQuery || '',
      })
      setImagePicker(current => ({ ...current, openFor: post.id, post, loading: false, candidates: Array.isArray(data.candidates) ? data.candidates : [], message: data.message || '', error: '' }))
    } catch (err) {
      setImagePicker(current => ({ ...current, openFor: post.id, post, loading: false, error: err.message || 'Could not load image options', candidates: [] }))
    }
  }

  const applyImageCandidate = async (post, candidate) => {
    if (!post?.id || !candidate?.id) return
    setImagePicker(current => ({ ...current, applyingId: candidate.id, error: '' }))
    try {
      const data = await runAutoBlog({ action: 'image_apply', post_id: post.id, pixabay_id: candidate.id })
      const patch = {
        cover_image_url: data.cover_image_url || post.cover_image_url,
        cover_source_id: data.cover_source_id || String(candidate.id),
        cover_alt: data.cover_alt || post.cover_alt,
        image_credit: data.image_credit || post.image_credit,
      }
      setPosts(current => current.map(p => p.id === post.id ? { ...p, ...patch } : p))
      setEditor(current => current?.id === post.id ? { ...current, ...patch } : current)
      setEditorBase(current => current?.id === post.id ? { ...current, ...patch } : current)
      setImagePicker(current => ({ ...current, openFor: '', post: null, candidates: [], applyingId: null, message: data.message || 'Image updated' }))
      notify('Cover image updated')
    } catch (err) {
      setImagePicker(current => ({ ...current, applyingId: null, error: err.message || 'Could not apply image' }))
    }
  }

  const scanRepeatedCovers = async () => {
    setRepeatedCovers({ open: true, loading: true, groups: [], error: '' })
    try {
      let data = null
      let error = null
      ;({ data, error } = await supabase.from('blog_posts').select('id,title,slug,status,cover_image_url,cover_source_id,cover_alt,image_credit,updated_at,category,focus_keyword').order('updated_at', { ascending: false }).limit(500))
      if (error) {
        const fallback = await supabase.from('blog_posts').select('id,title,slug,status,cover_image_url,cover_alt,image_credit,updated_at,category,focus_keyword').order('updated_at', { ascending: false }).limit(500)
        data = fallback.data
        error = fallback.error
      }
      if (error) throw error
      const rows = data || []
      const byKey = new Map()
      for (const row of rows) {
        const sid = asText(row.cover_source_id).trim()
        const url = asText(row.cover_image_url).trim()
        const key = sid ? `id:${sid}` : (url ? `url:${url}` : '')
        if (!key) continue
        if (!byKey.has(key)) byKey.set(key, { key, cover_source_id: sid, cover_image_url: url, posts: [] })
        byKey.get(key).posts.push(row)
      }
      const groups = Array.from(byKey.values()).filter(g => g.posts.length > 1).sort((a, b) => b.posts.length - a.posts.length)
      setRepeatedCovers({ open: true, loading: false, groups, error: '' })
    } catch (err) {
      setRepeatedCovers({ open: true, loading: false, groups: [], error: err.message || 'Could not scan covers' })
    }
  }

  useEffect(() => { load(); loadPosts() }, [])

  const identityDirty = useMemo(
    () => IDENTITY_KEYS.some(key => (identity[key] || '') !== (identityBase[key] || '')),
    [identity, identityBase]
  )
  const settingsDirty = useMemo(
    () => !!settings.enabled !== settingsBase.enabled
      || Number(settings.interval_hours) !== Number(settingsBase.interval_hours)
      || (settings.schedule_mode || 'interval') !== (settingsBase.schedule_mode || 'interval')
      || (settings.daily_time || '') !== (settingsBase.daily_time || '')
      || (settings.daily_start_date || '') !== (settingsBase.daily_start_date || '')
      || (settings.target_reader || '') !== (settingsBase.target_reader || '')
      || (settings.default_category || '') !== (settingsBase.default_category || ''),
    [settings, settingsBase]
  )

  const nextRun = useMemo(() => {
    if (!settings.enabled) return null
    const mode = settings.schedule_mode || 'interval'
    if (mode === 'daily') {
      const iso = nextDailyRunIso(settings)
      return iso ? formatDateTime(iso) : 'Set a daily time'
    }
    if (mode === 'exact') {
      const iso = nextExactRunIso(topics)
      return iso ? formatDateTime(iso) : 'No queued topic with a due date'
    }
    if (!settings.last_run_at) return 'Due now'
    const next = new Date(settings.last_run_at).getTime() + Math.max(Number(settings.interval_hours) || 24, 1) * 3600000
    return formatDateTime(new Date(next).toISOString())
  }, [settings, topics])

  const counts = useMemo(() => ({
    queued: topics.filter(row => row.status === 'queued').length,
    published: topics.filter(row => row.status === 'published').length,
    failed: topics.filter(row => row.status === 'failed').length
  }), [topics])

  const agentDirty = useMemo(() => JSON.stringify({
    enabled: !!agent.enabled, mode: agent.mode, run_hour: Number(agent.run_hour), categories: agent.categories || [], language: agent.language,
    blogger_enabled: !!agent.blogger_enabled, blogger_mode: agent.blogger_mode, blogger_draft: !!agent.blogger_draft,
    use_serpapi: !!agent.use_serpapi, extra_instructions: agent.extra_instructions || '', image_style: agent.image_style || 'illustration', allow_people: !!agent.allow_people,
    start_date: agent.start_date || '', publish_time: agent.publish_time || '09:00', interval_days: Number(agent.interval_days || 1), pattern: agent.pattern || [], lead_hours: Number(agent.lead_hours || 3), paused: !!agent.paused
  }) !== JSON.stringify({
    enabled: !!agentBase.enabled, mode: agentBase.mode, run_hour: Number(agentBase.run_hour), categories: agentBase.categories || [], language: agentBase.language,
    blogger_enabled: !!agentBase.blogger_enabled, blogger_mode: agentBase.blogger_mode, blogger_draft: !!agentBase.blogger_draft,
    use_serpapi: !!agentBase.use_serpapi, extra_instructions: agentBase.extra_instructions || '', image_style: agentBase.image_style || 'illustration', allow_people: !!agentBase.allow_people,
    start_date: agentBase.start_date || '', publish_time: agentBase.publish_time || '09:00', interval_days: Number(agentBase.interval_days || 1), pattern: agentBase.pattern || [], lead_hours: Number(agentBase.lead_hours || 3), paused: !!agentBase.paused
  }), [agent, agentBase])

  const pendingAgentPosts = useMemo(() => {
    return posts.filter(p => p.auto_generated && p.status === 'draft')
  }, [posts])

  const autoRunMap = useMemo(() => {
    const m = new Map()
    for (const r of agentRuns) { if (r.post_id) m.set(r.post_id, r) }
    return m
  }, [agentRuns])

  const setSetting = (key, value) => setSettings(current => ({ ...current, [key]: value }))

  const saveIdentity = async () => {
    setBusy('identity')
    try {
      const payload = IDENTITY_KEYS.map(key => ({ key, value: identity[key] || '' }))
      const { error: saveError } = await supabase.from('site_content').upsert(payload)
      if (saveError) throw saveError
      setIdentityBase({ ...identity })
      setIdentityTick(tick => tick + 1)
      notify('Blog identity saved')
    } catch (err) {
      notify(err.message || 'Could not save blog identity', 'error')
    } finally {
      setBusy('')
    }
  }

  const saveSettings = async () => {
    if ((settings.schedule_mode || 'interval') === 'daily' && !settings.daily_time) {
      notify('Pick a daily time first.', 'error')
      return
    }
    setBusy('settings')
    try {
      const interval = Math.max(1, Number(settings.interval_hours) || 24)
      const patch = {
        enabled: !!settings.enabled,
        interval_hours: interval,
        schedule_mode: settings.schedule_mode || 'interval',
        daily_time: settings.daily_time || null,
        daily_start_date: settings.daily_start_date || null,
        target_reader: (settings.target_reader || '').trim() || null,
        default_category: (settings.default_category || '').trim() || null,
        updated_at: new Date().toISOString()
      }
      const { error: saveError } = await supabase.from('blog_automation_settings').update(patch).eq('id', 1)
      if (saveError) throw saveError
      setSettings(current => ({ ...current, ...patch, daily_start_date: patch.daily_start_date || '', target_reader: patch.target_reader || '', default_category: patch.default_category || '' }))
      setSettingsBase({
        enabled: !!patch.enabled,
        interval_hours: interval,
        schedule_mode: patch.schedule_mode,
        daily_time: patch.daily_time || '09:00',
        daily_start_date: patch.daily_start_date || '',
        target_reader: patch.target_reader || '',
        default_category: patch.default_category || ''
      })
      setSettingsTick(t => t + 1)
      notify('Automation settings saved')
    } catch (err) {
      notify(err.message || 'Could not save settings', 'error')
    } finally {
      setBusy('')
    }
  }

  const addTopic = async (e) => {
    e.preventDefault()
    const topic = newTopic.trim()
    if (!topic) return
    if (mode === 'exact') {
      if (!newScheduledAt.date || !newScheduledAt.time) { notify('Pick a publish date and time (IST) for this topic.', 'error'); return }
      if (isPastIst(newScheduledAt.date, newScheduledAt.time)) { notify('That time is in the past (IST).', 'error'); return }
    }
    if (newImageUrl.trim() && !isValidHttpUrl(newImageUrl.trim())) { notify('Image URL must be a valid http(s) URL.', 'error'); return }
    setBusy('topic')
    try {
      const payload = {
        topic,
        status: 'queued',
        category: newCategory === 'default' || newCategory === 'ai' ? null : newCategory,
        target_reader: newTargetReader.trim() || null,
        image_url: newImageUrl.trim() || null,
        image_alt: newImageAlt.trim() || null,
        scheduled_at: mode === 'exact' ? istLocalToUtcIso(newScheduledAt.date, newScheduledAt.time) : null
      }
      const { error: insertError } = await supabase.from('blog_topics').insert(payload)
      if (insertError) throw insertError
      setNewTopic('')
      setNewCategory('default')
      setNewTargetReader('')
      setNewImageUrl('')
      setNewImageAlt('')
      setNewScheduledAt({ date: '', time: '' })
      notify('Topic added')
      await load(false)
    } catch (err) {
      notify(err.message || 'Could not add topic', 'error')
    } finally {
      setBusy('')
    }
  }

  const askNewCategory = async (onPick) => {
    const name = window.prompt('New category name')
    if (!name) return
    const clean = name.trim()
    if (!clean) return
    const slug = slugifyCategory(clean) || `category-${Date.now().toString(36)}`
    const { data, error } = await supabase.from('blog_categories').insert({ name: clean, slug }).select('name').single()
    if (error) {
      if (/duplicate|unique/i.test(error.message || '')) {
        setCategories(prev => mergeCategories(prev, [clean]))
        onPick(clean)
        return
      }
      if (/does not exist|relation/i.test(error.message || '')) {
        setCategories(prev => mergeCategories(prev, [clean]))
        onPick(clean)
        notify('Category added locally. Run supabase-blog-edit.sql to save categories in DB.', 'error')
        return
      }
      notify(error.message || 'Could not create category', 'error')
      return
    }
    const saved = data?.name || clean
    setCategories(prev => mergeCategories(prev, [saved]))
    onPick(saved)
    notify('Category created')
  }

  const setAgentField = (key, value) => setAgent(current => ({ ...current, [key]: value }))

  const saveAgentSettings = async () => {
    setAgentBusy('save')
    try {
      const payload = {
        id: 1,
        enabled: !!agent.enabled,
        mode: agent.mode === 'auto' ? 'auto' : 'review',
        run_hour: Math.min(23, Math.max(0, Number(agent.run_hour) || 9)),
        categories: (agent.categories || []).map(v => String(v || '').trim()).filter(Boolean),
        language: (agent.language || 'English').trim() || 'English',
        blogger_enabled: !!agent.blogger_enabled,
        blogger_mode: agent.blogger_mode === 'full' ? 'full' : 'teaser',
        blogger_draft: !!agent.blogger_draft,
        use_serpapi: !!agent.use_serpapi,
        extra_instructions: (agent.extra_instructions || '').trim() || null,
        image_style: ['illustration', 'photo', 'any'].includes(agent.image_style) ? agent.image_style : 'illustration',
        allow_people: !!agent.allow_people,
        start_date: agent.start_date || null,
        publish_time: agent.publish_time || '09:00',
        interval_days: Math.max(1, Math.min(30, Number(agent.interval_days) || 1)),
        pattern: Array.isArray(agent.pattern) && agent.pattern.length ? agent.pattern : ['portfolio', 'blogger'],
        lead_hours: Math.max(1, Math.min(24, Number(agent.lead_hours) || 3)),
        paused: !!agent.paused,
        updated_at: new Date().toISOString(),
      }
      if (!payload.categories.length) { notify('Add at least 1 category.', 'error'); return }
      const { error } = await supabase.from('auto_blog_settings').upsert(payload, { onConflict: 'id' })
      if (error) throw error
      setAgent(payload)
      setAgentBase(payload)
      notify('Auto-blog agent settings saved')
    } catch (err) {
      notify(err.message || 'Could not save agent settings', 'error')
    } finally {
      setAgentBusy('')
    }
  }

  const addAgentCategory = () => {
    const name = newCategoryName.trim()
    if (!name) return
    if (name.length > 40) { notify('Category name is too long (max 40 chars).', 'error'); return }
    if ((agent.categories || []).length >= 10) { notify('Maximum 10 categories.', 'error'); return }
    if ((agent.categories || []).some(c => String(c || '').trim().toLowerCase() === name.toLowerCase())) { setNewCategoryName(''); notify('Category already exists.'); return }
    setAgent(c => ({ ...c, categories: [...(c.categories || []), name] }))
    setNewCategoryName('')
  }
  const removeAgentCategory = (name) => {
    const target = String(name || '').trim().toLowerCase()
    const list = agent.categories || []
    if (list.length <= 1) { notify('Keep at least one category.', 'error'); return }
    const next = list.filter(x => String(x || '').trim().toLowerCase() !== target)
    if (next.length === list.length) return
    setAgent(c => ({ ...c, categories: next }))
  }

  const runAgentAction = async (action) => {
    setAgentBusy(action)
    setAgentMsg('')
    try {
      const data = await runAutoBlog({ action })
      const msg = data?.message || (action === 'status' ? 'Status loaded.' : 'Done.')
      setAgentMsg(msg)
      setAgentMsgType('ok')
      notify(msg)
      if (data?.settings) {
        const s = data.settings
        setAgent(current => ({ ...current, ...s, categories: Array.isArray(s.categories) ? s.categories : current.categories }))
      }
      await Promise.all([load(false), loadPosts(false)])
      return data
    } catch (err) {
      const msg = err.message || 'Action failed'
      setAgentMsg(msg)
      setAgentMsgType('error')
      notify(msg, 'error')
      return null
    } finally {
      setAgentBusy('')
    }
  }

  const startRun = async () => {
    runAbortRef.current = false
    setAgentBusy('run')
    setAgentMsg('')
    setRunProgress({ active: true, step: 'starting', message: 'Starting agent...', log: ['Starting agent...'], percent: 5, runId: null, slotId: null, failed: false, reason: '' })
    let attempt429 = 0
    try {
      for (let i = 0; i < MAX_PREPARE_CALLS; i++) {
        if (runAbortRef.current) break
        let data
        try {
          data = await runAutoBlog({ action: 'run' })
        } catch (e) {
          const p = e?.payload || {}
          const msg = e?.message || 'Run failed'
          const reason = e?.reason || p?.reason || ''
          const rateLimited = p?.rate_limited || reason === 'groq_rate_limited' || /429|rate limit/i.test(msg)
          if (rateLimited && attempt429 < 3) {
            attempt429++
            setRunProgress(prev => ({ ...prev, active: true, message: `Groq rate limit (429). Waiting 20s then retrying (${attempt429}/3)...`, log: (prev.log || []).concat([`Rate limit (429). Waiting 20s (${attempt429}/3)...`]).slice(-40), reason: 'groq_rate_limited' }))
            await sleep(20000)
            continue
          }
          setRunProgress(prev => ({ ...prev, active: false, failed: true, reason: reason || 'error', message: msg, log: (prev.log || []).concat([`[${p?.step_before || '?'} → ${p?.step_after || '?'}] Error: ${msg}${reason ? ` (${reason})` : ''}`]).slice(-40) }))
          setAgentMsgType('error'); setAgentMsg(msg); notify(msg, 'error')
          await Promise.all([load(false), loadSlots(false), loadPosts(false)])
          return
        }
        attempt429 = 0
        const stepBefore = String(data?.step_before || '')
        const step = String(data?.step_after || data?.step || '')
        const state = data?.state || data?.settings?.state || {}
        const serverMsg = data?.message || ''
        const label = stepLabel(step, state)
        const total = Array.isArray(state?.sections) ? state.sections.length : 0
        const idx = Number(state?.section_index || 0)
        let percent = 10
        if (step === 'topic') percent = 10
        else if (step === 'research') percent = 20
        else if (step === 'outline') percent = 30
        else if (step === 'sections' || step === 'section') percent = 30 + Math.round((total ? (idx / Math.max(total,1)) : 0) * 45)
        else if (step === 'seo_fields' || step === 'seo') percent = 80
        else if (step === 'image') percent = 90
        else if (step === 'save') percent = 98
        const status = String(data?.status || '')
        if (['done', 'needs_approval', 'failed'].includes(status)) percent = 100
        const logLine = `[${stepBefore || '?'} → ${step || '?'}] ${serverMsg || label}`
        setRunProgress(prev => ({
          active: !(['done', 'needs_approval', 'failed', 'skipped'].includes(status) || data?.skipped || data?.done === true),
          step,
          stepBefore,
          stepAfter: step,
          message: serverMsg || label,
          log: logLine ? (prev.log || []).concat([logLine]).slice(-40) : (prev.log || []),
          percent,
          runId: data?.run_id || prev.runId,
          slotId: data?.slot_id || prev.slotId,
          failed: status === 'failed' || data?.ok === false,
          reason: data?.reason || prev.reason || '',
        }))

        if (data?.rate_limited) {
          attempt429++
          if (attempt429 > 3) break
          setRunProgress(prev => ({ ...prev, message: `Rate limited (429). Waiting 20s (${attempt429}/3)...` }))
          await sleep(Number(data?.retry_after_ms) || 20000)
          continue
        }
        if (data?.skipped === 'locked') { appendRunLog('Locked by another step. Waiting 3s...'); await sleep(3000); continue }
        if (['done', 'needs_approval', 'failed'].includes(status) || data?.done === true) {
          setAgentMsgType(status === 'failed' ? 'error' : 'ok')
          setAgentMsg(serverMsg || (status === 'needs_approval' ? 'Draft ready for review.' : 'Done.'))
          await Promise.all([load(false), loadPosts(false), loadSlots(false)])
          return
        }
        if (data?.skipped) {
          setRunProgress(prev => ({ ...prev, active: false, message: serverMsg || 'Skipped.', percent: 100 }))
          setAgentMsgType('ok'); setAgentMsg(serverMsg || 'Skipped.')
          await Promise.all([load(false), loadSlots(false)])
          return
        }
        await sleep(1200)
      }
      if (runAbortRef.current) setRunProgress(prev => ({ ...prev, active: false, message: 'Stopped.' }))
      else setRunProgress(prev => ({ ...prev, active: false, failed: true, message: 'Stopped before finish. You can resume.', log: (prev.log || []).concat(['Stopped before finish. Click Resume.']).slice(-40) }))
    } catch (err) {
      const msg = err.message || 'Run failed'
      setRunProgress(prev => ({ ...prev, active: false, failed: true, reason: err?.reason || 'error', message: msg, log: (prev.log || []).concat([`Error: ${msg}`]).slice(-40) }))
      setAgentMsgType('error'); setAgentMsg(msg); notify(msg, 'error')
      await load(false)
    } finally {
      setAgentBusy('')
      await Promise.all([loadPosts(false), loadSlots(false)])
    }
  }


  const approveAgentPost = async (post) => {
    setAgentBusy(`approve-${post.id}`)
    try {
      const { error } = await supabase.from('blog_posts').update({
        status: 'published',
        published_at: new Date().toISOString(),
        noindex: false,
        updated_at: new Date().toISOString(),
      }).eq('id', post.id)
      if (error) throw error
      // mark latest run for this post as done if it was needs_approval
      await supabase.from('auto_blog_runs').update({ status: 'done', message: 'Approved by admin.', finished_at: new Date().toISOString() }).eq('post_id', post.id).eq('status', 'needs_approval')
      notify('Post approved and published')
      await Promise.all([loadPosts(false), load(false)])
    } catch (err) {
      notify(err.message || 'Could not approve post', 'error')
    } finally {
      setAgentBusy('')
    }
  }

  const rejectAgentPost = async (post) => {
    if (!window.confirm(`Delete AI draft "${post.title || post.slug}"? This cannot be undone.`)) return
    setAgentBusy(`reject-${post.id}`)
    try {
      await supabase.from('auto_blog_runs').update({ status: 'failed', message: 'Rejected by admin (draft deleted).', finished_at: new Date().toISOString() }).eq('post_id', post.id).in('status', ['needs_approval', 'done', 'pending', 'running'])
      const { error } = await supabase.from('blog_posts').delete().eq('id', post.id)
      if (error) throw error
      notify('AI draft deleted')
      await Promise.all([loadPosts(false), load(false)])
    } catch (err) {
      notify(err.message || 'Could not delete draft', 'error')
    } finally {
      setAgentBusy('')
    }
  }

  const removeTopic = async () => {
    if (!confirmTopic) return
    setBusy('delete')
    try {
      const { error } = await supabase.from('blog_topics').delete().eq('id', confirmTopic.id)
      if (error) throw error
      notify('Topic removed')
      setConfirmTopic(null)
      await load(false)
    } catch (err) {
      notify(err.message || 'Could not remove topic', 'error')
    } finally {
      setBusy('')
    }
  }

  const retryTopic = async (topic) => {
    setBusy(`retry-${topic.id}`)
    try {
      const { error } = await supabase.from('blog_topics').update({ status: 'queued', error: null, updated_at: new Date().toISOString() }).eq('id', topic.id)
      if (error) throw error
      notify('Topic queued again')
      await load(false)
    } catch (err) {
      notify(err.message || 'Could not re-queue topic', 'error')
    } finally {
      setBusy('')
    }
  }

  const closeConfirm = () => { if (busy !== 'delete') setConfirmTopic(null) }

  const patchTopic = async (id, patch, busyKey) => {
    setBusy(busyKey)
    try {
      const { error } = await supabase.from('blog_topics').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id)
      if (error) throw error
      await load(false)
      return true
    } catch (err) {
      notify(err.message || 'Could not update topic', 'error')
      return false
    } finally {
      setBusy('')
    }
  }

  const updateTopicCategory = async (topic, value) => {
    if (value === '__new__') { await askNewCategory(async (created) => { await patchTopic(topic.id, { category: created }, `cat-${topic.id}`) }); return }
    await patchTopic(topic.id, { category: value === 'default' ? null : value }, `cat-${topic.id}`)
  }
  const uploadForTopic = async (topic, file) => {
    if (!file) return
    setBusy(`img-${topic.id}`)
    try {
      const url = await uploadTopicImage(file)
      await patchTopic(topic.id, { image_url: url }, `img-${topic.id}-save`)
      notify('Image uploaded')
    } catch (err) { notify(err.message || 'Could not upload image', 'error') }
    finally { if (imageInputs.current[topic.id]) imageInputs.current[topic.id].value = ''; setBusy('') }
  }
  const saveTopicImageUrl = async (topic) => {
    const raw = ((drafts[topic.id]?.image_url ?? topic.image_url) || '').trim()
    if (raw && !isValidHttpUrl(raw)) { notify('Image URL must be a valid http(s) URL.', 'error'); return }
    const ok = await patchTopic(topic.id, { image_url: raw || null }, `imgurl-${topic.id}`)
    if (ok) notify('Image URL saved')
  }
  const saveTopicAlt = async (topic) => {
    const raw = ((drafts[topic.id]?.image_alt ?? topic.image_alt) || '').trim()
    const ok = await patchTopic(topic.id, { image_alt: raw || null }, `alt-${topic.id}`)
    if (ok) notify('Image alt saved')
  }
  const saveTopicSchedule = async (topic) => {
    const draft = drafts[topic.id] || {}
    const date = draft.date ?? utcIsoToIstInput(topic.scheduled_at).date
    const time = draft.time ?? utcIsoToIstInput(topic.scheduled_at).time
    if (!date && !time) { const ok = await patchTopic(topic.id, { scheduled_at: null }, `sched-${topic.id}`); if (ok) notify('Schedule cleared'); return }
    if (!date || !time) { notify('Pick both date and time (IST), or clear both.', 'error'); return }
    if (isPastIst(date, time)) { notify('That time is in the past (IST).', 'error'); return }
    const iso = istLocalToUtcIso(date, time)
    const ok = await patchTopic(topic.id, { scheduled_at: iso }, `sched-${topic.id}`)
    if (ok) notify('Schedule saved')
  }
  const saveTopicReader = async (topic) => {
    const raw = ((drafts[topic.id]?.target_reader ?? topic.target_reader) || '').trim()
    const ok = await patchTopic(topic.id, { target_reader: raw || null }, `reader-${topic.id}`)
    if (ok) notify('Target reader saved')
  }
  const setDraft = (id, key, value) => setDrafts(current => ({ ...current, [id]: { ...(current[id] || {}), [key]: value } }))

  const filteredPosts = useMemo(() => {
    const q = postQuery.trim().toLowerCase()
    return posts.filter(post => {
      const matchesStatus = postStatusFilter === 'all' ? true : post.status === postStatusFilter
      const matchesQ = !q || [post.title, post.slug, post.category, post.focus_keyword, ...(post.tags || [])].some(v => asText(v).toLowerCase().includes(q))
      const matchesMissing = !missingOnly || missingPostWarnings(post).length > 0
      return matchesStatus && matchesQ && matchesMissing
    })
  }, [posts, postQuery, postStatusFilter, missingOnly])

  const editorDirty = useMemo(() => {
    if (!editor || !editorBase) return false
    return JSON.stringify(postSnapshot(editor)) !== JSON.stringify(postSnapshot(editorBase))
  }, [editor, editorBase])

  const closeEditorNow = () => {
    setEditorOpen(false)
    setEditor(null)
    setEditorBase(null)
    setEditorOriginalSlug('')
    setEditorSlugUnlocked(false)
    setEditorNotice('')
    setAiPreview(null)
    setConfirmCloseEditor(false)
    setRevisions([])
    setEditorTab('write')
  }
  const requestCloseEditor = () => {
    if (editorBusy) return
    if (aiPreview) { setAiPreview(null); return }
    if (confirmDeletePost) { setConfirmDeletePost(null); return }
    if (editorDirty) { setConfirmCloseEditor(true); return }
    closeEditorNow()
  }

  useEffect(() => {
    if (!editorOpen) return
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      requestCloseEditor()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const openEditor = async (post) => {
    const normalized = normalizePost(post)
    setEditor({ ...normalized, published_at: toLocalInput(normalized.published_at) })
    setEditorBase({ ...normalized, published_at: toLocalInput(normalized.published_at) })
    setEditorOriginalSlug(normalized.slug)
    setEditorSlugUnlocked(false)
    setEditorNotice('')
    setAiPreview(null)
    setConfirmCloseEditor(false)
    setEditorTab('write')
    setEditorOpen(true)
    setRevisions([])
    try {
      const { data, error } = await supabase.from('blog_post_revisions').select('id,created_at,snapshot').eq('post_id', post.id).order('created_at', { ascending: false }).limit(5)
      if (!error && data) setRevisions(data)
    } catch { /* table may not exist yet */ }
  }

  const setEditorField = (key, value) => setEditor(current => current ? ({ ...current, [key]: value }) : current)
  const onEditorTitle = (value) => {
    setEditor(current => {
      if (!current) return current
      const next = { ...current, title: value }
      if (!current.seo_title || current.seo_title === metaTitleFrom(current.title)) next.seo_title = metaTitleFrom(value)
      return next
    })
  }

  const addEditorCategory = async () => {
    await askNewCategory((name) => setEditorField('category', name))
  }

  const handleEditorImageUpload = async (file) => {
    if (!file) return
    setEditorBusy('image')
    try {
      const url = await uploadTopicImage(file)
      setEditorField('cover_image_url', url)
      notify('Image uploaded')
    } catch (err) {
      notify(err.message || 'Could not upload image', 'error')
    } finally {
      if (editorImageRef.current) editorImageRef.current.value = ''
      setEditorBusy('')
    }
  }

  const applySuggestion = (field, value) => {
    if (!editor) return
    if (field === 'tags') setEditorField('tags', cleanTags(value))
    else if (field === 'faq') setEditorField('faq', cleanFaqItems(value))
    else if (field === 'category') {
      const pick = asText(value).trim()
      const match = categories.find(c => c.toLowerCase() === pick.toLowerCase())
      setEditorField('category', match || (categories.includes(pick) ? pick : pick))
    } else setEditorField(field, value)
    setAiPreview(null)
    setEditorNotice(`Applied AI suggestion to ${field.replace('_', ' ')}.`)
  }

  const suggestField = async (field) => {
    if (!editor) return
    setEditorBusy(`ai-${field}`)
    setAiPreview(null)
    try {
      const body = {
        task: field === 'faq' ? 'faq' : 'field',
        field,
        title: editor.title,
        focus_keyword: editor.focus_keyword,
        content: editor.content,
        excerpt: editor.excerpt,
        language: 'English',
        categories,
        existing_tags: editor.tags,
        existing: { excerpt: editor.excerpt, content: editor.content, tags: editor.tags, category: editor.category },
        current: field === 'tags' ? editor.tags : field === 'faq' ? editor.faq : field === 'category' ? editor.category : field === 'alt_text' ? editor.cover_alt : field === 'meta_title' ? editor.seo_title : field === 'meta_description' ? editor.seo_description : editor[field] || ''
      }
      const data = await invokeAI(body)
      let value = field === 'faq' ? (data.faq || []) : data.value
      if (field === 'category') {
        const allowed = new Set(categories.map(c => c.toLowerCase()))
        const pick = asText(value).trim()
        if (!allowed.has(pick.toLowerCase())) {
          const fromContent = categories.find(c => editor.content.toLowerCase().includes(c.toLowerCase()))
          value = fromContent || categories[0] || ''
        } else {
          value = categories.find(c => c.toLowerCase() === pick.toLowerCase()) || pick
        }
      }
      if (field === 'tags') value = cleanTags(value)
      if (field === 'faq') value = cleanFaqItems(value)
      if (field === 'meta_description') value = asText(value).slice(0, 160)
      if (field === 'excerpt') value = asText(value).slice(0, 200)
      setAiPreview({ kind: 'field', field, value })
    } catch (err) {
      notify(err.message || 'AI suggestion failed', 'error')
    } finally {
      setEditorBusy('')
    }
  }

  const fixAllMissing = async () => {
    if (!editor) return
    const missing = []
    if (!editor.focus_keyword.trim()) missing.push('focus_keyword')
    if (!editor.seo_title.trim()) missing.push('meta_title')
    if (!editor.seo_description.trim()) missing.push('meta_description')
    if (!editor.excerpt.trim()) missing.push('excerpt')
    if (cleanTags(editor.tags).length === 0) missing.push('tags')
    if (!editor.category.trim()) missing.push('category')
    if (!editor.cover_alt.trim()) missing.push('alt_text')
    if (cleanFaqItems(editor.faq).length === 0) missing.push('faq')
    if (!missing.length) { notify('No missing fields to fill.'); return }
    setEditorBusy('ai-all')
    setAiPreview(null)
    try {
      const suggestions = {}
      for (const field of missing) {
        const body = {
          task: field === 'faq' ? 'faq' : 'field',
          field,
          title: editor.title,
          focus_keyword: editor.focus_keyword || suggestions.focus_keyword || '',
          content: editor.content,
          excerpt: editor.excerpt || suggestions.excerpt || '',
          language: 'English',
          categories,
          existing_tags: editor.tags,
          existing: { excerpt: editor.excerpt || suggestions.excerpt || '', content: editor.content, tags: editor.tags, category: editor.category },
          current: ''
        }
        const data = await invokeAI(body)
        let value = field === 'faq' ? (data.faq || []) : data.value
        if (field === 'category') {
          const allowed = new Set(categories.map(c => c.toLowerCase()))
          const pick = asText(value).trim()
          value = allowed.has(pick.toLowerCase()) ? (categories.find(c => c.toLowerCase() === pick.toLowerCase()) || pick) : (categories[0] || '')
        }
        if (field === 'tags') value = cleanTags(value)
        if (field === 'faq') value = cleanFaqItems(value)
        suggestions[field] = value
      }
      // only keep fields that are still empty
      const filtered = {}
      for (const [field, value] of Object.entries(suggestions)) {
        const current = field === 'tags' ? editor.tags : field === 'faq' ? editor.faq : field === 'alt_text' ? editor.cover_alt : field === 'meta_title' ? editor.seo_title : field === 'meta_description' ? editor.seo_description : editor[field]
        const empty = field === 'tags' ? cleanTags(current).length === 0 : field === 'faq' ? cleanFaqItems(current).length === 0 : !asText(current).trim()
        if (empty) filtered[field] = value
      }
      if (Object.keys(filtered).length === 0) { notify('No missing fields to fill.'); return }
      setAiPreview({ kind: 'all', value: filtered })
    } catch (err) {
      notify(err.message || 'AI fix failed', 'error')
    } finally {
      setEditorBusy('')
    }
  }

  const applyAllSuggestions = () => {
    if (!aiPreview || aiPreview.kind !== 'all') return
    setEditor(current => {
      if (!current) return current
      const next = { ...current }
      for (const [field, value] of Object.entries(aiPreview.value)) {
        if (field === 'tags') next.tags = cleanTags(value)
        else if (field === 'faq') next.faq = cleanFaqItems(value)
        else if (field === 'alt_text') next.cover_alt = asText(value)
        else if (field === 'meta_title') next.seo_title = asText(value)
        else if (field === 'meta_description') next.seo_description = asText(value)
        else next[field] = value
      }
      return next
    })
    setAiPreview(null)
    setEditorNotice('Applied AI suggestions to missing fields. Review before saving.')
  }

  const saveRevision = async (postId, snapshot) => {
    try {
      const { error } = await supabase.from('blog_post_revisions').insert({ post_id: postId, snapshot })
      if (error) throw error
      const { data } = await supabase.from('blog_post_revisions').select('id,created_at').eq('post_id', postId).order('created_at', { ascending: false })
      const extra = (data || []).slice(REVISION_LIMIT)
      if (extra.length) await supabase.from('blog_post_revisions').delete().in('id', extra.map(r => r.id))
    } catch (err) {
      console.warn('Revision save skipped:', err?.message || err)
    }
  }

  const savePost = async (mode = 'save') => {
    if (!editor) return
    const nextStatus = mode === 'publish' ? 'published' : editor.status
    const form = { ...editor, status: nextStatus }
    const { errors, warnings } = postValidation(form)
    if (errors.length) { notify(errors[0], 'error'); return }
    if (warnings.length) notify(`Saved with warnings: ${warnings[0]}`, 'error')
    setEditorBusy(mode === 'publish' ? 'publish' : 'save')
    try {
      const nowIso = new Date().toISOString()
      const oldSlug = editorOriginalSlug.trim()
      const newSlug = slugify(form.slug || form.title)
      if (!newSlug) { notify('Slug is required.', 'error'); return }
      const publishAtIso = form.published_at ? localInputToIso(form.published_at) : null
      const payload = {
        title: form.title.trim(),
        slug: newSlug,
        excerpt: form.excerpt.trim() || null,
        focus_keyword: form.focus_keyword.trim() || null,
        seo_title: form.seo_title.trim() || null,
        seo_description: form.seo_description.trim() || null,
        category: form.category.trim() || null,
        tags: cleanTags(form.tags),
        target_reader: form.target_reader.trim() || null,
        cover_image_url: form.cover_image_url.trim() || null,
        cover_alt: form.cover_alt.trim() || null,
        image_credit: form.image_credit?.trim?.() || form.image_credit || null,
        cover_source_id: form.cover_source_id?.trim?.() || form.cover_source_id || null,
        content: form.content || '',
        faq: cleanFaqItems(form.faq),
        noindex: !!form.noindex,
        status: nextStatus,
        published_at: publishAtIso || (nextStatus === 'published' ? nowIso : (form.published_at || null)),
        reading_time: Math.max(1, readingTime(form.content || '')),
        updated_at: nowIso
      }

      if (oldSlug && newSlug && oldSlug !== newSlug) {
        const { error: redirErr } = await supabase.from('blog_slug_redirects').upsert({ old_slug: oldSlug, post_id: form.id }, { onConflict: 'old_slug' })
        if (redirErr && !/does not exist|relation/i.test(redirErr.message || '')) throw redirErr
      }

      const { data, error } = await supabase.from('blog_posts').update(payload).eq('id', form.id).select('*').single()
      if (error) throw error

      await saveRevision(form.id, postSnapshot(editorBase || editor))

      const normalized = normalizePost(data)
      const withLocal = { ...normalized, published_at: toLocalInput(normalized.published_at) }
      setEditor(withLocal)
      setEditorBase(withLocal)
      setEditorOriginalSlug(normalized.slug)
      setEditorSlugUnlocked(false)
      setPosts(current => current.map(p => p.id === normalized.id ? normalized : p))
      notify(mode === 'publish' ? 'Post saved and published' : 'Post saved')
      await loadPosts(false)
      try {
        const { data: revs } = await supabase.from('blog_post_revisions').select('id,created_at,snapshot').eq('post_id', form.id).order('created_at', { ascending: false }).limit(5)
        if (revs) setRevisions(revs)
      } catch { /* ignore */ }
    } catch (err) {
      console.error('Save post failed:', err)
      notify(err.message || 'Could not save post', 'error')
    } finally {
      setEditorBusy('')
    }
  }

  const revertToRevision = async (rev) => {
    if (!editor || !rev?.snapshot) return
    const snap = rev.snapshot
    const next = { ...editor, ...snap, id: editor.id, tags: cleanTags(snap.tags), faq: cleanFaqItems(snap.faq), published_at: toLocalInput(snap.published_at) }
    setEditor(next)
    setEditorNotice(`Revision from ${formatDateTime(rev.created_at)} loaded. Click Save changes to apply.`)
  }

  const deletePost = async () => {
    if (!confirmDeletePost) return
    setEditorBusy('delete-post')
    try {
      const { error } = await supabase.from('blog_posts').delete().eq('id', confirmDeletePost.id)
      if (error) throw error
      setPosts(current => current.filter(p => p.id !== confirmDeletePost.id))
      notify('Post deleted')
      setConfirmDeletePost(null)
      if (editor?.id === confirmDeletePost.id) closeEditorNow()
    } catch (err) {
      notify(err.message || 'Could not delete post', 'error')
    } finally {
      setEditorBusy('')
    }
  }

  const mode = settings.schedule_mode || 'interval'
  const editorValidation = editor ? postValidation(editor) : { warnings: [], errors: [] }
  const previewHtml = editor ? DOMPurify.sanitize(marked.parse(editor.content || '')) : ''

  return (
    <div className="auto-blog-page">
      <div className="page-header">
        <div>
          <p className="eyebrow">Automation</p>
          <h1 className="page-title">Auto Blog</h1>
          <p className="page-subtitle">Publish AI-written posts on a schedule. Review everything in the Posts editor.</p>
        </div>
        <div className="auto-blog-head-actions">
          <button type="button" className="button ghost" onClick={() => { load(false); loadPosts(false) }} disabled={!!busy || !!agentBusy}>
            <RefreshCw className={`icon-16${busy ? '' : ''}`} aria-hidden="true"/>
            <span>Refresh</span>
          </button>
          <button type="button" className="button" onClick={startRun} disabled={!!busy || !!agentBusy}>
            {agentBusy === 'run' ? <span className="btn-spinner" aria-hidden="true"/> : <Play className="icon-16" aria-hidden="true"/>}
            <span>{agentBusy === 'run' ? 'Running...' : 'Run now'}</span>
          </button>
        </div>
      </div>

      {error && <ErrorBanner message={error} onRetry={() => load()}/>}

      <div className="auto-blog-top">
              <FormCard
        title="Schedule (exact time, IST)"
        description="One post per day. Plan creates next 14 days. Prepare runs 3 hours before (default). Portfolio goes live at scheduled time; Blogger posts at exact time."
        actions={<div className="auto-inline-row"><button type="button" className="button ghost" onClick={() => runSlotAction('plan', { days: 14 }, 'plan')} disabled={!!slotBusy || agentBusy!==''}>{slotBusy==='plan' ? <span className="btn-spinner" aria-hidden="true"/> : <RefreshCw className="icon-16" aria-hidden="true"/>}<span>Plan 14 days</span></button><button type="button" className="button ghost" onClick={refreshSchedule} disabled={!!slotBusy}><RefreshCw className="icon-16" aria-hidden="true"/><span>Refresh</span></button></div>}
      >
        <div className="auto-agent-grid">
          <FormGrid>
            <Field label="Start date" htmlFor="sch-start"><Input id="sch-start" type="date" value={agent.start_date || ''} onChange={e => setAgentField('start_date', e.target.value)} /></Field>
            <Field label="Time (India time)" htmlFor="sch-time"><Input id="sch-time" type="time" value={agent.publish_time || '09:00'} onChange={e => setAgentField('publish_time', e.target.value)} /></Field>
          </FormGrid>
          <FormGrid>
            <Field label="Repeat every (days)" htmlFor="sch-interval"><Input id="sch-interval" type="number" min="1" max="30" value={agent.interval_days} onChange={e => setAgentField('interval_days', Number(e.target.value || 1))} /></Field>
            <Field label="Preparation lead (hours)" htmlFor="sch-lead"><Input id="sch-lead" type="number" min="1" max="24" value={agent.lead_hours} onChange={e => setAgentField('lead_hours', Number(e.target.value || 3))} /></Field>
          </FormGrid>
          <FormGrid>
            <Field label="Pattern" htmlFor="sch-pattern">
              <Select id="sch-pattern" value={(agent.pattern || []).join(',')} onChange={e => setAgentField('pattern', e.target.value.split(',').filter(Boolean))}>
                <option value="portfolio,blogger">Alternate: Portfolio / Blogger</option>
                <option value="portfolio">Portfolio only</option>
                <option value="blogger">Blogger only</option>
                <option value="both">Both every day</option>
                <option value="portfolio,blogger,both">Portfolio / Blogger / Both</option>
              </Select>
            </Field>
            <Field label="Mode" htmlFor="sch-mode">
              <Select id="sch-mode" value={agent.mode} onChange={e => setAgentField('mode', e.target.value)}>
                <option value="review">Review (approve before schedule)</option>
                <option value="auto">Auto (publish if checks pass)</option>
              </Select>
            </Field>
          </FormGrid>
          <div className="auto-agent-options">
            <label className="toggle">
              <input type="checkbox" checked={!!agent.enabled} onChange={e => setAgentField('enabled', e.target.checked)}/>
              <span className="toggle-track" aria-hidden="true"><span className="toggle-thumb"/></span>
              <span className="toggle-label">Scheduler enabled</span>
            </label>
            <label className="toggle">
              <input type="checkbox" checked={!!agent.paused} onChange={e => setAgentField('paused', e.target.checked)}/>
              <span className="toggle-track" aria-hidden="true"><span className="toggle-thumb"/></span>
              <span className="toggle-label">Pause (no prepare/publish)</span>
            </label>
          </div>
          <div className="auto-agent-actions">
            <button type="button" className="button primary" onClick={async()=>{ await saveAgentSettings(); await runSlotAction('plan', {days:14}, 'plan'); }} disabled={agentBusy !== '' || !!slotBusy}>
              {(agentBusy === 'save' || slotBusy === 'plan') ? <span className="btn-spinner" aria-hidden="true"/> : <Check className="icon-16" aria-hidden="true"/>}
              <span>Save schedule + plan</span>
            </button>
            <p className="muted small">Save writes settings. Plan creates missing future slots (never changes preparing/ready/published).</p>
          </div>
          {(() => {
            const next = slots.find(s => ['planned','preparing','needs_approval','ready'].includes(s.status) && s.scheduled_at)
            if (!next) return <p className="muted small">Next post: no upcoming slot.</p>
            return <p className="auto-agent-meta"><strong>Next post:</strong> {formatDateTime(next.scheduled_at)} on <strong>{TARGET_LABELS[next.target] || next.target}</strong> ({next.status})</p>
          })()}
        </div>
      </FormCard>

      <FormCard
        title="Calendar (next slots)"
        description="Edit planned slots. Slots needing approval are highlighted. 'Post now' publishes immediately."
        actions={<button type="button" className="button ghost small" onClick={skipPastSlots} disabled={!!slotBusy || !!agentBusy}>{slotBusy==='skip-past' ? 'Skipping...' : 'Skip all past slots'}</button>}
      >
        {slotsLoading ? <Spinner label="Loading slots..." /> : slots.length === 0 ? (
          <EmptyState icon="file" title="No slots yet" description="Set start date/time, save schedule, then click Plan 14 days." />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Date (IST)</th><th>Destination</th><th>Category</th><th>Status</th><th>Custom topic</th><th>Actions</th></tr></thead>
              <tbody>
                {slots.map(slot => {
                  const edit = slotEdits[slot.id] || { target: slot.target, date: slot.slot_date || '', time: utcIsoToIstInput(slot.scheduled_at).time || (agent.publish_time || '09:00'), custom_topic: slot.custom_topic || '', category: slot.category || '' }
                  const needs = slot.status === 'needs_approval' || slot.status === 'failed'
                  return (
                    <tr key={slot.id} style={needs ? { background: 'rgba(245,158,11,0.08)' } : undefined}>
                      <td>
                        <div className="auto-topic-cell">
                          <strong>{slot.slot_date || '—'}</strong>
                          <span className="muted small">{formatDateTime(slot.scheduled_at)}</span>
                        </div>
                      </td>
                      <td><span className={`status-pill ${TARGET_CLASS[edit.target] || 'muted'}`}>{TARGET_LABELS[edit.target] || edit.target}</span></td>
                      <td className="muted small">{slot.category || '—'}</td>
                      <td><span className={`status-pill ${slot.status === 'published' ? 'success' : slot.status === 'ready' ? 'info' : slot.status === 'needs_approval' ? 'warning' : slot.status === 'failed' ? 'danger' : slot.status === 'preparing' ? 'info' : 'muted'}`}>{slot.status}</span>{slot.message ? <div className="muted small" style={{marginTop:4,maxWidth:260}}>{slot.message}</div> : null}</td>
                      <td className="muted small" style={{maxWidth:220}}>{slot.custom_topic || '—'}</td>
                      <td>
                        <div className="auto-post-card-actions" style={{gap:6,flexWrap:'wrap'}}>
                          <details>
                            <summary className="button ghost small" style={{listStyle:'none',cursor:'pointer'}}>Edit</summary>
                            <div style={{display:'grid',gap:6,marginTop:8,minWidth:220}}>
                              <Select value={edit.target} onChange={e => setSlotEdits(p => ({ ...p, [slot.id]: { ...edit, target: e.target.value } }))}>
                                <option value="portfolio">Portfolio</option><option value="blogger">Blogger</option><option value="both">Both</option>
                              </Select>
                              <Input type="date" value={edit.date} onChange={e => setSlotEdits(p => ({ ...p, [slot.id]: { ...edit, date: e.target.value } }))} />
                              <Input type="time" value={edit.time} onChange={e => setSlotEdits(p => ({ ...p, [slot.id]: { ...edit, time: e.target.value } }))} />
                              <Input value={edit.category} onChange={e => setSlotEdits(p => ({ ...p, [slot.id]: { ...edit, category: e.target.value } }))} placeholder="Category" />
                              <Input value={edit.custom_topic} onChange={e => setSlotEdits(p => ({ ...p, [slot.id]: { ...edit, custom_topic: e.target.value } }))} placeholder="Custom topic (optional)" />
                              <button type="button" className="button secondary small" disabled={slotBusy===`save-${slot.id}` || ['preparing','ready','published'].includes(slot.status)} onClick={() => saveSlotEdit(slot)}>{slotBusy===`save-${slot.id}`?'Saving...':'Save slot'}</button>
                            </div>
                          </details>
                          {!['published','skipped'].includes(slot.status) && <button type="button" className="button ghost small" disabled={!!slotBusy} onClick={() => skipSlot(slot)}>Skip</button>}
                          {['planned','failed','needs_approval','skipped','preparing'].includes(slot.status) && <button type="button" className="button ghost small" disabled={!!slotBusy} onClick={() => prepareSlot(slot)}>{slotBusy===`prepare-${slot.id}`?'Preparing...':'Prepare now'}</button>}
                          {slot.status === 'needs_approval' && <button type="button" className="button small" disabled={!!slotBusy} onClick={() => approveSlot(slot)}>{slotBusy===`approve-${slot.id}`?'...':'Approve'}</button>}
                          {['needs_approval','ready','failed'].includes(slot.status) && slot.post_id && <button type="button" className="button ghost small" disabled={!!slotBusy} onClick={() => postNowSlot(slot)}>{slotBusy===`postnow-${slot.id}`?'...':'Post now'}</button>}
                          {['preparing','failed','planned','needs_approval'].includes(slot.status) && <button type="button" className="button ghost small" disabled={!!slotBusy} onClick={() => resetStuckSlot(slot)}>{slotBusy===`reset-${slot.id}`?'...':'Reset stuck run'}</button>}
                          {slot.post_id && <button type="button" className="button ghost small" onClick={() => { const p = posts.find(x=>x.id===slot.post_id); if (p) openEditor(p); else { loadPosts(false).then(()=>{ const pp = (posts||[]).find(x=>x.id===slot.post_id); if (pp) openEditor(pp); else notify('Post not loaded yet. Refresh posts.', 'error') }) } }}>Open post</button>}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </FormCard>

<FormCard title="Blog identity" description="Shown on the public /blog page and used by the AI as context.">
          <FormGrid>
            <Field label="Blog name" htmlFor="auto-blog-name">
              <Input id="auto-blog-name" value={identity.blog_name} onChange={e => setIdentity(c => ({ ...c, blog_name: e.target.value }))} placeholder="AI Marketing Notes by Sachin Moun"/>
            </Field>
            <Field label="Tagline" htmlFor="auto-blog-tagline">
              <Input id="auto-blog-tagline" value={identity.blog_tagline} onChange={e => setIdentity(c => ({ ...c, blog_tagline: e.target.value }))} placeholder="Simple AI-powered digital marketing for beginners"/>
            </Field>
          </FormGrid>
          <Field label="Target reader (default)" htmlFor="auto-blog-target-reader" hint="Used by the AI when a topic has no target reader.">
            <Input id="auto-blog-target-reader" value={settings.target_reader || ''} onChange={e => setSetting('target_reader', e.target.value)} placeholder="Beginners and students who want to learn digital marketing with AI"/>
          </Field>
          <Field label="About this blog" htmlFor="auto-blog-about" hint="Plain text. Keep it honest and short.">
            <Textarea id="auto-blog-about" value={identity.blog_about} onChange={e => setIdentity(c => ({ ...c, blog_about: e.target.value }))} rows={6}/>
          </Field>
          <StickyActions visible={identityDirty} pulseKey={identityTick} onReset={() => setIdentity(identityBase)} onSave={saveIdentity} saving={busy === 'identity'} label="Save blog identity"/>
        </FormCard>

        <FormCard title="AI Auto-Blog Agent" description="Daily agent: SerpApi research -> Groq writing -> Pixabay image -> Supabase Storage -> blog post.">
          <div className="auto-blog-status">
            <div><span>Agent</span><strong>{agent.enabled ? 'ON' : 'OFF'}</strong></div>
            <div><span>Mode</span><strong>{agent.mode === 'auto' ? 'Auto publish' : 'Review first'}</strong></div>
            <div><span>SerpApi</span><strong>{Number(agent.serp_used || 0)} / 250 this month</strong></div>
          </div>
          <div className="auto-blog-settings">
            <label className="toggle">
              <input type="checkbox" checked={!!agent.enabled} onChange={e => setAgentField('enabled', e.target.checked)}/>
              <span className="toggle-track" aria-hidden="true"><span className="toggle-thumb"/></span>
              <span className="toggle-label">Agent is {agent.enabled ? 'enabled' : 'disabled'}</span>
            </label>

            <Field label="Mode" htmlFor="agent-mode" hint="Review mode saves a draft for you. Auto mode publishes only if hard checks pass.">
              <Select id="agent-mode" value={agent.mode} onChange={e => setAgentField('mode', e.target.value)}>
                <option value="review">Review before publishing (recommended)</option>
                <option value="auto">Fully automatic</option>
              </Select>
            </Field>
            {agent.mode === 'auto' && <p className="field-warn">Fully automatic: post will publish only if checks pass (700+ words, 3+ H2, image, unique). Facts are not human-checked.</p>}

            <FormGrid>
              <Field label="Run time (India hour)" htmlFor="agent-hour" hint="Agent starts after this hour (IST) once per day.">
                <Select id="agent-hour" value={String(agent.run_hour)} onChange={e => setAgentField('run_hour', Number(e.target.value))}>
                  {Array.from({ length: 24 }, (_, i) => <option key={i} value={i}>{String(i).padStart(2, '0')}:00 IST</option>)}
                </Select>
              </Field>
              <Field label="Language" htmlFor="agent-lang">
                <Select id="agent-lang" value={agent.language || 'English'} onChange={e => setAgentField('language', e.target.value)}>
                  <option value="English">English</option>
                  <option value="Hinglish">Hinglish</option>
                  <option value="Hindi">Hindi</option>
                </Select>
              </Field>
            </FormGrid>

            <Field label="Categories (rotation)" hint="Agent picks the next category each run.">
              <div className="auto-chip-wrap">
                {(agent.categories || []).map(cat => (
                  <span key={cat} className="auto-chip">
                    <span>{cat}</span>
                    <button type="button" className="auto-chip-x" aria-label={`Remove ${cat}`} onClick={() => removeAgentCategory(cat)} disabled={(agent.categories || []).length <= 1}>×</button>
                  </span>
                ))}
              </div>
              <div className="auto-inline-row" style={{ marginTop: 8 }}>
                <Input value={newCategoryName} onChange={e => setNewCategoryName(e.target.value)} placeholder="Add category (e.g. AI tools)" onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addAgentCategory() } }} />
                <button type="button" className="button ghost" onClick={addAgentCategory}>Add</button>
              </div>
            </Field>

            <Field label="Extra instructions for the writer" htmlFor="agent-extra" hint="Optional. Example: keep tone friendly, focus on India examples.">
              <Textarea id="agent-extra" rows={3} value={agent.extra_instructions || ''} onChange={e => setAgentField('extra_instructions', e.target.value)} placeholder="Optional extra writing instructions..." />
            </Field>

            <FormGrid>
              <Field label="Image style" htmlFor="agent-image-style" hint="Illustration preferred gives safer topic-matching covers.">
                <Select id="agent-image-style" value={agent.image_style || 'illustration'} onChange={e => setAgentField('image_style', e.target.value)}>
                  <option value="illustration">Illustration preferred</option>
                  <option value="photo">Photo preferred</option>
                  <option value="any">Any</option>
                </Select>
              </Field>
              <label className="toggle" style={{ alignSelf: 'end', marginBottom: 8 }}>
                <input type="checkbox" checked={!!agent.allow_people} onChange={e => setAgentField('allow_people', e.target.checked)}/>
                <span className="toggle-track" aria-hidden="true"><span className="toggle-thumb"/></span>
                <span className="toggle-label">Allow people in images</span>
              </label>
            </FormGrid>

            <div className="auto-agent-options">
              <label className="toggle">
                <input type="checkbox" checked={!!agent.blogger_enabled} onChange={e => setAgentField('blogger_enabled', e.target.checked)}/>
                <span className="toggle-track" aria-hidden="true"><span className="toggle-thumb"/></span>
                <span className="toggle-label">Send to Blogger</span>
              </label>
              <div className="auto-agent-subopts">
                <Field label="Blogger post type" htmlFor="agent-blogger-mode">
                  <Select id="agent-blogger-mode" value={agent.blogger_mode} onChange={e => setAgentField('blogger_mode', e.target.value)} disabled={!agent.blogger_enabled}>
                    <option value="teaser">Short version (teaser)</option>
                    <option value="full">Full post</option>
                  </Select>
                </Field>
                <label className="toggle">
                  <input type="checkbox" checked={!!agent.blogger_draft} onChange={e => setAgentField('blogger_draft', e.target.checked)} disabled={!agent.blogger_enabled}/>
                  <span className="toggle-track" aria-hidden="true"><span className="toggle-thumb"/></span>
                  <span className="toggle-label">Send as draft on Blogger</span>
                </label>
              </div>
            </div>

            <div className="auto-blog-save-row">
              <button type="button" className="button" onClick={saveAgentSettings} disabled={agentBusy === 'save' || !agentDirty}>
                {agentBusy === 'save' && <span className="btn-spinner" aria-hidden="true"/>}
                <span>{agentBusy === 'save' ? 'Saving...' : 'Save agent settings'}</span>
              </button>
              {agentDirty && <span className="muted small">Unsaved changes</span>}
              <span className="muted small" style={{ marginLeft: 'auto' }}>SerpApi used: {Number(agent.serp_used || 0)} of 250 this month</span>
            </div>

            <div className="auto-agent-test-row">
              <button type="button" className="button ghost" onClick={() => runAgentAction('test_serp')} disabled={!!agentBusy}>
                {agentBusy === 'test_serp' ? <span className="btn-spinner" aria-hidden="true"/> : <Search className="icon-16" aria-hidden="true"/>}
                <span>Test SerpApi</span>
              </button>
              <button type="button" className="button ghost" onClick={() => runAgentAction('test_pixabay')} disabled={!!agentBusy}>
                {agentBusy === 'test_pixabay' ? <span className="btn-spinner" aria-hidden="true"/> : <Eye className="icon-16" aria-hidden="true"/>}
                <span>Test Pixabay</span>
              </button>
              <button type="button" className="button ghost" onClick={() => runAgentAction('status')} disabled={!!agentBusy}>
                {agentBusy === 'status' ? <span className="btn-spinner" aria-hidden="true"/> : <RefreshCw className="icon-16" aria-hidden="true"/>}
                <span>Refresh status</span>
              </button>
              <button type="button" className="button ghost" onClick={scanRepeatedCovers} disabled={repeatedCovers.loading}>
                {repeatedCovers.loading ? <span className="btn-spinner" aria-hidden="true"/> : <AlertTriangle className="icon-16" aria-hidden="true"/>}
                <span>Find repeated covers</span>
              </button>
            </div>
            {agentMsg && <p className={`auto-agent-msg ${agentMsgType === 'error' ? 'error' : 'ok'}`} role="status">{agentMsg}</p>}
            {(runProgress.active || runProgress.log?.length > 0) && (
              <div className="auto-run-progress" style={{marginTop:12,padding:12,border:`1px solid ${runProgress.stuck ? '#dc2626' : 'var(--line,#e5e7eb)'}`,borderRadius:10,background: runProgress.stuck ? 'rgba(220,38,38,0.06)' : undefined}}>
                <div style={{display:'flex',justifyContent:'space-between',gap:8,alignItems:'center'}}>
                  <strong>{runProgress.active ? 'Preparing...' : (runProgress.stuck ? 'Stuck — needs attention' : (runProgress.failed ? 'Stopped with error' : 'Last run'))}</strong>
                  <div className="auto-inline-row" style={{gap:8}}>
                    {runProgress.active && <button type="button" className="button ghost small" onClick={() => { runAbortRef.current = true }}>Stop</button>}
                    {!runProgress.active && runProgress.stuck && <button type="button" className="button small" onClick={retryCurrentStep} disabled={!!agentBusy || !!slotBusy}>Retry this step</button>}
                    {!runProgress.active && runProgress.stuck && <button type="button" className="button ghost danger small" onClick={() => resetStuckSlot(slots.find(s => s.id === runProgress.slotId) || (runProgress.slotId ? { id: runProgress.slotId, run_id: runProgress.runId } : null))} disabled={!!agentBusy || !!slotBusy}>Reset stuck run</button>}
                    {!runProgress.active && !runProgress.stuck && (runProgress.failed || runProgress.slotId) && <button type="button" className="button small" onClick={resumePrepare} disabled={!!agentBusy || !!slotBusy}>Resume</button>}
                  </div>
                </div>
                <p className="muted small" style={{marginTop:6}}>{runProgress.message || 'Working...'}</p>
                {(runProgress.step || runProgress.stepBefore || runProgress.stepAfter) && <p className="muted small">Step: <code>{runProgress.stepBefore || '?'}</code> → <code>{runProgress.stepAfter || runProgress.step || '?'}</code>{runProgress.reason ? <> · Reason: <code>{runProgress.reason}</code></> : null}</p>}
                <div style={{height:8,background:'rgba(0,0,0,0.08)',borderRadius:999,overflow:'hidden',marginTop:8}}>
                  <div style={{width:`${Math.max(5, Math.min(100, runProgress.percent || 5))}%`,height:'100%',background: runProgress.failed ? '#dc2626' : 'var(--accent,#2563eb)'}} />
                </div>
                <div style={{marginTop:8,maxHeight:180,overflow:'auto',fontSize:12}}>
                  {(runProgress.log || []).slice(-12).map((line, i) => <div key={i} className="muted" style={{padding:'2px 0'}}>{line}</div>)}
                </div>
              </div>
            )}
          </div>
        </FormCard>

        <FormCard
          title="Diagnostics"
          description="Checks DB access, secrets (names only), Groq/SerpApi/Pixabay test, and cron status hint."
          actions={<button type="button" className="button ghost" onClick={runDiagnostics} disabled={diagBusy}>{diagBusy ? <span className="btn-spinner" aria-hidden="true"/> : <Search className="icon-16" aria-hidden="true"/>}<span>{diagBusy ? 'Running...' : 'Run diagnostics'}</span></button>}
        >
          {!diagnostics ? (
            <p className="muted small">No diagnostics run yet.</p>
          ) : (
            <div style={{display:'grid',gap:8}}>
              <p className={`auto-agent-msg ${diagnostics.ok === false ? 'error' : 'ok'}`}>{diagnostics.message || 'Diagnostics complete.'}</p>
              {(diagnostics.checks || []).map((c, i) => (
                <div key={i} style={{display:'flex',gap:10,alignItems:'flex-start',padding:'8px 0',borderBottom:'1px solid rgba(0,0,0,0.06)'}}>
                  <span style={{width:18,flex:'0 0 18px',color: c.ok ? '#16a34a' : '#dc2626',fontWeight:700}}>{c.ok ? '✓' : '✕'}</span>
                  <div>
                    <div><strong style={{fontSize:13}}>{c.name}</strong></div>
                    <div className="muted small">{c.message}{c.reason ? <> · <code>{c.reason}</code></> : null}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </FormCard>
      </div>

      <FormCard title="Topic queue" description="Add topics. The automation publishes one due queued topic per run." actions={<span className="muted small">{counts.queued} queued · {counts.published} published · {counts.failed} failed</span>}>
        <form className="auto-topic-add" onSubmit={addTopic}>
          <Input value={newTopic} onChange={e => setNewTopic(e.target.value)} placeholder="Example: How beginners can use AI to write better Instagram captions" aria-label="New topic"/>
          <button type="submit" className="button" disabled={busy === 'topic' || !newTopic.trim()}>
            {busy === 'topic' ? <span className="btn-spinner" aria-hidden="true"/> : <Plus className="icon-16" aria-hidden="true"/>}
            <span>Add topic</span>
          </button>
        </form>
        <div className="auto-topic-meta">
          <FormGrid>
            <Field label="Category" htmlFor="new-topic-category">
              <Select id="new-topic-category" value={newCategory} onChange={e => { if (e.target.value === '__new__') { askNewCategory(v => setNewCategory(v)); return } setNewCategory(e.target.value) }}>
                <option value="default">Use default</option>
                <option value="ai">Let AI choose</option>
                {categories.map(name => <option key={name} value={name}>{name}</option>)}
                <option value="__new__">+ New category…</option>
              </Select>
            </Field>
            <Field label="Target reader (optional)" htmlFor="new-topic-reader">
              <Input id="new-topic-reader" value={newTargetReader} onChange={e => setNewTargetReader(e.target.value)} placeholder="Overrides the default for this topic"/>
            </Field>
          </FormGrid>
          {mode === 'exact' && (
            <FormGrid>
              <Field label="Publish date (IST)" htmlFor="new-topic-date"><Input id="new-topic-date" type="date" value={newScheduledAt.date} onChange={e => setNewScheduledAt(c => ({ ...c, date: e.target.value }))}/></Field>
              <Field label="Publish time (IST)" htmlFor="new-topic-time"><Input id="new-topic-time" type="time" value={newScheduledAt.time} onChange={e => setNewScheduledAt(c => ({ ...c, time: e.target.value }))}/></Field>
            </FormGrid>
          )}
          {mode === 'exact' && newScheduledAt.date && newScheduledAt.time && isPastIst(newScheduledAt.date, newScheduledAt.time) && (
            <p className="field-warn">This time is in the past (IST). Choose a future time.</p>
          )}
          <FormGrid>
            <Field label="Image URL (optional, https)" htmlFor="new-topic-image-url"><Input id="new-topic-image-url" value={newImageUrl} onChange={e => setNewImageUrl(e.target.value)} placeholder="https://..."/></Field>
            <Field label="Image alt text (optional)" htmlFor="new-topic-image-alt"><Input id="new-topic-image-alt" value={newImageAlt} onChange={e => setNewImageAlt(e.target.value)} placeholder="Leave empty to let AI write it"/></Field>
          </FormGrid>
          <p className="muted small">To upload an image file (jpg/png/webp, max 2 MB), add the topic first, then use “Upload image” on the topic row.</p>
        </div>

        {topics.length === 0 ? (
          <EmptyState icon="file" title="No topics yet" description="Add a topic and Auto Blog will turn it into a draft-style post that you can review."/>
        ) : (
          <div className="table-wrap auto-blog-table">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Topic</th>
                  <th>Category</th>
                  <th>Schedule (IST)</th>
                  <th>Image</th>
                  <th>Status</th>
                  <th>Last error</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {topics.map(topic => {
                  const status = topicStatus(topic.status)
                  const linkedRun = runs.find(run => run.post_id === topic.post_id)
                  const schedule = utcIsoToIstInput(topic.scheduled_at)
                  const draft = drafts[topic.id] || {}
                  const catValue = topic.category || 'default'
                  return (
                    <tr key={topic.id}>
                      <td>
                        <div className="auto-topic-cell">
                          <strong>{topic.topic}</strong>
                          <span className="muted small">Added {relativeTime(topic.created_at)}</span>
                          <div className="auto-topic-inline">
                            <label className="muted small">Target reader</label>
                            <div className="auto-inline-row">
                              <input className="form-input form-input-sm" value={draft.target_reader ?? (topic.target_reader || '')} onChange={e => setDraft(topic.id, 'target_reader', e.target.value)} placeholder="(use default)"/>
                              <button type="button" className="button ghost small" onClick={() => saveTopicReader(topic)} disabled={busy === `reader-${topic.id}`}>Save</button>
                            </div>
                          </div>
                        </div>
                      </td>
                      <td>
                        <select className="form-input form-input-sm" value={catValue} onChange={e => updateTopicCategory(topic, e.target.value)} disabled={busy === `cat-${topic.id}`}>
                          <option value="default">Use default</option>
                          <option value="ai">Let AI choose</option>
                          {categories.map(name => <option key={name} value={name}>{name}</option>)}
                          <option value="__new__">+ New category…</option>
                        </select>
                      </td>
                      <td>
                        <div className="auto-schedule-cell">
                          <input className="form-input form-input-sm" type="date" value={draft.date ?? schedule.date} onChange={e => setDraft(topic.id, 'date', e.target.value)}/>
                          <input className="form-input form-input-sm" type="time" value={draft.time ?? schedule.time} onChange={e => setDraft(topic.id, 'time', e.target.value)}/>
                          <div className="auto-inline-row">
                            <button type="button" className="button ghost small" onClick={() => saveTopicSchedule(topic)} disabled={busy === `sched-${topic.id}`}>Save</button>
                            {topic.scheduled_at && <span className="muted small">{formatDateTime(topic.scheduled_at)}</span>}
                          </div>
                          {((draft.date ?? schedule.date) && (draft.time ?? schedule.time) && isPastIst(draft.date ?? schedule.date, draft.time ?? schedule.time)) && <span className="field-warn">Past time (IST)</span>}
                        </div>
                      </td>
                      <td>
                        <div className="auto-image-cell">
                          {topic.image_url ? <img src={topic.image_url} alt={topic.image_alt || topic.topic} className="auto-image-preview" loading="lazy"/> : <span className="muted small">No image (placeholder)</span>}
                          <div className="auto-inline-row">
                            <label className="button ghost small auto-upload-btn">
                              <Upload className="icon-14" aria-hidden="true"/>
                              <span>{busy === `img-${topic.id}` ? 'Uploading…' : 'Upload'}</span>
                              <input ref={el => { imageInputs.current[topic.id] = el }} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={e => uploadForTopic(topic, e.target.files?.[0])}/>
                            </label>
                            {topic.image_url && <button type="button" className="button ghost small" onClick={() => patchTopic(topic.id, { image_url: null }, `imgclear-${topic.id}`)} disabled={!!busy}>Remove</button>}
                          </div>
                          <input className="form-input form-input-sm" value={draft.image_url ?? (topic.image_url || '')} onChange={e => setDraft(topic.id, 'image_url', e.target.value)} placeholder="https://image-url"/>
                          <div className="auto-inline-row">
                            <button type="button" className="button ghost small" onClick={() => saveTopicImageUrl(topic)} disabled={busy === `imgurl-${topic.id}`}>Save URL</button>
                          </div>
                          <input className="form-input form-input-sm" value={draft.image_alt ?? (topic.image_alt || '')} onChange={e => setDraft(topic.id, 'image_alt', e.target.value)} placeholder="Alt text (optional)"/>
                          <button type="button" className="button ghost small" onClick={() => saveTopicAlt(topic)} disabled={busy === `alt-${topic.id}`}>Save alt</button>
                        </div>
                      </td>
                      <td><span className={`status-pill ${status.className}`}>{status.label}</span></td>
                      <td className="auto-topic-error">{topic.error || '—'}</td>
                      <td>
                        <div className="table-actions">
                          {topic.status === 'published' && linkedRun?.post_slug && SITE_URL && (
                            <a className="icon-button sm" href={`${SITE_URL}/blog/${linkedRun.post_slug}`} target="_blank" rel="noreferrer" title="Open post">
                              <ExternalLink className="icon-16" aria-hidden="true"/>
                            </a>
                          )}
                          {topic.status !== 'queued' && (
                            <button type="button" className="icon-button sm" onClick={() => retryTopic(topic)} disabled={busy === `retry-${topic.id}`} title="Queue again">
                              {busy === `retry-${topic.id}` ? <span className="btn-spinner" aria-hidden="true"/> : <RotateCcw className="icon-16" aria-hidden="true"/>}
                            </button>
                          )}
                          <button type="button" className="icon-button sm danger" onClick={() => setConfirmTopic(topic)} title="Remove topic">
                            <Trash2 className="icon-16" aria-hidden="true"/>
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </FormCard>

      {(runProgress.log.length > 0 || runProgress.active) && (
        <FormCard title="Agent run progress" description="Live step-by-step status from the auto-blog function.">
          <div className="auto-run-progress">
            <div className="auto-run-progress-top">
              <strong>{runProgress.message || 'Running...'}</strong>
              <span className="muted small">{runProgress.percent}%</span>
            </div>
            {runProgress.stuck && (
              <div className="auto-agent-msg error" style={{display:'grid',gap:8,margin:'8px 0'}} role="alert">
                <span>{runProgress.message}</span>
                <div className="auto-inline-row" style={{gap:8}}>
                  <button type="button" className="button small" onClick={retryCurrentStep} disabled={!!agentBusy || !!slotBusy}>Retry this step</button>
                  <button type="button" className="button ghost danger small" onClick={() => resetStuckSlot(slots.find(s => s.id === runProgress.slotId) || (runProgress.slotId ? { id: runProgress.slotId, run_id: runProgress.runId } : null))} disabled={!!agentBusy || !!slotBusy}>Reset stuck run</button>
                </div>
              </div>
            )}
            <div className="auto-progress-track" aria-hidden="true">
              <div className="auto-progress-fill" style={{ width: `${Math.max(5, runProgress.percent)}%`, background: runProgress.failed ? '#dc2626' : undefined }} />
            </div>
            <div className="auto-run-log" aria-live="polite">
              {runProgress.log.map((line, i) => <div key={`${i}-${line}`} className="auto-run-log-line">{line}</div>)}
            </div>
          </div>
        </FormCard>
      )}

      <FormCard title="Needs your approval" description="AI-generated drafts waiting for human review." actions={<span className="muted small">{pendingAgentPosts.length} pending</span>}>
        {pendingAgentPosts.length === 0 ? (
          <EmptyState icon="file" title="No pending AI drafts" description="When the agent runs in Review mode, drafts will appear here." />
        ) : (
          <div className="auto-approval-list">
            {pendingAgentPosts.map(post => {
              const run = autoRunMap.get(post.id)
              const sources = Array.isArray(post.sources) ? post.sources : []
              const facts = Array.isArray(post.facts) ? post.facts : []
              return (
                <div key={post.id} className="auto-approval-card">
                  {post.cover_image_url ? <img src={post.cover_image_url} alt={post.cover_alt || post.title} className="auto-approval-cover" loading="lazy" /> : <div className="auto-approval-cover placeholder">No image</div>}
                  <div className="auto-approval-body">
                    <div className="auto-approval-title-row">
                      <strong>{post.title || '(untitled draft)'}</strong>
                      <span className="auto-ai-badge">AI generated, not human checked</span>
                    </div>
                    <p className="muted small">{post.excerpt || 'No excerpt yet.'}</p>
                    <div className="auto-approval-meta">
                      <span>{post.reading_time ? `${post.reading_time} min read` : ''}</span>
                      <span>{countWords(post.content || '')} words</span>
                      <span>{sources.length} sources</span>
                      <span>{facts.length} facts</span>
                      {run?.serp_used ? <span>SerpApi used</span> : <span>No SerpApi</span>}
                    </div>
                    {sources.length > 0 && (
                      <div className="auto-approval-sources">
                        <span className="muted small">Sources:</span>
                        {sources.slice(0, 3).map((s, i) => <a key={i} href={s.link} target="_blank" rel="noreferrer" className="auto-source-link">{s.source || s.title || 'Source'}</a>)}
                      </div>
                    )}
                    {facts.length > 0 && (
                      <details className="auto-facts-details">
                        <summary>Facts to check ({facts.length})</summary>
                        <ul>{facts.slice(0, 8).map((f, i) => <li key={i}>{typeof f === 'string' ? f : (f?.text || JSON.stringify(f))}</li>)}</ul>
                      </details>
                    )}
                    <div className="auto-approval-actions">
                      <button type="button" className="button ghost small" onClick={() => openEditor(post)}><Pencil className="icon-14" aria-hidden="true"/> Open in editor</button>
                      <button type="button" className="button ghost small" onClick={() => openImagePicker(post)} disabled={imagePicker.loading && imagePicker.openFor === post.id}>{imagePicker.loading && imagePicker.openFor === post.id ? <span className="btn-spinner" aria-hidden="true"/> : <Search className="icon-14" aria-hidden="true"/>} Find another image</button>
                      <button type="button" className="button small" onClick={() => approveAgentPost(post)} disabled={!!agentBusy}><Check className="icon-14" aria-hidden="true"/> Approve</button>
                      <button type="button" className="button ghost danger small" onClick={() => rejectAgentPost(post)} disabled={!!agentBusy}><Trash2 className="icon-14" aria-hidden="true"/> Reject</button>
                    </div>
                    {imagePicker.openFor === post.id && (
                      <div className="auto-image-picker">
                        <div className="auto-inline-row" style={{ marginBottom: 8 }}>
                          <Input value={imagePicker.query} onChange={e => setImagePicker(c => ({ ...c, query: e.target.value }))} placeholder="Search with my own words (optional)" />
                          <button type="button" className="button ghost small" onClick={() => openImagePicker(post, imagePicker.query)} disabled={imagePicker.loading}>{imagePicker.loading ? 'Searching...' : 'Search'}</button>
                          <button type="button" className="button ghost small" onClick={() => setImagePicker({ openFor: '', post: null, candidates: [], loading: false, applyingId: null, query: '', error: '', message: '' })}>Close</button>
                        </div>
                        {imagePicker.error && <p className="field-warn">{imagePicker.error}</p>}
                        {imagePicker.loading ? <p className="muted small">Loading image options...</p> : imagePicker.candidates.length === 0 ? <p className="muted small">No good image found. Try different words.</p> : (
                          <div className="auto-image-candidates">
                            {imagePicker.candidates.map(c => (
                              <button key={c.id} type="button" className="auto-image-candidate" onClick={() => applyImageCandidate(post, c)} disabled={!!imagePicker.applyingId}>
                                <img src={c.thumb_url} alt={c.tags || 'Image option'} loading="lazy" />
                                <span className="auto-image-candidate-meta">{imagePicker.applyingId === c.id ? 'Applying...' : (c.author || 'Pixabay')}</span>
                              </button>
                            ))}
                          </div>
                        )}
                        <p className="muted small">Only the image you click will be saved. Pixabay credit is saved automatically.</p>
                      </div>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </FormCard>

      <FormCard title="Agent run history" description="Latest auto-blog agent runs (step machine).">
        {agentRuns.length === 0 ? (
          <EmptyState icon="file" title="No agent runs yet" description="Run now or wait for cron tick."/>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Topic</th>
                  <th>Status</th>
                  <th>Step</th>
                  <th>SerpApi</th>
                  <th>Post</th>
                  <th>Message</th>
                </tr>
              </thead>
              <tbody>
                {agentRuns.map(run => {
                  const linkedPost = posts.find(p => p.id === run.post_id)
                  return (
                    <tr key={run.id}>
                      <td>{formatDateTime(run.started_at)}</td>
                      <td className="auto-topic-cell"><strong>{run.topic || '—'}</strong></td>
                      <td><span className={`status-pill ${run.status === 'done' ? 'success' : run.status === 'failed' ? 'danger' : run.status === 'needs_approval' ? 'warning' : ''}`}>{run.status}</span></td>
                      <td>{run.step || '—'}</td>
                      <td>{run.serp_used ? 'Yes' : 'No'}</td>
                      <td>{linkedPost ? <button type="button" className="button ghost small" onClick={() => openEditor(linkedPost)}>Open</button> : (run.post_id ? 'Saved' : '—')}</td>
                      <td className="auto-topic-error">{run.message || '—'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </FormCard>

      {repeatedCovers.open && (
        <FormCard title="Repeated cover images" description="Posts sharing the same Pixabay image or same cover URL." actions={<button type="button" className="button ghost small" onClick={() => setRepeatedCovers({ open: false, loading: false, groups: [], error: '' })}>Close</button>}>
          {repeatedCovers.error && <p className="field-warn">{repeatedCovers.error}</p>}
          {repeatedCovers.loading ? <p className="muted small">Scanning posts...</p> : repeatedCovers.groups.length === 0 ? (
            <p className="muted small">No repeated covers found.</p>
          ) : (
            <div className="auto-repeat-list">
              {repeatedCovers.groups.map(group => (
                <div key={group.key} className="auto-repeat-group">
                  <div className="auto-repeat-head">
                    {group.cover_image_url ? <img src={group.cover_image_url} alt="Repeated cover" className="auto-repeat-thumb" loading="lazy" /> : <div className="auto-repeat-thumb placeholder" />}
                    <div>
                      <strong>{group.posts.length} posts share this cover</strong>
                      <p className="muted small">{group.cover_source_id ? `Pixabay ID: ${group.cover_source_id}` : group.cover_image_url}</p>
                    </div>
                  </div>
                  <div className="auto-repeat-posts">
                    {group.posts.map(p => (
                      <div key={p.id} className="auto-repeat-post-row">
                        <span className="auto-repeat-post-title">{p.title || p.slug || p.id}</span>
                        <div className="auto-inline-row">
                          <span className={`status-pill ${p.status === 'published' ? 'success' : p.status === 'draft' ? 'warning' : 'muted'}`}>{p.status || 'draft'}</span>
                          <button type="button" className="button ghost small" onClick={() => openImagePicker(p)} disabled={imagePicker.loading && imagePicker.openFor === p.id}>Find another image</button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
          {imagePicker.openFor && repeatedCovers.groups.some(g => g.posts.some(p => p.id === imagePicker.openFor)) && imagePicker.post && (
            <div className="auto-image-picker" style={{ marginTop: 12 }}>
              <p className="muted small" style={{ marginBottom: 8 }}>Picking image for: <strong>{imagePicker.post.title || imagePicker.post.slug}</strong></p>
              <div className="auto-inline-row" style={{ marginBottom: 8 }}>
                <Input value={imagePicker.query} onChange={e => setImagePicker(c => ({ ...c, query: e.target.value }))} placeholder="Search with my own words (optional)" />
                <button type="button" className="button ghost small" onClick={() => openImagePicker(imagePicker.post, imagePicker.query)} disabled={imagePicker.loading}>{imagePicker.loading ? 'Searching...' : 'Search'}</button>
                <button type="button" className="button ghost small" onClick={() => setImagePicker({ openFor: '', post: null, candidates: [], loading: false, applyingId: null, query: '', error: '', message: '' })}>Close</button>
              </div>
              {imagePicker.error && <p className="field-warn">{imagePicker.error}</p>}
              {imagePicker.loading ? <p className="muted small">Loading image options...</p> : imagePicker.candidates.length === 0 ? <p className="muted small">No good image found. Try different words.</p> : (
                <div className="auto-image-candidates">
                  {imagePicker.candidates.map(c => (
                    <button key={c.id} type="button" className="auto-image-candidate" onClick={() => applyImageCandidate(imagePicker.post, c)} disabled={!!imagePicker.applyingId}>
                      <img src={c.thumb_url} alt={c.tags || 'Image option'} loading="lazy" />
                      <span className="auto-image-candidate-meta">{imagePicker.applyingId === c.id ? 'Applying...' : (c.author || 'Pixabay')}</span>
                    </button>
                  ))}
                </div>
              )}
              <p className="muted small">Only the image you click will be saved.</p>
            </div>
          )}
        </FormCard>
      )}

      <FormCard title="Run log (legacy queue)" description="Latest old queue automation runs.">
        {runs.length === 0 ? (
          <EmptyState icon="file" title="No runs yet" description="Use Run now, or wait for the scheduler after it is enabled."/>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Time</th><th>Topic</th><th>Result</th><th>Post</th></tr></thead>
              <tbody>
                {runs.map(run => (
                  <tr key={run.id}>
                    <td><div className="auto-topic-cell"><span>{formatDateTime(run.created_at)}</span><span className="muted small">{relativeTime(run.created_at)}</span></div></td>
                    <td>{run.topic || '—'}</td>
                    <td><div className="auto-topic-cell"><span className={`status-pill ${run.status === 'success' ? 'success' : 'danger'}`}>{run.status === 'success' ? 'Success' : 'Error'}</span><span className="muted small">{run.message || '—'}</span></div></td>
                    <td>{run.post_slug && SITE_URL ? (<a className="table-link" href={`${SITE_URL}/blog/${run.post_slug}`} target="_blank" rel="noreferrer">{run.post_title || run.post_slug}</a>) : (run.post_title || '—')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </FormCard>

      <FormCard
        title="Published posts"
        description="Edit published, draft or archived posts. Changes go live on the public blog after save."
        actions={<span className="muted small">{filteredPosts.length} shown · {posts.length} total</span>}
      >
        <div className="auto-posts-toolbar">
          <div className="auto-posts-search">
            <Search className="icon-16" aria-hidden="true"/>
            <Input value={postQuery} onChange={e => setPostQuery(e.target.value)} placeholder="Search title, slug, category, tag..." aria-label="Search posts"/>
          </div>
          <Select value={postStatusFilter} onChange={e => setPostStatusFilter(e.target.value)} aria-label="Filter by status">
            <option value="all">All statuses</option>
            <option value="published">Published</option>
            <option value="draft">Draft</option>
            <option value="archived">Archived</option>
            <option value="scheduled">Scheduled</option>
          </Select>
          <label className="auto-missing-toggle">
            <input type="checkbox" checked={missingOnly} onChange={e => setMissingOnly(e.target.checked)}/>
            <span>Only posts with missing fields</span>
          </label>
        </div>

        {postsLoading ? <Spinner label="Loading posts..."/> : filteredPosts.length === 0 ? (
          <EmptyState icon="file" title="No posts found" description="Try a different filter, or wait for Auto Blog to publish a post."/>
        ) : (
          <div className="auto-posts-grid">
            {filteredPosts.map(post => {
              const warnings = missingPostWarnings(post)
              const cover = post.cover_image_url
              return (
                <article key={post.id} className="auto-post-card">
                  <div className="auto-post-card-media">
                    {cover ? <img src={cover} alt={post.cover_alt || post.title} loading="lazy"/> : <div className="auto-post-cover-empty">No image</div>}
                  </div>
                  <div className="auto-post-card-body">
                    <div className="auto-post-card-top">
                      <span className={`status-pill ${post.status === 'published' ? 'success' : post.status === 'draft' ? 'warning' : post.status === 'archived' ? 'muted' : 'info'}`}>{post.status}</span>
                      {post.auto_generated && <span className="auto-ai-badge">AI generated</span>}
                      <span className={`status-pill ${post.noindex ? 'muted' : 'info'}`}>{post.noindex ? 'noindex' : 'index'}</span>
                    </div>
                    <h3 className="auto-post-card-title">{post.title || '(Untitled)'}</h3>
                    <p className="auto-post-card-meta">
                      <span>{post.category || 'No category'}</span>
                      <span>·</span>
                      <span>{postDisplayDate(post.published_at || post.updated_at || post.created_at)}</span>
                    </p>
                    {warnings.length > 0 && (
                      <div className="auto-post-warnings">
                        {warnings.map(w => <span key={w} className="auto-warn-pill">{w}</span>)}
                      </div>
                    )}
                    <div className="auto-post-card-actions">
                      <button type="button" className="button secondary small" onClick={() => openEditor(post)}><Pencil className="icon-14" aria-hidden="true"/>Edit</button>
                      {SITE_URL && post.slug && post.status === 'published' && (
                        <a className="button ghost small" href={`${SITE_URL}/blog/${post.slug}`} target="_blank" rel="noreferrer"><ExternalLink className="icon-14" aria-hidden="true"/>View</a>
                      )}
                    </div>
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </FormCard>

      <Confirm
        open={!!confirmTopic}
        title="Remove topic?"
        message={confirmTopic ? `Remove "${confirmTopic.topic}" from the queue? This only removes this topic and cannot be undone.` : ''}
        confirmLabel="Remove topic"
        danger
        busy={busy === 'delete'}
        onCancel={closeConfirm}
        onConfirm={removeTopic}
      />

      <Confirm
        open={!!confirmDeletePost}
        title="Delete post?"
        message={confirmDeletePost ? `Delete "${confirmDeletePost.title || confirmDeletePost.slug}" permanently? This cannot be undone.` : ''}
        confirmLabel="Delete post"
        danger
        busy={editorBusy === 'delete-post'}
        onCancel={() => { if (editorBusy !== 'delete-post') setConfirmDeletePost(null) }}
        onConfirm={deletePost}
      />

      <Confirm
        open={confirmCloseEditor}
        title="Discard unsaved changes?"
        message="You have unsaved changes in this post. Close without saving?"
        confirmLabel="Discard changes"
        danger
        busy={false}
        onCancel={() => setConfirmCloseEditor(false)}
        onConfirm={closeEditorNow}
      />

      {editorOpen && editor && (
        <div className="auto-editor-overlay" role="dialog" aria-modal="true" aria-label="Edit post" onMouseDown={e => { if (e.target === e.currentTarget) requestCloseEditor() }}>
          <div className="auto-editor-drawer" onMouseDown={e => e.stopPropagation()}>
            <div className="auto-editor-head">
              <div>
                <p className="eyebrow">Edit post</p>
                <h2 className="auto-editor-title">{editor.title || 'Untitled post'}</h2>
                <p className="muted small">
                  {editorDirty ? 'Unsaved changes' : 'All changes saved'}{editor.updated_at ? ` · Updated ${relativeTime(editor.updated_at)}` : ''}
                  {editor.auto_generated && <span className="auto-ai-badge" style={{marginLeft:8}}>AI generated, not human checked</span>}
                </p>
              </div>
              <div className="auto-editor-head-actions">
                <button type="button" className="button ghost small" onClick={fixAllMissing} disabled={!!editorBusy}>
                  {editorBusy === 'ai-all' ? <span className="btn-spinner" aria-hidden="true"/> : <Sparkles className="icon-14" aria-hidden="true"/>}
                  <span>Fix all missing with AI</span>
                </button>
                <button type="button" className="icon-button" onClick={requestCloseEditor} aria-label="Close editor"><X className="icon-18" aria-hidden="true"/></button>
              </div>
            </div>

            {editorNotice && <div className="auto-editor-notice"><CheckPill />{editorNotice}</div>}
            {editorValidation.warnings.length > 0 && (
              <div className="auto-editor-warnings">
                {editorValidation.warnings.map(w => <span key={w} className="auto-warn-pill"><AlertTriangle className="icon-12" aria-hidden="true"/>{w}</span>)}
              </div>
            )}

            {aiPreview && (
              <div className="auto-ai-preview">
                <div className="auto-ai-preview-head">
                  <strong>{aiPreview.kind === 'all' ? 'AI suggestions for missing fields' : `AI suggestion: ${aiPreview.field.replace('_', ' ')}`}</strong>
                  <span className="muted small">Review before applying. No facts/links/stats are invented by this UI.</span>
                </div>
                <pre className="auto-ai-preview-body">{typeof aiPreview.value === 'string' ? aiPreview.value : JSON.stringify(aiPreview.value, null, 2)}</pre>
                <div className="auto-ai-preview-actions">
                  <button type="button" className="button" onClick={() => aiPreview.kind === 'all' ? applyAllSuggestions() : applySuggestion(aiPreview.field, aiPreview.value)}>Use this</button>
                  <button type="button" className="button ghost" onClick={() => setAiPreview(null)}>Discard</button>
                </div>
              </div>
            )}

            <div className="auto-editor-body">
              <section className="auto-editor-section">
                <Field label="Title" htmlFor="edit-title" hint={`${editor.title.trim().length} chars (target 40-65)`}>
                  <Input id="edit-title" value={editor.title} onChange={e => onEditorTitle(e.target.value)} />
                </Field>

                <Field label="Slug" htmlFor="edit-slug" hint={editorSlugUnlocked ? 'Unlocked: changing slug will save the old slug for a 301 redirect.' : 'Locked to avoid breaking links.'}>
                  <div className="auto-inline-row">
                    <Input id="edit-slug" value={editor.slug} onChange={e => setEditorField('slug', e.target.value)} disabled={!editorSlugUnlocked} />
                    {!editorSlugUnlocked ? (
                      <button type="button" className="button ghost small" onClick={() => { if (window.confirm('Changing the slug breaks the old link. Continue?')) setEditorSlugUnlocked(true) }}><Unlock className="icon-14" aria-hidden="true"/>Unlock</button>
                    ) : (
                      <span className="field-warn">Old slug will redirect (301)</span>
                    )}
                  </div>
                </Field>

                <Field label="Excerpt" htmlFor="edit-excerpt" hint={`${editor.excerpt.length}/200`}>
                  <Textarea id="edit-excerpt" rows={3} value={editor.excerpt} onChange={e => setEditorField('excerpt', e.target.value)} />
                  <button type="button" className="button ghost small auto-ai-inline" onClick={() => suggestField('excerpt')} disabled={!!editorBusy}>{editorBusy === 'ai-excerpt' ? '...' : 'Suggest with AI'}</button>
                </Field>

                <FormGrid>
                  <Field label="Focus keyword" htmlFor="edit-focus">
                    <Input id="edit-focus" value={editor.focus_keyword} onChange={e => setEditorField('focus_keyword', e.target.value)} />
                    <button type="button" className="button ghost small auto-ai-inline" onClick={() => suggestField('focus_keyword')} disabled={!!editorBusy}>{editorBusy === 'ai-focus_keyword' ? '...' : 'Suggest with AI'}</button>
                  </Field>
                  <Field label="Target reader" htmlFor="edit-reader">
                    <Input id="edit-reader" value={editor.target_reader} onChange={e => setEditorField('target_reader', e.target.value)} />
                  </Field>
                </FormGrid>

                <Field label="Meta title" htmlFor="edit-meta-title" hint={`${editor.seo_title.length}/60`}>
                  <Input id="edit-meta-title" value={editor.seo_title} onChange={e => setEditorField('seo_title', e.target.value)} />
                  <button type="button" className="button ghost small auto-ai-inline" onClick={() => suggestField('meta_title')} disabled={!!editorBusy}>{editorBusy === 'ai-meta_title' ? '...' : 'Suggest with AI'}</button>
                </Field>

                <Field label="Meta description" htmlFor="edit-meta-desc" hint={`${editor.seo_description.length}/160`}>
                  <Textarea id="edit-meta-desc" rows={3} value={editor.seo_description} onChange={e => setEditorField('seo_description', e.target.value)} />
                  <button type="button" className="button ghost small auto-ai-inline" onClick={() => suggestField('meta_description')} disabled={!!editorBusy}>{editorBusy === 'ai-meta_description' ? '...' : 'Suggest with AI'}</button>
                </Field>

                <FormGrid>
                  <Field label="Category" htmlFor="edit-category">
                    <div className="auto-inline-row">
                      <Select id="edit-category" value={editor.category} onChange={e => { if (e.target.value === '__new__') { addEditorCategory(); return } setEditorField('category', e.target.value) }}>
                        <option value="">Select category</option>
                        {categories.map(c => <option key={c} value={c}>{c}</option>)}
                        <option value="__new__">+ New category…</option>
                      </Select>
                    </div>
                    <button type="button" className="button ghost small auto-ai-inline" onClick={() => suggestField('category')} disabled={!!editorBusy}>{editorBusy === 'ai-category' ? '...' : 'Suggest with AI'}</button>
                  </Field>
                  <Field label="Tags (comma separated)" htmlFor="edit-tags" hint={`${cleanTags(editor.tags).length} tags (target 3-6)`}>
                    <Input id="edit-tags" value={Array.isArray(editor.tags) ? editor.tags.join(', ') : editor.tags} onChange={e => setEditorField('tags', e.target.value)} />
                    <button type="button" className="button ghost small auto-ai-inline" onClick={() => suggestField('tags')} disabled={!!editorBusy}>{editorBusy === 'ai-tags' ? '...' : 'Suggest with AI'}</button>
                  </Field>
                </FormGrid>
              </section>

              <section className="auto-editor-section">
                <h3 className="auto-editor-section-title">Cover image</h3>
                {editor.cover_image_url ? <img src={editor.cover_image_url} alt={editor.cover_alt || editor.title} className="auto-editor-cover" /> : <div className="auto-editor-cover-empty">No cover image</div>}
                <div className="auto-inline-row">
                  <label className="button secondary small">
                    <Upload className="icon-14" aria-hidden="true"/><span>{editorBusy === 'image' ? 'Uploading...' : 'Upload image'}</span>
                    <input ref={editorImageRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={e => handleEditorImageUpload(e.target.files?.[0])}/>
                  </label>
                  {editor.cover_image_url && <button type="button" className="button ghost small" onClick={() => setEditorField('cover_image_url', '')}>Remove image</button>}
                </div>
                <Field label="Image URL (https)" htmlFor="edit-image-url">
                  <Input id="edit-image-url" value={editor.cover_image_url} onChange={e => setEditorField('cover_image_url', e.target.value)} placeholder="https://..." />
                </Field>
                <Field label="Image alt text" htmlFor="edit-alt">
                  <Input id="edit-alt" value={editor.cover_alt} onChange={e => setEditorField('cover_alt', e.target.value)} />
                  <button type="button" className="button ghost small auto-ai-inline" onClick={() => suggestField('alt_text')} disabled={!!editorBusy}>{editorBusy === 'ai-alt_text' ? '...' : 'Suggest with AI'}</button>
                </Field>
              </section>

              <section className="auto-editor-section">
                <div className="auto-editor-section-head">
                  <h3 className="auto-editor-section-title">Content (Markdown)</h3>
                  <div className="auto-inline-row">
                    <button type="button" className={`button ghost small ${editorTab === 'write' ? 'active' : ''}`} onClick={() => setEditorTab('write')}>Write</button>
                    <button type="button" className={`button ghost small ${editorTab === 'preview' ? 'active' : ''}`} onClick={() => setEditorTab('preview')}><Eye className="icon-14" aria-hidden="true"/>Preview</button>
                  </div>
                </div>
                {editorTab === 'preview' ? (
                  <div className="auto-editor-preview" dangerouslySetInnerHTML={{ __html: previewHtml || '<p class="muted">Nothing to preview.</p>' }} />
                ) : (
                  <Textarea rows={18} value={editor.content} onChange={e => setEditorField('content', e.target.value)} placeholder="Write Markdown content..." />
                )}
              </section>

              <section className="auto-editor-section">
                <div className="auto-editor-section-head">
                  <h3 className="auto-editor-section-title">FAQ</h3>
                  <div className="auto-inline-row">
                    <button type="button" className="button ghost small" onClick={() => suggestField('faq')} disabled={!!editorBusy}>{editorBusy === 'ai-faq' ? '...' : 'Suggest with AI'}</button>
                    <button type="button" className="button ghost small" onClick={() => setEditorField('faq', [...(editor.faq || []), { q: '', a: '' }])}><Plus className="icon-14" aria-hidden="true"/>Add</button>
                  </div>
                </div>
                {(editor.faq || []).length === 0 && <p className="muted small">No FAQ items.</p>}
                {(editor.faq || []).map((item, idx) => (
                  <div key={idx} className="auto-faq-item">
                    <Input value={item.q} onChange={e => { const next = [...editor.faq]; next[idx] = { ...next[idx], q: e.target.value }; setEditorField('faq', next) }} placeholder={`Question ${idx + 1}`} />
                    <Textarea rows={2} value={item.a} onChange={e => { const next = [...editor.faq]; next[idx] = { ...next[idx], a: e.target.value }; setEditorField('faq', next) }} placeholder="Answer" />
                    <button type="button" className="button ghost small danger" onClick={() => setEditorField('faq', editor.faq.filter((_, i) => i !== idx))}>Remove</button>
                  </div>
                ))}
              </section>

              <section className="auto-editor-section">
                <h3 className="auto-editor-section-title">Publishing</h3>
                <FormGrid>
                  <Field label="Status" htmlFor="edit-status">
                    <Select id="edit-status" value={editor.status} onChange={e => setEditorField('status', e.target.value)}>
                      {POST_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
                    </Select>
                  </Field>
                  <Field label="Publish date & time (IST)" htmlFor="edit-published-at">
                    <Input id="edit-published-at" type="datetime-local" value={editor.published_at || ''} onChange={e => setEditorField('published_at', e.target.value)} />
                  </Field>
                </FormGrid>
                <label className="auto-missing-toggle"><input type="checkbox" checked={!!editor.noindex} onChange={e => setEditorField('noindex', e.target.checked)} /><span>Hide from Google (noindex)</span></label>
              </section>

              <section className="auto-editor-section">
                <div className="auto-editor-section-head">
                  <h3 className="auto-editor-section-title">Versions</h3>
                  <span className="muted small">Last {REVISION_LIMIT} saved snapshots</span>
                </div>
                {revisions.length === 0 ? <p className="muted small">No saved revisions yet (created on next save).</p> : (
                  <div className="auto-revisions">
                    {revisions.map(rev => (
                      <div key={rev.id} className="auto-revision-row">
                        <span>{formatDateTime(rev.created_at)}</span>
                        <button type="button" className="button ghost small" onClick={() => revertToRevision(rev)}><RotateCcw className="icon-14" aria-hidden="true"/>Revert</button>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>

            <div className="auto-editor-footer">
              <button type="button" className="button ghost danger" onClick={() => setConfirmDeletePost(editor)} disabled={!!editorBusy}>Delete</button>
              <div className="auto-editor-footer-right">
                <button type="button" className="button ghost" onClick={requestCloseEditor} disabled={!!editorBusy}>Cancel</button>
                {editor.status !== 'published' && <button type="button" className="button secondary" onClick={() => savePost('publish')} disabled={!!editorBusy || !editorDirty}>{editorBusy === 'publish' ? 'Saving...' : 'Save and publish'}</button>}
                <button type="button" className="button" onClick={() => savePost('save')} disabled={!!editorBusy || !editorDirty}>{editorBusy === 'save' ? 'Saving...' : 'Save changes'}</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function CheckPill() {
  return <span className="auto-notice-dot" aria-hidden="true" />
}


export default function AutoBlog(props) {
  return <AutoBlogBoundary><AutoBlogInner {...props} /></AutoBlogBoundary>
}
