/** The JS Playground's own "profiles" — named pieces of JavaScript, each editable from a code editor, one
 * of which (if any) runs automatically whenever a new playground tab opens (see CLAUDE.md's "JS
 * Playground" — the PowerShell-profile analogy the person themselves gave).
 *
 * **The list of profiles is global** (every JS Playground tab draws from the same shared library — a
 * reusable snippet one tab built is immediately available to another) **but which one is active is now
 * per tab** — asked for directly: "this app's state (including the user-provided js-code and the loaded js
 * profile) should be persisted on per tab basis (not globally like it is now)." The two pieces are kept in
 * two genuinely different stores (`getAppState`/`setAppState` for the list, `getTabState`/`setTabState` for
 * which one is active) precisely because they have different scopes — but every *caller* of this module
 * still sees one combined `JsPlaygroundProfiles` shape, exactly as before this change, so neither
 * `JsPlaygroundApp.tsx` nor `ProfilesModal.tsx` needed to change for this.
 *
 * **A real risk this split reintroduces, and how it's closed**: the very first version of this module
 * (before per-tab `activeId`) deliberately kept both pieces in *one* blob specifically "so writing both
 * together... is what keeps `activeId` from ever pointing at a profile that's since been deleted." Splitting
 * them back apart brings that risk back — a tab's own saved `activeId` could now point at a profile another
 * tab (or this one) has since deleted from the shared list. `loadJsPlaygroundProfiles` closes it the same
 * way the original version already did: the saved `activeId` is checked against the *current* list every
 * time it's loaded, and silently dropped to `null` if it no longer names a real profile — "what was saved
 * is never trusted blindly," the same rule every other saved shape in this app already follows.
 *
 * **A one-time migration note, not a bug**: an install from before this change has its list and its
 * (then-global) `activeId` saved together, under the same key this module's own list now uses alone. The
 * list survives untouched (`sanitizeList` reads a plain array *or* the old `{profiles, activeId}` shape,
 * either way). The old `activeId` does not carry forward into any tab's own new, per-tab storage — there's
 * no sensible single tab to hand a *global* preference to — so existing profiles are kept, but nothing
 * starts out "active" anywhere until a person picks one again, once. */

import { getAppState, setAppState } from './appState'
import { getTabState, setTabState } from './currentTabState'

export interface JsPlaygroundProfile {
  id: string
  name: string
  code: string
}

export interface JsPlaygroundProfiles {
  profiles: JsPlaygroundProfile[]
  /** The one profile (if any) whose code runs automatically when this tab opens. */
  activeId: string | null
}

const LIST_KEY = 'jsPlayground.profiles'
const ACTIVE_KEY = 'jsPlayground.activeProfileId'

function isProfile(value: unknown): value is JsPlaygroundProfile {
  return typeof value === 'object' && value !== null && typeof (value as JsPlaygroundProfile).id === 'string' && typeof (value as JsPlaygroundProfile).name === 'string' && typeof (value as JsPlaygroundProfile).code === 'string'
}

/** Accepts the new, plain-array shape, or the pre-split `{profiles, activeId}` blob an older install still
 * has saved under this same key — either way, never trusted blindly. */
function sanitizeList(value: unknown): JsPlaygroundProfile[] {
  if (Array.isArray(value)) return value.filter(isProfile)
  if (typeof value === 'object' && value !== null && Array.isArray((value as { profiles?: unknown }).profiles)) {
    return (value as { profiles: unknown[] }).profiles.filter(isProfile)
  }
  return []
}

export async function loadJsPlaygroundProfiles(): Promise<JsPlaygroundProfiles> {
  const profiles = sanitizeList(await getAppState<unknown>(LIST_KEY))
  const rawActive = await getTabState<string>(ACTIVE_KEY)
  const activeId = typeof rawActive === 'string' && profiles.some((p) => p.id === rawActive) ? rawActive : null
  return { profiles, activeId }
}

export async function saveJsPlaygroundProfiles(value: JsPlaygroundProfiles): Promise<void> {
  await Promise.all([setAppState(LIST_KEY, value.profiles), setTabState(ACTIVE_KEY, value.activeId)])
}
