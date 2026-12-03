import { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { functionSource, inlineLabel, kindOf, ownEntries, previewOf } from '../lib/consoleInspect'

/** Caps how many of an expanded node's own entries are ever turned into real DOM — the same kind of
 * size-based safety net this app's own internal clipboard stack and the JS Playground's own output pane
 * already use (CLAUDE.md's `MAX_OUTPUT_ENTRIES`): nothing stops a person's own code from logging an array
 * with a million elements, and rendering all of them as `<li>`s the instant someone clicks the triangle
 * would hang the page for no good reason. */
const MAX_EXPANDED_ENTRIES = 500

interface ConsoleValueProps {
  value: unknown
  /** True only for a `console.log(...)` argument shown directly, never for a nested property — the one
   * thing that changes how a leaf renders: a top-level string shows unquoted (`console.log('hi')` → `hi`,
   * matching the real console, and the already-approved behavior this had before this feature existed)
   * while a nested one is quoted (`{a: "hi"}`'s own `a` reads `"hi"`, the way a browser's own devtools does
   * it too), and a top-level function shows its full source (already correct, confirmed live, and the one
   * thing that was never part of the reported bug) rather than the collapsed `ƒ name()` a nested one does. */
  topLevel?: boolean
  /** The chain of still-open ancestors a deeper expansion is nested inside, purely to catch a value that
   * refers back to one of them (`const o = {}; o.self = o`) — expanding into it again would recurse
   * forever. A *preview* (`previewOf`, from `lib/consoleInspect.ts`) never needs this: it only ever names a
   * child's own one-line label, one level deep, so it can't recurse into a cycle in the first place. */
  ancestors?: ReadonlySet<object>
  /** How many levels of an object/array (or a function with properties of its own) start already expanded:
   * `0` (the default) starts collapsed, `1` opens this value's own members, `2` theirs too, and so on. Set by
   * `jsPlayground.console.log([...{ value, expandTo }])` — a plain `console.log` always starts collapsed. */
  expandTo?: number
}

const NO_ANCESTORS: ReadonlySet<object> = new Set()

/** Renders one `console.log`/`warn`/`error`/… argument the way a browser's own devtools console roughly
 * does — for the JS Playground's own output pane, which has no devtools of its own to lean on (see
 * `lib/consoleInspect.ts`'s own doc comment for why a plain `JSON.stringify` can't be trusted for this: it
 * silently drops every function-valued property, which is exactly what made a real object print as the
 * indistinguishable, misleading `"{}"`, reported live). A plain value renders as colored inline text; an
 * object/array (or a `Map`/`Set`/`Date`/`RegExp`, each read some other way `Object.entries` alone can't —
 * see `lib/consoleInspect.ts`) gets a disclosure triangle and expands in place, recursively, the same way a
 * real console's own object inspector does. **A function gets one too, but only if it actually has its own
 * extra properties to show** (asked for directly, after the first version made every function an
 * unconditional leaf: "certain functions had some properties added to them just like for regular objects
 * [jQuery, say] — we should have a way to expand function objects too") — a plain function with nothing
 * attached to it stays exactly the simple leaf it always was, nothing pointless to click. */
export default function ConsoleValue({ value, topLevel = false, ancestors = NO_ANCESTORS, expandTo = 0 }: ConsoleValueProps) {
  const kind = kindOf(value)

  if ((kind === 'array' || kind === 'object' || kind === 'function') && ancestors.has(value as object)) {
    return <span className="console-value tok-quiet">[Circular]</span>
  }

  switch (kind) {
    case 'string':
      // A top-level string is the message itself — unquoted, in a colour of its own (`console-value-message`,
      // js-playground.css), so it never reads like a number, a literal or an object's members:
      // `console.log('42', 42)` shows two differently coloured `42`s. Nested, a string is a value, quoted and coloured.
      return topLevel ? (
        <span className="console-value console-value-message">{value as string}</span>
      ) : (
        <span className="console-value tok-string">{JSON.stringify(value)}</span>
      )
    case 'number':
    case 'bigint':
      return <span className="console-value tok-number">{inlineLabel(value)}</span>
    case 'boolean':
    case 'null':
    case 'undefined':
      return <span className="console-value tok-literal">{inlineLabel(value)}</span>
    case 'symbol':
      return <span className="console-value tok-string">{inlineLabel(value)}</span>
    case 'function': {
      const hasOwnProperties = ownEntries(value).length > 0
      // A top-level function keeps showing its full source unconditionally — the already-approved behavior
      // this never touches — and, only if it also has extra properties of its own, gets the *same*
      // expandable node a nested one does, right below the source, so both are visible at once rather than
      // one replacing the other.
      if (topLevel) {
        return (
          <>
            <pre className="console-value-source">{functionSource(value)}</pre>
            {hasOwnProperties && <ExpandableNode value={value} ancestors={ancestors} expandTo={expandTo} />}
          </>
        )
      }
      return hasOwnProperties ? <ExpandableNode value={value} ancestors={ancestors} expandTo={expandTo} /> : <span className="console-value tok-function">{inlineLabel(value)}</span>
    }
    case 'error':
      return <pre className="console-value-source console-value-error">{inlineLabel(value)}</pre>
    case 'array':
    case 'object':
      return <ExpandableNode value={value} ancestors={ancestors} expandTo={expandTo} />
  }
}

function ExpandableNode({ value, ancestors, expandTo }: { value: unknown; ancestors: ReadonlySet<object>; expandTo: number }) {
  const [open, setOpen] = useState(expandTo > 0)
  const entries = ownEntries(value)
  // A `Set`'s own members have no real "key" of their own (the one its entries are listed under is just a
  // synthetic running index, `ownEntries`' own doing so every entry still has one to key a `<li>` by) — the
  // same reason `previewOf` already shows a `Set`'s own preview as values alone, kept consistent here.
  const hideKeys = value instanceof Set

  return (
    <span className="console-node">
      <button
        type="button"
        className="console-node-toggle"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={open ? 'Collapse' : 'Expand'}
        disabled={entries.length === 0}
      >
        {entries.length > 0 && <ChevronRight size={12} aria-hidden="true" className={`console-node-chevron${open ? ' console-node-chevron-open' : ''}`} />}
      </button>
      <span className="console-node-preview">{previewOf(value)}</span>
      {open && (
        <ul className="console-node-entries">
          {entries.slice(0, MAX_EXPANDED_ENTRIES).map((entry) => (
            <li key={entry.key} className="console-node-entry">
              {!hideKeys && (
                <>
                  <span className="console-node-key tok-property">{entry.key}</span>
                  <span className="console-node-colon">: </span>
                </>
              )}
              <ConsoleValue value={entry.value} ancestors={new Set([...ancestors, value as object])} expandTo={Math.max(0, expandTo - 1)} />
            </li>
          ))}
          {entries.length > MAX_EXPANDED_ENTRIES && <li className="console-node-entry muted">… and {entries.length - MAX_EXPANDED_ENTRIES} more</li>}
        </ul>
      )}
    </span>
  )
}
