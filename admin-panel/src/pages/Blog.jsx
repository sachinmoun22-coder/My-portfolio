import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Copy, ExternalLink } from 'lucide-react'
import { supabase } from '../supabase'
import { Confirm, EmptyState, ErrorBanner, Icon, inputClass, Spinner } from '../components/ui'
import { buildSeoChecks, seoScoreOf } from '../lib/blogRules'

const SITE_URL = (import.meta.env.VITE_SITE_URL || '').replace(/\/+$/, '')

function isLive(row) {
  if (row.status !== 'published' && row.status !== 'scheduled') return false
  return !row.published_at || new Date(row.published_at).getTime() <= Date.now()
}

function statusOf(row) {
  if (row.status === 'published' || row.status === 'scheduled') {
    return isLive(row) ? { key: 'published', label: 'Published' } : { key: 'scheduled', label: 'Scheduled' }
  }
  return { key: 'draft', label: 'Draft' }
}

function formatDate(value) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(date)
}

function copySlug(slug) {
  const base = (slug || 'post').trim() || 'post'
  return `${base}-copy-${Date.now().toString(36)}`
}

function displayTitle(value) {
  const text = String(value || '').replace(/\s+/g, ' ').trim()
  if (!text) return ''
  const hyphens = (text.match(/-/g) || []).length
  if (/\s/.test(text) || hyphens < 2) return text
  const acronyms = { ai: 'AI', seo: 'SEO', ppc: 'PPC', smm: 'SMM', sem: 'SEM', api: 'API', roi: 'ROI', cro: 'CRO', ctr: 'CTR', saas: 'SaaS' }
  return text
    .split('-')
    .filter(Boolean)
    .map(word => acronyms[word.toLowerCase()] || word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
}

export default function Blog({ notify }) {
  const nav = useNavigate()
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [tab, setTab] = useState('All')
  const [confirmId, setConfirmId] = useState(null)
  const [busy, setBusy] = useState(false)

  const load = async () => {
    try {
      const { data, error: e } = await supabase.from('blog_posts').select('*').order('created_at', { ascending: false })
      if (e) throw e
      setRows(data || [])
      setError('')
    } catch (err) {
      console.error('Blog load failed:', err)
      setError(err.message || 'Could not load blog posts.')
      setRows([])
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  const duplicate = async row => {
    setBusy(true)
    try {
      const payload = {
        title: `${displayTitle(row.title) || 'Untitled'} (Copy)`,
        slug: copySlug(row.slug),
        excerpt: row.excerpt || null,
        content: row.content || '',
        content_html: row.content_html || null,
        cover_image_url: row.cover_image_url || null,
        cover_alt: row.cover_alt || null,
        category: row.category || null,
        tags: row.tags || [],
        status: 'draft',
        published_at: null,
        seo_title: row.seo_title || null,
        seo_description: row.seo_description || null,
        faq: Array.isArray(row.faq) ? row.faq : [],
        author: row.author || 'Sachin Moun',
        reading_time: row.reading_time || 1,
        focus_keyword: row.focus_keyword || null,
        experience_notes: row.experience_notes || null,
        target_reader: row.target_reader || null,
        language: row.language || 'English',
        outline: Array.isArray(row.outline) ? row.outline : [],
        facts: Array.isArray(row.facts) ? row.facts.map(item => ({ text: item?.text || '', checked: false })) : [],
        facts_checked: false,
        checklist: {},
        internal_links: Array.isArray(row.internal_links) ? row.internal_links : [],
        noindex: false
      }
      const { error: e } = await supabase.from('blog_posts').insert(payload)
      if (e) throw e
      notify?.('Draft copy created')
      setError('')
      await load()
    } catch (err) {
      console.error('Duplicate failed:', err)
      notify?.(err.message || 'Could not duplicate post', 'error')
      setError(err.message || 'Could not duplicate post')
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    const id = confirmId
    setConfirmId(null)
    setBusy(true)
    try {
      const { error: e } = await supabase.from('blog_posts').delete().eq('id', id)
      if (e) throw e
      notify?.('Post deleted')
      setError('')
      await load()
    } catch (err) {
      console.error('Delete failed:', err)
      notify?.(err.message || 'Could not delete post', 'error')
      setError(err.message || 'Could not delete post')
    } finally {
      setBusy(false)
    }
  }

  const publishedSlugs = useMemo(
    () => rows.filter(isLive).map(row => row.slug).filter(Boolean),
    [rows]
  )

  const counts = useMemo(() => {
    const published = rows.filter(row => statusOf(row).key === 'published').length
    const scheduled = rows.filter(row => statusOf(row).key === 'scheduled').length
    const drafts = rows.filter(row => statusOf(row).key === 'draft').length
    return { published, scheduled, drafts }
  }, [rows])

  const scoreOf = useMemo(() => {
    const map = new Map()
    rows.forEach(row => {
      const checks = buildSeoChecks(row, { slugUnique: true, publishedSlugs })
      map.set(row.id, seoScoreOf(checks))
    })
    return map
  }, [rows, publishedSlugs])

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase()
    return rows.filter(row => {
      const key = statusOf(row).key
      const matchesTab = tab === 'All' || (tab === 'Published' ? key === 'published' : tab === 'Scheduled' ? key === 'scheduled' : key === 'draft')
      const matchesQuery = !q || [row.title, displayTitle(row.title), row.category].some(value => (value || '').toLowerCase().includes(q))
      return matchesTab && matchesQuery
    })
  }, [rows, search, tab])

  const openEdit = row => nav(`/admin/blog/${row.id}`)

  const actions = row => {
    const st = statusOf(row)
    const live = st.key === 'published' && SITE_URL
    return (
      <div className="table-actions">
        {live && <a href={`${SITE_URL}/blog/${row.slug}`} target="_blank" rel="noopener noreferrer" className="button secondary icon-only" aria-label={`View ${displayTitle(row.title)} live`} title="View live"><ExternalLink className="icon-16"/></a>}
        <button onClick={() => openEdit(row)} className="button secondary icon-only" aria-label={`Edit ${displayTitle(row.title)}`} title="Edit"><Icon name="edit" className="icon-16"/></button>
        <button onClick={() => duplicate(row)} disabled={busy} className="button secondary icon-only" aria-label={`Duplicate ${displayTitle(row.title)}`} title="Duplicate"><Copy className="icon-16"/></button>
        <button onClick={() => setConfirmId(row.id)} disabled={busy} className="button danger icon-only" aria-label={`Delete ${displayTitle(row.title)}`} title="Delete"><Icon name="trash" className="icon-16"/></button>
      </div>
    )
  }

  return (
    <div>
      <div className="page-header">
        <div className="page-heading">
          <p className="eyebrow">Content</p>
          <h2>Blog Posts</h2>
          <p>{counts.published} published, {counts.scheduled} scheduled, {counts.drafts} drafts</p>
        </div>
        <button onClick={() => nav('/admin/blog/new')} className="button primary"><Icon name="plus" className="icon-18"/>New post</button>
      </div>

      <ErrorBanner message={error}/>

      <div className="toolbar">
        <div className="tabs" role="tablist" aria-label="Filter blog posts">
          {['All', 'Published', 'Scheduled', 'Draft'].map(item => (
            <button key={item} type="button" role="tab" aria-selected={tab === item} onClick={() => setTab(item)} className={`tab ${tab === item ? 'active' : ''}`}>{item}</button>
          ))}
        </div>
        <div className="search-box">
          <Icon name="search" className="icon-18"/>
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search by title or category..." className={inputClass} aria-label="Search blog posts"/>
        </div>
      </div>

      {loading ? <Spinner label="Loading posts..."/> : rows.length === 0 ? <EmptyState text="No blog posts yet. Create your first one."/> : visible.length === 0 ? <EmptyState text="No matching posts."/> : (
        <>
          <div className="card table-wrap blog-table-wrap">
            <table className="data-table blog-data-table">
              <thead><tr><th>Post</th><th>Category</th><th>Status</th><th>SEO</th><th>Date</th><th>Reading</th><th>Actions</th></tr></thead>
              <tbody>
                {visible.map(row => {
                  const st = statusOf(row)
                  const score = scoreOf.get(row.id) || 0
                  return (
                    <tr key={row.id}>
                      <td>
                        <div className="project-cell">
                          {row.cover_image_url ? <img src={row.cover_image_url} alt={row.cover_alt || ''} className="thumb"/> : <span className="thumb thumb-placeholder"><Icon name="image" className="icon-20"/></span>}
                          <div className="blog-title-cell">
                            <span className="table-title">{displayTitle(row.title) || 'Untitled'}</span>
                            <span className="blog-slug">/blog/{row.slug}</span>
                            <div className="blog-badge-row">
                              {row.publish_target && row.publish_target !== 'portfolio' && <span className={`status-pill ${row.publish_target === 'blogger' ? 'info' : 'muted'} blog-flags`}>{row.publish_target === 'both' ? 'Both' : 'Blogger only'}</span>}
                              {row.noindex && <span className="status-pill warning blog-flags">Hidden from Google</span>}
                              {row.blogger_post_id && <span className={`status-pill ${row.blogger_is_live ? 'published' : 'scheduled'} blog-flags`}>Blogger {row.blogger_is_live ? 'Live' : 'Draft'}</span>}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td>{row.category ? <span className="tag">{row.category}</span> : <span className="cell-muted">—</span>}</td>
                      <td><span className={`status-pill ${st.key}`}>{st.label}</span></td>
                      <td><span className={`status-pill seo-score-pill ${score === 15 ? 'success' : score >= 10 ? 'warning' : 'danger'}`}>SEO {score}/15</span></td>
                      <td className="cell-muted">{formatDate(row.published_at || row.created_at)}</td>
                      <td className="cell-muted">{row.reading_time || 1} min</td>
                      <td>{actions(row)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          <div className="blog-cards">
            {visible.map(row => {
              const st = statusOf(row)
              const score = scoreOf.get(row.id) || 0
              return (
                <article key={row.id} className="card blog-card">
                  {row.cover_image_url ? <img src={row.cover_image_url} alt={row.cover_alt || ''} className="blog-card-cover"/> : <div className="blog-card-cover blog-card-cover-empty"><Icon name="image" className="icon-24"/></div>}
                  <div className="blog-card-body">
                    <div className="blog-card-top">
                      <span className={`status-pill ${st.key}`}>{st.label}</span>
                      <span className="cell-muted">{formatDate(row.published_at || row.created_at)}</span>
                    </div>
                    <h3 className="blog-card-title">{displayTitle(row.title) || 'Untitled'}</h3>
                    <p className="blog-slug">/blog/{row.slug}</p>
                    <div className="blog-card-badges">
                      <span className={`status-pill seo-score-pill ${score === 15 ? 'success' : score >= 10 ? 'warning' : 'danger'}`}>SEO {score}/15</span>
                      {row.publish_target && row.publish_target !== 'portfolio' && <span className={`status-pill ${row.publish_target === 'blogger' ? 'info' : 'muted'}`}>{row.publish_target === 'both' ? 'Both' : 'Blogger only'}</span>}
                      {row.noindex && <span className="status-pill warning">Hidden from Google</span>}
                      {row.blogger_post_id && <span className={`status-pill ${row.blogger_is_live ? 'published' : 'scheduled'}`}>Blogger {row.blogger_is_live ? 'Live' : 'Draft'}</span>}
                    </div>
                    <div className="blog-card-meta">
                      {row.category ? <span className="tag">{row.category}</span> : <span className="cell-muted">Uncategorized</span>}
                      <span className="cell-muted">{row.reading_time || 1} min read</span>
                    </div>
                    <div className="blog-card-actions">{actions(row)}</div>
                  </div>
                </article>
              )
            })}
          </div>
        </>
      )}

      {confirmId && <Confirm text="Delete this blog post permanently?" onCancel={() => setConfirmId(null)} onConfirm={remove} busy={busy}/>}
    </div>
  )
}
