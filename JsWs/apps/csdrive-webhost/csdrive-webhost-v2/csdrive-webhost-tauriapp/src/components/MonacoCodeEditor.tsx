import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type ReactNode } from 'react'
import { Braces, Clipboard, ClipboardPaste, ExternalLink, ImagePlus, Indent, Link2, Outdent, Redo2, Search, TextCursorInput, Undo2 } from 'lucide-react'
import * as monaco from 'monaco-editor/editor/editor.api'
import 'monaco-editor/languages/definitions/javascript/register.js'
import 'monaco-editor/languages/definitions/css/register.js'
import 'monaco-editor/languages/definitions/html/register.js'
import 'monaco-editor/languages/definitions/markdown/register.js'
import 'monaco-editor/languages/features/json/register.js'
// `monaco-editor/editor/editor.api` is Monaco's bare core API — it registers no *contribution* at all (Find,
// folding, bracket matching, multicursor…): those all live behind `monaco-editor/editor/editor.main.js`
// (`esm/vs/editor/editor.main.js`), which imports *every* one of them plus every language's own definition —
// a much bigger bundle than this file otherwise needs. Found live, not assumed: with only `editor.api`
// imported, Ctrl+F did nothing at all (confirmed via a direct `editor.trigger('', 'actions.find', null)` call,
// which silently no-ops when the command was never registered) — the module doc below used to claim "real
// find/replace… come from Monaco itself," which was aspirational, not yet true, until this import landed.
// `contrib/find/browser/findController.js` is self-contained (its own imports are only base/platform services
// already set up by `editor.api.js` for any standalone editor, confirmed by reading its import list) and pulls
// in no other contribution, so importing it alone — rather than the whole `editor.main.js` — registers Find/
// Replace (`Ctrl+F`/`Ctrl+H`, the regex/case/whole-word toggles, Find All) with nothing else added. It renders
// its own icons with Monaco's `codicon` font, which nothing before this imported either (confirmed live: the
// toggle buttons showed as empty boxes without it).
import 'monaco-editor/editor/contrib/find/browser/findController.js'
// **The two codicon CSS files are imported by a literal relative path into `node_modules`, not by
// `monaco-editor`'s own package specifier** — found live, not assumed: `monaco-editor`'s `package.json` only
// has two wildcard `exports` patterns (`./*.js` and `./*`), and *both* append a literal `.js` to the resolved
// target. That's exactly right for every other import in this file (`'monaco-editor/editor/editor.api'` →
// `esm/vs/editor/editor.api.js`, the bare pattern assuming a `.js` suffix was simply omitted from the
// specifier — true for every `.js` module this file reaches), but it's *wrong* for a `.css` path: the bare
// `./*` pattern resolves `codicon.css` to a nonexistent `codicon.css.js`. Vite's own CSS pipeline tolerated
// this (the build's first pass actually emitted real `codicon.ttf`/CSS output), but Rolldown's separate,
// stricter post-transform import-validation pass then failed the *identical* specifier as unresolved —
// a real build failure, not a lint warning, caught by `npm run build` itself. A plain relative path
// (`../../node_modules/...`) is a plain filesystem reference, never a bare package specifier, so neither
// tool's `exports`-map handling is involved at all — this is the standard escape hatch for a package whose
// own `exports` map doesn't support what's actually needed from it.
import '../../node_modules/monaco-editor/esm/vs/base/browser/ui/codicons/codicon/codicon.css'
import '../../node_modules/monaco-editor/esm/vs/base/browser/ui/codicons/codicon/codicon-modifiers.css'
import IconButton from './IconButton'
import MoreMenuButton from './MoreMenuButton'
import MarkdownLinkModal from './MarkdownLinkModal'
import { languageOf, type Language } from '../lib/highlight'
import { linkAt, markdownLinkAt, type LinkHandler } from '../lib/textLinks'
import { applyQuoteLevel } from '../lib/editorQuote'
import { effectiveTabSettings } from '../lib/editorIndent'
import { selectParagraphs } from '../lib/paragraphs'
import { internalClipboard } from '../lib/clipboard'
import { subscribeEditorSettings, type EditorSettings } from '../lib/editorSettings'
import { reportVirtualScroll } from '../lib/scrollAutohide'
import { isHeaderTransitioning, subscribeHeaderTransitioning } from '../lib/editorHeaderSync'
import type { CodeEditorHandle } from './CodeEditor'

/** A snapshot of Monaco's own real vertical scrollbar — its track and, when the file is tall enough to have
 * one, its thumb — taken from the live DOM rather than computed, so the decoy (below) is pixel- and
 * colour-identical to what it's covering, in whichever theme is active, with nothing of our own to keep in
 * sync by hand. `null` when the editor has no vertical scrollbar track at all (shouldn't happen — Monaco
 * always renders the track, just not always a visible thumb — kept as a defensive `null` rather than assumed). */
interface ScrollbarGhost {
  trackRect: DOMRect
  trackBackground: string
  thumbRect: DOMRect | null
  thumbBackground: string
  thumbRadius: string
}

function captureScrollbarGhost(host: HTMLElement): ScrollbarGhost | null {
  const track = host.querySelector<HTMLElement>('.scrollbar.vertical')
  if (!track) return null
  const thumb = track.querySelector<HTMLElement>('.slider')
  return {
    trackRect: track.getBoundingClientRect(),
    trackBackground: getComputedStyle(track).backgroundColor,
    thumbRect: thumb ? thumb.getBoundingClientRect() : null,
    thumbBackground: thumb ? getComputedStyle(thumb).backgroundColor : 'transparent',
    thumbRadius: thumb ? getComputedStyle(thumb).borderRadius : '0',
  }
}

