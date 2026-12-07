import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from 'lucide-react'

export type ColHidden = 'none' | 'left' | 'right'
export type RowHidden = 'none' | 'top' | 'bottom'
/** One of row mode's three dividers' own hidden state — `'left'`/`'right'` mean *that divider's own*
 * left/right neighbor, never "the whole left/right half" the way grid mode's `ColHidden` does (row mode has
 * no halves, only adjacent pairs). */
export type DividerHidden = 'none' | 'left' | 'right'
/** `'grid'`: the original 2×2 layout. `'row'`: all 4 panels side by side ("an option for them all to sit on
 * the same row"). `'columns'`: three columns — the editor over the terminal on the left (resized and collapsed
 * up/down), the output pane in the middle and the custom panel on the right (resized and collapsed sideways). */
export type LayoutMode = 'grid' | 'row' | 'columns'

export interface GridModeState {
  colHidden: ColHidden
  rowHidden: RowHidden
  colSplit: number
  rowSplit: number
}

export interface RowModeState {
  /** One entry per divider (between panel 0↔1, 1↔2, 2↔3). */
  hidden: [DividerHidden, DividerHidden, DividerHidden]
  /** One relative weight per panel (`topLeft`, `bottomLeft`, `topRight`, `bottomRight`, left to right in
   * row mode — see the module doc for why that's the order). Not required to sum to anything in particular:
   * they're plain CSS `fr` weights, relative only to each other. */
  weights: [number, number, number, number]
}

/** The three-column layout: the editor over the terminal in the left column, the output pane in the middle one
 * and the custom panel in the right one. */
export interface ColumnsModeState {
  /** The left column's own split, between the editor (top) and the terminal (bottom) — as grid mode's rows. */
  rowHidden: RowHidden
  rowSplit: number
  /** One entry per divider between columns (left↔middle, middle↔right); `'left'`/`'right'` mean that divider's
   * own neighbor, as in row mode — so collapsing the left column takes the editor and the terminal together. */
  hidden: [DividerHidden, DividerHidden]
  /** One relative weight per column, left to right (plain CSS `fr` weights, as in row mode). */
  weights: [number, number, number]
}

export interface FourPanelLayoutState {
  mode: LayoutMode
  grid: GridModeState
  row: RowModeState
  columns: ColumnsModeState
}

/** What `JsPlaygroundApp.tsx` exposes as `jsPlayground.layout` — "all actions performed by this app should
 * be available as api on the jsPlayground object," asked for directly. Both `grid` and `row` are always
 * present regardless of which `mode` is actually showing, so a script can pre-configure the *other* mode's
 * layout before ever switching to it. */
export interface FourPanelGridHandle {
  getMode(): LayoutMode
  setMode(mode: LayoutMode): void
  /** Everything at once — what `JsPlaygroundApp.tsx` persists under one `tab_state` key. */
  getFullState(): FourPanelLayoutState
  grid: {
    getState(): GridModeState
    setColumnHidden(value: ColHidden): void
    setRowHidden(value: RowHidden): void
    setColumnSplit(fraction: number): void
    setRowSplit(fraction: number): void
    pressLeftArrow(): void
    pressRightArrow(): void
    pressUpArrow(): void
    pressDownArrow(): void
  }
  row: {
    getState(): RowModeState
    setWeights(weights: [number, number, number, number]): void
    setDividerHidden(divider: 0 | 1 | 2, value: DividerHidden): void
    pressLeftArrow(divider: 0 | 1 | 2): void
    pressRightArrow(divider: 0 | 1 | 2): void
  }
  columns: {
    getState(): ColumnsModeState
    setRowHidden(value: RowHidden): void
    setRowSplit(fraction: number): void
    pressUpArrow(): void
    pressDownArrow(): void
    setWeights(weights: [number, number, number]): void
    setDividerHidden(divider: 0 | 1, value: DividerHidden): void
    pressLeftArrow(divider: 0 | 1): void
    pressRightArrow(divider: 0 | 1): void
  }
}

interface FourPanelGridProps {
  topLeft: ReactNode
  topRight: ReactNode
  bottomLeft: ReactNode
  bottomRight: ReactNode
  /** Restores a previously-persisted layout (`JsPlaygroundApp.tsx` loads it before this ever mounts) —
   * used only in each piece of state's own lazy initializer, never read again after that. */
  initial?: FourPanelLayoutState
  /** Fired a moment after *any* layout state actually changes (mode, a resize, a collapse/restore) — not
   * given the new state directly; the caller reads it back with `getFullState()` the instant this fires,
   * which is always safe here (see the module doc's own note on why this is a `useEffect`, not a callback
   * threaded through every single setter). */
  onChange?: () => void
}

