import { useEffect, useRef, useState } from 'react'
import { api, errorText, type EntrySummary } from '../api.ts'
import { back, backThenReplace, go } from '../router.ts'
import { normalize } from '../text.ts'
import { clearDraft, draftKey, getDraft, setDraft } from '../drafts.ts'
import Header from '../components/Header.tsx'
import ConfirmDialog from '../components/ConfirmDialog.tsx'
import MarkdownEditor from '../components/MarkdownEditor.tsx'
import MarkdownView from '../components/MarkdownView.tsx'

/** Writing a new entry (`file` = null) or changing one: the word, and the description in markdown. */
export default function EntryEditor({ index, file, initialWord }: { index: number; file: string | null; initialWord: string }) {
  const key = draftKey(index, file)
  const draft = getDraft(key)
  const [loaded, setLoaded] = useState(file === null || !!draft)
  const [word, setWord] = useState(draft?.word ?? initialWord)
  const [description, setDescription] = useState(draft?.description ?? '')
  // What "unchanged" means: the file's content, or, for a new entry, what it was opened with.
  const saved = useRef({ word: file === null ? initialWord : '', description: '' })
  const [restored] = useState(!!draft)
  const [others, setOthers] = useState<EntrySummary[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState(false)
  const [confirm, setConfirm] = useState<'discard' | 'delete' | null>(null)

  useEffect(() => {
    api.listEntries(index).then((list) => setOthers(list.filter((e) => e.file !== file))).catch(() => {})
    if (file !== null) {
      api
        .readEntry(index, file)
        .then((entry) => {
          saved.current = { word: entry.word, description: entry.description }
          if (!draft) {
            setWord(entry.word)
            setDescription(entry.description)
          }
          setLoaded(true)
        })
        .catch((e) => setError(errorText(e)))
    }
    // Loaded once per entry (the component is keyed by it).
  }, [index, file])

  const dirty = loaded && (word !== saved.current.word || description !== saved.current.description)

  // Leaving with unsaved changes (Android's back button, say) keeps them for next time, in memory.
  const latest = useRef({ word, description, dirty })
  latest.current = { word, description, dirty }
  useEffect(
    () => () => {
      if (latest.current.dirty) setDraft(key, { word: latest.current.word, description: latest.current.description })
    },
    [key],
  )

  const duplicate = word.trim() ? others.find((e) => normalize(e.word) === normalize(word.trim())) : undefined

  const save = async () => {
    setBusy(true)
    setError('')
    try {
      const newFile = await api.saveEntry(index, file, word, description)
      latest.current.dirty = false
      clearDraft(key)
      backThenReplace({ name: 'entry', index, file: newFile })
    } catch (e) {
      setError(errorText(e))
      setBusy(false)
    }
  }

  const discard = () => {
    latest.current.dirty = false
    clearDraft(key)
    back()
  }

  const remove = async () => {
    if (file === null) return
    setConfirm(null)
    setBusy(true)
    try {
      await api.deleteEntry(index, file)
      latest.current.dirty = false
      clearDraft(key)
      window.history.go(-2) // past the entry that no longer exists, back to the list
    } catch (e) {
      setError(errorText(e))
      setBusy(false)
    }
  }

  return (
    <div className="screen editor-screen">
      <Header title={file === null ? 'New entry' : 'Edit entry'}>
        <button className="icon-button" aria-label={preview ? 'Edit' : 'Preview'} title={preview ? 'Edit' : 'Preview'} onClick={() => setPreview(!preview)}>
          {preview ? '✎' : '👁'}
        </button>
      </Header>
      <main className="content editor-content">
        {error && <p className="error">{error}</p>}
        {restored && <p className="notice">Your unsaved changes from before were restored.</p>}
        <label className="word-field">
          Word or expression
          <input value={word} onChange={(e) => setWord(e.target.value)} disabled={!loaded} placeholder="Word or expression" autoFocus={file === null && !word} />
        </label>
        {duplicate && (
          <p className="warning small">
            There already is an entry “{duplicate.word}”.{' '}
            <button className="link-button" onClick={() => go({ name: 'entry', index, file: duplicate.file })}>
              Open it
            </button>
          </p>
        )}
        {!loaded ? (
          <p className="muted">Loading…</p>
        ) : preview ? (
          <div className="card preview">
            <MarkdownView source={description} />
          </div>
        ) : (
          <MarkdownEditor value={description} onChange={setDescription} placeholder="Description, in markdown: type or paste it here." />
        )}
      </main>
      <footer className="footer-bar">
        {file !== null && (
          <button className="danger" disabled={busy} onClick={() => setConfirm('delete')}>
            Delete
          </button>
        )}
        <span className="spacer" />
        <button disabled={busy} onClick={() => (dirty ? setConfirm('discard') : discard())}>
          Cancel
        </button>
        <button className="primary" disabled={busy || !loaded || !word.trim() || (file !== null && !dirty)} onClick={save}>
          Save
        </button>
      </footer>
      {confirm === 'discard' && (
        <ConfirmDialog title="Discard your changes?" confirmLabel="Discard" danger onConfirm={discard} onCancel={() => setConfirm(null)} />
      )}
      {confirm === 'delete' && (
        <ConfirmDialog title={`Delete “${saved.current.word}”?`} confirmLabel="Delete" danger onConfirm={remove} onCancel={() => setConfirm(null)}>
          <p>The next sync deletes it in Filen too (to Filen's trash).</p>
        </ConfirmDialog>
      )}
    </div>
  )
}
