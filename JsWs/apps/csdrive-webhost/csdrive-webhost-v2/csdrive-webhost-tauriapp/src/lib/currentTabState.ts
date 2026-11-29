/** Small key/value store for persisting UI state **per tab**, not per window and not per app — unlike
 * `lib/appState.ts`'s `getAppState`/`setAppState` (shared by every window of the same app) and
 * `get_window_state`/`set_window_state` (kept for as long as a *window* exists, regardless of which tab it
 * is currently showing — one window can show many different tabs over its own lifetime, switched with
 * `activate_tab`), this is scoped to the window's **currently-showing tab** specifically.
 *
 * **Named `currentTabState.ts`, not `tabState.ts`** — that name already belongs to a completely different,
 * pre-existing module: `lib/tabState.ts`'s `usePersistedState` is about *an admin-app tab page's own*
 * navigation (which folder the Files tab is browsing, which database the SQLite tab has open — CLAUDE.md's
 * "Each tab page of the admin-app keeps its own place"), a different "tab" entirely (a tab of the admin-
 * app's own top-level navigation, not a tab of a *secondary window*) and backed by `getAppState` the whole
 * time, never a tab-scoped backend table. The first draft of this module was written to that same filename
 * by mistake, silently overwriting the pre-existing one — caught by the build failing on every one of that
 * module's own real callers (`AppsTab.tsx`, `FilenTab.tsx`, `SqliteTab.tsx`, `StorageTab.tsx`) losing their
 * imports; the original file was restored from git and this one given its own, unambiguous name instead.
 *
 * The tab is never something this module (or the page using it) supplies — the backend resolves it
 * server-side, from the calling window's own currently-active tab (`secondary_windows::current_tab_of`),
 * the identical "derive identity from the real caller, never from anything a page says" rule `app_id`/
 * `window_guid` already follow for `getAppState`/`window_state`. A window that hasn't bound to a tab yet
 * (hasn't called `init_window_tab`/`add_window_tab`) has no tab state to read or write, and both calls
 * reject accordingly.
 *
 * Gone with the tab (closing it, its tab group, or its window all delete its own rows) — the same "lives as
 * long as its entry does" lifecycle `window_state` already has, just one level more specific. See
 * CLAUDE.md's "The JS Playground's per-tab persistence" for why this exists: a window can host more than
 * one independently-configured tab of the same app (JS Playground's own code/profile/layout, say), and
 * `app_state`'s own per-*app* scoping shares all of them, which isn't always what's wanted. */

import { invoke } from '@tauri-apps/api/core'

export async function getTabState<T>(key: string): Promise<T | undefined> {
  const raw = await invoke<string | null>('get_tab_state', { key })
  if (raw == null) return undefined
  try {
    return JSON.parse(raw) as T
  } catch {
    return undefined
  }
}

export async function setTabState<T>(key: string, value: T): Promise<void> {
  await invoke('set_tab_state', { key, value: JSON.stringify(value) })
}
