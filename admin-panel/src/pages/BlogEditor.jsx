import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { marked } from 'marked'
import DOMPurify from 'dompurify'
import {
  ArrowLeft,
  Bold,
  Code,
  ExternalLink,
  Image as ImageIcon,
  Italic,
  Link as LinkIcon,
  List as ListIcon,
  ListOrdered,
  Minus,
  Quote,
  Trash2,
  Upload,
  X
} from 'lucide-react'
import { supabase } from '../supabase'
import { ErrorBanner, Spinner } from '../components/ui'
import { Field, FormCard, Input, Select, Textarea } from '../components/Form'

const SITE_URL = (import.meta.env.VITE_SITE_URL || '').replace(/\/+$/, '')
const MAX_IMAGE_BYTES = 3 * 1024 * 1024

const blank = {
  title: '',
  slug: '',
  excerpt: '',
  content: '',
  cover_image_url: '',
  cover_alt: '',
  category: '',
  tags: [],
  status: 'draft',
  published_at: '',
  seo_title: '',
  seo_description: '',
  author: 'Sachin Moun',
  reading_time: 1
}

function slugify(value) {
  return (value || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
}

function toLocalInput(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000)
  return local.toISOString().slice(0, 16)
}

function rowToForm(row) {
  return {
    title: row.title || '',
    slug: row.slug || '',
    excerpt: row.excerpt || '',
    content: row.content || '',
    cover_image_url: row.cover_image_url || '',
    cover_alt: row.cover_alt || '',
    category: row.category || '',
    tags: Array.isArray(row.tags) ? row.tags : [],
    status: row.status === 'published' ? 'published' : 'draft',
    published_at: toLocalInput(row.published_at),
    seo_title: row.seo_title || '',
    seo_description: row.seo_description || '',
    author: row.author || 'Sachin Moun',
    reading_time: row.reading_time || 1
  }
}

function countWords(text) {
  const matches = (text || '').trim().match(/\S+/g)
  return matches ? matches.length : 0
}

