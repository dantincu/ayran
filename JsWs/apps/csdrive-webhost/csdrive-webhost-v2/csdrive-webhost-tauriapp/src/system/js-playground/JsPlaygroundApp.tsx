import { useCallback, useEffect, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { ArrowLeft, Eraser, HelpCircle, Layers, Play, RotateCcw, Save } from 'lucide-react'
import CodeEditor from '../../components/CodeEditor'
import type { CodeEditorHandle } from '../../components/CodeEditor'
import ConsoleValue from '../../components/ConsoleValue'
import IconButton from '../../components/IconButton'
import Modal from '../../components/Modal'
import { getAppState, setAppState } from '../../lib/appState'
import { runScript } from '../../lib/scriptTagRunner'
import { readTextFile } from '../../lib/fs'
import { filenReadFile } from '../../lib/filen'
import { getAyranGlobalName } from '../../lib/ayranGlobalName'
import { confirm } from '../../lib/dialogs'
import { isTypingTarget } from '../../lib/keyboard'
import { loadJsPlaygroundProfiles, saveJsPlaygroundProfiles, type JsPlaygroundProfile, type JsPlaygroundProfiles } from '../../lib/jsPlaygroundProfiles'
import ProfilesModal from './ProfilesModal'
import TerminalPanel from './TerminalPanel'
import type { TerminalHandle, TerminalKeyEvent } from './TerminalPanel'

const CODE_KEY = 'jsPlayground.code'
/** Written a moment after the last keystroke, the same debounce (and reasoning — a keystroke shouldn't
 * mean a round trip) `NoteEditPage.tsx`'s own draft-saving already uses. */
const SAVE_DEBOUNCE_MS = 600
/** Caps the output the same way the app's own internal clipboard caps its stack — a runaway `setInterval`
 * printing forever shouldn't grow this without bound. Applies to a prompt entry (below) too, not just a
 * plain log line — the same reason, the same risk. */
const MAX_OUTPUT_ENTRIES = 2000

const DEFAULT_CODE = "// Type JavaScript here, then press Run (or Ctrl+Shift+Enter).\nconsole.log('Hello, world!')\n"

type OutputKind = 'log' | 'info' | 'warn' | 'error' | 'debug'

interface LogEntry {
  id: number
  kind: OutputKind
  /** The call's own raw arguments, not a pre-flattened string — kept this way so the output pane can show
   * each one through `ConsoleValue` (an interactive, expandable tree for an object/array, exactly like a
   * real devtools console) rather than a JSON.stringify'd string that silently drops a function-valued
   * property (see `lib/consoleInspect.ts`'s own doc comment for the exact bug this replaces). */
  args: unknown[]
}

/** The three interactive "read" calls (below) each show as one more entry in the same output pane a plain
 * `console.log` line already appears in — "besides the ability to add log lines via console.*, let's also
 * add the ability to add prompt lines," asked for directly. `done` is false while its own input is still
 * live and waiting; once answered it shows `display` instead — the same "echo what was typed, then move
 * on" a real terminal's own readline already does. */
interface PromptEntry {
  id: number
  kind: 'prompt-key' | 'prompt-line' | 'prompt-text'
  done: boolean
  display?: string
}

type Entry = LogEntry | PromptEntry

function isPromptEntry(entry: Entry): entry is PromptEntry {
  return entry.kind === 'prompt-key' || entry.kind === 'prompt-line' || entry.kind === 'prompt-text'
}

function appendCapped(prev: Entry[], entry: Entry): Entry[] {
  const next = prev.length >= MAX_OUTPUT_ENTRIES ? prev.slice(prev.length - MAX_OUTPUT_ENTRIES + 1) : prev.slice()
  next.push(entry)
  return next
}

interface KeyResult {
  key: string
  code: string
  ctrlKey: boolean
  shiftKey: boolean
  altKey: boolean
  metaKey: boolean
}

/** A pure modifier press on its own (holding Shift, say) never resolves `readKey()` by itself — the same
 * "wait for an actual key, report what was held at the time" behavior a real "press any key" prompt already
 * has: holding Shift then pressing A resolves as Shift+A, not as a bare Shift the instant it goes down. */
const MODIFIER_ONLY_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'ContextMenu', 'NumLock', 'ScrollLock', 'OS'])

