import { useEffect, useRef, useState } from 'react'
import { CheckSquare, FileCode2, FolderInput, FolderOpen, Hash, Square, Trash2, Pencil, Plus, Save, RotateCcw, Search, X } from 'lucide-react'
import { getAppState, setAppState } from '../../lib/appState'
import Modal from '../../components/Modal'
import IconButton from '../../components/IconButton'
import ReorderList from '../../components/ReorderList'
import { kbdItem, useModalListKeyboard } from '../../lib/keyboard'
import { isTabDirty, type PlaygroundTab } from './playgroundTabs'

/** Which box the popup shows above the list: the name search, or the "go to tab number" box. */
type TabsModalMode = 'search' | 'index'
const MODE_KEY = 'jsPlayground.tabsModalMode'

/** "Opening a popup modal listing all tabs" — asked for directly, since the tabs themselves are
 * deliberately *not* shown as a regular, always-visible tab strip ("only the name of the current tab will
 * be shown at the top"). Reorderable with drag-and-drop or the up/down arrows (`ReorderList`, the same
 * component the window/tab/tab-group lists already use for exactly this), plus the ordinary keyboard-focus
 * navigation every other list in this app has (`useModalListKeyboard` — Up/Down/Home/End/Page Up/Down/Enter
 * to switch to the focused tab), layered on top: the two don't conflict — `ReorderList`'s own drag/arrow-
 * button reordering is driven by clicks and a checkbox-based selection, never by a `keydown` listener, so
 * this modal's own arrow-key *focus* navigation never fights it. */