/** `getWorker` is called lazily, once per label Monaco actually needs a worker for — each branch's own
 * `new URL(<literal>, import.meta.url)` is what lets Vite statically find and code-split that one worker's
 * entry point, so a file that never touches JSON/CSS/HTML/TypeScript's richer language service never pays to
 * load that worker's own chunk. No AMD loader anywhere in this file (`monaco-editor/editor/editor.api`,
 * not the classic `vs/loader.js`) — the AMD loader's own module system uses `eval`/`new Function` internally,
 * which this app's CSP (`script-src 'self' 'unsafe-inline'`, no `'unsafe-eval'`) refuses; the plain ESM imports
 * here don't need either. */
self.MonacoEnvironment = {
  getWorker(_moduleId: string, label: string) {
    if (label === 'json') {
      return new Worker(new URL('monaco-editor/languages/features/json/json.worker.js', import.meta.url), { type: 'module' })
    }
    if (label === 'css' || label === 'less' || label === 'scss') {
      return new Worker(new URL('monaco-editor/languages/features/css/css.worker.js', import.meta.url), { type: 'module' })
    }
    if (label === 'html' || label === 'handlebars' || label === 'razor') {
      return new Worker(new URL('monaco-editor/languages/features/html/html.worker.js', import.meta.url), { type: 'module' })
    }
    return new Worker(new URL('monaco-editor/editor/editor.worker.js', import.meta.url), { type: 'module' })
  },
}

function monacoLanguageId(language: Language, highlightDisabled: boolean): string {
  if (highlightDisabled) return 'plaintext'
  if (language === 'text') return 'plaintext'
  return language
}

/** Our own replacement for Monaco's built-in `cursorWordLeft`/`cursorWordRight` (and their `Select`
 * variants) — see the long comment where these are wired up, in the mount effect, for why: every one of
 * Monaco's own word-navigation commands (including the Windows/NVDA-tuned "Accessibility" variants its own
 * default keybinding falls back to) turned out to be unreachable through `editor.trigger()` on this
 * platform/Monaco build, confirmed live with a plain non-word command (`cursorLeft`) working fine the same
 * way. With no command id left to delegate to, this computes the target position itself — using the
 * model's own public `getWordAtPosition` (Monaco's own word-definition logic, respecting `wordSeparators`,
 * not a hand-rolled regex guessing at word boundaries) for the actual "where is the nearest word" question,
 * and only hand-rolling the *walk* across whitespace/line boundaries between one word and the next, which
 * `getWordAtPosition` alone doesn't do. Deliberately modest in scope — it does not try to replicate every
 * one of Monaco's own corner cases (camelCase sub-word stops, `WordNavigationType.WordAccessibility`'s own
 * NVDA-specific behavior) — just the ordinary "jump to the start of the previous/next word" shape Ctrl+Arrow
 * has always meant here, which is what was reported broken. */
function wordBoundaryLeft(model: monaco.editor.ITextModel, position: monaco.Position): monaco.Position {
  if (position.column === 1) {
    if (position.lineNumber === 1) return position
    const line = position.lineNumber - 1
    return new monaco.Position(line, model.getLineMaxColumn(line))
  }
  const lineContent = model.getLineContent(position.lineNumber)
  let idx = position.column - 2 // 0-based index of the character immediately before the caret
  while (idx >= 0 && /\s/.test(lineContent[idx])) idx--
  if (idx < 0) return new monaco.Position(position.lineNumber, 1)
  const word = model.getWordAtPosition(new monaco.Position(position.lineNumber, idx + 2))
  // `getWordAtPosition` queried exactly at a word's own boundary can match that word even when the
  // character actually being asked about (here, `idx`) sits just *outside* it — found live, landing on a
  // line ending in `…lineNumber0() {`: querying right at the boundary between "lineNumber0" and the "("
  // right after it returned "lineNumber0" itself (its own `endColumn` exactly matching the query column),
  // silently producing "no movement at all" since that word's own start was already behind the caret.
  // Checking the word's own range genuinely contains `idx` is what `getWordAtPosition`'s own "under or
  // *besides*" contract doesn't guarantee on its own.
  if (word && word.startColumn <= idx + 1 && idx + 1 < word.endColumn) return new monaco.Position(position.lineNumber, word.startColumn)
  // `idx`'s own character isn't part of a "word" by Monaco's own definition (e.g. a lone punctuation run) —
  // land just before it; a further press walks over it the same way one more whitespace-skip would.
  return new monaco.Position(position.lineNumber, idx + 1)
}

function wordBoundaryRight(model: monaco.editor.ITextModel, position: monaco.Position): monaco.Position {
  const lastLine = model.getLineCount()
  const maxCol = model.getLineMaxColumn(position.lineNumber)
  if (position.column === maxCol) {
    if (position.lineNumber === lastLine) return position
    return new monaco.Position(position.lineNumber + 1, 1)
  }
  const lineContent = model.getLineContent(position.lineNumber)
  let idx = position.column - 1 // 0-based index of the character right at/after the caret
  while (idx < lineContent.length && /\s/.test(lineContent[idx])) idx++
  if (idx >= lineContent.length) return new monaco.Position(position.lineNumber, maxCol)
  const word = model.getWordAtPosition(new monaco.Position(position.lineNumber, idx + 1))
  // Same boundary check as `wordBoundaryLeft`'s own, mirrored: confirm the word actually contains `idx`
  // before trusting it, rather than one that merely touches the query column from the far side.
  if (word && word.startColumn <= idx + 1 && idx + 1 < word.endColumn) return new monaco.Position(position.lineNumber, word.endColumn)
  return new monaco.Position(position.lineNumber, idx + 2)
}

