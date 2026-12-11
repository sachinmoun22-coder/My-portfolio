import { useEffect, useMemo, useRef, useState } from 'react'
import { ExternalLink, Play, Plus, RefreshCw, RotateCcw, Trash2, Upload, X } from 'lucide-react'
import { supabase } from '../supabase'
import { Confirm, EmptyState, ErrorBanner, Spinner } from '../components/ui'
import { Field, FormCard, FormGrid, Input, Select, StickyActions, Textarea } from '../components/Form'
import { BLOG_CATEGORIES, mergeCategories, slugifyCategory } from '../config/blogCategories'

const SITE_URL = (import.meta.env.VITE_SITE_URL || '').replace(/\/+$/, '')
const IST_TZ = 'Asia/Kolkata'
const MAX_IMAGE_BYTES = 2 * 1024 * 1024
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']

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

function pad(n) { return String(n).padStart(2, '0') }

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

async function runAutoBlog() {
  const { data, error } = await supabase.functions.invoke('auto-blog', { body: { force: true } })
  if (error) {
    let message = ''
    try {
      const payload = await error?.context?.json?.()
      message = payload?.error || payload?.message || ''
    } catch { /* ignore unreadable error body */ }
    throw new Error(invokeErrorMessage(message ? { ...error, message } : error))
  }
  if (!data || data.ok !== true) throw new Error(data?.error || 'Auto Blog request failed')
  return data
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

export default function AutoBlog({ notify }) {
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
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [identityTick, setIdentityTick] = useState(0)
  const [settingsTick, setSettingsTick] = useState(0)
  const [confirmTopic, setConfirmTopic] = useState(null)
  const [drafts, setDrafts] = useState({})
  const imageInputs = useRef({})

  const load = async (showSpinner = true) => {
    if (showSpinner) setLoading(true)
    setError('')
    setConfirmTopic(null)
    try {
      const [contentRes, settingsRes, topicsRes, runsRes, categoriesRes] = await Promise.all([
        supabase.from('site_content').select('key,value').in('key', IDENTITY_KEYS),
        supabase.from('blog_automation_settings').select('*').eq('id', 1).maybeSingle(),
        supabase.from('blog_topics').select('*').order('created_at', { ascending: false }).limit(100),
        supabase.from('blog_runs').select('*').order('created_at', { ascending: false }).limit(20),
        supabase.from('blog_categories').select('name').order('name', { ascending: true })
      ])
      if (contentRes.error) throw contentRes.error
      if (settingsRes.error) throw settingsRes.error
      if (topicsRes.error) throw topicsRes.error
      if (runsRes.error) throw runsRes.error
      if (categoriesRes.error && !/does not exist|relation/i.test(categoriesRes.error.message || '')) throw categoriesRes.error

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
    } catch (err) {
      console.error('Auto Blog load failed:', err)
      const message = /does not exist|relation|column/i.test(err.message || '')
        ? 'Auto Blog DB is not up to date. Run supabase-auto-blog-v2.sql in the Supabase SQL Editor (after setup.sql).'
        : err.message || 'Could not load Auto Blog data.'
      setError(message)
    } finally {
      if (showSpinner) setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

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
      setSettingsTick(tick => tick + 1)
      notify('Automation settings saved')
    } catch (err) {
      notify(err.message || 'Could not save automation settings', 'error')
    } finally {
      setBusy('')
    }
  }

  const startRun = async () => {
    setBusy('run')
    try {
      const result = await runAutoBlog()
      if (result.skipped === 'no_topics') notify('No queued topics. Add a topic first.', 'error')
      else if (result.skipped === 'not_due') notify('No topic is due yet. Check the schedule.', 'error')
      else if (result.skipped) notify(`Skipped: ${result.skipped}`)
      else notify(`Published: ${result.data?.title || 'new post'}`)
      await load(false)
    } catch (err) {
      notify(err.message || 'Could not run Auto Blog', 'error')
      await load(false)
    } finally {
      setBusy('')
    }
  }

  const createCategory = async (name) => {
    const clean = String(name || '').trim()
    if (!clean) return null
    const slug = slugifyCategory(clean) || `category-${Date.now().toString(36)}`
    const existing = categories.find(c => c.toLowerCase() === clean.toLowerCase())
    if (existing) return existing
    const { data, error } = await supabase.from('blog_categories').insert({ name: clean, slug }).select('name').single()
    if (error) {
      if (/duplicate|unique/i.test(error.message || '')) {
        setCategories(prev => mergeCategories(prev, [clean]))
        return clean
      }
      if (/does not exist|relation/i.test(error.message || '')) {
        notify('Run supabase-auto-blog-v2.sql to enable custom categories.', 'error')
        return null
      }
      throw error
    }
    const saved = data?.name || clean
    setCategories(prev => mergeCategories(prev, [saved]))
    return saved
  }

  const askNewCategory = async (onPick) => {
    const name = window.prompt('New category name')
    if (!name) return
    try {
      const created = await createCategory(name)
      if (created && onPick) onPick(created)
    } catch (err) {
      notify(err.message || 'Could not create category', 'error')
    }
  }

  const addTopic = async event => {
    event.preventDefault()
    const topic = newTopic.trim()
    if (!topic) return
    let category = newCategory
    if (category === 'default') category = null
    if (category === '__new__') {
      notify('Pick or create a category first.', 'error')
      return
    }
    const mode = settings.schedule_mode || 'interval'
    let scheduled_at = null
    if (mode === 'exact') {
      if (!newScheduledAt.date || !newScheduledAt.time) {
        notify('Pick an exact date and time (IST) for this topic.', 'error')
        return
      }
      scheduled_at = istLocalToUtcIso(newScheduledAt.date, newScheduledAt.time)
      if (isPastIst(newScheduledAt.date, newScheduledAt.time)) {
        notify('That time is in the past (IST). Pick a future time or leave it for later.', 'error')
        return
      }
    }
    let image_url = (newImageUrl || '').trim() || null
    if (image_url && !isValidHttpUrl(image_url)) {
      notify('Image URL must be a valid http(s) URL.', 'error')
      return
    }
    setBusy('topic')
    try {
      const payload = {
        topic,
        status: 'queued',
        category,
        scheduled_at,
        image_url,
        image_alt: (newImageAlt || '').trim() || null,
        target_reader: (newTargetReader || '').trim() || null
      }
      const { error: insertError } = await supabase.from('blog_topics').insert(payload)
      if (insertError) throw insertError
      setNewTopic('')
      setNewCategory('default')
      setNewScheduledAt({ date: '', time: '' })
      setNewImageUrl('')
      setNewImageAlt('')
      setNewTargetReader('')
      notify('Topic added to the queue')
      await load(false)
    } catch (err) {
      notify(err.message || 'Could not add topic', 'error')
    } finally {
      setBusy('')
    }
  }

  const patchTopic = async (id, patch, busyKey = id) => {
    setBusy(busyKey)
    try {
      const { error: updateError } = await supabase.from('blog_topics').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id)
      if (updateError) throw updateError
      setTopics(current => current.map(row => row.id === id ? { ...row, ...patch } : row))
      setDrafts(current => ({ ...current, [id]: { ...(current[id] || {}), ...patch } }))
      return true
    } catch (err) {
      notify(err.message || 'Could not update topic', 'error')
      return false
    } finally {
      setBusy('')
    }
  }

  const retryTopic = async topic => {
    await patchTopic(topic.id, { status: 'queued', error: null, published_at: null }, `retry-${topic.id}`)
    notify('Topic queued again')
    await load(false)
  }

  const closeConfirm = () => { if (busy === 'delete') return; setConfirmTopic(null) }

  const removeTopic = async () => {
    if (!confirmTopic) return
    setBusy('delete')
    try {
      const { error: deleteError } = await supabase.from('blog_topics').delete().eq('id', confirmTopic.id)
      if (deleteError) throw deleteError
      setConfirmTopic(null)
      notify('Topic removed')
      await load(false)
    } catch (err) {
      notify(err.message || 'Could not remove topic', 'error')
      setConfirmTopic(null)
    } finally {
      setBusy('')
    }
  }

  const updateTopicCategory = async (topic, value) => {
    if (value === '__new__') {
      await askNewCategory(async (created) => { await patchTopic(topic.id, { category: created }, `cat-${topic.id}`) })
      return
    }
    await patchTopic(topic.id, { category: value === 'default' ? null : value }, `cat-${topic.id}`)
  }

  const uploadForTopic = async (topic, file) => {
    if (!file) return
    setBusy(`img-${topic.id}`)
    try {
      const url = await uploadTopicImage(file)
      await patchTopic(topic.id, { image_url: url }, `img-${topic.id}-save`)
      notify('Image uploaded')
    } catch (err) {
      notify(err.message || 'Could not upload image', 'error')
    } finally {
      if (imageInputs.current[topic.id]) imageInputs.current[topic.id].value = ''
      setBusy('')
    }
  }

  const saveTopicImageUrl = async (topic) => {
    const raw = ((drafts[topic.id]?.image_url ?? topic.image_url) || '').trim()
    if (raw && !isValidHttpUrl(raw)) {
      notify('Image URL must be a valid http(s) URL.', 'error')
      return
    }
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
    if (!date && !time) {
      const ok = await patchTopic(topic.id, { scheduled_at: null }, `sched-${topic.id}`)
      if (ok) notify('Schedule cleared')
      return
    }
    if (!date || !time) {
      notify('Pick both date and time (IST), or clear both.', 'error')
      return
    }
    if (isPastIst(date, time)) {
      notify('That time is in the past (IST).', 'error')
      return
    }
    const iso = istLocalToUtcIso(date, time)
    const ok = await patchTopic(topic.id, { scheduled_at: iso }, `sched-${topic.id}`)
    if (ok) notify('Schedule saved')
  }

  const saveTopicReader = async (topic) => {
    const raw = ((drafts[topic.id]?.target_reader ?? topic.target_reader) || '').trim()
    const ok = await patchTopic(topic.id, { target_reader: raw || null }, `reader-${topic.id}`)
    if (ok) notify('Target reader saved')
  }

  const draftValue = (topic, key, fallback = '') => (drafts[topic.id]?.[key] ?? (topic[key] ?? fallback))
  const setDraft = (id, key, value) => setDrafts(current => ({ ...current, [id]: { ...(current[id] || {}), [key]: value } }))

  if (loading) return <Spinner label="Loading Auto Blog..."/>

  const mode = settings.schedule_mode || 'interval'

  return (
    <div className="auto-blog-page">
      <div className="page-header">
        <div>
          <p className="eyebrow">Automation</p>
          <h1 className="page-title">Auto Blog</h1>
          <p className="page-subtitle">Publish AI-written posts on a schedule. Review everything in the Posts editor.</p>
        </div>
        <div className="auto-blog-head-actions">
          <button type="button" className="button ghost" onClick={() => load(false)} disabled={!!busy}>
            <RefreshCw className={`icon-16${busy ? '' : ''}`} aria-hidden="true"/>
            <span>Refresh</span>
          </button>
          <button type="button" className="button" onClick={startRun} disabled={!!busy}>
            {busy === 'run' ? <span className="btn-spinner" aria-hidden="true"/> : <Play className="icon-16" aria-hidden="true"/>}
            <span>{busy === 'run' ? 'Running...' : 'Run now'}</span>
          </button>
        </div>
      </div>

      {error && <ErrorBanner message={error} onRetry={() => load()}/>}

      <div className="auto-blog-top">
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

        <FormCard title="Automation" description="Control when Auto Blog publishes the next queued topic.">
          <div className="auto-blog-status">
            <div>
              <span>Status</span>
              <strong>{settings.enabled ? 'ON' : 'OFF'}</strong>
            </div>
            <div>
              <span>Next run</span>
              <strong>{nextRun || 'Disabled'}</strong>
            </div>
            <div>
              <span>Last run</span>
              <strong>{formatDateTime(settings.last_run_at)}</strong>
            </div>
          </div>

          <div className="auto-blog-settings">
            <label className="toggle">
              <input type="checkbox" checked={!!settings.enabled} onChange={e => setSetting('enabled', e.target.checked)}/>
              <span className="toggle-track" aria-hidden="true"><span className="toggle-thumb"/></span>
              <span className="toggle-label">Auto publish is {settings.enabled ? 'on' : 'off'}</span>
            </label>

            <Field label="Schedule mode" htmlFor="auto-blog-mode" hint="Exact mode publishes a queued topic only when its date/time is due (IST).">
              <Select id="auto-blog-mode" value={mode} onChange={e => setSetting('schedule_mode', e.target.value)}>
                {SCHEDULE_MODES.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
              </Select>
            </Field>

            {mode === 'interval' && (
              <Field label="Publish interval" htmlFor="auto-blog-interval">
                <Select id="auto-blog-interval" value={String(settings.interval_hours || 24)} onChange={e => setSetting('interval_hours', Number(e.target.value))}>
                  {INTERVALS.map(hours => <option key={hours} value={hours}>Every {hours} hours</option>)}
                </Select>
              </Field>
            )}

            {mode === 'daily' && (
              <FormGrid>
                <Field label="Daily time (IST)" htmlFor="auto-blog-daily-time">
                  <Input id="auto-blog-daily-time" type="time" value={settings.daily_time || ''} onChange={e => setSetting('daily_time', e.target.value)}/>
                </Field>
                <Field label="Start date (IST)" htmlFor="auto-blog-daily-start">
                  <Input id="auto-blog-daily-start" type="date" value={settings.daily_start_date || ''} onChange={e => setSetting('daily_start_date', e.target.value)}/>
                </Field>
              </FormGrid>
            )}

            <Field label="Default category" htmlFor="auto-blog-default-category" hint="Used when a topic is set to “Use default”, or as fallback for AI choice.">
              <div className="auto-inline-row">
                <Select id="auto-blog-default-category" value={settings.default_category || ''} onChange={e => { if (e.target.value === '__new__') { askNewCategory(v => setSetting('default_category', v)); return } setSetting('default_category', e.target.value) }}>
                  <option value="">No default (AI will pick)</option>
                  {categories.map(name => <option key={name} value={name}>{name}</option>)}
                  <option value="__new__">+ New category…</option>
                </Select>
              </div>
            </Field>

            <div className="auto-blog-save-row">
              <button type="button" className="button" onClick={saveSettings} disabled={busy === 'settings' || !settingsDirty}>
                {busy === 'settings' && <span className="btn-spinner" aria-hidden="true"/>}
                <span>{busy === 'settings' ? 'Saving...' : 'Save settings'}</span>
              </button>
              {settingsDirty && <span className="muted small">Unsaved changes</span>}
            </div>
          </div>

          <p className="settings-note">
            Auto posts are published with <code>noindex</code> by default. Open a post in the editor to review it and turn indexing on when ready.
          </p>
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
              <Field label="Publish date (IST)" htmlFor="new-topic-date">
                <Input id="new-topic-date" type="date" value={newScheduledAt.date} onChange={e => setNewScheduledAt(c => ({ ...c, date: e.target.value }))}/>
              </Field>
              <Field label="Publish time (IST)" htmlFor="new-topic-time">
                <Input id="new-topic-time" type="time" value={newScheduledAt.time} onChange={e => setNewScheduledAt(c => ({ ...c, time: e.target.value }))}/>
              </Field>
            </FormGrid>
          )}
          {mode === 'exact' && newScheduledAt.date && newScheduledAt.time && isPastIst(newScheduledAt.date, newScheduledAt.time) && (
            <p className="field-warn">This time is in the past (IST). Choose a future time.</p>
          )}

          <FormGrid>
            <Field label="Image URL (optional, https)" htmlFor="new-topic-image-url">
              <Input id="new-topic-image-url" value={newImageUrl} onChange={e => setNewImageUrl(e.target.value)} placeholder="https://..."/>
            </Field>
            <Field label="Image alt text (optional)" htmlFor="new-topic-image-alt">
              <Input id="new-topic-image-alt" value={newImageAlt} onChange={e => setNewImageAlt(e.target.value)} placeholder="Leave empty to let AI write it"/>
            </Field>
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

      <FormCard title="Run log" description="Latest automation runs.">
        {runs.length === 0 ? (
          <EmptyState icon="file" title="No runs yet" description="Use Run now, or wait for the scheduler after it is enabled."/>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Topic</th>
                  <th>Result</th>
                  <th>Post</th>
                </tr>
              </thead>
              <tbody>
                {runs.map(run => (
                  <tr key={run.id}>
                    <td>
                      <div className="auto-topic-cell">
                        <span>{formatDateTime(run.created_at)}</span>
                        <span className="muted small">{relativeTime(run.created_at)}</span>
                      </div>
                    </td>
                    <td>{run.topic || '—'}</td>
                    <td>
                      <div className="auto-topic-cell">
                        <span className={`status-pill ${run.status === 'success' ? 'success' : 'danger'}`}>{run.status === 'success' ? 'Success' : 'Error'}</span>
                        <span className="muted small">{run.message || '—'}</span>
                      </div>
                    </td>
                    <td>
                      {run.post_slug && SITE_URL ? (
                        <a className="table-link" href={`${SITE_URL}/blog/${run.post_slug}`} target="_blank" rel="noreferrer">{run.post_title || run.post_slug}</a>
                      ) : (run.post_title || '—')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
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
    </div>
  )
}