export default function TabsModal({
  tabs,
  activeId,
  onReorder,
  onActivate,
  onAdd,
  onSave,
  onRename,
  onDiscard,
  onOpenFromFile,
  onLoadTemplate,
  onCloseTab,
  onCloseTabs,
  onOpenAllSaved,
  onClose,
  nestedModalOpen,
}: {
  tabs: PlaygroundTab[]
  activeId: string
  onReorder: (tabs: PlaygroundTab[]) => void
  onActivate: (id: string) => void
  onAdd: () => void
  onSave: (id: string) => void
  /** Renames the tab — and, for a saved one, its file too, since a tab's name is its file's name. */
  onRename: (id: string) => void
  onDiscard: (id: string) => void
  onOpenFromFile: (id: string) => void
  /** Replaces the tab's code with a template's; the tab keeps saving to its own file. */
  onLoadTemplate: (id: string) => void
  onCloseTab: (id: string) => void
  /** Closes several tabs at once (asking once if any has unsaved changes); their files are kept. */
  onCloseTabs: (ids: string[]) => void
  /** Opens every file of the scripts folder not already open as a tab; resolves with what to tell the person. */
  onOpenAllSaved: () => Promise<string>
  onClose: () => void
  /** True while "Open a saved file…", "Save this tab as…" or the close-tab confirmation is open *on top of*
   * this modal — found live: with none of this, this modal's own `useModalListKeyboard` (registered first,
   * so its listener runs before the nested modal's own) kept reacting to every arrow/Home/End/Enter press
   * meant for whatever opened over it, silently moving *this* modal's own focus and calling
   * `e.preventDefault()` before the nested modal's identical listener ever got a chance to see the key at
   * all. `useModalListKeyboard`'s own `enabled` option exists for exactly this ("another list on top") —
   * this was simply the first place in the app two list-driven modals were ever nested, so nothing had
   * needed it until now. */
  nestedModalOpen?: boolean
}) {
  const [focusedId, setFocusedId] = useState<string | null>(activeId)
  // The checked tabs — kept here, not inside `ReorderList`, so "Delete the selected tabs" can act on them.
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [status, setStatus] = useState<string | null>(null)
  const [opening, setOpening] = useState(false)
  // Search, asked for directly: "add a search capability for this tabs list (and shortcuts for entering the
  // search textbox and for refocusing the tabs list, and a shortcut for the add new tab button)." A plain,
  // case-insensitive match on the tab's name; the list (keyboard and all) then works on the matches only.
  const [query, setQuery] = useState('')
  // The other mode, asked for directly: "a mode where each tab will have an index assigned to it (starting
  // from 1 for the first tab) and, instead of the search textbox, a numeric textbox will be readily focused
  // and upon pressing enter... the tab having the typed index will become the current tab." Remembered in
  // the app's own state, so the popup opens in whichever mode was used last. Ctrl+G switches to it (the same
  // "go to a number" key the page-number box of every paginated list uses), Ctrl+F back to search.
  const [mode, setMode] = useState<TabsModalMode>('search')
  const [number, setNumber] = useState('')
  const [numberInvalid, setNumberInvalid] = useState(false)
  // One box at a time — the search box or the number box — and this is whichever is shown.
  const boxRef = useRef<HTMLInputElement>(null)
  const needle = mode === 'search' ? query.trim().toLowerCase() : ''
  const shown = needle ? tabs.filter((t) => t.name.toLowerCase().includes(needle)) : tabs
  const focusedIndex = shown.findIndex((t) => t.id === focusedId)

  useEffect(() => {
    let alive = true
    getAppState<string>(MODE_KEY)
      .then((saved) => {
        if (alive && saved === 'index') switchMode('index')
      })
      .catch(() => {})
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** Shows `next`'s box, focused (the number box is the whole point of its mode, so it always takes the focus;
   * the search box only does when asked for, with Ctrl+F). */
  function switchMode(next: TabsModalMode, focus = next === 'index') {
    setMode(next)
    setQuery('')
    setNumber('')
    setNumberInvalid(false)
    setAppState(MODE_KEY, next).catch(() => {})
    if (focus) requestAnimationFrame(() => boxRef.current?.focus())
  }

  /** The number box also takes a range, `3-7` (either order): Enter then selects those tabs instead of
   * switching to one. `null` when the text isn't a range of real tab numbers. */
  function tabsInRange(text: string): PlaygroundTab[] | null {
    const m = /^\s*(\d+)\s*-\s*(\d+)\s*$/.exec(text)
    if (!m) return null
    const [a, b] = [Number(m[1]), Number(m[2])].sort((x, y) => x - y)
    if (a < 1 || b > tabs.length) return null
    return tabs.slice(a - 1, b)
  }

  async function openAllSaved() {
    setOpening(true)
    setStatus(null)
    try {
      setStatus(await onOpenAllSaved())
    } catch (e) {
      setStatus(e instanceof Error ? e.message : String(e))
    } finally {
      setOpening(false)
    }
  }

  /** The number box: `n` (1-based) names the tab at that position, or nothing. */
  function tabAtNumber(text: string): PlaygroundTab | null {
    if (!/^\d+$/.test(text.trim())) return null
    return tabs[Number(text.trim()) - 1] ?? null
  }

  /** Reordering while filtered: the matching tabs swap among the places they already hold, and every other
   * tab stays exactly where it is — so dragging within a filtered list never moves a hidden tab. */
  function reorderShown(next: PlaygroundTab[]) {
    if (!needle) return onReorder(next)
    const shownIds = new Set(shown.map((t) => t.id))
    let k = 0
    onReorder(tabs.map((t) => (shownIds.has(t.id) ? next[k++] : t)))
  }

  function focusList() {
    boxRef.current?.blur()
    if (focusedIndex < 0 && shown.length > 0) setFocusedId(shown[0].id)
  }

  function activate(tab: PlaygroundTab) {
    onActivate(tab.id)
    onClose()
  }

  // Ctrl+F → the search box, Ctrl+L → back to the list, Ctrl+N → add a tab. Not Ctrl+S for the search box (as
  // in the Notes popups): Ctrl+S already saves the active tab in this app. Ctrl+F and Ctrl+L work from inside
  // the search box too, like Ctrl+S does in those popups. Off while another popup is open on top of this one.
  const shortcuts = useRef({ focusList, onAdd, nestedModalOpen, mode, switchMode })
  shortcuts.current = { focusList, onAdd, nestedModalOpen, mode, switchMode }
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const s = shortcuts.current
      if (s.nestedModalOpen || e.defaultPrevented || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return
      const key = e.key.toLowerCase()
      if (key === 'i') {
        // Toggles between the two modes, asked for directly: "add a shortcut for toggling this mode too."
        e.preventDefault()
        s.switchMode(s.mode === 'search' ? 'index' : 'search', true)
      } else if (key === 'f' || key === 'g') {
        e.preventDefault()
        const wanted: TabsModalMode = key === 'f' ? 'search' : 'index'
        if (s.mode !== wanted) s.switchMode(wanted, true)
        else {
          boxRef.current?.focus()
          boxRef.current?.select()
        }
      } else if (key === 'l') {
        e.preventDefault()
        s.focusList()
      } else if (key === 'n') {
        e.preventDefault()
        s.onAdd()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  // "Enter does switch to the focused tab, but only if the focused panel before the modal loaded was the
  // script panel" — reported live, and traced to a real, concrete, 100%-reproducible cause: this modal's
  // own list-keyboard navigation (below) is *virtual* ([data-kbd-focused], never real DOM focus — the same
  // shape every other list in this app already uses), so whatever genuinely had the browser's own focus
  // before this modal opened is simply left exactly where it was (`Modal.tsx` only ever asks the OS for
  // *window*-level focus, never touches which element inside the page has it). The common, most-discoverable
  // way to open this modal is clicking its own toolbar icon button — and clicking a button, by ordinary
  // browser behavior, focuses *that button* — so the real culprit wasn't "which panel was focused earlier,"
  // it was "was the modal opened by a click at all": `applyListKeyboardKey`'s own Enter handler
  // deliberately does nothing while a real `<button>` has the focus (so the browser's native
  // Enter-clicks-the-focused-button behavior wins instead, the same rule every other list in this app
  // already honors) — and the still-focused "Tabs…" button is exactly such a button. Confirmed live: opening
  // this modal via a real click left `document.activeElement` on that icon button for as long as the modal
  // stayed open, and Enter never once activated the focused row; opening it via the Ctrl+T *shortcut*
  // instead (which moves no focus of its own) always worked, regardless of which panel had been focused
  // before. Blurring whatever has real focus the instant this modal mounts — unconditionally, since nothing
  // on the page behind a modal needs to keep typing-focus while it's open anyway — removes the one button
  // that could ever be in the way, so Enter reaches the list the same way regardless of how the modal got
  // opened.
  useEffect(() => {
    ;(document.activeElement as HTMLElement | null)?.blur?.()
  }, [])

  useModalListKeyboard({
    count: shown.length,
    focused: focusedIndex,
    setFocused: (i) => setFocusedId(shown[i]?.id ?? null),
    onActivate: (i) => {
      const tab = shown[i]
      if (tab) activate(tab)
    },
    enabled: !nestedModalOpen,
  })

  return (
    <Modal title="JS Playground — tabs" onClose={onClose} wide panelClass="js-playground-tabs-modal">
      <div className="js-playground-tabs-box">
        {mode === 'search' ? (
          <input
            key="search"
            ref={boxRef}
            type="search"
            value={query}
            placeholder="Search tabs by name (Ctrl+F)"
            aria-label="Search tabs by name"
            onChange={(e) => {
              setQuery(e.target.value)
              // The focus follows the first match as the person types, so Enter opens what they're looking at.
              const n = e.target.value.trim().toLowerCase()
              const first = n ? tabs.find((t) => t.name.toLowerCase().includes(n)) : tabs[0]
              setFocusedId(first?.id ?? null)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                const tab = shown[focusedIndex] ?? shown[0]
                if (tab) activate(tab)
              } else if (e.key === 'ArrowDown') {
                // Down from the search box goes on into the list, the same as Ctrl+L.
                e.preventDefault()
                focusList()
              }
            }}
          />
        ) : (
          <input
            key="index"
            ref={boxRef}
            type="text"
            inputMode="numeric"
            value={number}
            className={numberInvalid ? 'invalid' : ''}
            placeholder={`Tab number, 1–${tabs.length} — Enter switches to it; a range like 2-5 selects (Ctrl+G)`}
            aria-label="Number of the tab to switch to"
            onChange={(e) => {
              const text = e.target.value.replace(/[^\d-]/g, '')
              setNumber(text)
              setNumberInvalid(false)
              // The list's focus follows the typed number, so it's plain which tab Enter will open.
              const tab = tabAtNumber(text)
              if (tab) setFocusedId(tab.id)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                if (number.includes('-')) {
                  const range = tabsInRange(number)
                  if (range) {
                    setSelected(new Set(range.map((t) => t.id)))
                    setStatus(`Selected tabs ${number.trim()} (${range.length}).`)
                  } else setNumberInvalid(true)
                  return
                }
                const tab = tabAtNumber(number)
                if (tab) activate(tab)
                else setNumberInvalid(true)
              } else if (e.key === 'ArrowDown') {
                e.preventDefault()
                focusList()
              }
            }}
          />
        )}
        <IconButton
          icon={mode === 'search' ? Hash : Search}
          label={mode === 'search' ? 'Go to a tab by its number instead (Ctrl+I)' : 'Search tabs by name instead (Ctrl+I)'}
          onClick={() => switchMode(mode === 'search' ? 'index' : 'search', true)}
        />
      </div>
      {numberInvalid && (
        <div className="error-banner">
          {number.includes('-') ? `"${number}" isn't a range of tab numbers` : `There's no tab number ${number || '(empty)'}`} — the tabs are numbered 1 to{' '}
          {tabs.length}.
        </div>
      )}
      {status && <p className="status-banner">{status}</p>}
      <div className="toolbar-actions js-playground-tabs-selection">
        <IconButton icon={CheckSquare} label="Select all the tabs shown" onClick={() => setSelected(new Set(shown.map((t) => t.id)))} disabled={shown.length === 0} />
        <IconButton icon={Square} label="Clear the selection" onClick={() => setSelected(new Set())} disabled={selected.size === 0} />
        <IconButton
          icon={Trash2}
          label={`Delete the ${selected.size} selected tab${selected.size === 1 ? '' : 's'} from the list — their saved files are kept`}
          onClick={() => {
            const ids = [...selected]
            setSelected(new Set())
            onCloseTabs(ids)
          }}
          disabled={selected.size === 0}
        />
        <span className="muted">Shift+click a checkbox to select a range.</span>
      </div>
      {shown.length === 0 && <p className="muted">No tab's name matches "{query.trim()}".</p>}
      <ReorderList
        items={shown}
        getId={(t) => t.id}
        onChange={reorderShown}
        selected={selected}
        onSelectedChange={setSelected}
        renderItem={(tab) => {
          const dirty = isTabDirty(tab)
          const index = shown.findIndex((t) => t.id === tab.id)
          return (
            <div className="window-item-row" {...kbdItem(focusedIndex, index, (i) => setFocusedId(shown[i]?.id ?? null))}>
              <button
                type="button"
                className={`entry-name window-item-main link-button ${tab.id === activeId ? 'active' : ''}`}
                onClick={() => activate(tab)}
              >
                {mode === 'index' && <span className="js-playground-tab-number">{tabs.indexOf(tab) + 1}</span>}
                {tab.name}
                {dirty && <span className="muted"> — unsaved changes</span>}
              </button>
              <span className="row-actions">
                <IconButton icon={Save} label={`Save "${tab.name}"`} onClick={() => onSave(tab.id)} disabled={!dirty} />
                <IconButton icon={Pencil} label={`Rename "${tab.name}"${tab.saved ? ' and its saved file' : ''}`} onClick={() => onRename(tab.id)} />
                <IconButton icon={RotateCcw} label={`Discard "${tab.name}"'s unsaved changes`} onClick={() => onDiscard(tab.id)} disabled={!tab.saved || !dirty} />
                <IconButton icon={FolderOpen} label={`Open a saved file into "${tab.name}"`} onClick={() => onOpenFromFile(tab.id)} />
                <IconButton icon={FileCode2} label={`Load a template into "${tab.name}" — it still saves to its own file`} onClick={() => onLoadTemplate(tab.id)} />
                <IconButton icon={X} label={`Close "${tab.name}"`} onClick={() => onCloseTab(tab.id)} />
              </span>
            </div>
          )
        }}
      />
      <div className="dialog-actions">
        <button type="button" onClick={onClose}>
          Close
        </button>
        <button type="button" onClick={openAllSaved} disabled={opening}>
          <FolderInput size={14} aria-hidden="true" /> Open every saved script
        </button>
        <button type="button" className="primary" onClick={onAdd}>
          <Plus size={14} aria-hidden="true" /> Add a tab (Ctrl+N)
        </button>
      </div>
    </Modal>
  )
}
