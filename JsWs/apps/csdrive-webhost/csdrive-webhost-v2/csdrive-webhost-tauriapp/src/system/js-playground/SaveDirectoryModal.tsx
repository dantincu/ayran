import { useEffect, useMemo, useState } from 'react'
import { File as FileIcon, Folder, FolderPlus } from 'lucide-react'
import IconButton from '../../components/IconButton'
import Modal from '../../components/Modal'
import { kbdItem, useModalListKeyboard } from '../../lib/keyboard'
import { joinRelative } from '../../lib/localFs'
import { chooseSaveDirectory, listCandidateSaveDirectories, listSaveDirectoryEntries, makeSaveSubfolder, pickNewSaveDirectory, type DirectoryKind, type FileRoot, type SaveLocation } from './saveDirectory'

/** "Where can I specify (for a profile) the location of the folder where the user saves/loads scripts
 * to/from?" — reported live: there genuinely was no answer, anywhere in the UI. `OpenFromFileModal.tsx` had
 * a bare "Change folder…" link that only ever opened the native picker for a brand-new folder, with no way
 * to see or reuse a root already known to the app (the user folder, or one picked earlier) — and it lived
 * inside a per-tab flow reached from *inside* the tabs list, nowhere near where "Manage profiles…" (the
 * page this feature's own original request tied the folder to) would lead someone looking for it. Surfaced
 * from `ProfilesModal.tsx` and `OpenFromFileModal.tsx` alike. There is still just the one, shared save
 * location for the whole feature (CLAUDE.md's "JS Playground: internal tabs" — not per profile, per tab or
 * per window), so choosing one here changes it for every tab of every JS Playground window, immediately.
 *
 * **A real folder browser, not just a flat list of roots** — "it should be any directory relative to one of
 * the existing roots, right now I can only pick a root or add a new root," reported live after the first
 * version only ever let scripts live directly at a root's own top level. Root pills switch *which* root is
 * being browsed (never navigate it); breadcrumbs and a plain folder listing navigate *within* the chosen
 * root, the same browse-then-confirm shape `system/notes/LocationPicker.tsx`'s own `mode="folder"` already
 * uses elsewhere in this app for the identical "pick a folder, not a file" task — built fresh here rather
 * than reused directly, since that component is wired to Notes' own `FileSource`/notebook concepts and a
 * Filen-account tier this feature doesn't support (see `saveDirectory.ts`'s own disclosed gap); this one is
 * plain `lib/fileRoots.ts` all the way through, local roots only. */
