import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { marked } from 'marked'
import DOMPurify from 'dompurify'
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Bold,
  CheckCircle2,
  ChevronDown,
  Code,
  Copy,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Italic,
  Link as LinkIcon,
  List as ListIcon,
  ListOrdered,
  Minus,
  PenLine,
  Plus,
  Quote,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Unlock,
  Upload,
  Wand2,
  X
} from 'lucide-react'
import { supabase } from '../supabase'
import { ErrorBanner, Modal, Spinner } from '../components/ui'
import { CollapseCard, Field, FormCard, Input, Select, SubCard, Textarea } from '../components/Form'
import {
  buildSeoChecks,
  countWords,
  experiencePoints,
  includesKeyword,
  metaTitleFrom,
  readingTime,
  seoScoreOf,
  slugHasKeyword,
  slugify
} from '../lib/blogRules'
import { BLOG_CATEGORIES, mergeCategories, slugifyCategory } from '../config/blogCategories'

const SITE_URL = (import.meta.env.VITE_SITE_URL || '').replace(/\/+$/, '')
const MAX_SOURCE_BYTES = 15 * 1024 * 1024
const MAX_OUTPUT_BYTES = 300 * 1024
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']

const MANUAL_CHECKS = [
  { key: 'read_full', label: 'I read the full blog once, no strange lines' },
  { key: 'experience_true', label: 'My experience in the blog is true' },
  { key: 'images_own', label: 'Images are mine or from a free site' }
]

const AFTER_CHECKS = [
  { key: 'after_source', label: 'Page source shows the post text' },
  { key: 'after_meta_title', label: 'Meta title is correct' },
  { key: 'after_canonical', label: 'Canonical is its own link' },
  { key: 'after_sitemap', label: 'Post is in /sitemap.xml' },
  { key: 'after_whatsapp', label: 'WhatsApp share preview looks right' },
  { key: 'after_indexing', label: 'Request Indexing in Search Console' }
]

const AI_LENGTH_TARGET = { Short: 800, Medium: 1000, Long: 1400 }
const REGEN_FIELDS = new Set(['title', 'slug', 'meta_title', 'meta_description', 'excerpt', 'tags', 'alt_text', 'faq', 'category'])
const LOCAL_FIX_FIELDS = {
  keyword_title: 'title',
  keyword_slug: 'slug',
  keyword_meta: 'meta_description',
  meta_title_length: 'meta_title',
  meta_description_length: 'meta_description',
  slug_quality: 'slug',
  images: 'alt_text',
  faqs: 'faq'
}

const FIELD_ALIASES = {
  seo_title: 'meta_title',
  seo_description: 'meta_description',
  cover_alt: 'alt_text',
  alt: 'alt_text',
  alt_text: 'alt_text',
  meta_title: 'meta_title',
  meta_description: 'meta_description'
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const isLimitError = value => /free limit|limit reached|too many requests|\b429\b/i.test(String(value || ''))

const blank = {
  title: '',
  slug: '',
  excerpt: '',
  content: '',
  content_html: '',
  cover_image_url: '',
  cover_alt: '',
  image_credit: '',
  cover_source_id: '',
  category: '',
  tags: [],
  status: 'draft',
  published_at: '',
  seo_title: '',
  seo_description: '',
  faq: [],
  author: 'Sachin Moun',
  reading_time: 1,
  focus_keyword: '',
  experience_notes: '',
  target_reader: '',
  language: 'English',
  outline: [],
  facts: [],
  facts_checked: false,
  checklist: {},
  internal_links: [],
  noindex: false,
  post_to_blogger: false,
  blogger_mode: 'teaser',
  blogger_draft: true,
  blogger_is_live: false,
  blogger_post_id: '',
  blogger_url: '',
  blogger_synced_at: null,
  blogger_error: ''
}

function toLocalInput(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000)
  return local.toISOString().slice(0, 16)
}

function cleanFaq(items) {
  if (!Array.isArray(items)) return []
  return items
    .map(item => ({ q: (item?.q || '').trim(), a: (item?.a || '').trim() }))
    .filter(item => item.q || item.a)
    .slice(0, 20)
}

function cleanChecklist(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

function rowToForm(row) {
  const title = row.title || ''
  const autoTitle = metaTitleFrom(title)
  return {
    title,
    slug: row.slug || '',
    excerpt: row.excerpt || '',
    content: row.content || '',
    content_html: row.content_html || '',
    cover_image_url: row.cover_image_url || '',
    cover_alt: row.cover_alt || '',
    image_credit: row.image_credit || '',
    cover_source_id: row.cover_source_id || '',
    category: row.category || '',
    tags: Array.isArray(row.tags) ? row.tags : [],
    status: row.status === 'published' ? 'published' : row.status === 'scheduled' ? 'scheduled' : 'draft',
    published_at: toLocalInput(row.published_at),
    seo_title: row.seo_title || autoTitle,
    seo_description: row.seo_description || '',
    faq: Array.isArray(row.faq) ? row.faq.map(item => ({ q: item?.q || '', a: item?.a || '' })) : [],
    author: row.author || 'Sachin Moun',
    reading_time: row.reading_time || 1,
    focus_keyword: row.focus_keyword || '',
    experience_notes: row.experience_notes || '',
    target_reader: row.target_reader || '',
    language: row.language === 'Hindi' || row.language === 'Hinglish' ? row.language : 'English',
    outline: Array.isArray(row.outline) ? row.outline : [],
    facts: Array.isArray(row.facts) ? row.facts.map(item => ({ text: item?.text || '', checked: !!item?.checked })) : [],
    facts_checked: !!row.facts_checked,
    checklist: cleanChecklist(row.checklist),
    internal_links: Array.isArray(row.internal_links) ? row.internal_links : [],
    noindex: !!row.noindex,
    post_to_blogger: !!row.post_to_blogger,
    blogger_mode: row.blogger_mode === 'full' ? 'full' : 'teaser',
    blogger_draft: row.blogger_draft !== false,
    blogger_is_live: !!row.blogger_is_live,
    blogger_post_id: row.blogger_post_id || '',
    blogger_url: row.blogger_url || '',
    blogger_synced_at: row.blogger_synced_at || null,
    blogger_error: row.blogger_error || ''
  }
}

function formatSaved(value) {
  if (!value) return 'Not saved yet'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Not saved yet'
  return date.toLocaleString()
}

function formatBytes(bytes) {
  if (!bytes) return '0 KB'
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

function wordCountOf(value) {
  return String(value || '').trim().split(/\s+/).filter(Boolean).length
}

function rangeState(value, min, max) {
  const length = String(value || '').trim().length
  if (!length) return 'bad'
  if (length >= min && length <= max) return 'good'
  const near = length >= Math.max(0, min - 10) && length <= max + 10
  return near ? 'warn' : 'bad'
}

async function invokeAuthedFunction(name, body) {
  const { data: sessionData } = await supabase.auth.getSession()
  let session = sessionData?.session
  if (!session?.access_token) throw new Error('Please log in again (no_session).')

  const invoke = (token) => supabase.functions.invoke(name, {
    body,
    headers: { Authorization: `Bearer ${token}` },
  })

  let { data, error } = await invoke(session.access_token)
  let payload = null
  if (error) {
    try { payload = await error?.context?.json?.() } catch { /* ignore */ }
  }

  if ((payload?.reason === 'bad_token' || payload?.reason === 'no_token') && session.refresh_token) {
    const refreshed = await supabase.auth.refreshSession()
    const nextToken = refreshed.data?.session?.access_token
    if (nextToken) {
      ({ data, error } = await invoke(nextToken))
      payload = null
    }
  }

  if (error) {
    let message = error?.message || 'Request failed.'
    try {
      const p = payload || await error?.context?.json?.()
      if (p?.message) message = p.message
      else if (p?.error) message = p.error
    } catch { /* ignore */ }
    throw new Error(message)
  }
  return data
}

async function invokeAI(body) {
  const data = await invokeAuthedFunction('ai-generate', body)
  if (!data || data.ok !== true) throw new Error(data?.message || data?.error || 'AI request failed, try again')
  return data.data || {}
}

async function nextFreeSlug(base) {
  const fallback = `${base}-2`
  try {
    const { data, error } = await supabase.from('blog_posts').select('slug').like('slug', `${base}-%`)
    if (error || !data) return fallback
    const used = new Set(data.map(row => row.slug))
    let n = 2
    while (used.has(`${base}-${n}`)) n += 1
    return `${base}-${n}`
  } catch {
    return fallback
  }
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => { URL.revokeObjectURL(url); resolve(image) }
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read this image')) }
    image.src = url
  })
}

function canvasToBlob(canvas, type, quality) {
  return new Promise(resolve => canvas.toBlob(resolve, type, quality))
}

