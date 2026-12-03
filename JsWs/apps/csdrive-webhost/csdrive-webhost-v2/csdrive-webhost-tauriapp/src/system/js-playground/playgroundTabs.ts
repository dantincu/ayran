import { getTabState, setTabState } from '../../lib/currentTabState'
import { shortNameFrom } from '../../lib/folderPairs'

/** The JS Playground's own internal **tabs** — asked for directly: "let's add tabs... each tab will have
 * its own js code, its own output pane and the same with the other 2 panels." Not to be confused with a
 * *window* tab (the admin-app's own tab groups/tabs of a secondary window, switched with `activate_tab`) —
 * these are entirely inside one such window-tab's own page, tracked and persisted here. */

const TABS_KEY = 'jsPlayground.tabs'
/** The old, single-code key this whole feature used before internal tabs existed — read once, for
 * migration, never written again. */
const LEGACY_CODE_KEY = 'jsPlayground.code'

const DEFAULT_CODE = "// Type JavaScript here, then press Run (or Ctrl+Shift+Enter).\nconsole.log('Hello, world!')\n"

/** Where a tab's own code was last saved to — `root` is `'user'` or a picked folder's own id (see
 * `lib/fileRoots.ts`), `path` the folder *within* that root the save location currently points at (`''` for
 * the root's own top level — see `saveDirectory.ts`'s own `SaveLocation`), `name` the file's own bare name
 * inside that folder (no directory of its own: "ignore subdirectories" still means a listing never recurses
 * *below* wherever the save location itself points, it just no longer has to be the root's own top level). */
export interface SavedLocation {
  root: string
  path: string
  name: string
}

export interface PlaygroundTab {
  id: string
  name: string
  code: string
  saved: SavedLocation | null
  /** What's actually on disk right now — only meaningful while `saved` isn't null. Used to tell whether the
   * tab has unsaved edits (`code !== savedCode`) and what "Discard" reverts back to; kept apart from `code`
   * itself so a tab can be dirty without losing track of its own last-saved text. */
  savedCode: string | null
}

export interface PlaygroundTabsState {
  tabs: PlaygroundTab[]
  activeId: string
  /** The tab shown just before the current one — Ctrl+Tab's own "swap the last two" toggle reads and writes
   * this; `null` until there's been at least one real switch. */
  previousId: string | null
}

export function isTabDirty(tab: PlaygroundTab): boolean {
  if (tab.saved) return tab.code !== tab.savedCode
  // A never-saved tab is clean while it still holds what it started with: nothing, or the default template
  // a new tab was given (kept in `savedCode`, with no file behind it).
  return tab.code !== (tab.savedCode ?? '')
}

/** A fresh, unsaved tab — "Adding a new tab will first show a blank unsaved tab," asked for directly: a
 * tab added by hand always starts empty, unlike the very first tab a brand-new window ever shows (which
 * still seeds the small working example below, for the same reason it always has — so Run has something to
 * show off immediately). `existingNames` picks a name that doesn't already collide ("Untitled", "Untitled
 * 2", …), purely cosmetic (nothing is saved to disk yet, so there's no real collision to avoid — just two
 * identically-labelled rows in the tabs list would be confusing). */
export function makeBlankTab(existingNames: Iterable<string>): PlaygroundTab {
  const taken = new Set(existingNames)
  let name = 'Untitled'
  let n = 2
  while (taken.has(name)) {
    name = `Untitled ${n}`
    n++
  }
  return { id: crypto.randomUUID(), name, code: '', saved: null, savedCode: null }
}

function freshState(): PlaygroundTabsState {
  const first: PlaygroundTab = { id: crypto.randomUUID(), name: 'Untitled', code: DEFAULT_CODE, saved: null, savedCode: null }
  return { tabs: [first], activeId: first.id, previousId: null }
}

/** Accepts the pre-existing shape too (`root`/`name`, no `path` at all) — a tab saved before a save
 * *location* could be anything but a root's own top level — rather than silently discarding an otherwise
 * perfectly good tab the moment this shipped. `normalizeSavedLocation` is what actually backfills the
 * missing `path` to `''` for one of these; this is only the type guard. */
