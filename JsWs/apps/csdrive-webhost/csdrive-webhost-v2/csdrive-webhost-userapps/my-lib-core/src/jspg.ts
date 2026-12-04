// The part of the JS Playground's `jsPlayground` object that makes sense in any web app, for pages that have no output
// pane of their own: everything is logged to the browser's console, and questions use the browser's own prompt (in
// this app, its prompt window). The JS Playground passes its real `jsPlayground` instead (see `createLib`), which has
// all of this and more (the output pane, the terminal, tabs…).

import { t3i } from './t3i'

/** A key pressed — what `readKey()` resolves with. */
export interface CoreKeyEvent {
  key: string
  code: string
  ctrlKey: boolean
  shiftKey: boolean
  altKey: boolean
  metaKey: boolean
}

/** One element of the array the `console.*` functions take: anything that isn't an object is printed as it is; an
 * object is `{ value, expandTo? }` — `value` is printed (`expandTo`, how many levels start expanded, only means something
 * in the JS Playground's output pane). */
export interface CoreLogItemConfig {
  value: unknown
  expandTo?: number
}

export interface CoreConsole {
  log(items: unknown[]): void
  info(items: unknown[]): void
  warn(items: unknown[]): void
  error(items: unknown[]): void
  debug(items: unknown[]): void
}

/** What my-lib-core uses of `jsPlayground` — and all a page outside the JS Playground gets. */
export interface CoreJsPlayground {
  /** Runs a string of JavaScript as a module script (top-level `await` works; no access to the caller's locals). */
  run(code: string): void
  /** Reads a local file as text: `root` is `'user'` or a picked folder's id, `path` is relative to it. */
  readFile(root: string, path: string): Promise<string>
  /** Reads a file of a connected Filen account as text. */
  readFilenFile(userId: number, path: string): Promise<string>
  console: CoreConsole
  /** Resolves with the next key pressed (a bare modifier doesn't count). */
  readKey(message?: string): Promise<CoreKeyEvent>
  /** Asks for a line of text. */
  readLine(message?: string): Promise<string>
  /** Asks for some text (outside the JS Playground, one line: the browser's prompt has no more). */
  readText(message?: string): Promise<string>
}

type ConsoleKind = keyof CoreConsole

/** `[a, { value: b, expandTo: 2 }]` → `[a, b]`. */
function valuesOf(items: unknown): unknown[] {
  const list = Array.isArray(items) ? items : [items]
  return list.map((item) => (item !== null && typeof item === 'object' && !Array.isArray(item) && 'value' in item ? (item as CoreLogItemConfig).value : item))
}

const logTo = (kind: ConsoleKind) => (items: unknown[]) => console[kind](...valuesOf(items))

function ask(message: string | undefined): string {
  const answer = window.prompt(message ?? '')
  if (answer === null) throw new Error('Cancelled.')
  return answer
}

let currentScript: HTMLScriptElement | null = null

/** Runs `code` as a module script from a `blob:` address (the app's CSP allows those, never inline script), replacing the
 * one it ran last — the JS Playground's own way of running code. */
function runScript(code: string): void {
  const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
  const script = document.createElement('script')
  script.type = 'module'
  script.src = url
  script.addEventListener('load', () => URL.revokeObjectURL(url), { once: true })
  script.addEventListener('error', () => URL.revokeObjectURL(url), { once: true })
  currentScript?.remove()
  currentScript = script
  document.body.appendChild(script)
}

const MODIFIERS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'CapsLock'])

export const consoleJsPlayground: CoreJsPlayground = {
  run: runScript,
  readFile: (root, path) => t3i.fs.readTextFile(root, path),
  readFilenFile: (userId, path) => t3i.filen.readTextFile(userId, path),
  console: { log: logTo('log'), info: logTo('info'), warn: logTo('warn'), error: logTo('error'), debug: logTo('debug') },
  readKey(message) {
    console.info(message ?? 'Press a key…')
    return new Promise((resolve) => {
      const onKey = (e: KeyboardEvent) => {
        if (MODIFIERS.has(e.key)) return
        window.removeEventListener('keydown', onKey, true)
        resolve({ key: e.key, code: e.code, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey })
      }
      window.addEventListener('keydown', onKey, true)
    })
  },
  readLine: async (message) => ask(message),
  readText: async (message) => ask(message),
}
