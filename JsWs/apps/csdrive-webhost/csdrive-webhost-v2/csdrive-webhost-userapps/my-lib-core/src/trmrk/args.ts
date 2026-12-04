// How the turmerik tools read their arguments, ported from the .NET `ConsoleArgsParser`,
// `DelimCharsExtractor`, `TextMacrosH` and `IdxesFilterParser` — so a command typed here means what it
// meant in CMD.

import { ARG_MACROS } from './config'

/** Splits a command line into arguments the way a .NET program's `args` are split on Windows: whitespace separates them,
 * double quotes group (and are dropped), `\"` is a literal quote, and backslashes are only special right before a quote
 * (2n backslashes + quote = n backslashes and a quote that toggles the grouping; 2n+1 = n backslashes and a literal quote). */
export function splitCommandLine(line: string): string[] {
  const args: string[] = []
  let current = ''
  let hasArg = false
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (c === '\\') {
      let n = 0
      while (line[i + n] === '\\') n++
      if (line[i + n] === '"') {
        current += '\\'.repeat(Math.floor(n / 2))
        if (n % 2 === 1) current += '"'
        else inQuotes = !inQuotes
        i += n
      } else {
        current += '\\'.repeat(n)
        i += n - 1
      }
      hasArg = true
    } else if (c === '"') {
      // Inside quotes, "" is a literal quote (as the C runtime reads it).
      if (inQuotes && line[i + 1] === '"') {
        current += '"'
        i++
      } else inQuotes = !inQuotes
      hasArg = true
    } else if (!inQuotes && /\s/.test(c)) {
      if (hasArg) args.push(current)
      current = ''
      hasArg = false
    } else {
      current += c
      hasArg = true
    }
  }
  if (hasArg) args.push(current)
  return args
}

const DELIM = ':'
const ALT_EMPTY = '|'

/** `DelimCharsExtractor.SplitStr`: splits on `:`, where `::` is a literal colon, `||` a literal bar, and a single `|` is
 * dropped (after a `:` it ends the segment) — so `:url:-:https://a` gives `url`, `-`, `https`, `//a`. */
function splitDelims(text: string): string[] {
  const parts: string[] = []
  let chars = ''
  let prev = ''
  for (const c of text) {
    if (c === DELIM) {
      if (prev === DELIM) {
        chars += c
        prev = ''
      } else prev = c
    } else if (c === ALT_EMPTY) {
      if (prev === ALT_EMPTY) {
        chars += c
        prev = ''
      } else {
        if (prev === DELIM) {
          parts.push(chars)
          chars = ''
        }
        prev = c
      }
    } else {
      if (prev === DELIM) {
        parts.push(chars)
        chars = ''
      }
      chars += c
      prev = c
    }
  }
  parts.push(chars)
  if (prev === DELIM) parts.push('')
  return parts
}

/** One argument after splitting: a flag (`:name:value:value`) or a plain item. A plain item that should start with a colon is
 * written with two (`::abc` is the item `:abc`). */
export type ParsedArg = { flag: string; values: string[]; raw: string } | { flag: null; item: string; raw: string }

function splitArg(arg: string): { startsWithDelim: boolean; parts: string[] } {
  const starts = arg.startsWith(DELIM)
  const double = starts && arg[1] === DELIM
  const text = starts ? arg.slice(1) : arg
  if (starts && !double) return { startsWithDelim: true, parts: splitDelims(text) }
  return { startsWithDelim: false, parts: [text] }
}

/** Macro modifiers (`:sm:a:b` / `:cm:a:b`), as `_p` registers them: after each expanded macro but the last, `:s` adds `:=`
 * (a sibling node) and `:c` adds `:+` (a child node). */
export type MacroModifiers = Record<string, Record<number, [string[], string[]]>>

export const P_MACRO_MODIFIERS: MacroModifiers = {
  s: { [-1]: [[], [':=']], [Number.MAX_SAFE_INTEGER]: [[], []] },
  c: { [-1]: [[], [':+']], [Number.MAX_SAFE_INTEGER]: [[], []] },
}

