import { useEffect, useState } from 'react'
import { FolderOpen } from 'lucide-react'
import Modal from '../../components/Modal'
import IconButton from '../../components/IconButton'
import { kbdItem, useModalListKeyboard } from '../../lib/keyboard'
import { getSaveDirectory, listSavedFiles, readSavedFile, type DirectoryKind, type SaveLocation } from './saveDirectory'
import SaveDirectoryModal from './SaveDirectoryModal'

/** "Any tab (saved or unsaved) can open the code from one of the files that have been saved in the chosen
 * directory (show a list of existing files then, and ignore subdirectories)," asked for directly. Opening a
 * file here always replaces the *calling* tab's own code and links it to that file (so its next Save goes
 * straight back to the same place, no name asked again) — the same "pick one, load it, it's now this tab's
 * own saved file" shape every other "open" in this app already has.
 *
 * "Change folder…" opens the same `SaveDirectoryModal.tsx` the Profiles page's own "Change…" does — a
 * folder browser, not just a flat choice among existing roots — so a save location reached from here can
 * be a real subfolder too, not only a root's own top level, the same as every other way into this setting. */
export default function OpenFromFileModal({
  onOpen,
  onClose,
  kind = 'scripts',
}: {
  onOpen: (location: SaveLocation, name: string, content: string) => void
  onClose: () => void
  /** `templates` lists the templates folder instead — the same modal, for "Load a template…". */
  kind?: DirectoryKind
}) {
  const [location, setLocation] = useState<SaveLocation | null | undefined>(undefined)
  const [files, setFiles] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [focused, setFocused] = useState(-1)
  const [changingFolder, setChangingFolder] = useState(false)

  useEffect(() => {
    let cancelled = false
    getSaveDirectory(kind).then((loc) => {
      if (cancelled) return
      setLocation(loc)
      if (loc) refresh(loc)
    })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function refresh(loc: SaveLocation) {
    setError(null)
    try {
      setFiles(await listSavedFiles(loc))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  async function open(name: string) {
    if (!location || busy) return
    setBusy(true)
    setError(null)
    try {
      const content = await readSavedFile(location, name)
      onOpen(location, name, content)
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }

  useModalListKeyboard({ count: files.length, focused, setFocused, onActivate: (i) => open(files[i]), enabled: !changingFolder })

  return (
    <Modal title={kind === 'templates' ? 'Load a template…' : 'Open from a saved file…'} onClose={onClose}>
      {location ? (
        <p className="muted">
          In <strong>{location.path ? `${location.label}/${location.path}` : location.label}</strong>.{' '}
          <button type="button" className="link-button" onClick={() => setChangingFolder(true)}>
            Change folder…
          </button>
        </p>
      ) : location === null ? (
        <p className="muted">{kind === 'templates' ? 'No templates folder chosen yet.' : 'No save folder chosen yet.'}</p>
      ) : (
        <p className="muted">Loading…</p>
      )}
      {error && <div className="error-banner">{error}</div>}
      {location === null && (
        <div className="toolbar-actions">
          <IconButton icon={FolderOpen} label="Choose a folder…" onClick={() => setChangingFolder(true)} />
        </div>
      )}
      {location && (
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
      {changingFolder && (
        <SaveDirectoryModal
          kind={kind}
          current={location ?? null}
          onChoose={(picked) => {
            setLocation(picked)
            refresh(picked)
          }}
          onClose={() => setChangingFolder(false)}
        />
      )}
    </Modal>
  )
}
