import { useEffect, useState } from 'react'
import { FolderOpen, Pencil, Plus, Star, TextCursorInput, Trash2 } from 'lucide-react'
import Modal from '../../components/Modal'
import IconButton from '../../components/IconButton'
import { confirm } from '../../lib/dialogs'
import { kbdItem, useModalListKeyboard } from '../../lib/keyboard'
import {
  fileNameForTabName,
  getDefaultTemplate,
  getSaveDirectory,
  listSavedFiles,
  readSavedFile,
  removeSavedFile,
  renameSavedFile,
  savedFileExists,
  setDefaultTemplate,
  writeSavedFile,
  type SaveLocation,
} from './saveDirectory'
import SaveDirectoryModal from './SaveDirectoryModal'
import NamePromptModal from './NamePromptModal'
import { sanitizeTabName } from './playgroundTabs'

/** **Manage templates…** — the script templates: the files directly inside the templates folder (its own
 * setting, apart from the scripts folder — see `saveDirectory.ts`'s `DirectoryKind`). The counterpart of
 * **Manage profiles…**: add, rename and delete happen here at once; a template's code is edited on the same
 * kind of full page a profile's is (`onEditTemplate`), saved straight to its file. A template is loaded into
 * a tab with the tab's own **Load a template…** — which replaces the tab's code and leaves the tab saving to
 * its own file in the scripts folder, never to the template. */
export default function TemplatesModal({ onEditTemplate, onClose }: { onEditTemplate: (location: SaveLocation, name: string, code: string) => void; onClose: () => void }) {
  const [location, setLocation] = useState<SaveLocation | null | undefined>(undefined)
  const [files, setFiles] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [focused, setFocused] = useState(-1)
  const [changingFolder, setChangingFolder] = useState(false)
  const [adding, setAdding] = useState(false)
  const [renaming, setRenaming] = useState<string | null>(null)
  // The template a new tab starts with (the star), or null for an empty tab.
  const [defaultName, setDefaultName] = useState<string | null>(null)

  useEffect(() => {
    getDefaultTemplate().then(setDefaultName).catch(() => {})
  }, [])

  function changeDefault(name: string | null) {
    setDefaultName(name)
    setDefaultTemplate(name).catch((e) => setError(e instanceof Error ? e.message : String(e)))
  }

  useEffect(() => {
    let cancelled = false
    getSaveDirectory('templates').then((loc) => {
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

  async function edit(name: string) {
    if (!location) return
    setError(null)
    try {
      onEditTemplate(location, name, await readSavedFile(location, name))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  async function remove(name: string) {
    if (!location) return
    setError(null)
    if (!(await confirm(`Delete the template "${name}"? Its file is deleted and can't be recovered afterward.`))) return
    try {
      await removeSavedFile(location, name)
      if (name === defaultName) changeDefault(null)
      await refresh(location)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const nested = changingFolder || adding || renaming !== null
  useModalListKeyboard({ count: files.length, focused, setFocused, onActivate: (i) => edit(files[i]), enabled: !nested })

  const validateName = (name: string) => {
    if (!name) return 'Type a name.'
    if (!sanitizeTabName(name)) return 'That name has no valid characters left.'
    return null
  }

  return (
    <Modal title="JS Playground — templates" onClose={onClose} wide>
      <p className="muted">
        A template is a script to start a tab from: <strong>Load a template…</strong> (in the tabs list) replaces a tab's code with it. The tab still
        saves to its own file in the scripts folder, never to the template.
      </p>
      {location ? (
        <p className="muted">
          Templates are in <strong>{location.path ? `${location.label}/${location.path}` : location.label}</strong>.{' '}
          <button type="button" className="link-button" onClick={() => setChangingFolder(true)}>
            Change…
          </button>
        </p>
      ) : location === null ? (
        <p className="muted">No templates folder chosen yet.</p>
      ) : (
        <p className="muted">Loading…</p>
      )}
      {defaultName && files.includes(defaultName) ? (
        <p className="status-banner">New tabs start with "{defaultName}". Press its star again to start them empty.</p>
      ) : null}
      {error && <div className="error-banner">{error}</div>}
      {location === null && (
        <div className="toolbar-actions">
          <IconButton icon={FolderOpen} label="Choose a folder…" onClick={() => setChangingFolder(true)} />
        </div>
      )}
      {location && (
        <ul className="window-list">
          {files.length === 0 ? (
            <li className="muted">No templates in this folder yet.</li>
          ) : (
            files.map((name, i) => (
              <li key={name} className="window-item" {...kbdItem(focused, i, setFocused)}>
                <div className="window-item-row">
                  <button type="button" className="entry-name window-item-main link-button" onClick={() => edit(name)}>
                    {name}
                  </button>
                  <span className="row-actions">
                    <IconButton
                      icon={Star}
                      label={name === defaultName ? 'Stop starting new tabs with this template' : 'Start every new tab with this template'}
                      onClick={() => changeDefault(name === defaultName ? null : name)}
                      className={name === defaultName ? 'js-playground-profile-active' : undefined}
                    />
                    <IconButton icon={Pencil} label={`Edit "${name}"`} onClick={() => edit(name)} />
                    <IconButton icon={TextCursorInput} label={`Rename "${name}"`} onClick={() => setRenaming(name)} />
                    <IconButton icon={Trash2} label={`Delete "${name}"`} onClick={() => remove(name)} />
                  </span>
                </div>
              </li>
            ))
          )}
        </ul>
      )}
      <div className="dialog-actions">
        <button type="button" onClick={onClose}>
          Close
        </button>
        <button type="button" className="primary" onClick={() => setAdding(true)} disabled={!location}>
          <Plus size={14} aria-hidden="true" /> Add a template…
        </button>
      </div>
      {changingFolder && (
        <SaveDirectoryModal
          kind="templates"
          current={location ?? null}
          onChoose={(picked) => {
            setLocation(picked)
            refresh(picked)
          }}
          onClose={() => setChangingFolder(false)}
        />
      )}
      {adding && location && (
        <NamePromptModal
          title="New template"
          label="Name"
          validate={validateName}
          onSubmit={async (name) => {
            const fileName = fileNameForTabName(sanitizeTabName(name))
            if (await savedFileExists(location, fileName)) throw new Error(`"${fileName}" already exists in that folder. Choose another name.`)
            await writeSavedFile(location, fileName, '')
            setAdding(false)
            onEditTemplate(location, fileName, '')
          }}
          onClose={() => setAdding(false)}
        />
      )}
      {renaming && location && (
        <NamePromptModal
          title="Rename this template"
          label="Name"
          initialValue={renaming.replace(/\.(js|mjs|cjs)$/i, '')}
          validate={validateName}
          onSubmit={async (name) => {
            const fileName = fileNameForTabName(sanitizeTabName(name))
            if (fileName !== renaming) {
              const sameFileOtherCase = fileName.toLowerCase() === renaming.toLowerCase()
              if (!sameFileOtherCase && (await savedFileExists(location, fileName))) {
                throw new Error(`"${fileName}" already exists in that folder. Choose another name.`)
              }
              await renameSavedFile(location, renaming, fileName)
              if (renaming === defaultName) changeDefault(fileName)
            }
            setRenaming(null)
            await refresh(location)
          }}
          onClose={() => setRenaming(null)}
        />
      )}
    </Modal>
  )
}
