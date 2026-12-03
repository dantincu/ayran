import { useState } from 'react'
import { Check, X } from 'lucide-react'
import IconButton from '../../components/IconButton'
import Modal from '../../components/Modal'

/** A plain "type a name" dialog — this app's own, simpler counterpart of Notes' `NamePromptModal.tsx` (no
 * "Insert custom text" button here: that's a Notes-only notebook concept, nothing to do with this app).
 * `validate` returns an error message, or `null` when the trimmed name is fine. */
export default function NamePromptModal({
  title,
  label,
  initialValue = '',
  validate,
  onSubmit,
  onClose,
}: {
  title: string
  label: string
  initialValue?: string
  validate: (name: string) => string | null
  onSubmit: (name: string) => Promise<void>
  onClose: () => void
}) {
  const [name, setName] = useState(initialValue)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit() {
    if (busy) return
    const trimmed = name.trim()
    const problem = validate(trimmed)
    if (problem) {
      setError(problem)
      return
    }
    setBusy(true)
    setError(null)
    try {
      await onSubmit(trimmed)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      // `onSubmit` can also return without closing the dialog (the person declined "Replace it?"), so OK
      // has to come back either way, not only after an error.
      setBusy(false)
    }
  }

  return (
    <Modal title={title} onClose={onClose}>
      <div className="pair-modal">
        <div className="modal-field-label">{label}</div>
        <input
          autoFocus
          className={error ? 'invalid' : ''}
          value={name}
          onChange={(e) => {
            setName(e.target.value)
            setError(null)
          }}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
        />
        {error && <div className="error-banner">{error}</div>}
        <div className="toolbar-actions" style={{ justifyContent: 'flex-end' }}>
          <IconButton icon={Check} label="OK" onClick={submit} disabled={busy} />
          <IconButton icon={X} label="Cancel" onClick={onClose} />
        </div>
      </div>
    </Modal>
  )
}
