import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import { MoreHorizontal, WrapText } from 'lucide-react'
import ContextMenu from '../../components/ContextMenu'
import type { ClipboardEvent as ReactClipboardEvent, KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from 'react'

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
  /** Registers a handler called for every keydown while this panel has the focus. With no handler registered the
   * panel has its own built-in editing (typing, the arrows, Home/End, Page Up/Down, selecting, the mouse, the
   * clipboard — see `defaultKey`); registering even one handler turns all of it off, so caret movement, echoing or
   * anything else is then entirely the handlers' job. Copying a selection still works. Returns an unsubscribe function. More than one handler may be registered at once; one throwing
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
  /** On (the default), the grid is always at least as big as the panel — it grows and shrinks with the panel, never
   * below what holds content or the caret. `resize()` turns it off (the grid then keeps the size it was given);
   * `setAutoFit(true)` turns it back on. Kept with the tab. */
  setAutoFit(fit: boolean): void
  getAutoFit(): boolean
  /** Registers a handler for text pasted into the panel (Ctrl+V, Shift+Insert). With none registered, pasted text is
   * typed at the caret — but only while no `onKeyDown` handler is registered either. Returns an unsubscribe function. */
  onPaste(handler: (text: string) => void): () => void
  /** The text in the terminal's header ("Terminal" until set; an empty string shows none). Kept with the tab. */
  setTitle(title: string): void
  getTitle(): string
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
  /** Absent in a snapshot saved before this existed: on. */
  autoFit?: boolean
  /** The header's title; absent: the default one. */
  title?: string
}