async function prepareImage(file) {
  if (!IMAGE_TYPES.includes(file.type)) throw new Error('Only JPG, PNG or WEBP images are allowed')
  if (file.size > MAX_SOURCE_BYTES) throw new Error('Image is too large. Please pick one under 15 MB.')
  const image = await loadImage(file)
  const maxWidth = 1200
  const scale = Math.min(1, maxWidth / image.width)
  const width = Math.max(1, Math.round(image.width * scale))
  const height = Math.max(1, Math.round(image.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  context.drawImage(image, 0, 0, width, height)
  let blob = null
  for (const quality of [0.85, 0.8, 0.75, 0.7, 0.65, 0.6, 0.55, 0.5]) {
    blob = await canvasToBlob(canvas, 'image/webp', quality)
    if (blob && blob.size <= MAX_OUTPUT_BYTES) break
  }
  if (!blob) throw new Error('Could not process this image')
  if (blob.size > MAX_OUTPUT_BYTES) throw new Error('Could not compress under 300 KB. Try a smaller image.')
  return { blob, width, height, size: blob.size }
}

function AiButton({ onClick, busy, label = 'Generate with AI', disabled, icon = 'sparkles' }) {
  const Icon = icon === 'refresh' ? RefreshCw : Sparkles
  return (
    <button type="button" className="ai-mini" onClick={onClick} disabled={disabled || busy} title={label}>
      {busy ? <span className="btn-spinner" aria-hidden="true"/> : <Icon className="icon-16" aria-hidden="true"/>}
      <span>{busy ? 'Generating...' : label}</span>
    </button>
  )
}

function RegenIcon({ onClick, busy, disabled, label }) {
  return (
    <button type="button" className="icon-button sm regen-icon" onClick={onClick} disabled={disabled || busy} title={label} aria-label={label}>
      {busy ? <span className="btn-spinner" aria-hidden="true"/> : <RefreshCw className="icon-16" aria-hidden="true"/>}
    </button>
  )
}

function FieldState({ state, children, count }) {
  return (
    <div className={`field-state ${state || ''}`}>
      <span>{children}</span>
      {count != null && <span className="field-state-count">{count}</span>}
    </div>
  )
}

function CheckRow({ checked, onChange, children, disabled }) {
  return (
    <label className={`check-row${disabled ? ' disabled' : ''}`}>
      <input type="checkbox" checked={!!checked} onChange={e => onChange(e.target.checked)} disabled={disabled}/>
      <span>{children}</span>
    </label>
  )
}

export default function BlogEditor({ id, notify }) {
  const nav = useNavigate()
  const notifyRef = useRef(notify)
  notifyRef.current = notify

  const [form, setForm] = useState(blank)
  const [baseline, setBaseline] = useState(JSON.stringify(blank))
  const [ready, setReady] = useState(false)
  const [loading, setLoading] = useState(!!id)
  const [notFound, setNotFound] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [categoryOptions, setCategoryOptions] = useState(BLOG_CATEGORIES)
  const [slugError, setSlugError] = useState('')
  const [mode, setMode] = useState('write')
  const [slugTouched, setSlugTouched] = useState(false)
  const [seoTitleTouched, setSeoTitleTouched] = useState(false)
  const [lastSaved, setLastSaved] = useState(null)
  const [tagOptions, setTagOptions] = useState([])
  const [publishedSlugs, setPublishedSlugs] = useState([])
  const [tagInput, setTagInput] = useState('')
  const [coverBusy, setCoverBusy] = useState(false)
  const [contentUploading, setContentUploading] = useState(false)
  const [coverTab, setCoverTab] = useState('upload')
  const [imageUrlInput, setImageUrlInput] = useState('')
  const [imageUrlError, setImageUrlError] = useState('')
  const [coverInfo, setCoverInfo] = useState(null)
  const [contentImage, setContentImage] = useState(null)
  const [ai, setAi] = useState({ keywords: '', tone: 'Simple', language: 'English', length: 'Medium' })
  const [aiOpen, setAiOpen] = useState(true)
  const [aiTask, setAiTask] = useState(null)
  const [aiNotice, setAiNotice] = useState('')
  const [aiUndo, setAiUndo] = useState(null)
  const [aiConfirm, setAiConfirm] = useState(null)
  const [pendingImprove, setPendingImprove] = useState(null)
  const [publishConfirm, setPublishConfirm] = useState(null)
  const [slugLocked, setSlugLocked] = useState(false)
  const [slugUnlocked, setSlugUnlocked] = useState(false)
  const [slugStatus, setSlugStatus] = useState({ checking: false, taken: false })
  const [originalSlug, setOriginalSlug] = useState('')
  const [originalStatus, setOriginalStatus] = useState('draft')
  const [outlineTitles, setOutlineTitles] = useState([])
  const [imagePicker, setImagePicker] = useState({ open: false, loading: false, applyingId: null, query: '', candidates: [], error: '', note: '' })
  const [selectedTitleIndex, setSelectedTitleIndex] = useState(0)
  const [outlineApproved, setOutlineApproved] = useState(false)
  const [writeProgress, setWriteProgress] = useState(null)
  const [writeCountdown, setWriteCountdown] = useState(0)
  const [writeResume, setWriteResume] = useState(null)
  const [checkResults, setCheckResults] = useState(null)
  const [checkBusy, setCheckBusy] = useState(false)
  const [linkSuggestions, setLinkSuggestions] = useState([])
  const [linkBusy, setLinkBusy] = useState(false)
  const [factsBusy, setFactsBusy] = useState(false)
  const [candidatePosts, setCandidatePosts] = useState([])
  const [briefMissing, setBriefMissing] = useState([])
  const [bloggerBusy, setBloggerBusy] = useState(false)

  const contentRef = useRef(null)
  const coverInputRef = useRef(null)
  const contentImageRef = useRef(null)
  const titleRef = useRef(null)
  const cancelWriteRef = useRef(false)
  const writingRef = useRef(false)

  const autosaveKey = `blog_draft_${id || 'new'}`
  const dirty = ready && JSON.stringify(form) !== baseline
  const words = useMemo(() => countWords(form.content), [form.content])
  const readTime = readingTime(words)
  const previewHtml = useMemo(() => DOMPurify.sanitize(marked.parse(form.content || '')), [form.content])
  const isLiveStatus = form.status === 'published' || (form.status === 'scheduled' && form.published_at && new Date(form.published_at).getTime() <= Date.now())
  const showLive = SITE_URL && isLiveStatus && form.slug
  const locked = slugLocked && !slugUnlocked

  const keyword = form.focus_keyword.trim()
  const factsList = form.facts
    .map(item => ({ text: String(item.text || '').trim(), checked: !!item.checked }))
    .filter(item => item.text)
  const factsReady = factsList.length === 0 || factsList.every(item => item.checked)
  const factsChecked = factsReady && form.facts_checked
  const factsTickCount = factsList.filter(item => item.checked).length

  const experiencePointList = experiencePoints(form.experience_notes)
  const faqCount = cleanFaq(form.faq).length
  const slugWordCount = form.slug.split('-').filter(Boolean).length
  const slugSyntax = /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(form.slug)
  const slugHasKeywordValue = slugHasKeyword(form.slug, keyword)
  const slugUnique = !slugStatus.taken
  const metaDescriptionLength = form.seo_description.length
  const metaTitleLength = form.seo_title.length
  const altWords = wordCountOf(form.cover_alt)
  const targetWarns = /everyone|every body|all people|sab log/i.test(form.target_reader)

  const titleState = !form.title
    ? 'bad'
    : (rangeState(form.title, 40, 65) === 'good' && includesKeyword(form.title, keyword))
      ? 'good'
      : (!keyword || !includesKeyword(form.title, keyword)) && rangeState(form.title, 40, 65) === 'bad'
        ? 'bad'
        : 'warn'
  const slugState = !form.slug
    ? 'bad'
    : slugSyntax && slugWordCount >= 3 && slugWordCount <= 6 && slugUnique && (!keyword || slugHasKeywordValue)
      ? 'good'
      : slugSyntax && slugUnique
        ? 'warn'
        : 'bad'
  const metaTitleState = !metaTitleLength ? 'bad' : metaTitleLength <= 60 ? 'good' : 'bad'
  const metaDescriptionState = metaDescriptionLength >= 140 && metaDescriptionLength <= 160 ? 'good' : 'bad'
  const excerptState = !form.excerpt.length ? 'bad' : form.excerpt.length <= 200 ? (form.excerpt.length >= 120 ? 'good' : 'warn') : 'bad'
  const altState = !altWords ? 'bad' : altWords >= 5 && altWords <= 15 ? 'good' : 'warn'
  const contentState = words >= 800 && words <= 1500 ? 'good' : (words >= 600 && words <= 1800) ? 'warn' : 'bad'
  const faqState = faqCount >= 3 && faqCount <= 5 ? 'good' : faqCount === 0 ? 'bad' : 'warn'
  const tagState = form.tags.length >= 3 && form.tags.length <= 6 ? 'good' : form.tags.length === 0 ? 'bad' : 'warn'
  const experienceState = experiencePointList.length >= 3 && experiencePointList.length <= 5 ? 'good' : experiencePointList.length === 0 ? 'bad' : 'warn'
  const keywordWordCount = wordCountOf(keyword)
  const keywordState = !keyword ? 'bad' : keywordWordCount >= 2 && keywordWordCount <= 5 ? 'good' : 'bad'
  const targetReaderState = !form.target_reader.trim() ? 'bad' : targetWarns ? 'warn' : 'good'

  const scheduledTime = form.published_at ? new Date(form.published_at).getTime() : NaN
  const scheduleOk = form.status !== 'scheduled' || (Number.isFinite(scheduledTime) && scheduledTime > Date.now())
  const canonical = form.slug ? `${SITE_URL}/blog/${form.slug}` : ''

  const seoChecks = buildSeoChecks(
    { ...form, facts: factsList },
    { slugUnique, publishedSlugs }
  )
  const seoScore = seoScoreOf(seoChecks)
  const seoIssues = seoChecks.filter(check => !check.ok)
  const hasPublished = originalStatus === 'published' || form.status === 'published' || isLiveStatus

  useEffect(() => {
    let active = true
    cancelWriteRef.current = false
    writingRef.current = false
    setReady(false)
    setLoading(!!id)
    setNotFound(false)
    setError('')
    setSlugUnlocked(false)

    const init = async () => {
      let dbForm = null
      let stamp = 0
      if (id) {
        const { data, error: e } = await supabase.from('blog_posts').select('*').eq('id', id).maybeSingle()
        if (!active) return
        if (e) {
          setError(e.message)
          notifyRef.current?.(e.message, 'error')
          setLoading(false)
          setReady(true)
          return
        }
        if (!data) {
          setNotFound(true)
          setLoading(false)
          setReady(true)
          return
        }
        dbForm = rowToForm(data)
        stamp = new Date(data.updated_at || data.created_at || 0).getTime()
        setLastSaved(data.updated_at || null)
        setSlugLocked(data.status === 'published')
        setOriginalSlug(data.slug || '')
        setOriginalStatus(data.status || 'draft')
        setSeoTitleTouched(!!data.seo_title && data.seo_title !== metaTitleFrom(data.title))
      } else {
        setSlugLocked(false)
        setOriginalSlug('')
        setOriginalStatus('draft')
        setSeoTitleTouched(false)
      }

      const base = dbForm || { ...blank }
      let start = base
      let restored = false
      try {
        const raw = localStorage.getItem(autosaveKey)
        if (raw) {
          const local = JSON.parse(raw)
          if (local?.form) {
            const localStamp = Number(local.savedAt) || 0
            if (!id || localStamp > stamp) {
              start = {
                ...base,
                ...local.form,
                tags: Array.isArray(local.form.tags) ? local.form.tags : [],
                faq: Array.isArray(local.form.faq) ? local.form.faq : [],
                facts: Array.isArray(local.form.facts) ? local.form.facts : [],
                outline: Array.isArray(local.form.outline) ? local.form.outline : [],
                internal_links: Array.isArray(local.form.internal_links) ? local.form.internal_links : [],
                checklist: cleanChecklist(local.form.checklist)
              }
              restored = true
            }
          }
        }
      } catch { /* ignore malformed local draft */ }

      if (!active) return
      setForm(start)
      setImageUrlInput(start.cover_image_url || '')
      setCoverInfo(null)
      setSlugTouched(!!start.slug)
      setOutlineTitles([])
      setSelectedTitleIndex(0)
      setOutlineApproved(!!cleanChecklist(start.checklist).outline_approved)
      setWriteProgress(null)
      setWriteCountdown(0)
      setWriteResume(null)
      setCheckResults(null)
      setLinkSuggestions([])
      if (start.seo_title && start.seo_title !== metaTitleFrom(start.title)) setSeoTitleTouched(true)
      setBaseline(JSON.stringify(base))
      setReady(true)
      setLoading(false)
      if (restored) notifyRef.current?.('Recovered your unsaved draft')
    }

    init()
    return () => { active = false }
  }, [id, autosaveKey])

  useEffect(() => {
    let active = true
    supabase.from('blog_posts').select('id,title,slug,tags,status,published_at,noindex,category').then(({ data }) => {
      if (!active || !data) return
      const tags = new Set()
      const live = []
      const candidates = []
      const cats = []
      const now = Date.now()
      data.forEach(row => {
        (Array.isArray(row.tags) ? row.tags : []).forEach(tag => { if (tag) tags.add(String(tag).toLowerCase()) })
        const isLive = (row.status === 'published' || row.status === 'scheduled') && (!row.published_at || new Date(row.published_at).getTime() <= now)
        if (isLive && row.slug) live.push(row.slug)
        if (isLive && row.slug && row.title && row.id !== id) candidates.push({ title: row.title, slug: row.slug })
        if (row.category) cats.push(row.category)
      })
      setTagOptions([...tags].sort())
      setPublishedSlugs(live)
      setCandidatePosts(candidates.slice(0, 30))
      setCategoryOptions(prev => mergeCategories(prev, cats))
    }).catch(() => {})
    return () => { active = false }
  }, [id])

  useEffect(() => {
    let active = true
    supabase.from('blog_categories').select('name').order('name', { ascending: true }).then(({ data, error }) => {
      if (!active) return
      if (!error && data) setCategoryOptions(prev => mergeCategories(data, prev))
    }).catch(() => {})
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (form.category) setCategoryOptions(prev => mergeCategories(prev, [form.category]))
  }, [form.category])

  useEffect(() => {
    if (!briefMissing.length) return
    const timer = setTimeout(() => setBriefMissing([]), 3000)
    return () => clearTimeout(timer)
  }, [briefMissing])

  useEffect(() => {
    if (!ready || !dirty) return
    const timer = setTimeout(() => {
      try {
        localStorage.setItem(autosaveKey, JSON.stringify({ form, savedAt: Date.now() }))
      } catch { /* storage full or unavailable */ }
    }, 700)
    return () => clearTimeout(timer)
  }, [form, dirty, ready, autosaveKey])

  useEffect(() => {
    const handler = event => {
      if (!dirty) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [dirty])

  useEffect(() => {
    const value = form.slug.trim()
    if (!value || (id && value === originalSlug)) {
      setSlugStatus({ checking: false, taken: false })
      return
    }
    setSlugStatus(current => ({ ...current, checking: true }))
    let active = true
    const timer = setTimeout(async () => {
      let query = supabase.from('blog_posts').select('id', { count: 'exact', head: true }).eq('slug', value)
      if (id) query = query.neq('id', id)
      const { count, error: e } = await query
      if (!active) return
      setSlugStatus({ checking: false, taken: !e && (count || 0) > 0 })
    }, 500)
    return () => { active = false; clearTimeout(timer) }
  }, [form.slug, id, originalSlug])

  const update = (key, value) => setForm(current => ({ ...current, [key]: value }))

  const onTitle = value => {
    setForm(current => {
      const next = { ...current, title: value }
      if (!slugTouched && !locked) next.slug = slugify(value)
      if (!seoTitleTouched) next.seo_title = metaTitleFrom(value)
      return next
    })
  }

  const onSlug = value => {
    setSlugTouched(true)
    setSlugError('')
    setForm(current => ({ ...current, slug: slugify(value) }))
  }

  const onSeoTitle = value => {
    setSeoTitleTouched(true)
    update('seo_title', value)
  }

  const insertRaw = text => {
    const area = contentRef.current
    const value = form.content
    if (!area) {
      update('content', value + text)
      return
    }
    const start = area.selectionStart ?? value.length
    const end = area.selectionEnd ?? value.length
    const next = value.slice(0, start) + text + value.slice(end)
    setForm(current => ({ ...current, content: next }))
    requestAnimationFrame(() => {
      area.focus()
      const caret = start + text.length
      area.setSelectionRange(caret, caret)
    })
  }

  const wrapSelection = (before, after, placeholder) => {
    const area = contentRef.current
    const value = form.content
    const start = area ? (area.selectionStart ?? value.length) : value.length
    const end = area ? (area.selectionEnd ?? value.length) : value.length
    const selected = value.slice(start, end) || placeholder
    insertRaw(before + selected + after)
  }

  const insertBlock = prefix => {
    const area = contentRef.current
    const value = form.content
    const start = area ? (area.selectionStart ?? value.length) : value.length
    const needsNewline = start > 0 && value[start - 1] !== '\n'
    insertRaw(`${needsNewline ? '\n' : ''}${prefix}`)
  }

  const uploadImage = async file => {
    const prepared = await prepareImage(file)
    const safe = file.name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 40) || 'image'
    const path = `blog/${Date.now()}-${safe}.webp`
    const { error: e } = await supabase.storage.from('portfolio').upload(path, prepared.blob, {
      contentType: 'image/webp',
      cacheControl: '31536000',
      upsert: false
    })
    if (e) throw e
    const { data } = supabase.storage.from('portfolio').getPublicUrl(path)
    return { url: data.publicUrl, width: prepared.width, height: prepared.height, size: prepared.size }
  }

  const onCoverChange = async event => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setCoverBusy(true)
    try {
      const result = await uploadImage(file)
      setForm(current => ({ ...current, cover_image_url: result.url, cover_alt: current.cover_alt || file.name.replace(/\.[^.]+$/, '') }))
      setImageUrlInput(result.url)
      setCoverInfo(result)
      notifyRef.current?.(`Cover uploaded · ${result.width}×${result.height} · ${formatBytes(result.size)}`)
      setError('')
    } catch (err) {
      const message = err.message || 'Could not upload image'
      setError(message)
      notifyRef.current?.(message, 'error')
    } finally {
      setCoverBusy(false)
    }
  }

  const onContentImage = event => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!IMAGE_TYPES.includes(file.type)) {
      notifyRef.current?.('Only JPG, PNG or WEBP images are allowed', 'error')
      return
    }
    const area = contentRef.current
    setContentImage({
      file,
      alt: '',
      error: '',
      start: area?.selectionStart ?? form.content.length,
      end: area?.selectionEnd ?? form.content.length
    })
  }

  const insertContentImage = async () => {
    if (!contentImage || contentUploading) return
    const alt = contentImage.alt.trim()
    if (!alt) {
      setContentImage(current => ({ ...current, error: 'Alt text is required' }))
      return
    }
    setContentUploading(true)
    try {
      const result = await uploadImage(contentImage.file)
      const safeAlt = alt.replace(/[[\]]/g, '')
      const snippet = `\n![${safeAlt}](${result.url})\n`
      setForm(current => {
        const value = current.content
        const start = Math.min(contentImage.start, value.length)
        const end = Math.min(contentImage.end, value.length)
        return { ...current, content: value.slice(0, start) + snippet + value.slice(end) }
      })
      notifyRef.current?.(`Image inserted · ${formatBytes(result.size)}`)
      setContentImage(null)
    } catch (err) {
      const message = err.message || 'Could not upload image'
      setContentImage(current => current ? { ...current, error: message } : current)
    } finally {
      setContentUploading(false)
    }
  }

  const useImageUrl = () => {
    const url = imageUrlInput.trim()
    if (!/^https:\/\//i.test(url)) {
      setImageUrlError('Image URL must start with https://')
      return
    }
    setImageUrlError('')
    const probe = new Image()
    probe.onload = () => {
      update('cover_image_url', url)
      setCoverInfo(null)
      notifyRef.current?.('Cover image set from URL')
    }
    probe.onerror = () => setImageUrlError('This link does not load as an image')
    probe.src = url
  }

  const loadImageCandidates = async (customQuery = '') => {
    if (!id) {
      setImagePicker(s => ({ ...s, open: true, error: 'Save the post first, then you can pick an image from Pixabay.', candidates: [], loading: false }))
      return
    }
    setImagePicker(s => ({ ...s, open: true, loading: true, error: '', note: '', candidates: [], query: customQuery }))
    try {
      const data = await invokeAuthedFunction('auto-blog', {
        action: 'image_candidates',
        post_id: id,
        title: form.title,
        focus_keyword: form.focus_keyword,
        category: form.category,
        query: customQuery || '',
      })
      if (!data || data.ok !== true) throw new Error(data?.message || data?.error || 'Could not load image options')
      const candidates = Array.isArray(data.candidates) ? data.candidates : []
      setImagePicker(s => ({ ...s, loading: false, candidates, note: data.message || (candidates.length ? '' : 'No good image found. Try different words.'), error: '' }))
    } catch (err) {
      setImagePicker(s => ({ ...s, loading: false, error: err.message || 'Could not load image options', candidates: [] }))
    }
  }

  const applyImageCandidate = async (candidate) => {
    if (!id || !candidate?.id) return
    setImagePicker(s => ({ ...s, applyingId: candidate.id, error: '' }))
    try {
      const data = await invokeAuthedFunction('auto-blog', { action: 'image_apply', post_id: id, pixabay_id: candidate.id })
      if (!data || data.ok !== true) throw new Error(data?.message || data?.error || 'Could not apply image')
      setForm(current => ({
        ...current,
        cover_image_url: data.cover_image_url || current.cover_image_url,
        cover_alt: data.cover_alt || current.cover_alt,
        image_credit: data.image_credit || current.image_credit,
        cover_source_id: data.cover_source_id || current.cover_source_id,
      }))
      setImageUrlInput(data.cover_image_url || '')
      setCoverInfo(null)
      setImagePicker({ open: false, loading: false, applyingId: null, query: '', candidates: [], error: '', note: '' })
      notifyRef.current?.('Cover image updated')
    } catch (err) {
      setImagePicker(s => ({ ...s, applyingId: null, error: err.message || 'Could not apply image' }))
    }
  }

  const addTag = () => {
    const raw = tagInput.trim().replace(/,+$/, '').toLowerCase()
    if (!raw) return
    const tagWords = raw.split(/\s+/).filter(Boolean)
    if (tagWords.length > 3) {
      notifyRef.current?.('Each tag must be 1-3 words', 'error')
      return
    }
    if (!/^[a-z0-9][a-z0-9\s-]*$/.test(raw)) {
      notifyRef.current?.('Tags can use only letters, numbers and spaces', 'error')
      return
    }
    const tag = tagWords.join(' ')
    setForm(current => current.tags.includes(tag) ? current : { ...current, tags: [...current.tags, tag] })
    setTagInput('')
  }

  const onTagKeyDown = event => {
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault()
      addTag()
    } else if (event.key === 'Backspace' && !tagInput && form.tags.length) {
      setForm(current => ({ ...current, tags: current.tags.slice(0, -1) }))
    }
  }

  const removeTag = tag => setForm(current => ({ ...current, tags: current.tags.filter(item => item !== tag) }))

  const addNewCategory = async () => {
    const name = window.prompt('New category name')
    if (!name) return
    const clean = name.trim()
    if (!clean) return
    const slug = slugifyCategory(clean) || `category-${Date.now().toString(36)}`
    const { data, error } = await supabase.from('blog_categories').insert({ name: clean, slug }).select('name').single()
    if (error) {
      if (/duplicate|unique/i.test(error.message || '')) {
        setCategoryOptions(prev => mergeCategories(prev, [clean]))
        update('category', clean)
        notify('Category selected')
        return
      }
      if (/does not exist|relation/i.test(error.message || '')) {
        setCategoryOptions(prev => mergeCategories(prev, [clean]))
        update('category', clean)
        notify('Category added locally. Run supabase-auto-blog-v2.sql to save categories in DB.', 'error')
        return
      }
      notify(error.message || 'Could not create category', 'error')
      return
    }
    const saved = data?.name || clean
    setCategoryOptions(prev => mergeCategories(prev, [saved]))
    update('category', saved)
    notify('Category created')
  }

  const addFact = () => setForm(current => ({ ...current, facts: [...current.facts, { text: '', checked: false }] }))
  const updateFact = (index, patch) => setForm(current => ({
    ...current,
    facts: current.facts.map((item, i) => i === index ? { ...item, ...patch } : item)
  }))
  const removeFact = index => setForm(current => ({ ...current, facts: current.facts.filter((_, i) => i !== index) }))

  const addFaq = () => setForm(current => ({ ...current, faq: [...current.faq, { q: '', a: '' }] }))

  const updateFaq = (index, key, value) => setForm(current => ({
    ...current,
    faq: current.faq.map((item, i) => i === index ? { ...item, [key]: value } : item)
  }))

  const removeFaq = index => setForm(current => ({ ...current, faq: current.faq.filter((_, i) => i !== index) }))

  const moveFaq = (index, direction) => setForm(current => {
    const next = [...current.faq]
    const target = index + direction
    if (target < 0 || target >= next.length) return current
    const [item] = next.splice(index, 1)
    next.splice(target, 0, item)
    return { ...current, faq: next }
  })

  const toggleChecklist = key => setForm(current => ({
    ...current,
    checklist: { ...cleanChecklist(current.checklist), [key]: !cleanChecklist(current.checklist)[key] }
  }))

  const requireTopic = () => {
    if (form.title.trim() || form.content.trim()) return true
    const message = 'Add a title first'
    setError(message)
    notifyRef.current?.(message, 'error')
    titleRef.current?.focus()
    return false
  }

  const buildBody = (task, extra = {}) => ({
    task,
    title: form.title.trim(),
    keywords: form.focus_keyword.trim(),
    focus_keyword: form.focus_keyword.trim(),
    tone: ai.tone,
    language: form.language,
    length: ai.length,
    audience: form.target_reader.trim(),
    target_reader: form.target_reader.trim(),
    existing: {
      excerpt: form.excerpt || '',
      content: form.content || '',
      tags: form.tags || [],
      category: form.category || ''
    },
    selection: '',
    ...extra
  })

  const runAI = async (taskKey, body) => {
    if (aiTask) return null
    setAiTask(taskKey)
    setError('')
    try {
      return await invokeAI(body)
    } catch (err) {
      const message = err?.message || 'AI request failed'
      setError(message)
      notifyRef.current?.(message, 'error')
      return null
    } finally {
      setAiTask(null)
    }
  }

  const captureSnapshot = () => ({ ...form, tags: [...form.tags], faq: form.faq.map(item => ({ ...item })), facts: form.facts.map(item => ({ ...item })) })

  const markOutlineChanged = () => {
    setOutlineApproved(false)
    setForm(current => ({
      ...current,
      checklist: { ...cleanChecklist(current.checklist), outline_approved: false }
    }))
  }

  const updateOutlineSection = (index, patch) => {
    markOutlineChanged()
    setForm(current => ({
      ...current,
      outline: current.outline.map((item, i) => i === index ? { ...item, ...patch } : item)
    }))
  }

  const addOutlineSection = () => {
    markOutlineChanged()
    setForm(current => ({ ...current, outline: [...current.outline, { h2: '', h3: [] }] }))
  }

  const removeOutlineSection = index => {
    markOutlineChanged()
    setForm(current => ({ ...current, outline: current.outline.filter((_, i) => i !== index) }))
  }

  const moveOutlineSection = (index, direction) => {
    markOutlineChanged()
    setForm(current => {
      const target = index + direction
      if (target < 0 || target >= current.outline.length) return current
      const next = [...current.outline]
      const [item] = next.splice(index, 1)
      next.splice(target, 0, item)
      return { ...current, outline: next }
    })
  }

  const updateOutlineH3 = (sectionIndex, h3Index, value) => {
    markOutlineChanged()
    setForm(current => ({
      ...current,
      outline: current.outline.map((item, i) => {
        if (i !== sectionIndex) return item
        const h3 = [...(Array.isArray(item.h3) ? item.h3 : [])]
        h3[h3Index] = value
        return { ...item, h3 }
      })
    }))
  }

  const addOutlineH3 = sectionIndex => {
    markOutlineChanged()
    setForm(current => ({
      ...current,
      outline: current.outline.map((item, i) => i === sectionIndex ? { ...item, h3: [...(Array.isArray(item.h3) ? item.h3 : []), ''] } : item)
    }))
  }

  const removeOutlineH3 = (sectionIndex, h3Index) => {
    markOutlineChanged()
    setForm(current => ({
      ...current,
      outline: current.outline.map((item, i) => i === sectionIndex ? { ...item, h3: (Array.isArray(item.h3) ? item.h3 : []).filter((_, hi) => hi !== h3Index) } : item)
    }))
  }

  const briefProblems = () => {
    const missing = []
    if (wordCountOf(form.focus_keyword) < 2 || wordCountOf(form.focus_keyword) > 5) missing.push({ label: 'Focus Keyword (2-5 words)', id: 'brief-keyword' })
    if (!form.target_reader.trim()) missing.push({ label: 'Target Reader', id: 'brief-reader' })
    if (!form.language) missing.push({ label: 'Language', id: 'brief-language' })
    if (experiencePointList.length < 3) missing.push({ label: 'at least 3 Experience Notes', id: 'brief-experience' })
    return missing
  }

  const ensureBrief = () => {
    const missing = briefProblems()
    setBriefMissing(missing.map(item => item.id))
    if (!missing.length) return true
    notifyRef.current?.(`Pehle yeh bharo: ${missing.map(item => item.label).join(', ')}`, 'error')
    const target = document.getElementById(missing[0].id)
    target?.focus()
    target?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    return false
  }

  const generateOutline = async () => {
    if (!ensureBrief()) return
    const data = await runAI('outline', {
      task: 'outline',
      focus_keyword: form.focus_keyword.trim(),
      target_reader: form.target_reader.trim(),
      language: form.language,
      experience_notes: form.experience_notes,
      tone: ai.tone,
      categories: BLOG_CATEGORIES
    })
    if (!data) return
    const titles = Array.isArray(data.title_options) ? data.title_options : []
    const outline = Array.isArray(data.outline) ? data.outline : []
    if (!titles.length || !outline.length) return
    const currentIndex = Math.max(0, titles.findIndex(item => item === form.title))
    const chosen = titles[currentIndex] || titles[0]
    setOutlineTitles(titles)
    setSelectedTitleIndex(currentIndex)
    setOutlineApproved(false)
    setForm(current => {
      const next = {
        ...current,
        title: chosen,
        outline,
        checklist: { ...cleanChecklist(current.checklist), outline_approved: false }
      }
      if (!slugTouched && !locked) next.slug = slugify(chosen)
      if (!seoTitleTouched) next.seo_title = metaTitleFrom(chosen)
      if (!current.category && data.category) next.category = data.category
      return next
    })
    setAiNotice('Outline ready. Title option chuno, outline edit karo, then Approve outline.')
    notifyRef.current?.('Outline generated — review and approve it')
  }

  const chooseOutlineTitle = index => {
    const title = outlineTitles[index]
    if (!title) return
    setSelectedTitleIndex(index)
    onTitle(title)
  }

  const approveOutline = async () => {
    if (!form.title.trim()) {
      notifyRef.current?.('Pehle title option chuno ya title likho', 'error')
      titleRef.current?.focus()
      return
    }
    if (!form.outline.length) {
      notifyRef.current?.('Pehle outline generate karo', 'error')
      return
    }
    const checklist = { ...cleanChecklist(form.checklist), outline_approved: true }
    setOutlineApproved(true)
    setForm(current => ({ ...current, checklist: { ...cleanChecklist(current.checklist), outline_approved: true } }))
    if (id) {
      const { error: e } = await supabase.from('blog_posts').update({ outline: form.outline, checklist }).eq('id', id)
      if (e) {
        notifyRef.current?.('Outline approved locally, but DB save failed: ' + e.message, 'error')
        return
      }
      notifyRef.current?.('Outline approved and saved')
    } else {
      await save('draft', { outline: form.outline, checklist, title: form.title.trim() })
    }
  }

  const planSections = () => [
    { kind: 'intro', index: 0, h2: '' },
    ...form.outline.map((item, index) => ({ kind: 'section', index, h2: item.h2 })),
    { kind: 'conclusion', index: 0, h2: '' }
  ]

  const sectionWordTarget = (kind, totalSections) => {
    const target = AI_LENGTH_TARGET[ai.length] || 1000
    if (kind === 'intro' || kind === 'conclusion') return 120
    const ideal = Math.round((target - 240) / Math.max(1, totalSections))
    return Math.max(200, Math.min(350, ideal))
  }

  const waitForRateLimit = async () => {
    for (let n = 20; n > 0; n -= 1) {
      if (cancelWriteRef.current) throw new Error('__cancelled__')
      setWriteCountdown(n)
      await sleep(1000)
    }
    setWriteCountdown(0)
  }

  const requestSection = async (item, previousTail, words) => {
    const body = {
      task: 'section',
      title: form.title.trim(),
      focus_keyword: form.focus_keyword.trim(),
      target_reader: form.target_reader.trim(),
      language: form.language,
      experience_notes: form.experience_notes,
      outline: form.outline,
      kind: item.kind,
      index: item.index,
      previous_tail: previousTail.slice(-1200),
      words
    }
    try {
      const data = await invokeAI(body)
      return data.text
    } catch (err) {
      if (!isLimitError(err?.message)) throw err
      notifyRef.current?.('Free limit reached. 20 second wait, then retry...', 'error')
      await waitForRateLimit()
      const data = await invokeAI(body)
      return data.text
    } finally {
      setWriteCountdown(0)
    }
  }

  const generateFacts = async (contentOverride, options = {}) => {
    const content = String(contentOverride ?? form.content).trim()
    if (!content) {
      if (!options.silent) notifyRef.current?.('Pehle blog content likho', 'error')
      return
    }
    setFactsBusy(true)
    try {
      const data = await invokeAI({ task: 'facts', content })
      const facts = (Array.isArray(data.facts) ? data.facts : [])
        .map(item => ({ text: String(item?.text || '').trim(), checked: false }))
        .filter(item => item.text)
      setForm(current => ({ ...current, facts, facts_checked: false }))
      notifyRef.current?.(`${facts.length} facts added — tick each one after checking`)
    } catch (err) {
      const message = err?.message || 'Could not generate facts'
      notifyRef.current?.(message, 'error')
    } finally {
      setFactsBusy(false)
    }
  }

  const writeFullBlog = async (resume = null) => {
    if (writingRef.current || aiTask) return
    if (!form.outline.length) {
      notifyRef.current?.('Pehle outline generate karo', 'error')
      return
    }
    if (!outlineApproved) {
      notifyRef.current?.('Pehle Approve outline dabao', 'error')
      return
    }
    const sections = planSections()
    let currentIndex = resume?.nextIndex || 0
    let accumulated = resume ? form.content : ''
    cancelWriteRef.current = false
    writingRef.current = true
    setAiTask('write_full')
    setAiNotice('')
    setWriteResume(null)
    setCheckResults(null)
    setWriteProgress({ current: currentIndex, total: sections.length })
    if (!resume) setForm(current => ({ ...current, content: '', status: 'draft' }))

    try {
      for (let i = currentIndex; i < sections.length; i += 1) {
        if (cancelWriteRef.current) throw new Error('__cancelled__')
        currentIndex = i
        const item = sections[i]
        setWriteProgress({ current: i + 1, total: sections.length })
        const text = await requestSection(item, accumulated, sectionWordTarget(item.kind, form.outline.length))
        if (cancelWriteRef.current) throw new Error('__cancelled__')
        if (!text) throw new Error('AI returned empty text for a section')
        accumulated = accumulated ? `${accumulated}\n\n${text}` : text
        setForm(current => ({ ...current, content: accumulated, status: 'draft' }))
        await sleep(80)
      }
      setWriteProgress({ current: sections.length, total: sections.length })
      setForm(current => ({ ...current, status: 'draft' }))
      setAiNotice('AI draft. Read it fully, check facts and add your own experience before publishing.')
      notifyRef.current?.('Full blog draft ready. Read it before publishing.')
      await generateFacts(accumulated, { silent: true })
    } catch (err) {
      const message = err?.message || 'Writing stopped'
      if (message === '__cancelled__') {
        notifyRef.current?.('Writing cancelled. Whatever was written is kept in the editor')
      } else {
        setWriteResume({ nextIndex: currentIndex, total: sections.length })
        notifyRef.current?.(`Writing stopped at section ${currentIndex + 1}: ${message}. Use Resume to continue.`, 'error')
      }
    } finally {
      setAiTask(null)
      setWriteProgress(null)
      setWriteCountdown(0)
      writingRef.current = false
    }
  }

  const startWriteFull = () => {
    if (aiTask || writingRef.current) return
    if (!form.outline.length) {
      notifyRef.current?.('Generate outline first', 'error')
      return
    }
    if (!outlineApproved) {
      notifyRef.current?.('Approve outline first', 'error')
      return
    }
    if (form.content.trim()) {
      setAiConfirm({ kind: 'write' })
      return
    }
    writeFullBlog()
  }

  const cancelWriting = () => {
    cancelWriteRef.current = true
    setWriteCountdown(0)
    notifyRef.current?.('Cancelling writing...')
  }

  const fillSeoFields = async () => {
    if (!requireTopic()) return
    const snapshot = captureSnapshot()
    const data = await runAI('seo_fields', {
      task: 'seo_fields',
      title: form.title.trim(),
      focus_keyword: form.focus_keyword.trim(),
      content: form.content,
      language: form.language,
      categories: BLOG_CATEGORIES,
      existing_tags: tagOptions
    })
    if (!data) return
    const canChangeSlug = originalStatus !== 'published' && !locked
    if (canChangeSlug) setSlugTouched(true)
    setSeoTitleTouched(true)
    setAiUndo(snapshot)
    setForm(current => ({
      ...current,
      slug: canChangeSlug && data.slug ? data.slug : current.slug,
      seo_title: data.meta_title || current.seo_title,
      seo_description: data.meta_description || current.seo_description,
      excerpt: data.excerpt || current.excerpt,
      tags: Array.isArray(data.tags) && data.tags.length ? data.tags : current.tags,
      cover_alt: data.cover_alt || current.cover_alt,
      faq: Array.isArray(data.faq) && data.faq.length ? data.faq : current.faq,
      category: data.category || current.category
    }))
    notifyRef.current?.('SEO fields filled — review them before saving')
  }

  const regenerateField = async field => {
    if (field === 'slug' && locked) {
      notifyRef.current?.('Slug published post ka locked hai. Pehle Unlock karo.', 'error')
      return
    }
    if (!requireTopic()) return
    const currentValue = field === 'tags'
      ? form.tags
      : field === 'faq'
        ? form.faq
        : field === 'alt_text'
          ? form.cover_alt
          : field === 'meta_title'
            ? form.seo_title
            : field === 'meta_description'
              ? form.seo_description
              : field === 'excerpt'
                ? form.excerpt
                : field === 'category'
                  ? form.category
                  : form.title
    const snapshot = captureSnapshot()
    const data = await runAI(`field:${field}`, {
      task: 'field',
      field,
      title: form.title.trim(),
      focus_keyword: form.focus_keyword.trim(),
      target_reader: form.target_reader.trim(),
      content: form.content,
      language: form.language,
      categories: BLOG_CATEGORIES,
      existing_tags: tagOptions,
      current: currentValue
    })
    if (!data || data.value === undefined) return
    const value = data.value
    setAiUndo(snapshot)
    if (field === 'title') {
      onTitle(String(value))
    } else if (field === 'slug') {
      setSlugTouched(true)
      update('slug', value)
    } else if (field === 'meta_title') {
      setSeoTitleTouched(true)
      update('seo_title', value)
    } else if (field === 'meta_description') {
      update('seo_description', value)
    } else if (field === 'excerpt') {
      update('excerpt', value)
    } else if (field === 'tags') {
      update('tags', Array.isArray(value) ? value : [])
    } else if (field === 'alt_text') {
      update('cover_alt', value)
    } else if (field === 'faq') {
      update('faq', Array.isArray(value) ? value : [])
    } else if (field === 'category') {
      update('category', value)
    }
    notifyRef.current?.(`${field.replace('_', ' ')} regenerated`)
  }

  const suggestInternalLinks = async () => {
    if (!form.content.trim()) {
      notifyRef.current?.('Pehle blog content likho', 'error')
      return
    }
    if (candidatePosts.length < 2) {
      notifyRef.current?.('At least 2 published posts needed for internal links', 'error')
      return
    }
    setLinkBusy(true)
    try {
      const data = await invokeAI({ task: 'internal_links', content: form.content, candidates: candidatePosts.slice(0, 30) })
      const links = Array.isArray(data.links) ? data.links : []
      setLinkSuggestions(links)
      notifyRef.current?.(links.length ? `${links.length} internal link suggestions ready` : 'No internal link suggestions found')
    } catch (err) {
      notifyRef.current?.(err?.message || 'Could not suggest internal links', 'error')
    } finally {
      setLinkBusy(false)
    }
  }

  const insertInternalLink = suggestion => {
    const anchor = String(suggestion?.anchor || '').trim()
    const slug = String(suggestion?.slug || '').trim()
    if (!anchor || !slug) return
    const already = form.content.includes(`](/blog/${slug})`)
    if (already) {
      notifyRef.current?.('This post is already linked in the content', 'error')
      return
    }
    const index = form.content.indexOf(anchor)
    if (index === -1) {
      notifyRef.current?.('Anchor text content mein nahi mila. Edit manually.', 'error')
      return
    }
    const replacement = `[${anchor}](/blog/${slug})`
    setForm(current => ({
      ...current,
      content: current.content.slice(0, index) + replacement + current.content.slice(index + anchor.length),
      internal_links: [...(Array.isArray(current.internal_links) ? current.internal_links : []), { anchor, slug }]
    }))
    setLinkSuggestions(current => current.filter(item => item.slug !== slug))
    notifyRef.current?.('Internal link inserted')
  }

  const normalizeIssueField = field => FIELD_ALIASES[field] || LOCAL_FIX_FIELDS[field] || field

  const runCheckBlog = async () => {
    if (!form.content.trim()) {
      notifyRef.current?.('Pehle blog content likho', 'error')
      return
    }
    setCheckBusy(true)
    const localIssues = buildSeoChecks({ ...form, facts: factsList }, { slugUnique, publishedSlugs })
      .filter(check => !check.ok)
      .map(check => ({
        severity: 'warning',
        field: normalizeIssueField(check.key),
        message: `${check.label} — ${check.reason}`
      }))
    try {
      const data = await invokeAI({ task: 'check_blog', ...form, facts: factsList })
      const aiIssues = Array.isArray(data.issues) ? data.issues : []
      setCheckResults({ issues: [...aiIssues, ...localIssues], summary: data.summary || '' })
      notifyRef.current?.(`Check complete: ${aiIssues.length + localIssues.length} issue(s)`)
    } catch (err) {
      setCheckResults({ issues: localIssues, summary: 'AI check failed. Showing local SEO checks only.' })
      notifyRef.current?.(err?.message || 'AI check failed', 'error')
    } finally {
      setCheckBusy(false)
    }
  }

  const fixCheckIssue = field => {
    const normalized = normalizeIssueField(field)
    if (!REGEN_FIELDS.has(normalized)) {
      notifyRef.current?.('This issue needs a manual edit', 'error')
      return
    }
    regenerateField(normalized)
  }

  const generateFaq = async applyMode => {
    if (!requireTopic()) return
    const data = await runAI('faq', buildBody('faq'))
    if (!data || !Array.isArray(data.faq) || !data.faq.length) return
    setForm(current => ({
      ...current,
      faq: applyMode === 'add' ? [...current.faq, ...data.faq] : data.faq
    }))
    notifyRef.current?.(applyMode === 'add' ? 'FAQ added' : 'FAQ generated')
  }

  const onGenerateFaq = () => {
    if (aiTask) return
    if (form.faq.length) {
      setAiConfirm({ kind: 'faq' })
      return
    }
    generateFaq('replace')
  }

  const onImprove = async () => {
    const value = form.content
    if (!value.trim()) {
      notifyRef.current?.('Add some content first', 'error')
      return
    }
    const area = contentRef.current
    const start = area?.selectionStart ?? 0
    const end = area?.selectionEnd ?? value.length
    const hasSelection = end > start
    const selection = hasSelection ? value.slice(start, end) : ''
    const data = await runAI('improve', buildBody('improve', { selection }))
    if (!data?.text) return
    setPendingImprove({
      text: data.text,
      start: hasSelection ? start : 0,
      end: hasSelection ? end : value.length,
      whole: !hasSelection
    })
  }

  const acceptImprove = () => {
    if (!pendingImprove) return
    const pending = pendingImprove
    setForm(current => {
      if (pending.whole) return { ...current, content: pending.text }
      return { ...current, content: current.content.slice(0, pending.start) + pending.text + current.content.slice(pending.end) }
    })
    setPendingImprove(null)
    notifyRef.current?.('AI text applied')
  }

  const onContinue = async () => {
    if (!form.title.trim() && !form.content.trim()) {
      const message = 'Add a title first'
      setError(message)
      notifyRef.current?.(message, 'error')
      titleRef.current?.focus()
      return
    }
    const value = form.content
    const area = contentRef.current
    const start = area?.selectionStart ?? value.length
    const data = await runAI('continue', buildBody('continue'))
    if (!data?.text) return
    const before = value.slice(0, start)
    const after = value.slice(start)
    const glue = before && !/\s$/.test(before) ? '\n\n' : ''
    const insert = `${glue}${data.text.trimStart()}`
    setForm(current => ({ ...current, content: before + insert + after }))
    requestAnimationFrame(() => {
      const el = contentRef.current
      if (!el) return
      const caret = (before + insert).length
      el.focus()
      el.setSelectionRange(caret, caret)
    })
    notifyRef.current?.('AI continued the post')
  }

  const undoAI = () => {
    if (!aiUndo) return
    setForm(aiUndo)
    setAiUndo(null)
    setAiNotice('')
    notifyRef.current?.('AI changes undone')
  }

  const copyPostLink = async () => {
    if (!canonical) {
      notifyRef.current?.('Add a slug first', 'error')
      return
    }
    try {
      await navigator.clipboard.writeText(canonical)
      notifyRef.current?.('Post link copied')
    } catch {
      notifyRef.current?.('Could not copy the link', 'error')
    }
  }

  const save = async (nextStatus, overrides = {}) => {
    if (saving) return
    const title = form.title.trim()
    const slug = form.slug.trim()
    if (!title) {
      const message = 'Please add a title before saving.'
      setError(message)
      notifyRef.current?.(message, 'error')
      return
    }
    if (!slug) {
      const message = 'Please add a slug before saving.'
      setError(message)
      notifyRef.current?.(message, 'error')
      return
    }
    if ((nextStatus === 'published' || nextStatus === 'scheduled') && !form.content.trim()) {
      const message = 'Add some content before publishing.'
      setError(message)
      notifyRef.current?.(message, 'error')
      return
    }
    if ((nextStatus === 'published' || nextStatus === 'scheduled') && !factsChecked) {
      const message = 'Tick "Facts Checked" before publishing.'
      setError(message)
      notifyRef.current?.(message, 'error')
      return
    }
    if (nextStatus === 'scheduled' && !(Number.isFinite(scheduledTime) && scheduledTime > Date.now())) {
      const message = 'Pick a future date and time for scheduling.'
      setError(message)
      notifyRef.current?.(message, 'error')
      return
    }

    setSaving(true)
    setError('')
    setSlugError('')
    let publishedAt = null
    if (nextStatus === 'published') {
      const existing = form.published_at ? new Date(form.published_at).getTime() : NaN
      publishedAt = Number.isFinite(existing) && existing <= Date.now() ? new Date(existing).toISOString() : new Date().toISOString()
    } else if (nextStatus === 'scheduled') {
      publishedAt = new Date(form.published_at).toISOString()
    } else {
      publishedAt = form.published_at ? new Date(form.published_at).toISOString() : null
    }
    const faq = cleanFaq(form.faq)
    const contentForSave = typeof overrides.content === 'string' ? overrides.content : form.content
    const contentHtml = DOMPurify.sanitize(marked.parse(contentForSave || ''))
    const basePayload = {
      title,
      excerpt: form.excerpt || null,
      content: form.content,
      content_html: contentHtml,
      cover_image_url: form.cover_image_url || null,
      cover_alt: form.cover_alt || null,
      image_credit: form.image_credit || null,
      cover_source_id: form.cover_source_id || null,
      category: form.category || null,
      tags: form.tags,
      status: nextStatus,
      published_at: publishedAt,
      seo_title: form.seo_title || null,
      seo_description: form.seo_description || null,
      faq,
      author: form.author || 'Sachin Moun',
      reading_time: readTime,
      focus_keyword: form.focus_keyword.trim() || null,
      experience_notes: form.experience_notes.trim() || null,
      target_reader: form.target_reader.trim() || null,
      language: form.language || 'English',
      outline: Array.isArray(form.outline) ? form.outline : [],
      facts: factsList,
      facts_checked: Boolean(factsChecked),
      checklist: cleanChecklist(form.checklist),
      internal_links: Array.isArray(form.internal_links) ? form.internal_links : [],
      noindex: Boolean(form.noindex),
      post_to_blogger: Boolean(form.post_to_blogger),
      blogger_mode: form.blogger_mode === 'full' ? 'full' : 'teaser',
      blogger_draft: form.blogger_draft !== false,
      ...overrides
    }

    try {
      let slugToUse = slug
      let data = null
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const payload = { ...basePayload, slug: slugToUse, updated_at: new Date().toISOString() }
        const query = id
          ? supabase.from('blog_posts').update(payload).eq('id', id).select().single()
          : supabase.from('blog_posts').insert(payload).select().single()
        const { data: saved, error: e } = await query
        if (!e) {
          data = saved
          break
        }
        if (e.code === '23505' && attempt === 0) {
          slugToUse = await nextFreeSlug(slug)
          continue
        }
        throw e
      }

      const savedForm = {
        ...form,
        ...overrides,
        title,
        slug: slugToUse,
        status: nextStatus,
        published_at: publishedAt ? toLocalInput(publishedAt) : '',
        reading_time: readTime,
        faq,
        facts: factsList,
        facts_checked: Boolean(factsChecked),
        content_html: contentHtml,
        blogger_post_id: data?.blogger_post_id || form.blogger_post_id || '',
        blogger_url: data?.blogger_url || form.blogger_url || '',
        blogger_is_live: data?.blogger_is_live ?? form.blogger_is_live ?? false,
        blogger_synced_at: data?.blogger_synced_at || form.blogger_synced_at || null,
        blogger_error: data?.blogger_error ?? form.blogger_error ?? ''
      }
      setForm(savedForm)
      setImageUrlInput(savedForm.cover_image_url || '')
      setBaseline(JSON.stringify(savedForm))
      setOriginalSlug(slugToUse)
      setOriginalStatus(nextStatus)
      setSlugLocked(nextStatus === 'published')
      setSlugUnlocked(false)
      setLastSaved(data?.updated_at || new Date().toISOString())
      setAiNotice('')
      setAiUndo(null)
      try { localStorage.removeItem(autosaveKey) } catch { /* ignore */ }
      notifyRef.current?.(nextStatus === 'published' ? 'Post published' : nextStatus === 'scheduled' ? 'Post scheduled' : 'Draft saved')
      if (!id && data?.id) nav(`/admin/blog/${data.id}`, { replace: true })
    } catch (err) {
      const duplicate = err?.code === '23505'
      const denied = err?.code === '42501' || /row-level security|permission denied/i.test(err?.message || '')
      const message = duplicate
        ? 'This slug is already used'
        : denied
          ? 'Blog table permissions are missing. Run supabase-blog-setup.sql in the Supabase SQL Editor.'
          : (err?.message || 'Could not save post')
      if (duplicate) setSlugError('This slug is already used')
      setError(message)
      notifyRef.current?.(message, 'error')
    } finally {
      setSaving(false)
    }
  }

  const attemptPrimary = () => {
    const nextStatus = form.status === 'scheduled' ? 'scheduled' : 'published'
    if (!factsChecked) {
      notifyRef.current?.('Tick "Facts Checked" before publishing', 'error')
      return
    }
    if (seoIssues.length) {
      setPublishConfirm({ status: nextStatus, issues: seoIssues })
      return
    }
    save(nextStatus)
  }

  const bloggerLiveReady = form.status === 'published' || (form.status === 'scheduled' && Number.isFinite(scheduledTime) && scheduledTime <= Date.now())
  const canPostToBlogger = Boolean(id) && bloggerLiveReady && !dirty && !form.noindex && !bloggerBusy && !saving
  const bloggerButtonLabel = form.blogger_post_id ? 'Update on Blogger' : 'Post to Blogger now'

  const postToBlogger = async () => {
    if (!id) {
      notify?.('Save the post first', 'error')
      return
    }
    if (form.noindex) {
      notify?.('Turn off "Hide from Google" before posting to Blogger', 'error')
      return
    }
    if (!bloggerLiveReady) {
      notify?.('Publish the post first (or wait for schedule time)', 'error')
      return
    }
    if (dirty) {
      notify?.('Save your changes before posting to Blogger', 'error')
      return
    }
    const ok = window.confirm(form.blogger_post_id ? 'Update this post on Blogger?' : 'Post this blog to Blogger now?')
    if (!ok) return
    setBloggerBusy(true)
    try {
      const data = await invokeAuthedFunction('blogger-publish', { action: 'publish', post_id: id })
      if (!data || data.ok !== true) throw new Error(data?.message || 'Could not post to Blogger.')
      const patch = {
        blogger_post_id: data.data?.blogger_post_id || form.blogger_post_id || null,
        blogger_url: data.data?.blogger_url || form.blogger_url || null,
        blogger_is_live: !!data.data?.blogger_is_live,
        blogger_synced_at: new Date().toISOString(),
        blogger_error: null
      }
      setForm(current => ({ ...current, ...patch, blogger_post_id: patch.blogger_post_id || '', blogger_url: patch.blogger_url || '' }))
      setBaseline(prev => {
        try {
          const base = JSON.parse(prev)
          return JSON.stringify({ ...base, ...patch, blogger_post_id: patch.blogger_post_id || '', blogger_url: patch.blogger_url || '' })
        } catch { return prev }
      })
      notify?.(patch.blogger_is_live ? 'Posted to Blogger' : 'Saved as draft on Blogger')
    } catch (err) {
      const message = err?.message || 'Could not post to Blogger.'
      setForm(current => ({ ...current, blogger_error: message }))
      notify?.(message, 'error')
    } finally {
      setBloggerBusy(false)
    }
  }

  if (loading) return <Spinner label="Loading post..."/>

  if (notFound) {
    return (
      <div className="blog-editor">
        <div className="card card-body">
          <h2 className="card-title">Post not found</h2>
          <p className="card-subtitle">This post may have been deleted.</p>
          <div style={{ marginTop: 16 }}><button className="button secondary" onClick={() => nav('/admin/blog')}><ArrowLeft className="icon-16"/>Back to posts</button></div>
        </div>
      </div>
    )
  }

  const aiStatus = aiTask === 'write_full'
    ? writeCountdown
      ? `Free limit reached. Retrying in ${writeCountdown}s...`
      : writeProgress
        ? `Writing section ${writeProgress.current} of ${writeProgress.total}`
        : 'Writing your blog...'
    : aiTask === 'outline'
      ? 'Planning outline...'
      : aiTask === 'seo_fields'
        ? 'Filling SEO fields...'
        : aiTask?.startsWith('field:')
          ? 'Regenerating one field...'
          : aiTask
            ? 'AI is working...'
            : outlineApproved
              ? 'Outline approved — ready to write'
              : form.outline.length
                ? 'Outline ready — approve it'
                : form.title.trim()
                  ? 'Generate outline to start'
                  : 'Fill the Blog Brief to start'

  const primaryLabel = form.status === 'scheduled'
    ? 'Schedule post'
    : (originalStatus === 'published' ? 'Update' : 'Publish')

  return (
    <div className="blog-editor">
      <div className="editor-head">
        <button type="button" className="button secondary small" onClick={() => nav('/admin/blog')}><ArrowLeft className="icon-16"/>Back to posts</button>
        <div className="editor-head-actions">
          {showLive && <a href={`${SITE_URL}/blog/${form.slug}`} target="_blank" rel="noopener noreferrer" className="button secondary small"><ExternalLink className="icon-16"/>View live</a>}
        </div>
      </div>

      <ErrorBanner message={error}/>

      <div className="editor-layout">
        <div className="editor-main">
          <FormCard title="Blog Brief" description="Post plan pehle clear karo — keyword, apna experience, reader aur language.">
            <div className="editor-stack">
              <Field
                label="Focus Keyword"
                htmlFor="brief-keyword"
                required
                hint="Main keyword jo Google par rank karana hai (2-5 words)."
              >
                <Input
                  id="brief-keyword"
                  value={form.focus_keyword}
                  onChange={e => update('focus_keyword', e.target.value)}
                  placeholder="e.g. ai seo tools"
                  className={`field-input-${keywordState}${briefMissing.includes('brief-keyword') ? ' brief-missing' : ''}`}
                  aria-describedby="brief-keyword-state"
                />
                <FieldState state={keywordState} count={`${keywordWordCount}/5 words`}>
                  <span id="brief-keyword-state">{keywordState === 'good' ? 'Keyword length is good' : 'Use 2-5 words'}</span>
                </FieldState>
              </Field>

              <Field
                label="My Experience Notes"
                htmlFor="brief-experience"
                required
                hint="Apna asli experience, har line ek point. 3-5 points likho, warna post fake lagegi."
              >
                <Textarea
                  id="brief-experience"
                  rows={5}
                  value={form.experience_notes}
                  onChange={e => update('experience_notes', e.target.value)}
                  placeholder={'One real experience point per line...\nExample: I tested 3 AI SEO tools on my client site.'}
                  className={`field-input-${experienceState}${briefMissing.includes('brief-experience') ? ' brief-missing' : ''}`}
                />
                <FieldState state={experienceState} count={`${experiencePointList.length}/5 points`}>
                  {experiencePointList.length >= 3 && experiencePointList.length <= 5 ? 'Enough real experience points' : 'Add 3-5 real points, one per line'}
                </FieldState>
              </Field>

              <Field
                label="Target Reader"
                htmlFor="brief-reader"
                required
                hint="Kisko padhna hai? Ek line mein specific reader likho, 'everyone' mat likho."
              >
                <Input
                  id="brief-reader"
                  value={form.target_reader}
                  onChange={e => update('target_reader', e.target.value)}
                  placeholder="e.g. Small business owners running Google Ads"
                  className={`field-input-${targetReaderState}${briefMissing.includes('brief-reader') ? ' brief-missing' : ''}`}
                />
                <FieldState state={targetReaderState}>
                  {targetWarns ? 'Too broad — name a specific reader' : targetReaderState === 'good' ? 'Specific reader' : 'Add your target reader'}
                </FieldState>
              </Field>

              <Field
                label="Language"
                htmlFor="brief-language"
                required
                hint="Post kis bhasha mein likhni hai — ek post, ek language."
              >
                <Select id="brief-language" className={briefMissing.includes('brief-language') ? 'brief-missing' : ''} value={form.language} onChange={e => update('language', e.target.value)}>
                  <option value="English">English</option>
                  <option value="Hindi">Hindi</option>
                  <option value="Hinglish">Hinglish</option>
                </Select>
              </Field>
            </div>
          </FormCard>

          <FormCard>
            <label className="sr-only" htmlFor="blog-title">Post title</label>
            <div className="title-field-row">
              <input
                ref={titleRef}
                id="blog-title"
                className={`editor-title-input field-input-${titleState}`}
                value={form.title}
                onChange={e => onTitle(e.target.value)}
                placeholder="Post title"
                aria-label="Post title"
                aria-describedby="blog-title-state"
              />
              <RegenIcon onClick={() => regenerateField('title')} busy={aiTask === 'field:title'} disabled={!!aiTask} label="Regenerate title with AI"/>
            </div>
            <FieldState state={titleState} count={`${form.title.length}/65`}>
              <span id="blog-title-state">
                {form.title.length < 40 ? 'Title 40-65 characters ka rakho' : form.title.length > 65 ? 'Title thoda chhota karo' : !keyword ? 'Add a focus keyword' : includesKeyword(form.title, keyword) ? 'Title length and keyword look good' : 'Focus keyword title mein add karo'}
              </span>
            </FieldState>

            <div className={`slug-field${locked ? ' locked' : ''}`}>
              <span className="slug-prefix">/blog/</span>
              <label className="sr-only" htmlFor="blog-slug">Slug</label>
              <input
                id="blog-slug"
                className="slug-input"
                value={form.slug}
                onChange={e => onSlug(e.target.value)}
                placeholder="post-slug"
                aria-label="Post slug"
                readOnly={locked}
                aria-describedby="blog-slug-state"
              />
              <RegenIcon onClick={() => regenerateField('slug')} busy={aiTask === 'field:slug'} disabled={!!aiTask || locked} label="Regenerate slug with AI"/>
              {locked && (
                <button type="button" className="slug-unlock" onClick={() => setSlugUnlocked(true)}>
                  <Unlock className="icon-16"/>Unlock
                </button>
              )}
            </div>
            <FieldState state={slugState} count={`${slugWordCount}/6 words · ${slugStatus.checking ? 'checking…' : slugStatus.taken ? 'already used' : 'available'}`}>
              <span id="blog-slug-state">
                {locked
                  ? 'Changing the slug breaks the old link'
                  : !slugSyntax
                    ? 'Only a-z, 0-9 and hyphens allowed'
                    : slugWordCount < 3
                      ? 'Use 3-6 words in the slug'
                      : slugStatus.taken
                        ? 'This slug is already used'
                        : keyword && !slugHasKeywordValue
                          ? 'Add focus keyword words to the slug'
                          : 'Slug looks good'}
              </span>
            </FieldState>
            {locked && <p className="form-hint field-warn">Changing the slug breaks the old link</p>}
            {slugError && <p className="form-hint field-error">{slugError}</p>}

            <div className="editor-field-gap">
              <Field
                label="Excerpt"
                htmlFor="blog-excerpt"
                hint={`${form.excerpt.length}/200 characters`}
                action={<AiButton onClick={() => regenerateField('excerpt')} busy={aiTask === 'field:excerpt'} disabled={!!aiTask} label="Regenerate" icon="refresh"/>}
              >
                <Textarea
                  id="blog-excerpt"
                  rows={3}
                  maxLength={200}
                  value={form.excerpt}
                  onChange={e => update('excerpt', e.target.value)}
                  placeholder="Short summary shown on the blog listing..."
                  className={`field-input-${excerptState}`}
                />
                <FieldState state={excerptState} count={`${form.excerpt.length}/200`}>
                  {excerptState === 'good' ? 'Good excerpt length' : excerptState === 'warn' ? 'A little short — aim 120-200 characters' : 'Add a short excerpt'}
                </FieldState>
              </Field>
            </div>

            <div className="editor-content-bar">
              <div className="tabs" role="tablist" aria-label="Content mode">
                <button type="button" role="tab" aria-selected={mode === 'write'} className={`tab ${mode === 'write' ? 'active' : ''}`} onClick={() => setMode('write')}>Write</button>
                <button type="button" role="tab" aria-selected={mode === 'preview'} className={`tab ${mode === 'preview' ? 'active' : ''}`} onClick={() => setMode('preview')}>Preview</button>
              </div>
              {mode === 'write' && (
                <div className="editor-toolbar" role="toolbar" aria-label="Markdown formatting">
                  <button type="button" className="editor-tool" onClick={() => insertBlock('## ')} aria-label="Heading 2" title="Heading 2">H2</button>
                  <button type="button" className="editor-tool" onClick={() => insertBlock('### ')} aria-label="Heading 3" title="Heading 3">H3</button>
                  <button type="button" className="editor-tool" onClick={() => wrapSelection('**', '**', 'bold text')} aria-label="Bold" title="Bold"><Bold className="icon-16"/></button>
                  <button type="button" className="editor-tool" onClick={() => wrapSelection('_', '_', 'italic text')} aria-label="Italic" title="Italic"><Italic className="icon-16"/></button>
                  <button type="button" className="editor-tool" onClick={() => wrapSelection('[', '](https://)', 'link text')} aria-label="Link" title="Link"><LinkIcon className="icon-16"/></button>
                  <button type="button" className="editor-tool" onClick={() => insertBlock('- ')} aria-label="Bullet list" title="Bullet list"><ListIcon className="icon-16"/></button>
                  <button type="button" className="editor-tool" onClick={() => insertBlock('1. ')} aria-label="Numbered list" title="Numbered list"><ListOrdered className="icon-16"/></button>
                  <button type="button" className="editor-tool" onClick={() => insertBlock('> ')} aria-label="Quote" title="Quote"><Quote className="icon-16"/></button>
                  <button type="button" className="editor-tool" onClick={() => wrapSelection('`', '`', 'code')} aria-label="Inline code" title="Inline code"><Code className="icon-16"/></button>
                  <button type="button" className="editor-tool" onClick={() => insertRaw('\n\n---\n\n')} aria-label="Divider" title="Divider"><Minus className="icon-16"/></button>
                  <button type="button" className="editor-tool" onClick={() => contentImageRef.current?.click()} disabled={contentUploading} aria-label="Upload and insert image" title="Insert image"><ImageIcon className="icon-16"/></button>
                  <button type="button" className="editor-tool editor-tool-wide" onClick={onImprove} disabled={!!aiTask || !form.content.trim()} aria-label="Improve with AI" title="Improve selected text or full content">
                    {aiTask === 'improve' ? <span className="btn-spinner" aria-hidden="true"/> : <Wand2 className="icon-16"/>}
                    <span>Improve</span>
                  </button>
                  <button type="button" className="editor-tool editor-tool-wide" onClick={onContinue} disabled={!!aiTask || (!form.title.trim() && !form.content.trim())} aria-label="Continue writing with AI" title="Continue writing at cursor">
                    {aiTask === 'continue' ? <span className="btn-spinner" aria-hidden="true"/> : <PenLine className="icon-16"/>}
                    <span>Continue writing</span>
                  </button>
                  <input ref={contentImageRef} type="file" accept="image/jpeg,image/png,image/webp" className="file-hidden" onChange={onContentImage} aria-label="Upload image for content"/>
                </div>
              )}
            </div>

            {mode === 'write' ? (
              <textarea
                ref={contentRef}
                className="editor-textarea"
                value={form.content}
                onChange={e => update('content', e.target.value)}
                placeholder="Write your post in Markdown..."
                aria-label="Post content (Markdown)"
              />
            ) : (
              <article className="blog-preview" aria-label="Markdown preview">
                {form.content.trim() ? <div dangerouslySetInnerHTML={{ __html: previewHtml }}/> : <p className="card-subtitle">Nothing to preview yet.</p>}
              </article>
            )}

            <div className="editor-foot">
              <FieldState state={contentState} count={`${words} words · ${readTime} min · target 800-1500`}>
                {contentState === 'good' ? 'Word count is in range' : contentState === 'warn' ? 'A little outside the 800-1500 target' : 'Write at least 800 words'}
              </FieldState>
              <span>{contentUploading ? 'Uploading image...' : dirty ? 'Unsaved changes' : 'All changes saved'}</span>
            </div>
          </FormCard>

          <FormCard title={`FAQ${form.faq.length ? ` (${form.faq.length})` : ''}`} description="These questions appear at the bottom of the published post.">
            <div className="editor-stack">
              <FieldState state={faqState} count={`${faqCount}/5 FAQs`}>
                {faqState === 'good' ? 'Good — 3-5 FAQs' : 'Add 3-5 FAQs with 2-4 line answers'}
              </FieldState>
              {form.faq.length === 0 ? (
                <div className="empty-items">
                  <p>No FAQ items yet.</p>
                  <div className="editor-actions faq-empty-actions">
                    <button type="button" className="button secondary small" onClick={addFaq}><Plus className="icon-16"/>Add question</button>
                    <button type="button" className="button secondary small" onClick={onGenerateFaq} disabled={!!aiTask}>
                      {aiTask === 'faq' ? <span className="btn-spinner" aria-hidden="true"/> : <Sparkles className="icon-16"/>}
                      {aiTask === 'faq' ? 'Generating...' : 'Generate FAQ with AI'}
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="faq-list">
                    {form.faq.map((item, index) => {
                      const answerLines = String(item.a || '').split(/\r?\n/).filter(line => line.trim()).length
                      const answerState = answerLines >= 2 && answerLines <= 4 ? 'good' : 'warn'
                      return (
                        <SubCard
                          key={index}
                          title={`Question ${index + 1}`}
                          index={index}
                          onRemove={() => removeFaq(index)}
                          onMoveUp={() => moveFaq(index, -1)}
                          onMoveDown={() => moveFaq(index, 1)}
                          disableUp={index === 0}
                          disableDown={index === form.faq.length - 1}
                        >
                          <div className="editor-stack">
                            <Field label="Question" htmlFor={`faq-question-${index}`}>
                              <Input id={`faq-question-${index}`} value={item.q} onChange={e => updateFaq(index, 'q', e.target.value)} placeholder="What do readers often ask?"/>
                            </Field>
                            <Field label="Answer" htmlFor={`faq-answer-${index}`}>
                              <Textarea id={`faq-answer-${index}`} rows={3} value={item.a} onChange={e => updateFaq(index, 'a', e.target.value)} placeholder="Short, helpful answer"/>
                              <FieldState state={answerState} count={`${answerLines} lines`}>
                                {answerState === 'good' ? 'Good answer length' : 'Answer 2-4 lines mein likho'}
                              </FieldState>
                            </Field>
                          </div>
                        </SubCard>
                      )
                    })}
                  </div>
                  <div className="editor-actions">
                    <button type="button" className="button secondary small" onClick={addFaq}><Plus className="icon-16"/>Add question</button>
                    <button type="button" className="button secondary small" onClick={onGenerateFaq} disabled={!!aiTask}>
                      {aiTask === 'faq' ? <span className="btn-spinner" aria-hidden="true"/> : <Sparkles className="icon-16"/>}
                      {aiTask === 'faq' ? 'Generating...' : 'Generate FAQ with AI'}
                    </button>
                  </div>
                </>
              )}
            </div>
          </FormCard>
        </div>

        <aside className="editor-side">
          <FormCard title="AI Assistant">
            <div className="editor-stack ai-assistant">
              <div className="ai-assistant-head">
                <p className="ai-status" aria-live="polite">{aiStatus}</p>
                <button type="button" className="ai-collapse" onClick={() => setAiOpen(open => !open)} aria-expanded={aiOpen}>
                  <span>{aiOpen ? 'Hide' : 'Show'}</span>
                  <ChevronDown className={`icon-16 ai-chevron ${aiOpen ? 'open' : ''}`}/>
                </button>
              </div>
              {aiOpen && (
                <>
                  <div className="ai-grid">
                    <Field label="Tone" htmlFor="ai-tone">
                      <Select id="ai-tone" value={ai.tone} onChange={e => setAi(prev => ({ ...prev, tone: e.target.value }))}>
                        <option value="Simple">Simple</option>
                        <option value="Professional">Professional</option>
                        <option value="Friendly">Friendly</option>
                      </Select>
                    </Field>
                    <Field label="Target words" htmlFor="ai-length">
                      <Select id="ai-length" value={ai.length} onChange={e => setAi(prev => ({ ...prev, length: e.target.value }))}>
                        <option value="Short">Short (~800)</option>
                        <option value="Medium">Medium (~1000)</option>
                        <option value="Long">Long (~1400)</option>
                      </Select>
                    </Field>
                  </div>

                  <div className="ai-guided-actions">
                    <button type="button" className="ai-generate-btn" onClick={generateOutline} disabled={!!aiTask}>
                      {aiTask === 'outline' ? <span className="btn-spinner" aria-hidden="true"/> : <ListIcon className="icon-18" aria-hidden="true"/>}
                      <span>{aiTask === 'outline' ? 'Planning outline...' : 'Generate Outline'}</span>
                    </button>
                    <button type="button" className="ai-generate-btn secondary" onClick={startWriteFull} disabled={!!aiTask || !form.outline.length || !outlineApproved}>
                      {aiTask === 'write_full' ? <span className="btn-spinner" aria-hidden="true"/> : <FileText className="icon-18" aria-hidden="true"/>}
                      <span>{aiTask === 'write_full' ? 'Writing...' : 'Write Full Blog'}</span>
                    </button>
                    <button type="button" className="ai-generate-btn secondary" onClick={fillSeoFields} disabled={!!aiTask}>
                      {aiTask === 'seo_fields' ? <span className="btn-spinner" aria-hidden="true"/> : <Sparkles className="icon-18" aria-hidden="true"/>}
                      <span>{aiTask === 'seo_fields' ? 'Filling SEO...' : 'Fill SEO Fields'}</span>
                    </button>
                    <button type="button" className="ai-generate-btn secondary" onClick={runCheckBlog} disabled={!!aiTask || checkBusy}>
                      {checkBusy ? <span className="btn-spinner" aria-hidden="true"/> : <AlertTriangle className="icon-18" aria-hidden="true"/>}
                      <span>{checkBusy ? 'Checking...' : 'Check My Blog'}</span>
                    </button>
                  </div>

                  {aiTask === 'write_full' && writeProgress && (
                    <div className="ai-progress" role="status">
                      <div className="ai-progress-head">
                        <span>Writing section {writeProgress.current} of {writeProgress.total}</span>
                        <button type="button" className="button danger small" onClick={cancelWriting}>Cancel</button>
                      </div>
                      <div className="ai-progress-track"><span style={{ width: `${Math.round((writeProgress.current / Math.max(1, writeProgress.total)) * 100)}%` }}/></div>
                    </div>
                  )}

                  {writeCountdown > 0 && (
                    <div className="ai-countdown" role="status">
                      Free limit reached. Retry in <strong>{writeCountdown}s</strong>...
                    </div>
                  )}

                  {writeResume && aiTask !== 'write_full' && (
                    <div className="ai-resume">
                      <p className="form-hint">Writing stopped at section {writeResume.nextIndex + 1} of {writeResume.total}.</p>
                      <button type="button" className="button primary small" onClick={() => writeFullBlog(writeResume)} disabled={!!aiTask}>Resume writing</button>
                    </div>
                  )}

                  {outlineTitles.length > 0 && (
                    <div className="outline-block">
                      <p className="outline-label">Choose a title option</p>
                      <div className="outline-title-list">
                        {outlineTitles.map((title, index) => (
                          <label key={title} className={`outline-title-card${selectedTitleIndex === index ? ' selected' : ''}`}>
                            <input
                              type="radio"
                              name="outline-title"
                              checked={selectedTitleIndex === index}
                              onChange={() => chooseOutlineTitle(index)}
                            />
                            <span>{title}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  {form.outline.length > 0 && (
                    <div className="outline-block">
                      <div className="outline-block-head">
                        <p className="outline-label">Editable outline</p>
                        <button type="button" className="button secondary small" onClick={addOutlineSection}><Plus className="icon-16"/>Add H2</button>
                      </div>
                      <div className="outline-list">
                        {form.outline.map((section, index) => (
                          <div className="outline-section" key={index}>
                            <div className="outline-section-head">
                              <span className="outline-index">H2 {index + 1}</span>
                              <div className="outline-controls">
                                <button type="button" className="icon-button sm" onClick={() => moveOutlineSection(index, -1)} disabled={index === 0} aria-label={`Move outline section ${index + 1} up`}><ArrowUp className="icon-16"/></button>
                                <button type="button" className="icon-button sm" onClick={() => moveOutlineSection(index, 1)} disabled={index === form.outline.length - 1} aria-label={`Move outline section ${index + 1} down`}><ArrowDown className="icon-16"/></button>
                                <button type="button" className="icon-button sm danger-icon" onClick={() => removeOutlineSection(index)} aria-label={`Delete outline section ${index + 1}`}><Trash2 className="icon-16"/></button>
                              </div>
                            </div>
                            <Input value={section.h2 || ''} onChange={e => updateOutlineSection(index, { h2: e.target.value })} placeholder="H2 heading" aria-label={`H2 heading ${index + 1}`}/>
                            {(Array.isArray(section.h3) ? section.h3 : []).map((h3, h3Index) => (
                              <div className="outline-h3-row" key={h3Index}>
                                <span className="outline-h3-label">H3</span>
                                <Input value={h3} onChange={e => updateOutlineH3(index, h3Index, e.target.value)} placeholder="H3 sub-point" aria-label={`H3 sub-point ${h3Index + 1} in section ${index + 1}`}/>
                                <button type="button" className="icon-button sm danger-icon" onClick={() => removeOutlineH3(index, h3Index)} aria-label={`Delete H3 ${h3Index + 1} in section ${index + 1}`}><X className="icon-16"/></button>
                              </div>
                            ))}
                            <button type="button" className="button secondary small" onClick={() => addOutlineH3(index)}><Plus className="icon-16"/>Add H3</button>
                          </div>
                        ))}
                      </div>
                      <button type="button" className={`button ${outlineApproved ? 'secondary' : 'primary'} small`} onClick={approveOutline} disabled={aiTask === 'write_full'}>
                        {outlineApproved ? <><CheckCircle2 className="icon-16"/>Outline approved</> : 'Approve outline'}
                      </button>
                      <p className="form-hint">Outline approved? Then click Write Full Blog.</p>
                    </div>
                  )}

                  <div className="ai-subcard">
                    <div className="ai-subhead">
                      <p className="outline-label">Internal links</p>
                      <button type="button" className="button secondary small" onClick={suggestInternalLinks} disabled={linkBusy || !!aiTask}>
                        {linkBusy ? <span className="btn-spinner" aria-hidden="true"/> : <LinkIcon className="icon-16"/>}
                        {linkBusy ? 'Finding...' : 'Suggest internal links'}
                      </button>
                    </div>
                    {linkSuggestions.length === 0 ? (
                      <p className="form-hint">Suggestions sirf published posts se aayengi.</p>
                    ) : (
                      <ul className="ai-link-list">
                        {linkSuggestions.map(item => (
                          <li key={item.slug}>
                            <div>
                              <strong>{item.anchor}</strong>
                              <span>/blog/{item.slug}</span>
                              {item.reason && <p>{item.reason}</p>}
                            </div>
                            <button type="button" className="button secondary small" onClick={() => insertInternalLink(item)}>Insert link</button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {checkResults && (
                    <div className="ai-subcard">
                      <div className="ai-subhead">
                        <p className="outline-label">Check My Blog</p>
                        <button type="button" className="button secondary small" onClick={runCheckBlog} disabled={checkBusy || !!aiTask}>
                          {checkBusy ? <span className="btn-spinner" aria-hidden="true"/> : <RefreshCw className="icon-16"/>}
                          Run again
                        </button>
                      </div>
                      {checkResults.summary && <p className="settings-note">{checkResults.summary}</p>}
                      {checkResults.issues.length === 0 ? (
                        <p className="ai-check-ok"><CheckCircle2 className="icon-16"/>No issues found. Blog looks clean.</p>
                      ) : (
                        <ul className="ai-check-list">
                          {checkResults.issues.map((issue, index) => {
                            const field = normalizeIssueField(issue.field)
                            const fixable = REGEN_FIELDS.has(field)
                            return (
                              <li key={`${issue.field}-${index}`} className={`ai-check-item ${issue.severity === 'error' ? 'error' : 'warning'}`}>
                                <AlertTriangle className="icon-16"/>
                                <div className="ai-check-body">
                                  <span className="ai-check-field">{String(field || 'content').replace(/_/g, ' ')}</span>
                                  <p>{issue.message}</p>
                                </div>
                                {fixable && (
                                  <button type="button" className="button secondary small" onClick={() => fixCheckIssue(issue.field)} disabled={!!aiTask}>Fix with AI</button>
                                )}
                              </li>
                            )
                          })}
                        </ul>
                      )}
                    </div>
                  )}

                  {aiNotice && (
                    <div className="ai-notice" role="status">
                      <p>{aiNotice}</p>
                    </div>
                  )}
                  {aiUndo && (
                    <button type="button" className="button secondary small ai-undo" onClick={undoAI}>Undo AI changes</button>
                  )}
                  <p className="settings-note">AI only suggests text. Read it, check facts and add your own examples before publishing. Secrets stay in Supabase.</p>
                </>
              )}
            </div>
          </FormCard>

          <FormCard title="Publish">
            <div className="editor-stack">
              <Field label="Status" htmlFor="blog-status">
                <Select id="blog-status" value={form.status} onChange={e => update('status', e.target.value)}>
                  <option value="draft">Draft</option>
                  <option value="scheduled">Scheduled</option>
                  <option value="published">Published</option>
                </Select>
              </Field>
              <Field label={form.status === 'scheduled' ? 'Go live date & time' : 'Publish date & time'} htmlFor="blog-published">
                <Input id="blog-published" type="datetime-local" value={form.published_at} onChange={e => update('published_at', e.target.value)}/>
                {form.status === 'scheduled' && (
                  <FieldState state={scheduleOk ? 'good' : 'warn'}>
                    {scheduleOk ? `Will go live on ${formatSaved(form.published_at)}` : 'Pick a future date and time'}
                  </FieldState>
                )}
              </Field>

              <div className={`fact-gate${factsReady ? '' : ' blocked'}`}>
                <CheckRow
                  checked={factsChecked}
                  onChange={value => update('facts_checked', value)}
                  disabled={!factsReady}
                >
                  Maine saare facts check kar liye hain
                </CheckRow>
                <p className="form-hint">
                  {factsList.length === 0
                    ? 'No facts in the list yet.'
                    : `${factsTickCount} of ${factsList.length} facts ticked. ${factsReady ? 'Ready to publish.' : 'Tick every fact to unlock publishing.'}`}
                </p>
              </div>

              <div className="editor-actions">
                <button type="button" className="button secondary" onClick={() => save('draft')} disabled={saving}>{saving ? 'Saving...' : 'Save draft'}</button>
                <button
                  type="button"
                  className="button primary"
                  onClick={attemptPrimary}
                  disabled={saving || !factsChecked}
                  title={!factsChecked ? 'Tick "Facts Checked" before publishing' : undefined}
                >
                  {saving ? 'Saving...' : primaryLabel}
                </button>
              </div>
              {showLive && <a href={`${SITE_URL}/blog/${form.slug}`} target="_blank" rel="noopener noreferrer" className="card-action-link"><ExternalLink className="icon-16"/>View live post</a>}
              <p className="settings-note">Updated: {formatSaved(lastSaved)}</p>

              <div className="switch-row">
                <div>
                  <span className="switch-label">Hide from Google</span>
                  <p className="form-hint">Blog stays on the site but Google will not show it. Use it only for test posts.</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={!!form.noindex}
                  aria-label="Hide from Google"
                  className={`switch${form.noindex ? ' on' : ''}`}
                  onClick={() => update('noindex', !form.noindex)}
                >
                  <span/>
                </button>
              </div>
            </div>
          </FormCard>

          <FormCard title="Blogger" description="Send this post to your Blogger blog (optional).">
            <div className="editor-stack">
              <div className="switch-row">
                <div>
                  <span className="switch-label">Also post this blog to Blogger</span>
                  <p className="form-hint">Off by default. Your website post stays the same.</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={!!form.post_to_blogger}
                  aria-label="Also post this blog to Blogger"
                  className={`switch${form.post_to_blogger ? ' on' : ''}`}
                  onClick={() => update('post_to_blogger', !form.post_to_blogger)}
                >
                  <span/>
                </button>
              </div>

              <Field label="Blogger version" htmlFor="blogger-mode">
                <Select id="blogger-mode" value={form.blogger_mode} onChange={e => update('blogger_mode', e.target.value)} disabled={!form.post_to_blogger}>
                  <option value="teaser">Short version with link (recommended)</option>
                  <option value="full">Full post with link back</option>
                </Select>
              </Field>

              <div className="switch-row">
                <div>
                  <span className="switch-label">Send as draft on Blogger</span>
                  <p className="form-hint">ON by default. Turn off to publish on Blogger.</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={form.blogger_draft !== false}
                  aria-label="Send as draft on Blogger"
                  className={`switch${form.blogger_draft !== false ? ' on' : ''}`}
                  onClick={() => update('blogger_draft', form.blogger_draft === false)}
                  disabled={!form.post_to_blogger}
                >
                  <span/>
                </button>
              </div>

              <div className="blogger-status">
                <span className={`status-pill ${form.blogger_post_id ? (form.blogger_is_live ? 'published' : 'scheduled') : 'draft'}`}>
                  {form.blogger_post_id ? (form.blogger_is_live ? 'Live on Blogger' : 'Draft on Blogger') : 'Not posted yet'}
                </span>
                {form.blogger_synced_at && <span className="cell-muted">Synced {formatSaved(form.blogger_synced_at)}</span>}
              </div>
              {form.blogger_url && (
                <a href={form.blogger_url} target="_blank" rel="noopener noreferrer" className="card-action-link">
                  <ExternalLink className="icon-16"/>Open on Blogger
                </a>
              )}
              {form.blogger_error && <p className="form-hint field-error">{form.blogger_error}</p>}

              <div className="editor-actions">
                <button
                  type="button"
                  className="button secondary"
                  onClick={postToBlogger}
                  disabled={!canPostToBlogger || !form.post_to_blogger}
                  title={!id ? 'Save the post first' : dirty ? 'Save your changes first' : !bloggerLiveReady ? 'Post must be live first' : form.noindex ? 'Turn off "Hide from Google" first' : !form.post_to_blogger ? 'Turn on "Also post this blog to Blogger"' : undefined}
                >
                  {bloggerBusy ? 'Posting...' : bloggerButtonLabel}
                </button>
              </div>
              <p className="settings-note">This button only works when the post is live, saved, and not hidden from Google.</p>
            </div>
          </FormCard>

          <CollapseCard
            title="SEO Score"
            description="Live checks from your Blog Agent guide."
            badge={`${seoScore}/15`}
            defaultOpen
          >
            <div className="editor-stack">
              <div className={`seo-score-bar ${seoScore === 15 ? 'good' : seoScore >= 10 ? 'warn' : 'bad'}`}>
                <span>SEO Score</span>
                <strong>{seoScore}/15</strong>
              </div>
              <ul className="seo-check-list">
                {seoChecks.map(check => (
                  <li key={check.key} className={check.ok ? 'ok' : 'fail'}>
                    <span className="seo-check-dot" aria-hidden="true"/>
                    <span className="seo-check-text">
                      <span className="seo-check-label">{check.label}</span>
                      <span className="seo-check-reason">{check.reason}</span>
                    </span>
                  </li>
                ))}
              </ul>

              <div className="manual-checks">
                <p className="manual-checks-title">Manual ticks</p>
                {MANUAL_CHECKS.map(item => (
                  <CheckRow
                    key={item.key}
                    checked={!!cleanChecklist(form.checklist)[item.key]}
                    onChange={() => toggleChecklist(item.key)}
                  >
                    {item.label}
                  </CheckRow>
                ))}
              </div>
            </div>
          </CollapseCard>

          <FormCard title={`Facts to Check${factsList.length ? ` (${factsTickCount}/${factsList.length})` : ''}`} description="Har fact ko khud verify karo, phir tick karo.">
            <div className="editor-stack">
              <div className="fact-list">
                {form.facts.length === 0 ? (
                  <div className="empty-items"><p>No facts yet. Add the claims you need to verify.</p></div>
                ) : form.facts.map((item, index) => (
                  <div className="fact-row" key={index}>
                    <input
                      type="checkbox"
                      checked={!!item.checked}
                      onChange={e => updateFact(index, { checked: e.target.checked })}
                      aria-label={`Mark fact ${index + 1} as checked`}
                    />
                    <input
                      className="form-input fact-input"
                      value={item.text}
                      onChange={e => updateFact(index, { text: e.target.value, checked: false })}
                      placeholder="Fact or claim to verify..."
                      aria-label={`Fact ${index + 1}`}
                    />
                    <button type="button" className="icon-button sm danger-icon" onClick={() => removeFact(index)} aria-label={`Delete fact ${index + 1}`}><Trash2 className="icon-16"/></button>
                  </div>
                ))}
              </div>
              <FieldState state={factsReady ? 'good' : 'warn'}>
                {factsList.length === 0 ? 'No facts to check' : `${factsTickCount} of ${factsList.length} checked`}
              </FieldState>
              <div className="editor-actions">
                <button type="button" className="button secondary small" onClick={addFact}><Plus className="icon-16"/>Add fact</button>
                <button
                  type="button"
                  className="button secondary small"
                  onClick={() => generateFacts()}
                  disabled={factsBusy || !!aiTask || !form.content.trim()}
                  title={!form.content.trim() ? 'Add blog content first' : 'Generate facts from the blog content'}
                >
                  {factsBusy ? <span className="btn-spinner" aria-hidden="true"/> : <Sparkles className="icon-16"/>}
                  {factsBusy ? 'Finding facts...' : 'Generate facts list with AI'}
                </button>
              </div>
            </div>
          </FormCard>

          {hasPublished && (
            <CollapseCard title="After publishing, check this" description="Publish ke baad yeh 6 checks karo." defaultOpen={false}>
              <div className="editor-stack">
                {AFTER_CHECKS.map(item => (
                  <CheckRow
                    key={item.key}
                    checked={!!cleanChecklist(form.checklist)[item.key]}
                    onChange={() => toggleChecklist(item.key)}
                  >
                    {item.label}
                  </CheckRow>
                ))}
                <div className="editor-actions after-actions">
                  <a className="button secondary small" href={`${SITE_URL}/blog/${form.slug}`} target="_blank" rel="noopener noreferrer"><ExternalLink className="icon-16"/>Open live post</a>
                  <a className="button secondary small" href={`${SITE_URL}/sitemap.xml`} target="_blank" rel="noopener noreferrer"><ExternalLink className="icon-16"/>Open sitemap</a>
                  <button type="button" className="button secondary small" onClick={copyPostLink}><Copy className="icon-16"/>Copy post link</button>
                </div>
              </div>
            </CollapseCard>
          )}

          <FormCard title="Cover image" actions={<button type="button" className="button ghost small" onClick={() => loadImageCandidates(imagePicker.query || '')} disabled={imagePicker.loading || coverBusy}><Search className="icon-14"/>Find another image</button>}>
            <div className="editor-stack">
              <div className="tabs cover-tabs" role="tablist" aria-label="Cover image source">
                <button type="button" role="tab" aria-selected={coverTab === 'upload'} className={`tab ${coverTab === 'upload' ? 'active' : ''}`} onClick={() => setCoverTab('upload')}>Upload</button>
                <button type="button" role="tab" aria-selected={coverTab === 'url'} className={`tab ${coverTab === 'url' ? 'active' : ''}`} onClick={() => setCoverTab('url')}>Image URL</button>
              </div>

              {coverTab === 'upload' ? (
                form.cover_image_url ? (
                  <>
                    <img src={form.cover_image_url} alt={form.cover_alt || 'Cover preview'} className="cover-preview"/>
                    <p className="form-hint">
                      {coverInfo ? `${coverInfo.width}×${coverInfo.height} · ${formatBytes(coverInfo.size)}` : 'Uploaded image'} · recommended 1200×630
                    </p>
                    <div className="editor-actions">
                      <button type="button" className="button secondary small" onClick={() => coverInputRef.current?.click()} disabled={coverBusy}><Upload className="icon-16"/>{coverBusy ? 'Uploading...' : 'Replace'}</button>
                      <button type="button" className="button danger small" onClick={() => { update('cover_image_url', ''); setImageUrlInput(''); setCoverInfo(null) }} disabled={coverBusy}><Trash2 className="icon-16"/>Remove</button>
                    </div>
                  </>
                ) : (
                  <button type="button" className="cover-empty" onClick={() => coverInputRef.current?.click()} disabled={coverBusy}>
                    <Upload className="icon-20"/>
                    <span>{coverBusy ? 'Uploading...' : 'Upload cover image'}</span>
                    <small>JPG, PNG or WEBP · resized to 1200px and compressed under 300 KB</small>
                  </button>
                )
              ) : (
                <div className="editor-stack">
                  <Field label="Image URL" htmlFor="blog-cover-url" hint="Use a direct https image link. Recommended 1200×630.">
                    <Input
                      id="blog-cover-url"
                      type="url"
                      inputMode="url"
                      value={imageUrlInput}
                      onChange={e => { setImageUrlInput(e.target.value); setImageUrlError('') }}
                      placeholder="https://example.com/image.jpg"
                    />
                  </Field>
                  {imageUrlInput.trim().startsWith('https://') && (
                    <img
                      src={imageUrlInput.trim()}
                      alt="Cover URL preview"
                      className="cover-preview"
                      onLoad={() => setImageUrlError('')}
                      onError={() => setImageUrlError('This link does not load as an image')}
                    />
                  )}
                  {imageUrlError && <p className="form-hint field-error">{imageUrlError}</p>}
                  <div className="editor-actions">
                    <button type="button" className="button secondary small" onClick={useImageUrl}><LinkIcon className="icon-16"/>Use this image</button>
                    {form.cover_image_url && <button type="button" className="button danger small" onClick={() => { update('cover_image_url', ''); setImageUrlInput(''); setCoverInfo(null) }}><Trash2 className="icon-16"/>Remove</button>}
                  </div>
                  <p className="ai-warning">Images from other websites may disappear. Uploading is safer for the cover.</p>
                  <p className="form-hint">Use your own photos or free sites like Unsplash, Pexels or Pixabay.</p>
                </div>
              )}

              <input ref={coverInputRef} type="file" accept="image/jpeg,image/png,image/webp" className="file-hidden" onChange={onCoverChange} aria-label="Upload cover image"/>

              {imagePicker.open && (
                <div className="auto-image-picker">
                  <div className="auto-inline-row" style={{ marginBottom: 8 }}>
                    <Input value={imagePicker.query} onChange={e => setImagePicker(s => ({ ...s, query: e.target.value }))} placeholder="Search with my own words (optional)" />
                    <button type="button" className="button ghost small" onClick={() => loadImageCandidates(imagePicker.query)} disabled={imagePicker.loading}>{imagePicker.loading ? 'Searching...' : 'Search'}</button>
                    <button type="button" className="button ghost small" onClick={() => setImagePicker({ open: false, loading: false, applyingId: null, query: '', candidates: [], error: '', note: '' })}>Close</button>
                  </div>
                  {imagePicker.error && <p className="field-warn">{imagePicker.error}</p>}
                  {imagePicker.loading ? <p className="muted small">Loading image options...</p> : imagePicker.candidates.length === 0 ? <p className="muted small">{imagePicker.note || 'No good image found. Try different words.'}</p> : (
                    <div className="auto-image-candidates">
                      {imagePicker.candidates.map(c => (
                        <button key={c.id} type="button" className="auto-image-candidate" onClick={() => applyImageCandidate(c)} disabled={!!imagePicker.applyingId}>
                          <img src={c.thumb_url} alt={c.tags || 'Image option'} loading="lazy" />
                          <span className="auto-image-candidate-meta">{imagePicker.applyingId === c.id ? 'Applying...' : (c.author || 'Pixabay')}</span>
                        </button>
                      ))}
                    </div>
                  )}
                  <p className="muted small">Only the image you click will be saved. Pixabay credit is saved automatically.</p>
                </div>
              )}

              {form.image_credit ? <p className="form-hint">Credit: {form.image_credit}</p> : null}

              <Field
                label="Alt text"
                htmlFor="blog-cover-alt"
                hint="Describe the image for accessibility and SEO."
                action={<AiButton onClick={() => regenerateField('alt_text')} busy={aiTask === 'field:alt_text'} disabled={!!aiTask} label="Regenerate" icon="refresh"/>}
              >
                <Input
                  id="blog-cover-alt"
                  value={form.cover_alt}
                  onChange={e => update('cover_alt', e.target.value)}
                  placeholder="Cover image description"
                  className={`field-input-${altState}`}
                />
                <FieldState state={altState} count={`${altWords}/15 words`}>
                  {altState === 'good' ? 'Alt text length is good' : 'Use 5-15 words'}
                </FieldState>
              </Field>
            </div>
          </FormCard>

          <FormCard title="Category">
            <Field
              label="Category"
              htmlFor="blog-category"
              hint="Choose exactly one category."
              action={<AiButton onClick={() => regenerateField('category')} busy={aiTask === 'field:category'} disabled={!!aiTask} label="Regenerate" icon="refresh"/>}
            >
              <div className="auto-inline-row">
                <Select id="blog-category" value={form.category} onChange={e => { if (e.target.value === '__new__') { addNewCategory(); return } update('category', e.target.value) }}>
                  <option value="">Select a category</option>
                  {categoryOptions.map(category => <option key={category} value={category}>{category}</option>)}
                  <option value="__new__">+ New category…</option>
                </Select>
                <button type="button" className="button ghost small" onClick={addNewCategory}>+ New</button>
              </div>
            </Field>
          </FormCard>

          <FormCard title="Tags">
            <Field
              label="Tags"
              htmlFor="blog-tags"
              action={<AiButton onClick={() => regenerateField('tags')} busy={aiTask === 'field:tags'} disabled={!!aiTask} label="Regenerate" icon="refresh"/>}
            >
              {form.tags.length > 0 && (
                <div className="chip-row">
                  {form.tags.map(tag => (
                    <span className="chip" key={tag}>{tag}<button type="button" onClick={() => removeTag(tag)} aria-label={`Remove tag ${tag}`}><X className="icon-16"/></button></span>
                  ))}
                </div>
              )}
              <Input id="blog-tags" value={tagInput} onChange={e => setTagInput(e.target.value)} onKeyDown={onTagKeyDown} onBlur={addTag} placeholder="Add a tag and press Enter"/>
              <FieldState state={tagState} count={`${form.tags.length}/6 tags`}>
                {tagState === 'good' ? 'Good — 3-6 tags' : 'Add 3-6 tags, each 1-3 words, lowercase'}
              </FieldState>
              {tagOptions.filter(tag => !form.tags.includes(tag)).length > 0 && (
                <div className="tag-suggestions">
                  <span className="tag-suggestions-label">Reuse old tags:</span>
                  {tagOptions.filter(tag => !form.tags.includes(tag)).slice(0, 12).map(tag => (
                    <button key={tag} type="button" className="tag-suggestion" onClick={() => setForm(current => current.tags.includes(tag) ? current : { ...current, tags: [...current.tags, tag] })}>{tag}</button>
                  ))}
                </div>
              )}
            </Field>
          </FormCard>

          <FormCard title="SEO">
            <div className="editor-stack">
              <Field
                label="SEO title"
                htmlFor="blog-seo-title"
                hint={`${form.seo_title.length}/60 characters · auto-filled from title until edited`}
                action={<AiButton onClick={() => regenerateField('meta_title')} busy={aiTask === 'field:meta_title'} disabled={!!aiTask} label="Regenerate" icon="refresh"/>}
              >
                <Input
                  id="blog-seo-title"
                  maxLength={60}
                  value={form.seo_title}
                  onChange={e => onSeoTitle(e.target.value)}
                  placeholder="Title shown in search results"
                  className={`field-input-${metaTitleState}`}
                />
                <FieldState state={metaTitleState} count={`${form.seo_title.length}/60`}>
                  {metaTitleState === 'good' ? 'Good meta title length' : 'Keep the meta title 60 characters or less'}
                </FieldState>
              </Field>
              <Field
                label="Meta description"
                htmlFor="blog-seo-desc"
                hint={`${form.seo_description.length}/160 characters · target 140-160`}
                action={<AiButton onClick={() => regenerateField('meta_description')} busy={aiTask === 'field:meta_description'} disabled={!!aiTask} label="Regenerate" icon="refresh"/>}
              >
                <Textarea
                  id="blog-seo-desc"
                  rows={3}
                  maxLength={160}
                  value={form.seo_description}
                  onChange={e => update('seo_description', e.target.value)}
                  placeholder="Short description for search engines"
                  className={`field-input-${metaDescriptionState}`}
                />
                <FieldState state={metaDescriptionState} count={`${form.seo_description.length}/160`}>
                  {metaDescriptionState === 'good' ? 'Good meta description length' : 'Aim for 140-160 characters'}
                </FieldState>
              </Field>
              <div className="seo-preview" aria-label="Search result preview">
                <p className="seo-preview-site">{SITE_URL ? SITE_URL.replace(/^https?:\/\//, '') : 'yoursite.com'} › blog</p>
                <p className="seo-preview-title">{form.seo_title || form.title || 'Post title'}</p>
                <p className="seo-preview-desc">{form.seo_description || form.excerpt || 'Add a meta description to control how this post appears in search results.'}</p>
              </div>
              <Field label="Canonical URL" htmlFor="blog-canonical" hint={form.slug ? 'Read-only — this is the post’s own link.' : 'Add a slug to see the canonical URL.'}>
                <div className="copy-field">
                  <Input id="blog-canonical" readOnly value={canonical} placeholder="Canonical URL appears after you add a slug"/>
                  <button type="button" className="button secondary small" onClick={copyPostLink} disabled={!canonical}><Copy className="icon-16"/>Copy</button>
                </div>
              </Field>
            </div>
          </FormCard>

          <FormCard title="Author">
            <Field label="Author" htmlFor="blog-author">
              <Input id="blog-author" value={form.author} onChange={e => update('author', e.target.value)} placeholder="Sachin Moun"/>
            </Field>
          </FormCard>
        </aside>
      </div>

      {aiConfirm?.kind === 'write' && (
        <Modal title="Content already exists" onClose={() => setAiConfirm(null)}>
          <p className="settings-note">Editor mein pehle se content hai. Write Full Blog usko replace karega. Aage badhna hai?</p>
          <div className="form-actions ai-confirm-actions">
            <button type="button" className="button primary" onClick={() => { setAiConfirm(null); writeFullBlog() }}>Replace</button>
            <button type="button" className="button secondary" onClick={() => setAiConfirm(null)}>Cancel</button>
          </div>
        </Modal>
      )}

      {aiConfirm?.kind === 'faq' && (
        <Modal title="FAQ already exists" onClose={() => setAiConfirm(null)}>
          <p className="settings-note">You already have FAQ items. What should AI do?</p>
          <div className="form-actions ai-confirm-actions">
            <button type="button" className="button primary" onClick={() => { setAiConfirm(null); generateFaq('replace') }}>Replace existing FAQ</button>
            <button type="button" className="button secondary" onClick={() => { setAiConfirm(null); generateFaq('add') }}>Add to existing FAQ</button>
            <button type="button" className="button secondary" onClick={() => setAiConfirm(null)}>Cancel</button>
          </div>
        </Modal>
      )}

      {pendingImprove && (
        <Modal title="Preview AI text" onClose={() => setPendingImprove(null)}>
          <p className="settings-note">Review the improved text before applying it.</p>
          <div className="ai-preview">{pendingImprove.text}</div>
          <div className="form-actions">
            <button type="button" className="button secondary" onClick={() => setPendingImprove(null)}>Discard</button>
            <button type="button" className="button primary" onClick={acceptImprove}>Accept</button>
          </div>
        </Modal>
      )}

      {publishConfirm && (
        <Modal title="Some SEO checks are red" onClose={() => setPublishConfirm(null)}>
          <p className="settings-note">These checks are not passing yet. You can go back and fix them, or publish anyway.</p>
          <ul className="modal-issue-list">
            {publishConfirm.issues.map(check => <li key={check.key}>{check.label} — {check.reason}</li>)}
          </ul>
          <div className="form-actions">
            <button type="button" className="button secondary" onClick={() => setPublishConfirm(null)}>Go back</button>
            <button type="button" className="button primary" onClick={() => { const status = publishConfirm.status; setPublishConfirm(null); save(status) }}>Publish anyway</button>
          </div>
        </Modal>
      )}

      {contentImage && (
        <Modal title="Image alt text" onClose={() => contentImage && !contentUploading && setContentImage(null)}>
          <p className="settings-note">Write alt text before inserting the image. This is required for accessibility and SEO.</p>
          <Field label="Alt text" htmlFor="content-image-alt" required hint="5-15 words describing the image.">
            <Input
              id="content-image-alt"
              value={contentImage.alt}
              onChange={e => setContentImage(current => current ? { ...current, alt: e.target.value, error: '' } : current)}
              placeholder="e.g. Dashboard showing keyword rankings"
              autoFocus
            />
          </Field>
          {contentImage.error && <p className="form-hint field-error">{contentImage.error}</p>}
          <div className="form-actions">
            <button type="button" className="button secondary" onClick={() => setContentImage(null)} disabled={contentUploading}>Cancel</button>
            <button type="button" className="button primary" onClick={insertContentImage} disabled={contentUploading}>{contentUploading ? 'Uploading...' : 'Insert image'}</button>
          </div>
        </Modal>
      )}
    </div>
  )
}
