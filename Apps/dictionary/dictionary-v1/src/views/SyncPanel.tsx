import { useEffect, useState } from 'react'
import { api, errorText, type Language, type SyncReport } from '../api.ts'

/** Syncing with Filen: everything, or the languages ticked. */
export default function SyncPanel({ languages, connected, onClose, onSynced }: {
  languages: Language[]
  connected: boolean
  onClose: () => void
  onSynced: () => void
}) {
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState('')
  const [report, setReport] = useState<SyncReport | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    const unlisten = api.onSyncProgress(setProgress)
    return () => void unlisten.then((stop) => stop())
  }, [])

  const toggle = (index: number) => {
    const next = new Set(selected)
    if (next.has(index)) next.delete(index)
    else next.add(index)
    setSelected(next)
  }

  const run = async (indexes: number[] | null) => {
    setRunning(true)
    setReport(null)
    setError('')
    try {
      setReport(await api.sync(indexes))
      onSynced()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setRunning(false)
      setProgress('')
    }
  }

  return (
    <section className="card sync-panel">
      <div className="row space-between">
        <h2>Sync with Filen</h2>
        {!running && <button className="link-button" onClick={onClose}>Close</button>}
      </div>
      {!connected ? (
        <p>
          Connect a Filen account in <a href="#/settings">Settings</a> first.
        </p>
      ) : (
        <>
          <button className="primary wide" disabled={running} onClick={() => run(null)}>
            Sync everything
          </button>
          {languages.length > 0 && (
            <>
              <p className="muted small">…or only these languages:</p>
              <div className="checklist">
                {languages.map((l) => (
                  <label key={l.index} className="check">
                    <input type="checkbox" checked={selected.has(l.index)} disabled={running} onChange={() => toggle(l.index)} />
                    {l.name}
                  </label>
                ))}
              </div>
              <button className="wide" disabled={running || selected.size === 0} onClick={() => run([...selected].sort((a, b) => a - b))}>
                Sync {selected.size || ''} selected
              </button>
            </>
          )}
          <p className="muted small">
            Every change you make here is made in Filen too, right away. Sync to bring in what changed on your other devices.
          </p>
        </>
      )}
      {running && (
        <div className="progress">
          <span className="spinner" /> {progress || 'Syncing…'}
        </div>
      )}
      {error && <p className="error">{error}</p>}
      {report && <SyncSummary report={report} />}
    </section>
  )
}

function SyncSummary({ report }: { report: SyncReport }) {
  const changes = report.uploaded + report.downloaded + report.deletedHere + report.deletedInFilen
  return (
    <div className="sync-report">
      <p>
        <strong>Synced {report.languages} language{report.languages === 1 ? '' : 's'}.</strong>{' '}
        {changes === 0
          ? 'Everything was already up to date.'
          : [
              report.uploaded && `${report.uploaded} uploaded`,
              report.downloaded && `${report.downloaded} downloaded`,
              report.deletedHere && `${report.deletedHere} deleted here`,
              report.deletedInFilen && `${report.deletedInFilen} deleted in Filen`,
            ]
              .filter(Boolean)
              .join(', ') + '.'}
      </p>
      {report.conflicts.length > 0 && (
        <p className="warning">
          Changed on two devices, so both versions were kept (marked “conflict” in the list): {report.conflicts.join(', ')}.
        </p>
      )}
      {report.errors.length > 0 && (
        <div className="error">
          <p>Some things couldn't be synced:</p>
          <ul>
            {report.errors.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
