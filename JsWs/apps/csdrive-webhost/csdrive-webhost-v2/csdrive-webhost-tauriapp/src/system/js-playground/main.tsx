import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '../../index.css'
import '../../App.css'
import './js-playground.css'
import JsPlaygroundApp from './JsPlaygroundApp'
import { initWindowTab, onTabNavigate } from '../../lib/secondaryWindows'
import { applyCodeSnippets } from '../../lib/codeSnippets'
import { initAppearance } from '../../lib/appearance'

/** The JS Playground system app's own bootstrap — see CLAUDE.md's "JS Playground". This page has exactly
 * one *view*, but now (unlike when this comment was first written) it does have real **per-tab** data worth
 * restoring — the code, the active profile, the panel layout, all now persisted under the window's own
 * *currently-showing tab*, not shared globally (see `lib/tabState.ts`, `JsPlaygroundApp.tsx`'s own
 * `CODE_KEY`/`LAYOUT_KEY`). Switching to a *different* tab of the same window (the admin's own "new tab"/
 * "clone tab" on this window can make more than one, each independently configured) means the window's
 * `current_tab_of` changes, so `getTabState`/`setTabState` would start reaching a different tab's own rows
 * — a plain `location.reload()` is the simplest, correct way to pick that up: it reruns `JsPlaygroundApp`'s
 * whole mount sequence, which loads whichever tab is now current, fresh. */
function Root() {
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let cancelled = false
    onTabNavigate(() => {
      location.reload()
    }).then(() => {
      if (cancelled) return
      initWindowTab(1, location.href).then((tab) => {
        applyCodeSnippets(tab.codeSnippets ?? [])
        if (!cancelled) setReady(true)
      })
    })
    return () => {
      cancelled = true
    }
  }, [])

  if (!ready) {
    return (
      <div className="app-splash" role="status" aria-label="Loading">
        <div className="app-spinner" />
      </div>
    )
  }
  return <JsPlaygroundApp />
}

initAppearance()
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
)
