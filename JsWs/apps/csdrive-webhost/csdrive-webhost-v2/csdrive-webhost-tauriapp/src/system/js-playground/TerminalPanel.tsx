import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import { WrapText } from 'lucide-react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'

/** Every key this panel ever hands the running JS code — raw, no interpretation of its own: the panel "does
 * nothing by itself, only when configured accordingly from the user-provided js code" (asked for directly). */
export interface TerminalKeyEvent {
  key: string
  code: string
  ctrlKey: boolean
  shiftKey: boolean
  altKey: boolean
  metaKey: boolean
}

export interface TerminalCellInfo {
  ch: string
  fg: string
  bg: string
}

/** What `JsPlaygroundApp.tsx` exposes as `jsPlayground.terminal`, one call per method — see this file's own
 * doc comment for the whole design. */
export interface TerminalHandle {
  resize(cols: number, rows: number): void
  /** `ch`/`fg`/`bg` left `undefined` keep that cell's own current value — so a caller can recolor a cell
   * without touching its character, or vice versa. `fg`/`bg` are plain CSS colors (an `"#rrggbb"` hex string
   * is the intended, documented use — "every single character can be colored with its own rgb hex value" —
   * but any valid CSS color works, nothing here validates it beyond that). */
  setCell(row: number, col: number, ch?: string, fg?: string, bg?: string): void
  getCell(row: number, col: number): TerminalCellInfo | null
  /** Blanks every cell; `fg`/`bg` become the new blank cells' own colors (default: the panel's own, via CSS). */
  clear(fg?: string, bg?: string): void
  setCaret(row: number, col: number): void
  showCaret(show: boolean): void
  /** A **linear** range, the same way a text selection spans whole rows in between — not a rectangle. Either
   * end can be the "later" one; this sorts them itself. */
  setSelection(startRow: number, startCol: number, endRow: number, endCol: number): void
  clearSelection(): void
  getSize(): { cols: number; rows: number }
  /** Gives the panel real DOM focus, so its own keydown listener (below) starts receiving real keys. */
  focus(): void
  /** The panel's own default foreground/background — the same `#rrggbb` shape `setCell`'s own `fg`/`bg`
   * already take, so a script can read these and feed them straight back in (e.g. to restore a cell to
   * "whatever the panel itself would show"), or just to match a chosen theme's colors instead of guessing
   * them. Resolved live from this app's own `--fg`/`--panel-bg` CSS variables (CLAUDE.md's "Appearance") —
   * so it reflects the *current* theme, light/dark mode, or generated palette, not a hardcoded value. */
  getDefaultColors(): { foreground: string; background: string }
  /** Registers a handler called for every keydown while this panel has the focus — nothing here reacts to a
   * key itself beyond the panel's own minimal default typing (echo/Backspace/Enter, active only while *no*
   * handler is registered at all — see this file's own `defaultEcho`): registering even one handler turns
   * that default off completely, so caret movement, echoing or anything else is then entirely the handler's
   * own job, the same "a terminal's own flexibility, with none of its behavior built in" the panel exists to
   * offer. Returns an unsubscribe function. More than one handler may be registered at once; one throwing
   * doesn't stop the others from being called. */
  onKeyDown(handler: (e: TerminalKeyEvent) => void): () => void
  /** The text in the grid, one line per row: an empty cell reads as a space, each line loses its trailing spaces and the
   * trailing empty lines are dropped — so what was typed comes back as plain text, ready to be read as commands. */
  getText(): string
  /** Clears the grid (colors included) and writes `text` from the top-left corner, a new row at each `\n` and wherever a
   * line is longer than the grid is wide; whatever doesn't fit below the last row is dropped. The caret goes right after
   * the last character written. */
  setText(text: string): void
  /** Where the caret is, or `null` when it was never placed. */
  getCaret(): { row: number; col: number } | null
  /** Everything needed to show the grid again later — what `JsPlaygroundApp.tsx` saves per tab. */
  getSnapshot(): TerminalSnapshot
  /** On (the default), a row wider than the panel wraps onto as many lines as it needs; off, rows keep their whole width
   * and the panel scrolls sideways to keep the caret in view. Either way it scrolls up and down to keep the caret in view.
   * The same as the panel's own wrap button; kept with the tab. */
  setWrapLines(wrap: boolean): void
  getWrapLines(): boolean
}