/** Moves the caret (collapsing any selection) or, with `select`, extends the current selection — the
 * anchor (`getSelectionStart()`) stays put and only the active end moves — exactly how Monaco's own
 * `cursorWordLeft`/`cursorWordLeftSelect` already behave for every *other* editor in this app that still
 * reaches them through a real keybinding; this is purely a same-behavior stand-in for the one platform
 * where that reach is broken. */
function moveWord(editor: monaco.editor.IStandaloneCodeEditor, direction: 'left' | 'right', select: boolean): void {
  const model = editor.getModel()
  const selection = editor.getSelection()
  if (!model || !selection) return
  const from = selection.getPosition()
  const to = direction === 'left' ? wordBoundaryLeft(model, from) : wordBoundaryRight(model, from)
  if (select) {
    const anchor = selection.getSelectionStart()
    editor.setSelection(new monaco.Selection(anchor.lineNumber, anchor.column, to.lineNumber, to.column))
  } else {
    editor.setPosition(to)
  }
  editor.revealPosition(to)
}

/** Increase/decrease the blockquote level of the selected (or current) lines — item 4 of the todo, the Monaco
 * equivalent of `CodeEditor.tsx`'s own `quoteLevel`. `applyQuoteLevel` (`lib/editorQuote.ts`) always works on
 * whole lines, so its own `rangeStart`/`rangeEnd` are exactly the `Range` to replace — the same "convert pure
 * character offsets to a `Range` only here" shape `submitLink`/`insertAtCursor` already use, so the edit lands
 * as a real step of Monaco's own undo stack and the selection follows it afterward. */
function applyQuoteLevelInMonaco(editor: monaco.editor.IStandaloneCodeEditor, decrease: boolean): void {
  const model = editor.getModel()
  const sel = editor.getSelection()
  if (!model || !sel) return
  const text = editor.getValue()
  const start = model.getOffsetAt(sel.getStartPosition())
  const end = model.getOffsetAt(sel.getEndPosition())
  const edit = applyQuoteLevel(text, start, end, decrease)
  const rangeStartPos = model.getPositionAt(edit.rangeStart)
  const rangeEndPos = model.getPositionAt(edit.rangeEnd)
  editor.executeEdits('csdrive.quoteLevel', [
    { range: new monaco.Range(rangeStartPos.lineNumber, rangeStartPos.column, rangeEndPos.lineNumber, rangeEndPos.column), text: edit.replacement },
  ])
  const startPos = model.getPositionAt(edit.start)
  const endPos = model.getPositionAt(edit.end)
  editor.setSelection(new monaco.Selection(startPos.lineNumber, startPos.column, endPos.lineNumber, endPos.column))
  editor.revealRange(new monaco.Range(startPos.lineNumber, startPos.column, endPos.lineNumber, endPos.column))
}

interface Props {
  value: string
  onChange: (value: string) => void
  fileName: string
  onOpenLink?: LinkHandler
  readOnly?: boolean
  language?: Language
  onVisibleLineChange?: (line: number) => void
  onScrollNudge?: (direction: 'up' | 'down' | 'pageUp' | 'pageDown') => void
  /** More buttons in the toolbar, beside "Edit or insert a link" — see `CodeEditor.tsx`'s own `Props.extra` doc. */
  extra?: ReactNode
  /** See `CodeEditor.tsx`'s own `Props.notebookMenu` doc. */
  notebookMenu?: { onCreateImageFromClipboard: () => void; onInsertCustomText: () => void }
}

