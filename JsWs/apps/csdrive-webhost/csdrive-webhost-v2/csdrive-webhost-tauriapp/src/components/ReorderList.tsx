import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { ChevronDown, ChevronUp, GripVertical } from 'lucide-react'
import IconButton from './IconButton'

interface ReorderListProps<T> {
  items: T[]
  getId: (item: T) => string
  renderItem: (item: T) => ReactNode
  onChange: (items: T[]) => void
  /** Controlled selection, for a caller that needs to act on it too (`ClipboardManagerModal.tsx`'s own "remove
   * selected") â€” omit both to keep the selection private, as every caller before this one did. */
  selected?: Set<string>
  onSelectedChange?: (selected: Set<string>) => void
}

/** A reorderable list: drag-and-drop for mouse users, plus a selection + up/down-arrow
 * mechanism that also works on touch (holding an arrow repeats the move ~10x/sec).
 * Selected items move together as a block, preserving their relative order. */
/** Below this many ms of holding an arrow button down, it's treated as a single
 * click (one move only) â€” above it, rapid-repeat kicks in. Keeps a slightly slow
 * single click from being mistaken for the start of a long press. */
const HOLD_THRESHOLD_MS = 400
const HOLD_REPEAT_MS = 100

export default function ReorderList<T>({ items, getId, renderItem, onChange, selected: controlledSelected, onSelectedChange }: ReorderListProps<T>) {
  const [ownSelected, setOwnSelected] = useState<Set<string>>(new Set())
  const selected = controlledSelected ?? ownSelected
  const setSelected = (next: Set<string> | ((prev: Set<string>) => Set<string>)) => {
    const resolved = typeof next === 'function' ? next(selected) : next
    if (onSelectedChange) onSelectedChange(resolved)
    else setOwnSelected(resolved)
  }
  const holdThresholdTimer = useRef<number | null>(null)
  const holdRepeatTimer = useRef<number | null>(null)

  // Kept current every render so the setInterval callback in startHold always acts
  // on the latest props/state instead of a stale snapshot from when the hold began.
  const latest = useRef({ items, selected, getId, onChange })
  latest.current = { items, selected, getId, onChange }

  useEffect(() => {
    const ids = new Set(items.map(getId))
    setSelected((prev) => {
      let changed = false
      const next = new Set<string>()
      prev.forEach((id) => {
        if (ids.has(id)) next.add(id)
        else changed = true
      })
      return changed ? next : prev
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items])

  useEffect(() => stopHold, [])

  // The row whose checkbox was last clicked without Shift — where a Shift+click range starts.
  const rangeAnchor = useRef<string | null>(null)

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  /** A checkbox click: Shift selects every row from the last one clicked to this one (adding to what's
   * already selected), the way a file list does; a plain click toggles the one row and becomes the anchor. */
  function clickCheckbox(id: string, shift: boolean) {
    const ids = items.map(getId)
    const from = rangeAnchor.current === null ? -1 : ids.indexOf(rangeAnchor.current)
    const to = ids.indexOf(id)
    if (shift && from >= 0 && to >= 0) {
      const [a, b] = from <= to ? [from, to] : [to, from]
      setSelected((prev) => new Set([...prev, ...ids.slice(a, b + 1)]))
      return
    }
    rangeAnchor.current = id
    toggle(id)
  }

  function moveOnce(direction: 'up' | 'down') {
    const { items: curItems, selected: curSelected, getId: curGetId, onChange: curOnChange } = latest.current
    if (curSelected.size === 0) return
    const arr = curItems.slice()
    if (direction === 'up') {
      for (let i = 1; i < arr.length; i++) {
        if (curSelected.has(curGetId(arr[i])) && !curSelected.has(curGetId(arr[i - 1]))) {
          const tmp = arr[i - 1]
          arr[i - 1] = arr[i]
          arr[i] = tmp
        }
      }
    } else {
      for (let i = arr.length - 2; i >= 0; i--) {
        if (curSelected.has(curGetId(arr[i])) && !curSelected.has(curGetId(arr[i + 1]))) {
          const tmp = arr[i + 1]
          arr[i + 1] = arr[i]
          arr[i] = tmp
        }
      }
    }
    curOnChange(arr)
  }

  function stopHold() {
    if (holdThresholdTimer.current !== null) {
      window.clearTimeout(holdThresholdTimer.current)
      holdThresholdTimer.current = null
    }
    if (holdRepeatTimer.current !== null) {
      window.clearInterval(holdRepeatTimer.current)
      holdRepeatTimer.current = null
    }
  }

  function startHold(direction: 'up' | 'down') {
    stopHold()
    moveOnce(direction)
    holdThresholdTimer.current = window.setTimeout(() => {
      holdRepeatTimer.current = window.setInterval(() => moveOnce(direction), HOLD_REPEAT_MS)
    }, HOLD_THRESHOLD_MS)
  }

  // ---- Drag and drop, with a live gap where the drop would land ----
  // Asked for directly: "while keeping the pointer pressed and hovering over other rows, add a space in the
  // place where the current tab(s) would be inserted if dropped instantly." `drag.gap` is an insertion point
  // between rows (0 = before the first row, items.length = after the last), worked out from which half of the
  // hovered row the pointer is in, and updated on every `dragover`. Dragging a *selected* row carries the
  // whole selection, the same block the up/down arrows already move; an unselected row moves on its own.
  const [drag, setDrag] = useState<{ ids: Set<string>; gap: number | null; height: number } | null>(null)
  const dragRef = useRef(drag)
  dragRef.current = drag

  /** `items` with the dragged rows taken out and put back, in their own order, at `gap`. */
  function reordered(ids: Set<string>, gap: number): T[] {
    const moving = items.filter((it) => ids.has(getId(it)))
    const rest = items.filter((it) => !ids.has(getId(it)))
    const before = items.slice(0, gap).filter((it) => !ids.has(getId(it))).length
    return [...rest.slice(0, before), ...moving, ...rest.slice(before)]
  }

  /** True when dropping at `gap` would change nothing â€” no gap is shown there, so the space only ever
   * appears where a drop would really move something. */
  function isNoOp(ids: Set<string>, gap: number): boolean {
    const next = reordered(ids, gap)
    return next.every((it, i) => getId(it) === getId(items[i]))
  }

  function startDrag(e: DragEvent<HTMLLIElement>, id: string) {
    const ids = selected.has(id) ? new Set(selected) : new Set([id])
    // The gap is as tall as the rows being moved, so the list makes room for exactly what will land there.
    const list = e.currentTarget.parentElement
    let height = 0
    list?.querySelectorAll<HTMLElement>(':scope > li[data-reorder-id]').forEach((li) => {
      if (ids.has(li.dataset.reorderId!)) height += li.getBoundingClientRect().height
    })
    height += 4 * (ids.size - 1) // .reorder-items' own row gap
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', id)
    setDrag({ ids, gap: null, height })
  }

  function overRow(e: DragEvent<HTMLLIElement>, index: number) {
    const current = dragRef.current
    if (!current) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    const box = e.currentTarget.getBoundingClientRect()
    let gap = e.clientY < box.top + box.height / 2 ? index : index + 1
    if (isNoOp(current.ids, gap)) gap = -1
    const shown = gap === -1 ? null : gap
    if (shown !== current.gap) setDrag({ ...current, gap: shown })
  }

  function endDrag() {
    setDrag(null)
  }

  function commitDrop(e: DragEvent) {
    e.preventDefault()
    const current = dragRef.current
    setDrag(null)
    if (!current || current.gap === null) return
    onChange(reordered(current.ids, current.gap))
  }

  const gapElement = drag && drag.gap !== null && (
    <li
      key="__drop-gap"
      className="reorder-drop-gap"
      style={{ height: drag.height }}
      aria-hidden="true"
      onDragOver={(e) => {
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
      }}
    />
  )

  return (
    <div className="reorder-list">
      <div className="reorder-list-controls">
        <span className="muted">{selected.size === 0 ? 'Select items to reorder' : `${selected.size} selected`}</span>
        <div className="toolbar-actions">
          <IconButton
            icon={ChevronUp}
            label="Move up"
            disabled={selected.size === 0}
            onMouseDown={() => startHold('up')}
            onMouseUp={stopHold}
            onMouseLeave={stopHold}
            onTouchStart={(e) => {
              e.preventDefault()
              startHold('up')
            }}
            onTouchEnd={stopHold}
          />
          <IconButton
            icon={ChevronDown}
            label="Move down"
            disabled={selected.size === 0}
            onMouseDown={() => startHold('down')}
            onMouseUp={stopHold}
            onMouseLeave={stopHold}
            onTouchStart={(e) => {
              e.preventDefault()
              startHold('down')
            }}
            onTouchEnd={stopHold}
          />
        </div>
      </div>
      <ul
        className="reorder-items"
        onDrop={commitDrop}
        onDragOver={(e) => {
          // The thin spaces between rows belong to the list itself: allow a drop there too (onto the gap
          // already shown), or releasing in between would silently do nothing.
          if (dragRef.current) e.preventDefault()
        }}
        onDragLeave={(e) => {
          // Leaving the list altogether (not just moving onto a child) takes the gap away: a drop outside
          // the list moves nothing.
          if (drag && !e.currentTarget.contains(e.relatedTarget as Node | null)) setDrag({ ...drag, gap: null })
        }}
      >
        {items.flatMap((item, index) => {
          const id = getId(item)
          const row = (
            <li
              key={id}
              data-reorder-id={id}
              className={`reorder-item ${selected.has(id) ? 'selected' : ''} ${drag?.ids.has(id) ? 'dragging' : ''}`}
              draggable
              onDragStart={(e) => startDrag(e, id)}
              onDragOver={(e) => overRow(e, index)}
              onDragEnd={endDrag}
            >
              <label className="reorder-item-select">
                <input
                  type="checkbox"
                  checked={selected.has(id)}
                  title="Shift+click selects every row from the last one clicked"
                  onChange={() => {}}
                  onClick={(e) => clickCheckbox(id, e.shiftKey)}
                />
              </label>
              <GripVertical size={14} strokeWidth={2} className="reorder-grip" aria-hidden="true" />
              <div className="reorder-item-content">{renderItem(item)}</div>
            </li>
          )
          return drag?.gap === index ? [gapElement, row] : [row]
        })}
        {drag?.gap === items.length && gapElement}
      </ul>
    </div>
  )
}