function isSavedLocation(v: unknown): v is Omit<SavedLocation, 'path'> & { path?: string } {
  const s = v as Partial<SavedLocation> | null
  return typeof v === 'object' && v !== null && typeof s?.root === 'string' && typeof s?.name === 'string' && (s.path === undefined || typeof s.path === 'string')
}

function normalizeSavedLocation(v: Omit<SavedLocation, 'path'> & { path?: string }): SavedLocation {
  return { root: v.root, path: v.path ?? '', name: v.name }
}

function normalizeTab(v: unknown): PlaygroundTab | null {
  if (typeof v !== 'object' || v === null) return null
  const t = v as Partial<PlaygroundTab>
  if (typeof t.id !== 'string' || typeof t.name !== 'string' || typeof t.code !== 'string') return null
  if (t.saved !== null && t.saved !== undefined && !isSavedLocation(t.saved)) return null
  if (t.savedCode !== null && t.savedCode !== undefined && typeof t.savedCode !== 'string') return null
  return { id: t.id, name: t.name, code: t.code, saved: t.saved ? normalizeSavedLocation(t.saved) : null, savedCode: t.savedCode ?? null }
}

/** What was saved is never trusted blindly — the same rule every other saved shape in this app already
 * follows. A malformed or missing blob, or one with no real tabs left in it, falls back to a fresh state
 * rather than ever leaving the page with zero tabs to show. */
function sanitize(raw: unknown): PlaygroundTabsState | null {
  if (typeof raw !== 'object' || raw === null) return null
  const r = raw as Partial<PlaygroundTabsState>
  if (!Array.isArray(r.tabs)) return null
  const tabs = r.tabs.map(normalizeTab).filter((t): t is PlaygroundTab => t !== null)
  if (tabs.length === 0) return null
  const activeId = typeof r.activeId === 'string' && tabs.some((t) => t.id === r.activeId) ? r.activeId : tabs[0].id
  const previousId = typeof r.previousId === 'string' && tabs.some((t) => t.id === r.previousId) ? r.previousId : null
  return { tabs, activeId, previousId }
}

/** Loads this *window-tab's own* persisted internal tabs (`lib/currentTabState.ts`) — never shared with any
 * other tab of the same window, let alone another window. **Migration, not a fresh start**: an install from
 * before internal tabs existed has its one, single `jsPlayground.code` saved under the old key alone — read
 * once, and (if present) turned into this window-tab's first and only internal tab, so nobody's
 * already-written code is silently thrown away the moment this feature ships. */
export async function loadPlaygroundTabs(): Promise<PlaygroundTabsState> {
  const saved = sanitize(await getTabState<unknown>(TABS_KEY))
  // A tab linked to a file is named exactly like it, `.js` included — tabs saved before that rule keep their
  // file and take its name here.
  if (saved) return { ...saved, tabs: saved.tabs.map((t) => (t.saved ? { ...t, name: t.saved.name } : t)) }

  const legacyCode = await getTabState<string>(LEGACY_CODE_KEY)
  if (typeof legacyCode === 'string') {
    const tab: PlaygroundTab = { id: crypto.randomUUID(), name: 'Untitled', code: legacyCode, saved: null, savedCode: null }
    return { tabs: [tab], activeId: tab.id, previousId: null }
  }

  return freshState()
}

export async function savePlaygroundTabs(state: PlaygroundTabsState): Promise<void> {
  await setTabState(TABS_KEY, state)
}

/** A tab's name doubles as its saved file's own name — a tab linked to a file is named exactly like it,
 * `.js` included — "a tab's name should respect
 * the same rules that a file name must respect," asked for directly. Reuses the exact sanitizer Notes'
 * folder-pair titles already use (`shortNameFrom`: drops every character no platform allows a file name to
 * have, and the trailing dots/spaces Windows drops on its own) rather than a second, possibly-different set
 * of rules. */
export function sanitizeTabName(text: string): string {
  return shortNameFrom(text)
}

export { DEFAULT_CODE }