function formatKeyResult(k: KeyResult): string {
  const mods = [k.ctrlKey && 'Ctrl', k.shiftKey && 'Shift', k.altKey && 'Alt', k.metaKey && 'Meta'].filter(Boolean) as string[]
  const label = k.key === ' ' ? 'Space' : k.key
  return [...mods, label].join('+')
}

/** The JS Playground's own page — see CLAUDE.md's "JS Playground" for the whole feature and its trust
 * model. A code editor, an output pane showing whatever the code prints (via `console.*`, plus uncaught
 * errors and unhandled promise rejections, plus the three interactive "read" calls below), a fully
 * controllable terminal-like panel the running code alone decides what to do with, a Run action that —
 * exactly as asked for — executes the typed code by inserting it as a real `<script>` element (no `eval`,
 * no sandboxing, no separate realm — the code runs with this window's own, ordinary rights), and a set of
 * named **profiles** whose code can run automatically whenever a new playground window opens. */
export default function JsPlaygroundApp() {
  const [code, setCodeState] = useState<string | null>(null)
  const [entries, setEntries] = useState<Entry[]>([])
  const [profiles, setProfiles] = useState<JsPlaygroundProfiles | null>(null)
  const [profilesModalOpen, setProfilesModalOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  // The configured name of the shared `window.<name>` namespace object `jsPlayground` lives under (default
  // `"ayran"`, admin-configurable — see `lib/ayranGlobalName.ts`) — read once, purely so the help text and
  // the toolbar hint can show the *real*, current name rather than a hardcoded one that could drift from it.
  const [ayranName, setAyranName] = useState('ayran')
  // The profile currently open in the dedicated editor view (below) — a *draft*, not the live list entry,
  // so editing can be discarded without touching what's actually saved until Save is pressed.
  const [editingProfile, setEditingProfile] = useState<JsPlaygroundProfile | null>(null)
  const [editingOriginal, setEditingOriginal] = useState<JsPlaygroundProfile | null>(null)
  const editingProfileRef = useRef<JsPlaygroundProfile | null>(null)
  const editingOriginalRef = useRef<JsPlaygroundProfile | null>(null)
  const profilesRef = useRef<JsPlaygroundProfiles | null>(null)
  const codeRef = useRef('')
  const saveTimer = useRef<number | null>(null)
  const nextEntryId = useRef(0)
  const outputRef = useRef<HTMLDivElement | null>(null)
  const jsEditorRef = useRef<CodeEditorHandle>(null)
  const terminalRef = useRef<TerminalHandle>(null)
  // One pending `resolve` per still-unanswered prompt entry, keyed by the entry's own id — a plain ref, not
  // state: nothing about the resolve function itself is ever rendered, only looked up once, when its entry
  // is finally answered.
  const pendingPromptsRef = useRef<Map<number, (value: unknown) => void>>(new Map())

  const pushEntry = useCallback((kind: OutputKind, args: unknown[]) => {
    setEntries((prev) => appendCapped(prev, { id: nextEntryId.current++, kind, args }))
  }, [])

  // The shared machinery behind `jsPlayground.readKey/readLine/readText` (below): append one new, not-yet-
  // answered prompt entry and hand back a Promise that resolves — with whatever `completePrompt` is later
  // given for this exact entry — once the person actually answers it through the real input the entry's own
  // row renders. Generic over the result type (a `KeyResult` for readKey, a plain string for the other two).
  const requestPrompt = useCallback(<T,>(kind: PromptEntry['kind']): Promise<T> => {
    return new Promise<T>((resolve) => {
      const id = nextEntryId.current++
      pendingPromptsRef.current.set(id, resolve as (value: unknown) => void)
      setEntries((prev) => appendCapped(prev, { id, kind, done: false }))
    })
  }, [])

  // Called by a prompt row's own input the moment the person answers it (Enter for readLine, Shift+Enter
  // for readText, any real key for readKey) — resolves that one entry's own Promise and turns the entry
  // itself from a live input into the submitted value's own echo, the same "ask once, then show what was
  // answered" shape a real readline already has.
  const completePrompt = useCallback((id: number, result: unknown, display: string) => {
    const resolve = pendingPromptsRef.current.get(id)
    pendingPromptsRef.current.delete(id)
    resolve?.(result)
    setEntries((prev) => prev.map((e) => (e.id === id ? { ...e, done: true, display } : e)))
  }, [])

  const readKey = useCallback(() => requestPrompt<KeyResult>('prompt-key'), [requestPrompt])
  const readLine = useCallback(() => requestPrompt<string>('prompt-line'), [requestPrompt])
  const readText = useCallback(() => requestPrompt<string>('prompt-text'), [requestPrompt])

  // Loads the persisted code once; a fresh install (nothing saved yet) starts from a small, working example
  // rather than a blank box, so the Run button and its shortcut have something to show off immediately.
  useEffect(() => {
    let cancelled = false
    getAppState<string>(CODE_KEY).then((saved) => {
      if (cancelled) return
      const initial = saved ?? DEFAULT_CODE
      codeRef.current = initial
      setCodeState(initial)
    })
    return () => {
      cancelled = true
    }
  }, [])

  // Saves a moment after the last keystroke, and flushes immediately if the window closes mid-debounce —
  // the same shape `NoteEditPage.tsx`'s own draft-saving already uses, for the same reason. Also what
  // `jsPlayground.setCode(...)` calls — "the js code can modify itself," asked for directly — so a script
  // that rewrites its own source goes through the exact same path a person's own typing already does: the
  // editor shows the new text, and it's persisted the same debounced way.
  const handleChange = useCallback((value: string) => {
    codeRef.current = value
    setCodeState(value)
    if (saveTimer.current != null) window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => {
      saveTimer.current = null
      setAppState(CODE_KEY, value).catch(() => {})
    }, SAVE_DEBOUNCE_MS)
  }, [])
  useEffect(
    () => () => {
      if (saveTimer.current != null) {
        window.clearTimeout(saveTimer.current)
        setAppState(CODE_KEY, codeRef.current).catch(() => {})
      }
    },
    [],
  )

  // Sets up the globals a running script can call back into (see `lib/scriptTagRunner.ts`'s own doc comment
  // for `run`'s exact semantics), then loads the saved profiles and — if one is starred as the one that runs
  // automatically — runs its code once, right away: "whenever a new playground is opened," the same thing a
  // reload of this same page already means (there's no separate "has the init already run this session" flag
  // to track — a reload is as much "opening a fresh playground" as a brand-new window is). Deliberately one
  // combined effect, not two: the global has to exist *before* the profile's own code could possibly try to
  // call back into it.
  //
  // `jsPlayground` is a property of the shared `window.<name>` namespace (default `"ayran"`, the same object
  // `markdown.rs`'s own bootstrap script creates for its own, unrelated purpose — `window.ayran = window.ayran
  // || {}` — reused here rather than a second bare global of its own, asked for directly: "the jsPlayground
  // object should not be a global object, but live as a property on the ayran global object"), **not** a bare
  // `window.jsPlayground` — the namespace's own name has to be fetched first (`getAyranGlobalName`, the
  // generic `get_global_setting` read every window already has, since the dedicated `get_ayran_global_name`
  // command is admin-only at the capability level and would be refused outright for this window).
  //
  // `terminal` wraps `terminalRef` fresh, every call reading `terminalRef.current` at call time (never a
  // stale snapshot) — the panel mounts a moment after this effect runs, so a call made the instant the
  // namespace exists would otherwise race the ref not being attached yet; reading it lazily, per call, is
  // what makes that race harmless.
  useEffect(() => {
    let cancelled = false
    let namespaceName: string | null = null
    const terminal = {
      resize: (cols: number, rows: number) => terminalRef.current?.resize(cols, rows),
      setCell: (row: number, col: number, ch?: string, fg?: string, bg?: string) => terminalRef.current?.setCell(row, col, ch, fg, bg),
      getCell: (row: number, col: number) => terminalRef.current?.getCell(row, col) ?? null,
      clear: (fg?: string, bg?: string) => terminalRef.current?.clear(fg, bg),
      setCaret: (row: number, col: number) => terminalRef.current?.setCaret(row, col),
      showCaret: (show: boolean) => terminalRef.current?.showCaret(show),
      setSelection: (startRow: number, startCol: number, endRow: number, endCol: number) => terminalRef.current?.setSelection(startRow, startCol, endRow, endCol),
      clearSelection: () => terminalRef.current?.clearSelection(),
      getSize: () => terminalRef.current?.getSize() ?? { cols: 0, rows: 0 },
      focus: () => terminalRef.current?.focus(),
      onKeyDown: (handler: (e: TerminalKeyEvent) => void) => terminalRef.current?.onKeyDown(handler) ?? (() => {}),
    }
    const playground = {
      run: runScript,
      readFile: (root: string, path: string) => readTextFile(root, path),
      readFilenFile: (userId: number, path: string) => filenReadFile(userId, path).then((bytes) => new TextDecoder().decode(bytes)),
      setCode: (value: string) => handleChange(value),
      readKey,
      readLine,
      readText,
      terminal,
    }

    getAyranGlobalName()
      .then((name) => {
        if (cancelled) return
        namespaceName = name
        setAyranName(name)
        const w = window as unknown as Record<string, Record<string, unknown> | undefined>
        const namespace = w[name] ?? {}
        namespace.jsPlayground = playground
        w[name] = namespace

        return loadJsPlaygroundProfiles().then((loaded) => {
          if (cancelled) return
          setProfiles(loaded)
          const active = loaded.profiles.find((p) => p.id === loaded.activeId)
          if (active) runScript(active.code)
        })
      })
      .catch(() => {})

    return () => {
      cancelled = true
      if (namespaceName) {
        const w = window as unknown as Record<string, Record<string, unknown> | undefined>
        // Only this app's own property — the namespace object itself may hold other things too (today
        // nothing else does, in this particular window, but it's never this page's to delete wholesale).
        if (w[namespaceName]) delete w[namespaceName]!.jsPlayground
      }
    }
  }, [handleChange, readKey, readLine, readText])

  // Console interception and uncaught-error/unhandled-rejection capture both stay active for this page's
  // whole lifetime, not just while a run is in flight — a `setTimeout`/`setInterval`/`.then()` the typed
  // code schedules keeps printing (or can keep failing) long after Run returns, and that output is just as
  // much "stuff printed by the javascript code" as what happens synchronously. Forwards to the real
  // `console` too (not a silent override) so DevTools still sees everything, same as the admin-app's own
  // code-snippet injection already does for its own scripts.
  useEffect(() => {
    const original = {
      log: console.log.bind(console),
      info: console.info.bind(console),
      warn: console.warn.bind(console),
      error: console.error.bind(console),
      debug: console.debug.bind(console),
    }
    console.log = (...args: unknown[]) => {
      original.log(...args)
      pushEntry('log', args)
    }
    console.info = (...args: unknown[]) => {
      original.info(...args)
      pushEntry('info', args)
    }
    console.warn = (...args: unknown[]) => {
      original.warn(...args)
      pushEntry('warn', args)
    }
    console.error = (...args: unknown[]) => {
      original.error(...args)
      pushEntry('error', args)
    }
    console.debug = (...args: unknown[]) => {
      original.debug(...args)
      pushEntry('debug', args)
    }

    function onError(e: ErrorEvent) {
      pushEntry('error', [e.error !== undefined ? e.error : e.message])
    }
    function onRejection(e: PromiseRejectionEvent) {
      pushEntry('error', ['Unhandled promise rejection:', e.reason])
    }
    window.addEventListener('error', onError)
    window.addEventListener('unhandledrejection', onRejection)

    return () => {
      console.log = original.log
      console.info = original.info
      console.warn = original.warn
      console.error = original.error
      console.debug = original.debug
      window.removeEventListener('error', onError)
      window.removeEventListener('unhandledrejection', onRejection)
    }
  }, [pushEntry])

  // Keeps the output pane scrolled to whatever just printed, the same "follow the newest line" behaviour
  // any console/terminal has.
  useEffect(() => {
    const el = outputRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [entries])

  // The top-level Run action: clears the pane first (the one place in this file that does — a nested
  // `jsPlayground.run(...)` call, or a profile's own auto-run, never clears what's already printed, only
  // this one, the person's own explicit "start over" gesture). `runScript` itself is what actually replaces
  // whatever script element is currently inserted, whether that was a profile's own init code, an earlier
  // Run, or a nested call — see its own doc comment. Clearing does **not** resolve or reject whatever prompt
  // was still pending — a disclosed, accepted gap (see CLAUDE.md): the old script's own `await
  // jsPlayground.readLine()` is left hanging, the same way an old `setInterval` it scheduled is already left
  // running after a fresh Run, undisturbed by this file's own existing design.
  const run = useCallback(() => {
    const src = codeRef.current
    if (!src.trim()) return
    setEntries([])
    nextEntryId.current = 0
    runScript(src)
  }, [])

  // Ctrl+Shift+Enter, not the more common bare Ctrl+Enter — checked directly against the actual bundled
  // editors before picking it: CodeMirror's `basicSetup` binds `Mod-Enter` to `insertBlankLine` by default
  // (`@codemirror/commands`'s `defaultKeymap`), so a plain Ctrl+Enter would also insert a blank line in the
  // editor on top of running the code on Android/mobile. Ctrl+Shift+Enter isn't claimed by anything in
  // either bundled editor (Monaco's bare `editor.api` core ships none of its contrib keybindings — see
  // `MonacoCodeEditor.tsx`'s own doc comment — and CodeMirror's bundled keymaps have no `Shift-Mod-Enter`
  // entry either), so the window-level listener here is the only thing that ever reacts to it. Ignored while
  // the profile editor view is open — that one has its own Ctrl+S, and Ctrl+Shift+Enter there would run the
  // *main* editor's code behind it, not the profile being edited — and while a prompt's own live input has
  // the focus (`isTypingTarget`), so answering a `readLine()`/`readText()` prompt can never accidentally
  // re-run the whole script out from under its own still-pending Promise.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (editingProfileRef.current || isTypingTarget(e.target)) return
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key === 'Enter') {
        e.preventDefault()
        run()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [run])

  // Ctrl+Alt+1/2/3 focus the editor / the terminal panel / the output pane — asked for directly ("shortcuts
  // for focusing each of the 3 panels"). Checked directly, the same way Ctrl+Shift+Enter above already was,
  // against both bundled editors' real keymaps before picking it: neither Monaco's bare core nor
  // CodeMirror's bundled `@codemirror/commands` keymap binds anything on Ctrl+Alt+1/2/3. Registered on the
  // *capture* phase — the same "must win regardless of what currently has the focus" guarantee this app's
  // own keyboard-handling history already established for a shortcut meant to reach across widgets (CLAUDE.md's
  // "ArrowDown/ArrowUp between a page's own top row...") — even though nothing here is actually known to
  // conflict with it, so the shortcut can't ever be shadowed by a future change to either editor's keymap.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (editingProfileRef.current) return
      if (!(e.ctrlKey || e.metaKey) || !e.altKey || e.shiftKey) return
      if (e.key === '1') {
        e.preventDefault()
        jsEditorRef.current?.focus()
      } else if (e.key === '2') {
        e.preventDefault()
        terminalRef.current?.focus()
      } else if (e.key === '3') {
        e.preventDefault()
        outputRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])

  function openProfileEditor(profile: JsPlaygroundProfile) {
    setProfilesModalOpen(false)
    setEditingProfile({ ...profile })
    setEditingOriginal({ ...profile })
  }

  const profileDirty = !!editingProfile && !!editingOriginal && (editingProfile.name !== editingOriginal.name || editingProfile.code !== editingOriginal.code)

  // Kept in sync on every render (a plain assignment, not an effect — there's nothing to react to, just a
  // value a stable callback below needs to read without being recreated on every keystroke): the same
  // reason `codeRef`/`handleChange` above avoid re-registering the Ctrl+Shift+Enter listener on every
  // keystroke, applied here so editing a profile's code doesn't churn the Ctrl+S listener the same way.
  editingProfileRef.current = editingProfile
  editingOriginalRef.current = editingOriginal
  profilesRef.current = profiles

  const closeProfileEditor = useCallback(async () => {
    const dirty = !!editingProfileRef.current && !!editingOriginalRef.current && (editingProfileRef.current.name !== editingOriginalRef.current.name || editingProfileRef.current.code !== editingOriginalRef.current.code)
    if (dirty && !(await confirm('Discard your unsaved changes to this profile?'))) return
    setEditingProfile(null)
    setEditingOriginal(null)
    setProfilesModalOpen(true)
  }, [])

  const discardProfileEdits = useCallback(() => {
    if (editingOriginalRef.current) setEditingProfile({ ...editingOriginalRef.current })
  }, [])

  const saveProfileEdits = useCallback(async () => {
    const current = editingProfileRef.current
    const currentProfiles = profilesRef.current
    if (!currentProfiles || !current) return
    const trimmedName = current.name.trim() || 'Untitled profile'
    const saved = { ...current, name: trimmedName }
    const next = { ...currentProfiles, profiles: currentProfiles.profiles.map((p) => (p.id === saved.id ? saved : p)) }
    setProfiles(next)
    await saveJsPlaygroundProfiles(next)
    setEditingProfile(null)
    setEditingOriginal(null)
    setProfilesModalOpen(true)
  }, [])

  // Ctrl+S saves the profile being edited — the same shortcut every other text editor in this app already
  // answers to (CLAUDE.md: "Ctrl+S now saves in every text editor"). Mounted once (every callback it calls
  // is stable, reading the latest state through the refs above), and a no-op whenever nothing is being
  // edited — harmless, since nothing else in this page's normal view uses Ctrl+S.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (!editingProfileRef.current) return
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault()
        saveProfileEdits()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [saveProfileEdits])

  if (code === null) {
    return <div className="js-playground-status muted">Loading…</div>
  }

  if (editingProfile) {
    return (
      <div className="js-playground">
        <div className="js-playground-toolbar toolbar-actions js-playground-profile-header" data-primary-actions>
          <IconButton icon={ArrowLeft} label="Back to the profiles list" onClick={closeProfileEditor} />
          <input
            className="js-playground-profile-name"
            value={editingProfile.name}
            onChange={(e) => setEditingProfile({ ...editingProfile, name: e.target.value })}
            aria-label="This profile's name"
          />
          <IconButton icon={RotateCcw} label="Discard your unsaved changes" onClick={discardProfileEdits} disabled={!profileDirty} />
          <IconButton icon={Save} label="Save (Ctrl+S)" onClick={saveProfileEdits} disabled={!profileDirty} />
        </div>
        <div className="js-playground-panes">
          <div className="js-playground-pane js-playground-editor-pane js-playground-profile-pane">
            <CodeEditor value={editingProfile.code} onChange={(value) => setEditingProfile({ ...editingProfile, code: value })} fileName="profile.js" />
          </div>
        </div>
      </div>
    )
  }

  const activeProfile = profiles?.profiles.find((p) => p.id === profiles.activeId) ?? null

  return (
    <div className="js-playground">
      <div className="js-playground-toolbar toolbar-actions" data-primary-actions>
        <button type="button" className="js-playground-run" onClick={run} disabled={!code.trim()}>
          <Play size={14} aria-hidden="true" />
          Run
        </button>
        <IconButton icon={Eraser} label="Clear the output" onClick={() => setEntries([])} disabled={entries.length === 0} />
        <IconButton icon={Layers} label="Manage profiles…" onClick={() => setProfilesModalOpen(true)} />
        <IconButton icon={HelpCircle} label="What is this?" onClick={() => setHelpOpen(true)} />
        <span className="muted js-playground-hint">
          Ctrl+Shift+Enter runs the code{activeProfile ? ` · "${activeProfile.name}" runs automatically on open` : ''}
        </span>
      </div>
      <div className="js-playground-panes">
        <div className="js-playground-pane js-playground-editor-pane">
          <div className="js-playground-js-editor-wrap">
            <CodeEditor ref={jsEditorRef} value={code} onChange={handleChange} fileName="playground.js" />
          </div>
          <div className="js-playground-term-wrap">
            <TerminalPanel ref={terminalRef} />
          </div>
        </div>
        <div className="js-playground-pane js-playground-output-pane">
          <div className="js-playground-output" ref={outputRef} tabIndex={0} aria-label="Output and prompts">
            {entries.length === 0 ? (
              <p className="muted js-playground-output-empty">Nothing printed yet. Press Run (or Ctrl+Shift+Enter) to execute the code.</p>
            ) : (
              entries.map((entry) =>
                isPromptEntry(entry) ? (
                  <div key={entry.id} className="js-playground-output-entry js-playground-output-prompt">
                    <PromptRow entry={entry} onComplete={completePrompt} />
                  </div>
                ) : (
                  <div key={entry.id} className={`js-playground-output-entry js-playground-output-${entry.kind}`}>
                    {entry.args.map((arg, i) => (
                      <span key={i} className="js-playground-output-arg">
                        <ConsoleValue value={arg} topLevel />
                      </span>
                    ))}
                  </div>
                ),
              )
            )}
          </div>
        </div>
      </div>
      {profilesModalOpen && profiles && (
        <ProfilesModal
          profiles={profiles}
          onChange={(next) => {
            setProfiles(next)
            saveJsPlaygroundProfiles(next).catch(() => {})
          }}
          onEditProfile={openProfileEditor}
          onRunProfile={(profileCode) => runScript(profileCode)}
          onClose={() => setProfilesModalOpen(false)}
        />
      )}
      {helpOpen && (
        <Modal title="What is this?" onClose={() => setHelpOpen(false)}>
          <p>
            The code here runs with this window's own, ordinary rights — the same trust level as hand-authoring a <code>&lt;script&gt;</code> tag into a
            file you already control. Nothing is sandboxed: Run inserts your code as a real <code>&lt;script&gt;</code> element, and a profile's own code
            (Manage profiles…) runs the same way, automatically, whenever a new playground window opens.
          </p>
          <p>
            Everything any of that code can call, whether it's the main editor's, a profile's, or code run through one of these — all under{' '}
            <code>window.{ayranName}.jsPlayground</code> (the <code>{ayranName}</code> namespace is shared with other parts of the app and is renamed from
            Settings; <code>jsPlayground</code> below is for short):
          </p>
          <ul>
            <li>
              <code>{ayranName}.jsPlayground.run(code)</code> — runs a string of JavaScript the same way Run does (replacing whatever it most recently ran,
              the same "no `eval`" mechanism — see CLAUDE.md's "JS Playground").
            </li>
            <li>
              <code>{ayranName}.jsPlayground.setCode(code)</code> — replaces the text in the editor above (the code can rewrite itself; it keeps running
              until you press Run or call <code>run(...)</code> again).
            </li>
            <li>
              <code>{ayranName}.jsPlayground.readFile(root, path)</code> — reads a local file as text (<code>root</code> is <code>'user'</code> for the user
              folder, or a picked folder's own id).
            </li>
            <li>
              <code>{ayranName}.jsPlayground.readFilenFile(userId, path)</code> — reads a file from a connected Filen account as text.
            </li>
            <li>
              <code>{ayranName}.jsPlayground.readKey()</code> / <code>readLine()</code> / <code>readText()</code> — each shows an interactive line in the
              output pane and returns a <code>Promise</code>: <code>readKey()</code> resolves the instant any key is pressed, with its modifiers (
              <code>{'{ key, code, ctrlKey, shiftKey, altKey, metaKey }'}</code>); <code>readLine()</code> shows a one-line box and resolves on{' '}
              <strong>Enter</strong>, with what was typed; <code>readText()</code> shows a multi-line box and resolves on <strong>Shift+Enter</strong> (plain
              Enter adds a new line, same as usual).
            </li>
            <li>
              <code>{ayranName}.jsPlayground.terminal</code> — a fully controllable panel below the editor: <code>setCell(row, col, ch, fg, bg)</code>,{' '}
              <code>getCell(row, col)</code>, <code>clear(fg, bg)</code>, <code>resize(cols, rows)</code>, <code>setCaret(row, col)</code>,{' '}
              <code>showCaret(bool)</code>, <code>setSelection(startRow, startCol, endRow, endCol)</code>, <code>clearSelection()</code>,{' '}
              <code>getSize()</code>, <code>focus()</code>, and <code>onKeyDown(handler)</code> (returns an unsubscribe function) for every keypress while
              it has the focus. The panel does nothing on its own — no built-in caret movement, no echoing — it's exactly the kind of flexibility a
              terminal emulator has, with none of the behavior: what each key does is entirely up to the handler you register.
            </li>
          </ul>
          <p className="muted">
            Both <code>readFile</code> functions, and the three <code>read…</code> calls, return a <code>Promise</code>, and top-level <code>await</code>{' '}
            works: every run is a module script — so its top-level <code>const</code>/<code>let</code>/<code>var</code>/<code>function</code> declarations
            stay inside it (assign to <code>window</code> what a later run should see), it is in strict mode, and <code>this</code> is <code>undefined</code>
            . Everything else the Notes app can do is already reachable too, directly, through <code>window.__TAURI__.core.invoke(...)</code> — nothing here
            is sandboxed away from it.
          </p>
          <p className="muted">
            <strong>Ctrl+Alt+1</strong> / <strong>Ctrl+Alt+2</strong> / <strong>Ctrl+Alt+3</strong> focus the editor / the terminal panel / the output pane,
            from anywhere on this page.
          </p>
          <div className="dialog-actions">
            <button type="button" onClick={() => setHelpOpen(false)}>
              Close
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}

function PromptRow({ entry, onComplete }: { entry: PromptEntry; onComplete: (id: number, result: unknown, display: string) => void }) {
  if (entry.kind === 'prompt-key') return <PromptKeyRow entry={entry} onComplete={onComplete} />
  if (entry.kind === 'prompt-line') return <PromptLineRow entry={entry} onComplete={onComplete} />
  return <PromptTextRow entry={entry} onComplete={onComplete} />
}

function PromptKeyRow({ entry, onComplete }: { entry: PromptEntry; onComplete: (id: number, result: unknown, display: string) => void }) {
  const inputRef = useRef<HTMLInputElement | null>(null)
  useEffect(() => {
    if (!entry.done) inputRef.current?.focus()
  }, [entry.done])

  if (entry.done) {
    return (
      <span className="js-playground-prompt-done">
        <span className="muted">readKey() → </span>
        {entry.display}
      </span>
    )
  }

  function onKeyDown(e: ReactKeyboardEvent<HTMLInputElement>) {
    e.preventDefault()
    if (MODIFIER_ONLY_KEYS.has(e.key)) return
    const result: KeyResult = { key: e.key, code: e.code, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey }
    onComplete(entry.id, result, formatKeyResult(result))
  }

  return (
    <label className="js-playground-prompt-label">
      <span className="muted">readKey() — press any key…</span>
      <input ref={inputRef} className="js-playground-prompt-input" aria-label="Press any key" onKeyDown={onKeyDown} readOnly value="" />
    </label>
  )
}

function PromptLineRow({ entry, onComplete }: { entry: PromptEntry; onComplete: (id: number, result: unknown, display: string) => void }) {
  const [value, setValue] = useState('')
  const inputRef = useRef<HTMLInputElement | null>(null)
  useEffect(() => {
    if (!entry.done) inputRef.current?.focus()
  }, [entry.done])

  if (entry.done) {
    return (
      <span className="js-playground-prompt-done">
        <span className="muted">readLine() → </span>"{entry.display}"
      </span>
    )
  }

  return (
    <label className="js-playground-prompt-label">
      <span className="muted">readLine() —</span>
      <input
        ref={inputRef}
        className="js-playground-prompt-input"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            onComplete(entry.id, value, value)
          }
        }}
        aria-label="Type a line, then press Enter"
      />
    </label>
  )
}

function PromptTextRow({ entry, onComplete }: { entry: PromptEntry; onComplete: (id: number, result: unknown, display: string) => void }) {
  const [value, setValue] = useState('')
  const taRef = useRef<HTMLTextAreaElement | null>(null)
  useEffect(() => {
    if (!entry.done) taRef.current?.focus()
  }, [entry.done])

  if (entry.done) {
    return (
      <div className="js-playground-prompt-done">
        <span className="muted">readText() → </span>
        <pre className="js-playground-prompt-done-text">{entry.display}</pre>
      </div>
    )
  }

  return (
    <div className="js-playground-prompt-label js-playground-prompt-label-block">
      <span className="muted">readText() — Shift+Enter to submit</span>
      <textarea
        ref={taRef}
        className="js-playground-prompt-textarea"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && e.shiftKey) {
            e.preventDefault()
            onComplete(entry.id, value, value)
          }
        }}
        aria-label="Type text, then press Shift+Enter"
      />
    </div>
  )
}
