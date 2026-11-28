/** Pure helpers behind the JS Playground's own interactive console value viewer
 * (`components/ConsoleValue.tsx`) — classifying a value, building its one-line collapsed preview, and
 * listing its own enumerable entries for when it's expanded. No DOM, so these are testable without a
 * browser; the actual rendering, and the circular-reference guard a live, user-driven expansion needs,
 * live in the component itself (a *preview*, below, only ever looks one level deep, so it never needs
 * that guard at all — it can't recurse into a value's own properties, only name them).
 *
 * Why this exists at all: the JS Playground's own output pane used to turn every value into one flat
 * string via plain `JSON.stringify` (`lib/consoleFormat.ts`, since removed — nothing else used it once
 * this module and `components/ConsoleValue.tsx` replaced its one real caller) — which silently *drops*
 * every function-valued property with no way to ask it not to (reported live:
 * `console.log(ayran.jsPlayground)`, an object whose own three properties are all functions, printed
 * `"{}"`, indistinguishable from a genuinely empty object). This module is what actually renders an
 * object/array's own members, and lets them nest open the same way a browser's own devtools console
 * does. */

export type InspectKind = 'string' | 'number' | 'boolean' | 'bigint' | 'undefined' | 'null' | 'symbol' | 'function' | 'error' | 'array' | 'object'

export function kindOf(value: unknown): InspectKind {
  if (value === null) return 'null'
  if (value === undefined) return 'undefined'
  const t = typeof value
  if (t === 'string') return 'string'
  if (t === 'number') return 'number'
  if (t === 'boolean') return 'boolean'
  if (t === 'bigint') return 'bigint'
  if (t === 'symbol') return 'symbol'
  if (t === 'function') return 'function'
  if (value instanceof Error) return 'error'
  if (Array.isArray(value)) return 'array'
  return 'object'
}

/** A function's own full source — the same thing a bare `console.log(fn)` already (and correctly) shows
 * today, kept exactly as is for a function passed directly as one of a call's own top-level arguments. */
export function functionSource(fn: unknown): string {
  return typeof fn === 'function' ? (fn as (...args: unknown[]) => unknown).toString() : String(fn)
}

/** A short, one-line label: a leaf's full display, or an expandable node's own header shown before (and
 * alongside) its toggle — the same rough shape a browser's own devtools console uses (`ƒ name()` for a
 * function, `Array(3)` for an array, `Map(2)`/`Set(1)` for those, the constructor's own name — or plain
 * `Object` — for everything else). Never itself a place to decide whether a *string* gets quoted — that
 * depends on whether it's a call's own top-level argument or a nested property, which only the component
 * knows (see its own doc comment). */
export function inlineLabel(value: unknown): string {
  switch (kindOf(value)) {
    case 'string':
      return value as string
    case 'number':
    case 'boolean':
      return String(value)
    case 'bigint':
      return `${value}n`
    case 'undefined':
      return 'undefined'
    case 'null':
      return 'null'
    case 'symbol':
      return (value as symbol).toString()
    case 'function': {
      const fn = value as { name?: string }
      return fn.name ? `ƒ ${fn.name}()` : 'ƒ ()'
    }
    case 'error': {
      const e = value as Error
      return e.stack ?? `${e.name}: ${e.message}`
    }
    case 'array':
      return `Array(${(value as unknown[]).length})`
    case 'object': {
      if (value instanceof Map) return `Map(${value.size})`
      if (value instanceof Set) return `Set(${value.size})`
      // `Date`/`RegExp` keep their real value in an internal slot, not any own property — their own
      // `toString()` is the one thing that actually shows it (`Fri Nov 28 2026 …`, `/abc/gi`), the same
      // reason the real console shows a Date this way rather than the bare word "Date".
      if (value instanceof Date || value instanceof RegExp) return value.toString()
      const ctor = (value as { constructor?: { name?: string } })?.constructor?.name
      return ctor && ctor !== 'Object' ? ctor : 'Object'
    }
  }
}

/** The real, enumerable own properties of an object — the plain fallback every kind of value eventually
 * reaches once its own special cases (`Map`/`Set`/`Date`/`RegExp`, each read some other way) are ruled
 * out. A value that throws reading its own properties (a `Proxy` with a hostile trap) answers no entries
 * rather than letting the viewer itself crash. */
function realOwnEntries(value: object): Array<{ key: string; value: unknown }> {
  try {
    return Object.entries(value).map(([key, v]) => ({ key, value: v }))
  } catch {
    return []
  }
}

/** Entries for a built-in whose real state lives in an internal slot, not any enumerable own property —
 * `Object.entries` answers `[]` for every one of these, which is why a `Date` used to show as the bare,
 * uninformative word "Date" with nothing at all to expand into (asked for directly: "native objects like
 * the Date object should also be expandable"). Each gets a small, synthetic breakdown of its own real
 * value instead — not a genuine own property, just the clearest, most useful way to show what the object
 * actually represents — followed by any *real* own property a person separately attached to the same
 * instance (`d.customTag = 'x'`), the same "the synthetic part first, then whatever else is really there"
 * shape `ownEntries`' own `Error` branch already uses. `null` for anything this module doesn't have a
 * synthetic breakdown for, which falls through to the plain `Object.entries` fallback instead. */
