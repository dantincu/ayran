import { useEffect, useState } from 'react'
import { FolderPlus } from 'lucide-react'
import Modal from '../../components/Modal'
import { kbdItem, useModalListKeyboard } from '../../lib/keyboard'
import { chooseSaveDirectory, listCandidateSaveDirectories, pickNewSaveDirectory, type FileRoot } from './saveDirectory'

/** "Where can I specify (for a profile) the location of the folder where the user saves/loads scripts
 * to/from?" — reported live: there genuinely was no answer, anywhere in the UI. `OpenFromFileModal.tsx` had
 * a bare "Change folder…" link that only ever opened the native picker for a brand-new folder, with no way
 * to see or reuse a root already known to the app (the user folder, or one picked earlier) — and it lived
 * inside a per-tab flow reached from *inside* the tabs list, nowhere near where "Manage profiles…" (the
 * page this feature's own original request tied the folder to) would lead someone looking for it.
 *
 * This is that missing picker, surfaced from `ProfilesModal.tsx` directly: the user folder and every
 * already-picked root (`listCandidateSaveDirectories`), plus "Pick a new folder…" for anything else — the
 * same two-tier choice `LocationPicker.tsx`'s own folder-picking surfaces already offer elsewhere in this
 * app. There is still just the one, shared save directory for the whole feature (CLAUDE.md's "JS
 * Playground: internal tabs" — not per profile, per tab or per window), so choosing one here changes it for
 * every tab of every JS Playground window, immediately. */
export default function SaveDirectoryModal({ current, onChoose, onClose }: { current: FileRoot | null; onChoose: (root: FileRoot) => void; onClose: () => void }) {
  const [candidates, setCandidates] = useState<FileRoot[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [focused, setFocused] = useState(-1)

  useEffect(() => {
    let cancelled = false
    listCandidateSaveDirectories().then(
      (roots) => {
        if (!cancelled) setCandidates(roots)
      },
      (e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e))
      },
    )
    return () => {
      cancelled = true
    }
  }, [])

  async function choose(root: FileRoot) {
    setBusy(true)
    setError(null)
    try {
      await chooseSaveDirectory(root)
      onChoose(root)
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }

  async function pickNew() {
    setBusy(true)
    setError(null)
    try {
      const picked = await pickNewSaveDirectory()
      if (picked) {
        onChoose(picked)
        onClose()
      } else {
        setBusy(false)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }

  const list = candidates ?? []
  useModalListKeyboard({ count: list.length, focused, setFocused, onActivate: (i) => choose(list[i]) })

  return (
    <Modal title="Save folder for JS Playground scripts" onClose={onClose}>
      <p className="muted">
        Where "Save this tab as…" writes to, and "Open from a saved file…" lists from — one folder, shared by every tab of every JS Playground window.
        {current && (
          <>
            {' '}
            Currently <strong>{current.label}</strong>.
          </>
        )}
      </p>
      {error && <div className="error-banner">{error}</div>}
      {candidates === null ? (
        <p className="muted">Loading…</p>
      ) : (
        <ul className="window-list">
          {candidates.length === 0 ? <li className="muted">No folders known yet — pick one below.</li> : null}
          {candidates.map((root, i) => (
            <li key={root.id} className="window-item" {...kbdItem(focused, i, setFocused)}>
              <div className="window-item-row">
                <button type="button" className={`entry-name window-item-main link-button ${current?.id === root.id ? 'active' : ''}`} onClick={() => choose(root)} disabled={busy}>
                  {root.label}
                  {current?.id === root.id && <span className="muted"> — current</span>}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="dialog-actions">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="primary" onClick={pickNew} disabled={busy}>
          <FolderPlus size={14} aria-hidden="true" /> Pick a new folder…
        </button>
      </div>
    </Modal>
  )
}
