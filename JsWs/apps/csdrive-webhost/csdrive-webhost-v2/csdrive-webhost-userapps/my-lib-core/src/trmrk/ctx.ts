// What every ported command works with: the source it acts on, the folder it starts from (there is no `cd` — a
// command's `:wd:` and paths are relative to it), where it prints, and how it asks the person something.

import type { FileSource, Entry } from '@app/system/notes/sources'
import { join, NOTE_JSON } from '@app/system/notes/noteModel'
import { dotNetTimestamp } from '@app/system/notes/notebookFile'

export interface TrmrkOptions {
  /** Replaced in paths before they are used, like the tools' `trmrk-localdevice-paths.json` (`|$NAME|` → a path). A value may
   * use other macros. `|$MAINCSDRIVE_DIR|` (or any macro mapped to `/`) means the source's root. */
  pathMacros?: Record<string, string>
  /** Asks the person for a line of text (default: `$a.jspg.readLine` — the JS Playground's output pane, or elsewhere the
   * browser's prompt). Given the question, which the JS Playground has already printed. */
  readLine?: (question: string) => Promise<string>
  /** Where messages go (default: `console`, which the JS Playground also shows in its output pane). */
  print?: (kind: 'log' | 'info' | 'warn' | 'error', text: string) => void
}

export interface Ctx {
  source: FileSource
  /** The folder relative paths start from (relative to the source's root, no leading slash). */
  base: string
  opts: TrmrkOptions
  print(kind: 'log' | 'info' | 'warn' | 'error', text: string): void
  log(text: string): void
  /** Prints `question`, then waits for a line. */
  ask(question: string): Promise<string>
  /** A path typed in a command, as a path relative to the source's root. */
  resolve(path: string | null | undefined): string
}

export function makeCtx(source: FileSource, base: string, opts: TrmrkOptions = {}): Ctx {
  const print = opts.print ?? ((kind, text) => console[kind](text))
  const readLine = opts.readLine ?? defaultReadLine
  const ctx: Ctx = {
    source,
    base: normalizePath(base, ''),
    opts,
    print,
    log: (text) => print('log', text),
    async ask(question) {
      print('info', question)
      return readLine(question)
    },
    resolve: (path) => normalizePath(expandPathMacros(path ?? '', opts.pathMacros ?? {}), ctx.base),
  }
  return ctx
}

function defaultReadLine(question: string): Promise<string> {
  const jspg = (window as unknown as { $a?: { jspg?: { readLine(message?: string): Promise<string> } } }).$a?.jspg
  if (!jspg) throw new Error('Nothing can ask for input here (load my-lib-core, or pass readLine in the options).')
  return jspg.readLine(question)
}

function expandPathMacros(path: string, macros: Record<string, string>): string {
  for (let round = 0; round < 10; round++) {
    let changed = false
    for (const [key, value] of Object.entries(macros)) {
      if (path.includes(key)) {
        path = path.split(key).join(value)
        changed = true
      }
    }
    if (!changed) break
  }
  return path
}

/** Either slash; a leading one starts from the source's root, anything else from `base`; `.` and `..` resolved (never above the root). */
export function normalizePath(path: string, base: string): string {
  const unified = path.replace(/\\/g, '/').trim()
  const parts = (unified.startsWith('/') ? [] : base.split('/')).concat(unified.split('/'))
  const out: string[] = []
  for (const part of parts) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      if (out.length === 0) throw new Error(`"${path}" goes above the root of the source.`)
      out.pop()
    } else out.push(part)
  }
  return out.join('/')
}

export const parentOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')
export const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)

export async function list(ctx: Ctx, folder: string): Promise<Entry[]> {
  return (await ctx.source.list(folder, true)).entries
}

export async function exists(ctx: Ctx, path: string): Promise<Entry | null> {
  if (!path) return { name: '', isDirectory: true, size: null, mtimeMs: null }
  try {
    return (await list(ctx, parentOf(path))).find((e) => e.name === nameOf(path)) ?? null
  } catch {
    return null
  }
}

export async function readText(ctx: Ctx, path: string): Promise<string> {
  return new TextDecoder().decode(await ctx.source.read(path))
}

export async function writeText(ctx: Ctx, path: string, text: string): Promise<void> {
  await ctx.source.write(path, new TextEncoder().encode(text))
}