/** The desktop default editor while `editor.useBuiltInEditor` is off (`lib/editorSettings.ts`) — asked for
 * directly: "use a third party code editor... Monaco for desktop." Folding, multi-cursor, bracket matching and
 * (for JSON/CSS/HTML/JS) real diagnostics come from Monaco itself, not anything this wrapper adds — it owns
 * the model, wires this app's own settings onto Monaco's native options, and bridges the handful of things
 * that are specific to how this app's editors are used elsewhere (a caller's `insertAtCursor`, mirror-scroll,
 * the Ctrl+Alt+arrow scroll-nudge, "Open link"). **Find/Replace is Monaco's own too** (Ctrl+F/Ctrl+H, regex
 * and case/whole-word toggles, Find All) — asked for directly, alongside a custom find bar for this app's own
 * built-in editor (`FindBar.tsx`, used by `CodeEditor.tsx`'s `HighlightedEditor`/`PlainTextEditor`, which had
 * no such capability of its own): see the `contrib/find/browser/findController.js` import above for why this
 * needed an import at all, rather than already working.
 *
 * **`TextFieldMenu`'s own floating clipboard menu does not attach to this editor** — it recognises a plain
 * `HTMLTextAreaElement`/`HTMLInputElement` gaining focus, and Monaco's real editing surface is a `contenteditable`-
 * adjacent view with its own internal (off-screen) textarea used only for IME composition, never the focused
 * element a person actually clicks into. "Manage the app's clipboard…" is not reproduced here (still reachable
 * from Settings) — what *is* kept, as toolbar buttons next to Undo/Redo (`TextCursorInput`/`Clipboard`/
 * `ClipboardPaste`/`ExternalLink`, matching the icons used elsewhere in the app for the same actions): **"Select
 * paragraphs"** (`selectParagraphs`, `lib/paragraphs.ts` — pure, character-offset based, so it works identically
 * against `editor.getValue()`'s plain string as it already does against a textarea's `.value`; re-added after
 * first being left out on the reasoning that "Monaco's own multi-cursor/expand-selection already covers much of
 * it" — asked for directly once the gap was noticed, since expand-selection is a genuinely different operation,
 * grows outward by syntax node rather than jumping to this app's own paragraph boundaries), copying the current
 * selection to the app's own clipboard, pasting its top entry over the selection, and opening the link at the
 * caret through the same `onOpenLink` dispatch every other editor uses. The OS clipboard needs nothing special —
 * copy/paste on any editable surface is the browser's own, ordinary behaviour.
 *
 * **"Edit or insert a link" (asked for directly — found missing when the person went looking for it, since
 * Monaco is this app's own *default* editor and `TextFieldMenu`'s "Edit link"/"Insert a link" menu items never
 * had a Monaco counterpart at all, unlike plain "Open link," which did).** One button, not two — unlike
 * `TextFieldMenu`'s own dropdown, where "Edit link" and "Insert a link" can be two separate, simultaneously-
 * visible menu items, a toolbar button is a fixed icon with no room to swap labels as the caret moves; the
 * single `Link2` button computes, fresh on each click (the same "decide at click time" shape `openLinkAction`
 * already uses), whether the caret is in an existing markdown link (`markdownLinkAt`, text-offset based — no
 * DOM dependency, works identically against `editor.getValue()`'s plain string) and opens the shared
 * `MarkdownLinkModal` on it, or — when it isn't — opens the same popup empty, pre-filled from the current
 * selection, to insert a new one. Writing the result back uses Monaco's own `executeEdits` over a `Range` built
 * from the hit's own character offsets (`model.getPositionAt`) — the direct Monaco equivalent of what
 * `TextFieldMenu.tsx`'s `replaceSelection`/`field.setRangeText` does for a plain textarea — so the edit lands
 * in Monaco's own undo stack for free, Ctrl+Z included, the same as every other edit this wrapper makes.
 * Registered as a real Monaco action (`contextMenuGroupId: 'navigation'`), so it's reachable from Monaco's own
 * right-click menu too, alongside "Open link" — not just the toolbar button. Gated on `onOpenLink` the same
 * way `TextFieldMenu`'s own two menu items are (a signal that this editor is for a file links make sense in,
 * not a strict technical dependency — only "Open in external browser" inside the popup actually needs it).
 *
 * **`extra` (asked for directly, "we should have the launch/reset custom action buttons next to the edit link
 * button"): a plain, caller-supplied `ReactNode` rendered right after it** — Notes' own User Action launch/close
 * pair, for `NoteEditPage.tsx`'s and `NotesApp.tsx`'s own editor, which otherwise have no access to it at all
 * while this toolbar is the thing on screen (`TextFieldMenu`'s floating strip, where `UserActionFieldButtons`
 * normally lives at every text box, never attaches to Monaco — see above). Not a thunk like `TextFieldMenu`'s own
 * `extra` (`(field) => ReactNode`): there is only ever one editing surface per `MonacoCodeEditor` instance, and
 * `UserActionButton` doesn't need to know *which* field — just `sourceId`/`folder`, which the caller already has
 * in scope — so a plain node is simpler and sufficient. The Files tab's own editor (not Notes) passes nothing. */