/** Expands `:m:name:name…` (and the modifiers) into the arguments the macros stand for. */
export function applyMacros(rawArgs: string[], opts: { macroFlag?: string; macros?: Record<string, string[]>; modifiers?: MacroModifiers } = {}): string[] {
  const macroFlag = opts.macroFlag ?? 'm'
  const macros = opts.macros ?? ARG_MACROS
  const lookup = (name: string) => {
    const found = macros[name]
    if (!found) throw new Error(`There is no macro named "${name}".`)
    return found
  }
  return rawArgs.flatMap((arg) => {
    const { startsWithDelim, parts } = splitArg(arg)
    if (!startsWithDelim) return [arg]
    if (parts[0] === macroFlag) return parts.slice(1).flatMap(lookup)
    const modifierKey = Object.keys(opts.modifiers ?? {}).find((key) => parts[0] === key + macroFlag)
    if (modifierKey === undefined) return [arg]
    const map = opts.modifiers![modifierKey]
    const names = parts.slice(1)
    return names.flatMap((name, idx) => {
      let tuple = map[idx]
      if (!tuple) tuple = idx === names.length - 1 && map[Number.MAX_SAFE_INTEGER] ? map[Number.MAX_SAFE_INTEGER] : map[-1]
      return [...tuple[0], ...lookup(name), ...tuple[1]]
    })
  })
}

/** Reads (already macro-expanded) arguments into flags and items. */
export function parseArgs(rawArgs: string[]): ParsedArg[] {
  return rawArgs.map((raw) => {
    const { startsWithDelim, parts } = splitArg(raw)
    if (startsWithDelim) return { flag: parts[0], values: parts.slice(1), raw }
    return { flag: null, item: parts[0], raw }
  })
}

/** Refuses a value on a flag that takes none, as the tools do. */
export function noValue(arg: { flag: string; values: string[] }): void {
  if (arg.values.length > 0) throw new Error(`The flag :${arg.flag} should not be given a value.`)
}

/** `TextMacrosH.ReplaceMacros`: every macro key in the text is replaced by its value; `||` is a literal `|` and is never part
 * of a macro. */
export function replaceTextMacros(text: string, macros: Record<string, string>): string {
  return text
    .split('||')
    .map((part) => {
      for (const [key, value] of Object.entries(macros)) part = part.split(key).join(value)
      return part
    })
    .join('|')
}

/** One part of an index filter: a single index, or a range whose either end may be left out (`190-`, `-150`, `-`). */
export interface IdxesFilter {
  single?: number
  start?: number
  end?: number
}

export interface IdxesUpdateMapping {
  src: IdxesFilter[]
  trg: IdxesFilter[]
}

function parseIdx(text: string): number {
  const n = Number(text)
  if (!/^\d+$/.test(text) || !Number.isInteger(n)) throw new Error(`"${text}" is not an index.`)
  return n
}

export function parseIdxesFilter(text: string): IdxesFilter {
  const dash = text.indexOf('-')
  if (dash < 0) return { single: parseIdx(text) }
  const start = text.slice(0, dash)
  const end = text.slice(dash + 1)
  return { ...(start ? { start: parseIdx(start) } : {}), ...(end ? { end: parseIdx(end) } : {}) }
}

const parseFilters = (text: string) => text.split(',').map(parseIdxesFilter)

/** `src:trg`, each a comma-separated list of filters; `src::trg` also maps `trg` back to `src` (a swap). */
export function parseIdxesUpdateMapping(text: string): IdxesUpdateMapping[] {
  const colon = text.indexOf(':')
  if (colon < 0) throw new Error(`Invalid indexes mapping: ${text} (expected source:target).`)
  let trg = text.slice(colon + 1)
  const symmetrical = trg.startsWith(':')
  if (symmetrical) trg = trg.slice(1)
  const mapping = { src: parseFilters(text.slice(0, colon)), trg: parseFilters(trg) }
  return symmetrical ? [mapping, { src: mapping.trg, trg: mapping.src }] : [mapping]
}