function syntheticEntriesFor(value: unknown): Array<{ key: string; value: unknown }> | null {
  if (value instanceof Date) {
    const base: Array<{ key: string; value: unknown }> = Number.isNaN(value.getTime())
      ? [{ key: 'valid', value: false }]
      : [
          { key: 'ISO', value: value.toISOString() },
          { key: 'local', value: value.toString() },
          { key: 'timestamp (ms)', value: value.getTime() },
        ]
    return base.concat(realOwnEntries(value))
  }
  if (value instanceof RegExp) {
    const base: Array<{ key: string; value: unknown }> = [
      { key: 'source', value: value.source },
      { key: 'flags', value: value.flags },
      { key: 'lastIndex', value: value.lastIndex },
    ]
    return base.concat(realOwnEntries(value))
  }
  return null
}

/** A value's own enumerable properties, each paired with its value — what a node shows once expanded.
 * `null`/`undefined` have none. **A function's own properties count too** — a plain
 * `function foo(){}` has none worth showing (`length`/`name`/`prototype` are all non-enumerable by
 * default, so `Object.entries` already leaves them out on its own), but one a library attached extra
 * properties to (jQuery's own `$.ajax`/`$.each`/…, or simply `fn.extra = 1`) genuinely has real,
 * enumerable own properties — asked for directly, after the first version of this viewer made every
 * function an unconditional leaf: "certain functions had some properties added to them just like for
 * regular objects... we should have a way to expand function objects too." A `Map`/`Set`'s real entries
 * aren't plain own properties at all (`Object.entries` on either answers `[]`) — the exact same shape of
 * gap the "{}" bug this module exists to fix already was, just one more `instanceof` check away from
 * showing nothing useful — so those are read through their own iterator instead. An `Error`'s
 * `message`/`stack` come first — the two a plain `console.log(error)` already shows — then whatever else
 * was set on it (a custom `.code`, say). A value that throws reading its own properties (a `Proxy` with a
 * hostile trap) answers no entries rather than letting the viewer itself crash. */
export function ownEntries(value: unknown): Array<{ key: string; value: unknown }> {
  const kind = kindOf(value)
  if (kind === 'null' || kind === 'undefined') return []
  if (kind === 'error') {
    const err = value as Error & Record<string, unknown>
    const entries: Array<{ key: string; value: unknown }> = [
      { key: 'message', value: err.message },
      { key: 'stack', value: err.stack },
    ]
    for (const key of Object.keys(err)) {
      if (key === 'message' || key === 'stack') continue
      entries.push({ key, value: err[key] })
    }
    return entries
  }
  const synthetic = syntheticEntriesFor(value)
  if (synthetic) return synthetic
  if (value instanceof Map) {
    return Array.from(value.entries()).map(([k, v]) => ({ key: typeof k === 'string' ? k : inlineLabel(k), value: v }))
  }
  if (value instanceof Set) {
    return Array.from(value.values()).map((v, i) => ({ key: String(i), value: v }))
  }
  return realOwnEntries(value as object)
}

/** The short type-name prefix shown before an expandable node's own bracketed body, whether it's still
 * collapsed or already open (the same label either way — this app's own viewer never swaps the header out
 * for something else on expanding, matching the real console's own convention of leaving it in place and
 * simply showing the children *underneath* it): empty for a plain object (the common case, nothing extra
 * worth saying), `(n)` for a non-empty array, `Map(n)`/`Set(n)` for those, `ƒ name()` for a function that
 * has its own extra properties to show (the generic ctor-name fallback below would otherwise just say
 * "Function" — not wrong, but a worse, less specific label than the one `inlineLabel` already has for
 * exactly this case), and the constructor's own name for anything else (a custom class instance). */
export function typeLabelOf(value: unknown): string {
  const kind = kindOf(value)
  if (kind === 'function') return `${inlineLabel(value)} `
  if (kind === 'array') {
    const n = (value as unknown[]).length
    return n > 0 ? `(${n}) ` : ''
  }
  if (value instanceof Map) return `Map(${value.size}) `
  if (value instanceof Set) return `Set(${value.size}) `
  const ctor = (value as { constructor?: { name?: string } })?.constructor?.name
  return ctor && ctor !== 'Object' ? `${ctor} ` : ''
}

const MAX_PREVIEW_ENTRIES = 5

/** The short summary shown beside an expandable node's own toggle, collapsed or open alike — one level
 * deep only (a nested object/array's own property is named by `shortValueLabel`, never unfolded further
 * here), so this is always cheap, can't recurse into a cycle, and needs none of the ancestor-tracking a
 * real, user-driven expansion does. An array or a `Set` shows its values alone (no synthetic key) — the
 * same distinction the component's own expanded entry list makes, so the two stay consistent with each
 * other. A `Date`/`RegExp` skips the bracketed body entirely — `inlineLabel` already gives its own real
 * value (`Fri Nov 28 2026 …`, `/abc/gi`), and showing `Date {ISO: …, local: …}` *as well* would just
 * repeat, in a worse form, what the plain label already says; the synthetic breakdown still shows once
 * it's actually expanded (`ownEntries`), this is only about the one-line summary beside the toggle. */
export function previewOf(value: unknown): string {
  if (value instanceof Date || value instanceof RegExp) return inlineLabel(value)
  const isArray = kindOf(value) === 'array'
  const valueOnly = isArray || value instanceof Set
  const entries = ownEntries(value)
  const open = isArray ? '[' : '{'
  const close = isArray ? ']' : '}'
  const shown = entries.slice(0, MAX_PREVIEW_ENTRIES).map((e) => (valueOnly ? shortValueLabel(e.value) : `${e.key}: ${shortValueLabel(e.value)}`))
  const more = entries.length > MAX_PREVIEW_ENTRIES ? ', …' : ''
  return `${typeLabelOf(value)}${open}${shown.join(', ')}${more}${close}`
}

function shortValueLabel(value: unknown): string {
  return kindOf(value) === 'string' ? JSON.stringify(value) : inlineLabel(value)
}