/** A terminal's contents as saved with its tab: the size, every cell that isn't a blank default one (`[index, ch, fg?, bg?]`,
 * `index` counted row by row), and the caret. The selection isn't kept. */
export interface TerminalSnapshot {
  cols: number
  rows: number
  cells: Array<[number, string, string?, string?]>
  caret: { row: number; col: number } | null
  caretVisible: boolean
  /** Absent in a snapshot saved before this existed: on. */
  wrapLines?: boolean
}

/** A snapshot read back from storage — anything that isn't one is ignored (the terminal starts blank). */
export function asTerminalSnapshot(value: unknown): TerminalSnapshot | null {
  if (typeof value !== 'object' || value === null) return null
  const v = value as Partial<TerminalSnapshot>
  if (typeof v.cols !== 'number' || typeof v.rows !== 'number' || !Array.isArray(v.cells)) return null
  const caret = v.caret && typeof v.caret.row === 'number' && typeof v.caret.col === 'number' ? { row: v.caret.row, col: v.caret.col } : null
  return { cols: v.cols, rows: v.rows, cells: v.cells.filter((c) => Array.isArray(c) && typeof c[0] === 'number' && typeof c[1] === 'string'), caret, caretVisible: v.caretVisible !== false, wrapLines: v.wrapLines !== false }
}

interface Cell {
  ch: string
  fg: string
  bg: string
}

interface Selection {
  startRow: number
  startCol: number
  endRow: number
  endCol: number
}

const DEFAULT_COLS = 80
const DEFAULT_ROWS = 16
/** A generous ceiling, not a real limit anyone is expected to reach — just enough to stop `resize(1e9, 1e9)`
 * from actually trying to allocate a grid that size. */
const MAX_COLS = 400
const MAX_ROWS = 150

function clampInt(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min
  return Math.max(min, Math.min(max, Math.floor(n)))
}

function makeBlankGrid(cols: number, rows: number, fg = '', bg = ''): Cell[] {
  return Array.from({ length: cols * rows }, () => ({ ch: '', fg, bg }))
}

/** Keeps whatever of the old grid still fits after a resize (by row/column position), rather than discarding
 * everything — a resize mid-use shouldn't wipe out content that's still addressable in the new size. */
function remapGrid(prev: Cell[], oldCols: number, oldRows: number, newCols: number, newRows: number): Cell[] {
  const next = makeBlankGrid(newCols, newRows)
  const copyRows = Math.min(oldRows, newRows)
  const copyCols = Math.min(oldCols, newCols)
  for (let r = 0; r < copyRows; r++) {
    for (let c = 0; c < copyCols; c++) {
      next[r * newCols + c] = prev[r * oldCols + c]
    }
  }
  return next
}

function gridFromSnapshot(snapshot: TerminalSnapshot): { cols: number; rows: number; grid: Cell[] } {
  const cols = clampInt(snapshot.cols, 1, MAX_COLS)
  const rows = clampInt(snapshot.rows, 1, MAX_ROWS)
  const grid = makeBlankGrid(cols, rows)
  for (const [index, ch, fg, bg] of snapshot.cells) {
    if (index >= 0 && index < grid.length) grid[index] = { ch, fg: fg ?? '', bg: bg ?? '' }
  }
  return { cols, rows, grid }
}

function linearIndex(row: number, col: number, cols: number): number {
  return row * cols + col
}

function inSelection(row: number, col: number, sel: Selection | null, cols: number): boolean {
  if (!sel) return false
  const idx = linearIndex(row, col, cols)
  const a = linearIndex(sel.startRow, sel.startCol, cols)
  const b = linearIndex(sel.endRow, sel.endCol, cols)
  return idx >= Math.min(a, b) && idx <= Math.max(a, b)
}

