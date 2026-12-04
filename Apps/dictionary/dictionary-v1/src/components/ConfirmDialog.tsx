import type { ReactNode } from 'react'

/** A question over the page (Android's WebView doesn't reliably show `window.confirm`). */
export default function ConfirmDialog({ title, children, confirmLabel, cancelLabel = 'Cancel', danger = false, onConfirm, onCancel }: {
  title: string
  children?: ReactNode
  confirmLabel: string
  /** null: no cancel button (a message to acknowledge). */
  cancelLabel?: string | null
  danger?: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  return (
    <div className="dialog-backdrop" onClick={onCancel}>
      <div className="dialog" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <h2>{title}</h2>
        {children && <div className="dialog-body">{children}</div>}
        <div className="dialog-buttons">
          {cancelLabel !== null && <button onClick={onCancel}>{cancelLabel}</button>}
          <button className={danger ? 'danger' : 'primary'} onClick={onConfirm} autoFocus>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
