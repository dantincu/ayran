import { useEffect, useRef, useState } from 'react'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import { ArrowLeft, Pause, X, XCircle, XSquare } from 'lucide-react'
import IconButton from '../../components/IconButton'
import { closeSecondaryWindow, closeTab, onShowTopBar, setTabTopBarHidden, suspendSecondaryWindow, windowGoBack } from '../../lib/secondaryWindows'
import { useScrollAutohide } from '../../lib/scrollAutohide'
import { useChord, chordLabel } from '../../lib/chords'
import { confirm } from '../../lib/dialogs'
import { subscribeTopBarInfo } from './topBarInfo'
import type { Tab } from './tabs'

/** A closable bar at the top of every page of Notes (mounted once, in `NotesRoot.tsx` — never in a user web app,
 * and never in a note opened as a web app, which is a different page entirely; see CLAUDE.md's "The top bar").
 * Starts shown or hidden following the tab's own `topBarHidden` (the person's last close, or — absent one —
 * the global autohide setting), shown again when the admin-app's "Show the top bar" — a tab's own row, or the
 * global one for every open window — sends this window the `show-top-bar` event, or hidden again with its own
 * × (which persists that choice). Besides the label/tags/root markup the backend renders for it (`topBarHtml`),
 * lets the person go back one navigation step, suspend the window or close the current tab without the page
 * itself having to offer it.
 *
 * **Layered on top of that persisted choice, it also autohides on scroll** (`useScrollAutohide`, the same
 * mechanism as the Help tab's own header and — see `NoteEditPage.tsx`/`NotesApp.tsx` — an editor page's own
 * header): scrolling down collapses it, scrolling back up (or reaching the top) brings it back, and the
 * admin-app's "show top bar" clears the scroll-collapse too, so it comes back fully rather than staying
 * collapsed until the next upward scroll. The two states are independent: `shown` (persisted: an explicit close,
 * or the global autohide-by-default setting) decides whether the bar exists *at all* for this tab, and — only
 * while it does — `scrollHidden` decides whether it's momentarily collapsed.
 *
 * "Go back one step" tries the page's own in-app navigation first (`onBack`, from `backStack.ts` via
 * `NotesRoot.tsx` — folder browsing, the editor, the media viewer, switching between Notes' own views) and
 * falls back to the backend's `windowGoBack` (undoing a *tab switch*, the original and only thing this button
 * did before — see CLAUDE.md's "Back undoes one navigation before it ever suspends") only once `onBack`
 * reports there was nothing of its own to undo.
 *
 * **Chords** (the same letters a note's or an html page's own bar takes, `hosted_top_bar.rs`): Ctrl+K, B shows the
 * bar and focuses its first button — or, when the bar already has the focus, hides it (persisted, like its ×);
 * Ctrl+K, Q suspends this window; Ctrl+K, W closes it, after asking. */
export default function NotesTopBar({ tab, onBack }: { tab: Tab | null; onBack: () => boolean }) {
  const [shown, setShown] = useState(false)
  const [info, setInfo] = useState<{ html: string; hidden: boolean } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [scrollHidden, showFromScroll] = useScrollAutohide()
  const barRef = useRef<HTMLDivElement>(null)
  const [focusRequest, setFocusRequest] = useState(0)

  const suspendWindow = () => suspendSecondaryWindow(getCurrentWebviewWindow().label).catch((e) => setError(String(e)))
  const closeWindow = () => closeSecondaryWindow(getCurrentWebviewWindow().label).catch((e) => setError(String(e)))
  const hideBar = () => {
    setShown(false)
    if (tab) setTabTopBarHidden(tab.tabGuid, true).catch((e) => setError(String(e)))
  }

  // Focus the first button once the bar is on screen again (it may have been unmounted while hidden).
  useEffect(() => {
    if (focusRequest) barRef.current?.querySelector('button')?.focus()
  }, [focusRequest])

  useChord('b', 'Show the top bar and focus it — or hide it', () => {
    const bar = barRef.current
    if (shown && !scrollHidden && bar && bar.contains(document.activeElement)) {
      hideBar()
      ;(document.activeElement as HTMLElement | null)?.blur()
      return
    }
    if (!shown && tab) setTabTopBarHidden(tab.tabGuid, false).catch((e) => setError(String(e)))
    setShown(true)
    showFromScroll()
    setFocusRequest((n) => n + 1)
  })
  useChord('q', 'Suspend this window', suspendWindow)
  useChord('w', 'Close this window', async () => {
    if (await confirm('Close this window? Its entry is removed from the System Apps tab, with its tabs and tags.')) await closeWindow()
  })

  useEffect(() => subscribeTopBarInfo((i) => setInfo(i)), [])
  // A fresh tab (or a tab switch) decides the starting visibility from its own `hidden`; the admin-app's
  // "show top bar" (below) can then reveal it immediately without waiting for another round trip.
  useEffect(() => {
    if (info) setShown(!info.hidden)
  }, [info])

  useEffect(() => {
    const stop = onShowTopBar(() => {
      setShown(true)
      showFromScroll()
    })
    return () => {
      stop.then((unlisten) => unlisten())
    }
  }, [showFromScroll])

  if (!shown) return null

  return (
    <div ref={barRef} className={`notes-top-bar ${scrollHidden ? 'notes-top-bar-scroll-hidden' : ''}`}>
      <IconButton
        icon={ArrowLeft}
        label="Go back one step"
        onClick={() => {
          if (!onBack()) windowGoBack().catch((e) => setError(String(e)))
        }}
      />
      <IconButton
        icon={Pause}
        label={`Suspend this window — closes the window, keeps its entry in the System Apps tab (${chordLabel('q')})`}
        onClick={suspendWindow}
      />
      <IconButton
        icon={XCircle}
        label="Close this tab"
        onClick={() => tab && closeTab(tab.tabGuid).catch((e) => setError(String(e)))}
        disabled={!tab}
      />
      <IconButton
        icon={XSquare}
        label={`Close this window — closes the window and removes its entry from the System Apps tab (${chordLabel('w')})`}
        onClick={closeWindow}
      />
      {info?.html && <span className="notes-top-bar-info" dangerouslySetInnerHTML={{ __html: info.html }} />}
      {error && (
        <span className="error-banner notes-top-bar-error" title={error}>
          {error}
        </span>
      )}
      <IconButton
        icon={X}
        label={`Hide the top bar (${chordLabel('b')})`}
        onClick={hideBar}
        className="notes-top-bar-close"
      />
    </div>
  )
}
