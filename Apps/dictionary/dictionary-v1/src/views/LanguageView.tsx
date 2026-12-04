import { useEffect, useMemo, useState } from 'react'
import { api, errorText, type EntrySummary, type Language } from '../api.ts'
import { go, replace } from '../router.ts'
import { useDataVersion } from '../syncStatus.ts'
import { collator, isConflictCopy, normalize } from '../text.ts'
import { draftKey, getDraft } from '../drafts.ts'
import Header from '../components/Header.tsx'

/** How many matches are shown at once (typing more narrows them down). */
const SHOWN = 200

/** One language: its entries, searchable. */
export default function LanguageView({ index, query }: { index: number; query: string }) {
  const [language, setLanguage] = useState<Language | null>(null)
  const [entries, setEntries] = useState<EntrySummary[] | null>(null)
  const [error, setError] = useState('')
  const [inDescriptions, setInDescriptions] = useState(false)
  const [descriptionMatches, setDescriptionMatches] = useState<Set<string>>(new Set())
  const dataVersion = useDataVersion()

  useEffect(() => {
    Promise.all([api.listLanguages(), api.listEntries(index)])
      .then(([langs, list]) => {
        setLanguage(langs.find((l) => l.index === index) ?? null)
        setEntries(list)
      })
      .catch((e) => setError(errorText(e)))
  }, [index, dataVersion])

  // Searching descriptions is the backend's (its index has them); a short pause lets typing finish first.
  useEffect(() => {
    if (!inDescriptions || !query.trim()) {
      setDescriptionMatches(new Set())
      return
    }
    const timer = setTimeout(() => {
      api.searchEntries(index, query, true).then((files) => setDescriptionMatches(new Set(files))).catch((e) => setError(errorText(e)))
    }, 250)
    return () => clearTimeout(timer)
  }, [index, query, inDescriptions])

  const sorter = useMemo(() => collator(language?.code ?? ''), [language])
  const q = normalize(query.trim())

  const matches = useMemo(() => {
    if (!entries) return []
    // Exact matches first, then words that start with the query, then the rest.
    const ranked: { entry: EntrySummary; rank: number }[] = []
    for (const entry of entries) {
      const word = normalize(entry.word)
      let rank = -1
      if (!q) rank = 0
      else if (word === q) rank = 0
      else if (word.startsWith(q)) rank = 1
      else if (word.includes(q)) rank = 2
      else if (descriptionMatches.has(entry.file)) rank = 3
      if (rank >= 0) ranked.push({ entry, rank })
    }
    ranked.sort((a, b) => a.rank - b.rank || sorter.compare(a.entry.word, b.entry.word) || a.entry.file.localeCompare(b.entry.file))
    return ranked.map((r) => r.entry)
  }, [entries, q, descriptionMatches, sorter])

  const exact = !!q && entries?.some((e) => normalize(e.word) === q)
  const newDraft = getDraft(draftKey(index, null))

  return (
    <div className="screen">
      <Header title={language?.name ?? 'Language'} subtitle={entries ? `${entries.length} ${entries.length === 1 ? 'entry' : 'entries'}` : undefined}>
        <button className="icon-button" aria-label="New entry" title="New entry" onClick={() => go({ name: 'edit', index, file: null, word: query.trim() })}>
          ＋
        </button>
      </Header>
      <div className="search-bar">
        <input
          type="search"
          value={query}
          placeholder="Search…"
          autoCapitalize="none"
          autoCorrect="off"
          onChange={(e) => replace({ name: 'language', index, query: e.target.value })}
        />
        <label className="check small">
          <input type="checkbox" checked={inDescriptions} onChange={(e) => setInDescriptions(e.target.checked)} />
          Descriptions too
        </label>
      </div>
      <main className="content">
        {error && <p className="error">{error}</p>}
        {newDraft && (
          <button className="notice wide" onClick={() => go({ name: 'edit', index, file: null, word: '' })}>
            You have an unsaved new entry “{newDraft.word || 'untitled'}”. Continue it →
          </button>
        )}
        {q && !exact && entries && (
          <button className="primary wide" onClick={() => go({ name: 'edit', index, file: null, word: query.trim() })}>
            + Add “{query.trim()}”
          </button>
        )}
        {entries === null ? (
          <p className="muted">Loading…</p>
        ) : matches.length === 0 ? (
          <p className="muted">{q ? 'Nothing found.' : 'No entries yet. Tap ＋ to add the first.'}</p>
        ) : (
          <ul className="list">
            {matches.slice(0, SHOWN).map((entry) => (
              <li key={entry.file} className="list-item">
                <button className="list-main" onClick={() => go({ name: 'entry', index, file: entry.file })}>
                  <span className="item-title">{entry.word}</span>
                  {isConflictCopy(entry.file) && <span className="badge warning-badge">conflict copy</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
        {matches.length > SHOWN && (
          <p className="muted small center">
            {matches.length - SHOWN} more… type a little more to narrow them down.
          </p>
        )}
      </main>
    </div>
  )
}