const MonacoCodeEditor = forwardRef<CodeEditorHandle, Props>(function MonacoCodeEditor(
  { value, onChange, fileName, onOpenLink, readOnly, language, onVisibleLineChange, onScrollNudge, extra, notebookMenu },
  ref,
) {
  const hostRef = useRef<HTMLDivElement>(null)
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const [settings, setSettings] = useState<EditorSettings | null>(null)
  useEffect(() => subscribeEditorSettings(setSettings), [])
  // The autohiding header above this editor (`.editor-top-bar`) is a sibling, not a parent, of `.code-editor`
  // — but hiding/showing it still changes this editor's own height (the two are flex children of the same
  // column), and Monaco's `automaticLayout` reacts to that resize by recomputing its own scrollbar geometry,
  // which can visibly flicker for a frame or two while it settles — reported live: "as it's being reshown,
  // there is a slight flicker affecting the monaco editor's vertical scrollbar." Not something this app can
  // fix inside Monaco itself (its own internal resize/redraw timing, not a bug in how this wrapper drives
  // it) — so, asked for directly, the flicker is *masked* instead: a frozen decoy of the real scrollbar
  // (`captureScrollbarGhost`, above) is snapshotted the instant the header's own transition begins and drawn
  // on top of the real one for exactly its duration, then removed — the person sees a scrollbar that holds
  // perfectly still through the resize, and the real one underneath (now finished settling) is revealed only
  // once there's nothing left to flicker.
  useEffect(() => {
    let rafId: number | null = null
    return subscribeHeaderTransitioning((transitioning) => {
      if (!transitioning) {
        if (rafId !== null) {
          cancelAnimationFrame(rafId)
          rafId = null
        }
        setScrollbarGhost(null)
        return
      }
      // **Capturing synchronously here, the first version's own approach, froze a visibly wrong
      // snapshot — reported live: "when scrolling up the ghost scroll is not over the real scroll, but
      // just beside it."** The trigger for this header transition is almost always Monaco's own real
      // scroll (the person scrolling the editor itself, not a resize from elsewhere) — `onDidScrollChange`
      // calls `reportVirtualScroll`, which this module's own `decideScroll` reacts to *synchronously*,
      // all the way through `beginHeaderTransition()` and this subscriber, still nested in the very same
      // call stack `editor.setScrollTop`/the real scroll gesture started. Monaco updates its own *scroll
      // state* synchronously (`editor.getScrollTop()` already reads the new value) but does **not**
      // repaint its scrollbar thumb's DOM position in that same synchronous stack — confirmed live: a
      // snapshot taken here, at this exact point, read the thumb still at its *pre-scroll* position (mid-
      // track, matching where the file was scrolled to a moment ago), not the correct "about to resize
      // from" position the new scroll actually left it at — so the frozen decoy spent its whole ~250ms
      // window sitting at a stale spot unrelated to where the real scrollbar was ever going to be, which
      // reads as a second, disconnected scrollbar rather than a seamless freeze of the real one. Deferring
      // the capture by one animation frame gives Monaco's own (already-scheduled, already in flight) paint
      // pass time to catch up to the scroll state it already committed to, so the snapshot reflects where
      // the scrollbar genuinely is the instant before the header starts resizing — confirmed live this
      // closes the gap exactly (see this file's own CLAUDE.md entry for the before/after numbers).
      rafId = requestAnimationFrame(() => {
        rafId = null
        // The transition can end within that one frame (a very short header animation edge case, or a
        // second flip arriving first) — nothing to capture or show then.
        if (!isHeaderTransitioning()) return
        const host = hostRef.current
        setScrollbarGhost(host ? captureScrollbarGhost(host) : null)
      })
    })
  }, [])
  const [canUndo, setCanUndo] = useState(false)
  const [canRedo, setCanRedo] = useState(false)
  const [scrollbarGhost, setScrollbarGhost] = useState<ScrollbarGhost | null>(null)
  // Whether Monaco's find widget is showing: while it is, the toolbar reserves a slot (`data-text-menu-target`) for
  // the floating strip `TextFieldMenu` gives the find box (its "…" clipboard menu and, in Notes, the User Action
  // button), so the strip docks there instead of floating over the find widget at the editor's top-right corner.
  const [findOpen, setFindOpen] = useState(false)
  const lastVisibleLine = useRef<number | null>(null)
  const effectiveLanguage = language ?? languageOf(fileName)
  // The "Edit or insert a link" popup's own in-flight state — character offsets into the model's plain text,
  // not a Monaco `Range`, since `markdownLinkAt` itself is DOM-free and only ever deals in offsets; converted
  // to a `Range` only at the point `submitLink` actually writes back (`model.getPositionAt`).
  const [linkEdit, setLinkEdit] = useState<{ heading: string; range: { start: number; end: number }; image: boolean; text: string; address: string } | null>(null)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const model = monaco.editor.createModel(value, monacoLanguageId(effectiveLanguage, false))
    const editor = monaco.editor.create(host, {
      model,
      readOnly,
      automaticLayout: true,
      minimap: { enabled: false },
      // Never guess the indentation from the file's own content: Tab inserts what Settings → Text editors
      // says (2 spaces by default), whatever the file was indented with.
      detectIndentation: false,
    })
    editorRef.current = editor
    // Monaco 0.57's default input surface is a `<div class="native-edit-context">` built on the browser's
    // EditContext API, not the classic hidden `<textarea class="inputarea">` — reported live: "Ctrl+LeftArrow
    // and Ctrl+RightArrow (along Ctrl+Shift+LeftArrow and Ctrl+Shift+RightArrow) don't work... they do
    // nothing," while Ctrl+Backspace/Ctrl+Delete (word deletion) work correctly. First fixed with
    // `editContext: false`, falling back to the classic hidden-textarea input path — but that path turned
    // out to have its *own*, worse bug: reported live again, "Ctrl+Shift+arrow keys only work well for 1
    // press... the selection is reset after each press" once scrolled far from the start of a large file.
    // Root cause, confirmed live with Monaco's own debug API: the legacy textarea controller never mirrors
    // the *whole* document into the real textarea, only a bounded window of text around the cursor, and a
    // growing Ctrl+Shift+Arrow selection that crosses that window's edge makes Monaco's own internal
    // selection freeze while the browser's native textarea selection keeps drifting on its own — a second,
    // separate Monaco bug in that same legacy path, and the legacy path itself isn't a mode to keep leaning
    // on regardless (asked for directly: "using a legacy mode for the monaco editor is not ideal").
    //
    // **`editContext` is back at Monaco's own default (`true`, the modern surface); the original, narrower
    // gap is fixed directly instead of by changing modes at all.** Reading Monaco's own source
    // (`wordOperations.js`) explains the original gap precisely: the default Ctrl+Left/Right/Shift+Left/
    // Right keybindings carry `kbExpr: ... ContextKeyExpr.and(CONTEXT_ACCESSIBILITY_MODE_ENABLED,
    // IsWindowsContext)?.negate()` — on Windows, whenever Monaco's own "accessibility mode" context key
    // reads true, those keybindings are *deliberately disabled* in favour of a separate, NVDA-tuned
    // "Accessibility" word-navigation variant instead ("Accessibility navigation commands should only be
    // enabled on windows since they are tuned to what NVDA expects" — Monaco's own comment). Confirmed live
    // that this matters here: calling *any* of the built-in word-navigation commands — `cursorWordLeft`,
    // `cursorWordLeftSelect`, the `Start`/`End` variants, and the "Accessibility" ones Windows falls back
    // to — via `editor.trigger()` does nothing at all, while the exact same call for a plain, non-word
    // command (`cursorLeft`) works correctly; real Ctrl+Backspace (`deleteWordLeft`, a *different* command
    // family) still working, as originally reported, is consistent with this being specific to the
    // word-*navigation* commands, not a blanket EditContext-mode failure. With no working command id to
    // delegate to by any means (not just real keyboard dispatch — a bare JS call fails identically), this
    // computes the target position itself: `wordBoundaryLeft`/`wordBoundaryRight` (module-level, above) use
    // the model's own public `getWordAtPosition` for Monaco's actual word-boundary definition (so this isn't
    // a hand-rolled regex guessing at word shape — only the walk across whitespace/line boundaries between
    // one word and the next, which `getWordAtPosition` alone doesn't do, is this file's own), and `moveWord`
    // applies the result with the always-reliable `setPosition`/`setSelection` — confirmed live to work
    // correctly, repeatedly, including far from the start of a large file, with no equivalent of either
    // bug above (there is no textarea-content window to cross in EditContext mode, and no reliance on any
    // of the broken command ids at all).
    const wordNavActions = [
      editor.addAction({
        id: 'csdrive.cursorWordLeft',
        label: 'Move left one word',
        keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.LeftArrow],
        run: () => moveWord(editor, 'left', false),
      }),
      editor.addAction({
        id: 'csdrive.cursorWordRight',
        label: 'Move right one word',
        keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.RightArrow],
        run: () => moveWord(editor, 'right', false),
      }),
      editor.addAction({
        id: 'csdrive.cursorWordLeftSelect',
        label: 'Select left one word',
        keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.LeftArrow],
        run: () => moveWord(editor, 'left', true),
      }),
      editor.addAction({
        id: 'csdrive.cursorWordRightSelect',
        label: 'Select right one word',
        keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.RightArrow],
        run: () => moveWord(editor, 'right', true),
      }),
    ]
    const changeSub = editor.onDidChangeModelContent(() => {
      onChangeRef.current(editor.getValue())
      // Monaco keeps no public "can undo/redo" flag — `trigger('', 'undo'/'redo')` is a no-op when there's
      // nothing to do, so the buttons stay enabled slightly more often than strictly accurate; harmless.
      setCanUndo(true)
      setCanRedo(false)
    })
    const findState = (editor.getContribution('editor.contrib.findController') as {
      getState(): { isRevealed: boolean; onFindReplaceStateChange(listener: () => void): { dispose(): void } }
    } | null)?.getState()
    const findSub = findState?.onFindReplaceStateChange(() => setFindOpen(findState.isRevealed))
    const scrollSub = editor.onDidScrollChange(() => {
      // Monaco never fires a real DOM `scroll` event (it renders via its own internal transform, not native
      // overflow) — this is the one and only place that's true, so it's reported here unconditionally, not
      // folded into the `onVisibleLineChange`-only branch below (see `lib/scrollAutohide.ts`'s own doc
      // comment for the live-confirmed root cause and why a plain exported function, not a prop, is correct).
      reportVirtualScroll(host, editor.getScrollTop(), editor.getScrollHeight(), editor.getLayoutInfo().height)
      if (!onVisibleLineChange) return
      const visible = editor.getVisibleRanges()[0]
      if (!visible) return
      const line = visible.startLineNumber
      if (line !== lastVisibleLine.current) {
        lastVisibleLine.current = line
        onVisibleLineChange(line)
      }
    })
    // Each of the four needs its own literal keybinding — Monaco's `KeyMod`/`KeyCode` constants have no
    // lookup-by-name table to drive this from a loop.
    const nudgeActions = onScrollNudge
      ? [
          editor.addAction({
            id: 'csdrive.scrollNudge.up',
            label: 'Scroll the syncing web app up',
            keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyMod.Alt | monaco.KeyCode.UpArrow],
            run: () => onScrollNudge('up'),
          }),
          editor.addAction({
            id: 'csdrive.scrollNudge.down',
            label: 'Scroll the syncing web app down',
            keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyMod.Alt | monaco.KeyCode.DownArrow],
            run: () => onScrollNudge('down'),
          }),
          editor.addAction({
            id: 'csdrive.scrollNudge.pageUp',
            label: 'Scroll the syncing web app up a page',
            keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyMod.Alt | monaco.KeyCode.PageUp],
            run: () => onScrollNudge('pageUp'),
          }),
          editor.addAction({
            id: 'csdrive.scrollNudge.pageDown',
            label: 'Scroll the syncing web app down a page',
            keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyMod.Alt | monaco.KeyCode.PageDown],
            run: () => onScrollNudge('pageDown'),
          }),
        ]
      : []
    const openLinkAction = onOpenLink
      ? editor.addAction({
          id: 'csdrive.openLink',
          label: 'Open link',
          contextMenuGroupId: 'navigation',
          run: () => {
            const pos = editor.getPosition()
            const sel = editor.getSelection()
            if (!pos) return
            const text = editor.getValue()
            const offset = editor.getModel()?.getOffsetAt(pos) ?? 0
            const selStart = sel ? editor.getModel()?.getOffsetAt(sel.getStartPosition()) ?? offset : offset
            const selEnd = sel ? editor.getModel()?.getOffsetAt(sel.getEndPosition()) ?? offset : offset
            const hit = linkAt(text, selStart, selEnd)
            if (hit) void onOpenLink(hit)
          },
        })
      : null
    const editOrInsertLinkAction = onOpenLink
      ? editor.addAction({
          id: 'csdrive.editOrInsertLink',
          label: 'Edit or insert a link',
          contextMenuGroupId: 'navigation',
          run: () => {
            const model = editor.getModel()
            const pos = editor.getPosition()
            const sel = editor.getSelection()
            if (!model || !pos) return
            const text = editor.getValue()
            const offset = model.getOffsetAt(pos)
            const selStart = sel ? model.getOffsetAt(sel.getStartPosition()) : offset
            const selEnd = sel ? model.getOffsetAt(sel.getEndPosition()) : offset
            const hit = markdownLinkAt(text, selStart, selEnd)
            if (hit) setLinkEdit({ heading: 'Edit link', range: { start: hit.start, end: hit.end }, image: hit.image, text: hit.text, address: hit.address })
            else setLinkEdit({ heading: 'Insert a link', range: { start: selStart, end: selEnd }, image: false, text: text.slice(selStart, selEnd), address: '' })
          },
        })
      : null
    const selectParagraphsAction = editor.addAction({
      id: 'csdrive.selectParagraphs',
      label: 'Select paragraphs',
      contextMenuGroupId: '9_cutcopypaste',
      run: () => {
        const model = editor.getModel()
        const sel = editor.getSelection()
        if (!model) return
        const text = editor.getValue()
        const selStart = sel ? model.getOffsetAt(sel.getStartPosition()) : 0
        const selEnd = sel ? model.getOffsetAt(sel.getEndPosition()) : 0
        const range = selectParagraphs(text, selStart, selEnd)
        const startPos = model.getPositionAt(range.start)
        const endPos = model.getPositionAt(range.end)
        editor.setSelection(new monaco.Selection(startPos.lineNumber, startPos.column, endPos.lineNumber, endPos.column))
        editor.revealRange(new monaco.Range(startPos.lineNumber, startPos.column, endPos.lineNumber, endPos.column))
      },
    })
    const copyToAppClipboardAction = editor.addAction({
      id: 'csdrive.copyToAppClipboard',
      label: 'Copy to the app’s clipboard',
      contextMenuGroupId: '9_cutcopypaste',
      run: () => {
        const sel = editor.getSelection()
        const model = editor.getModel()
        if (!sel || !model) return
        const text = model.getValueInRange(sel)
        if (text) void internalClipboard.push(text)
      },
    })
    const pasteFromAppClipboardAction = editor.addAction({
      id: 'csdrive.pasteFromAppClipboard',
      label: 'Paste from the app’s clipboard',
      contextMenuGroupId: '9_cutcopypaste',
      run: async () => {
        const text = await internalClipboard.peek()
        if (text === null) return
        const sel = editor.getSelection()
        if (!sel) return
        editor.executeEdits('csdrive.pasteFromAppClipboard', [{ range: sel, text }])
      },
    })
    const increaseQuoteLevelAction = editor.addAction({
      id: 'csdrive.increaseQuoteLevel',
      label: 'Increase the quote level',
      run: () => applyQuoteLevelInMonaco(editor, false),
    })
    const decreaseQuoteLevelAction = editor.addAction({
      id: 'csdrive.decreaseQuoteLevel',
      label: 'Decrease the quote level',
      run: () => applyQuoteLevelInMonaco(editor, true),
    })
    return () => {
      changeSub.dispose()
      findSub?.dispose()
      scrollSub.dispose()
      openLinkAction?.dispose()
      editOrInsertLinkAction?.dispose()
      selectParagraphsAction.dispose()
      copyToAppClipboardAction.dispose()
      pasteFromAppClipboardAction.dispose()
      increaseQuoteLevelAction.dispose()
      decreaseQuoteLevelAction.dispose()
      wordNavActions.forEach((a) => a.dispose())
      nudgeActions.forEach((a) => a.dispose())
      editor.dispose()
      model.dispose()
      editorRef.current = null
    }
    // Mount-only: `value`/`language`/`onOpenLink`/`onVisibleLineChange`/`onScrollNudge` are read fresh inside
    // the callbacks above (via refs or the editor's own live state) rather than re-running this whole effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // External `value` changes (a file re-read, undo/redo from outside) — never fight an in-progress edit the
  // model already has, mirroring the other editors' own "already current, do nothing" check.
  useEffect(() => {
    const editor = editorRef.current
    const model = editor?.getModel()
    if (model && model.getValue() !== value) model.setValue(value)
  }, [value])

  useEffect(() => {
    const model = editorRef.current?.getModel()
    if (model) monaco.editor.setModelLanguage(model, monacoLanguageId(effectiveLanguage, settings?.highlightDisabled ?? false))
  }, [effectiveLanguage, settings?.highlightDisabled])

  useEffect(() => {
    const tab = effectiveTabSettings(effectiveLanguage, settings?.tabInsertsSpaces ?? true, settings?.tabSpaceCount ?? 2)
    editorRef.current?.updateOptions({
      readOnly,
      wordWrap: settings?.wrapLines === false ? 'off' : 'on',
      lineNumbers: settings?.lineNumbers === false ? 'off' : 'on',
      renderWhitespace: settings?.showWhitespace ? 'all' : 'none',
      insertSpaces: tab.insertSpaces,
      tabSize: tab.size,
    })
    // Tab size and spaces are the model's own options too; set them there so nothing guessed earlier wins.
    editorRef.current?.getModel()?.updateOptions({ insertSpaces: tab.insertSpaces, tabSize: tab.size, indentSize: tab.size })
  }, [readOnly, settings?.wrapLines, settings?.lineNumbers, settings?.showWhitespace, settings?.tabInsertsSpaces, settings?.tabSpaceCount, effectiveLanguage])

  /** Writes the "Edit or insert a link" popup's result back — the Monaco equivalent of `TextFieldMenu.tsx`'s own
   * `submitLink`/`replaceSelection`: the hit's own character offsets are converted to a `Range` only here (the
   * model may have changed shape since the popup opened, but the offsets it captured are still the ones that
   * mattered at click time — the same assumption `replaceSelection`'s own caller already makes), the edit goes
   * through `executeEdits` so it's a real step of Monaco's own undo stack, and the caret lands right after the
   * written link, matching where typing it by hand would have left it. */
  function submitLink(text: string, address: string) {
    const edit = linkEdit
    setLinkEdit(null)
    const editor = editorRef.current
    const model = editor?.getModel()
    if (!edit || !editor || !model) return
    const startPos = model.getPositionAt(edit.range.start)
    const endPos = model.getPositionAt(edit.range.end)
    const newText = `${edit.image ? '!' : ''}[${text}](${address})`
    editor.executeEdits('csdrive.editOrInsertLink', [{ range: new monaco.Range(startPos.lineNumber, startPos.column, endPos.lineNumber, endPos.column), text: newText }])
    editor.focus()
    editor.setPosition(model.getPositionAt(edit.range.start + newText.length))
  }

  useImperativeHandle(ref, () => ({
    insertAtCursor(text, caretOffset) {
      const editor = editorRef.current
      const model = editor?.getModel()
      const sel = editor?.getSelection()
      if (!editor || !model || !sel) return
      const start = model.getOffsetAt(sel.getStartPosition())
      editor.executeEdits('csdrive.insertAtCursor', [{ range: sel, text }])
      editor.focus()
      if (caretOffset !== undefined) editor.setPosition(model.getPositionAt(start + caretOffset))
    },
    focus() {
      editorRef.current?.focus()
    },
  }))

  // Same reasoning as `CodeEditor.tsx`'s own `quoteMenuItems` — see its doc comment: folded into whichever
  // `MoreMenuButton` this editor already shows, rather than two standalone toolbar buttons.
  const quoteMenuItems = effectiveLanguage === 'markdown'
    ? [
        { label: 'Increase the quote level', icon: Indent, onSelect: () => editorRef.current?.trigger('', 'csdrive.increaseQuoteLevel', null) },
        { label: 'Decrease the quote level', icon: Outdent, onSelect: () => editorRef.current?.trigger('', 'csdrive.decreaseQuoteLevel', null) },
      ]
    : []

  return (
    <div className="code-editor-wrap">
      {!readOnly && (
        <div className="code-editor-toolbar" data-secondary-actions>
          <IconButton icon={Undo2} label="Undo (Ctrl+Z)" disabled={!canUndo} onClick={() => editorRef.current?.trigger('', 'undo', null)} />
          <IconButton icon={Redo2} label="Redo (Ctrl+Y)" disabled={!canRedo} onClick={() => editorRef.current?.trigger('', 'redo', null)} />
          <IconButton
            icon={Clipboard}
            label="Copy the selection to the app’s clipboard"
            onClick={() => editorRef.current?.trigger('', 'csdrive.copyToAppClipboard', null)}
          />
          <IconButton
            icon={ClipboardPaste}
            label="Paste from the app’s clipboard"
            onClick={() => editorRef.current?.trigger('', 'csdrive.pasteFromAppClipboard', null)}
          />
          {notebookMenu ? (
            <MoreMenuButton
              label="More actions"
              items={[
                { label: 'Find (Ctrl+F)', icon: Search, onSelect: () => editorRef.current?.trigger('', 'actions.find', null) },
                ...quoteMenuItems,
                { label: 'Select paragraphs', icon: TextCursorInput, onSelect: () => editorRef.current?.trigger('', 'csdrive.selectParagraphs', null) },
                ...(onOpenLink
                  ? [
                      { label: 'Open link at the caret', icon: ExternalLink, onSelect: () => editorRef.current?.trigger('', 'csdrive.openLink', null) },
                      { label: 'Edit the link at the caret, or insert a new one', icon: Link2, onSelect: () => editorRef.current?.trigger('', 'csdrive.editOrInsertLink', null) },
                    ]
                  : []),
                { label: 'Create image from the clipboard…', icon: ImagePlus, onSelect: notebookMenu.onCreateImageFromClipboard },
                { label: 'Insert custom text at the caret…', icon: Braces, onSelect: notebookMenu.onInsertCustomText },
              ]}
            />
          ) : (
            <>
              <IconButton
                icon={TextCursorInput}
                label="Select paragraphs"
                onClick={() => editorRef.current?.trigger('', 'csdrive.selectParagraphs', null)}
              />
              {onOpenLink && (
                <IconButton icon={ExternalLink} label="Open link at the caret" onClick={() => editorRef.current?.trigger('', 'csdrive.openLink', null)} />
              )}
              {onOpenLink && (
                <IconButton icon={Link2} label="Edit the link at the caret, or insert a new one" onClick={() => editorRef.current?.trigger('', 'csdrive.editOrInsertLink', null)} />
              )}
              {quoteMenuItems.length > 0 && <MoreMenuButton label="More actions" items={quoteMenuItems} />}
            </>
          )}
          {extra}
          {findOpen && <span className="code-editor-menu-slot" data-text-menu-target />}
        </div>
      )}
      <div className="code-editor code-editor-monaco" data-text-menu-anchor>
        <div ref={hostRef} className="monaco-editor-host" />
        {linkEdit && (
          <MarkdownLinkModal
            heading={linkEdit.heading}
            initialText={linkEdit.text}
            initialAddress={linkEdit.address}
            onSubmit={submitLink}
            onCancel={() => setLinkEdit(null)}
            onOpenExternal={onOpenLink ? (address) => void onOpenLink({ kind: 'web', target: address, start: 0, end: 0 }) : undefined}
          />
        )}
        {scrollbarGhost && (
          <>
            <div
              className="monaco-scrollbar-ghost-track"
              style={{
                left: scrollbarGhost.trackRect.left,
                top: scrollbarGhost.trackRect.top,
                width: scrollbarGhost.trackRect.width,
                height: scrollbarGhost.trackRect.height,
                background: scrollbarGhost.trackBackground,
              }}
            />
            {scrollbarGhost.thumbRect && (
              <div
                className="monaco-scrollbar-ghost-thumb"
                style={{
                  left: scrollbarGhost.thumbRect.left,
                  top: scrollbarGhost.thumbRect.top,
                  width: scrollbarGhost.thumbRect.width,
                  height: scrollbarGhost.thumbRect.height,
                  background: scrollbarGhost.thumbBackground,
                  borderRadius: scrollbarGhost.thumbRadius,
                }}
              />
            )}
          </>
        )}
      </div>
    </div>
  )
})

export default MonacoCodeEditor