/** "Let's make it 20px" (down from the original 40px) — both axes in grid mode, and every divider in row
 * mode. Each arrow button is sized to exactly match in CSS (`.js-playground-strip-arrow`, 20×20) — "their
 * size will now be equal to the width of the strips," asked for directly — and each now lives on its own
 * plain strip segment rather than sharing one cluster, so none of them ever extends past that segment's own
 * bounds (see the grid-mode render below). Row mode's own dividers needed no change for this: a divider's
 * own two buttons stack *vertically* inside it (`.js-playground-strip-row-divider`'s `flex-direction:
 * column`), so a 20px-wide button fits a 20px-wide strip exactly, with no competition for space on that
 * axis. */
const STRIP = 20
const MIN_SPLIT = 0.1
const MAX_SPLIT = 0.9
/** A row-mode weight is never let through zero or negative by dragging — same spirit as grid mode's split
 * clamp, just in weight-space instead of fraction-space (weights aren't required to sum to 1, so there's no
 * equivalent upper bound to enforce). */
const MIN_WEIGHT = 0.1

function clampFraction(n: number): number {
  if (!Number.isFinite(n)) return 0.5
  return Math.max(MIN_SPLIT, Math.min(MAX_SPLIT, n))
}

/** The same cyclical 3-state toggle for every axis this component has — grid mode's column/row axes *and*
 * row mode's three independent dividers all share this one function. "When all 4 panels are visible, the
 * left arrow collapses the 2 left panels... then pressing on opposing arrows brings those back; pressing on
 * the same arrow again collapses the panels on the opposite side," asked for directly, word for word:
 * - nothing collapsed yet → collapse `pressed` (the side whose arrow was just clicked).
 * - `opposite` is the side currently collapsed → this is "the opposing arrow": restore both.
 * - `pressed` is the side currently collapsed → this is "the same arrow again": collapse the *other* side
 *   instead.
 *
 * In row mode this is scoped to one divider's own two immediate neighbors rather than a whole half of the
 * grid — there's no "half" in a single row the way there was in a 2×2 grid's own rows/columns, so the same
 * rule is applied to the smallest unit that still makes sense: a pair. */
function toggleHidden<T extends string>(hidden: T | 'none', pressed: T, opposite: T): T | 'none' {
  if (hidden === opposite) return 'none'
  if (hidden === pressed) return opposite
  return pressed
}

/** Row mode's own panel order, left to right: `topLeft`, `bottomLeft`, `topRight`, `bottomRight` — a plain,
 * deterministic choice (nothing about the names themselves implies an order once there's no longer a 2×2
 * grid to read them from); documented once, here, rather than left to be reverse-engineered from the JSX. */
const ROW_ORDER: Array<'topLeft' | 'bottomLeft' | 'topRight' | 'bottomRight'> = ['topLeft', 'bottomLeft', 'topRight', 'bottomRight']

function rowPanelVisible(index: 0 | 1 | 2 | 3, hidden: readonly [DividerHidden, DividerHidden, DividerHidden]): boolean {
  if (index === 0) return hidden[0] !== 'left'
  if (index === 3) return hidden[2] !== 'right'
  if (index === 1) return hidden[0] !== 'right' && hidden[1] !== 'left'
  return hidden[1] !== 'right' && hidden[2] !== 'left'
}

/** Which of the three columns of columns mode show (0 the editor+terminal column, 1 the output, 2 the custom
 * panel) — the same rule as `rowPanelVisible`, for two dividers instead of three. */
function columnVisible(index: 0 | 1 | 2, hidden: readonly [DividerHidden, DividerHidden]): boolean {
  if (index === 0) return hidden[0] !== 'left'
  if (index === 2) return hidden[1] !== 'right'
  return hidden[0] !== 'right' && hidden[1] !== 'left'
}

const LAYOUT_MODES: readonly LayoutMode[] = ['grid', 'row', 'columns']

/** The 4-panel layout — "now that we have 4 panels let's add horizontal and vertical space between them,"
 * and, later, "let's add an option for them all to sit on the same row... of course the resizing and
 * toggling of panels has to be reimplemented for this mode." Two modes, one component: **grid** (the
 * original 2×2, with a vertical and a horizontal strip crossing at the center, a single cluster there
 * holding all four arrows) and **row** (all 4 panels side by side in one row, 3 independent dividers, each
 * with its own left/right arrow pair). Kept as one component, not two, specifically so the four panel
 * *contents* (`topLeft`/`topRight`/`bottomLeft`/`bottomRight` — the JS editor, the terminal, the output
 * pane, the custom panel) are the exact same mounted React elements regardless of mode: switching modes
 * only ever changes a `style` object's `gridColumn`/`gridRow` values on each cell's own wrapper, never
 * unmounts and remounts the cell's actual children — so Monaco's buffer, the terminal's own grid content
 * and everything else inside them survive a mode switch untouched. Only the *strips* (dividers + arrows,
 * which hold no state worth preserving) are structurally different between the two and swapped outright. */
