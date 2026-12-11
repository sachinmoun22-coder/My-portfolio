import { useEffect } from 'react'
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Circle,
  FolderKanban,
  Image as ImageIcon,
  Inbox,
  LayoutDashboard,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  Mail,
  MailOpen,
  Menu,
  MessageSquare,
  Newspaper,
  Pencil,
  Plus,
  Search,
  Settings as SettingsIcon,
  ShieldCheck,
  Sparkles,
  Trash2,
  X
} from 'lucide-react'

const icons = {
  dashboard: LayoutDashboard,
  projects: FolderKanban,
  services: Sparkles,
  messages: MessageSquare,
  newspaper: Newspaper,
  settings: SettingsIcon,
  logout: LogOut,
  plus: Plus,
  search: Search,
  edit: Pencil,
  trash: Trash2,
  check: Check,
  close: X,
  menu: Menu,
  mail: Mail,
  unread: MailOpen,
  image: ImageIcon,
  shield: ShieldCheck,
  lock: Lock,
  login: LogIn
}

export function Icon({ name, className = 'icon-20' }) {
  const Component = icons[name] || Circle
  return <Component className={className} aria-hidden="true" />
}

export function Toasts({ items }) {
  return (
    <div className="toast-stack">
      {items.map(t => (
        <div key={t.id} className={`toast ${t.type === 'error' ? 'error' : 'success'}`}>
          {t.type === 'error' ? <X className="icon-18"/> : <CheckCircle2 className="icon-18"/>}
          <span>{t.message}</span>
        </div>
      ))}
    </div>
  )
}

export function Modal({ title, onClose, children }) {
  useEffect(() => {
    if (!onClose) return
    const onKey = e => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="modal-overlay" role="dialog" aria-modal="true" aria-label={title || 'Dialog'} onMouseDown={e => { if (e.target === e.currentTarget) onClose?.() }}>
      <div className="modal-overlay-backdrop" onClick={onClose}/>
      <div className="modal" onMouseDown={e => e.stopPropagation()}>
        <div className="modal-header">
          <h3>{title}</h3>
          <button type="button" onClick={onClose} aria-label="Close" className="icon-button"><X className="icon-18"/></button>
        </div>
        {children}
      </div>
    </div>
  )
}

export function Confirm({ open = true, title = 'Confirm delete', text, message, confirmLabel = 'Delete', danger = true, onCancel, onConfirm, busy }) {
  if (!open) return null
  const body = message ?? text
  const handleClose = () => { if (!busy) onCancel?.() }
  return (
    <Modal title={title} onClose={handleClose}>
      {body && <p className="settings-note">{body}</p>}
      <div className="form-actions">
        <button type="button" onClick={handleClose} className="button secondary" disabled={busy}>Cancel</button>
        <button type="button" disabled={busy} onClick={onConfirm} className={`button ${danger ? 'danger' : ''}`}>{busy ? 'Deleting...' : confirmLabel}</button>
      </div>
    </Modal>
  )
}

export function ErrorBanner({ message }) {
  if (!message) return null
  return <div className="error-banner"><AlertCircle className="icon-18"/><span>{message}</span></div>
}

export function EmptyState({ text }) {
  return <div className="empty-state"><Inbox className="icon-24"/><span>{text}</span></div>
}

export function Spinner({ label = 'Loading...' }) {
  return <div className="spinner"><Loader2 className="icon-18"/><span>{label}</span></div>
}

export function Field({ label, children, htmlFor }) {
  return (
    <label className="form-field" htmlFor={htmlFor}>
      <span className="form-label">{label}</span>
      {children}
    </label>
  )
}

export const inputClass = 'form-input'
