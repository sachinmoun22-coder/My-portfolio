import { useEffect, useMemo, useState } from 'react'
import { ExternalLink, Play, Plus, RefreshCw, RotateCcw, Trash2 } from 'lucide-react'
import { supabase } from '../supabase'
import { Confirm, EmptyState, ErrorBanner, Spinner } from '../components/ui'
import { Field, FormCard, FormGrid, Input, Select, StickyActions, Textarea } from '../components/Form'

const SITE_URL = (import.meta.env.VITE_SITE_URL || '').replace(/\/+$/, '')

const DEFAULT_IDENTITY = {
  blog_name: 'AI Marketing Notes by Sachin Moun',
  blog_tagline: 'Simple AI-powered digital marketing for beginners',
  blog_about: "I'm Sachin Moun, a digital marketing student at Zed-King Institute, Kaithal. This blog shares simple, beginner-friendly ideas on using AI tools for SEO, content, social media and ads. Posts are written and published automatically by an AI workflow I built as part of my course project."
}

const IDENTITY_KEYS = ['blog_name', 'blog_tagline', 'blog_about']
const INTERVALS = [6, 12, 24, 48, 72]

function formatDateTime(value) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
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

function invokeErrorMessage(error) {
  const status = error?.context?.status || error?.status
  const message = error?.message || ''
  if (status === 404 || /not found|failed to send/i.test(message)) {
    return 'auto-blog function is not deployed yet. Deploy it with: supabase functions deploy auto-blog --no-verify-jwt'
  }
  if (/does not exist|relation/i.test(message)) {
    return 'Auto Blog tables are missing. Run supabase-auto-blog-setup.sql in the Supabase SQL Editor first.'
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

export default function AutoBlog({ notify }) {
  const [identity, setIdentity] = useState(DEFAULT_IDENTITY)
  const [identityBase, setIdentityBase] = useState(DEFAULT_IDENTITY)
  const [settings, setSettings] = useState({ enabled: false, interval_hours: 24, last_run_at: null, running: false })
  const [settingsBase, setSettingsBase] = useState({ enabled: false, interval_hours: 24 })
  const [topics, setTopics] = useState([])
  const [runs, setRuns] = useState([])
  const [newTopic, setNewTopic] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [identityTick, setIdentityTick] = useState(0)
  const [settingsTick, setSettingsTick] = useState(0)
  const [confirmTopic, setConfirmTopic] = useState(null)

  const load = async (showSpinner = true) => {
    if (showSpinner) setLoading(true)
    setError('')
    try {
      const [contentRes, settingsRes, topicsRes, runsRes] = await Promise.all([
        supabase.from('site_content').select('key,value').in('key', IDENTITY_KEYS),
        supabase.from('blog_automation_settings').select('*').eq('id', 1).maybeSingle(),
        supabase.from('blog_topics').select('*').order('created_at', { ascending: false }).limit(100),
        supabase.from('blog_runs').select('*').order('created_at', { ascending: false }).limit(20)
      ])
      const failed = [contentRes, settingsRes, topicsRes, runsRes].find(result => result.error)
      if (failed) throw failed.error

      const map = Object.fromEntries((contentRes.data || []).map(row => [row.key, row.value || '']))
      const nextIdentity = { ...DEFAULT_IDENTITY, ...map }
      setIdentity(nextIdentity)
      setIdentityBase(nextIdentity)

      let nextSettings = settingsRes.data
      if (!nextSettings) {
        const { data, error: insertError } = await supabase
          .from('blog_automation_settings')
          .insert({ id: 1, enabled: false, interval_hours: 24 })
          .select()
          .single()
        if (insertError) throw insertError
        nextSettings = data
      }
      setSettings(nextSettings)
      setSettingsBase({ enabled: !!nextSettings.enabled, interval_hours: nextSettings.interval_hours || 24 })
      setTopics(topicsRes.data || [])
      setRuns(runsRes.data || [])
    } catch (err) {
      console.error('Auto Blog load failed:', err)
      const message = /does not exist|relation/i.test(err.message || '')
        ? 'Auto Blog tables are missing. Run supabase-auto-blog-setup.sql in the Supabase SQL Editor first.'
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
    () => !!settings.enabled !== settingsBase.enabled || Number(settings.interval_hours) !== Number(settingsBase.interval_hours),
    [settings, settingsBase]
  )

  const nextRun = useMemo(() => {
    if (!settings.enabled) return null
    if (!settings.last_run_at) return 'Due now'
    const next = new Date(settings.last_run_at).getTime() + Math.max(Number(settings.interval_hours) || 24, 1) * 3600000
    return formatDateTime(new Date(next).toISOString())
  }, [settings])

  const counts = useMemo(() => ({
    queued: topics.filter(row => row.status === 'queued').length,
    published: topics.filter(row => row.status === 'published').length,
    failed: topics.filter(row => row.status === 'failed').length
  }), [topics])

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
    setBusy('settings')
    try {
      const interval = Math.max(1, Number(settings.interval_hours) || 24)
      const { error: saveError } = await supabase
        .from('blog_automation_settings')
        .update({ enabled: !!settings.enabled, interval_hours: interval, updated_at: new Date().toISOString() })
        .eq('id', 1)
      if (saveError) throw saveError
      setSettings(current => ({ ...current, interval_hours: interval }))
      setSettingsBase({ enabled: !!settings.enabled, interval_hours: interval })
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

  const addTopic = async event => {
    event.preventDefault()
    const topic = newTopic.trim()
    if (!topic) return
    setBusy('topic')
    try {
      const { error: insertError } = await supabase.from('blog_topics').insert({ topic, status: 'queued' })
      if (insertError) throw insertError
      setNewTopic('')
      notify('Topic added to the queue')
      await load(false)
    } catch (err) {
      notify(err.message || 'Could not add topic', 'error')
    } finally {
      setBusy('')
    }
  }

  const retryTopic = async topic => {
    setBusy(topic.id)
    try {
      const { error: updateError } = await supabase
        .from('blog_topics')
        .update({ status: 'queued', error: null, updated_at: new Date().toISOString() })
        .eq('id', topic.id)
      if (updateError) throw updateError
      notify('Topic queued again')
      await load(false)
    } catch (err) {
      notify(err.message || 'Could not retry topic', 'error')
    } finally {
      setBusy('')
    }
  }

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
    } finally {
      setBusy('')
    }
  }

  if (loading) return <Spinner label="Loading Auto Blog..."/>

  return (
    <div className="auto-blog-page">
      <div className="page-header">
        <div className="page-heading">
          <p className="eyebrow">Automation</p>
          <h2>Auto Blog</h2>
          <p>Queue topics and let AI write and publish beginner-friendly blog posts on a schedule.</p>
        </div>
        <div className="auto-blog-head-actions">
          <button type="button" onClick={() => load()} className="button secondary" disabled={!!busy}><RefreshCw className="icon-16"/>Refresh</button>
          <button type="button" onClick={startRun} className="button primary" disabled={!!busy}><Play className="icon-16"/>{busy === 'run' ? 'Publishing...' : 'Run now'}</button>
        </div>
      </div>

      <ErrorBanner message={error}/>

      <div className="auto-blog-top">
        <FormCard title="Blog identity" description="Shown on the public /blog page.">
          <FormGrid>
            <Field label="Blog name" htmlFor="blog-name">
              <Input id="blog-name" value={identity.blog_name || ''} onChange={e => setIdentity(current => ({ ...current, blog_name: e.target.value }))} placeholder={DEFAULT_IDENTITY.blog_name}/>
            </Field>
            <Field label="Tagline" htmlFor="blog-tagline">
              <Input id="blog-tagline" value={identity.blog_tagline || ''} onChange={e => setIdentity(current => ({ ...current, blog_tagline: e.target.value }))} placeholder={DEFAULT_IDENTITY.blog_tagline}/>
            </Field>
            <Field label="About this blog" htmlFor="blog-about" span2 hint="A short introduction shown under the blog heading.">
              <Textarea id="blog-about" rows={5} value={identity.blog_about || ''} onChange={e => setIdentity(current => ({ ...current, blog_about: e.target.value }))} placeholder={DEFAULT_IDENTITY.blog_about}/>
            </Field>
          </FormGrid>
          <StickyActions
            onSave={saveIdentity}
            onReset={() => setIdentity({ ...identityBase })}
            saving={busy === 'identity'}
            dirty={identityDirty}
            savedTick={identityTick}
            saveLabel="Save identity"
          />
        </FormCard>

        <FormCard title="Automation" description="Controls whether the scheduler publishes queued topics automatically.">
          <div className="auto-blog-settings">
            <div className="switch-row">
              <div>
                <span className="switch-label">Automatic publishing</span>
                <p className="form-hint">When ON, the scheduler publishes the next queued topic after the interval below.</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={!!settings.enabled}
                aria-label="Automatic publishing"
                className={`switch${settings.enabled ? ' on' : ''}`}
                onClick={() => setSettings(current => ({ ...current, enabled: !current.enabled }))}
              >
                <span/>
              </button>
            </div>
            <Field label="Publish interval" htmlFor="blog-interval" hint="The database checks every 30 minutes and publishes when this interval has passed.">
              <Select id="blog-interval" value={String(settings.interval_hours || 24)} onChange={e => setSettings(current => ({ ...current, interval_hours: Number(e.target.value) }))}>
                {INTERVALS.map(hours => <option key={hours} value={hours}>Every {hours} hours</option>)}
              </Select>
            </Field>
            <div className="auto-blog-status">
              <div><span>Status</span><strong className={`status-pill ${settings.enabled ? 'success' : 'muted'}`}>{settings.enabled ? 'ON' : 'OFF'}</strong></div>
              <div><span>Last run</span><strong>{relativeTime(settings.last_run_at)}</strong></div>
              <div><span>Next run</span><strong>{nextRun || 'Paused'}</strong></div>
            </div>
            <p className="settings-note">Auto posts are published with <code>noindex</code> by default so they stay on the site but do not appear in Google.</p>
            <div className="auto-blog-save-row">
              <button type="button" onClick={saveSettings} className="button primary" disabled={!!busy || !settingsDirty}>
                {busy === 'settings' ? 'Saving...' : 'Save automation'}
              </button>
              {settingsDirty && <span className="form-unsaved">You have unsaved changes</span>}
              {!settingsDirty && settingsTick > 0 && <span className="form-saved"><span aria-hidden="true">✓</span> Saved</span>}
            </div>
          </div>
        </FormCard>
      </div>

      <FormCard title="Topic queue" description={`${counts.queued} queued · ${counts.published} published · ${counts.failed} failed`}>
        <form onSubmit={addTopic} className="auto-topic-add">
          <Input value={newTopic} onChange={e => setNewTopic(e.target.value)} placeholder="Example: How beginners can use ChatGPT for social media captions" maxLength={160} aria-label="New blog topic"/>
          <button type="submit" className="button primary" disabled={!!busy || !newTopic.trim()}><Plus className="icon-16"/>Add topic</button>
        </form>
        {topics.length === 0 ? <EmptyState text="No topics queued yet. Add a topic above to get started."/> : (
          <div className="table-wrap">
            <table className="data-table auto-blog-table">
              <thead><tr><th>Topic</th><th>Status</th><th>Added</th><th>Result</th><th>Actions</th></tr></thead>
              <tbody>
                {topics.map(topic => {
                  const state = topicStatus(topic.status)
                  const post = topic.post_id ? 'Published' : topic.error || '—'
                  const linkedRun = topic.post_id ? runs.find(run => run.post_id === topic.post_id) : null
                  return (
                    <tr key={topic.id}>
                      <td><span className="table-title">{topic.topic}</span></td>
                      <td><span className={`status-pill ${state.className}`}>{state.label}</span></td>
                      <td className="cell-muted">{relativeTime(topic.created_at)}</td>
                      <td className={topic.error ? 'auto-topic-error' : 'cell-muted'}>{post}</td>
                      <td>
                        <div className="table-actions">
                          {topic.status === 'published' && linkedRun?.post_slug && SITE_URL && (
                            <a href={`${SITE_URL}/blog/${linkedRun.post_slug}`} target="_blank" rel="noopener noreferrer" className="button secondary icon-only" title="Open post" aria-label="Open published post"><ExternalLink className="icon-16"/></a>
                          )}
                          {topic.status === 'failed' && (
                            <button type="button" onClick={() => retryTopic(topic)} disabled={!!busy} className="button secondary icon-only" title="Retry" aria-label="Retry topic"><RotateCcw className="icon-16"/></button>
                          )}
                          <button type="button" onClick={() => setConfirmTopic(topic)} disabled={!!busy} className="button danger icon-only" title="Delete" aria-label="Delete topic"><Trash2 className="icon-16"/></button>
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

      <FormCard title="Recent runs" description="The last 20 automatic or manual generation attempts.">
        {runs.length === 0 ? <EmptyState text="No Auto Blog runs yet."/> : (
          <div className="table-wrap">
            <table className="data-table auto-blog-table">
              <thead><tr><th>Run</th><th>Status</th><th>Post</th><th>When</th></tr></thead>
              <tbody>
                {runs.map(run => (
                  <tr key={run.id}>
                    <td>
                      <span className="table-title">{run.post_title || run.topic || 'Untitled run'}</span>
                      {run.message && <p className={run.status === 'error' ? 'auto-run-message error' : 'auto-run-message'}>{run.message}</p>}
                    </td>
                    <td><span className={`status-pill ${run.status === 'success' ? 'success' : 'danger'}`}>{run.status === 'success' ? 'Success' : 'Error'}</span></td>
                    <td className="cell-muted">{run.post_slug || '—'}</td>
                    <td className="cell-muted">{relativeTime(run.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </FormCard>

      {confirmTopic && (
        <Confirm
          text={`Remove "${confirmTopic.topic}" from the queue?`}
          onCancel={() => setConfirmTopic(null)}
          onConfirm={removeTopic}
          busy={busy === 'delete'}
        />
      )}
    </div>
  )
}