function formatSaved(value) {
  if (!value) return 'Not saved yet'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Not saved yet'
  return date.toLocaleString()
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
  const [slugError, setSlugError] = useState('')
  const [mode, setMode] = useState('write')
  const [slugTouched, setSlugTouched] = useState(false)
  const [lastSaved, setLastSaved] = useState(null)
  const [categories, setCategories] = useState([])
  const [tagInput, setTagInput] = useState('')
  const [coverBusy, setCoverBusy] = useState(false)
  const [contentUploading, setContentUploading] = useState(false)

  const contentRef = useRef(null)
  const coverInputRef = useRef(null)
  const contentImageRef = useRef(null)

  const autosaveKey = `blog_draft_${id || 'new'}`
  const dirty = ready && JSON.stringify(form) !== baseline
  const words = useMemo(() => countWords(form.content), [form.content])
  const readingTime = Math.max(1, Math.round(words / 200))
  const previewHtml = useMemo(() => DOMPurify.sanitize(marked.parse(form.content || '')), [form.content])
  const showLive = SITE_URL && form.status === 'published' && form.slug && (!form.published_at || new Date(form.published_at).getTime() <= Date.now())

  useEffect(() => {
    let active = true
    setReady(false)
    setLoading(!!id)
    setNotFound(false)
    setError('')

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
              start = { ...base, ...local.form, tags: Array.isArray(local.form.tags) ? local.form.tags : [] }
              restored = true
            }
          }
        }
      } catch { /* ignore malformed local draft */ }

      if (!active) return
      setForm(start)
      setSlugTouched(!!start.slug)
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
    supabase.from('blog_posts').select('category').then(({ data }) => {
      if (!active || !data) return
      const unique = [...new Set(data.map(row => row.category).filter(Boolean))].sort()
      setCategories(unique)
    })
    return () => { active = false }
  }, [])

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

  const update = (key, value) => setForm(current => ({ ...current, [key]: value }))

  const onTitle = value => {
    setForm(current => ({ ...current, title: value, slug: slugTouched ? current.slug : slugify(value) }))
  }

  const onSlug = value => {
    setSlugTouched(true)
    setSlugError('')
    setForm(current => ({ ...current, slug: slugify(value) }))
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
    if (!file) throw new Error('No image selected')
    if (!file.type.startsWith('image/')) throw new Error('Only image files are allowed')
    if (file.size > MAX_IMAGE_BYTES) throw new Error('Image must be 3 MB or smaller')
    const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, '_')
    const path = `blog/${Date.now()}-${safe}`
    const { error: e } = await supabase.storage.from('portfolio').upload(path, file, { contentType: file.type })
    if (e) throw e
    const { data } = supabase.storage.from('portfolio').getPublicUrl(path)
    return data.publicUrl
  }

  const onCoverChange = async event => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setCoverBusy(true)
    try {
      const url = await uploadImage(file)
      setForm(current => ({ ...current, cover_image_url: url, cover_alt: current.cover_alt || file.name.replace(/\.[^.]+$/, '') }))
      notifyRef.current?.('Cover image uploaded')
      setError('')
    } catch (err) {
      const message = err.message || 'Could not upload image'
      setError(message)
      notifyRef.current?.(message, 'error')
    } finally {
      setCoverBusy(false)
    }
  }

  const onContentImage = async event => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || !file.type.startsWith('image/')) {
      if (file) notifyRef.current?.('Only image files are allowed', 'error')
      return
    }
    if (file.size > MAX_IMAGE_BYTES) {
      notifyRef.current?.('Image must be 3 MB or smaller', 'error')
      return
    }
    setContentUploading(true)
    try {
      const url = await uploadImage(file)
      const alt = file.name.replace(/\.[^.]+$/, '').replace(/[[\]]/g, '')
      insertRaw(`\n![${alt}](${url})\n`)
      notifyRef.current?.('Image inserted')
    } catch (err) {
      const message = err.message || 'Could not upload image'
      setError(message)
      notifyRef.current?.(message, 'error')
    } finally {
      setContentUploading(false)
    }
  }

  const addTag = () => {
    const tag = tagInput.trim().replace(/,$/, '')
    if (!tag) return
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

  const save = async nextStatus => {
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
    if (nextStatus === 'published' && !form.content.trim()) {
      const message = 'Add some content before publishing.'
      setError(message)
      notifyRef.current?.(message, 'error')
      return
    }

    setSaving(true)
    setError('')
    setSlugError('')
    const publishedAt = nextStatus === 'published'
      ? (form.published_at ? new Date(form.published_at).toISOString() : new Date().toISOString())
      : (form.published_at ? new Date(form.published_at).toISOString() : null)
    const payload = {
      title,
      slug,
      excerpt: form.excerpt || null,
      content: form.content,
      cover_image_url: form.cover_image_url || null,
      cover_alt: form.cover_alt || null,
      category: form.category || null,
      tags: form.tags,
      status: nextStatus,
      published_at: publishedAt,
      seo_title: form.seo_title || null,
      seo_description: form.seo_description || null,
      author: form.author || 'Sachin Moun',
      reading_time: readingTime,
      updated_at: new Date().toISOString()
    }

    try {
      const query = id
        ? supabase.from('blog_posts').update(payload).eq('id', id).select().single()
        : supabase.from('blog_posts').insert(payload).select().single()
      const { data, error: e } = await query
      if (e) throw e

      const savedForm = { ...form, title, slug, status: nextStatus, published_at: publishedAt ? toLocalInput(publishedAt) : '', reading_time: readingTime }
      setForm(savedForm)
      setBaseline(JSON.stringify(savedForm))
      setLastSaved(data?.updated_at || new Date().toISOString())
      try { localStorage.removeItem(autosaveKey) } catch { /* ignore */ }
      notifyRef.current?.(nextStatus === 'published' ? 'Post published' : 'Draft saved')
      if (!id && data?.id) nav(`/admin/blog/${data.id}`, { replace: true })
    } catch (err) {
      const duplicate = err?.code === '23505'
      const message = duplicate ? 'This slug is already used' : (err?.message || 'Could not save post')
      if (duplicate) setSlugError('This slug is already used')
      setError(message)
      notifyRef.current?.(message, 'error')
    } finally {
      setSaving(false)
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
          <FormCard>
            <label className="sr-only" htmlFor="blog-title">Post title</label>
            <input id="blog-title" className="editor-title-input" value={form.title} onChange={e => onTitle(e.target.value)} placeholder="Post title" aria-label="Post title"/>

            <div className="slug-field">
              <span className="slug-prefix">/blog/</span>
              <label className="sr-only" htmlFor="blog-slug">Slug</label>
              <input id="blog-slug" className="slug-input" value={form.slug} onChange={e => onSlug(e.target.value)} placeholder="post-slug" aria-label="Post slug"/>
            </div>
            {slugError && <p className="form-hint field-error">{slugError}</p>}

            <div className="editor-field-gap">
              <Field label="Excerpt" htmlFor="blog-excerpt" hint={`${form.excerpt.length}/200 characters`}>
                <Textarea id="blog-excerpt" rows={3} maxLength={200} value={form.excerpt} onChange={e => update('excerpt', e.target.value)} placeholder="Short summary shown on the blog listing..."/>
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
                  <input ref={contentImageRef} type="file" accept="image/*" className="file-hidden" onChange={onContentImage} aria-label="Upload image for content"/>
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
              <span>{words} words · {readingTime} min read</span>
              <span>{contentUploading ? 'Uploading image...' : dirty ? 'Unsaved changes' : 'All changes saved'}</span>
            </div>
          </FormCard>
        </div>

        <aside className="editor-side">
          <FormCard title="Publish">
            <div className="editor-stack">
              <Field label="Status" htmlFor="blog-status">
                <Select id="blog-status" value={form.status} onChange={e => update('status', e.target.value)}>
                  <option value="draft">Draft</option>
                  <option value="published">Published</option>
                </Select>
              </Field>
              <Field label="Publish date & time" htmlFor="blog-published">
                <Input id="blog-published" type="datetime-local" value={form.published_at} onChange={e => update('published_at', e.target.value)}/>
              </Field>
              <div className="editor-actions">
                <button type="button" className="button secondary" onClick={() => save('draft')} disabled={saving}>{saving ? 'Saving...' : 'Save draft'}</button>
                <button type="button" className="button primary" onClick={() => save('published')} disabled={saving}>{saving ? 'Saving...' : form.status === 'published' ? 'Update' : 'Publish'}</button>
              </div>
              {showLive && <a href={`${SITE_URL}/blog/${form.slug}`} target="_blank" rel="noopener noreferrer" className="card-action-link"><ExternalLink className="icon-16"/>View live post</a>}
              <p className="settings-note">Last saved: {formatSaved(lastSaved)}</p>
            </div>
          </FormCard>

          <FormCard title="Cover image">
            <div className="editor-stack">
              {form.cover_image_url ? (
                <>
                  <img src={form.cover_image_url} alt={form.cover_alt || 'Cover preview'} className="cover-preview"/>
                  <div className="editor-actions">
                    <button type="button" className="button secondary small" onClick={() => coverInputRef.current?.click()} disabled={coverBusy}><Upload className="icon-16"/>{coverBusy ? 'Uploading...' : 'Replace'}</button>
                    <button type="button" className="button danger small" onClick={() => update('cover_image_url', '')} disabled={coverBusy}><Trash2 className="icon-16"/>Remove</button>
                  </div>
                </>
              ) : (
                <button type="button" className="cover-empty" onClick={() => coverInputRef.current?.click()} disabled={coverBusy}>
                  <Upload className="icon-20"/>
                  <span>{coverBusy ? 'Uploading...' : 'Upload cover image'}</span>
                  <small>PNG, JPG or WebP up to 3 MB</small>
                </button>
              )}
              <input ref={coverInputRef} type="file" accept="image/*" className="file-hidden" onChange={onCoverChange} aria-label="Upload cover image"/>
              <Field label="Alt text" htmlFor="blog-cover-alt" hint="Describe the image for accessibility and SEO.">
                <Input id="blog-cover-alt" value={form.cover_alt} onChange={e => update('cover_alt', e.target.value)} placeholder="Cover image description"/>
              </Field>
            </div>
          </FormCard>

          <FormCard title="Category">
            <Field label="Category" htmlFor="blog-category">
              <Input id="blog-category" list="blog-category-options" value={form.category} onChange={e => update('category', e.target.value)} placeholder="e.g. SEO"/>
            </Field>
            <datalist id="blog-category-options">
              {categories.map(category => <option key={category} value={category}/>)}
            </datalist>
          </FormCard>

          <FormCard title="Tags">
            <label className="form-label" htmlFor="blog-tags">Tags</label>
            {form.tags.length > 0 && (
              <div className="chip-row">
                {form.tags.map(tag => (
                  <span className="chip" key={tag}>{tag}<button type="button" onClick={() => removeTag(tag)} aria-label={`Remove tag ${tag}`}><X className="icon-16"/></button></span>
                ))}
              </div>
            )}
            <Input id="blog-tags" value={tagInput} onChange={e => setTagInput(e.target.value)} onKeyDown={onTagKeyDown} onBlur={addTag} placeholder="Add a tag and press Enter"/>
          </FormCard>

          <FormCard title="SEO">
            <div className="editor-stack">
              <Field label="SEO title" htmlFor="blog-seo-title" hint={`${form.seo_title.length}/60 characters`}>
                <Input id="blog-seo-title" maxLength={60} value={form.seo_title} onChange={e => update('seo_title', e.target.value)} placeholder="Title shown in search results"/>
              </Field>
              <Field label="Meta description" htmlFor="blog-seo-desc" hint={`${form.seo_description.length}/160 characters`}>
                <Textarea id="blog-seo-desc" rows={3} maxLength={160} value={form.seo_description} onChange={e => update('seo_description', e.target.value)} placeholder="Short description for search engines"/>
              </Field>
              <div className="seo-preview" aria-label="Search result preview">
                <p className="seo-preview-site">{SITE_URL ? SITE_URL.replace(/^https?:\/\//, '') : 'yoursite.com'} › blog</p>
                <p className="seo-preview-title">{form.seo_title || form.title || 'Post title'}</p>
                <p className="seo-preview-desc">{form.seo_description || form.excerpt || 'Add a meta description to control how this post appears in search results.'}</p>
              </div>
            </div>
          </FormCard>

          <FormCard title="Author">
            <Field label="Author" htmlFor="blog-author">
              <Input id="blog-author" value={form.author} onChange={e => update('author', e.target.value)} placeholder="Sachin Moun"/>
            </Field>
          </FormCard>
        </aside>
      </div>
    </div>
  )
}
