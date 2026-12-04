import { useCallback, useEffect, useState } from 'react'
import { api, errorText, type Language, type SettingsInfo } from '../api.ts'
import { go } from '../router.ts'
import { useDataVersion } from '../syncStatus.ts'
import Header from '../components/Header.tsx'
import ConfirmDialog from '../components/ConfirmDialog.tsx'
import SyncPanel from './SyncPanel.tsx'

/** The home screen: the languages. */
export default function LanguagesView() {
  const [languages, setLanguages] = useState<Language[] | null>(null)
  const [settings, setSettings] = useState<SettingsInfo | null>(null)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState<Language | 'new' | null>(null)
  const [syncOpen, setSyncOpen] = useState(false)
  const dataVersion = useDataVersion()

  const load = useCallback(async () => {
    try {
      const [langs, info] = await Promise.all([api.listLanguages(), api.getSettings()])
      setLanguages(langs)
      setSettings(info)
      setError('')
    } catch (e) {
      setError(errorText(e))
    }
  }, [])

  useEffect(() => void load(), [load, dataVersion])

  return (
    <div className="screen">
      <Header title="Ayran Dictionary" showBack={false}>
        <button className="icon-button" aria-label="Sync with Filen" title="Sync with Filen" onClick={() => setSyncOpen(!syncOpen)}>
          ⇅
        </button>
        <button className="icon-button" aria-label="Settings" title="Settings" onClick={() => go({ name: 'settings' })}>
          ⚙
        </button>
      </Header>
      <main className="content">
        {error && <p className="error">{error}</p>}
        {syncOpen && languages && (
          <SyncPanel languages={languages} connected={!!settings?.account} onClose={() => setSyncOpen(false)} onSynced={load} />
        )}
        {languages === null ? (
          <p className="muted">Loading…</p>
        ) : (
          <>
            {languages.length === 0 && editing === null && (
              <div className="empty">
                <p>No languages yet.</p>
                <p className="muted small">
                  Add the first one below, or connect Filen in Settings and sync to bring in a dictionary you already have.
                </p>
              </div>
            )}
            <ul className="list">
              {languages.map((l) =>
                editing !== 'new' && editing?.index === l.index ? (
                  <li key={l.index}>
                    <LanguageForm language={l} onDone={() => { setEditing(null); void load() }} />
                  </li>
                ) : (
                  <li key={l.index} className="list-item">
                    <button className="list-main" onClick={() => go({ name: 'language', index: l.index, query: '' })}>
                      <span className="item-title">{l.name}</span>
                      <span className="item-meta">
                        {l.code && <span className="badge">{l.code}</span>}
                        {l.entryCount} {l.entryCount === 1 ? 'entry' : 'entries'}
                      </span>
                      {l.problem && <span className="warning small">{l.problem}</span>}
                    </button>
                    <button className="icon-button" aria-label={`Edit ${l.name}`} onClick={() => setEditing(l)}>
                      ✎
                    </button>
                  </li>
                ),
              )}
            </ul>
            {editing === 'new' ? (
              <LanguageForm language={null} onDone={() => { setEditing(null); void load() }} />
            ) : (
              <button className="primary wide" onClick={() => setEditing('new')}>
                + Add a language
              </button>
            )}
          </>
        )}
      </main>
    </div>
  )
}

function LanguageForm({ language, onDone }: { language: Language | null; onDone: () => void }) {
  const [name, setName] = useState(language?.name ?? '')
  const [code, setCode] = useState(language?.code ?? '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const save = async () => {
    setBusy(true)
    setError('')
    try {
      if (language) await api.updateLanguage(language.index, name, code)
      else await api.createLanguage(name, code)
      onDone()
    } catch (e) {
      setError(errorText(e))
      setBusy(false)
    }
  }

  const remove = async () => {
    if (!language) return
    setConfirmDelete(false)
    setBusy(true)
    try {
      await api.deleteLanguage(language.index)
      onDone()
    } catch (e) {
      setError(errorText(e))
      setBusy(false)
    }
  }

  return (
    <form className="card form" onSubmit={(e) => { e.preventDefault(); void save() }}>
      <h2>{language ? 'Edit language' : 'New language'}</h2>
      <label>
        Name
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="English, Deutsch, 日本語…" autoFocus />
      </label>
      <label>
        Code <span className="muted small">(optional, sorts words the language's way: en, de, fr, ro…)</span>
        <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="en" autoCapitalize="none" autoCorrect="off" />
      </label>
      {error && <p className="error">{error}</p>}
      <div className="row">
        {language && (
          <button type="button" className="danger" disabled={busy} onClick={() => setConfirmDelete(true)}>
            Delete
          </button>
        )}
        <span className="spacer" />
        <button type="button" disabled={busy} onClick={onDone}>
          Cancel
        </button>
        <button type="submit" className="primary" disabled={busy || !name.trim()}>
          {language ? 'Save' : 'Add'}
        </button>
      </div>
      {confirmDelete && language && (
        <ConfirmDialog
          title={`Delete ${language.name}?`}
          confirmLabel="Delete"
          danger
          onConfirm={remove}
          onCancel={() => setConfirmDelete(false)}
        >
          <p>
            Its {language.entryCount} {language.entryCount === 1 ? 'entry is' : 'entries are'} deleted from this device, and the language
            goes to Filen's trash (from where it can be restored). Your other devices remove it at their next sync.
          </p>
        </ConfirmDialog>
      )}
    </form>
  )
}
