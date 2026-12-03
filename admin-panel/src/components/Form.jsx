import { useEffect, useState } from 'react'
import { ChevronDown } from 'lucide-react'

export function FormCard({ title, description, children }) {
  return (
    <div className="form-card">
      <div className="form-card-head">
        <div>
          {title && <h3 className="form-card-title">{title}</h3>}
          {description && <p className="form-card-desc">{description}</p>}
        </div>
      </div>
      <div className="form-card-body">{children}</div>
    </div>
  )
}

export function CollapseCard({ title, description, badge, defaultOpen = true, children }) {
  const [open, setOpen] = useState(defaultOpen)
  useEffect(() => { setOpen(defaultOpen) }, [defaultOpen])
  return (
    <div className="form-card">
      <div className="form-card-head form-card-head-row">
        <div>
          {title && (
            <h3 className="form-card-title">
              {title}
              {badge != null && <span className="form-card-badge">{badge}</span>}
            </h3>
          )}
          {description && <p className="form-card-desc">{description}</p>}
        </div>
        <button type="button" className="ai-collapse" onClick={() => setOpen(value => !value)} aria-expanded={open}>
          <span>{open ? 'Hide' : 'Show'}</span>
          <ChevronDown className={`icon-16 ai-chevron ${open ? 'open' : ''}`}/>
        </button>
      </div>
      {open && <div className="form-card-body">{children}</div>}
    </div>
  )
}

export function Field({ label, htmlFor, required, hint, children, span2, action }) {
  return (
    <div className={`form-field${span2 ? ' form-field-span2' : ''}`}>
      {action ? (
        <div className="form-label-row">
          {label && (
            <label className="form-label" htmlFor={htmlFor}>
              {label}{required && <span className="form-required">*</span>}
            </label>
          )}
          {action}
        </div>
      ) : label && (
        <label className="form-label" htmlFor={htmlFor}>
          {label}{required && <span className="form-required">*</span>}
        </label>
      )}
      {children}
      {hint && <p className="form-hint">{hint}</p>}
    </div>
  )
}

export function Input(props) {
  const { className = '', ...rest } = props
  return <input className={`form-input ${className}`.trim()} {...rest} />
}

export function Textarea({ className = '', ...rest }) {
  return <textarea className={`form-textarea ${className}`.trim()} {...rest} />
}

export function Select({ className = '', children, ...rest }) {
  return <select className={`form-select ${className}`.trim()} {...rest}>{children}</select>
}

export function FormGrid({ children }) {
  return <div className="form-grid">{children}</div>
}

export function StickyActions({ onSave, onReset, saving, dirty, savedTick, saveLabel = 'Save' }) {
  const [showSaved, setShowSaved] = useState(false)
  useEffect(() => {
    if (!savedTick) return
    setShowSaved(true)
    const t = setTimeout(() => setShowSaved(false), 2200)
    return () => clearTimeout(t)
  }, [savedTick])
  return (
    <div className="form-sticky-bar">
      <div className="form-sticky-left">
        {dirty && <span className="form-unsaved">You have unsaved changes</span>}
        {showSaved && !dirty && <span className="form-saved"><span aria-hidden="true">✓</span> Saved</span>}
      </div>
      <div className="form-sticky-right">
        <button type="button" className="button secondary" onClick={onReset} disabled={saving}>Reset</button>
        <button type="button" className="button primary form-save-btn" onClick={onSave} disabled={saving || !dirty}>
          {saving ? (<><span className="btn-spinner" aria-hidden="true"/> Saving...</>) : saveLabel}
        </button>
      </div>
    </div>
  )
}

export function SubCard({ title, index, onRemove, onMoveUp, onMoveDown, disableUp, disableDown, children }) {
  return (
    <div className="sub-card">
      <div className="sub-card-head">
        <div className="sub-card-title-wrap">
          {typeof index === 'number' && <span className="sub-card-badge">{index + 1}</span>}
          {title && <span className="sub-card-title">{title}</span>}
        </div>
        <div className="sub-card-actions">
          {onMoveUp && <button type="button" className="icon-button sm" aria-label="Move up" onClick={onMoveUp} disabled={disableUp}>↑</button>}
          {onMoveDown && <button type="button" className="icon-button sm" aria-label="Move down" onClick={onMoveDown} disabled={disableDown}>↓</button>}
          {onRemove && <button type="button" className="icon-button sm danger-icon" aria-label="Remove item" onClick={onRemove}>🗑</button>}
        </div>
      </div>
      <div className="sub-card-body">{children}</div>
    </div>
  )
}

export function EmptyItems({ text = 'No items yet', onAdd }) {
  return (
    <div className="empty-items">
      <p>{text}</p>
      {onAdd && <button type="button" className="button secondary" onClick={onAdd}>+ Add item</button>}
    </div>
  )
}