export async function readJson(ctx: Ctx, path: string): Promise<Record<string, unknown> | null> {
  try {
    const value: unknown = JSON.parse(await readText(ctx, path))
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

export async function writeJson(ctx: Ctx, path: string, value: Record<string, unknown>): Promise<void> {
  await writeText(ctx, path, `${JSON.stringify(value, null, 2)}\n`)
}

/** Sets a note's `[note].json` title (when given) and `UpdatedAt` — making the file when there is none, as `_rf` does. */
export async function updateNoteJson(ctx: Ctx, folder: string, title: string | null): Promise<void> {
  const path = join(folder, NOTE_JSON)
  const json = (await readJson(ctx, path)) ?? {}
  await writeJson(ctx, path, { ...json, Title: title ?? json.Title, UpdatedAt: dotNetTimestamp(new Date()) })
}

/** The local time as the tools stamp a link: `2026-12-04 09:30:15+02:00`. */
export function linkTimeStamp(date: Date = new Date()): string {
  const p = (n: number) => String(Math.abs(n)).padStart(2, '0')
  const offset = -date.getTimezoneOffset()
  const sign = offset >= 0 ? '+' : '-'
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())} ${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}${sign}${p(Math.trunc(offset / 60))}:${p(offset % 60)}`
}

/** `MdH.EncodeForMd`: a title made safe to sit inside a markdown link's text. */
export function encodeForMd(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/\[/g, '&lbrack;')
    .replace(/]/g, '&rbrack;')
    .replace(/\\/g, '\\\\')
    .replace(/_/g, '\\_')
}

export interface MdLink {
  title: string
  url: string
  timeStamp?: string | null
}

export const mdLinkLine = (link: MdLink) => `<u>${link.timeStamp ?? linkTimeStamp()}</u>: [${link.title}](${link.url})`

/** A title taken from a url's path, as `GetTitleFromUri` does: its segments, last first, then the host. */
export function titleFromUrl(url: string): string {
  const u = new URL(url)
  const segments = u.pathname.trim().replace(/^\/+|\/+$/g, '').trim().split('/').filter(Boolean).reverse()
  return [segments.join(' - '), u.host].filter(Boolean).join(' - ')
}

/** The OS clipboard's text, else the app's own clipboard's top entry. */
export async function clipboardText(): Promise<string> {
  try {
    const text = await navigator.clipboard.readText()
    if (text) return text
  } catch {
    // fall through to the app's clipboard
  }
  const invoke = (window as unknown as { __TAURI__: { core: { invoke(cmd: string, args?: unknown): Promise<unknown> } } }).__TAURI__.core.invoke
  const top = await invoke('internal_clipboard_peek')
  if (typeof top === 'string' && top) return top
  throw new Error('Found no text in the clipboard!')
}

/** The links `:oal`/`:oil` add, asked for one per line until a line of only spaces: a url (whose title is then asked for), or
 * `:timestamp:url:title`. The tools fetched each url's page title; nothing here may reach the web, so the title is typed —
 * Enter takes it from the url, a line of spaces from the clipboard. */
export async function askForLinks(ctx: Ctx): Promise<MdLink[]> {
  const links: MdLink[] = []
  ctx.print('info', 'Paste a url to add as md link (a line of only spaces goes on)')
  for (;;) {
    const line = await ctx.ask('Url:')
    if (line.length > 0 && line.trim() === '') break
    if (line === '') continue
    if (line.startsWith(':')) {
      const parts = line.slice(1).split(':')
      links.push({ timeStamp: parts[0] || null, url: parts.slice(1, 3).join(':'), title: encodeForMd(parts.slice(3).join(':')) })
    } else {
      const url = line.trim()
      const answer = await ctx.ask(`Title for ${url} (Enter: from the url; spaces only: from the clipboard):`)
      const title = answer.trim() ? answer.trim() : answer.length > 0 ? await clipboardText() : titleFromUrl(url)
      links.push({ url, title: encodeForMd(title) })
    }
    ctx.print('info', 'Paste another url or type the SPACE char to go on with the update')
  }
  return links
}

/** Asks for one of `items` by its number (the tools' "type in the index of…"); a negative number answers `null`. */
export async function pickOne<T>(ctx: Ctx, heading: string, items: T[], describe: (item: T) => string): Promise<T | null> {
  ctx.print('info', heading)
  items.forEach((item, i) => ctx.log(`${i} > ${describe(item)}`))
  for (;;) {
    const answer = (await ctx.ask('Type in the index:')).trim()
    const n = Number(answer)
    if (answer !== '' && Number.isInteger(n)) {
      if (n < 0) return null
      if (n < items.length) return items[n]
    }
    ctx.print('warn', `Type a number from 0 to ${items.length - 1}.`)
  }
}
