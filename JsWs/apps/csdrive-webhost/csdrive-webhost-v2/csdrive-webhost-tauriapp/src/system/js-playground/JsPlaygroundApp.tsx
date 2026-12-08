import { useCallback, useEffect, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import { ArrowLeft, Columns3, Columns4, Eraser, FileCode2, HelpCircle, LayoutGrid, Layers, List, Pencil, Play, RotateCcw, Save, Undo2 } from 'lucide-react'
import CodeEditor from '../../components/CodeEditor'
import type { CodeEditorHandle } from '../../components/CodeEditor'
import ConsoleValue from '../../components/ConsoleValue'
import IconButton from '../../components/IconButton'
import Modal from '../../components/Modal'
import { getTabState, setTabState } from '../../lib/currentTabState'
import { runScript } from '../../lib/scriptTagRunner'
import { readTextFile } from '../../lib/fs'
import { filenReadFile } from '../../lib/filen'
import { getAyranGlobalName } from '../../lib/ayranGlobalName'
import { confirm } from '../../lib/dialogs'
import { isTypingTarget } from '../../lib/keyboard'
import { loadJsPlaygroundProfiles, saveJsPlaygroundProfiles, type JsPlaygroundProfile, type JsPlaygroundProfiles } from '../../lib/jsPlaygroundProfiles'
import ProfilesModal from './ProfilesModal'
import TerminalPanel from './TerminalPanel'
import { asTerminalSnapshot } from './TerminalPanel'
import type { TerminalHandle, TerminalKeyEvent, TerminalSnapshot } from './TerminalPanel'
import FourPanelGrid from './FourPanelGrid'
import type { ColHidden, DividerHidden, FourPanelGridHandle, FourPanelLayoutState, LayoutMode, RowHidden } from './FourPanelGrid'
import { isTabDirty, loadPlaygroundTabs, makeBlankTab, sanitizeTabName, savePlaygroundTabs, type PlaygroundTabsState, type SavedLocation } from './playgroundTabs'
import { fileNameForTabName, getSaveDirectory, listSavedFiles, readDefaultTemplate, pickNewSaveDirectory, readSavedFile, removeSavedFile, renameSavedFile, savedFileExists, writeSavedFile, type SaveLocation } from './saveDirectory'
import TabsModal from './TabsModal'
import NamePromptModal from './NamePromptModal'
import OpenFromFileModal from './OpenFromFileModal'
import CloseTabModal from './CloseTabModal'
import TemplatesModal from './TemplatesModal'

/** The combined `{mode, grid, row}` layout blob — "The sizes and toggle states of the 4 panels (along with
 * the aligned-horizontally mode)... persisted... just like the user-provided js-code" — one debounced-save
 * shape, under its own key so loading one doesn't have to wait on the other. Per **tab** (`lib/currentTabState.ts`),
 * like everything else this page persists. */
const LAYOUT_KEY = 'jsPlayground.layout'
/** The toolbar's layout button goes round the three layouts; for each one, what pressing it switches to. */
const NEXT_LAYOUT: Record<LayoutMode, { mode: LayoutMode; icon: typeof LayoutGrid; label: string }> = {
  grid: { mode: 'row', icon: Columns4, label: 'Switch to a single row of panels' },
  row: { mode: 'columns', icon: Columns3, label: 'Switch to three columns (the editor over the terminal, then the output, then the custom panel)' },
  columns: { mode: 'grid', icon: LayoutGrid, label: 'Switch to the 2×2 grid of panels' },
}
// Each playground tab's terminal contents (`TerminalSnapshot`, by tab id), saved like its unsaved code.
const TERMINALS_KEY = 'jsPlayground.terminals'
/** Written a moment after the last keystroke, the same debounce (and reasoning — a keystroke shouldn't
 * mean a round trip) `NoteEditPage.tsx`'s own draft-saving already uses. */
const SAVE_DEBOUNCE_MS = 600
/** Caps the output the same way the app's own internal clipboard caps its stack — a runaway `setInterval`
 * printing forever shouldn't grow this without bound. Applies to a prompt entry (below) too, not just a
 * plain log line — the same reason, the same risk. */
const MAX_OUTPUT_ENTRIES = 2000

type OutputKind = 'log' | 'info' | 'warn' | 'error' | 'debug'

interface LogEntry {
  id: number
  kind: OutputKind
  /** The call's own raw arguments, not a pre-flattened string — kept this way so the output pane can show
   * each one through `ConsoleValue` (an interactive, expandable tree for an object/array, exactly like a
   * real devtools console) rather than a JSON.stringify'd string that silently drops a function-valued
   * property (see `lib/consoleInspect.ts`'s own doc comment for the exact bug this replaces). */
  args: unknown[]
  /** Per argument, how many levels start expanded (`ConsoleValue`'s `expandTo`) — only set by the
   * `jsPlayground.console.log/info/warn/error/debug` calls; a plain `console.*` line has none, so all start collapsed. */
  expandTo?: number[]
}

/** The most levels `expandTo` may open (larger values, `Infinity` included, are capped to this): a
 * self-referencing value is already shown as `[Circular]` rather than expanded again, but a very deep, real
 * structure would still turn into that many nested DOM levels at once. */
const MAX_EXPAND_TO = 100

/** The real `console` methods, captured when this module loads — before the output pane's own overrides
 * replace them — so `jsPlayground.console.log/…` can still reach DevTools without going through (and printing twice
 * via) those overrides. */
const originalConsole: Record<OutputKind, (...args: unknown[]) => void> = {
  log: console.log.bind(console),
  info: console.info.bind(console),
  warn: console.warn.bind(console),
  error: console.error.bind(console),
  debug: console.debug.bind(console),
}

/** Splits the one array `jsPlayground.console.log/info/…` takes into the arguments to print and how far to expand
 * each. An element that isn't an object (a string, a number, `null`, a function…) is printed as it is, the
 * way `console.log` prints it; an object is a config — `value` is what gets printed and `expandTo` how many
 * levels of it start expanded. Anything other than an array is taken as a one-element array. */
function configuredLogArgs(items: unknown): { args: unknown[]; expandTo: number[] } {
  const list = Array.isArray(items) ? items : [items]
  const args: unknown[] = []
  const expandTo: number[] = []
  for (const item of list) {
    if (item !== null && typeof item === 'object') {
      const config = item as { value?: unknown; expandTo?: unknown }
      args.push(config.value)
      const levels = Number(config.expandTo)
      expandTo.push(levels > 0 ? Math.min(MAX_EXPAND_TO, Math.floor(levels)) : 0)
    } else {
      args.push(item)
      expandTo.push(0)
    }
  }
  return { args, expandTo }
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

/** The fourth, "fully customizable by the user-provided js code" panel — asked for directly: "a DOM node
 * that is created only once when the window loads and that DOM node's lifetime must be the same as the
 * window lifetime (so it will not be affected by react's lifetime)." **Now one such node per internal
 * playground tab**, not a single, page-wide singleton — "each tab will have its own... the same with the
 * other 2 panels," asked for directly, once internal tabs existed to need it. Kept in a module-level `Map`,
 * the same "lives for the window's lifetime, never recreated by React" philosophy the original one-node
 * design already had, just keyed by tab id now: a node is made lazily, the first time a given tab is ever
 * rendered, and dropped from the map (nothing more — there's no DOM reference left anywhere for the garbage
 * collector to keep it alive once that happens) only when that tab is actually **closed** — switching away
 * from a tab, or hiding it behind the profile editor's own full-page view, never touches this map at all.
 *
 * **A plain DOM node, not an iframe — the person's own question, answered directly, not assumed, before
 * internal tabs ever existed.** An iframe's whole purpose is *isolation*: a separate origin, a separate
 * `window`/`document`, a CSP boundary independent of the parent page. None of that applies here, because
 * there is no isolation to add in the first place: the running code already executes in this exact
 * document, with this exact `document` object, the same "no eval, no sandboxing, no separate realm" trust
 * model this whole feature has had since before this panel existed (see CLAUDE.md's "JS Playground"). */
const customPanelNodes = new Map<string, HTMLDivElement>()

function getOrCreateCustomPanelNode(tabId: string): HTMLDivElement {
  let node = customPanelNodes.get(tabId)
  if (!node) {
    node = document.createElement('div')
    node.className = 'js-playground-custom-panel-root'
    node.tabIndex = 0
    node.setAttribute('aria-label', 'Custom panel, fully controlled by the running JavaScript code')
    node.innerHTML = '<p class="muted js-playground-custom-panel-empty">Nothing here yet — fully controlled by the running JavaScript code (<code>jsPlayground.panel.root</code>).</p>'
    customPanelNodes.set(tabId, node)
  }
  return node
}

/** Attaches a given tab's own, persistent custom-panel node to wherever React currently renders this host —
 * never giving React any JSX children of its own, so its reconciler never has anything here to diff or
 * replace. Re-attaching is a no-op the moment it's already attached (checked directly, not assumed). */
function CustomPanelHost({ tabId }: { tabId: string }) {
  const attach = useCallback(
    (container: HTMLDivElement | null) => {
      if (!container) return
      const node = getOrCreateCustomPanelNode(tabId)
      if (node.parentElement !== container) container.appendChild(node)
    },
    [tabId],
  )
  return <div className="js-playground-custom-panel-wrap" ref={attach} />
}

/** The JS Playground's own page — see CLAUDE.md's "JS Playground" for the whole feature and its trust
 * model. A code editor, an output pane showing whatever the code prints (via `console.*`, plus uncaught
 * errors and unhandled promise rejections, plus the three interactive "read" calls below), a fully
 * controllable terminal-like panel the running code alone decides what to do with, a Run action that —
 * exactly as asked for — executes the typed code by inserting it as a real `<script>` element (no `eval`,
 * no sandboxing, no separate realm — the code runs with this window's own, ordinary rights), a set of named
 * **profiles** whose code can run automatically whenever a new playground window opens, and — asked for
 * directly, below — the playground's own internal **tabs**: several independent code/output/terminal/
 * custom-panel sets inside one window, switched between without ever losing any of their own state. */
export default function JsPlaygroundApp() {
  const [tabsState, setTabsState] = useState<PlaygroundTabsState | null>(null)
  const tabsStateRef = useRef<PlaygroundTabsState | null>(null)
  const [entriesByTab, setEntriesByTab] = useState<Record<string, Entry[]>>({})
  const [profiles, setProfiles] = useState<JsPlaygroundProfiles | null>(null)
  const [profilesModalOpen, setProfilesModalOpen] = useState(false)
  const [tabsModalOpen, setTabsModalOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  // The tab a `NamePromptModal`/`OpenFromFileModal`/`CloseTabModal` is currently acting on — a plain id,
  // since the modal itself is pure presentation and reads the tab's own current data fresh through
  // `tabsStateRef` at the moment it's actually needed, not a snapshot taken when the modal opened.
  // `closeAfter` is what makes "Save and close" on a *never-saved* tab actually close it: that path has to
  // defer saving to this very modal (a name, and maybe a folder, are needed first), so the close itself has
  // to wait for `onSubmit` to really finish — see `NamePromptModal`'s own `onSubmit` below, and the bug this
  // closes, found live: a first version checked dirtiness right after `saveTab` *returned*, which for a
  // never-saved tab is the instant the modal opens, not once a name has actually been typed and submitted —
  // so the file saved correctly, but the tab it belonged to was left open regardless.
  const [savePrompt, setSavePrompt] = useState<{ id: string; closeAfter: boolean } | null>(null)
  const [openingIntoTabId, setOpeningIntoTabId] = useState<string | null>(null)
  // The tab "Load a template…" is acting on — the template's code replaces the tab's, nothing else changes.
  const [templateIntoTabId, setTemplateIntoTabId] = useState<string | null>(null)
  const [templatesModalOpen, setTemplatesModalOpen] = useState(false)
  // The template open in the dedicated editor view — the profile editor's counterpart, saved to its file.
  const [editingTemplate, setEditingTemplate] = useState<{ location: SaveLocation; name: string; code: string; original: string } | null>(null)
  const editingTemplateRef = useRef<typeof editingTemplate>(null)
  const [closingTabId, setClosingTabId] = useState<string | null>(null)
  // The tab "Rename…" is acting on — asked for directly: "I should be able to manually change the title of a
  // tab after saving it for the first time." For a saved tab its file is renamed too (see the modal below).
  const [renamingTabId, setRenamingTabId] = useState<string | null>(null)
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
  const saveTimer = useRef<number | null>(null)
  // One handle per internal tab, keyed by its own id — a tab's own editor/terminal keeps mounted (and so
  // keeps its own live state: Monaco's undo history, the terminal's own grid) for as long as the tab exists,
  // whether or not it's the one currently shown; these maps are just how `jsPlayground.*`/the keyboard
  // shortcuts below reach whichever tab is *currently active*, read lazily at call time (never a stale
  // snapshot) through `activeIdRef`.
  const editorHandles = useRef<Map<string, CodeEditorHandle>>(new Map())
  const terminalHandles = useRef<Map<string, TerminalHandle>>(new Map())
  const outputElByTab = useRef<Map<string, HTMLDivElement>>(new Map())
  const nextEntryIdByTab = useRef<Map<string, number>>(new Map())
  const activeIdRef = useRef<string | null>(null)
  const gridRef = useRef<FourPanelGridHandle>(null)
  // Read once, by the loading effect below, before `FourPanelGrid` ever mounts — a ref, not state: nothing
  // needs to *re-render* when this resolves, it only needs to be there in time for `FourPanelGrid`'s own
  // `initial` prop, which (like every other `useState` initializer) is read exactly once, at mount.
  const layoutInitialRef = useRef<FourPanelLayoutState | undefined>(undefined)
  const layoutSaveTimer = useRef<number | null>(null)
  // The terminals' saved contents, by tab id: read once at load (each panel shows its own at mount), then kept current
  // from the panels themselves (`getSnapshot`) whenever one changes, and saved with the same debounce as the code.
  const terminalSnapshots = useRef<Map<string, TerminalSnapshot>>(new Map())
  const terminalsSaveTimer = useRef<number | null>(null)
  // Mirrors `FourPanelGrid`'s own `mode` purely so the toolbar's own toggle button (below) can show which
  // mode a click would switch *to* — `FourPanelGrid` itself remains the one source of truth; this is kept
  // in step by `handleLayoutChange` (below), the same notification that already drives the debounced save.
  const [layoutMode, setLayoutMode] = useState<LayoutMode>('grid')
  // One pending `resolve` per still-unanswered prompt entry, keyed by the entry's own id — a plain ref, not
  // state: nothing about the resolve function itself is ever rendered, only looked up once, when its entry
  // is finally answered.
  const pendingPromptsRef = useRef<Map<number, (value: unknown) => void>>(new Map())

  // Kept current on every render (plain assignments, not effects — the same reason `editingProfileRef`
  // already works this way): stable callbacks below read these instead of closing over a stale render.
  tabsStateRef.current = tabsState
  activeIdRef.current = tabsState?.activeId ?? null
  editingProfileRef.current = editingProfile
  editingTemplateRef.current = editingTemplate
  editingOriginalRef.current = editingOriginal
  profilesRef.current = profiles

  // Debounced save of the *whole* tabs blob (every tab's own code, name, saved-location, plus which is
  // active and which was previous) — one timer, the same shape the single-code version of this page already
  // used, just saving a bigger object now.
  const scheduleTabsSave = useCallback(() => {
    if (saveTimer.current != null) window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => {
      saveTimer.current = null
      const state = tabsStateRef.current
      if (state) savePlaygroundTabs(state).catch(() => {})
    }, SAVE_DEBOUNCE_MS)
  }, [])
  useEffect(
    () => () => {
      if (saveTimer.current != null) {
        window.clearTimeout(saveTimer.current)
        const state = tabsStateRef.current
        if (state) savePlaygroundTabs(state).catch(() => {})
      }
    },
    [],
  )

  function updateTabs(updater: (prev: PlaygroundTabsState) => PlaygroundTabsState) {
    setTabsState((prev) => {
      if (!prev) return prev
      const next = updater(prev)
      tabsStateRef.current = next
      return next
    })
    scheduleTabsSave()
  }

  const pushEntry = useCallback((kind: OutputKind, args: unknown[], expandTo?: number[]) => {
    const tabId = activeIdRef.current
    if (!tabId) return
    const id = nextEntryIdByTab.current.get(tabId) ?? 0
    nextEntryIdByTab.current.set(tabId, id + 1)
    setEntriesByTab((prev) => ({ ...prev, [tabId]: appendCapped(prev[tabId] ?? [], { id, kind, args, expandTo }) }))
  }, [])

  // The shared machinery behind `jsPlayground.readKey/readLine/readText` (below): append one new, not-yet-
  // answered prompt entry, to the *currently active* tab's own output pane, and hand back a Promise that
  // resolves — with whatever `completePrompt` is later given for this exact entry — once the person
  // actually answers it through the real input the entry's own row renders.
  const requestPrompt = useCallback(<T,>(kind: PromptEntry['kind']): Promise<T> => {
    return new Promise<T>((resolve) => {
      const tabId = activeIdRef.current
      if (!tabId) return
      const id = nextEntryIdByTab.current.get(tabId) ?? 0
      nextEntryIdByTab.current.set(tabId, id + 1)
      pendingPromptsRef.current.set(id, resolve as (value: unknown) => void)
      setEntriesByTab((prev) => ({ ...prev, [tabId]: appendCapped(prev[tabId] ?? [], { id, kind, done: false }) }))
    })
  }, [])

  const completePrompt = useCallback((tabId: string, id: number, result: unknown, display: string) => {
    const resolve = pendingPromptsRef.current.get(id)
    pendingPromptsRef.current.delete(id)
    resolve?.(result)
    setEntriesByTab((prev) => ({ ...prev, [tabId]: (prev[tabId] ?? []).map((e) => (e.id === id ? { ...e, done: true, display } : e)) }))
  }, [])

  const readKey = useCallback(() => requestPrompt<KeyResult>('prompt-key'), [requestPrompt])
  const readLine = useCallback(() => requestPrompt<string>('prompt-line'), [requestPrompt])
  const readText = useCallback(() => requestPrompt<string>('prompt-text'), [requestPrompt])

  // Loads this *window-tab's own* persisted internal tabs and layout together, once, before anything
  // renders. `loadPlaygroundTabs` itself handles the migration from an install's old, single-code key.
  useEffect(() => {
    let cancelled = false
    Promise.all([loadPlaygroundTabs(), getTabState<FourPanelLayoutState>(LAYOUT_KEY), getTabState<Record<string, unknown>>(TERMINALS_KEY).catch(() => undefined)]).then(([loaded, savedLayout, savedTerminals]) => {
      if (cancelled) return
      if (savedTerminals && typeof savedTerminals === 'object') {
        for (const tab of loaded.tabs) {
          const snapshot = asTerminalSnapshot(savedTerminals[tab.id])
          if (snapshot) terminalSnapshots.current.set(tab.id, snapshot)
        }
      }
      tabsStateRef.current = loaded
      layoutInitialRef.current = savedLayout
      setTabsState(loaded)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const saveTerminalsNow = useCallback(() => {
    const ids = new Set((tabsStateRef.current?.tabs ?? []).map((t) => t.id))
    const all: Record<string, TerminalSnapshot> = {}
    for (const [id, snapshot] of terminalSnapshots.current) if (ids.has(id)) all[id] = snapshot
    setTabState(TERMINALS_KEY, all).catch(() => {})
  }, [])
  const scheduleTerminalsSave = useCallback(() => {
    if (terminalsSaveTimer.current != null) window.clearTimeout(terminalsSaveTimer.current)
    terminalsSaveTimer.current = window.setTimeout(() => {
      terminalsSaveTimer.current = null
      saveTerminalsNow()
    }, SAVE_DEBOUNCE_MS)
  }, [saveTerminalsNow])
  useEffect(
    () => () => {
      if (terminalsSaveTimer.current != null) {
        window.clearTimeout(terminalsSaveTimer.current)
        saveTerminalsNow()
      }
    },
    [saveTerminalsNow],
  )
  const handleTerminalChange = useCallback((tabId: string) => {
    const snapshot = terminalHandles.current.get(tabId)?.getSnapshot()
    if (snapshot) terminalSnapshots.current.set(tabId, snapshot)
    scheduleTerminalsSave()
    // A terminal is saved under its tab's id, so the tabs themselves must be saved too: a tab nobody typed code into
    // yet was never saved, and would come back with a fresh id after a reload, leaving its terminal behind.
    scheduleTabsSave()
  }, [scheduleTerminalsSave, scheduleTabsSave])

  const handleCodeChange = useCallback((tabId: string, value: string) => {
    updateTabs((prev) => ({ ...prev, tabs: prev.tabs.map((t) => (t.id === tabId ? { ...t, code: value } : t)) }))
  }, [])

  // The same debounced-save shape as the code above, for the combined `{mode, grid, row}` layout blob —
  // fired by `FourPanelGrid`'s own `onChange` (below), never given the new value directly: it reads it back
  // fresh with `gridRef.current.getFullState()`, which is always safe the instant `onChange` fires (see
  // `FourPanelGrid.tsx`'s own doc comment on why).
  const handleLayoutChange = useCallback(() => {
    const state = gridRef.current?.getFullState()
    if (!state) return
    setLayoutMode(state.mode)
    if (layoutSaveTimer.current != null) window.clearTimeout(layoutSaveTimer.current)
    layoutSaveTimer.current = window.setTimeout(() => {
      layoutSaveTimer.current = null
      setTabState(LAYOUT_KEY, state).catch(() => {})
    }, SAVE_DEBOUNCE_MS)
  }, [])
  useEffect(
    () => () => {
      if (layoutSaveTimer.current != null) {
        window.clearTimeout(layoutSaveTimer.current)
        const state = gridRef.current?.getFullState()
        if (state) setTabState(LAYOUT_KEY, state).catch(() => {})
      }
    },
    [],
  )

  // Sets up the globals a running script can call back into (see `lib/scriptTagRunner.ts`'s own doc comment
  // for `run`'s exact semantics), then loads the saved profiles and — if one is starred as the one that runs
  // automatically — runs its code once, right away: "the profile js code should be the same for all tabs...
  // and should execute only once when the window (or window tab) first opens," asked for directly — this
  // already was, and still is, tied to the *window*'s own mount, never to any one internal tab, so adding
  // internal tabs changes nothing here.
  //
  // `jsPlayground` is a property of the shared `window.<name>` namespace (default `"ayran"`). Every method
  // below resolves against whichever internal tab is **currently active**, read fresh at call time
  // (`activeIdRef.current`) — the same lazy-ref pattern this object already used for a single terminal/
  // custom-panel, now extended to picking *which* tab's own terminal/panel/output to reach. **A disclosed
  // trade-off, not an oversight**: code still running in the background from a tab that's since been
  // switched away from (an old `setInterval`, a still-pending `.then()`) keeps calling back into whichever
  // tab is current *now*, not the tab it was started from — the same spirit as this file's own, already-
  // accepted "an old setInterval is left running, undisturbed, after a fresh Run" gap, just one level
  // broader now that there's more than one tab's worth of panels for it to land on.
  useEffect(() => {
    let cancelled = false
    let namespaceName: string | null = null
    const terminal = {
      resize: (cols: number, rows: number) => terminalHandles.current.get(activeIdRef.current ?? '')?.resize(cols, rows),
      setCell: (row: number, col: number, ch?: string, fg?: string, bg?: string) => terminalHandles.current.get(activeIdRef.current ?? '')?.setCell(row, col, ch, fg, bg),
      getCell: (row: number, col: number) => terminalHandles.current.get(activeIdRef.current ?? '')?.getCell(row, col) ?? null,
      clear: (fg?: string, bg?: string) => terminalHandles.current.get(activeIdRef.current ?? '')?.clear(fg, bg),
      setCaret: (row: number, col: number) => terminalHandles.current.get(activeIdRef.current ?? '')?.setCaret(row, col),
      showCaret: (show: boolean) => terminalHandles.current.get(activeIdRef.current ?? '')?.showCaret(show),
      setSelection: (startRow: number, startCol: number, endRow: number, endCol: number) => terminalHandles.current.get(activeIdRef.current ?? '')?.setSelection(startRow, startCol, endRow, endCol),
      clearSelection: () => terminalHandles.current.get(activeIdRef.current ?? '')?.clearSelection(),
      getSize: () => terminalHandles.current.get(activeIdRef.current ?? '')?.getSize() ?? { cols: 0, rows: 0 },
      focus: () => terminalHandles.current.get(activeIdRef.current ?? '')?.focus(),
      onKeyDown: (handler: (e: TerminalKeyEvent) => void) => terminalHandles.current.get(activeIdRef.current ?? '')?.onKeyDown(handler) ?? (() => {}),
      getDefaultColors: () => terminalHandles.current.get(activeIdRef.current ?? '')?.getDefaultColors() ?? { foreground: '#000000', background: '#ffffff' },
      getText: () => terminalHandles.current.get(activeIdRef.current ?? '')?.getText() ?? '',
      setText: (text: string) => terminalHandles.current.get(activeIdRef.current ?? '')?.setText(String(text)),
      getCaret: () => terminalHandles.current.get(activeIdRef.current ?? '')?.getCaret() ?? null,
      setWrapLines: (wrap: boolean) => terminalHandles.current.get(activeIdRef.current ?? '')?.setWrapLines(wrap),
      getWrapLines: () => terminalHandles.current.get(activeIdRef.current ?? '')?.getWrapLines() ?? true,
      setAutoFit: (fit: boolean) => terminalHandles.current.get(activeIdRef.current ?? '')?.setAutoFit(fit),
      getAutoFit: () => terminalHandles.current.get(activeIdRef.current ?? '')?.getAutoFit() ?? true,
      onPaste: (handler: (text: string) => void) => terminalHandles.current.get(activeIdRef.current ?? '')?.onPaste(handler) ?? (() => {}),
      setTitle: (title: string) => terminalHandles.current.get(activeIdRef.current ?? '')?.setTitle(String(title)),
      getTitle: () => terminalHandles.current.get(activeIdRef.current ?? '')?.getTitle() ?? '',
    }
    // The fourth panel's own API — the node itself is one of the module-level map's own entries, never
    // recreated here; `focus()` is the one extra convenience `jsPlayground.terminal.focus()` already has.
    const panel = {
      get root() {
        return getOrCreateCustomPanelNode(activeIdRef.current ?? '')
      },
      focus: () => getOrCreateCustomPanelNode(activeIdRef.current ?? '').focus(),
    }
    // "All actions performed by this app should be available as api on the jsPlayground object" — the
    // strips' own arrows and drag handles, mirrored one for one through `gridRef`, read lazily per call
    // exactly like `terminal` above, for the identical reason (the grid mounts a moment after this effect
    // runs, so a call made the instant the namespace exists would otherwise race the ref not being
    // attached yet).
    const layout = {
      getMode: () => gridRef.current?.getMode() ?? 'grid',
      setMode: (value: LayoutMode) => gridRef.current?.setMode(value),
      grid: {
        getState: () => gridRef.current?.grid.getState() ?? { colHidden: 'none' as ColHidden, rowHidden: 'none' as RowHidden, colSplit: 0.5, rowSplit: 0.5 },
        setColumnHidden: (value: ColHidden) => gridRef.current?.grid.setColumnHidden(value),
        setRowHidden: (value: RowHidden) => gridRef.current?.grid.setRowHidden(value),
        setColumnSplit: (fraction: number) => gridRef.current?.grid.setColumnSplit(fraction),
        setRowSplit: (fraction: number) => gridRef.current?.grid.setRowSplit(fraction),
        pressLeftArrow: () => gridRef.current?.grid.pressLeftArrow(),
        pressRightArrow: () => gridRef.current?.grid.pressRightArrow(),
        pressUpArrow: () => gridRef.current?.grid.pressUpArrow(),
        pressDownArrow: () => gridRef.current?.grid.pressDownArrow(),
      },
      row: {
        getState: () => gridRef.current?.row.getState() ?? { hidden: ['none', 'none', 'none'] as [DividerHidden, DividerHidden, DividerHidden], weights: [1, 1, 1, 1] as [number, number, number, number] },
        setWeights: (weights: [number, number, number, number]) => gridRef.current?.row.setWeights(weights),
        setDividerHidden: (divider: 0 | 1 | 2, value: DividerHidden) => gridRef.current?.row.setDividerHidden(divider, value),
        pressLeftArrow: (divider: 0 | 1 | 2) => gridRef.current?.row.pressLeftArrow(divider),
        pressRightArrow: (divider: 0 | 1 | 2) => gridRef.current?.row.pressRightArrow(divider),
      },
      columns: {
        getState: () =>
          gridRef.current?.columns.getState() ?? {
            rowHidden: 'none' as RowHidden,
            rowSplit: 0.5,
            hidden: ['none', 'none'] as [DividerHidden, DividerHidden],
            weights: [1, 1, 1] as [number, number, number],
          },
        setRowHidden: (value: RowHidden) => gridRef.current?.columns.setRowHidden(value),
        setRowSplit: (fraction: number) => gridRef.current?.columns.setRowSplit(fraction),
        pressUpArrow: () => gridRef.current?.columns.pressUpArrow(),
        pressDownArrow: () => gridRef.current?.columns.pressDownArrow(),
        setWeights: (weights: [number, number, number]) => gridRef.current?.columns.setWeights(weights),
        setDividerHidden: (divider: 0 | 1, value: DividerHidden) => gridRef.current?.columns.setDividerHidden(divider, value),
        pressLeftArrow: (divider: 0 | 1) => gridRef.current?.columns.pressLeftArrow(divider),
        pressRightArrow: (divider: 0 | 1) => gridRef.current?.columns.pressRightArrow(divider),
      },
    }
    const configuredLog = (kind: OutputKind, items: unknown) => {
      const { args, expandTo } = configuredLogArgs(items)
      originalConsole[kind](...args)
      pushEntry(kind, args, expandTo)
    }
    const playground = {
      run: runScript,
      readFile: (root: string, path: string) => readTextFile(root, path),
      readFilenFile: (userId: number, path: string) => filenReadFile(userId, path).then((bytes) => new TextDecoder().decode(bytes)),
      // The default template's code (the one starred in Manage templates…), or null when none is set or it can't be read.
      readDefaultTemplate: () => readDefaultTemplate(),
      setCode: (value: string) => {
        const tabId = activeIdRef.current
        if (tabId) handleCodeChange(tabId, value)
      },
      // The configurable counterparts of the `console.*` overrides: one array, each object element a
      // `{ value, expandTo }` config (`configuredLogArgs`). Forwarded to the real console too, like those are.
      console: {
        log: (items: unknown) => configuredLog('log', items),
        info: (items: unknown) => configuredLog('info', items),
        warn: (items: unknown) => configuredLog('warn', items),
        error: (items: unknown) => configuredLog('error', items),
        debug: (items: unknown) => configuredLog('debug', items),
      },
      readKey,
      readLine,
      readText,
      terminal,
      panel,
      layout,
      tabs: {
        list: () => tabsApiRef.current.list(),
        getActiveId: () => tabsApiRef.current.getActiveId(),
        add: (options?: { name?: string; code?: string; activate?: boolean }) => tabsApiRef.current.add(options),
        save: (id: string, options?: { overwrite?: boolean }) => tabsApiRef.current.save(id, options),
        activate: (id: string) => tabsApiRef.current.activate(id),
        close: (id: string, options?: { force?: boolean }) => tabsApiRef.current.close(id, options),
        closeMany: (ids: string[], options?: { force?: boolean }) => tabsApiRef.current.closeMany(ids, options),
        openAllSaved: () => tabsApiRef.current.openAllSaved(),
      },
      // The files directly inside the scripts folder (what "Open from a saved file…" lists), and deleting one.
      // No folder set: `list` resolves with [], `remove` throws. Deleting never touches a tab linked to the file.
      scripts: {
        list: async () => {
          const dir = await getSaveDirectory()
          return dir ? listSavedFiles(dir) : []
        },
        remove: async (name: string) => {
          const dir = await getSaveDirectory()
          if (!dir) throw new Error('No scripts folder is set — choose one in Manage profiles….')
          if (!name || /[\\/]/.test(name) || name === '.' || name === '..') throw new Error(`"${name}" isn't a file name.`)
          await removeSavedFile(dir, name)
        },
      },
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
  }, [handleCodeChange, readKey, readLine, readText, pushEntry])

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

  // Keeps each tab's own output pane scrolled to whatever just printed *in it* — the same "follow the
  // newest line" behaviour any console/terminal has, now per tab.
  useEffect(() => {
    for (const el of outputElByTab.current.values()) {
      el.scrollTop = el.scrollHeight
    }
  }, [entriesByTab])

  // The top-level Run action: runs the *active* tab's own code, clearing *that tab's own* output pane first
  // (the one place in this file that does — a nested `jsPlayground.run(...)` call, or a profile's own
  // auto-run, never clears what's already printed, only this one, the person's own explicit "start over"
  // gesture). `runScript` itself is what actually replaces whatever script element is currently inserted,
  // whether that was a profile's own init code, an earlier Run, or a nested call — see its own doc comment.
  const run = useCallback(() => {
    const tabId = activeIdRef.current
    const tab = tabsStateRef.current?.tabs.find((t) => t.id === tabId)
    if (!tab || !tabId || !tab.code.trim()) return
    nextEntryIdByTab.current.set(tabId, 0)
    setEntriesByTab((prev) => ({ ...prev, [tabId]: [] }))
    runScript(tab.code)
  }, [])

  // Ctrl+Shift+Enter, not the more common bare Ctrl+Enter — checked directly against the actual bundled
  // editors before picking it: CodeMirror's `basicSetup` binds `Mod-Enter` to `insertBlankLine` by default
  // (`@codemirror/commands`'s `defaultKeymap`), so a plain Ctrl+Enter would also insert a blank line in the
  // editor on top of running the code on Android/mobile. Ctrl+Shift+Enter isn't claimed by anything in
  // either bundled editor. Ignored while the profile editor view is open, and while a prompt's own live
  // input has the focus (`isTypingTarget`), so answering a `readLine()`/`readText()` prompt can never
  // accidentally re-run the whole script out from under its own still-pending Promise.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (editingProfileRef.current || editingTemplateRef.current || isTypingTarget(e.target)) return
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key === 'Enter') {
        e.preventDefault()
        run()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [run])

  // Ctrl+Alt+1/2/3/4 focus the editor / the terminal panel / the output pane / the custom panel — of the
  // *active* tab.
  //
  // **Reported live, repeatedly, as doing nothing at all — "no matter which DOM node of the js playground
  // app currently has the focus."** Two separate things were wrong, found in two separate passes:
  //
  // 1. This effect (like every other keyboard-shortcut effect in this file) is mounted unconditionally on
  //    every render, including the very first few, well before `tabsState` has finished loading
  //    (`loadPlaygroundTabs()`/`getTabState` are both async): in that brief window `activeIdRef.current` was
  //    still `null`, matching nothing in any of the handle maps, with `e.preventDefault()` already called
  //    regardless — the keystroke was consumed and produced no visible effect, reproducing "does nothing"
  //    for anyone who tries the shortcut the moment a freshly opened window appears. Fixed by bailing out
  //    before `preventDefault` even runs, the instant there's no active tab to act on yet, so the keystroke
  //    passes through untouched instead of being silently swallowed. Didn't fully explain the report on its
  //    own, though — extensive live testing (real CDP-dispatched keydowns, from every panel's own focus)
  //    never once reproduced a failure *after* a window had finished loading, which pointed at something a
  //    synthetic keydown can't exercise at all.
  // 2. A **real keyboard** doesn't deliver a `keydown` to this plain DOM listener the same way CDP's own
  //    direct-into-the-renderer dispatch does — on Windows it's first delivered to WebView2's own input
  //    pipeline, including whatever the active **keyboard layout's own IME composition logic** does with
  //    it, and only *then*, translated, to this listener. Ctrl+Alt is the software equivalent of AltGr on a
  //    layout with no separate physical AltGr key, and a composed-character combination can be consumed or
  //    reinterpreted at that translation step with no `keydown` ever following — invisible both to this
  //    listener and to CDP's own dispatch, which bypasses that whole pipeline and so could never have
  //    reproduced it. `window_accelerators_windows.rs`'s own `AcceleratorKeyPressedEventHandler` fires
  //    *before* any of that, reading the **raw, untranslated** virtual-key code directly — immune to it —
  //    and relays Ctrl+Alt+1/2/3/4 to this window as the plain `csdrive-focus-panel` event below, which
  //    calls the exact same `focusPanel` this listener already did. **On Windows this listener is expected
  //    to go quiet for a genuine Ctrl+Alt+Digit** (the native hook marks it `Handled`, so the translated
  //    `keydown` this listener waits for is never delivered in the first place) — the native event is what
  //    actually does the work there now. Kept here regardless, unconditionally: it's the *only* path on
  //    Android and every other platform (`window_accelerators.rs`'s own doc comment — no such native hook
  //    exists there), and — a pure bonus, not the reason it was kept — it's also what a synthetic CDP
  //    keydown, which never goes through the native pipeline at all, still reaches in a test.
  const focusPanel = useCallback((digit: '1' | '2' | '3' | '4') => {
    if (editingProfileRef.current || editingTemplateRef.current || !activeIdRef.current) return
    const tabId = activeIdRef.current
    if (digit === '1') editorHandles.current.get(tabId)?.focus()
    else if (digit === '2') terminalHandles.current.get(tabId)?.focus()
    else if (digit === '3') outputElByTab.current.get(tabId)?.focus()
    else getOrCreateCustomPanelNode(tabId).focus()
  }, [])

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (!(e.ctrlKey || e.metaKey) || !e.altKey || e.shiftKey) return
      if (e.key !== '1' && e.key !== '2' && e.key !== '3' && e.key !== '4') return
      e.preventDefault()
      focusPanel(e.key)
    }
    // Registered on the capture phase — the same "must win regardless of what currently has the focus"
    // guarantee this app's own keyboard-handling history already established.
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [focusPanel])

  useEffect(() => {
    let unlisten: (() => void) | undefined
    getCurrentWebviewWindow()
      .listen<'1' | '2' | '3' | '4'>('csdrive-focus-panel', (event) => focusPanel(event.payload))
      .then((fn) => {
        unlisten = fn
      })
      .catch(() => {})
    return () => unlisten?.()
  }, [focusPanel])

  // ── The playground's own tabs: switch, add, close, save, discard, open from a file ───────────────────

  const activateTab = useCallback((id: string) => {
    updateTabs((prev) => (prev.activeId === id ? prev : { ...prev, activeId: id, previousId: prev.activeId }))
  }, [])

  // A new tab shows at once, empty, then takes the default template's code (Manage templates…, the star) once
  // it's read — kept as the tab's starting point (`savedCode`, with no file), so the tab isn't marked unsaved
  // until it's edited. Left alone if it was already typed into in the meantime.
  const fillWithDefaultTemplate = useCallback((id: string) => {
    readDefaultTemplate()
      .then((code) => {
        if (code === null) return
        updateTabs((prev) => ({
          ...prev,
          tabs: prev.tabs.map((t) => (t.id === id && !t.saved && t.code === '' ? { ...t, code, savedCode: code } : t)),
        }))
      })
      .catch(() => {})
  }, [])

  // Puts the default template's code (Manage templates…, the star) back into the active tab — code only, as
  // "Load a template…" does: the tab keeps its name and its own file, so the change shows as unsaved. With no
  // default template set (or one that can't be read) it says so in the output pane and changes nothing.
  const resetToDefaultTemplate = useCallback(() => {
    const id = activeIdRef.current
    if (!id) return
    readDefaultTemplate()
      .then((code) => {
        if (code === null) {
          pushEntry('warn', ['There is no default template to reset to — star one in Manage templates….'])
          return
        }
        updateTabs((prev) => ({ ...prev, tabs: prev.tabs.map((t) => (t.id === id ? { ...t, code } : t)) }))
      })
      .catch(() => {})
  }, [pushEntry])

  const addTab = useCallback(() => {
    const tab = makeBlankTab((tabsStateRef.current?.tabs ?? []).map((t) => t.name))
    updateTabs((prev) => ({ tabs: [...prev.tabs, tab], activeId: tab.id, previousId: prev.activeId }))
    fillWithDefaultTemplate(tab.id)
  }, [fillWithDefaultTemplate])

  // Ctrl+Tab's own "swap the last two, reversed" toggle — "keep a 2 items history of tabs and when hitting
  // that shortcut the 2 items history is reversed," asked for directly: switching *to* `previousId` is
  // itself a switch, so `activateTab` naturally sets the new `previousId` to whatever was active a moment
  // ago — which is exactly the tab this same shortcut, pressed again, should go right back to.
  const toggleToPreviousTab = useCallback(() => {
    const prev = tabsStateRef.current
    if (prev?.previousId) activateTab(prev.previousId)
  }, [activateTab])

  function dropTabRuntimeState(id: string) {
    editorHandles.current.delete(id)
    terminalHandles.current.delete(id)
    outputElByTab.current.delete(id)
    nextEntryIdByTab.current.delete(id)
    customPanelNodes.delete(id)
    if (terminalSnapshots.current.delete(id)) scheduleTerminalsSave()
    setEntriesByTab((prev) => {
      if (!(id in prev)) return prev
      const next = { ...prev }
      delete next[id]
      return next
    })
  }

  // "Closing a tab will only remove it from the view and from the list of tabs... but not delete the
  // associated saved file," asked for directly — a plain filter, never touching anything on disk. Never
  // leaves the window with zero tabs: closing the last one replaces it with a fresh blank one in the same
  // stroke, the same safety net a brand-new window already gets.
  const doCloseTab = useCallback((id: string) => {
    updateTabs((prev) => {
      const tabs = prev.tabs.filter((t) => t.id !== id)
      if (tabs.length === 0) {
        const fresh = makeBlankTab([])
        return { tabs: [fresh], activeId: fresh.id, previousId: null }
      }
      const activeId = prev.activeId === id ? (prev.previousId && prev.previousId !== id && tabs.some((t) => t.id === prev.previousId) ? prev.previousId : tabs[0].id) : prev.activeId
      const previousId = prev.previousId === id ? null : prev.previousId
      return { tabs, activeId, previousId }
    })
    dropTabRuntimeState(id)
  }, [])

  // "A tab can be closed with or without saving current changes," asked for directly — a clean tab (or one
  // with no content at all) closes at once; a dirty one asks first (`CloseTabModal`, below).
  const requestCloseTab = useCallback((id: string) => {
    const tab = tabsStateRef.current?.tabs.find((t) => t.id === id)
    if (!tab) return
    if (isTabDirty(tab)) setClosingTabId(id)
    else doCloseTab(id)
  }, [doCloseTab])

  /** Closes several tabs at once — the tabs list's "Delete the selected tabs". One question, only when some of
   * them have unsaved changes; their saved files are kept, as when closing one tab. */
  async function closeTabs(ids: string[], force = false) {
    const tabs = tabsStateRef.current?.tabs ?? []
    const closing = tabs.filter((t) => ids.includes(t.id))
    const dirty = closing.filter(isTabDirty)
    if (!force && dirty.length > 0) {
      const names = dirty.map((t) => `"${t.name}"`).join(', ')
      if (!(await confirm(`${dirty.length === 1 ? 'This tab has' : `${dirty.length} of these tabs have`} unsaved changes, which will be lost: ${names}. Close them anyway?`))) return
    }
    for (const t of closing) doCloseTab(t.id)
  }

  /** Opens every file directly inside the scripts folder as a tab of its own, linked to that file — except the
   * ones some tab already has open. Kept in the list's order after the existing tabs, in file-name order;
   * the shown tab doesn't change. Resolves with a sentence for the person. */
  async function openAllSavedScripts(): Promise<{ opened: number; message: string }> {
    const dir = await getSaveDirectory()
    if (!dir) return { opened: 0, message: 'No scripts folder is set yet — save a tab once to choose it.' }
    const names = await listSavedFiles(dir)
    const open = new Set((tabsStateRef.current?.tabs ?? []).filter((t) => t.saved).map((t) => `${t.saved!.root}|${t.saved!.path}|${t.saved!.name}`))
    const missing = names.filter((n) => !open.has(`${dir.id}|${dir.path}|${n}`))
    const read = await Promise.all(missing.map(async (name) => ({ name, code: await readSavedFile(dir, name) })))
    const fresh = read.map(({ name, code }) => ({
      id: crypto.randomUUID(),
      name,
      code,
      saved: { root: dir.id, path: dir.path, name },
      savedCode: code,
    }))
    if (fresh.length > 0) {
      const current = tabsStateRef.current
      if (current) tabsStateRef.current = { ...current, tabs: [...current.tabs, ...fresh] }
      updateTabs((prev) => ({ ...prev, tabs: [...prev.tabs, ...fresh.filter((f) => !prev.tabs.some((t) => t.id === f.id))] }))
    }
    const where = dir.path ? `${dir.label}/${dir.path}` : dir.label
    const skipped = names.length - fresh.length
    const message =
      names.length === 0
        ? `There are no files in ${where}.`
        : `Opened ${fresh.length} script${fresh.length === 1 ? '' : 's'} from ${where}${skipped ? ` (${skipped} already open)` : ''}.`
    return { opened: fresh.length, message }
  }

  // `jsPlayground.tabs` — what the tabs list does, for code to call ("all actions performed by this app
  // should be available as api on the jsPlayground object"). Reached through `tabsApiRef`, kept current on
  // every render, because the namespace object is built once, before these functions are defined.
  // `add` updates `tabsStateRef` at once (not only on the next render) so a loop of `add` calls, and a
  // `list()` right after them, see every tab already added.
  const tabsApi = {
    list: () =>
      (tabsStateRef.current?.tabs ?? []).map((t) => ({ id: t.id, name: t.name, active: t.id === tabsStateRef.current?.activeId, saved: !!t.saved, dirty: isTabDirty(t) })),
    getActiveId: () => tabsStateRef.current?.activeId ?? null,
    // Resolves once the tab exists with its code — the default template's, read first, when no `code` is
    // given (kept as the tab's starting point, so it isn't marked unsaved) — so a script can `save` it next.
    add: async (options: { name?: string; code?: string; activate?: boolean } = {}) => {
      const template = typeof options.code === 'string' ? null : await readDefaultTemplate()
      const current = tabsStateRef.current
      if (!current) throw new Error('The playground is still loading.')
      const blank = makeBlankTab(current.tabs.map((t) => t.name))
      const name = (typeof options.name === 'string' && sanitizeTabName(options.name)) || blank.name
      const code = typeof options.code === 'string' ? options.code : (template ?? '')
      const tab = { ...blank, name, code, savedCode: template }
      const activate = options.activate !== false
      const apply = (prev: PlaygroundTabsState): PlaygroundTabsState => ({
        tabs: [...prev.tabs, tab],
        activeId: activate ? tab.id : prev.activeId,
        previousId: activate ? prev.activeId : prev.previousId,
      })
      tabsStateRef.current = apply(current)
      if (activate) activeIdRef.current = tab.id
      updateTabs((prev) => (prev.tabs.some((t) => t.id === tab.id) ? prev : apply(prev)))
      return tab.id
    },
    // Saves the tab as Save does: a tab linked to a file writes to it; any other tab becomes a new file in the
    // scripts folder, named after the tab (with `.js` added when missing), and the tab takes that name. An
    // existing file of that name is refused unless `overwrite`, and there's no folder picker here: with no
    // scripts folder set, it throws.
    save: async (id: string, options: { overwrite?: boolean } = {}) => {
      const tab = tabsStateRef.current?.tabs.find((t) => t.id === id)
      if (!tab) throw new Error(`There's no tab with the id "${id}".`)
      if (tab.saved) {
        await writeSavedFile(savedAsLocation(tab.saved), tab.saved.name, tab.code)
        updateTabAfterSave(id, tab.saved.name, tab.saved, tab.code)
        return
      }
      const dir = await getSaveDirectory()
      if (!dir) throw new Error('No scripts folder is set yet — save a tab once by hand to choose it.')
      const fileName = fileNameForTabName(sanitizeTabName(tab.name) || 'Untitled')
      if (!options.overwrite && (await savedFileExists(dir, fileName))) {
        throw new Error(`"${fileName}" already exists in ${locationLabel(dir)}. Pass { overwrite: true } to replace it.`)
      }
      await writeSavedFile(dir, fileName, tab.code)
      const saved = { root: dir.id, path: dir.path, name: fileName }
      const current = tabsStateRef.current
      if (current) tabsStateRef.current = { ...current, tabs: current.tabs.map((t) => (t.id === id ? { ...t, name: fileName, saved, savedCode: tab.code } : t)) }
      updateTabAfterSave(id, fileName, saved, tab.code)
    },
    activate: (id: string) => {
      if (!tabsStateRef.current?.tabs.some((t) => t.id === id)) throw new Error(`There's no tab with the id "${id}".`)
      activateTab(id)
    },
    openAllSaved: () => openAllSavedScripts().then((r) => r.opened),
    closeMany: (ids: string[], options: { force?: boolean } = {}) => closeTabs(ids, !!options.force),
    close: (id: string, options: { force?: boolean } = {}) => {
      if (!tabsStateRef.current?.tabs.some((t) => t.id === id)) throw new Error(`There's no tab with the id "${id}".`)
      if (options.force) doCloseTab(id)
      else requestCloseTab(id)
    },
  }
  const tabsApiRef = useRef(tabsApi)
  tabsApiRef.current = tabsApi

  function updateTabAfterSave(id: string, name: string, saved: SavedLocation, code: string) {
    updateTabs((prev) => ({ ...prev, tabs: prev.tabs.map((t) => (t.id === id ? { ...t, name, saved, savedCode: code } : t)) }))
  }

  /** `tab.saved` already names exactly where its file lives (`root`/`path`/`name`) — this is just that
   * shape widened into the `SaveLocation` the file-operation functions in `saveDirectory.ts` actually take
   * (a `FileRoot` plus the folder within it), `label` left blank since nothing downstream of a real file
   * operation ever reads it back. */
  function savedAsLocation(saved: SavedLocation): SaveLocation {
    return { id: saved.root, label: '', path: saved.path }
  }

  /** A save location's own readable form — "user" at the root's own top level, "user/scripts" when it's a
   * subfolder — for the one place this is shown to the person (the "already exists, replace it?" prompt). */
  function locationLabel(location: SaveLocation): string {
    return location.path ? `${location.label}/${location.path}` : location.label
  }

  // Opens the save flow for a tab: an already-linked tab's own re-save needs no name, no folder, no
  // confirmation at all — it just writes straight back to the same file, and finishes synchronously
  // (returns `true`). A never-saved tab needs a directory first (asked for, lazily, the first time it's
  // actually needed — "a directory previously picked by the user") and then its own name (`NamePromptModal`,
  // below) — that part can't finish here, so this returns `false` and the real save happens once the person
  // actually submits the name; `closeAfter` rides along for "Save and close" to act on once it does.
  const saveTab = useCallback(async (id: string, closeAfter = false): Promise<boolean> => {
    const tab = tabsStateRef.current?.tabs.find((t) => t.id === id)
    if (!tab) return false
    if (tab.saved) {
      await writeSavedFile(savedAsLocation(tab.saved), tab.saved.name, tab.code)
      updateTabAfterSave(id, tab.saved.name, tab.saved, tab.code)
      return true
    }
    const dir = await getSaveDirectory()
    if (!dir) {
      const picked = await pickNewSaveDirectory()
      if (!picked) return false
    }
    setSavePrompt({ id, closeAfter })
    return false
  }, [])

  // "There should be an option to discard current changes for tabs that have been saved to files" — exactly
  // that scope, word for word: a tab with no saved file at all has nothing to discard back *to*, so this is
  // simply unavailable for one (the UI already disables it then). Re-reads the file fresh from disk rather
  // than trusting an in-memory cache of it, the same honesty every other "discard" in this app already has.
  const discardTab = useCallback(async (id: string) => {
    const tab = tabsStateRef.current?.tabs.find((t) => t.id === id)
    if (!tab?.saved) return
    const content = await readSavedFile(savedAsLocation(tab.saved), tab.saved.name)
    updateTabs((prev) => ({ ...prev, tabs: prev.tabs.map((t) => (t.id === id ? { ...t, code: content, savedCode: content } : t)) }))
  }, [])

  // Ctrl+T (open the tabs list) / Ctrl+W (close the active tab) / Ctrl+Shift+Backspace (discard the active
  // tab's changes) / Ctrl+Tab (toggle to the previous tab) — asked for directly: "add keyboard shortcuts for
  // close tab and discard current tab changes... a shortcut for toggling between the current and previous
  // tab... keyboard shortcuts for opening the tabs list modal." The same `isTypingTarget` gate the existing
  // Ctrl+Shift+Enter shortcut already uses, for the same reason (so answering a prompt's own input, or
  // typing in the profile editor, is never interrupted by one of these). The same `!activeIdRef.current`
  // guard the Ctrl+Alt+1-4 effect above now has, for the identical reason: none of these four make sense
  // before `tabsState` has actually finished loading (the whole page is still showing "Loading…" then
  // regardless), so there's nothing to gain from consuming the keystroke in that brief window.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (editingProfileRef.current || editingTemplateRef.current || isTypingTarget(e.target) || !activeIdRef.current) return
      if (!(e.ctrlKey || e.metaKey)) return
      if (!e.shiftKey && !e.altKey && e.key.toLowerCase() === 't') {
        e.preventDefault()
        setTabsModalOpen(true)
      } else if (!e.shiftKey && !e.altKey && e.key.toLowerCase() === 'w') {
        e.preventDefault()
        const id = activeIdRef.current
        if (id) requestCloseTab(id)
      } else if (e.shiftKey && !e.altKey && e.key === 'Backspace') {
        e.preventDefault()
        const id = activeIdRef.current
        if (id) discardTab(id).catch(() => {})
      } else if (!e.shiftKey && !e.altKey && e.key === 'Tab') {
        e.preventDefault()
        toggleToPreviousTab()
      } else if (e.shiftKey && !e.altKey && e.code === 'KeyE') {
        e.preventDefault()
        resetToDefaultTemplate()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [requestCloseTab, discardTab, toggleToPreviousTab, resetToDefaultTemplate])

  function openProfileEditor(profile: JsPlaygroundProfile) {
    setProfilesModalOpen(false)
    setEditingProfile({ ...profile })
    setEditingOriginal({ ...profile })
  }

  const profileDirty = !!editingProfile && !!editingOriginal && (editingProfile.name !== editingOriginal.name || editingProfile.code !== editingOriginal.code)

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

  const closeTemplateEditor = useCallback(async () => {
    const t = editingTemplateRef.current
    if (t && t.code !== t.original && !(await confirm('Discard your unsaved changes to this template?'))) return
    setEditingTemplate(null)
    setTemplatesModalOpen(true)
  }, [])

  const saveTemplateEdits = useCallback(async () => {
    const t = editingTemplateRef.current
    if (!t) return
    await writeSavedFile(t.location, t.name, t.code)
    setEditingTemplate({ ...t, original: t.code })
  }, [])

  // Ctrl+S saves — the profile being edited, if that dedicated view is open, otherwise the *active*
  // playground tab — the same shortcut every other text editor in this app already answers to (CLAUDE.md:
  // "Ctrl+S now saves in every text editor"). **Reported live as doing nothing at all in the main view**:
  // this effect used to check only `editingProfileRef.current`, with no `else` branch for the ordinary
  // "I'm just editing a tab" case — Ctrl+S had genuinely never been wired to `saveTab` outside the profile
  // editor. The same `isTypingTarget` gate every other shortcut in this file already uses, but — unlike
  // those — only around the *tab-saving* branch: Monaco's own editing surface isn't a typing target
  // (`.native-edit-context`, not a `<textarea>`/`contentEditable`), so this still fires correctly while
  // actively typing in the code editor itself; it only exists to stop Ctrl+S from saving the tab out from
  // under a `readLine()`/`readText()` prompt's own real `<input>`/`<textarea>`, which *is* one.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 's') return
      if (editingProfileRef.current) {
        e.preventDefault()
        saveProfileEdits()
        return
      }
      if (editingTemplateRef.current) {
        e.preventDefault()
        saveTemplateEdits().catch(() => {})
        return
      }
      if (isTypingTarget(e.target)) return
      e.preventDefault()
      const id = activeIdRef.current
      if (id) saveTab(id).catch(() => {})
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [saveProfileEdits, saveTemplateEdits, saveTab])

  if (tabsState === null) {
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
          <div className="js-playground-pane">
            <CodeEditor value={editingProfile.code} onChange={(value) => setEditingProfile({ ...editingProfile, code: value })} fileName="profile.js" />
          </div>
        </div>
      </div>
    )
  }

  if (editingTemplate) {
    const templateDirty = editingTemplate.code !== editingTemplate.original
    return (
      <div className="js-playground">
        <div className="js-playground-toolbar toolbar-actions js-playground-profile-header" data-primary-actions>
          <IconButton icon={ArrowLeft} label="Back to the templates list" onClick={closeTemplateEditor} />
          <span className="js-playground-template-name" title={editingTemplate.location.path ? `${editingTemplate.location.label}/${editingTemplate.location.path}` : editingTemplate.location.label}>
            Template: {editingTemplate.name}
            {templateDirty && <span className="muted"> *</span>}
          </span>
          <IconButton
            icon={RotateCcw}
            label="Discard your unsaved changes"
            onClick={() => setEditingTemplate({ ...editingTemplate, code: editingTemplate.original })}
            disabled={!templateDirty}
          />
          <IconButton icon={Save} label="Save (Ctrl+S)" onClick={() => saveTemplateEdits().catch(() => {})} disabled={!templateDirty} />
        </div>
        <div className="js-playground-panes">
          <div className="js-playground-pane">
            <CodeEditor value={editingTemplate.code} onChange={(value) => setEditingTemplate({ ...editingTemplate, code: value })} fileName={editingTemplate.name} />
          </div>
        </div>
      </div>
    )
  }

  const activeProfile = profiles?.profiles.find((p) => p.id === profiles.activeId) ?? null
  const activeTab = tabsState.tabs.find((t) => t.id === tabsState.activeId) ?? tabsState.tabs[0]
  const activeEntries = entriesByTab[activeTab.id] ?? []
  const activeDirty = isTabDirty(activeTab)

  return (
    <div className="js-playground">
      <div className="js-playground-toolbar toolbar-actions" data-primary-actions>
        <button type="button" className="js-playground-run" onClick={run} disabled={!activeTab.code.trim()}>
          <Play size={14} aria-hidden="true" />
          Run
        </button>
        <IconButton icon={Eraser} label="Clear the output" onClick={() => setEntriesByTab((prev) => ({ ...prev, [activeTab.id]: [] }))} disabled={activeEntries.length === 0} />
        {/* Goes round the three layouts: grid → row → columns → grid; the icon and label are the next one's. */}
        <IconButton
          icon={NEXT_LAYOUT[layoutMode].icon}
          label={NEXT_LAYOUT[layoutMode].label}
          onClick={() => gridRef.current?.setMode(NEXT_LAYOUT[layoutMode].mode)}
        />
        <span
          className="js-playground-tab-name"
          title={activeTab.saved ? `Saved as ${activeTab.saved.path ? `${activeTab.saved.path}/${activeTab.saved.name}` : activeTab.saved.name} in ${activeTab.saved.root}` : 'Not saved yet'}
        >
          {activeTab.name}
          {activeDirty && <span className="muted"> *</span>}
        </span>
        <IconButton icon={Pencil} label={`Rename "${activeTab.name}"${activeTab.saved ? ' and its saved file' : ''}`} onClick={() => setRenamingTabId(activeTab.id)} />
        <IconButton icon={Save} label={`Save "${activeTab.name}" (Ctrl+S)`} onClick={() => saveTab(activeTab.id).catch(() => {})} disabled={!activeDirty} />
        <IconButton icon={Undo2} label="Reset this tab's code to the default template (Ctrl+Shift+E)" onClick={resetToDefaultTemplate} />
        <IconButton icon={List} label="Tabs… (Ctrl+T)" onClick={() => setTabsModalOpen(true)} />
        <IconButton icon={Layers} label="Manage profiles…" onClick={() => setProfilesModalOpen(true)} />
        <IconButton icon={FileCode2} label="Manage templates…" onClick={() => setTemplatesModalOpen(true)} />
        <IconButton icon={HelpCircle} label="What is this?" onClick={() => setHelpOpen(true)} />
        <span className="muted js-playground-hint">
          Ctrl+Shift+Enter runs the code{activeProfile ? ` · "${activeProfile.name}" runs automatically on open` : ''}
        </span>
      </div>
      <FourPanelGrid
        ref={gridRef}
        initial={layoutInitialRef.current}
        onChange={handleLayoutChange}
        topLeft={
          <>
            {tabsState.tabs.map((tab) => (
              <div key={tab.id} className={tab.id === tabsState.activeId ? 'js-playground-tab-slot-active' : 'js-playground-tab-slot-hidden'}>
                <CodeEditor
                  ref={(h) => {
                    if (h) editorHandles.current.set(tab.id, h)
                    else editorHandles.current.delete(tab.id)
                  }}
                  value={tab.code}
                  onChange={(value) => handleCodeChange(tab.id, value)}
                  fileName="playground.js"
                />
              </div>
            ))}
          </>
        }
        bottomLeft={
          <>
            {tabsState.tabs.map((tab) => (
              <div key={tab.id} className={tab.id === tabsState.activeId ? 'js-playground-tab-slot-active' : 'js-playground-tab-slot-hidden'}>
                <TerminalPanel
                  initial={terminalSnapshots.current.get(tab.id)}
                  onChange={() => handleTerminalChange(tab.id)}
                  ref={(h) => {
                    if (h) terminalHandles.current.set(tab.id, h)
                    else terminalHandles.current.delete(tab.id)
                  }}
                />
              </div>
            ))}
          </>
        }
        topRight={
          <>
            {tabsState.tabs.map((tab) => {
              const entries = entriesByTab[tab.id] ?? []
              return (
                <div key={tab.id} className={tab.id === tabsState.activeId ? 'js-playground-tab-slot-active' : 'js-playground-tab-slot-hidden'}>
                  <div className="js-playground-output-pane">
                    <div
                      className="js-playground-output"
                      ref={(el) => {
                        if (el) outputElByTab.current.set(tab.id, el)
                        else outputElByTab.current.delete(tab.id)
                      }}
                      tabIndex={0}
                      aria-label="Output and prompts"
                    >
                      {entries.length === 0 ? (
                        <p className="muted js-playground-output-empty">Nothing printed yet. Press Run (or Ctrl+Shift+Enter) to execute the code.</p>
                      ) : (
                        entries.map((entry) =>
                          isPromptEntry(entry) ? (
                            <div key={entry.id} className="js-playground-output-entry js-playground-output-prompt">
                              <PromptRow entry={entry} onComplete={(id, result, display) => completePrompt(tab.id, id, result, display)} />
                            </div>
                          ) : (
                            <div key={entry.id} className={`js-playground-output-entry js-playground-output-${entry.kind}`}>
                              {entry.args.map((arg, i) => (
                                <span key={i} className="js-playground-output-arg">
                                  <ConsoleValue value={arg} topLevel expandTo={entry.expandTo?.[i] ?? 0} />
                                </span>
                              ))}
                            </div>
                          ),
                        )
                      )}
                    </div>
                  </div>
                </div>
              )
            })}
          </>
        }
        bottomRight={
          <>
            {tabsState.tabs.map((tab) => (
              <div key={tab.id} className={tab.id === tabsState.activeId ? 'js-playground-tab-slot-active' : 'js-playground-tab-slot-hidden'}>
                <CustomPanelHost tabId={tab.id} />
              </div>
            ))}
          </>
        }
      />
      {tabsModalOpen && (
        <TabsModal
          tabs={tabsState.tabs}
          activeId={tabsState.activeId}
          onReorder={(tabs) => updateTabs((prev) => ({ ...prev, tabs }))}
          onActivate={activateTab}
          onAdd={addTab}
          onSave={(id) => saveTab(id).catch(() => {})}
          onRename={(id) => setRenamingTabId(id)}
          onDiscard={(id) => discardTab(id).catch(() => {})}
          onOpenFromFile={(id) => setOpeningIntoTabId(id)}
          onLoadTemplate={(id) => setTemplateIntoTabId(id)}
          onCloseTab={requestCloseTab}
          onCloseTabs={(ids) => closeTabs(ids).catch(() => {})}
          onOpenAllSaved={() => openAllSavedScripts().then((r) => r.message)}
          onClose={() => setTabsModalOpen(false)}
          nestedModalOpen={savePrompt !== null || openingIntoTabId !== null || templateIntoTabId !== null || closingTabId !== null || renamingTabId !== null}
        />
      )}
      {renamingTabId && (
        <NamePromptModal
          title="Rename this tab"
          label="Name"
          initialValue={tabsState.tabs.find((t) => t.id === renamingTabId)?.name ?? ''}
          validate={(name) => {
            if (!name) return 'Type a name.'
            if (!sanitizeTabName(name)) return 'That name has no valid characters left.'
            return null
          }}
          onSubmit={async (name) => {
            const id = renamingTabId
            const tab = tabsStateRef.current?.tabs.find((t) => t.id === id)
            if (!tab) throw new Error('That tab is gone.')
            const sanitized = sanitizeTabName(name)
            let saved = tab.saved
            // A tab's name is its file's name, so a saved tab's file follows the new name. Only the file is
            // renamed: unsaved edits stay unsaved, and nothing is ever written over — an existing file of the
            // new name is refused rather than replaced.
            if (saved) {
              const fileName = fileNameForTabName(sanitized)
              if (fileName !== saved.name) {
                const location = savedAsLocation(saved)
                const sameFileOtherCase = fileName.toLowerCase() === saved.name.toLowerCase()
                if (!sameFileOtherCase && (await savedFileExists(location, fileName))) {
                  throw new Error(`"${fileName}" already exists in that folder. Choose another name.`)
                }
                await renameSavedFile(location, saved.name, fileName)
                saved = { ...saved, name: fileName }
              }
            }
            updateTabs((prev) => ({ ...prev, tabs: prev.tabs.map((t) => (t.id === id ? { ...t, name: saved ? saved.name : sanitized, saved } : t)) }))
            setRenamingTabId(null)
          }}
          onClose={() => setRenamingTabId(null)}
        />
      )}
      {savePrompt && (
        <NamePromptModal
          title="Save this tab as…"
          label="Name"
          initialValue={tabsState.tabs.find((t) => t.id === savePrompt.id)?.name ?? ''}
          validate={(name) => {
            if (!name) return 'Type a name.'
            if (!sanitizeTabName(name)) return 'That name has no valid characters left.'
            return null
          }}
          onSubmit={async (name) => {
            const { id, closeAfter } = savePrompt
            const tab = tabsStateRef.current?.tabs.find((t) => t.id === id)
            const dir = await getSaveDirectory()
            if (!tab || !dir) throw new Error('No save folder is set.')
            const sanitized = sanitizeTabName(name)
            const fileName = fileNameForTabName(sanitized)
            const alreadyThisTabsOwnFile = tab.saved && tab.saved.root === dir.id && tab.saved.path === dir.path && tab.saved.name === fileName
            if (!alreadyThisTabsOwnFile && (await savedFileExists(dir, fileName))) {
              if (!(await confirm(`"${fileName}" already exists in ${locationLabel(dir)}. Replace it?`))) return
            }
            await writeSavedFile(dir, fileName, tab.code)
            updateTabAfterSave(id, fileName, { root: dir.id, path: dir.path, name: fileName }, tab.code)
            setSavePrompt(null)
            if (closeAfter) doCloseTab(id)
          }}
          onClose={() => setSavePrompt(null)}
        />
      )}
      {openingIntoTabId && (
        <OpenFromFileModal
          onOpen={(root: SaveLocation, name, content) => {
            const id = openingIntoTabId
            updateTabs((prev) => ({
              ...prev,
              tabs: prev.tabs.map((t) =>
                t.id === id
                  ? { ...t, name, code: content, saved: { root: root.id, path: root.path, name }, savedCode: content }
                  : t,
              ),
            }))
          }}
          onClose={() => setOpeningIntoTabId(null)}
        />
      )}
      {templateIntoTabId && (
        <OpenFromFileModal
          kind="templates"
          onOpen={(_location, _name, content) => {
            const id = templateIntoTabId
            // Only the code: the tab keeps its name and its link to its own saved file (or stays unsaved), so
            // its next Save goes to the scripts folder, never to the template.
            updateTabs((prev) => ({ ...prev, tabs: prev.tabs.map((t) => (t.id === id ? { ...t, code: content } : t)) }))
          }}
          onClose={() => setTemplateIntoTabId(null)}
        />
      )}
      {templatesModalOpen && (
        <TemplatesModal
          onEditTemplate={(location, name, code) => {
            setTemplatesModalOpen(false)
            setEditingTemplate({ location, name, code, original: code })
          }}
          onClose={() => setTemplatesModalOpen(false)}
        />
      )}
      {closingTabId && (
        <CloseTabModal
          name={tabsState.tabs.find((t) => t.id === closingTabId)?.name ?? ''}
          onSaveAndClose={async () => {
            const id = closingTabId
            setClosingTabId(null)
            // `saveTab(id, true)` returns `true` the instant it has *actually* finished saving (an
            // already-linked tab, straight to its own file) — close right away. For a never-saved tab it
            // returns `false` having only opened `NamePromptModal` so far; `closeAfter` rides along inside
            // `savePrompt` and it's *that* modal's own `onSubmit`, above, which closes the tab once the
            // real save has actually happened.
            const finishedSynchronously = await saveTab(id, true)
            if (finishedSynchronously) doCloseTab(id)
          }}
          onCloseWithoutSaving={() => {
            const id = closingTabId
            setClosingTabId(null)
            doCloseTab(id)
          }}
          onCancel={() => setClosingTabId(null)}
        />
      )}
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
              <code>{ayranName}.jsPlayground.setCode(code)</code> — replaces the text in the *active tab's own* editor (the code can rewrite itself; it
              keeps running until you press Run or call <code>run(...)</code> again).
            </li>
            <li>
              <code>{ayranName}.jsPlayground.readDefaultTemplate()</code> — the default template's code (the one starred in Manage templates…), or{' '}
              <code>null</code> when none is set or it can't be read.
            </li>
            <li>
              <code>{ayranName}.jsPlayground.readFile(root, path)</code> — reads a local file as text (<code>root</code> is <code>'user'</code> for the user
              folder, or a picked folder's own id).
            </li>
            <li>
              <code>{ayranName}.jsPlayground.readFilenFile(userId, path)</code> — reads a file from a connected Filen account as text.
            </li>
            <li>
              <code>{ayranName}.jsPlayground.console.log([...])</code> (also <code>info</code>, <code>warn</code>, <code>error</code>, <code>debug</code>) — prints
              like <code>console.log</code>, but takes <strong>one array</strong>. An element that isn't an object is printed as it is; an object is a
              config: its <code>value</code> is what gets printed and <code>expandTo</code> is how many levels of it start expanded — e.g.{' '}
              <code>{"jsPlayground.console.log(['state:', { value: state, expandTo: 2 }])"}</code>.
            </li>
            <li>
              <code>{ayranName}.jsPlayground.tabs</code> — the playground's own tabs: <code>list()</code>, <code>getActiveId()</code>,{' '}
              <code>{'add({ name, code, activate })'}</code> (resolves with the new tab's id; with no <code>code</code> it starts with the default template),{' '}
              <code>{'save(id, { overwrite })'}</code> (a new file in the scripts folder named after the tab, <code>.js</code> added),{' '}
              <code>activate(id)</code>, <code>{'close(id, { force })'}</code> and <code>{'closeMany(ids, { force })'}</code> (ask first about unsaved
              changes unless <code>force</code>; files are kept), and <code>openAllSaved()</code> (opens every file of the scripts folder not already open;
              resolves with how many).
            </li>
            <li>
              <code>{ayranName}.jsPlayground.scripts</code> — the scripts folder's files: <code>list()</code> (the names of the files directly inside it)
              and <code>remove(name)</code> (deletes one; a tab linked to it is left alone).
            </li>
            <li>
              <code>{ayranName}.jsPlayground.readKey()</code> / <code>readLine()</code> / <code>readText()</code> — each shows an interactive line in the
              *active tab's own* output pane and returns a <code>Promise</code>: <code>readKey()</code> resolves the instant any key is pressed, with its
              modifiers (<code>{'{ key, code, ctrlKey, shiftKey, altKey, metaKey }'}</code>); <code>readLine()</code> shows a one-line box and resolves on{' '}
              <strong>Enter</strong>, with what was typed; <code>readText()</code> shows a multi-line box and resolves on <strong>Shift+Enter</strong> (plain
              Enter adds a new line, same as usual).
            </li>
            <li>
              <code>{ayranName}.jsPlayground.terminal</code> — the *active tab's own* fully controllable panel: <code>setCell(row, col, ch, fg, bg)</code>,{' '}
              <code>getCell(row, col)</code>, <code>clear(fg, bg)</code>, <code>resize(cols, rows)</code>, <code>setCaret(row, col)</code>,{' '}
              <code>showCaret(bool)</code>, <code>setSelection(startRow, startCol, endRow, endCol)</code>, <code>clearSelection()</code>,{' '}
              <code>getSize()</code>, <code>focus()</code>, <code>onKeyDown(handler)</code> (returns an unsubscribe function) for every keypress while it
              has the focus, and <code>getDefaultColors()</code> (<code>{'{ foreground, background }'}</code>, each a <code>#rrggbb</code> string — the
              panel's own current colors, resolved live from the active theme, in the same shape <code>setCell</code>'s own <code>fg</code>/<code>bg</code>
              already take). With <strong>no</strong> <code>onKeyDown</code> handler registered at all, the panel falls back to a minimal built-in default —
              each row is a line of text: typing inserts at the caret, Backspace/Delete remove a character and pull the rest back, Enter splits the line
              — so plain typing already works before any code runs. The moment you register even one handler, that default steps aside completely. <code>getText()</code> reads what's in the grid as plain text (a line per row, trailing spaces and empty lines dropped) — what
              you typed there, ready to be read as commands — <code>setText(text)</code> replaces the whole grid with some text and{' '}
              <code>getCaret()</code> says where the caret is. Each tab's terminal is kept with the tab, like its unsaved code. The panel keeps the
              caret in view: up and down always, and — with long lines not wrapping (its header's options menu, or <code>setWrapLines(false)</code>;{' '}
              <code>getWrapLines()</code> says which) — sideways too. The grid fits the panel and grows and shrinks with it (never below
              what it holds); <code>resize(cols, rows)</code> turns that off and <code>setAutoFit(true)</code> back on. With no{' '}
              <code>onKeyDown</code> handler, the built-in editing also moves the caret with the arrows, Home/End (Ctrl: the start/end of the
              text), Page Up/Down and a click, selects with Shift or a drag, and copies, cuts and pastes; <code>onPaste(handler)</code> gets
              pasted text instead. <code>setTitle(text)</code> sets the title in its header (<code>getTitle()</code> reads it), kept with the tab.
            </li>
            <li>
              <code>{ayranName}.jsPlayground.panel.root</code> — the *active tab's own* fourth panel, bottom-right: a real, plain{' '}
              <code>HTMLDivElement</code>, created once the first time that tab is shown and living for as long as the tab itself does (not tied to this
              page's own React components) — not an iframe, because there's no isolation boundary to add: this code already runs in the same document, so{' '}
              <code>panel.root.innerHTML = …</code>, <code>panel.root.appendChild(…)</code> and attaching your own event listeners are all it takes. A{' '}
              <code>&lt;script&gt;</code> tag written into its <code>innerHTML</code> won't run on its own (ordinary DOM behavior) — for logic, just keep
              writing JavaScript, the same code that already has <code>panel.root</code> in scope. <code>panel.focus()</code> gives it the focus. No CSS
              isolation either: a <code>&lt;style&gt;</code> tag anywhere, this panel included, affects the whole page.
            </li>
            <li>
              <code>{ayranName}.jsPlayground.layout</code> — the panel layout the strips between the panels already offer, as calls. Three modes:{' '}
              <code>getMode()</code> (<code>'grid'</code>, <code>'row'</code> or <code>'columns'</code>) and <code>setMode(mode)</code> switch between the
              2×2 grid, all 4 panels side by side in one row, and three columns (the editor over the terminal, then the output, then the custom
              panel) — the toolbar's layout button goes round the same three. <code>layout.grid</code>:{' '}
              <code>getState()</code> (<code>{'{ colHidden, rowHidden, colSplit, rowSplit }'}</code>), <code>setColumnHidden('none'|'left'|'right')</code>,{' '}
              <code>setRowHidden('none'|'top'|'bottom')</code>, <code>setColumnSplit(fraction)</code>, <code>setRowSplit(fraction)</code> (each 0–1), and{' '}
              <code>pressLeftArrow()</code> / <code>pressRightArrow()</code> / <code>pressUpArrow()</code> / <code>pressDownArrow()</code> — literally the
              same function a click on that arrow calls, cycle and all. <code>layout.row</code>: <code>getState()</code> (
              <code>{'{ hidden: [d0,d1,d2], weights: [w0,w1,w2,w3] }'}</code>), <code>setWeights([w0,w1,w2,w3])</code>,{' '}
              <code>setDividerHidden(divider, 'none'|'left'|'right')</code>, and <code>pressLeftArrow(divider)</code> / <code>pressRightArrow(divider)</code>{' '}
              (<code>divider</code> is <code>0</code>, <code>1</code> or <code>2</code> — between panels 0↔1, 1↔2, 2↔3) — the same cycle rule, scoped to
              one divider's own two neighbors instead of a whole half of the grid. <code>layout.columns</code>: <code>getState()</code> (
              <code>{'{ rowHidden, rowSplit, hidden: [d0,d1], weights: [w0,w1,w2] }'}</code>); <code>setRowHidden('none'|'top'|'bottom')</code>,{' '}
              <code>setRowSplit(fraction)</code>, <code>pressUpArrow()</code> / <code>pressDownArrow()</code> for the editor and the terminal in the left
              column; <code>setWeights([w0,w1,w2])</code>, <code>setDividerHidden(divider, 'none'|'left'|'right')</code> and{' '}
              <code>pressLeftArrow(divider)</code> / <code>pressRightArrow(divider)</code> for the columns (<code>divider</code> <code>0</code> or{' '}
              <code>1</code>; collapsing the left column hides the editor and the terminal together).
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
            <strong>Tabs</strong> (<strong>Ctrl+T</strong> to list them): each has its own code, output pane, terminal and custom panel, all kept alive at
            once — switching never loses anything. Only *which* tab is active at the moment any of the API above is called decides what it reaches.{' '}
            <strong>Ctrl+W</strong> closes the active tab (asking first if it has unsaved changes); <strong>Ctrl+Shift+Backspace</strong> discards the active
            tab's changes back to its last saved version (only when it has one); <strong>Ctrl+Tab</strong> swaps to whichever tab was active just before this
            one. <strong>Ctrl+Shift+E</strong> (or the toolbar's reset button) puts the default template's code back into the active tab. Saving a tab for the first time asks for a name and a folder (remembered from then on for every tab); "Open from a saved file…" loads one
            of those files into a tab, in place. A tab's own code, name and saved-file link, and the panel layout, are all saved **per window-tab** — a
            different tab of this same window (the admin's own "new tab"/"clone tab") has its own, independent set of playground tabs; the library of saved
            profiles itself (Manage profiles…), and the one remembered save folder, are shared by every window-tab.
          </p>
          <p className="muted">
            <strong>Templates</strong> live in a folder of their own (Manage templates… — add, edit, rename, delete, and choose that folder).
            "Load a template…" in the tabs list replaces a tab's code with one; the tab keeps its name and keeps saving to its own file in the
            scripts folder, never to the template.
          </p>
          <p className="muted">
            <strong>Ctrl+Alt+1</strong> / <strong>Ctrl+Alt+2</strong> / <strong>Ctrl+Alt+3</strong> / <strong>Ctrl+Alt+4</strong> focus the editor / the
            terminal panel / the output pane / the custom panel, from anywhere on this page.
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