/** A snapshot read back from storage — anything that isn't one is ignored (the terminal starts blank). */
export function asTerminalSnapshot(value: unknown): TerminalSnapshot | null {
  if (typeof value !== 'object' || value === null) return null
  const v = value as Partial<TerminalSnapshot>
  if (typeof v.cols !== 'number' || typeof v.rows !== 'number' || !Array.isArray(v.cells)) return null
  const caret = v.caret && typeof v.caret.row === 'number' && typeof v.caret.col === 'number' ? { row: v.caret.row, col: v.caret.col } : null
  return { cols: v.cols, rows: v.rows, cells: v.cells.filter((c) => Array.isArray(c) && typeof c[0] === 'number' && typeof c[1] === 'string'), caret, caretVisible: v.caretVisible !== false, wrapLines: v.wrapLines !== false, autoFit: v.autoFit !== false, ...(typeof v.title === 'string' ? { title: v.title } : {}) }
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

const DEFAULT_TITLE = 'Terminal'
const DEFAULT_COLS = 80
const DEFAULT_ROWS = 16
/** A generous ceiling, not a real limit anyone is expected to reach — just enough to stop `resize(1e9, 1e9)`
 * from actually trying to allocate a grid that size. */
const MAX_COLS = 4000
const MAX_ROWS = 150
/** A row's height in px — kept in step with `.js-playground-term-cell`'s own `height` in `js-playground.css`. */
const ROW_HEIGHT = 20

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
 * falls back to a built-in editing of its own (`defaultKey`, below) — typing, Backspace/Delete, Enter, the caret
 * moved by the arrows, Home/End, Page Up/Down and the mouse, selecting, the clipboard — so a freshly opened panel, which already shows a blinking caret before any code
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
  const [autoFit, setAutoFitState] = useState(initial?.autoFit !== false)
  const [title, setTitleState] = useState(initial?.title ?? DEFAULT_TITLE)
  /** Where the header's menu is open (the menu button's corner), or null. */
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null)
  /** How many columns the panel shows — what a wrapping row is drawn up to when its cells past that are all blank. */
  const [fitCols, setFitCols] = useState(0)

  const colsRef = useRef(cols)
  const rowsRef = useRef(rows)
  const gridRef = useRef(grid)
  const caretRef = useRef(caret)
  const caretVisibleRef = useRef(caretVisible)
  const wrapLinesRef = useRef(wrapLines)
  const autoFitRef = useRef(autoFit)
  const selectionRef = useRef(selection)
  const titleRef = useRef(title)
  titleRef.current = title
  wrapLinesRef.current = wrapLines
  autoFitRef.current = autoFit
  colsRef.current = cols
  rowsRef.current = rows
  gridRef.current = grid
  caretRef.current = caret
  caretVisibleRef.current = caretVisible
  selectionRef.current = selection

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
  }, [grid, cols, rows, caret, caretVisible, wrapLines, autoFit, title])

  const containerRef = useRef<HTMLDivElement | null>(null)
  const measureRef = useRef<HTMLSpanElement | null>(null)
  const handlersRef = useRef<Set<(e: TerminalKeyEvent) => void>>(new Set())
  const pasteHandlersRef = useRef<Set<(text: string) => void>>(new Set())
  /** Where a selection started — the cell pressed (mouse) or the caret before the first Shift+arrow (keyboard). */
  const anchorRef = useRef<number | null>(null)
  const draggingRef = useRef(false)

  /** Changes the grid's size, keeping what still fits — the one place the size changes, for the API and for fitting. */
  const resizeGrid = useCallback((newCols: number, newRows: number) => {
    const nc = clampInt(newCols, 1, MAX_COLS)
    const nr = clampInt(newRows, 1, MAX_ROWS)
    if (nc === colsRef.current && nr === rowsRef.current) return
    const next = remapGrid(gridRef.current, colsRef.current, rowsRef.current, nc, nr)
    gridRef.current = next
    colsRef.current = nc
    rowsRef.current = nr
    setGrid(next)
    setCols(nc)
    setRows(nr)
  }, [])

  const resize = useCallback(
    (newCols: number, newRows: number) => {
      setAutoFitState(false)
      autoFitRef.current = false
      resizeGrid(newCols, newRows)
    },
    [resizeGrid],
  )

  /** The smallest size that still holds every cell with something in it, and the caret. */
  const usedSize = useCallback(() => {
    const c = colsRef.current
    let usedCols = 0
    let usedRows = 0
    gridRef.current.forEach((cell, i) => {
      if (cell.ch === '' && cell.fg === '' && cell.bg === '') return
      usedCols = Math.max(usedCols, (i % c) + 1)
      usedRows = Math.max(usedRows, Math.floor(i / c) + 1)
    })
    const k = caretRef.current
    if (k) {
      usedCols = Math.max(usedCols, k.col + 1)
      usedRows = Math.max(usedRows, k.row + 1)
    }
    return { usedCols, usedRows }
  }, [])

  /** Measures how much the panel shows; with auto-fit on, makes the grid that big, never smaller than what it holds. */
  const fit = useCallback(() => {
    const box = containerRef.current
    const m = measureRef.current
    if (!box || !m || box.offsetParent === null) return
    const charWidth = m.getBoundingClientRect().width
    if (!(charWidth > 0)) return
    const style = getComputedStyle(box)
    const width = box.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
    const height = box.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)
    const fitCols = Math.max(1, Math.floor(width / charWidth))
    const fitRows = Math.max(1, Math.floor(height / ROW_HEIGHT))
    setFitCols(fitCols)
    if (!autoFitRef.current) return
    // Rows that wrap take more than one line each: that many fewer rows fit.
    const gridEl = box.querySelector<HTMLElement>('.js-playground-term-grid')
    const extraLines = gridEl ? Math.max(0, Math.round(gridEl.getBoundingClientRect().height / ROW_HEIGHT) - rowsRef.current) : 0
    const { usedCols, usedRows } = usedSize()
    resizeGrid(Math.max(fitCols, usedCols), Math.max(fitRows - extraLines, usedRows, 1))
  }, [resizeGrid, usedSize])

  useLayoutEffect(() => {
    const box = containerRef.current
    if (!box) return
    const observer = new ResizeObserver(() => fit())
    observer.observe(box)
    return () => observer.disconnect()
  }, [fit])

  // Fitting again after any change that can change what fits: auto-fit or wrapping turned on or off (a sideways scrollbar
  // comes and goes with it), and the text itself (a row that starts or stops wrapping takes or gives back a line).
  useLayoutEffect(() => {
    fit()
  }, [autoFit, wrapLines, grid, cols, rows, fitCols, fit])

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

  // The refs are updated at once too, so a script calling `setCaret` then something reading the caret sees the new place.
  const setCaret = useCallback((row: number, col: number) => {
    caretRef.current = { row, col }
    setCaretState({ row, col })
  }, [])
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
  const onPasteApi = useCallback((handler: (text: string) => void) => {
    pasteHandlersRef.current.add(handler)
    return () => pasteHandlersRef.current.delete(handler)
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
    gridRef.current = next
    setGrid(next)
    const k = { row: Math.min(row, r - 1), col: Math.min(col, c - 1) }
    caretRef.current = k
    setCaretState(k)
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
    return {
      cols: colsRef.current,
      rows: rowsRef.current,
      cells,
      caret: caretRef.current,
      caretVisible: caretVisibleRef.current,
      wrapLines: wrapLinesRef.current,
      autoFit: autoFitRef.current,
      ...(titleRef.current !== DEFAULT_TITLE ? { title: titleRef.current } : {}),
    }
  }, [])

  const setWrapLines = useCallback((wrap: boolean) => setWrapLinesState(!!wrap), [])
  const getWrapLines = useCallback(() => wrapLinesRef.current, [])
  const setAutoFit = useCallback((on: boolean) => setAutoFitState(!!on), [])
  const getAutoFit = useCallback(() => autoFitRef.current, [])
  const setTitle = useCallback((t: string) => setTitleState(String(t ?? '')), [])
  const getTitle = useCallback(() => titleRef.current, [])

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
    () => ({
      resize,
      setCell,
      getCell,
      clear,
      setCaret,
      showCaret,
      setSelection,
      clearSelection,
      getSize,
      focus,
      onKeyDown: onKeyDownApi,
      getDefaultColors,
      getText,
      setText,
      getCaret,
      getSnapshot,
      setWrapLines,
      getWrapLines,
      setAutoFit,
      getAutoFit,
      onPaste: onPasteApi,
      setTitle,
      getTitle,
    }),
    [resize, setCell, getCell, clear, setCaret, showCaret, setSelection, clearSelection, getSize, focus, onKeyDownApi, getDefaultColors, getText, setText, getCaret, getSnapshot, setWrapLines, getWrapLines, setAutoFit, getAutoFit, onPasteApi, setTitle, getTitle],
  )

  // ---- The built-in editing, used only while no `onKeyDown` handler is registered ----
  //
  // A fresh terminal shows a caret before any code has run, so it works as a small text editor until something takes over.
  // Each row is a line of text: typing inserts at the caret and pushes the rest of the line along, Backspace/Delete remove
  // a character and pull the rest back (at a line's start/end they join two lines), Enter splits the line. A line longer
  // than the grid makes every row longer (wrapping on, it's drawn on more lines). The caret only ever sits on a character
  // or just after a line's last one, and never below the last line: the arrows, Home/End (Ctrl: the start / the end of the
  // text), Page Up/Down and the mouse all keep it there. Shift with a move, or a drag, selects; Ctrl+A selects everything;
  // the clipboard keys copy, cut and paste. Registering even one key handler turns all of it off — the panel then only
  // relays keys (copying a selection still works).

  const hasKeyHandlers = () => handlersRef.current.size > 0

  /** The cells between two linear indexes (either order), inclusive. */
  function rangeOf(a: number, b: number): Selection {
    const c = colsRef.current
    const lo = Math.min(a, b)
    const hi = Math.max(a, b)
    return { startRow: Math.floor(lo / c), startCol: lo % c, endRow: Math.floor(hi / c), endCol: hi % c }
  }

  function selectionBounds(sel: Selection): [number, number] {
    const c = colsRef.current
    const a = linearIndex(sel.startRow, sel.startCol, c)
    const b = linearIndex(sel.endRow, sel.endCol, c)
    return [Math.min(a, b), Math.max(a, b)]
  }

  /** The selected cells as text: a line per row, each line without its trailing spaces. */
  function selectedText(sel: Selection): string {
    const c = colsRef.current
    const g = gridRef.current
    const [lo, hi] = selectionBounds(sel)
    const lines: string[] = []
    let line = ''
    for (let i = lo; i <= hi && i < g.length; i++) {
      if (i > lo && i % c === 0) {
        lines.push(line.replace(/\s+$/, ''))
        line = ''
      }
      line += g[i].ch || ' '
    }
    lines.push(line.replace(/\s+$/, ''))
    return lines.join('\n')
  }

  /** The grid as lines of cells, one per row. */
  function linesOf(): Cell[][] {
    const c = colsRef.current
    const g = gridRef.current
    return Array.from({ length: rowsRef.current }, (_, r) => g.slice(r * c, (r + 1) * c))
  }

  /** How long a line's text is: up to its last character (a blank cell that's only coloured doesn't count). */
  function textLen(line: Cell[] | undefined): number {
    if (!line) return 0
    for (let i = line.length - 1; i >= 0; i--) if (line[i].ch) return i + 1
    return 0
  }

  function rowTextLen(row: number): number {
    const c = colsRef.current
    return textLen(gridRef.current.slice(row * c, (row + 1) * c))
  }

  /** The last row with a character (0 when there's none). */
  function lastTextRow(): number {
    const c = colsRef.current
    const g = gridRef.current
    for (let i = g.length - 1; i >= 0; i--) if (g[i].ch) return Math.floor(i / c)
    return 0
  }

  /** The last line the caret may go to: the last one with text, or the caret's own when it's further down (a line just
   * made with Enter is still empty). */
  function lastLine(): number {
    return Math.max(lastTextRow(), Math.min(caretRef.current?.row ?? 0, rowsRef.current - 1))
  }

  /** A caret place kept on the text: never below the last line, never past the end of its line. */
  function clampPos(row: number, col: number): { row: number; col: number } {
    // Not `clampInt`, which takes a non-finite number for the minimum: `Infinity` here means "as far as it goes".
    const within = (n: number, max: number) => (Number.isNaN(n) ? 0 : Math.max(0, Math.min(max, Math.floor(n))))
    const r = within(row, lastLine())
    return { row: r, col: within(col, rowTextLen(r)) }
  }

  /** Writes `lines` back as the grid and puts the caret at `caret`: the grid gets wider for a line that no longer fits
   * (and keeps a column free after the longest, for the caret), and keeps its rows — a line taken away leaves an empty
   * row at the bottom, a line added takes an empty one from there, or makes the grid taller. False, changing nothing,
   * when it wouldn't fit under the ceilings. */
  function commitLines(lines: Cell[][], caret: { row: number; col: number }): boolean {
    const r = rowsRef.current
    const isBlankLine = (line: Cell[]) => line.every((cell) => cell.ch === '' && cell.fg === '' && cell.bg === '')
    while (lines.length > r && lines.length - 1 > caret.row && isBlankLine(lines[lines.length - 1])) lines.pop()
    if (lines.length > MAX_ROWS) return false
    let longest = caret.col
    for (const line of lines) longest = Math.max(longest, textLen(line))
    if (longest >= MAX_COLS) return false
    const nc = Math.max(colsRef.current, longest + 1)
    const nr = Math.max(r, lines.length)
    const g = makeBlankGrid(nc, nr)
    lines.forEach((line, row) => {
      for (let col = 0; col < Math.min(nc, line.length); col++) g[row * nc + col] = line[col]
    })
    gridRef.current = g
    colsRef.current = nc
    rowsRef.current = nr
    setGrid(g)
    setCols(nc)
    setRows(nr)
    caretRef.current = caret
    setCaretState(caret)
    anchorRef.current = null
    selectionRef.current = null
    setSelectionState(null)
    return true
  }

  /** Takes out of `lines` everything from place `a` up to (not including) place `b` — characters, and the line breaks
   * between — and pulls what follows back to `a`. */
  function cutLines(lines: Cell[][], a: { row: number; col: number }, b: { row: number; col: number }) {
    const lastRow = lines.length - 1
    const bRow = Math.min(b.row, lastRow)
    const bCol = b.row > lastRow ? Infinity : b.col
    const first = lines[a.row].slice(0, a.col)
    while (first.length < a.col) first.push({ ch: '', fg: '', bg: '' })
    lines.splice(a.row, bRow - a.row + 1, first.concat(lines[bRow].slice(bCol)))
  }

  /** Where a selection starts, and the place just after its end. */
  function selectionPlaces(sel: Selection) {
    const c = colsRef.current
    const [lo, hi] = selectionBounds(sel)
    const end = hi + 1
    return { from: { row: Math.floor(lo / c), col: lo % c }, to: { row: Math.floor(end / c), col: end % c } }
  }

  /** Inserts `text` at the caret — or in place of `sel` —, a new line at each `\n`, pushing what follows along. When it
   * wouldn't fit, nothing changes (the selection included) and a warning says why. */
  function insertText(text: string, sel: Selection | null = null) {
    const added = text.replace(/\r\n?/g, '\n')
    const addedLines = added.split('\n')
    // Checked before anything is built, so a huge paste is refused at once.
    let fits = addedLines.length <= MAX_ROWS && addedLines.every((line) => line.length < MAX_COLS)
    if (fits) {
      const lines = linesOf()
      let { row, col } = clampPos(caretRef.current?.row ?? 0, caretRef.current?.col ?? 0)
      if (sel) {
        const { from, to } = selectionPlaces(sel)
        cutLines(lines, from, to)
        row = from.row
        col = from.col
      }
      for (const raw of added) {
        const line = lines[row]
        if (raw === '\n') {
          lines[row] = line.slice(0, col)
          lines.splice(row + 1, 0, line.slice(col))
          row++
          col = 0
          continue
        }
        while (line.length < col) line.push({ ch: '', fg: '', bg: '' })
        line.splice(col, 0, { ch: raw === '\t' ? ' ' : raw, fg: '', bg: '' })
        col++
      }
      fits = commitLines(lines, { row, col })
    }
    if (!fits) console.warn(`That doesn't fit in the terminal: it holds at most ${MAX_ROWS} lines of less than ${MAX_COLS} characters each.`)
  }

  /** Removes everything from place `a` up to (not including) place `b`. */
  function removeBetween(a: { row: number; col: number }, b: { row: number; col: number }) {
    const lines = linesOf()
    cutLines(lines, a, b)
    commitLines(lines, a)
  }

  /** Removes the selected text, joining the lines it spans. */
  function removeSelection(sel: Selection) {
    const { from, to } = selectionPlaces(sel)
    removeBetween(from, to)
  }

  /** Moves the caret (kept on the text); with `extend`, selects from where the selection started (or the caret was) to
   * the new place. */
  function moveCaret(row: number, col: number, extend: boolean) {
    const c = colsRef.current
    const k = clampPos(row, col)
    if (k.col >= c) resizeGrid(k.col + 1, rowsRef.current)
    const cols = colsRef.current
    const from = caretRef.current ?? { row: 0, col: 0 }
    if (extend) {
      if (anchorRef.current === null) anchorRef.current = linearIndex(from.row, from.col, cols)
      const a = anchorRef.current
      const b = linearIndex(k.row, k.col, cols)
      // The cells between the two caret places — the later one's own cell isn't part of it.
      const sel = a === b ? null : rangeOf(Math.min(a, b), Math.max(a, b) - 1)
      setSelectionState(sel)
      selectionRef.current = sel
    } else {
      anchorRef.current = null
      setSelectionState(null)
      selectionRef.current = null
    }
    caretRef.current = k
    setCaretState(k)
  }

  /** How many rows a Page Up/Down moves: the rows the panel shows, less one. */
  function pageRows(): number {
    const box = containerRef.current
    return Math.max(1, Math.floor((box?.clientHeight ?? ROW_HEIGHT * 2) / ROW_HEIGHT) - 1)
  }

  /** The built-in editing's answer to a key; true when it handled it. */
  function defaultKey(e: TerminalKeyEvent): boolean {
    const cur = clampPos(caretRef.current?.row ?? 0, caretRef.current?.col ?? 0)
    const sel = selectionRef.current
    const extend = e.shiftKey
    const ctrl = e.ctrlKey || e.metaKey
    switch (e.key) {
      case 'ArrowLeft':
        if (cur.col > 0) moveCaret(cur.row, cur.col - 1, extend)
        else if (cur.row > 0) moveCaret(cur.row - 1, rowTextLen(cur.row - 1), extend)
        else moveCaret(0, 0, extend)
        return true
      case 'ArrowRight':
        if (cur.col < rowTextLen(cur.row)) moveCaret(cur.row, cur.col + 1, extend)
        else if (cur.row < lastLine()) moveCaret(cur.row + 1, 0, extend)
        else moveCaret(cur.row, cur.col, extend)
        return true
      case 'ArrowUp':
        moveCaret(cur.row - 1, cur.col, extend)
        return true
      case 'ArrowDown':
        moveCaret(cur.row + 1, cur.col, extend)
        return true
      case 'Home':
        moveCaret(ctrl ? 0 : cur.row, 0, extend)
        return true
      case 'End': {
        const row = ctrl ? lastLine() : cur.row
        moveCaret(row, rowTextLen(row), extend)
        return true
      }
      case 'PageUp':
        moveCaret(cur.row - pageRows(), cur.col, extend)
        return true
      case 'PageDown':
        moveCaret(cur.row + pageRows(), cur.col, extend)
        return true
    }
    if (ctrl && !e.altKey && e.key.toLowerCase() === 'a') {
      moveCaret(0, 0, false)
      const end = lastLine()
      moveCaret(end, rowTextLen(end), true)
      return true
    }
    if (ctrl || e.altKey) return false
    if (e.key === 'Backspace') {
      if (sel) removeSelection(sel)
      else if (cur.col > 0) removeBetween({ row: cur.row, col: cur.col - 1 }, cur)
      else if (cur.row > 0) removeBetween({ row: cur.row - 1, col: rowTextLen(cur.row - 1) }, cur)
      return true
    }
    if (e.key === 'Delete') {
      // Shift+Delete is a cut: the cut event takes the selection out.
      if (e.shiftKey) return false
      if (sel) removeSelection(sel)
      else if (cur.col < rowTextLen(cur.row)) removeBetween(cur, { row: cur.row, col: cur.col + 1 })
      else if (cur.row < rowsRef.current - 1) removeBetween(cur, { row: cur.row + 1, col: 0 })
      return true
    }
    const typed = e.key === 'Enter' ? '\n' : e.key === 'Tab' ? '  ' : e.key.length === 1 ? e.key : null
    if (typed === null) return false
    insertText(typed, sel)
    return true
  }

  /** Ctrl/⌘+C, X or V, Ctrl+Insert, Shift+Insert, Shift+Delete: left to the browser, which fires copy/cut/paste for them. */
  function isClipboardKey(e: ReactKeyboardEvent<HTMLDivElement>): boolean {
    const k = e.key.toLowerCase()
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (k === 'c' || k === 'x' || k === 'v')) return true
    if (e.key === 'Insert' && (e.ctrlKey || e.shiftKey)) return true
    if (e.key === 'Delete' && e.shiftKey && !e.ctrlKey) return true
    return false
  }

  // Every key is relayed to the handlers, if any; with none, the built-in editing answers it. Nothing native happens
  // (no page scroll on arrows, no focus escaping on Tab) — except the clipboard keys, whose copy/cut/paste events are
  // answered below. One handler throwing doesn't stop the rest from being called.
  function handleKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (!isClipboardKey(e)) e.preventDefault()
    const info: TerminalKeyEvent = { key: e.key, code: e.code, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey }
    if (!hasKeyHandlers()) {
      defaultKey(info)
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

  function handleCopy(e: ReactClipboardEvent<HTMLDivElement>) {
    e.preventDefault()
    const sel = selectionRef.current
    if (sel) e.clipboardData.setData('text/plain', selectedText(sel))
  }

  function handleCut(e: ReactClipboardEvent<HTMLDivElement>) {
    e.preventDefault()
    const sel = selectionRef.current
    if (!sel) return
    e.clipboardData.setData('text/plain', selectedText(sel))
    if (!hasKeyHandlers()) removeSelection(sel)
  }

  function handlePaste(e: ReactClipboardEvent<HTMLDivElement>) {
    e.preventDefault()
    const text = e.clipboardData.getData('text/plain')
    if (!text) return
    if (pasteHandlersRef.current.size > 0) {
      pasteHandlersRef.current.forEach((handler) => {
        try {
          handler(text)
        } catch (err) {
          console.error(err)
        }
      })
      return
    }
    if (hasKeyHandlers()) return
    insertText(text, selectionRef.current)
  }

  /** The caret place under the pointer: before the character pressed, or after it when pressed on its right half; at the
   * end of the line when pressed past it (in the row, or beside a wrapped row's cells); below the text, the end of the last
   * line. `moveCaret` then keeps it on the text. */
  function posAt(e: ReactMouseEvent<HTMLDivElement>): { row: number; col: number } {
    const c = colsRef.current
    const target = e.target as HTMLElement | null
    const cell = target?.closest?.('[data-i]') as HTMLElement | null
    if (cell) {
      const i = Number(cell.dataset.i)
      const r = cell.getBoundingClientRect()
      return { row: Math.floor(i / c), col: (i % c) + (e.clientX > r.left + r.width / 2 ? 1 : 0) }
    }
    const rowEl = target?.closest?.('[data-row]') as HTMLElement | null
    if (rowEl) return { row: Number(rowEl.dataset.row), col: Infinity }
    return { row: Infinity, col: Infinity }
  }

  function handleMouseDown(e: ReactMouseEvent<HTMLDivElement>) {
    // No native text selection over the cells: the panel has its own. The focus is given by hand instead.
    e.preventDefault()
    containerRef.current?.focus()
    if (e.button !== 0 || hasKeyHandlers()) return
    const p = posAt(e)
    moveCaret(p.row, p.col, e.shiftKey)
    draggingRef.current = true
  }

  function handleMouseMove(e: ReactMouseEvent<HTMLDivElement>) {
    if (!draggingRef.current || (e.buttons & 1) === 0) return
    const p = posAt(e)
    moveCaret(p.row, p.col, true)
  }

  useEffect(() => {
    const stop = () => {
      draggingRef.current = false
    }
    window.addEventListener('mouseup', stop)
    return () => window.removeEventListener('mouseup', stop)
  }, [])

  // One line per row: wrapping on, a row wider than the panel flows onto more lines (`flex-wrap`); off, it keeps its
  // width and the terminal scrolls sideways.
  const rowIndexes = Array.from({ length: rows }, (_, r) => r)
  /** How many of a row's cells are drawn. All of them, except in a grid wider than the panel: then a row's blank cells past
   * the panel's width are left out — so only a row with something out there wraps onto more lines, and one very long line
   * doesn't make every other row draw as many cells. */
  const drawnCols = (row: number): number => {
    if (fitCols <= 0 || cols <= fitCols) return cols
    let n = fitCols
    for (let col = cols - 1; col >= fitCols; col--) {
      const cell = grid[row * cols + col]
      if (cell.ch || cell.fg || cell.bg) {
        n = col + 1
        break
      }
    }
    if (caretVisible && caret && caret.row === row) n = Math.max(n, caret.col + 1)
    if (selection) {
      const [lo, hi] = selectionBounds(selection)
      if (lo <= row * cols + cols - 1 && hi >= row * cols) n = Math.max(n, Math.min(cols, hi - row * cols + 1))
    }
    return n
  }
  return (
    <div className="js-playground-term-wrap">
      <div className="js-playground-term-header">
        <span className="js-playground-term-title" title={title}>
          {title}
        </span>
        <button
          type="button"
          className="js-playground-term-menu-button"
          title="Terminal options"
          aria-label="Terminal options"
          aria-haspopup="menu"
          aria-expanded={menuAt !== null}
          // Pressing it leaves the focus in the terminal; the menu takes it while open and gives it back when closed.
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => {
            if (menuAt) {
              setMenuAt(null)
              return
            }
            const box = e.currentTarget.getBoundingClientRect()
            setMenuAt({ x: box.right, y: box.bottom })
          }}
        >
          <MoreHorizontal size={14} aria-hidden="true" />
        </button>
      </div>
      {menuAt && (
        <ContextMenu
          x={menuAt.x}
          y={menuAt.y}
          onClose={() => {
            setMenuAt(null)
            containerRef.current?.focus()
          }}
          items={[
            {
              label: wrapLines ? "Don't wrap long lines (scroll sideways)" : 'Wrap long lines',
              icon: WrapText,
              onSelect: () => setWrapLinesState((w) => !w),
            },
          ]}
        />
      )}
      <div
        ref={containerRef}
        className={`js-playground-term${wrapLines ? ' js-playground-term-wrapping' : ''}`}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onCopy={handleCopy}
        onCut={handleCut}
        onPaste={handlePaste}
        aria-label="Terminal panel, fully controlled by the running JavaScript code"
      >
        <div className="js-playground-term-grid">
          <span ref={measureRef} className="js-playground-term-measure" aria-hidden="true">
            0
          </span>
          {rowIndexes.map((row) => (
            <div key={row} className="js-playground-term-row" data-row={row}>
              {grid.slice(row * cols, row * cols + drawnCols(row)).map((cell, col) => (
                <TerminalCellView
                  key={col}
                  index={row * cols + col}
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
    </div>
  )
})

export default TerminalPanel

/** Memoized so a `setCell`/`setCaret`/etc. call only re-renders the one (or few) cells whose own props
 * actually changed — not all `cols * rows` of them, which for an 80×16 grid is already over a thousand. */
const TerminalCellView = memo(function TerminalCellView({
  index,
  ch,
  fg,
  bg,
  caret,
  selected,
}: {
  index: number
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
    <span className={className} data-i={index} style={{ color, backgroundColor: background }}>
      {ch || ' '}
    </span>
  )
})
