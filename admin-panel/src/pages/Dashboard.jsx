import { useEffect, useState } from 'react'
import { supabase } from '../supabase'
import { useLocation, useNavigate } from 'react-router-dom'
import { Bell } from 'lucide-react'
import { Area, AreaChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import Messages from './Messages'
import Projects from './Projects'
import Services from './Services'
import Settings from './Settings'
import { EmptyState, ErrorBanner, Field, Icon, Spinner, Toasts, inputClass } from '../components/ui'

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
  { id: 'settings', label: 'Settings', icon: 'settings' }
]

const navSections = [
  { label: 'MAIN', items: [tabs[0]] },
  { label: 'PAGES', items: [tabs[1], tabs[2], tabs[3], tabs[4], tabs[5], tabs[6], tabs[7], tabs[8]] },
  { label: 'INBOX', items: [tabs[9]] },
  { label: 'SITE', items: [tabs[10]] }
]

const chartColors = ['#22b8f0', '#10c18b', '#a78bdb', '#ff9472', '#f59e0b', '#64748b']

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
  return new Date(value).toLocaleDateString()
}

function monthKeys() {
  return Array.from({ length: 12 }, (_, i) => {
    const date = new Date()
    date.setDate(1)
    date.setMonth(date.getMonth() - (11 - i))
    return { key: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`, label: date.toLocaleString('en-US', { month: 'short' }) }
  })
}

function AccountCard({ user, logout }) {
  return (
    <div className="sidebar-footer">
      <span className="sidebar-email" title={user.email}>{user.email}</span>
      <button onClick={logout} className="logout-button"><Icon name="logout" className="icon-18"/><span>Logout</span></button>
    </div>
  )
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
    const value = location.pathname.replace(/^\/admin\/?/, '')
    return tabs.some(t => t.id === value) ? value : 'dashboard'
  }
  const tab = pathTab()
  const [counts, setCounts] = useState({ messages: 0, unread: 0, week: 0, projects: 0, visible: 0, services: 0 })
  const [projectsList, setProjectsList] = useState([])
  const [monthly, setMonthly] = useState([])
  const [categories, setCategories] = useState([])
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
      const [m, p, s] = await Promise.all([
        supabase.from('messages').select('id,name,email,message,is_read,created_at').order('created_at', { ascending: false }),
        supabase.from('projects').select('id,title,category,visible,created_at,sort_order').order('created_at', { ascending: false }),
        supabase.from('services').select('id')
      ])
      const failed = [m, p, s].find(result => result.error)
      if (failed) throw failed.error
      const messages = m.data || []
      const projects = p.data || []
      const services = s.data || []
      const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000
      const months = monthKeys()
      const categoryMap = new Map()
      projects.forEach(row => {
        const name = String(row.category || 'Other').trim() || 'Other'
        categoryMap.set(name, (categoryMap.get(name) || 0) + 1)
      })

      setCounts({
        messages: messages.length,
        unread: messages.filter(row => !row.is_read).length,
        week: messages.filter(row => row.created_at && new Date(row.created_at).getTime() >= weekAgo).length,
        projects: projects.length,
        visible: projects.filter(row => row.visible !== false).length,
        services: services.length
      })
      setProjectsList(projects.slice(0, 5))
      setMonthly(months.map(month => ({
        ...month,
        messages: messages.filter(row => row.created_at && row.created_at.slice(0, 7) === month.key).length
      })))
      setCategories([...categoryMap].map(([name, value]) => ({ name, value })))
      setActivity([
        ...messages.slice(0, 6).map(row => ({
          id: `message-${row.id}`,
          icon: 'messages',
          title: `New message from ${row.name || 'Anonymous'}`,
          detail: row.email || 'Portfolio enquiry',
          date: row.created_at
        })),
        ...projects.slice(0, 6).map(row => ({
          id: `project-${row.id}`,
          icon: 'projects',
          title: `${row.visible === false ? 'Draft project' : 'Project published'}: ${row.title || 'Untitled'}`,
          detail: row.category || 'Portfolio project',
          date: row.created_at
        }))
      ].sort((a, b) => new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime()).slice(0, 6))
    } catch (err) {
      console.error('Dashboard load failed:', err)
      setError(err.message || 'Could not load dashboard data.')
      setCounts({ messages: 0, unread: 0, week: 0, projects: 0, visible: 0, services: 0 })
      setProjectsList([])
      setMonthly([])
      setCategories([])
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
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', onResize)
    }
  }, [])

  const logout = async () => {
    const { error } = await supabase.auth.signOut()
    if (error) {
      console.error('Logout failed:', error)
      notify(error.message, 'error')
    } else {
      nav('/admin/login')
    }
  }

  const pageContentKeys = {
    hero: ['hero_name', 'hero_title', 'hero_sub'],
    about: ['about_title', 'about_body'],
    experience: ['exp_1_title', 'exp_1_meta', 'exp_1_desc', 'exp_2_title', 'exp_2_meta', 'exp_2_desc', 'exp_3_title', 'exp_3_meta', 'exp_3_desc'],
    education: ['edu_1_title', 'edu_1_meta', 'edu_1_desc', 'edu_2_title', 'edu_2_meta', 'edu_2_desc'],
    tools: ['tools_list'],
    contact: ['contact_email', 'contact_phone', 'contact_linkedin', 'contact_instagram', 'contact_whatsapp']
  }

  const pageContentMeta = {
    hero: { title: 'Hero Section', note: 'Shown on top of your portfolio homepage.' },
    about: { title: 'About Section', note: 'Main about text. Use blank lines to split paragraphs.' },
    experience: { title: 'Experience', note: 'Fill these fields; if empty, existing site text stays.' },
    education: { title: 'Education', note: 'Fill these fields; if empty, existing site text stays.' },
    tools: { title: 'Tech Stack / Tools', note: 'Comma-separated list, e.g. ChatGPT, Claude, Canva' },
    contact: { title: 'Contact', note: 'Email, phone and social links shown in Contact section.' }
  }

  const toggleSidebar = () => {
    if (window.innerWidth < 1024) setMenuOpen(true)
    else setCollapsed(current => !current)
  }

  const stats = [
    { label: 'Total Messages', value: counts.messages, sub: `${counts.week} this week`, icon: 'messages', tone: 'green' },
    { label: 'Unread', value: counts.unread, sub: 'Needs attention', icon: 'unread', tone: 'purple' },
    { label: 'Projects', value: counts.projects, sub: `${counts.visible} visible`, icon: 'projects', tone: 'blue' },
    { label: 'Services', value: counts.services, sub: 'Live on portfolio', icon: 'services', tone: 'orange' }
  ]

  return (
    <div className="admin-shell">
      {menuOpen && <div className="sidebar-backdrop" onClick={() => setMenuOpen(false)}/>}
      <aside className={`admin-sidebar ${collapsed ? 'collapsed' : ''} ${menuOpen ? 'open' : ''}`}>
        <div className="sidebar-brand">
          <span className="sidebar-logo">S</span>
          <span className="sidebar-brand-text"><strong>Sachin Moun</strong><small>Admin panel</small></span>
        </div>
        <nav className="sidebar-nav"><NavItems tab={tab} go={go} unread={counts.unread} closeDrawer={() => setMenuOpen(false)}/></nav>
        <AccountCard user={user} logout={logout}/>
      </aside>

      <div className={`admin-main ${collapsed ? 'collapsed' : ''}`}>
        <header className="admin-topbar">
          <div className="topbar-left">
            <button onClick={toggleSidebar} aria-label="Toggle sidebar" className="icon-button"><Icon name="menu" className="icon-20"/></button>
            <div className="topbar-heading"><h1>{tab}</h1><p>Admin dashboard</p></div>
          </div>
          <div className="topbar-actions">
            <button onClick={() => go('messages')} aria-label="Notifications" className="icon-button notification-button"><Bell className="icon-18"/>{counts.unread > 0 && <span className="notification-dot"/>}</button>
            <div className="avatar" title={user.email}>{user.email?.[0] || 'A'}</div>
          </div>
        </header>

        <main className="admin-content">
          {tab === 'dashboard' && (
            <div>
              <div className="page-header">
                <div className="page-heading"><p className="eyebrow">Overview</p><h2>Dashboard</h2><p>Welcome back. Here is what is happening on your portfolio.</p></div>
              </div>
              <ErrorBanner message={error}/>
              <div className="stat-grid">
                {stats.map(s => (
                  <article key={s.label} className={`stat-card ${s.tone}`}>
                    <div className="stat-top"><span className="stat-label">{s.label}</span><span className="stat-icon"><Icon name={s.icon} className="icon-20"/></span></div>
                    <p className="stat-value">{loading ? '—' : s.value}</p>
                    <span className="stat-sub">{s.sub}</span>
                  </article>
                ))}
              </div>

              <section className="dashboard-section chart-grid">
                <div className="card chart-card">
                  <div className="card-header"><div><h3 className="card-title">Messages Overview</h3><p className="card-subtitle">Enquiries received each month</p></div></div>
                  <div className="chart-wrap">
                    {loading ? <Spinner label="Loading chart..."/> : (
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={monthly} margin={{ top: 10, right: 12, left: -24, bottom: 0 }}>
                          <defs><linearGradient id="messageFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#2563eb" stopOpacity={0.3}/><stop offset="100%" stopColor="#2563eb" stopOpacity={0.02}/></linearGradient></defs>
                          <CartesianGrid stroke="#e2e8f0" strokeDasharray="3 3" vertical={false}/>
                          <XAxis axisLine={false} dataKey="label" tick={{ fill: '#94a3b8', fontSize: 11 }} tickLine={false}/>
                          <YAxis allowDecimals={false} axisLine={false} tick={{ fill: '#94a3b8', fontSize: 11 }} tickLine={false}/>
                          <Tooltip contentStyle={{ borderRadius: 10, border: '1px solid #e2e8f0', fontSize: 12 }}/>
                          <Area dataKey="messages" dot={false} fill="url(#messageFill)" stroke="#2563eb" strokeWidth={2} type="monotone"/>
                        </AreaChart>
                      </ResponsiveContainer>
                    )}
                  </div>
                </div>

                <div className="card chart-card">
                  <div className="card-header"><div><h3 className="card-title">Projects by Category</h3><p className="card-subtitle">Distribution of your work</p></div></div>
                  {loading ? <Spinner label="Loading chart..."/> : categories.length === 0 ? <div className="card-body"><EmptyState text="No projects yet."/></div> : (
                    <>
                      <div className="donut-wrap">
                        <ResponsiveContainer width="100%" height="100%">
                          <PieChart>
                            <Pie data={categories} dataKey="value" innerRadius={60} nameKey="name" outerRadius={85} paddingAngle={3} stroke="none">
                              {categories.map((entry, i) => <Cell key={entry.name} fill={chartColors[i % chartColors.length]}/>)}
                            </Pie>
                            <Tooltip contentStyle={{ borderRadius: 10, border: '1px solid #e2e8f0', fontSize: 12 }}/>
                          </PieChart>
                        </ResponsiveContainer>
                        <div className="donut-center"><strong>{counts.projects}</strong><span>Projects</span></div>
                      </div>
                      <div className="donut-legend">
                        {categories.map((entry, i) => <span className="legend-item" key={entry.name}><span className="legend-dot" style={{ background: chartColors[i % chartColors.length] }}/>{entry.name} · {entry.value}</span>)}
                      </div>
                    </>
                  )}
                </div>
              </section>

              <section className="dashboard-section lower-grid">
                <div className="card">
                  <div className="card-header"><div><h3 className="card-title">Recent Activity</h3><p className="card-subtitle">Latest messages and projects</p></div></div>
                  {loading ? <Spinner label="Loading activity..."/> : activity.length === 0 ? <div className="card-body"><EmptyState text="No activity yet."/></div> : (
                    <div className="activity-list">
                      {activity.map(item => (
                        <div className="activity-item" key={item.id}>
                          <span className="activity-icon"><Icon name={item.icon} className="icon-18"/></span>
                          <span className="activity-copy"><strong>{item.title}</strong><span>{item.detail}</span></span>
                          <span className="activity-time">{relativeTime(item.date)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="card">
                  <div className="card-header"><div><h3 className="card-title">Latest Projects</h3><p className="card-subtitle">Recently added portfolio work</p></div><button onClick={() => go('projects')} className="link-button">View all →</button></div>
                  {loading ? <Spinner label="Loading projects..."/> : projectsList.length === 0 ? <div className="card-body"><EmptyState text="No projects yet."/></div> : (
                    <div className="table-wrap">
                      <table className="data-table">
                        <thead><tr><th>Project</th><th>Category</th><th>Status</th><th>Created</th></tr></thead>
                        <tbody>
                          {projectsList.map(row => (
                            <tr key={row.id}>
                              <td><span className="table-title">{row.title || 'Untitled'}</span></td>
                              <td>{row.category || 'Other'}</td>
                              <td><span className={`status-pill ${row.visible === false ? 'draft' : 'published'}`}>{row.visible === false ? 'Draft' : 'Published'}</span></td>
                              <td>{row.created_at ? new Date(row.created_at).toLocaleDateString() : '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </section>
            </div>
          )}
          {tab === 'projects' && <Projects notify={notify} onChange={load}/>}
          {tab === 'services' && <Services notify={notify} onChange={load}/>}
          {tab === 'messages' && <Messages notify={notify} onChange={load}/>}
          {tab === 'hero' && <PageContentEditor tab={tab} notify={notify} keys={pageContentKeys.hero} meta={pageContentMeta.hero}/>}
          {tab === 'about' && <PageContentEditor tab={tab} notify={notify} keys={pageContentKeys.about} meta={pageContentMeta.about}/>}
          {tab === 'experience' && <PageContentEditor tab={tab} notify={notify} keys={pageContentKeys.experience} meta={pageContentMeta.experience}/>}
          {tab === 'education' && <PageContentEditor tab={tab} notify={notify} keys={pageContentKeys.education} meta={pageContentMeta.education}/>}
          {tab === 'tools' && <PageContentEditor tab={tab} notify={notify} keys={pageContentKeys.tools} meta={pageContentMeta.tools}/>}
          {tab === 'contact' && <PageContentEditor tab={tab} notify={notify} keys={pageContentKeys.contact} meta={pageContentMeta.contact}/>}
          {tab === 'settings' && <Settings user={user} notify={notify}/>}
        </main>
      </div>
      <Toasts items={toasts}/>
    </div>
  )
}

function PageContentEditor({ tab, notify, keys, meta }) {
  const [content, setContent] = useState({})
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const load = async () => {
    setLoading(true)
    try {
      const { data, error } = await supabase.from('site_content').select('key,value')
      if (error) throw error
      const map = Object.fromEntries((data || []).map(row => [row.key, row.value || '']))
      setContent(map)
      setError('')
    } catch (err) {
      console.error('Page content load failed:', err)
      setError(err.message || 'Could not load content.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [tab])

  const setVal = (key, value) => setContent(current => ({ ...current, [key]: value }))

  const save = async e => {
    e.preventDefault()
    setBusy(true)
    try {
      const payload = keys.map(key => ({ key, value: content[key] || '' }))
      const { error } = await supabase.from('site_content').upsert(payload)
      if (error) throw error
      notify('Saved')
      setError('')
    } catch (err) {
      console.error('Page content save failed:', err)
      notify(err.message || 'Could not save', 'error')
      setError(err.message || 'Could not save')
    } finally {
      setBusy(false)
    }
  }

  const labelFor = key => ({
    hero_name: 'Name',
    hero_title: 'Title / Tagline',
    hero_sub: 'Subtitle / Description',
    about_title: 'About Heading',
    about_body: 'About Text (use blank line for new paragraph)',
    exp_1_title: 'Experience 1 - Title',
    exp_1_meta: 'Experience 1 - Year/Meta',
    exp_1_desc: 'Experience 1 - Description',
    exp_2_title: 'Experience 2 - Title',
    exp_2_meta: 'Experience 2 - Year/Meta',
    exp_2_desc: 'Experience 2 - Description',
    exp_3_title: 'Experience 3 - Title',
    exp_3_meta: 'Experience 3 - Year/Meta',
    exp_3_desc: 'Experience 3 - Description',
    edu_1_title: 'Education 1 - Title',
    edu_1_meta: 'Education 1 - Year/Meta',
    edu_1_desc: 'Education 1 - Description',
    edu_2_title: 'Education 2 - Title',
    edu_2_meta: 'Education 2 - Year/Meta',
    edu_2_desc: 'Education 2 - Description',
    tools_list: 'Tools (comma separated)',
    contact_email: 'Contact Email',
    contact_phone: 'Contact Phone',
    contact_linkedin: 'LinkedIn URL',
    contact_instagram: 'Instagram URL',
    contact_whatsapp: 'WhatsApp Number (e.g. 918950985074)'
  }[key] || key)

  return (
    <div>
      <div className="page-header">
        <div className="page-heading"><p className="eyebrow">Page</p><h2>{meta?.title || tab}</h2><p>{meta?.note || 'Edit this section content.'}</p></div>
      </div>
      <ErrorBanner message={error}/>
      {loading ? <Spinner label="Loading..."/> : (
        <form onSubmit={save} className="card settings-card" style={{ maxWidth: 720 }}>
          <div className="form-grid">
            {keys.map(key => (
              <Field key={key} label={labelFor(key)}>
                {key.includes('body') || key.includes('desc') || key.includes('sub') ? (
                  <textarea value={content[key] || ''} onChange={e => setVal(key, e.target.value)} rows="4" className={inputClass}/>
                ) : (
                  <input value={content[key] || ''} onChange={e => setVal(key, e.target.value)} className={inputClass}/>
                )}
              </Field>
            ))}
          </div>
          <div><button disabled={busy} className="button primary">{busy ? 'Saving...' : 'Save'}</button></div>
        </form>
      )}
    </div>
  )
}
