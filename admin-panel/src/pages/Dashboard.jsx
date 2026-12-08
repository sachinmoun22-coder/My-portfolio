import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { supabase } from '../supabase'
import { useLocation, useNavigate } from 'react-router-dom'
import { Bell, Search, Sparkles } from 'lucide-react'
import { Area, AreaChart, ResponsiveContainer, Tooltip } from 'recharts'
import AutoBlog from './AutoBlog'
import Blog from './Blog'
import Messages from './Messages'
import Projects from './Projects'
import Services from './Services'
import Settings from './Settings'

const BlogEditor = lazy(() => import('./BlogEditor'))
import { EmptyState, ErrorBanner, Spinner, Toasts, Icon } from '../components/ui'
import { FormCard, Field, Input, Textarea, FormGrid, StickyActions } from '../components/Form'

const tabs = [
  { id: 'dashboard', label: 'Dashboard', icon: 'dashboard' },
  { id: 'hero', label: 'Hero', icon: 'projects' },
  { id: 'about', label: 'About & FAQ', icon: 'services' },
  { id: 'services', label: 'Services', icon: 'services' },
  { id: 'projects', label: 'Projects', icon: 'projects' },
  { id: 'experience', label: 'Experience', icon: 'services' },
  { id: 'education', label: 'Education', icon: 'services' },
  { id: 'tools', label: 'Tech Stack', icon: 'services' },
  { id: 'contact', label: 'Contact', icon: 'messages' },
  { id: 'messages', label: 'Messages', icon: 'messages' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
  { id: 'blog', label: 'Posts', icon: 'newspaper' },
  { id: 'auto-blog', label: 'Auto Blog', icon: 'newspaper' }
]

const navSections = [
  { label: 'MAIN', items: [tabs[0]] },
  { label: 'CONTENT', items: [tabs[4], tabs[3]] },
  { label: 'PAGES', items: [tabs[1], tabs[2], tabs[5], tabs[6], tabs[7], tabs[8]] },
  { label: 'INBOX', items: [tabs[9]] },
  { label: 'BLOG', items: [tabs[11], tabs[12]] },
  { label: 'SITE', items: [tabs[10]] }
]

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
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(new Date(value))
}

function Sparkline({ data = [], color = '#7c5cff' }) {
  const points = useMemo(() => {
    if (!data.length) return ''
    const w = 120, h = 34
    const max = Math.max(...data, 1)
    return data.map((v, i) => {
      const x = (i / Math.max(data.length - 1, 1)) * w
      const y = h - (v / max) * (h - 4) - 2
      return `${x},${y}`
    }).join(' ')
  }, [data])
  if (!data.length) return <div className="spark-empty">No data</div>
  return (
    <svg viewBox="0 0 120 34" width="120" height="34" aria-hidden="true" className="sparkline">
      <polyline fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" points={points} />
    </svg>
  )
}

function Gauge({ percent = 0 }) {
  const p = Math.max(0, Math.min(100, Number(percent) || 0))
  const angle = Math.PI - (p / 100) * Math.PI
  const cx = 100, cy = 100, r = 72
  const needleX = cx + r * Math.cos(angle)
  const needleY = cy - r * Math.sin(angle)
  const label = p >= 80 ? 'All caught up' : p >= 50 ? 'Good' : 'Needs attention'
  return (
    <div className="gauge-wrap">
      <svg viewBox="0 0 200 120" className="gauge-svg" aria-hidden="true">
        <defs>
          <linearGradient id="gaugeGrad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#ef4444" />
            <stop offset="55%" stopColor="#f59e0b" />
            <stop offset="100%" stopColor="#22c55e" />
          </linearGradient>
        </defs>
        <path d="M20 100 A80 80 0 0 1 180 100" fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="14" strokeLinecap="round" />
        <path d="M20 100 A80 80 0 0 1 180 100" fill="none" stroke="url(#gaugeGrad)" strokeWidth="14" strokeLinecap="round" strokeDasharray={`${(p/100)*251} 251`} />
        <circle cx={cx} cy={cy} r="8" fill="#f3f4f8" />
        <line x1={cx} y1={cy} x2={needleX} y2={needleY} stroke="#f3f4f8" strokeWidth="4" strokeLinecap="round" />
      </svg>
      <div className="gauge-text">
        <div className="gauge-value">{p}%</div>
        <div className="gauge-status">{label}</div>
      </div>
    </div>
  )
}

