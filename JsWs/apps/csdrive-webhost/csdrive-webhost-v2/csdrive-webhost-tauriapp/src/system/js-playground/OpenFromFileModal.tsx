import { useEffect, useState } from 'react'
import { FolderOpen } from 'lucide-react'
import Modal from '../../components/Modal'
import IconButton from '../../components/IconButton'
import { kbdItem, useModalListKeyboard } from '../../lib/keyboard'
import { getSaveDirectory, listSavedFiles, pickNewSaveDirectory, readSavedFile, type FileRoot } from './saveDirectory'

/** "Any tab (saved or unsaved) can open the code from one of the files that have been saved in the chosen
 * directory (show a list of existing files then, and ignore subdirectories)," asked for directly. Opening a
 * file here always replaces the *calling* tab's own code and links it to that file (so its next Save goes
 * straight back to the same place, no name asked again) — the same "pick one, load it, it's now this tab's
 * own saved file" shape every other "open" in this app already has. */
export default function OpenFromFileModal({ onOpen, onClose }: { onOpen: (root: FileRoot, name: string, content: string) => void; onClose: () => void }) {
  const [root, setRoot] = useState<FileRoot | null | undefined>(undefined)
  const [files, setFiles] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [focused, setFocused] = useState(-1)

  useEffect(() => {
    let cancelled = false
    getSaveDirectory().then((r) => {
      if (cancelled) return
      setRoot(r)
      if (r) refresh(r)
    })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function refresh(r: FileRoot) {
    setError(null)
    try {
      setFiles(await listSavedFiles(r))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  async function changeFolder() {
    setError(null)
    try {
      const picked = await pickNewSaveDirectory()
      if (picked) {
        setRoot(picked)
        await refresh(picked)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  async function open(name: string) {
    if (!root || busy) return
    setBusy(true)
    setError(null)
    try {
      const content = await readSavedFile(root, name)
      onOpen(root, name, content)
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }

  useModalListKeyboard({ count: files.length, focused, setFocused, onActivate: (i) => open(files[i]) })

  return (
    <Modal title="Open from a saved file…" onClose={onClose}>
      {root ? (
        <p className="muted">
          In <strong>{root.label}</strong>.{' '}
          <button type="button" className="link-button" onClick={changeFolder}>
            Change folder…
          </button>
        </p>
      ) : root === null ? (
        <p className="muted">No save folder chosen yet.</p>
      ) : (
        <p className="muted">Loading…</p>
      )}
      {error && <div className="error-banner">{error}</div>}
      {root === null && (
        <div className="toolbar-actions">
          <IconButton icon={FolderOpen} label="Choose a folder…" onClick={changeFolder} />
        </div>
      )}
      {root && (
        <ul className="window-list">
          {files.length === 0 ? (
            <li className="muted">No files in this folder yet.</li>
          ) : (
            files.map((name, i) => (
              <li key={name} className="window-item" {...kbdItem(focused, i, setFocused)}>
                <div className="window-item-row">
                  <button type="button" className="entry-name window-item-main link-button" onClick={() => open(name)} disabled={busy}>
                    {name}
                  </button>
                </div>
              </li>
            ))
          )}
        </ul>
      )}
      <div className="dialog-actions">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
      </div>
    </Modal>
  )
}
