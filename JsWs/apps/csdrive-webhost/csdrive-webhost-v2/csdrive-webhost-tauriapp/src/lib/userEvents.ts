import { invoke } from '@tauri-apps/api/core'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import type { UnlistenFn } from '@tauri-apps/api/event'

/**
 * A plain, page-chosen broadcast: any window may send one, naming its own event and handing over its own data
 * (`send_user_event` in `user_events.rs`), and every window — including the sender itself — may listen for it,
 * exactly the way a page already listens for `appearance-changed`/`tab-navigate`. Backend-brokered because every
 * window here is a genuinely separate webview with no way to reach another window's `document` directly (CLAUDE.md's
 * whole "No real paths for web apps"/"Windows on Android" architecture rests on that isolation) — this is the one,
 * deliberately generic primitive for two pages to agree on their own event of their own, rather than one more
 * fixed, backend-defined event invented for one more fixed purpose.
 *
 * `name` is never trusted bare on the Rust side either: every event is actually dispatched under a reserved
 * `"user-event:"` prefix, so a window's own chosen name can never collide with — or be mistaken for — one of this
 * app's own internal events (none of which have a colon in their name). `onUserEvent` already knows this and
 * prepends the prefix for you; a page never has to spell it out itself.
 */
const EVENT_PREFIX = 'user-event:'

/**
 * Broadcasts `name` (with `data` as its whole, unwrapped payload) to every window. Any window may call this.
 *
 * **Capped at 50 calls per 5 seconds, per calling window** (`UserEventLimiter`, `user_events.rs` — a refused
 * attempt counts against the cap too, so a caller that keeps calling past it stays refused for as long as it
 * keeps trying, not just for its first 50). Past that, the returned promise rejects with a plain string
 * explaining why — catch it the same way you'd catch a bad `name` or an oversized `data`.
 */
export async function sendUserEvent(name: string, data: unknown): Promise<void> {
  await invoke('send_user_event', { name, data })
}

/**
 * Listens for the user event `name` on *this* window (never the global `listen`, which would also hear events
 * meant for other windows — the same rule `onTabNavigate`/`onShowTopBar` already follow). `callback` receives
 * exactly what the sender passed as `data`, unchanged.
 */
export function onUserEvent<T = unknown>(name: string, callback: (data: T) => void): Promise<UnlistenFn> {
  return getCurrentWebviewWindow().listen<T>(EVENT_PREFIX + name, (event) => callback(event.payload))
}