/** The "plain code editor... fully controllable" panel asked for directly: a grid of character cells, each
 * independently colorable, with a settable caret and a settable (linear) selection — "the flexibility a
 * terminal does, only it will do nothing by itself, but only when configured accordingly from the
 * user-provided js code." Actual terminal *behavior* (what a keypress should do, what a "command" even
 * means) is deliberately **not** built here — the person's own plan is a separate library (`my-lib`) built
 * on top of this substrate, not yet designed; this component is only the substrate: a colored character
 * grid, a caret, a selection, and raw keyboard forwarding, with no interpretation of any of it.
 *
 * **One exception, added later, on request**: with *no* `onKeyDown` handler registered at all, the panel
 * falls back to a minimal built-in default (`defaultEcho`, below) — echo a printable character at the
 * caret, Backspace, Enter — so a freshly opened panel, which already shows a blinking caret before any code
 * has run, is actually usable for plain typing out of the box rather than silently absorbing every
 * keystroke. The moment *anything* registers a handler, this default steps aside completely; it was added
 * specifically because reports of "I cannot type anything" turned out, on live investigation, to be this
 * absence-of-default-behavior surprising a first-time user, not a broken event path (focus and key delivery
 * to a registered handler were both confirmed working beforehand).
 *
 * **Every method is a stable callback reading current state through refs**, mirroring the "ref mirrors state
 * for a function that must stay stable" pattern `JsPlaygroundApp.tsx` itself already uses — so
 * `useImperativeHandle`'s own returned object never has to be rebuilt, and `jsPlayground.terminal`'s wrapper
 * functions (which capture this handle once, in an effect that runs on mount) always reach the *current*
 * grid, not a stale snapshot from whenever that effect first ran. */
interface TerminalPanelProps {
  /** What the grid shows when it mounts — the tab's saved contents. Read once. */
  initial?: TerminalSnapshot | null
  /** Called after anything that a snapshot holds changes (not on mount) — the caller reads `getSnapshot()` when it saves. */
  onChange?: () => void
}