function monthKeys() {
  return Array.from({ length: 12 }, (_, i) => {
    const date = new Date()
    date.setDate(1)
    date.setMonth(date.getMonth() - (11 - i))
    return { key: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`, label: date.toLocaleString('en-US', { month: 'short' }) }
  })
}

function NavItems({ tab, go, unread, closeDrawer }) {
  return navSections.map(section => (
    <div className="sidebar-group" key={section.label}>
      <p className="sidebar-group-title">{section.label}</p>
      {section.items.map(item => (
        <button key={item.id} onClick={() => { go(item.id); closeDrawer?.() }} className={`nav-item ${tab === item.id ? 'active' : ''}`}>
          <Icon name={item.icon} className="icon-18 nav-item-icon"/>
          <span className="nav-label">{item.label}</span>
          {item.id === 'messages' && unread > 0 && <span className="nav-badge">{unread}</span>}
        </button>
      ))}
    </div>
  ))
}

export default function Dashboard({ user }) {
  const nav = useNavigate()
  const location = useLocation()
  const pathTab = () => {
    const value = location.pathname.replace(/^\/admin\/?/, '').split('/')[0]
    return tabs.some(t => t.id === value) ? value : 'dashboard'
  }
  const tab = pathTab()
  const blogMatch = location.pathname.match(/^\/admin\/blog\/(new|[^/]+)\/?$/)
  const isBlogEditor = !!blogMatch
  const blogEditorId = blogMatch ? (blogMatch[1] === 'new' ? null : blogMatch[1]) : null
  const [counts, setCounts] = useState({ messages: 0, unread: 0, week: 0, projects: 0, visible: 0, services: 0, blogs: 0, blogPublished: 0, blogDrafts: 0 })
  const [projectsList, setProjectsList] = useState([])
  const [blogPosts, setBlogPosts] = useState([])
  const [monthly, setMonthly] = useState([])
  const [activity, setActivity] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [toasts, setToasts] = useState([])
  const [collapsed, setCollapsed] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)

  const notify = (message, type = 'success') => {
    const id = `${Date.now()}-${Math.random()}`
    setToasts(current => [...current, { id, message, type }])
    setTimeout(() => setToasts(current => current.filter(t => t.id !== id)), 3500)
  }

  const go = next => nav(next === 'dashboard' ? '/admin' : `/admin/${next}`)

  const load = async () => {
    setError('')
    try {
      const [m, p, s, b] = await Promise.all([
        supabase.from('messages').select('id,name,email,message,is_read,created_at').order('created_at', { ascending: false }),
        supabase.from('projects').select('id,title,category,visible,created_at,sort_order').order('created_at', { ascending: false }),
        supabase.from('services').select('id'),
        supabase.from('blog_posts').select('id,title,slug,status,published_at,created_at,updated_at,reading_time').order('created_at', { ascending: false })
      ])
      const failed = [m, p, s, b].find(result => result.error)
      if (failed) throw failed.error
      const messages = m.data || []
      const projects = p.data || []
      const services = s.data || []
      const posts = b.data || []
      const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000
      const months = monthKeys()
      setCounts({
        messages: messages.length,
        unread: messages.filter(row => !row.is_read).length,
        week: messages.filter(row => row.created_at && new Date(row.created_at).getTime() >= weekAgo).length,
        projects: projects.length,
        visible: projects.filter(row => row.visible !== false).length,
        services: services.length,
        blogs: posts.length,
        blogPublished: posts.filter(row => row.status === 'published').length,
        blogDrafts: posts.filter(row => row.status !== 'published').length
      })
      setProjectsList(projects.slice(0, 6))
      setBlogPosts(posts.slice(0, 3))
      setMonthly(months.map(month => ({ ...month, messages: messages.filter(row => row.created_at && row.created_at.slice(0, 7) === month.key).length })))
      setActivity([
        ...messages.slice(0, 6).map(row => ({ id: `message-${row.id}`, icon: 'messages', title: `New message from ${row.name || 'Anonymous'}`, detail: row.email || 'Portfolio enquiry', date: row.created_at })),
        ...projects.slice(0, 6).map(row => ({ id: `project-${row.id}`, icon: 'projects', title: `${row.visible === false ? 'Draft project' : 'Project published'}: ${row.title || 'Untitled'}`, detail: row.category || 'Portfolio project', date: row.created_at }))
      ].sort((a, b) => new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime()).slice(0, 6))
    } catch (err) {
      console.error('Dashboard load failed:', err)
      setError(err.message || 'Could not load dashboard data.')
      setCounts({ messages: 0, unread: 0, week: 0, projects: 0, visible: 0, services: 0, blogs: 0, blogPublished: 0, blogDrafts: 0 })
      setProjectsList([])
      setBlogPosts([])
      setMonthly([])
      setActivity([])
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape') setMenuOpen(false) }
    const onResize = () => { if (window.innerWidth >= 1024) setMenuOpen(false) }
    window.addEventListener('keydown', onKey)
    window.addEventListener('resize', onResize)
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('resize', onResize) }
  }, [])

  const logout = async () => {
    const { error } = await supabase.auth.signOut()
    if (error) { console.error('Logout failed:', error); notify(error.message, 'error') }
    else nav('/admin/login')
  }

  const toggleSidebar = () => {
    if (window.innerWidth < 1024) setMenuOpen(true)
    else setCollapsed(current => !current)
  }

  const siteUrl = import.meta.env.VITE_SITE_URL || ''
  const [search, setSearch] = useState('')

  const sparkMessages = useMemo(() => monthly.map(m => m.messages || 0), [monthly])
  const inboxHealth = counts.messages > 0 ? Math.round((counts.messages - counts.unread) / counts.messages * 100) : 0
  const trendText = `+${counts.week} this week`

  const filteredProjects = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return projectsList
    return projectsList.filter(p => [p.title, p.category].some(v => (v || '').toLowerCase().includes(q)))
  }, [projectsList, search])

  const lastMessage = useMemo(() => activity.find(a => a.icon === 'messages') || activity[0] || null, [activity])

  return (
    <div className="admin-shell">
      {menuOpen && <div className="sidebar-backdrop" onClick={() => setMenuOpen(false)}/>}
      <aside className={`admin-sidebar ${collapsed ? 'collapsed' : ''} ${menuOpen ? 'open' : ''}`}>
        <div className="sidebar-brand">
          <span className="sidebar-logo">S</span>
          <span className="sidebar-brand-text"><strong>Sachin Moun</strong><small>Admin panel</small></span>
        </div>
        <nav className="sidebar-nav"><NavItems tab={tab} go={go} unread={counts.unread} closeDrawer={() => setMenuOpen(false)}/></nav>
        {siteUrl && (<div className="sidebar-promo"><p>View live portfolio</p><a href={siteUrl} target="_blank" rel="noopener noreferrer">Open site</a></div>)}
        <div className="sidebar-footer">
          <span className="sidebar-email" title={user.email}>{user.email}</span>
          <button onClick={logout} className="logout-button"><Icon name="logout" className="icon-18"/><span>Logout</span></button>
        </div>
      </aside>

      <div className={`admin-main ${collapsed ? 'collapsed' : ''}`}>
        <header className="admin-topbar">
          <div className="topbar-left">
            <button onClick={toggleSidebar} aria-label="Toggle sidebar" className="icon-button"><Icon name="menu" className="icon-20"/></button>
            <div className="topbar-heading"><h2>Welcome back, Sachin Moun</h2><p>Here is what is happening on your portfolio.</p></div>
          </div>
          <div className="topbar-actions">
            <div className="topbar-search">
              <Search className="icon-18"/>
              <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search projects..." className="topbar-search-input" />
            </div>
            <button onClick={() => go('messages')} aria-label="Notifications" className="icon-button notification-button"><Bell className="icon-18"/>{counts.unread > 0 && <span className="notification-dot"/>}</button>
            <div className="avatar" title={user.email}>{user.email?.[0]?.toUpperCase() || 'A'}</div>
          </div>
        </header>

        <main className="admin-content">
          <ErrorBanner message={error}/>
          {isBlogEditor && (
            <Suspense fallback={<Spinner label="Loading editor..."/>}>
              <BlogEditor key={blogEditorId || 'new'} id={blogEditorId} notify={notify}/>
            </Suspense>
          )}
          {!isBlogEditor && tab === 'blog' && <Blog notify={notify}/>}
          {tab === 'auto-blog' && <AutoBlog notify={notify}/>}
          {tab === 'dashboard' && (
            <div className="dash-grid">
              <div className="dash-col-left">
                <div className="card">
                  <div className="card-header"><div><h3 className="card-title">Latest Messages</h3><p className="card-subtitle">From your portfolio contact form</p></div><button onClick={() => go('messages')} className="link-button">View all →</button></div>
                  <div className="latest-messages">
                    {loading ? <Spinner label="Loading..."/> : activity.filter(a => a.icon === 'messages').slice(0,5).length === 0 ? <div className="card-body"><EmptyState text="No messages yet."/></div> : activity.filter(a => a.icon === 'messages').slice(0,5).map(item => (
                      <button key={item.id} onClick={() => go('messages')} className="latest-msg-row">
                        <span className="latest-msg-avatar">{(item.title || 'A').replace('New message from ', '').charAt(0).toUpperCase()}</span>
                        <span className="latest-msg-copy"><strong>{item.title.replace('New message from ', '')}</strong><span>{item.detail}</span></span>
                        <span className="latest-msg-meta"><span className="latest-msg-time">{relativeTime(item.date)}</span><span className="unread-dot"/></span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <div className="dash-col-mid">
                <div className="card">
                  <div className="card-header"><div><h3 className="card-title">Inbox Overview</h3><p className="card-subtitle">{trendText}</p></div></div>
                  <div className="inbox-overview">
                    <div className="inbox-big">{loading ? '—' : counts.messages}<span>Total messages</span></div>
                    <div className="chart-wrap small">
                      {loading ? <Spinner label="Loading chart..."/> : (
                        <ResponsiveContainer width="100%" height="100%">
                          <AreaChart data={monthly} margin={{ top: 6, right: 8, left: -20, bottom: 0 }}>
                            <defs><linearGradient id="inboxFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#7c5cff" stopOpacity={0.45}/><stop offset="100%" stopColor="#4f8cff" stopOpacity={0.02}/></linearGradient></defs>
                            <Tooltip contentStyle={{ background:'#151926', border:'1px solid rgba(255,255,255,0.08)', borderRadius:10, fontSize:12, color:'#f3f4f8' }} />
                            <Area dataKey="messages" dot={false} fill="url(#inboxFill)" stroke="#7c5cff" strokeWidth={2.5} type="monotone"/>
                          </AreaChart>
                        </ResponsiveContainer>
                      )}
                    </div>
                  </div>
                </div>
              </div>
              <div className="dash-col-right">
                <div className="card">
                  <div className="card-header"><div><h3 className="card-title">Inbox Health</h3><p className="card-subtitle">Read rate</p></div></div>
                  {loading ? <Spinner label="Loading..."/> : <Gauge percent={inboxHealth}/>}
                </div>
              </div>
              <div className="dash-stats-row">
                {[
                  { label: 'Total Messages', value: counts.messages, sub: `${counts.week} this week`, spark: sparkMessages, color: '#7c5cff' },
                  { label: 'Unread', value: counts.unread, sub: 'Needs attention', spark: sparkMessages, color: '#ef4444' },
                  { label: 'Projects', value: counts.projects, sub: `${counts.visible} visible`, spark: [], color: '#22c55e' },
                  { label: 'Services', value: counts.services, sub: 'Listed', spark: [], color: '#4f8cff' },
                  { label: 'Blog Posts', value: counts.blogPublished, sub: `${counts.blogDrafts} drafts`, spark: [], color: '#a855f7' }
                ].map(s => (
                  <div className="card stat-mini" key={s.label}>
                    <div className="stat-mini-top"><span>{s.label}</span></div>
                    <div className="stat-mini-val">{loading ? '—' : s.value}</div>
                    <div className="stat-mini-sub">{s.sub}</div>
                    <div className="stat-mini-spark"><Sparkline data={s.spark} color={s.color}/></div>
                  </div>
                ))}
              </div>
              <div className="dash-projects">
                <div className="card">
                  <div className="card-header"><div><h3 className="card-title">Projects</h3><p className="card-subtitle">Recent portfolio work</p></div><button onClick={() => go('projects')} className="link-button">View all →</button></div>
                  {loading ? <Spinner label="Loading..."/> : projectsList.length === 0 ? <div className="card-body"><EmptyState text="No projects yet."/></div> : (
                    <div className="table-wrap">
                      <table className="data-table">
                        <thead><tr><th>Project</th><th>Category</th><th>Tech</th><th>Status</th></tr></thead>
                        <tbody>
                          {(search ? filteredProjects : projectsList).map(row => (
                            <tr key={row.id}>
                              <td><span className="table-title">{row.title || 'Untitled'}</span></td>
                              <td>{row.category || 'Other'}</td>
                              <td className="cell-muted">{row.tech_stack || '—'}</td>
                              <td><span className={`status-pill ${row.visible === false ? 'hidden' : 'visible'}`}>{row.visible === false ? 'Hidden' : 'Visible'}</span></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
              <div className="dash-summary">
                <div className="card summary-card">
                  <div className="summary-head"><Sparkles className="icon-18" style={{color:'#b4a7ff'}}/><h3 className="card-title">Quick Summary</h3></div>
                  <p className="summary-text">
                    You received {counts.messages} message{counts.messages === 1 ? '' : 's'} total ({counts.unread} unread, {counts.week} this week). {counts.visible} of {counts.projects} project{counts.projects === 1 ? '' : 's'} are live. {counts.services} service{counts.services === 1 ? '' : 's'} listed.
                    {lastMessage ? ` Latest message from ${String(lastMessage.title || '').replace('New message from ', '') || 'someone'}.` : ' No messages yet.'}
                  </p>
                  <div className="summary-actions">
                    <button onClick={() => go('messages')} className="button secondary">Open Messages</button>
                    <button onClick={() => go('projects')} className="button primary">Add Project</button>
                  </div>
                </div>
                <div className="card">
                  <div className="card-header"><div><h3 className="card-title">Latest posts</h3><p className="card-subtitle">Your most recent blog posts</p></div><button onClick={() => go('blog')} className="link-button">View all →</button></div>
                  {loading ? <Spinner label="Loading..."/> : blogPosts.length === 0 ? <div className="card-body"><EmptyState text="No blog posts yet."/></div> : (
                    <div className="post-mini">
                      {blogPosts.map(post => {
                        const scheduled = post.status === 'published' && post.published_at && new Date(post.published_at).getTime() > Date.now()
                        const status = post.status === 'published' ? (scheduled ? 'scheduled' : 'published') : 'draft'
                        return (
                          <button key={post.id} onClick={() => nav(`/admin/blog/${post.id}`)} className="post-mini-row">
                            <span className={`status-pill ${status}`}>{status === 'scheduled' ? 'Scheduled' : status === 'published' ? 'Published' : 'Draft'}</span>
                            <span className="post-mini-title">{post.title || 'Untitled'}</span>
                            <span className="post-mini-date">{relativeTime(post.updated_at || post.created_at)}</span>
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
          {tab === 'projects' && <Projects notify={notify} onChange={load}/>}
          {tab === 'services' && <Services notify={notify} onChange={load}/>}
          {tab === 'messages' && <Messages notify={notify} onChange={load}/>}
          {tab === 'hero' && <PageContentEditor tab={tab} notify={notify} pageKey="hero" title="Hero Section" desc="Shown on top of your portfolio homepage." />}
          {tab === 'about' && <PageContentEditor tab={tab} notify={notify} pageKey="about" title="About Section" desc="Main about text. Use blank lines to split paragraphs." />}
          {tab === 'experience' && <PageContentEditor tab={tab} notify={notify} pageKey="experience" title="Experience" desc="Fill these fields; if empty, existing site text stays." />}
          {tab === 'education' && <PageContentEditor tab={tab} notify={notify} pageKey="education" title="Education" desc="Fill these fields; if empty, existing site text stays." />}
          {tab === 'tools' && <PageContentEditor tab={tab} notify={notify} pageKey="tools" title="Tech Stack / Tools" desc="Comma-separated list, e.g. ChatGPT, Claude, Canva" />}
          {tab === 'contact' && <PageContentEditor tab={tab} notify={notify} pageKey="contact" title="Contact" desc="Email, phone and social links shown in Contact section." />}
          {tab === 'settings' && <Settings user={user} notify={notify}/>}
        </main>
      </div>
      <Toasts items={toasts}/>
    </div>
  )
}

function PageContentEditor({ tab, notify, pageKey, title, desc }) {
  const keyMap = {
    hero: ['hero_name', 'hero_title', 'hero_sub'],
    about: ['about_title', 'about_body'],
    experience: ['exp_1_title', 'exp_1_meta', 'exp_1_desc', 'exp_2_title', 'exp_2_meta', 'exp_2_desc', 'exp_3_title', 'exp_3_meta', 'exp_3_desc'],
    education: ['edu_1_title', 'edu_1_meta', 'edu_1_desc', 'edu_2_title', 'edu_2_meta', 'edu_2_desc'],
    tools: ['tools_list'],
    contact: ['contact_email', 'contact_phone', 'contact_linkedin', 'contact_instagram', 'contact_whatsapp']
  }
  const keys = keyMap[pageKey] || []
  const [content, setContent] = useState({})
  const [baseline, setBaseline] = useState({})
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [savedTick, setSavedTick] = useState(0)
  const [error, setError] = useState('')

  const load = async () => {
    setLoading(true)
    try {
      const { data, error: e } = await supabase.from('site_content').select('key,value')
      if (e) throw e
      const map = Object.fromEntries((data || []).map(row => [row.key, row.value || '']))
      setContent(map)
      setBaseline(map)
      setError('')
    } catch (err) {
      setError(err.message || 'Could not load content.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [tab])

  const setVal = (key, value) => setContent(current => ({ ...current, [key]: value }))
  const dirty = useMemo(() => keys.some(k => (content[k] || '') !== (baseline[k] || '')), [keys, content, baseline])

  const save = async () => {
    setBusy(true)
    try {
      const payload = keys.map(key => ({ key, value: content[key] || '' }))
      const { error: e } = await supabase.from('site_content').upsert(payload)
      if (e) throw e
      setBaseline({ ...content })
      setSavedTick(t => t + 1)
      notify('Saved')
      setError('')
    } catch (err) {
      notify(err.message || 'Could not save', 'error')
      setError(err.message || 'Could not save')
    } finally {
      setBusy(false)
    }
  }

  const reset = () => setContent({ ...baseline })
  const labelFor = key => ({
    hero_name: 'Name', hero_title: 'Title / Tagline', hero_sub: 'Subtitle / Description',
    about_title: 'About Heading', about_body: 'About Text',
    exp_1_title: 'Experience 1 - Title', exp_1_meta: 'Experience 1 - Year / Meta', exp_1_desc: 'Experience 1 - Description',
    exp_2_title: 'Experience 2 - Title', exp_2_meta: 'Experience 2 - Year / Meta', exp_2_desc: 'Experience 2 - Description',
    exp_3_title: 'Experience 3 - Title', exp_3_meta: 'Experience 3 - Year / Meta', exp_3_desc: 'Experience 3 - Description',
    edu_1_title: 'Education 1 - Title', edu_1_meta: 'Education 1 - Year / Meta', edu_1_desc: 'Education 1 - Description',
    edu_2_title: 'Education 2 - Title', edu_2_meta: 'Education 2 - Year / Meta', edu_2_desc: 'Education 2 - Description',
    tools_list: 'Tools (comma separated)',
    contact_email: 'Email', contact_phone: 'Phone', contact_linkedin: 'LinkedIn URL', contact_instagram: 'Instagram URL', contact_whatsapp: 'WhatsApp Number (with country code)'
  }[key] || key)
  const isLong = key => key.includes('desc') || key.includes('body') || key === 'hero_sub' || key === 'tools_list'

  if (loading) return <Spinner label="Loading..." />
  return (
    <div className="page-editor-wrap">
      <div className="page-editor-head">
        <p className="page-eyebrow">Page editor</p>
        <h2>{title}</h2>
        <p>{desc}</p>
      </div>
      <ErrorBanner message={error} />
      <FormCard title={title} description={desc}>
        <FormGrid>
          {keys.map(key => (
            <Field key={key} label={labelFor(key)} htmlFor={`field-${key}`} span2={isLong(key)}>
              {isLong(key) ? (
                <Textarea id={`field-${key}`} rows={key === 'about_body' ? 6 : 3} value={content[key] || ''} onChange={e => setVal(key, e.target.value)} placeholder="Enter value..." />
              ) : (
                <Input id={`field-${key}`} value={content[key] || ''} onChange={e => setVal(key, e.target.value)} placeholder="Enter value..." />
              )}
            </Field>
          ))}
        </FormGrid>
        <StickyActions onSave={save} onReset={reset} saving={busy} dirty={dirty} savedTick={savedTick} saveLabel="Save changes" />
      </FormCard>
    </div>
  )
}
