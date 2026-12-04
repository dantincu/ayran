// Every event the backend sends a page. Each `on.*` resolves to a function that stops listening.
// Window events are heard on *this* window only (`getCurrentWebviewWindow().listen`), never the global
// `listen`, which would also hear events meant for other windows.

import { listenGlobal, listenHere } from './core'
import type { AppearanceChanged, ExternalSiteChanged, ExternalSiteResponse, ScrollNudge, TabInitResponse, Unlisten, UserActionLaunch } from './types'

type On<T> = (handler: (payload: T) => void) => Promise<Unlisten>
const here = <T>(event: string): On<T> => (handler) => listenHere<T>(event, handler)

let tabInit: TabInitResponse | null = null
const tabInitHandlers = new Set<(tab: TabInitResponse) => void>()

/** Remembers `init_window_tab`'s answer for `on.tabInitialized` (`tabs.init` through `t3i` does this for you). */
export function rememberTabInit(tab: TabInitResponse): TabInitResponse {
  tabInit = tab
  for (const h of tabInitHandlers) h(tab)
  return tab
}

export const on = {
  /** The person switched this window to another of its tabs. Show it in place (default: `location.reload()`). */
  tabNavigate: here<TabInitResponse>('tab-navigate'),
  /** The admin-app asked this window to show its own top bar. */
  showTopBar: here<null>('show-top-bar'),
  /** The backend wants this page's resource icons again (answer with `tabs.submitIcons`). */
  requestResourceIcons: here<null>('request-resource-icons'),

  /** The person's answer to `externalSites.open`. */
  externalSiteResponse: here<ExternalSiteResponse>('external-site-response'),
  /** An external site opened from this page changed its address or title. */
  externalSiteChanged: here<ExternalSiteChanged>('external-site-changed'),
  /** An external site opened from this page had its window closed. */
  externalSiteClosed: here<{ pageGuid: string }>('external-site-closed'),

  /** The theme or mode changed, anywhere in the app. */
  appearanceChanged: here<AppearanceChanged>('appearance-changed'),

  /** In a User Action window: it was launched (again). */
  userActionLaunched: here<UserActionLaunch>('user-action-launched'),
  /** In a User Action window: the person went elsewhere in Notes. */
  userActionScopeLeft: here<{ resourceId: string; now: string }>('user-action-scope-left'),
  /** In a Notes window: whether its User Action window is open. */
  userActionState: here<{ open: boolean }>('user-action-state'),

  /** In a note's web-app page: mirror-scroll to a source line. */
  syncScrollToLine: here<{ line: number }>('sync-scroll-to-line'),
  /** In a note's web-app page: nudge the scroll. */
  syncScrollNudge: here<{ direction: ScrollNudge }>('sync-scroll-nudge'),
  /** In a note's web-app page: reload without restoring the scroll. */
  syncRefreshNoScroll: here<null>('sync-refresh-no-scroll'),

  /** App-wide: some window, tab group, tab or tag changed (re-list if you show them). */
  secondaryWindowsChanged: ((handler) => listenGlobal<null>('secondary-windows-changed', handler)) as On<null>,

  /** Not a backend event: called with `init_window_tab`'s answer once `tabs.init` resolves — at once if it already has. */
  tabInitialized(handler: (tab: TabInitResponse) => void): Promise<Unlisten> {
    tabInitHandlers.add(handler)
    if (tabInit) handler(tabInit)
    return Promise.resolve(() => tabInitHandlers.delete(handler))
  },

  /** Any event by name, on this window. */
  any: <T = unknown>(event: string, handler: (payload: T) => void) => listenHere<T>(event, handler),
  /** Any app-wide event by name. */
  anyGlobal: <T = unknown>(event: string, handler: (payload: T) => void) => listenGlobal<T>(event, handler),
}
