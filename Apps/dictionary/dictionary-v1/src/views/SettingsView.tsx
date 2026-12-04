import { useEffect, useState } from 'react'
import { api, errorText, type SettingsInfo } from '../api.ts'
import Header from '../components/Header.tsx'
import ConfirmDialog from '../components/ConfirmDialog.tsx'

/** Where the data is kept, and the Filen account it syncs with. */
export default function SettingsView() {
  const [info, setInfo] = useState<SettingsInfo | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    api.getSettings().then(setInfo).catch((e) => setError(errorText(e)))
  }, [])

  return (
    <div className="screen">
      <Header title="Settings" />
      <main className="content">
        {error && <p className="error">{error}</p>}
        {info && (
          <>
            <DataFolder info={info} onChange={setInfo} />
            <FilenAccount info={info} onChange={setInfo} />
            <RemoteFolder info={info} onChange={setInfo} />
            <section className="card">
              <h2>Where things are kept</h2>
              <ul className="small">
                <li>The dictionary is plain files in the data folder: a folder per language, a markdown file per entry.</li>
                <li>Filen's login (its keys, never your password) is in an encrypted file in the app's own folder, locked with a key kept by Android's Keystore.</li>
                <li>A small database in the app's own folder makes searching fast and remembers what was synced. It can always be rebuilt.</li>
              </ul>
            </section>
          </>
        )}
      </main>
    </div>
  )
}

type SectionProps = { info: SettingsInfo; onChange: (info: SettingsInfo) => void }

function DataFolder({ info, onChange }: SectionProps) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState<string | null | undefined>(undefined)

  const choose = async () => {
    setError('')
    setBusy(true)
    try {
      const picked = await api.pickDataFolder()
      if (picked) setPending(picked)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const apply = async (path: string | null) => {
    setPending(undefined)
    setBusy(true)
    setError('')
    try {
      onChange(await api.setDataFolder(path))
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card">
      <h2>Data folder</h2>
      <p className="path">{info.dataFolder}</p>
      <p className="muted small">{info.isDefaultFolder ? 'The default folder, inside the app’s own storage.' : 'A folder you chose.'}</p>
      {error && <p className="error">{error}</p>}
      <div className="row wrap">
        <button disabled={busy} onClick={choose}>
          Choose a folder…
        </button>
        {!info.isDefaultFolder && (
          <button disabled={busy} onClick={() => setPending(null)}>
            Use the default folder
          </button>
        )}
      </div>
      {pending !== undefined && (
        <ConfirmDialog title="Switch the data folder?" confirmLabel="Switch" onConfirm={() => apply(pending)} onCancel={() => setPending(undefined)}>
          <p className="path">{pending ?? 'The default folder'}</p>
          <p>
            Nothing is moved or deleted: the app simply uses that folder from now on. If it's empty, “Sync everything” fills it from
            Filen.
          </p>
        </ConfirmDialog>
      )}
    </section>
  )
}

function FilenAccount({ info, onChange }: SectionProps) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirmLogout, setConfirmLogout] = useState(false)

  const login = async () => {
    setBusy(true)
    setError('')
    try {
      onChange(await api.filenLogin(email, password, code.trim() || null))
      setPassword('')
      setCode('')
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const logout = async () => {
    setConfirmLogout(false)
    setBusy(true)
    setError('')
    try {
      onChange(await api.filenLogout())
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  if (info.account) {
    return (
      <section className="card">
        <h2>Filen account</h2>
        <p>
          Connected as <strong>{info.account}</strong>.
        </p>
        {error && <p className="error">{error}</p>}
        <button disabled={busy} onClick={() => setConfirmLogout(true)}>
          Disconnect
        </button>
        {confirmLogout && (
          <ConfirmDialog title="Disconnect from Filen?" confirmLabel="Disconnect" onConfirm={logout} onCancel={() => setConfirmLogout(false)}>
            <p>The saved login is deleted from this device. The dictionary stays here and in Filen.</p>
          </ConfirmDialog>
        )}
      </section>
    )
  }

  return (
    <form className="card form" onSubmit={(e) => { e.preventDefault(); void login() }}>
      <h2>Filen account</h2>
      <p className="muted small">Connect to sync the dictionary with your Filen drive. Your password is only used to log in; it isn't saved.</p>
      <label>
        Email
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" autoCapitalize="none" />
      </label>
      <label>
        Password
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
      </label>
      <label>
        Two-factor code <span className="muted small">(if you use one)</span>
        <input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" />
      </label>
      {error && <p className="error">{error}</p>}
      <button type="submit" className="primary" disabled={busy || !email.trim() || !password}>
        {busy ? 'Connecting…' : 'Connect'}
      </button>
    </form>
  )
}

function RemoteFolder({ info, onChange }: SectionProps) {
  const [path, setPath] = useState(info.remoteFolder)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const save = async () => {
    setBusy(true)
    setError('')
    try {
      const updated = await api.setRemoteFolder(path)
      setPath(updated.remoteFolder)
      onChange(updated)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="card form" onSubmit={(e) => { e.preventDefault(); void save() }}>
      <h2>Filen folder</h2>
      <p className="muted small">The folder in your Filen drive that mirrors the data folder. It is created by the first sync if it doesn't exist.</p>
      <input value={path} onChange={(e) => setPath(e.target.value)} autoCapitalize="none" autoCorrect="off" />
      {error && <p className="error">{error}</p>}
      <button type="submit" disabled={busy || path === info.remoteFolder}>
        Save
      </button>
    </form>
  )
}
