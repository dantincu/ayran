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
 * `lib/fileRoots.ts`), `name` the file's own name (bare, no directory — every saved file lives directly in
 * the one remembered save folder, "ignore subdirectories," so there's no path to keep beyond the name). */
export interface SavedLocation {
  root: string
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
  return tab.code !== ''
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

function isSavedLocation(v: unknown): v is SavedLocation {
  return typeof v === 'object' && v !== null && typeof (v as SavedLocation).root === 'string' && typeof (v as SavedLocation).name === 'string'
}

function isTab(v: unknown): v is PlaygroundTab {
  if (typeof v !== 'object' || v === null) return false
  const t = v as Partial<PlaygroundTab>
  return typeof t.id === 'string' && typeof t.name === 'string' && typeof t.code === 'string' && (t.saved === null || isSavedLocation(t.saved)) && (t.savedCode === null || typeof t.savedCode === 'string')
}

/** What was saved is never trusted blindly — the same rule every other saved shape in this app already
 * follows. A malformed or missing blob, or one with no real tabs left in it, falls back to a fresh state
 * rather than ever leaving the page with zero tabs to show. */
function sanitize(raw: unknown): PlaygroundTabsState | null {
  if (typeof raw !== 'object' || raw === null) return null
  const r = raw as Partial<PlaygroundTabsState>
  if (!Array.isArray(r.tabs)) return null
  const tabs = r.tabs.filter(isTab)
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
  if (saved) return saved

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

/** A tab's name doubles as its saved file's own name (minus the extension) — "a tab's name should respect
 * the same rules that a file name must respect," asked for directly. Reuses the exact sanitizer Notes'
 * folder-pair titles already use (`shortNameFrom`: drops every character no platform allows a file name to
 * have, and the trailing dots/spaces Windows drops on its own) rather than a second, possibly-different set
 * of rules. */
export function sanitizeTabName(text: string): string {
  return shortNameFrom(text)
}

export { DEFAULT_CODE }