const FourPanelGrid = forwardRef<FourPanelGridHandle, FourPanelGridProps>(function FourPanelGrid({ topLeft, topRight, bottomLeft, bottomRight, initial, onChange }, ref) {
  const [mode, setModeState] = useState<LayoutMode>(initial?.mode && LAYOUT_MODES.includes(initial.mode) ? initial.mode : 'grid')
  const [colHidden, setColHiddenState] = useState<ColHidden>(initial?.grid?.colHidden ?? 'none')
  const [rowHidden, setRowHiddenState] = useState<RowHidden>(initial?.grid?.rowHidden ?? 'none')
  const [colSplit, setColSplitState] = useState(initial?.grid?.colSplit ?? 0.5)
  const [rowSplit, setRowSplitState] = useState(initial?.grid?.rowSplit ?? 0.5)
  const [rowModeHidden, setRowModeHiddenState] = useState<[DividerHidden, DividerHidden, DividerHidden]>(initial?.row?.hidden ?? ['none', 'none', 'none'])
  const [weights, setWeightsState] = useState<[number, number, number, number]>(initial?.row?.weights ?? [1, 1, 1, 1])
  // Columns mode's own state — a layout saved before this mode existed has no `columns`, so each falls back on its own.
  const [colsRowHidden, setColsRowHiddenState] = useState<RowHidden>(initial?.columns?.rowHidden ?? 'none')
  const [colsRowSplit, setColsRowSplitState] = useState(initial?.columns?.rowSplit ?? 0.5)
  const [colsHidden, setColsHiddenState] = useState<[DividerHidden, DividerHidden]>(initial?.columns?.hidden ?? ['none', 'none'])
  const [colsWeights, setColsWeightsState] = useState<[number, number, number]>(initial?.columns?.weights ?? [1, 1, 1])
  const containerRef = useRef<HTMLDivElement | null>(null)

  // The same "ref mirrors state so a function can stay stable" pattern this file's own earlier version
  // already used — every exposed method reads *current* values through these, so none of them (and so
  // `useImperativeHandle`'s own returned object) ever has to be rebuilt when state changes.
  const modeRef = useRef(mode)
  const colHiddenRef = useRef(colHidden)
  const rowHiddenRef = useRef(rowHidden)
  const colSplitRef = useRef(colSplit)
  const rowSplitRef = useRef(rowSplit)
  const rowModeHiddenRef = useRef(rowModeHidden)
  const weightsRef = useRef(weights)
  const colsRowHiddenRef = useRef(colsRowHidden)
  const colsRowSplitRef = useRef(colsRowSplit)
  const colsHiddenRef = useRef(colsHidden)
  const colsWeightsRef = useRef(colsWeights)
  const onChangeRef = useRef(onChange)
  modeRef.current = mode
  colHiddenRef.current = colHidden
  rowHiddenRef.current = rowHidden
  colSplitRef.current = colSplit
  rowSplitRef.current = rowSplit
  rowModeHiddenRef.current = rowModeHidden
  weightsRef.current = weights
  colsRowHiddenRef.current = colsRowHidden
  colsRowSplitRef.current = colsRowSplit
  colsHiddenRef.current = colsHidden
  colsWeightsRef.current = colsWeights
  onChangeRef.current = onChange

  // Fires once after *any* of this component's own layout state has actually changed and re-rendered — not
  // threaded as an explicit new-value argument through every single setter below, because by the time this
  // effect runs, every one of the refs above has already been updated (the plain assignments happen during
  // render, which always completes before an effect from that same render fires) — so `getFullState()`,
  // called from inside the `onChange` handler itself, is always reading fresh data, never a value from
  // before the state update that triggered it.
  useEffect(() => {
    onChangeRef.current?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, colHidden, rowHidden, colSplit, rowSplit, rowModeHidden, weights, colsRowHidden, colsRowSplit, colsHidden, colsWeights])

  const setMode = useCallback((value: LayoutMode) => {
    if (LAYOUT_MODES.includes(value)) setModeState(value)
  }, [])
  const setColumnHidden = useCallback((value: ColHidden) => setColHiddenState(value), [])
  const setRowHidden = useCallback((value: RowHidden) => setRowHiddenState(value), [])
  const setColumnSplit = useCallback((fraction: number) => setColSplitState(clampFraction(fraction)), [])
  const setRowSplit = useCallback((fraction: number) => setRowSplitState(clampFraction(fraction)), [])
  const pressLeftArrow = useCallback(() => setColHiddenState((h) => toggleHidden(h, 'left', 'right')), [])
  const pressRightArrow = useCallback(() => setColHiddenState((h) => toggleHidden(h, 'right', 'left')), [])
  const pressUpArrow = useCallback(() => setRowHiddenState((h) => toggleHidden(h, 'top', 'bottom')), [])
  const pressDownArrow = useCallback(() => setRowHiddenState((h) => toggleHidden(h, 'bottom', 'top')), [])

  const setWeights = useCallback((value: [number, number, number, number]) => setWeightsState(value.map((w) => Math.max(MIN_WEIGHT, w)) as [number, number, number, number]), [])
  const setDividerHidden = useCallback((divider: 0 | 1 | 2, value: DividerHidden) => {
    setRowModeHiddenState((prev) => {
      const next = [...prev] as [DividerHidden, DividerHidden, DividerHidden]
      next[divider] = value
      return next
    })
  }, [])
  const pressRowLeftArrow = useCallback((divider: 0 | 1 | 2) => {
    setRowModeHiddenState((prev) => {
      const next = [...prev] as [DividerHidden, DividerHidden, DividerHidden]
      next[divider] = toggleHidden(prev[divider], 'left', 'right')
      return next
    })
  }, [])
  const pressRowRightArrow = useCallback((divider: 0 | 1 | 2) => {
    setRowModeHiddenState((prev) => {
      const next = [...prev] as [DividerHidden, DividerHidden, DividerHidden]
      next[divider] = toggleHidden(prev[divider], 'right', 'left')
      return next
    })
  }, [])

  const setColsRowHidden = useCallback((value: RowHidden) => setColsRowHiddenState(value), [])
  const setColsRowSplit = useCallback((fraction: number) => setColsRowSplitState(clampFraction(fraction)), [])
  const pressColsUpArrow = useCallback(() => setColsRowHiddenState((h) => toggleHidden(h, 'top', 'bottom')), [])
  const pressColsDownArrow = useCallback(() => setColsRowHiddenState((h) => toggleHidden(h, 'bottom', 'top')), [])
  const setColsWeights = useCallback((value: [number, number, number]) => setColsWeightsState(value.map((w) => Math.max(MIN_WEIGHT, w)) as [number, number, number]), [])
  const setColsDividerHidden = useCallback((divider: 0 | 1, value: DividerHidden) => {
    setColsHiddenState((prev) => {
      const next = [...prev] as [DividerHidden, DividerHidden]
      next[divider] = value
      return next
    })
  }, [])
  const pressColsLeftArrow = useCallback((divider: 0 | 1) => {
    setColsHiddenState((prev) => {
      const next = [...prev] as [DividerHidden, DividerHidden]
      next[divider] = toggleHidden(prev[divider], 'left', 'right')
      return next
    })
  }, [])
  const pressColsRightArrow = useCallback((divider: 0 | 1) => {
    setColsHiddenState((prev) => {
      const next = [...prev] as [DividerHidden, DividerHidden]
      next[divider] = toggleHidden(prev[divider], 'right', 'left')
      return next
    })
  }, [])

  const getGridState = useCallback((): GridModeState => ({ colHidden: colHiddenRef.current, rowHidden: rowHiddenRef.current, colSplit: colSplitRef.current, rowSplit: rowSplitRef.current }), [])
  const getRowState = useCallback((): RowModeState => ({ hidden: rowModeHiddenRef.current, weights: weightsRef.current }), [])
  const getColumnsState = useCallback(
    (): ColumnsModeState => ({ rowHidden: colsRowHiddenRef.current, rowSplit: colsRowSplitRef.current, hidden: colsHiddenRef.current, weights: colsWeightsRef.current }),
    [],
  )
  const getMode = useCallback(() => modeRef.current, [])
  const getFullState = useCallback(
    (): FourPanelLayoutState => ({ mode: modeRef.current, grid: getGridState(), row: getRowState(), columns: getColumnsState() }),
    [getGridState, getRowState, getColumnsState],
  )

  useImperativeHandle(
    ref,
    () => ({
      getMode,
      setMode,
      getFullState,
      grid: { getState: getGridState, setColumnHidden, setRowHidden, setColumnSplit, setRowSplit, pressLeftArrow, pressRightArrow, pressUpArrow, pressDownArrow },
      row: { getState: getRowState, setWeights, setDividerHidden, pressLeftArrow: pressRowLeftArrow, pressRightArrow: pressRowRightArrow },
      columns: {
        getState: getColumnsState,
        setRowHidden: setColsRowHidden,
        setRowSplit: setColsRowSplit,
        pressUpArrow: pressColsUpArrow,
        pressDownArrow: pressColsDownArrow,
        setWeights: setColsWeights,
        setDividerHidden: setColsDividerHidden,
        pressLeftArrow: pressColsLeftArrow,
        pressRightArrow: pressColsRightArrow,
      },
    }),
    [
      getMode, setMode, getFullState, getGridState, setColumnHidden, setRowHidden, setColumnSplit, setRowSplit, pressLeftArrow, pressRightArrow, pressUpArrow, pressDownArrow,
      getRowState, setWeights, setDividerHidden, pressRowLeftArrow, pressRowRightArrow,
      getColumnsState, setColsRowHidden, setColsRowSplit, pressColsUpArrow, pressColsDownArrow, setColsWeights, setColsDividerHidden, pressColsLeftArrow, pressColsRightArrow,
    ],
  )

  // ── Dragging (both modes) ────────────────────────────────────────────────────────────────────────────
  // Grid mode: a drag directly computes an absolute fraction from the pointer's own position. Row mode: a
  // drag transfers *weight* between the two panels next to the dragged divider, computed from how far the
  // pointer has moved since the drag began (not an absolute position — there's no single "fraction" for a
  // weight-based layout the way there is for grid mode's 0–1 splits).
  // `'colsRow'`: the strip between the editor and the terminal in columns mode.
  const dragKindRef = useRef<'col' | 'row' | 'colsRow' | null>(null)
  const dragDividerRef = useRef<0 | 1 | 2 | null>(null)
  const dragStartRef = useRef<{ x: number; weights: [number, number, number, number] } | null>(null)

  const beginGridDrag = useCallback((e: ReactPointerEvent<HTMLDivElement>, kind: 'col' | 'row' | 'colsRow') => {
    if ((e.target as HTMLElement).closest('.js-playground-strip-arrow')) return
    if (kind === 'col' && colHiddenRef.current !== 'none') return
    if (kind === 'row' && rowHiddenRef.current !== 'none') return
    if (kind === 'colsRow' && colsRowHiddenRef.current !== 'none') return
    dragKindRef.current = kind
    e.currentTarget.setPointerCapture(e.pointerId)
  }, [])
  const onVerticalPointerDown = useCallback((e: ReactPointerEvent<HTMLDivElement>) => beginGridDrag(e, 'col'), [beginGridDrag])
  const onHorizontalPointerDown = useCallback((e: ReactPointerEvent<HTMLDivElement>) => beginGridDrag(e, 'row'), [beginGridDrag])
  const onColsHorizontalPointerDown = useCallback((e: ReactPointerEvent<HTMLDivElement>) => beginGridDrag(e, 'colsRow'), [beginGridDrag])
  const onGridStripPointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const kind = dragKindRef.current
      const rect = containerRef.current?.getBoundingClientRect()
      if (!kind || !rect) return
      if (kind === 'col') {
        const usable = rect.width - STRIP
        if (usable > 0) setColumnSplit((e.clientX - rect.left - STRIP / 2) / usable)
      } else {
        const usable = rect.height - STRIP
        if (usable > 0) (kind === 'row' ? setRowSplit : setColsRowSplit)((e.clientY - rect.top - STRIP / 2) / usable)
      }
    },
    [setColumnSplit, setRowSplit, setColsRowSplit],
  )
  const onGridStripPointerUp = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    dragKindRef.current = null
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      /* already released, e.g. if the pointer never actually captured */
    }
  }, [])

  const onRowStripPointerDown = useCallback((e: ReactPointerEvent<HTMLDivElement>, divider: 0 | 1 | 2) => {
    if ((e.target as HTMLElement).closest('.js-playground-strip-arrow')) return
    const h = rowModeHiddenRef.current
    if (!rowPanelVisible(divider, h) || !rowPanelVisible((divider + 1) as 0 | 1 | 2 | 3, h)) return
    dragDividerRef.current = divider
    dragStartRef.current = { x: e.clientX, weights: weightsRef.current }
    e.currentTarget.setPointerCapture(e.pointerId)
  }, [])
  const onRowStripPointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const divider = dragDividerRef.current
      const start = dragStartRef.current
      const rect = containerRef.current?.getBoundingClientRect()
      if (divider === null || !start || !rect) return
      const totalAvailablePx = rect.width - 3 * STRIP
      if (totalAvailablePx <= 0) return
      const visible = [0, 1, 2, 3].filter((i) => rowPanelVisible(i as 0 | 1 | 2 | 3, rowModeHiddenRef.current))
      const totalWeight = visible.reduce((sum, i) => sum + start.weights[i], 0)
      if (totalWeight <= 0) return
      const pxPerWeight = totalAvailablePx / totalWeight
      const weightDelta = (e.clientX - start.x) / pxPerWeight
      const next = [...start.weights] as [number, number, number, number]
      next[divider] = Math.max(MIN_WEIGHT, start.weights[divider] + weightDelta)
      next[divider + 1] = Math.max(MIN_WEIGHT, start.weights[divider + 1] - weightDelta)
      setWeightsState(next)
    },
    [],
  )
  const onRowStripPointerUp = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    dragDividerRef.current = null
    dragStartRef.current = null
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      /* already released */
    }
  }, [])

  // Columns mode's two dividers: the same weight transfer as row mode's, over three columns.
  const dragColsDividerRef = useRef<0 | 1 | null>(null)
  const dragColsStartRef = useRef<{ x: number; weights: [number, number, number] } | null>(null)
  const onColsStripPointerDown = useCallback((e: ReactPointerEvent<HTMLDivElement>, divider: 0 | 1) => {
    if ((e.target as HTMLElement).closest('.js-playground-strip-arrow')) return
    const h = colsHiddenRef.current
    if (!columnVisible(divider, h) || !columnVisible((divider + 1) as 0 | 1 | 2, h)) return
    dragColsDividerRef.current = divider
    dragColsStartRef.current = { x: e.clientX, weights: colsWeightsRef.current }
    e.currentTarget.setPointerCapture(e.pointerId)
  }, [])
  const onColsStripPointerMove = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const divider = dragColsDividerRef.current
    const start = dragColsStartRef.current
    const rect = containerRef.current?.getBoundingClientRect()
    if (divider === null || !start || !rect) return
    const totalAvailablePx = rect.width - 2 * STRIP
    if (totalAvailablePx <= 0) return
    const visible = [0, 1, 2].filter((i) => columnVisible(i as 0 | 1 | 2, colsHiddenRef.current))
    const totalWeight = visible.reduce((sum, i) => sum + start.weights[i], 0)
    if (totalWeight <= 0) return
    const weightDelta = (e.clientX - start.x) / (totalAvailablePx / totalWeight)
    const next = [...start.weights] as [number, number, number]
    next[divider] = Math.max(MIN_WEIGHT, start.weights[divider] + weightDelta)
    next[divider + 1] = Math.max(MIN_WEIGHT, start.weights[divider + 1] - weightDelta)
    setColsWeightsState(next)
  }, [])
  const onColsStripPointerUp = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    dragColsDividerRef.current = null
    dragColsStartRef.current = null
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      /* already released */
    }
  }, [])

  // ── Rendering ────────────────────────────────────────────────────────────────────────────────────────
  const leftFr = colHidden === 'left' ? 0 : colSplit
  const rightFr = colHidden === 'right' ? 0 : 1 - colSplit
  const topFr = rowHidden === 'top' ? 0 : rowSplit
  const bottomFr = rowHidden === 'bottom' ? 0 : 1 - rowSplit
  const rowFrs = ROW_ORDER.map((_, i) => (rowPanelVisible(i as 0 | 1 | 2 | 3, rowModeHidden) ? weights[i] : 0))

  // "If I collapse the bottom panels, the top panels are not resized to take the full height" — reported
  // live, and the real cause turned out to be stranger than an automatic-minimum-size issue: this WebView2
  // build mis-sizes a *lone* flexible track whose own value is under 1. `0px 20px 0.5fr` (one side
  // literally `0px`, the strip, then the one remaining side at its real `rowSplit`/`colSplit` fraction)
  // measured the `0.5fr` track at exactly **half** the free space, as if `0.5fr` had silently become "0.5 of
  // the whole container" the instant it had no other `fr` sibling to share against — confirmed live:
  // `50fr` and `1fr` both correctly claimed the *entire* free space as the sole flexible track (the only
  // thing a lone `fr` track should ever do, whatever its own number says), while `0.5fr` alone claimed only
  // half of it. Two or more flexible tracks together were confirmed correct regardless of their individual
  // magnitudes (`0.5fr 1fr` genuinely split 1:2) — so the bug is specific to the "exactly one real `fr`
  // track, everything else a fixed pixel value" shape, which is exactly what collapsing one side of an axis
  // produces. `frTracks` is the one place this is worked around, for every caller at once: a weight of `0`
  // is always a literal `0px` (never `fr`, so it can't even participate in the quirk), and when that leaves
  // only *one* nonzero weight among the rest, that one is rendered as a plain `1fr` instead of its own raw
  // fraction — semantically identical (the sole flexible track always gets everything that's left, whatever
  // its number said), and it sidesteps the bug outright rather than chasing its exact trigger condition at
  // every call site that could ever hit it.
  function frTracks(weights: number[]): string[] {
    const nonzeroCount = weights.filter((w) => w > 0).length
    return weights.map((w) => (w <= 0 ? '0px' : nonzeroCount === 1 ? '1fr' : `${w}fr`))
  }

  const [leftTrack, rightTrack] = frTracks([leftFr, rightFr])
  const [topTrack, bottomTrack] = frTracks([topFr, bottomFr])
  const rowTracks = frTracks(rowFrs)
  const colsTracks = frTracks(colsWeights.map((w, i) => (columnVisible(i as 0 | 1 | 2, colsHidden) ? w : 0)))
  const [colsTopTrack, colsBottomTrack] = frTracks([colsRowHidden === 'top' ? 0 : colsRowSplit, colsRowHidden === 'bottom' ? 0 : 1 - colsRowSplit])

  const containerStyle: CSSProperties =
    mode === 'grid'
      ? {
          gridTemplateColumns: `${leftTrack} ${STRIP}px ${rightTrack}`,
          gridTemplateRows: `${topTrack} ${STRIP}px ${bottomTrack}`,
        }
      : mode === 'row'
        ? {
            gridTemplateColumns: `${rowTracks[0]} ${STRIP}px ${rowTracks[1]} ${STRIP}px ${rowTracks[2]} ${STRIP}px ${rowTracks[3]}`,
            gridTemplateRows: '1fr',
          }
        : {
            // Three rows only matter to the left column (the editor, the strip, the terminal); the middle and
            // right columns span all three.
            gridTemplateColumns: `${colsTracks[0]} ${STRIP}px ${colsTracks[1]} ${STRIP}px ${colsTracks[2]}`,
            gridTemplateRows: `${colsTopTrack} ${STRIP}px ${colsBottomTrack}`,
          }

  const panels: Record<'topLeft' | 'topRight' | 'bottomLeft' | 'bottomRight', ReactNode> = { topLeft, topRight, bottomLeft, bottomRight }
  const gridCellStyle: Record<'topLeft' | 'topRight' | 'bottomLeft' | 'bottomRight', CSSProperties> = {
    topLeft: { gridColumn: 1, gridRow: 1 },
    topRight: { gridColumn: 3, gridRow: 1 },
    bottomLeft: { gridColumn: 1, gridRow: 3 },
    bottomRight: { gridColumn: 3, gridRow: 3 },
  }
  const rowCellStyle: Record<'topLeft' | 'bottomLeft' | 'topRight' | 'bottomRight', CSSProperties> = {
    topLeft: { gridColumn: 1, gridRow: 1 },
    bottomLeft: { gridColumn: 3, gridRow: 1 },
    topRight: { gridColumn: 5, gridRow: 1 },
    bottomRight: { gridColumn: 7, gridRow: 1 },
  }
  const columnsCellStyle: Record<'topLeft' | 'bottomLeft' | 'topRight' | 'bottomRight', CSSProperties> = {
    topLeft: { gridColumn: 1, gridRow: 1 },
    bottomLeft: { gridColumn: 1, gridRow: 3 },
    topRight: { gridColumn: 3, gridRow: '1 / 4' },
    bottomRight: { gridColumn: 5, gridRow: '1 / 4' },
  }
  const cellStyle = mode === 'grid' ? gridCellStyle : mode === 'row' ? rowCellStyle : columnsCellStyle

  const vertical = (gridRow: number, button?: ReactNode) => (
    <div className="js-playground-strip js-playground-strip-vertical" style={{ gridColumn: 2, gridRow }} onPointerDown={onVerticalPointerDown} onPointerMove={onGridStripPointerMove} onPointerUp={onGridStripPointerUp}>
      {button}
    </div>
  )
  const horizontal = (gridColumn: number, button?: ReactNode) => (
    <div className="js-playground-strip js-playground-strip-horizontal" style={{ gridColumn, gridRow: 2 }} onPointerDown={onHorizontalPointerDown} onPointerMove={onGridStripPointerMove} onPointerUp={onGridStripPointerUp}>
      {button}
    </div>
  )

  return (
    <div ref={containerRef} className="js-playground-grid" style={containerStyle}>
      {(['topLeft', 'topRight', 'bottomLeft', 'bottomRight'] as const).map((which) => (
        <div key={which} className="js-playground-grid-cell" style={cellStyle[which]}>
          {panels[which]}
        </div>
      ))}

      {mode === 'grid' ? (
        <>
          {/* Asked for directly — "they should no longer stay grouped in a 40x40 box and none of them
              should overlap any of the panels at all (each should fit perfectly in one of the strips)":
              rather than one shared cluster, each of the 4 arrows now lives on its own plain strip segment,
              exactly as wide/tall as that segment already is (the button's own CSS size matches `STRIP`),
              so none of them ever extends past its own strip's own bounds. Left/right ride the *vertical*
              strip's own two
              segments (the same strip a left/right drag already resizes) and up/down ride the *horizontal*
              strip's own two segments (same reasoning) — a plain, arbitrary but documented split of which
              segment gets which of a pair, since both segments of one axis control the identical property
              and there's no spatial reason to prefer one over the other. `vertical`/`horizontal` center
              their one child via plain flexbox (`.js-playground-strip-vertical`/`-horizontal`'s own
              `display: flex; align-items/justify-content: center`), so a single 20×20 button sits centered
              within a segment that's otherwise much longer on its other axis. */}
          {vertical(
            1,
            <button type="button" className="js-playground-strip-arrow" title="Collapse or restore the left panels" aria-label="Collapse or restore the left panels" onClick={pressLeftArrow}>
              <ChevronLeft size={12} aria-hidden="true" />
            </button>,
          )}
          {vertical(
            3,
            <button type="button" className="js-playground-strip-arrow" title="Collapse or restore the right panels" aria-label="Collapse or restore the right panels" onClick={pressRightArrow}>
              <ChevronRight size={12} aria-hidden="true" />
            </button>,
          )}
          {horizontal(
            1,
            <button type="button" className="js-playground-strip-arrow" title="Collapse or restore the top panels" aria-label="Collapse or restore the top panels" onClick={pressUpArrow}>
              <ChevronUp size={12} aria-hidden="true" />
            </button>,
          )}
          {horizontal(
            3,
            <button type="button" className="js-playground-strip-arrow" title="Collapse or restore the bottom panels" aria-label="Collapse or restore the bottom panels" onClick={pressDownArrow}>
              <ChevronDown size={12} aria-hidden="true" />
            </button>,
          )}
          {/* The one crossing cell neither axis's own collapse ever hides — no button of its own any more
              (all four moved onto their own plain segment above), just a plain, draggable connector square
              kept for visual continuity (so the divider still reads as one unbroken line through the
              center) and so a drag started from the exact crossing pixel still does something. */}
          <div className="js-playground-strip js-playground-strip-cluster" style={{ gridColumn: 2, gridRow: 2 }} onPointerDown={onVerticalPointerDown} onPointerMove={onGridStripPointerMove} onPointerUp={onGridStripPointerUp} />
        </>
      ) : mode === 'columns' ? (
        <>
          {/* The strip between the editor and the terminal, in the left column only: drags resize them,
              and its two arrows collapse/restore them — the same cycle as grid mode's up/down arrows. */}
          <div
            className="js-playground-strip js-playground-strip-horizontal js-playground-strip-pair"
            style={{ gridColumn: 1, gridRow: 2 }}
            onPointerDown={onColsHorizontalPointerDown}
            onPointerMove={onGridStripPointerMove}
            onPointerUp={onGridStripPointerUp}
          >
            <button type="button" className="js-playground-strip-arrow" title="Collapse or restore the editor" aria-label="Collapse or restore the editor" onClick={pressColsUpArrow}>
              <ChevronUp size={12} aria-hidden="true" />
            </button>
            <button type="button" className="js-playground-strip-arrow" title="Collapse or restore the terminal" aria-label="Collapse or restore the terminal" onClick={pressColsDownArrow}>
              <ChevronDown size={12} aria-hidden="true" />
            </button>
          </div>
          {/* The two dividers between the columns, full height, each with its own left/right pair as in row mode. */}
          {([0, 1] as const).map((divider) => (
            <div
              key={divider}
              className="js-playground-strip js-playground-strip-row-divider"
              style={{ gridColumn: divider * 2 + 2, gridRow: '1 / 4' }}
              onPointerDown={(e) => onColsStripPointerDown(e, divider)}
              onPointerMove={onColsStripPointerMove}
              onPointerUp={onColsStripPointerUp}
            >
              <button type="button" className="js-playground-strip-arrow" title="Collapse or restore the column to the left" aria-label="Collapse or restore the column to the left" onClick={() => pressColsLeftArrow(divider)}>
                <ChevronLeft size={12} aria-hidden="true" />
              </button>
              <button type="button" className="js-playground-strip-arrow" title="Collapse or restore the column to the right" aria-label="Collapse or restore the column to the right" onClick={() => pressColsRightArrow(divider)}>
                <ChevronRight size={12} aria-hidden="true" />
              </button>
            </div>
          ))}
        </>
      ) : (
        ([0, 1, 2] as const).map((divider) => (
          <div
            key={divider}
            className="js-playground-strip js-playground-strip-row-divider"
            style={{ gridColumn: divider * 2 + 2, gridRow: 1 }}
            onPointerDown={(e) => onRowStripPointerDown(e, divider)}
            onPointerMove={onRowStripPointerMove}
            onPointerUp={onRowStripPointerUp}
          >
            <button type="button" className="js-playground-strip-arrow" title="Collapse or restore the panel to the left" aria-label="Collapse or restore the panel to the left" onClick={() => pressRowLeftArrow(divider)}>
              <ChevronLeft size={12} aria-hidden="true" />
            </button>
            <button type="button" className="js-playground-strip-arrow" title="Collapse or restore the panel to the right" aria-label="Collapse or restore the panel to the right" onClick={() => pressRowRightArrow(divider)}>
              <ChevronRight size={12} aria-hidden="true" />
            </button>
          </div>
        ))
      )}
    </div>
  )
})

export default FourPanelGrid
