import { useEffect, useState } from 'react'
import { api, errorText, type Entry } from '../api.ts'
import { go } from '../router.ts'
import { useDataVersion } from '../syncStatus.ts'
import { isConflictCopy } from '../text.ts'
import { draftKey, getDraft } from '../drafts.ts'
import Header from '../components/Header.tsx'
import MarkdownView from '../components/MarkdownView.tsx'

/** One entry, its description shown as rich text. */
export default function EntryView({ index, file }: { index: number; file: string }) {
  const [entry, setEntry] = useState<Entry | null>(null)
  const [error, setError] = useState('')
  const dataVersion = useDataVersion()

  useEffect(() => {
    api
      .readEntry(index, file)
      .then((e) => {
        setEntry(e)
        setError('')
      })
      .catch((e) => setError(errorText(e)))
  }, [index, file, dataVersion])

  const edit = () => go({ name: 'edit', index, file, word: '' })
  const hasDraft = !!getDraft(draftKey(index, file))

  return (
    <div className="screen">
      <Header title={entry?.word ?? ''}>
        {entry && (
          <button className="icon-button" aria-label="Edit" title="Edit" onClick={edit}>
            ✎
          </button>
        )}
      </Header>
      <main className="content">
        {error && <p className="error">{error}</p>}
        {hasDraft && (
          <button className="notice wide" onClick={edit}>
            You have unsaved changes to this entry. Continue editing →
          </button>
        )}
        {isConflictCopy(file) && (
          <p className="warning">
            This is the version another device had when both changed this entry. Merge what you need into the other “{entry?.word}”
            entry, then delete this one.
          </p>
        )}
        {entry && (
          <article className="entry">
            <h2 className="entry-word">{entry.word}</h2>
            <MarkdownView source={entry.description} />
          </article>
        )}
      </main>
    </div>
  )
}