export default function SaveDirectoryModal({ current, onChoose, onClose, kind = 'scripts' }: { current: SaveLocation | null; onChoose: (location: SaveLocation) => void; onClose: () => void; kind?: DirectoryKind }) {
  const [roots, setRoots] = useState<FileRoot[] | null>(null)
  const [rootId, setRootId] = useState<string | null>(null)
  const [path, setPath] = useState('')
  const [entries, setEntries] = useState<Awaited<ReturnType<typeof listSaveDirectoryEntries>> | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [focused, setFocused] = useState(-1)
  const [newFolderName, setNewFolderName] = useState<string | null>(null)

  // Blurs whatever has real focus the instant this modal mounts — the same fix `TabsModal.tsx` already
  // found necessary (its own doc comment has the full story): the most discoverable way to open this is
  // clicking a "Change…" link/button, and the still-focused link would otherwise silently swallow Enter
  // once it's used to navigate into a folder below, regardless of which folder is actually focused.
  useEffect(() => {
    ;(document.activeElement as HTMLElement | null)?.blur?.()
  }, [])

  useEffect(() => {
    let cancelled = false
    listCandidateSaveDirectories().then(
      (r) => {
        if (cancelled) return
        setRoots(r)
        const startRoot = current && r.some((root) => root.id === current.id) ? current.id : r[0]?.id ?? null
        setRootId(startRoot)
        if (current && startRoot === current.id) setPath(current.path)
      },
      (e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e))
      },
    )
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const root = useMemo(() => roots?.find((r) => r.id === rootId) ?? null, [roots, rootId])

  useEffect(() => {
    if (!root) {
      setEntries(null)
      return
    }
    let cancelled = false
    setLoading(true)
    setError(null)
    listSaveDirectoryEntries(root, path).then(
      (result) => {
        if (cancelled) return
        setEntries(result)
        setLoading(false)
      },
      (e) => {
        if (cancelled) return
        setEntries(null)
        setError(e instanceof Error ? e.message : String(e))
        setLoading(false)
      },
    )
    return () => {
      cancelled = true
    }
  }, [root, path])

  function switchRoot(id: string) {
    setNewFolderName(null)
    setRootId(id)
    setPath('')
  }

  function go(next: string) {
    setNewFolderName(null)
    setPath(next)
  }

  async function addRoot() {
    setError(null)
    try {
      const picked = await pickNewSaveDirectory(kind)
      if (picked) {
        setRoots((prev) => (prev && prev.some((r) => r.id === picked.id) ? prev : [...(prev ?? []), { id: picked.id, label: picked.label }]))
        switchRoot(picked.id)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  async function makeFolder() {
    const name = (newFolderName ?? '').trim()
    if (!root || !name) return
    if (/[\\/]/.test(name)) {
      setError("A folder name can't contain / or \\.")
      return
    }
    setBusy(true)
    setError(null)
    try {
      await makeSaveSubfolder(root, path, name)
      setNewFolderName(null)
      setBusy(false)
      go(joinRelative(path, name))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }

  async function useThisFolder() {
    if (!root) return
    setBusy(true)
    setError(null)
    try {
      const location: SaveLocation = { id: root.id, label: root.label, path }
      await chooseSaveDirectory(location, kind)
      onChoose(location)
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }

  // `listRootDir` (behind `listSaveDirectoryEntries`) already sorts folders before files, then by name —
  // the same order every other plain folder listing in this app already shows, so nothing re-sorts it here.
  const shown = entries ?? []
  useModalListKeyboard({
    count: shown.length,
    focused,
    setFocused,
    onActivate: (i) => {
      const entry = shown[i]
      if (entry?.isDirectory) go(joinRelative(path, entry.name))
    },
  })

  const segments = path ? path.split('/') : []
  const isCurrentLocation = !!current && !!root && current.id === root.id && current.path === path

  return (
    <Modal title={kind === 'templates' ? 'Folder for JS Playground templates' : 'Save folder for JS Playground scripts'} onClose={onClose} wide>
      <p className="muted">Where "Save this tab as…" writes to, and "Open from a saved file…" lists from — one folder, shared by every tab of every JS Playground window.</p>
      {error && <div className="error-banner">{error}</div>}

      {roots === null ? (
        <p className="muted">Loading…</p>
      ) : (
        <>
          <div className="root-switcher">
            {roots.map((r) => (
              <span key={r.id} className={`root-pill ${r.id === rootId ? 'active' : ''}`}>
                <button className="link-button" onClick={() => switchRoot(r.id)} title={r.label}>
                  <Folder size={14} strokeWidth={2} aria-hidden="true" /> {r.label}
                </button>
              </span>
            ))}
            <IconButton icon={FolderPlus} label="Add a folder of this device…" onClick={addRoot} />
          </div>

          {root && (
            <div className="breadcrumbs">
              <button className="link-button" onClick={() => go('')}>
                {root.label}
              </button>
              {segments.map((segment, i) => (
                <span key={i}>
                  <span className="crumb-sep">/</span>
                  <button className="link-button" onClick={() => go(segments.slice(0, i + 1).join('/'))}>
                    {segment}
                  </button>
                </span>
              ))}
            </div>
          )}

          <ul className="window-list">
            {loading && <li className="muted">Loading…</li>}
            {!loading && entries && shown.length === 0 && <li className="muted">This folder is empty.</li>}
            {!loading &&
              shown.map((entry, i) => (
                <li key={entry.name} className="window-item" {...kbdItem(focused, i, setFocused)}>
                  <div className="window-item-row">
                    {entry.isDirectory ? (
                      <button type="button" className="entry-name window-item-main link-button" onClick={() => go(joinRelative(path, entry.name))}>
                        <Folder size={15} strokeWidth={2} aria-hidden="true" /> {entry.name}
                      </button>
                    ) : (
                      <span className="entry-name window-item-main muted">
                        <FileIcon size={15} strokeWidth={2} aria-hidden="true" /> {entry.name}
                      </span>
                    )}
                  </div>
                </li>
              ))}
          </ul>

          {newFolderName !== null && (
            <form
              className="notes-panel-row"
              onSubmit={(e) => {
                e.preventDefault()
                makeFolder()
              }}
            >
              <input autoFocus value={newFolderName} onChange={(e) => setNewFolderName(e.target.value)} placeholder="Name of the new folder" aria-label="Name of the new folder" />
              <button type="submit" disabled={!newFolderName.trim() || busy}>
                Create
              </button>
              <button type="button" onClick={() => setNewFolderName(null)}>
                Cancel
              </button>
            </form>
          )}
        </>
      )}

      <div className="dialog-actions">
        <span className="muted picker-info">{isCurrentLocation ? (kind === 'templates' ? 'This is the current templates folder.' : 'This is the current save folder.') : ''}</span>
        <button type="button" onClick={() => setNewFolderName(newFolderName === null ? '' : null)} disabled={!root}>
          New folder…
        </button>
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="primary" disabled={!root || !entries || busy} onClick={useThisFolder}>
          Use this folder
        </button>
      </div>
    </Modal>
  )
}