const TerminalPanel = forwardRef<TerminalHandle, TerminalPanelProps>(function TerminalPanel({ initial, onChange }, ref) {
  const [restored] = useState(() => (initial ? gridFromSnapshot(initial) : null))
  const [cols, setCols] = useState(restored?.cols ?? DEFAULT_COLS)
  const [rows, setRows] = useState(restored?.rows ?? DEFAULT_ROWS)
  const [grid, setGrid] = useState<Cell[]>(() => restored?.grid ?? makeBlankGrid(DEFAULT_COLS, DEFAULT_ROWS))
  const [caret, setCaretState] = useState<{ row: number; col: number } | null>(initial ? initial.caret : { row: 0, col: 0 })
  const [caretVisible, setCaretVisible] = useState(initial ? initial.caretVisible : true)
  const [selection, setSelectionState] = useState<Selection | null>(null)
  const [wrapLines, setWrapLinesState] = useState(initial?.wrapLines !== false)

  const colsRef = useRef(cols)
  const rowsRef = useRef(rows)
  const gridRef = useRef(grid)
  const caretRef = useRef(caret)
  const caretVisibleRef = useRef(caretVisible)
  const wrapLinesRef = useRef(wrapLines)
  wrapLinesRef.current = wrapLines
  colsRef.current = cols
  rowsRef.current = rows
  gridRef.current = grid
  caretRef.current = caret
  caretVisibleRef.current = caretVisible

  // Tells the owner something worth saving changed — skipped for the mount itself, which only shows what was saved.
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const mounted = useRef(false)
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true
      return
    }
    onChangeRef.current?.()
  }, [grid, cols, rows, caret, caretVisible, wrapLines])

  const containerRef = useRef<HTMLDivElement | null>(null)
  const handlersRef = useRef<Set<(e: TerminalKeyEvent) => void>>(new Set())

  const resize = useCallback((newCols: number, newRows: number) => {
    const nc = clampInt(newCols, 1, MAX_COLS)
    const nr = clampInt(newRows, 1, MAX_ROWS)
    setGrid((prev) => remapGrid(prev, colsRef.current, rowsRef.current, nc, nr))
    setCols(nc)
    setRows(nr)
  }, [])

  const setCell = useCallback((row: number, col: number, ch?: string, fg?: string, bg?: string) => {
    const c = colsRef.current
    const r = rowsRef.current
    if (row < 0 || row >= r || col < 0 || col >= c) return
    setGrid((prev) => {
      const idx = row * c + col
      const current = prev[idx]
      const next: Cell = {
        ch: ch !== undefined ? ch : current.ch,
        fg: fg !== undefined ? fg : current.fg,
        bg: bg !== undefined ? bg : current.bg,
      }
      if (next.ch === current.ch && next.fg === current.fg && next.bg === current.bg) return prev
      const copy = prev.slice()
      copy[idx] = next
      return copy
    })
  }, [])

  const getCell = useCallback((row: number, col: number): TerminalCellInfo | null => {
    const c = colsRef.current
    const r = rowsRef.current
    if (row < 0 || row >= r || col < 0 || col >= c) return null
    const cell = gridRef.current[row * c + col]
    return { ch: cell.ch, fg: cell.fg, bg: cell.bg }
  }, [])

  const clear = useCallback((fg?: string, bg?: string) => {
    setGrid(() => makeBlankGrid(colsRef.current, rowsRef.current, fg ?? '', bg ?? ''))
  }, [])

  const setCaret = useCallback((row: number, col: number) => setCaretState({ row, col }), [])
  const showCaret = useCallback((show: boolean) => setCaretVisible(show), [])
  const setSelection = useCallback(
    (startRow: number, startCol: number, endRow: number, endCol: number) => setSelectionState({ startRow, startCol, endRow, endCol }),
    [],
  )
  const clearSelection = useCallback(() => setSelectionState(null), [])
  const getSize = useCallback(() => ({ cols: colsRef.current, rows: rowsRef.current }), [])
  const focus = useCallback(() => containerRef.current?.focus(), [])
  const onKeyDownApi = useCallback((handler: (e: TerminalKeyEvent) => void) => {
    handlersRef.current.add(handler)
    return () => handlersRef.current.delete(handler)
  }, [])
  const getDefaultColors = useCallback(() => {
    const el = containerRef.current
    const style = el ? getComputedStyle(el) : undefined
    const foreground = style?.getPropertyValue('--fg').trim() || '#000000'
    const background = style?.getPropertyValue('--panel-bg').trim() || '#ffffff'
    return { foreground, background }
  }, [])

  const getText = useCallback(() => {
    const c = colsRef.current
    const g = gridRef.current
    const lines: string[] = []
    for (let r = 0; r < rowsRef.current; r++) {
      let line = ''
      for (let col = 0; col < c; col++) line += g[r * c + col].ch || ' '
      lines.push(line.replace(/\s+$/, ''))
    }
    while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
    return lines.join('\n')
  }, [])

  const setText = useCallback((text: string) => {
    const c = colsRef.current
    const r = rowsRef.current
    const next = makeBlankGrid(c, r)
    let row = 0
    let col = 0
    for (const ch of text.replace(/\r\n?/g, '\n')) {
      if (ch === '\n') {
        row++
        col = 0
      } else {
        if (col >= c) {
          row++
          col = 0
        }
        if (row >= r) break
        next[row * c + col] = { ch, fg: '', bg: '' }
        col++
      }
      if (row >= r) break
    }
    setGrid(next)
    setCaretState({ row: Math.min(row, r - 1), col: Math.min(col, c - 1) })
  }, [])

  const getCaret = useCallback(() => (caretRef.current ? { ...caretRef.current } : null), [])

  const getSnapshot = useCallback((): TerminalSnapshot => {
    const cells: TerminalSnapshot['cells'] = []
    gridRef.current.forEach((cell, i) => {
      if (cell.ch === '' && cell.fg === '' && cell.bg === '') return
      const entry: [number, string, string?, string?] = [i, cell.ch]
      if (cell.fg || cell.bg) entry.push(cell.fg)
      if (cell.bg) entry.push(cell.bg)
      cells.push(entry)
    })
    return { cols: colsRef.current, rows: rowsRef.current, cells, caret: caretRef.current, caretVisible: caretVisibleRef.current, wrapLines: wrapLinesRef.current }
  }, [])

  const setWrapLines = useCallback((wrap: boolean) => setWrapLinesState(!!wrap), [])
  const getWrapLines = useCallback(() => wrapLinesRef.current, [])

  // Keeps the caret in view: up and down always; sideways only when rows don't wrap (wrapped rows never stick out).
  useLayoutEffect(() => {
    const box = containerRef.current
    const cell = box?.querySelector<HTMLElement>('.js-playground-term-cell-caret')
    if (!box || !cell) return
    // A margin the size of the panel's padding, so following the caret back to the first row/column shows the padding too.
    const margin = 8
    const b = box.getBoundingClientRect()
    const c = cell.getBoundingClientRect()
    const top = b.top + box.clientTop + margin
    const bottom = b.top + box.clientTop + box.clientHeight - margin
    if (c.top < top) box.scrollTop -= top - c.top
    else if (c.bottom > bottom) box.scrollTop += c.bottom - bottom
    if (!wrapLines) {
      const left = b.left + box.clientLeft + margin
      const right = b.left + box.clientLeft + box.clientWidth - margin
      if (c.left < left) box.scrollLeft -= left - c.left
      else if (c.right > right) box.scrollLeft += c.right - right
    }
  }, [caret, caretVisible, wrapLines, cols, rows])

  useImperativeHandle(
    ref,
    () => ({ resize, setCell, getCell, clear, setCaret, showCaret, setSelection, clearSelection, getSize, focus, onKeyDown: onKeyDownApi, getDefaultColors, getText, setText, getCaret, getSnapshot, setWrapLines, getWrapLines }),
    [resize, setCell, getCell, clear, setCaret, showCaret, setSelection, clearSelection, getSize, focus, onKeyDownApi, getDefaultColors, getText, setText, getCaret, getSnapshot, setWrapLines, getWrapLines],
  )

  // **A built-in default, but only while nothing has taken over** — asked for directly, after live-testing
  // confirmed the panel's own focus/keydown delivery was never broken: a fresh terminal, before any code has
  // registered its own `onKeyDown`, already shows a blinking caret that looks exactly like an ordinary place
  // to type, so a person's very first try reasonably reads "I cannot type anything" from the *absence* of
  // built-in behavior, not a bug. This default steps in only while `handlersRef.current` is empty — the
  // instant anything registers a real handler (even one that does something else entirely, a custom line
  // editor or no echo at all), this stops running completely and the panel goes back to being nothing more
  // than the bare substrate this file's own design was built around. Deliberately minimal — a printable
  // character echoes at the caret and advances it (wrapping to the next row at the end of one), Backspace
  // erases the character behind the caret, Enter moves to the start of the next row — not a full line
  // editor (no arrow-key caret movement, no scrolling once the last row is reached: the caret simply clamps
  // there), and nothing held with Ctrl/Alt/Meta is echoed (reserved for whatever a real handler would do
  // with it instead).
  /** The row after `row` — past the last one, a new row is added (up to the ceiling), so typing goes on below and the
   * panel scrolls down to it. */
  function nextRow(row: number): number {
    if (row + 1 < rows) return row + 1
    if (rows >= MAX_ROWS) return rows - 1
    resize(cols, rows + 1)
    return row + 1
  }

  function defaultEcho(e: TerminalKeyEvent) {
    if (e.ctrlKey || e.altKey || e.metaKey) return
    const cur = caret ?? { row: 0, col: 0 }
    if (e.key === 'Backspace') {
      let { row, col } = cur
      if (col > 0) col--
      else if (row > 0) {
        row--
        col = cols - 1
      }
      setCell(row, col, '')
      setCaretState({ row, col })
      return
    }
    if (e.key === 'Enter') {
      setCaretState({ row: nextRow(cur.row), col: 0 })
      return
    }
    if (e.key.length === 1) {
      setCell(cur.row, cur.col, e.key)
      let { row, col } = cur
      col++
      if (col >= cols) {
        col = 0
        row = nextRow(row)
      }
      setCaretState({ row, col })
    }
  }

  // The container itself does nothing with a key beyond relaying it — `preventDefault` unconditionally, so
  // nothing native happens (no page scroll on arrows, no focus escaping on Tab) regardless of whether any
  // handler is even registered yet. One handler throwing doesn't stop the rest from being called.
  function handleKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    e.preventDefault()
    const info: TerminalKeyEvent = { key: e.key, code: e.code, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey }
    if (handlersRef.current.size === 0) {
      defaultEcho(info)
      return
    }
    handlersRef.current.forEach((handler) => {
      try {
        handler(info)
      } catch (err) {
        console.error(err)
      }
    })
  }

  // One line per row: wrapping on, a row wider than the panel flows onto more lines (`flex-wrap`); off, it keeps its
  // width and the panel scrolls sideways.
  const rowIndexes = Array.from({ length: rows }, (_, r) => r)
  return (
    <div className="js-playground-term-wrap">
      <div
        ref={containerRef}
        className={`js-playground-term${wrapLines ? ' js-playground-term-wrapping' : ''}`}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        onMouseDown={() => containerRef.current?.focus()}
        aria-label="Terminal panel, fully controlled by the running JavaScript code"
      >
        <div className="js-playground-term-grid">
          {rowIndexes.map((row) => (
            <div key={row} className="js-playground-term-row">
              {grid.slice(row * cols, (row + 1) * cols).map((cell, col) => (
                <TerminalCellView
                  key={col}
                  ch={cell.ch}
                  fg={cell.fg}
                  bg={cell.bg}
                  caret={caretVisible && caret !== null && caret.row === row && caret.col === col}
                  selected={inSelection(row, col, selection, cols)}
                />
              ))}
            </div>
          ))}
        </div>
      </div>
      <button
        type="button"
        className={`js-playground-term-wrap-toggle${wrapLines ? ' active' : ''}`}
        aria-pressed={wrapLines}
        title={wrapLines ? 'Long lines wrap — press to keep them on one line and scroll sideways' : "Long lines don't wrap — press to wrap them"}
        aria-label="Wrap long lines"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setWrapLinesState((w) => !w)}
      >
        <WrapText size={14} aria-hidden="true" />
      </button>
    </div>
  )
})

export default TerminalPanel

/** Memoized so a `setCell`/`setCaret`/etc. call only re-renders the one (or few) cells whose own props
 * actually changed — not all `cols * rows` of them, which for an 80×16 grid is already over a thousand. */
const TerminalCellView = memo(function TerminalCellView({
  ch,
  fg,
  bg,
  caret,
  selected,
}: {
  ch: string
  fg: string
  bg: string
  caret: boolean
  selected: boolean
}) {
  let className = 'js-playground-term-cell'
  // The caret, then the selection, then the cell's own colors — whichever applies first wins, the same
  // priority a real terminal's cursor already takes over a selection it happens to land inside.
  let color: string | undefined
  let background: string | undefined
  if (caret) {
    className += ' js-playground-term-cell-caret'
  } else if (selected) {
    className += ' js-playground-term-cell-selected'
  } else {
    color = fg || undefined
    background = bg || undefined
  }
  return (
    <span className={className} style={{ color, backgroundColor: background }}>
      {ch || ' '}
    </span>
  )
})
