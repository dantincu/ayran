import { useState } from 'react'
import { api } from '../api.ts'
import { dismissConflicts, useSyncState } from '../syncStatus.ts'
import ConfirmDialog from './ConfirmDialog.tsx'

/** In the header: a spinner while Filen is being updated, and a warning if that failed or made conflict copies. */
export default function SyncIndicator() {
  const { status, conflicts } = useSyncState()
  const [open, setOpen] = useState(false)

  if (status?.state === 'syncing') {
    return <span className="spinner header-spinner" role="status" aria-label="Updating Filen…" title="Updating Filen…" />
  }

  if (status?.state === 'failed') {
    return (
      <>
        <button className="icon-button warning-icon" aria-label="Filen couldn't be updated" title="Filen couldn't be updated" onClick={() => setOpen(true)}>
          ⚠
        </button>
        {open && (
          <ConfirmDialog
            title="Filen couldn't be updated"
            confirmLabel="Retry"
            onConfirm={() => {
              setOpen(false)
              void api.sync(null).catch(() => {})
            }}
            onCancel={() => setOpen(false)}
          >
            {status.message && <p className="error small">{status.message}</p>}
            <p>Your changes are saved on this device. “Retry” syncs everything with Filen, which brings it up to date.</p>
          </ConfirmDialog>
        )}
      </>
    )
  }

  if (conflicts.length > 0) {
    return (
      <>
        <button className="icon-button warning-icon" aria-label="Conflict copies" title="Conflict copies" onClick={() => setOpen(true)}>
          ⚠
        </button>
        {open && (
          <ConfirmDialog
            title="Changed on two devices"
            confirmLabel="OK"
            cancelLabel={null}
            onConfirm={() => {
              setOpen(false)
              dismissConflicts()
            }}
            onCancel={() => setOpen(false)}
          >
            <p>
              These entries were changed here and on another device, so both versions were kept: the other one is marked “conflict copy”
              in the list.
            </p>
            <p>
              <strong>{[...new Set(conflicts)].join(', ')}</strong>
            </p>
          </ConfirmDialog>
        )}
      </>
    )
  }

  return null
}
