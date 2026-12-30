//! Markdown files as web apps. A `.md` / `.markdown` file that is opened as a web app is not served as
//! it is (as an `.html` file is): the backend turns it into html first, and that html — a whole page —
//! is what the browser gets.
//!
//! - Markdown is html-compatible, so **raw html passes through untouched**: `<style>` and `<script>`
//!   tags in the file work (the page is under the same policy as every web app's, which allows inline
//!   scripts and styles and forbids `eval` and any network access).
//! - Relative links, images, `@import`s and `<script src>`s are ordinary requests for files relative to
//!   the page's own address, and are answered by the same protocol handler that answered for the page.
//! - The page **registers itself as a tab**, as a hand-written web app would: a small script at the end
//!   calls `init_window_tab`, applies the code snippets every web app gets, and labels the tab with the
//!   document's title and path. A tab switched to while the page is showing starts the page over.

use std::ops::Range;
use std::path::Path;

use pulldown_cmark::{html, Event, Options, Parser, Tag, TagEnd};

use crate::ayran_global;
use crate::ayran_tags;

/// Whether the file is one this module renders.
pub fn is_markdown(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("md") || e.eq_ignore_ascii_case("markdown"))
}

fn escape(text: &str) -> String {
    text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

const STYLE: &str = "
:root { color-scheme: light dark; }
/* CSS scroll anchoring (on by default) actively adjusts `scrollY` to compensate whenever content *above* the
   current scroll position changes height — which is exactly what the top bar's own collapse does, anywhere in
   the document, not only at the very bottom. That compensating adjustment is itself a genuine `scroll` event,
   which this page's own direction check would otherwise read as \"the person scrolled\" and answer by flipping
   the bar's own visibility again — collapsing it, which triggers another compensating adjustment, forever.
   Found live (reported directly: \"I see a flicker\") *after* the bottom-of-page clamp case below was already
   fixed and verified — a related but distinct mechanism: that fix only ever guarded the one specific case of
   being pinned at the document's own maximum scroll position, but scroll anchoring reacts to a height change
   *anywhere* the anchor node sits below, which is true for essentially any scroll position once the bar is
   off-screen above it. `overflow-anchor: none` is the standard, purpose-built way to opt a scroll container out
   of this behaviour entirely, removing the feedback loop at its source rather than trying to out-guess it. */
html, body { overflow-anchor: none; }
body { font: 16px/1.6 system-ui, -apple-system, 'Segoe UI', sans-serif; max-width: 60rem; margin: 0 auto; padding: 16px; }
h1, h2, h3, h4 { line-height: 1.25; }
pre { overflow: auto; padding: 12px; border-radius: 6px; background: color-mix(in srgb, currentColor 8%, transparent); }
code { font-family: ui-monospace, 'Cascadia Code', Consolas, monospace; font-size: 0.92em; }
:not(pre) > code { padding: 1px 5px; border-radius: 4px; background: color-mix(in srgb, currentColor 8%, transparent); }
table { border-collapse: collapse; }
th, td { border: 1px solid color-mix(in srgb, currentColor 25%, transparent); padding: 4px 10px; }
blockquote { margin-left: 0; padding-left: 14px; border-left: 4px solid color-mix(in srgb, currentColor 25%, transparent); opacity: 0.9; }
img { max-width: 100%; }
/* The page's own top bar (the bootstrap script below builds it) — Back/Refresh/Suspend/Close tab/Close window, the
   tab's own label/tags/root markup (`topBarHtml`, styled by the `csdrive-tb-*` code snippet applied alongside
   this), and its own hide button. Bleeds to the body's own edges with a negative margin, the same trick
   `App.css`'s `.help-header` uses, and collapses the identical way `.editor-top-bar-hidden`/`.help-header-hidden`
   do there: `max-height`/padding *and* `margin-bottom` together, so the space `.tab-panel`'s own flex `gap`
   would otherwise still reserve for it (CLAUDE.md's own 'Leftover space when hidden') has nothing to reserve
   here in the first place — a plain block-flow page, not a flex column — but cancelling the margin the same way
   keeps the two collapses visually identical and costs nothing. Two independent reasons to be hidden — closed by
   hand (persisted in this page's own `app_state`, see the bootstrap script below) or scrolled past (not
   persisted) — share the one collapsed look. */
#csdrive-top-bar {
  position: sticky;
  top: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  gap: 6px;
  margin: -16px -16px 16px;
  padding: 6px 16px;
  background: Canvas;
  border-bottom: 1px solid color-mix(in srgb, currentColor 20%, transparent);
  max-height: 60px;
  overflow: hidden;
  transition: max-height 0.25s ease, padding 0.25s ease, margin-bottom 0.25s ease, border-color 0.25s ease;
}
#csdrive-top-bar.csdrive-tb-persisted-hidden,
#csdrive-top-bar.csdrive-tb-scroll-hidden {
  max-height: 0;
  padding-top: 0;
  padding-bottom: 0;
  margin-bottom: -16px;
  border-bottom-color: transparent;
}
/* A reload that lands scrolled down starts with the bar already collapsed, with no slide (see the bootstrap). */
#csdrive-top-bar.csdrive-tb-no-anim { transition: none; }
#csdrive-top-bar button.icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 28px;
  height: 28px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: currentColor;
  cursor: pointer;
}
#csdrive-top-bar button.icon:hover { background: color-mix(in srgb, currentColor 10%, transparent); }
#csdrive-top-bar button.icon svg { width: 16px; height: 16px; }
#csdrive-tb-info { flex: 1; min-width: 0; overflow: hidden; }
/* A CSS/JavaScript/JSON fenced code block's own colours (the script below, CODE_HIGHLIGHT_SCRIPT, applies the
   tok-* classes — the same names and the same light/dark hex values as the admin-app's own `--tok-*` in
   App.css, reused here rather than invented fresh, so a code block reads the same whether it's seen in the
   editor or in this rendered page). This page has no [data-theme] attribute to switch on (a web app's
   window doesn't inherit the admin-app's chosen theme — 'Appearance' in CLAUDE.md), so light/dark is purely
   the `prefers-color-scheme` media query, matching `color-scheme: light dark` above. */
:root {
  --tok-heading: #c2410c;
  --tok-list: #be185d;
  --tok-code: #b45309;
  --tok-url: #0e7490;
  --tok-attr: #b45309;
  --tok-string: #0f766e;
  --tok-entity: #7c3aed;
  --tok-quiet: #6b7280;
}
@media (prefers-color-scheme: dark) {
  :root {
    --tok-heading: #fdba74;
    --tok-list: #f9a8d4;
    --tok-code: #fbbf24;
    --tok-url: #67e8f9;
    --tok-attr: #fdba74;
    --tok-string: #5eead4;
    --tok-entity: #c4b5fd;
    --tok-quiet: #9ca3af;
  }
}
.tok-comment, .tok-punct { color: var(--tok-quiet); }
.tok-string { color: var(--tok-string); }
.tok-attr { color: var(--tok-attr); }
.tok-keyword { color: var(--tok-list); font-weight: 700; }
.tok-number { color: var(--tok-code); }
.tok-literal { color: var(--tok-entity); }
.tok-regex { color: var(--tok-string); }
.tok-function { color: var(--tok-heading); }
.tok-property { color: var(--tok-attr); }
.tok-selector { color: var(--tok-url); }
.tok-atrule { color: var(--tok-entity); }
.tok-tag { color: var(--tok-url); }
";

/// Colours a fenced CSS/JavaScript/JSON code block of the rendered page — reported live: "in the rendered
/// html no code block is highlighted at all" (the editor already highlights a markdown file's own fences in
/// exactly these languages, `lib/highlightCode.ts` — this was the one place that logic had never reached,
/// since `render_page` is pure `pulldown_cmark` conversion with no highlighting step of its own). **A plain,
/// dependency-free JS port of `highlightCss`/`highlightJavaScript`/`highlightJson`, not a second
/// implementation in Rust**: every regex and branch below is the same one `lib/highlightCode.ts` already
/// has, with only its TypeScript type annotations stripped — reusing the exact, already-tested logic rather
/// than risking a second, subtly different tokenizer that could highlight the same code differently in the
/// editor and in this page. (HTML fences are deliberately not covered — `highlightHtml` is a much larger,
/// stateful tag/attribute scanner, and this page already shows a fenced ```html block as plain, readable
/// text, same as any other not-yet-covered language — not a regression, just not extended here.) Runs after
/// `DOMContentLoaded` (or at once if the document is already past that point — this script sits at the very
/// end of the body, so it usually is), independently of `BOOTSTRAP` below: it doesn't touch
/// `window.__TAURI__` and must still colour the page's code even where that isn't available.
const CODE_HIGHLIGHT_SCRIPT: &str = r#"
(function () {
  var ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;' }
  function esc(text) { return text.replace(/[&<>]/g, function (c) { return ESCAPES[c] }) }
  function span(kind, text) { return text === '' ? '' : '<span class="tok-' + kind + '">' + esc(text) + '</span>' }

  var KEYWORDS = {}
  'as async await break case catch class const continue debugger default delete do else enum export extends finally for from function get if implements import in instanceof interface let new of package private protected public return set static super switch this throw try typeof var void while with yield'
    .split(' ').forEach(function (k) { KEYWORDS[k] = true })
  var LITERALS = { 'true': true, 'false': true, 'null': true, 'undefined': true, 'NaN': true, 'Infinity': true }

  var LINE_COMMENT = /\/\/[^\n]*/y
  var BLOCK_COMMENT = /\/\*[\s\S]*?(?:\*\/|$)/y
  var SINGLE_STRING = /'(?:\\[\s\S]|[^'\\\n])*'?/y
  var DOUBLE_STRING = /"(?:\\[\s\S]|[^"\\\n])*"?/y
  var TEMPLATE = /`(?:\\[\s\S]|[^`\\])*`?/y
  var REGEX_LITERAL = /\/(?![*/])(?:\\.|[^/\\\n[]|\[(?:\\.|[^\]\\\n])*\])+\/[a-z]*/y
  var NUMBER = /0[xX][\da-fA-F_]+n?|0[bB][01_]+n?|0[oO][0-7_]+n?|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d+)?n?/y
  var IDENTIFIER = /[A-Za-z_$ -￿][\w$ -￿]*/y

  function matchAt(pattern, text, at) {
    pattern.lastIndex = at
    var m = pattern.exec(text)
    return m && m[0] !== '' ? m[0] : null
  }

  function highlightJavaScript(text) {
    var out = '', i = 0, plain = '', valueBefore = false
    function flush() { if (plain !== '') out += esc(plain); plain = '' }
    function emit(kind, token) { flush(); out += span(kind, token); i += token.length }
    while (i < text.length) {
      var ch = text[i]
      if (/\s/.test(ch)) { plain += ch; i++; continue }
      var token
      if (ch === '/' && (token = matchAt(LINE_COMMENT, text, i))) emit('comment', token)
      else if (ch === '/' && (token = matchAt(BLOCK_COMMENT, text, i))) emit('comment', token)
      else if (ch === "'" && (token = matchAt(SINGLE_STRING, text, i))) { emit('string', token); valueBefore = true }
      else if (ch === '"' && (token = matchAt(DOUBLE_STRING, text, i))) { emit('string', token); valueBefore = true }
      else if (ch === '`' && (token = matchAt(TEMPLATE, text, i))) { emit('string', token); valueBefore = true }
      else if (ch === '/' && !valueBefore && (token = matchAt(REGEX_LITERAL, text, i))) { emit('regex', token); valueBefore = true }
      else if ((/\d/.test(ch) || (ch === '.' && /\d/.test(text[i + 1] || ''))) && (token = matchAt(NUMBER, text, i))) { emit('number', token); valueBefore = true }
      else if ((token = matchAt(IDENTIFIER, text, i))) {
        var next = /^\s*\(/.test(text.slice(i + token.length, i + token.length + 40))
        if (KEYWORDS[token]) { emit('keyword', token); valueBefore = (token === 'this' || token === 'super') }
        else if (LITERALS[token]) { emit('literal', token); valueBefore = true }
        else {
          if (next) emit('function', token)
          else { plain += token; i += token.length }
          valueBefore = true
        }
      } else {
        plain += ch; i++
        valueBefore = (ch === ')' || ch === ']' || ch === '}')
      }
    }
    flush()
    return out
  }

  var CSS_COMMENT = /\/\*[\s\S]*?(?:\*\/|$)/y
  var CSS_STRING = /"(?:\\[\s\S]|[^"\\\n])*"?|'(?:\\[\s\S]|[^'\\\n])*'?/y

  function statementEnd(text, from) {
    var depth = 0
    for (var i = from; i < text.length; i++) {
      var ch = text[i]
      if (ch === '"' || ch === "'") {
        var s = matchAt(CSS_STRING, text, i)
        if (s) i += s.length - 1
      } else if (ch === '/' && text[i + 1] === '*') {
        var c = matchAt(CSS_COMMENT, text, i)
        if (c) i += c.length - 1
      } else if (ch === '(' || ch === '[') depth++
      else if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1)
      else if (depth === 0 && (ch === '{' || ch === ';' || ch === '}')) return { at: i, opens: ch === '{' }
    }
    return { at: text.length, opens: false }
  }

  function cssSelector(segment) {
    var out = '', i = 0, plain = ''
    function flush() { if (plain !== '') out += esc(plain); plain = '' }
    while (i < segment.length) {
      var rest = segment.slice(i)
      var m
      if ((m = /^\/\*[\s\S]*?(?:\*\/|$)/.exec(rest))) { flush(); out += span('comment', m[0]) }
      else if ((m = /^@[\w-]+/.exec(rest))) { flush(); out += span('atrule', m[0]) }
      else if ((m = /^"(?:\\[\s\S]|[^"\\\n])*"?|^'(?:\\[\s\S]|[^'\\\n])*'?/.exec(rest))) { flush(); out += span('string', m[0]) }
      else if ((m = /^[.#][\w-]+/.exec(rest))) { flush(); out += span('selector', m[0]) }
      else if ((m = /^::?[\w-]+/.exec(rest))) { flush(); out += span('atrule', m[0]) }
      else if ((m = /^\[[^\]\n]*\]?/.exec(rest))) { flush(); out += span('attr', m[0]) }
      else if ((m = /^[A-Za-z][\w-]*/.exec(rest))) { flush(); out += span('tag', m[0]) }
      else { plain += rest[0]; i++; continue }
      i += m[0].length
    }
    flush()
    return out
  }

  function cssValue(segment) {
    var out = '', i = 0, plain = ''
    function flush() { if (plain !== '') out += esc(plain); plain = '' }
    while (i < segment.length) {
      var rest = segment.slice(i)
      var m
      if ((m = /^\/\*[\s\S]*?(?:\*\/|$)/.exec(rest))) { flush(); out += span('comment', m[0]) }
      else if ((m = /^"(?:\\[\s\S]|[^"\\\n])*"?|^'(?:\\[\s\S]|[^'\\\n])*'?/.exec(rest))) { flush(); out += span('string', m[0]) }
      else if ((m = /^#[\da-fA-F]{3,8}\b/.exec(rest))) { flush(); out += span('number', m[0]) }
      else if ((m = /^!\s*important\b/i.exec(rest))) { flush(); out += span('keyword', m[0]) }
      else if ((m = /^[A-Za-z_-][\w-]*(?=\()/.exec(rest))) { flush(); out += span('function', m[0]) }
      else if ((m = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?(?:%|[a-zA-Z]+)?/.exec(rest))) { flush(); out += span('number', m[0]) }
      else if ((m = /^[A-Za-z_-][\w-]*/.exec(rest))) { plain += m[0] }
      else { plain += rest[0]; i++; continue }
      if (m) i += m[0].length
    }
    flush()
    return out
  }

  function highlightCss(text) {
    var out = '', i = 0
    while (i < text.length) {
      var gap = /^[\s}]+/.exec(text.slice(i))
      if (gap) { out += esc(gap[0]); i += gap[0].length; continue }
      var comment = /^\/\*[\s\S]*?(?:\*\/|$)/.exec(text.slice(i))
      if (comment) { out += span('comment', comment[0]); i += comment[0].length; continue }
      var end = statementEnd(text, i)
      var segment = text.slice(i, end.at)
      if (end.opens) { out += cssSelector(segment) + '{'; i = end.at + 1; continue }
      var property = /^(\s*)(--?[A-Za-z_][\w-]*|[A-Za-z_][\w-]*)(\s*:)([\s\S]*)$/.exec(segment)
      if (property && !segment.trimStart().startsWith('@')) {
        out += esc(property[1]) + span('property', property[2]) + esc(property[3]) + cssValue(property[4])
      } else if (segment.trimStart().startsWith('@')) {
        out += cssSelector(segment)
      } else {
        out += esc(segment)
      }
      if (end.at < text.length) out += text[end.at] === ';' ? ';' : ''
      i = end.at + (text[end.at] === ';' ? 1 : 0)
      if (text[end.at] === '}' || end.at >= text.length) i = end.at
    }
    return out
  }

  var JSON_STRING = /"(?:\\[\s\S]|[^"\\\n])*"?/y
  var JSON_NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y
  var JSON_LITERAL = /true|false|null/y

  function highlightJson(text) {
    var out = '', i = 0, plain = ''
    function flush() { if (plain !== '') out += esc(plain); plain = '' }
    while (i < text.length) {
      var ch = text[i]
      var token
      if (ch === '"' && (token = matchAt(JSON_STRING, text, i))) {
        flush()
        var after = text.slice(i + token.length).match(/^\s*:/)
        out += span(after ? 'attr' : 'string', token)
        i += token.length
      } else if ((/\d/.test(ch) || (ch === '-' && /\d/.test(text[i + 1] || ''))) && (token = matchAt(JSON_NUMBER, text, i))) {
        flush(); out += span('number', token); i += token.length
      } else if (/[A-Za-z]/.test(ch) && (token = matchAt(JSON_LITERAL, text, i))) {
        flush(); out += span('literal', token); i += token.length
      } else if (ch === '{' || ch === '}' || ch === '[' || ch === ']' || ch === ':' || ch === ',') {
        flush(); out += span('punct', ch); i++
      } else { plain += ch; i++ }
    }
    flush()
    return out
  }

  function highlighterFor(lang) {
    if (lang === 'css') return highlightCss
    if (lang === 'js' || lang === 'javascript' || lang === 'jsx' || lang === 'mjs') return highlightJavaScript
    if (lang === 'json' || lang === 'jsonc' || lang === 'json5') return highlightJson
    return null
  }

  function run() {
    var blocks = document.querySelectorAll('pre > code[class*="language-"]')
    for (var i = 0; i < blocks.length; i++) {
      var code = blocks[i]
      var m = /language-([\w-]+)/.exec(code.className)
      var fn = highlighterFor(m ? m[1] : '')
      if (!fn) continue
      code.innerHTML = fn(code.textContent)
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run)
  else run()
})()
"#;

/// Registers the page as a tab (see the module docs). Plain script, no dependencies: it runs where only
/// `window.__TAURI__` exists.
///
/// **Keeps the scroll pinned to the bottom across a reload, if it was there before one** — the note
/// editor's own auto-sync (`notify_file_saved`) reloads this exact page every time the note is saved, and
/// a plain `location.reload()` only restores the *same pixel offset*, not "the bottom": if the edit made
/// the document taller (the usual case — text was appended), that offset is no longer the bottom, so the
/// page looks like it "lost" the scroll on every sync. `sessionStorage` survives a `location.reload()` of
/// the same document (cleared only when the window itself closes) and is exactly this page's own lifetime
/// otherwise (its address never changes — a page can't navigate itself), so it is a page's own place to
/// remember this. Applies to *every* reload of this page (a sync, a tab switch back to it, a manual
/// reload) — there is no meaningful difference in why the content changed, only whether the person was
/// reading the end of it.
///
/// **Optionally, the same for a *partial* scroll** (asked for directly: "right now it is only preserved
/// when its at its bottom... we should have a way to (optionally) enable scroll preservation when the page
/// is partially scrolled"), behind Notes' own "Preserve the scroll position..." checkbox — off by default,
/// since always doing it would mean every reload lands at roughly the same *spot in the layout* rather than
/// the top, which isn't what anyone asked for as the default. The *proportion* scrolled (`scrollPercent`),
/// not the raw pixel offset, is what's kept — a raw `scrollY` would point at the wrong place the instant an
/// ordinary edit (text appended, the usual case) changes the document's own height, the same reason the
/// at-the-bottom case already works this way. At-the-bottom still wins outright when both could apply
/// (checked first, unconditionally, never gated on the setting — the ask was for an addition, not a change
/// to what's already correct). **The setting itself lives in `global_settings`, not this window's own app
/// state**: this page's app id is never `system:notes` (CLAUDE.md's "App state storage" — a window only
/// ever reaches its *own* namespace), so a plain `get_app_state` call here would read nothing meaningful;
/// `get_global_setting` is granted to every window for exactly this kind of case, the same way `appearance.*`
/// already is. Read once per restore, not cached — the one extra round trip this costs only happens when
/// there's actually something non-trivial to restore (a partial scroll, with the at-the-bottom case already
/// handled without it), and reading fresh means toggling the setting takes effect on the very next reload.
///
/// **Three more events, all from the note editor's own window** (`notes_pages.rs`'s `sync_scroll_to_line`/
/// `sync_scroll_nudge`/`sync_refresh_without_scroll`; see CLAUDE.md's "Editor ↔ syncing web app: scroll and
/// refresh options"), sent only to the tab that follows the editor (`tabs.syncs`), same as a save's own reload:
/// - `sync-scroll-to-line` `{ line }` — mirror-scroll (off by default): scrolls to the nearest block whose own
///   `data-line` (below) is at or before `line`, the editor's own topmost visible *source* line.
/// - `sync-scroll-nudge` `"up" | "down" | "pageUp" | "pageDown"` — a step of the editor's own Ctrl+Alt+arrow/
///   PageUp/PageDown, independent of mirror-scroll.
/// - `sync-refresh-no-scroll` — the editor's own "Refresh the web app" button: a deliberate reload that does
///   **not** try to keep or restore the scroll position (unlike the automatic reload on save, above) — a
///   `NO_SCROLL_KEY` flag, checked first and cleared, skips `restoreScrollIfWasAtBottom` for that one load.
///   **On its own this isn't enough**: the webview's own history has its own, separate idea of restoring the
///   previous scroll position across a same-document reload, which runs *outside* this script entirely and
///   fought this flag's own decision (found live: a refresh landed right back where the page was before it, the
///   `NO_SCROLL_KEY` check notwithstanding) — `history.scrollRestoration = 'manual'` (set once, unconditionally,
///   near the top of this script) hands that decision to this script alone on every load, so a fresh load starts
///   at the very top unless `restoreScrollIfWasAtBottom` puts it at the bottom instead.
///
/// **The page draws its own top bar** (asked for directly: "note as a web-app should also have an auto-hiding
/// header" — the note editor's own `.editor-top-bar`, Notes' `.notes-top-bar` and the Help tab's `.help-header`
/// all already do, but a note opened *as a web app* is a genuinely different page, outside Notes' own React
/// tree entirely, with none of that for free). It's the same four actions `csdrive-webhost-userapps/
/// example-toolbar/index.html` demonstrates as the reference shape for "a user app adding its own header of
/// this kind" (CLAUDE.md's "The top bar"): Back (`window_go_back`), Suspend this window, Close this tab, Close
/// this window — **plus a fifth, `csdrive-tb-refresh`, this page's own** (asked for directly: "for the note as a
/// web app's top header add a refresh button" — a plain `location.reload()`, the same "start over" every
/// other *Reload* button in this app already means, CLAUDE.md's "Reload" — not part of `example-toolbar`'s own
/// four-button reference shape, since a static sample page has nothing dynamic worth refreshing the way a note
/// synced from its editor does) — plus its own × and the tab's `topBarHtml` (its label/tags/root markup,
/// already styled for free by the `csdrive-tb-*` code snippet this page already applies via
/// `apply(tab.codeSnippets)`). It starts shown
/// **starts shown**, not hidden — asked for directly, after live testing showed it starting hidden like every
/// other page's top bar does: that default reads as a deliberate "ask for it the first time you'd want it"
/// choice, sensible for a bar someone can always summon again (a chord, the admin's "Show the top bar") — but
/// backwards for a page whose whole point is *auto*-hiding, where the person expects to *see* it first and have
/// it hide as they scroll. Tracked in this page's own `app_state` (`HIDDEN_KEY`, below), not the shared
/// `tabs.top_bar_hidden` every other page's bar follows (that column already means "follow the global
/// `topBar.autohide` default" for those pages — the two defaults can't both live there), so this is purely
/// additive: no existing page's behaviour changes, and nothing here is a persisted choice until the person
/// actually closes or re-shows it once. `show-top-bar` (the admin's own "Show the top bar") still reveals it,
/// exactly as for every other page's bar.
///
/// **On top of that, scroll-driven collapse** — what "auto-hiding" actually asked for, since a *persisted*
/// show/hide alone only reacts to an explicit close, never to scrolling. A second, independent flag
/// (`scrollHidden`, never persisted) layers on top of the persisted one the same way `NotesTopBar.tsx`'s own
/// `shown`/`scrollHidden` do: the bar exists at all only while the persisted choice says so, and *within* that,
/// scrolling can collapse and restore it on its own. Ported from `lib/scrollAutohide.ts`'s `useScrollAutohide`
/// to plain JS, simpler here since this page has exactly one scrollable area (the whole document) rather than
/// several independently-scrolling regions in a React tree.
///
/// **Two distinct feedback-loop mechanisms were found live, not one** (CLAUDE.md's "Top bar autohide and
/// nested scrollable content" already covers the first for the React-tree pages; a second, more general one
/// surfaced here specifically because this page's whole body is one scroll container, not several narrower
/// ones). Both start the same way: the bar's own collapse shortens the page, since it sits in ordinary block
/// flow above the content, not inside a positioned overlay.
/// 1. **Pinned at the very bottom**: if `scrollY` was already at the document's own maximum, shortening the
///    page lowers that maximum below the current position, and the browser clamps `scrollY` down to fit — a
///    genuine `scroll` event, read as "scrolled up," that would otherwise show the bar again (shortening the
///    page back, clamping again, repeating). Guarded the same way `useScrollAutohide` is: a negative delta is
///    ignored specifically while the page is still pinned at its own maximum scroll position.
/// 2. **CSS scroll anchoring, found live afterward** ("I see a flicker," reported while watching the fix for
///    (1) above work correctly at the bottom edge): on by default, it actively adjusts `scrollY` to keep the
///    same content visually in place whenever something *above* the viewport changes height — which the bar's
///    own collapse does from essentially *any* scroll position once the bar has scrolled out of view, not just
///    the bottom edge. That compensating adjustment is, again, a genuine `scroll` event this page's own
///    direction check would otherwise act on, reopening the same loop at any scroll position rather than only
///    the one (1) already covers. `overflow-anchor: none` (`STYLE`, above) opts the page out of scroll
///    anchoring entirely — the standard, purpose-built way to do this — removing the loop at its source rather
///    than trying to out-guess every position it could occur at.
const BOOTSTRAP: &str = "
(function () {
  var t = window.__TAURI__
  if (!t) return
/*CSDRIVE_TOP_BAR_KEYS*/
  var SCROLL_KEY = 'csdrive-md-at-bottom'
  var PERCENT_KEY = 'csdrive-md-scroll-pct'
  var NO_SCROLL_KEY = 'csdrive-md-no-scroll'
  // Notes' own setting (global_settings, not this window's app state — this page's own app id isn't
  // `system:notes`, so `get_app_state` would read the wrong, unrelated namespace; see this function's own
  // doc comment and `get_global_setting`'s, which every window, this one included, is granted to call).
  var PRESERVE_PARTIAL_SETTING = 'notes.webAppPreservePartialScroll'
  // The webview's own history has its own idea of restoring the previous scroll position across a reload,
  // entirely outside this script — 'manual' hands that decision to this script alone on every load instead.
  try { history.scrollRestoration = 'manual' } catch (e) {}
  function atBottom() {
    return document.documentElement.scrollHeight - window.scrollY - window.innerHeight < 4
  }
  function scrollPercent() {
    var max = document.documentElement.scrollHeight - window.innerHeight
    return max > 0 ? window.scrollY / max : 0
  }
  function restoreScrollIfWasAtBottom() {
    try {
      if (sessionStorage.getItem(NO_SCROLL_KEY) === '1') { sessionStorage.removeItem(NO_SCROLL_KEY); return }
      if (sessionStorage.getItem(SCROLL_KEY) === '1') { window.scrollTo(0, document.documentElement.scrollHeight); return }
      // Not at the bottom: restore the *proportion* scrolled, not the raw pixel offset (which the usual edit
      // — appending text — would leave pointing at the wrong place the moment the document's height changes)
      // — but only if the person turned this on (Notes settings' own checkbox); the setting lives server-side
      // of this page, so it's asked for, not assumed, each time there's something to restore.
      var pct = sessionStorage.getItem(PERCENT_KEY)
      if (pct === null) return
      t.core.invoke('get_global_setting', { key: PRESERVE_PARTIAL_SETTING }).then(function (enabled) {
        if (enabled !== '1') return
        var max = document.documentElement.scrollHeight - window.innerHeight
        if (max > 0) window.scrollTo(0, parseFloat(pct) * max)
      }).catch(function () {})
    } catch (e) {}
  }
  window.addEventListener('beforeunload', function () {
    try {
      sessionStorage.setItem(SCROLL_KEY, atBottom() ? '1' : '0')
      sessionStorage.setItem(PERCENT_KEY, String(scrollPercent()))
    } catch (e) {}
  })
  // Right away (the content is already laid out — this script runs at the end of the body), and again once
  // every resource (an image, say) has finished loading and may have changed the page's height.
  restoreScrollIfWasAtBottom()
  window.addEventListener('load', restoreScrollIfWasAtBottom)
  function apply(snippets) {
    ;(snippets || []).forEach(function (s) {
      var el = document.createElement(s.type === 'css' ? 'style' : s.type === 'javascript' ? 'script' : 'div')
      if (s.type === 'css' || s.type === 'javascript') { el.textContent = s.code; document.head.appendChild(el) }
      else { el.innerHTML = s.code; document.body.appendChild(el) }
    })
  }
  // Fired once this page has bound to its tab — init_window_tab's own answer, again. Not a real backend
  // event (see CLAUDE.md's \"A page-local ... onTabInitialized\" / `secondaryWindows.ts`): the payload is
  // always exactly what init_window_tab already returned to this very script, so there's nothing for the
  // backend to push a second time. Exposed as `window.ayran.events.onTabInitialized`, not a bare `window`
  // leaf member — this bootstrap's one and only global is the `ayran` namespace object itself, so a future
  // addition here (or anywhere else this app injects a global) has a home that isn't the top-level `window`
  // object, where unrelated page/snippet code could just as easily clobber a bare name. Reached this way
  // specifically so a *code snippet*, injected moments later by `apply()` above as a real <script> tag in
  // this same document, can reach it: a snippet's own script runs synchronously the instant it's appended,
  // strictly after the tab is already known (apply() is only ever called once init_window_tab has resolved),
  // so calling this from a snippet's own top-level code always gets the cached data immediately — there is
  // no \"early\" case on this particular page, only \"already known\", but the same call works
  // unconditionally either way.
  var lastTabInit = null
  var tabInitListeners = []
  window.ayran = window.ayran || {}
  window.ayran.events = window.ayran.events || {}
  window.ayran.events.onTabInitialized = function (handler) {
    tabInitListeners.push(handler)
    if (lastTabInit) handler(lastTabInit)
  }
  var win = t.webviewWindow.getCurrentWebviewWindow()
  win.listen('tab-navigate', function () { location.reload() })
  // The app's theme, as CSS variables on the root element — the same names the admin-app and Notes are styled with
  // (`--bg`, `--fg`, `--muted`, `--border`, `--accent`, `--accent-fg`, `--accent-text`, `--panel-bg`, `--row-hover`).
  // Nothing on this page uses them by default; a note's own CSS can (`background: var(--bg)`). Kept live: a theme
  // chosen anywhere, the rotation, and the device switching between light and dark.
  var appearance = null
  var darkQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null
  function applyTheme() {
    if (!appearance || !appearance.colors) return
    var dark = appearance.dark === true || (appearance.dark !== false && !!(darkQuery && darkQuery.matches))
    var c = dark ? appearance.colors.dark : appearance.colors.light
    var vars = { 'bg': c.bg, 'fg': c.fg, 'muted': c.muted, 'border': c.border, 'accent': c.accent, 'accent-fg': c.accentFg, 'accent-text': c.accentText, 'panel-bg': c.panel, 'row-hover': c.hover }
    var root = document.documentElement
    for (var k in vars) root.style.setProperty('--' + k, vars[k])
    root.setAttribute('data-theme-mode', dark ? 'dark' : 'light')
  }
  t.core.invoke('get_appearance').then(function (a) { appearance = a; applyTheme() }).catch(function () {})
  win.listen('appearance-changed', function (event) { appearance = event.payload; applyTheme() })
  if (darkQuery && darkQuery.addEventListener) darkQuery.addEventListener('change', applyTheme)
  win.listen('sync-scroll-to-line', function (event) {
    var line = event.payload && event.payload.line
    if (typeof line !== 'number') return
    var nodes = document.querySelectorAll('[data-line]')
    var best = null, bestLine = -1
    for (var i = 0; i < nodes.length; i++) {
      var n = parseInt(nodes[i].getAttribute('data-line'), 10)
      if (n <= line && n > bestLine) { best = nodes[i]; bestLine = n }
    }
    if (best) window.scrollTo(0, best.offsetTop)
  })
  win.listen('sync-scroll-nudge', function (event) {
    var dir = event.payload
    var page = window.innerHeight * 0.9
    if (dir === 'up') window.scrollBy(0, -60)
    else if (dir === 'down') window.scrollBy(0, 60)
    else if (dir === 'pageUp') window.scrollBy(0, -page)
    else if (dir === 'pageDown') window.scrollBy(0, page)
  })
  win.listen('sync-refresh-no-scroll', function () {
    try { sessionStorage.setItem(NO_SCROLL_KEY, '1') } catch (e) {}
    location.reload()
  })

  // --- The page's own top bar: Back / Suspend / Close tab / Close window, the tab's own label/tags/root
  // markup, and scroll-driven auto-hide layered on the same persisted shown/hidden state every other page's
  // top bar already follows. See this module's own doc comment above for the full story.
  var bar = document.createElement('div')
  bar.id = 'csdrive-top-bar'
  bar.innerHTML =
    '<button type=\"button\" class=\"icon\" id=\"csdrive-tb-back\" title=\"Go back one step\">' +
    '<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"m12 19-7-7 7-7\"/><path d=\"M19 12H5\"/></svg></button>' +
    '<button type=\"button\" class=\"icon\" id=\"csdrive-tb-refresh\" title=\"Refresh this page\">' +
    '<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8\"/><path d=\"M21 3v5h-5\"/><path d=\"M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16\"/><path d=\"M8 16H3v5\"/></svg></button>' +
    '<button type=\"button\" class=\"icon\" id=\"csdrive-tb-suspend\" title=\"Suspend this window — closes it, keeps its entry (Ctrl+K, Q)\">' +
    '<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect x=\"14\" y=\"4\" width=\"4\" height=\"16\" rx=\"1\"/><rect x=\"6\" y=\"4\" width=\"4\" height=\"16\" rx=\"1\"/></svg></button>' +
    '<button type=\"button\" class=\"icon\" id=\"csdrive-tb-close-tab\" title=\"Close this tab\">' +
    '<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"m15 9-6 6\"/><path d=\"m9 9 6 6\"/></svg></button>' +
    '<button type=\"button\" class=\"icon\" id=\"csdrive-tb-close-window\" title=\"Close this window — removes its entry (Ctrl+K, W)\">' +
    '<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect x=\"3\" y=\"3\" width=\"18\" height=\"18\" rx=\"2\"/><path d=\"m9 9 6 6\"/><path d=\"m15 9-6 6\"/></svg></button>' +
    '<span id=\"csdrive-tb-info\"></span>' +
    '<button type=\"button\" class=\"icon\" id=\"csdrive-tb-hide\" title=\"Hide this top bar (Ctrl+K, B)\">' +
    '<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M18 6 6 18\"/><path d=\"m6 6 12 12\"/></svg></button>'
  document.body.insertBefore(bar, document.body.firstChild)
  var barInfo = bar.querySelector('#csdrive-tb-info')
  var tabGuid = null
  var HIDDEN_KEY = 'csdrive-top-bar-hidden'
  // Two independent reasons the bar might be collapsed — a persisted close and a transient scroll collapse
  // (never persisted, reset the moment the bar is shown again any way) — combined into the two classes the CSS
  // above already keys its own collapse on. **Starts shown, not hidden**: every other page's top bar defaults
  // to \"hidden until asked for\" (`tabs.top_bar_hidden`, following the global `topBar.autohide` setting — see
  // CLAUDE.md's \"The top bar\"), which reads as a deliberate, considered choice there — a bar you have to ask
  // for the first time you'd want it. Asked for directly: for a page whose whole point is *auto*-hiding, that
  // reads backwards — the person expects to *see* it, then have it hide as they scroll, not have to go looking
  // for it. The two defaults can't both live in `tabs.top_bar_hidden` (the same column already means \"follow
  // the shared default\" for every other page), so this page's own explicit choice — closed, or shown again —
  // is tracked separately, in its own `app_state` (keyed by this note's own file path, like any other web app's,
  // so it persists per note and never collides with another page's), defaulting to shown when never touched.
  var HIDE_AFTER_PX = 40, DIRECTION_THRESHOLD_PX = 4
  // Start the way the page was left, so a reload doesn't show the bar and then slide it away (the whole page
  // jumping down and back up): scrolled past the top already (the restore above ran before the bar existed), or —
  // for a page that scrolls a box of its own rather than the window — collapsed when it unloaded. A page whose
  // own box is back at the top shows it again itself. `persistedHidden` starts as last seen here too, until the
  // stored choice arrives. Both without the slide, for the first frames only.
  var BAR_STATE_KEY = 'csdrive-md-bar-state'
  var lastBarState = null
  try { lastBarState = sessionStorage.getItem(BAR_STATE_KEY) } catch (e) {}
  var windowScrolls = document.documentElement.scrollHeight > window.innerHeight + 1
  var persistedHidden = lastBarState === 'closed'
  var scrollHidden = windowScrolls ? window.scrollY > HIDE_AFTER_PX : lastBarState === 'scrolled'
  window.addEventListener('beforeunload', function () {
    var state = persistedHidden ? 'closed' : bar.classList.contains('csdrive-tb-scroll-hidden') ? 'scrolled' : 'shown'
    try { sessionStorage.setItem(BAR_STATE_KEY, state) } catch (e) {}
  })
  function applyBarVisibility() {
    bar.classList.toggle('csdrive-tb-persisted-hidden', persistedHidden)
    bar.classList.toggle('csdrive-tb-scroll-hidden', !persistedHidden && scrollHidden)
  }
  bar.classList.add('csdrive-tb-no-anim')
  applyBarVisibility()
  requestAnimationFrame(function () { requestAnimationFrame(function () { bar.classList.remove('csdrive-tb-no-anim') }) })
  function persistChoice(hidden) {
    persistedHidden = hidden
    applyBarVisibility()
    try { t.core.invoke('set_app_state', { key: HIDDEN_KEY, value: hidden ? '1' : '0' }) } catch (e) {}
  }
  bar.querySelector('#csdrive-tb-back').addEventListener('click', function () {
    t.core.invoke('window_go_back').catch(function () {})
  })
  bar.querySelector('#csdrive-tb-refresh').addEventListener('click', function () {
    location.reload()
  })
  bar.querySelector('#csdrive-tb-suspend').addEventListener('click', function () {
    t.core.invoke('suspend_secondary_window', { guid: win.label }).catch(function () {})
  })
  bar.querySelector('#csdrive-tb-close-tab').addEventListener('click', function () {
    if (tabGuid) t.core.invoke('close_tab', { tabGuid: tabGuid }).catch(function () {})
  })
  bar.querySelector('#csdrive-tb-close-window').addEventListener('click', function () {
    t.core.invoke('close_secondary_window', { guid: win.label }).catch(function () {})
  })
  bar.querySelector('#csdrive-tb-hide').addEventListener('click', function () {
    persistChoice(true)
  })
  win.listen('show-top-bar', function () {
    scrollHidden = false
    persistChoice(false)
  })
  // Ctrl+K, B / Q / W — `hosted_top_bar::KEYS_SCRIPT`, spliced in at the top of this script by `render_page`.
  csdriveTopBarKeys({
    toggleAndFocus: function () {
      var collapsed = persistedHidden || scrollHidden
      if (!collapsed && bar.contains(document.activeElement)) {
        persistChoice(true)
        document.activeElement.blur()
        return
      }
      scrollHidden = false
      if (persistedHidden) persistChoice(false)
      else applyBarVisibility()
      bar.querySelector('button').focus()
    },
    suspend: function () { t.core.invoke('suspend_secondary_window', { guid: win.label }).catch(function () {}) },
    closeWindow: function () {
      csdriveConfirmCloseWindow().then(function (ok) {
        if (ok) t.core.invoke('close_secondary_window', { guid: win.label }).catch(function () {})
      })
    },
  })
  // Scroll-driven collapse — `lib/scrollAutohide.ts`'s `useScrollAutohide` ported to plain JS for this page's
  // one scrollable area (the whole document). `pinnedAtBottom` is the fix for \"the shake\" (this module's own
  // doc comment): a negative delta that still leaves the page at its own maximum scroll position is the
  // browser's own clamp reacting to the bar's *own* collapse shortening the page, not a real upward scroll, and
  // reading it as one would show the bar again, shrink the page back, and repeat.
  var lastScrollY = window.scrollY
  window.addEventListener('scroll', function () {
    // A window that doesn't scroll (its page scrolls a box of its own) has nothing to drive the bar: the event is
    // only the window clamping back to the top.
    if (document.documentElement.scrollHeight <= window.innerHeight + 1) { lastScrollY = window.scrollY; return }
    var y = window.scrollY
    var delta = y - lastScrollY
    var pinnedAtBottom = y + window.innerHeight >= document.documentElement.scrollHeight - 2
    if (y <= HIDE_AFTER_PX) scrollHidden = false
    else if (delta > DIRECTION_THRESHOLD_PX) scrollHidden = true
    else if (delta < -DIRECTION_THRESHOLD_PX && !pinnedAtBottom) scrollHidden = false
    lastScrollY = y
    applyBarVisibility()
  }, { passive: true })

  t.core.invoke('init_window_tab', { appVersion: 1, url: location.href, resourceType: null }).then(function (tab) {
    tabGuid = tab.tabGuid
    lastTabInit = tab
    tabInitListeners.forEach(function (cb) { cb(tab) })
    apply(tab.codeSnippets)
    barInfo.innerHTML = tab.topBarHtml || ''
    return t.core.invoke('get_app_state', { key: HIDDEN_KEY })
  }).then(function (stored) {
    // Anything else (never touched, '0') defaults to shown — see above. Only the closed state is applied here:
    // the scroll collapse is already right (and a page scrolling a box of its own may have set it itself).
    var wasHidden = persistedHidden
    persistedHidden = stored === '1'
    if (persistedHidden !== wasHidden) applyBarVisibility()
    var label = { firstRow: [{ text: document.title, bold: true }], secondRow: [{ text: decodeURIComponent(location.pathname.replace(/^\\//, '')) }] }
    var resourceId = decodeURIComponent(location.pathname.replace(/^\\//, '')) + location.search
    return t.core.invoke('update_tab_resource', { tabGuid: tabGuid, tabText: label, resourceType: null, resourceId: resourceId })
  }).then(function (result) {
    // The label just set gives the tab its real title — `topBarHtml` recomputed from it replaces the
    // near-empty one `init_window_tab` answered with (nothing had been labelled yet at that point).
    if (result && typeof result.topBarHtml === 'string') barInfo.innerHTML = result.topBarHtml
  }).catch(function () {})
})()
";

/// Just the markdown converted to HTML — no page wrapper, no title, no bootstrap script — for embedding a
/// document's content inside a page of ours (the Help tab's keyboard-shortcuts reference, `help_docs.rs`) rather
/// than serving it as a web app of its own.
pub fn render_fragment(source: &str) -> String {
    let options = Options::ENABLE_TABLES | Options::ENABLE_FOOTNOTES | Options::ENABLE_STRIKETHROUGH | Options::ENABLE_TASKLISTS;
    let mut body = String::new();
    html::push_html(&mut body, Parser::new_ext(source, options));
    body
}

/// Wraps each **top-level** block `render_page` renders in `<div data-line="N">…</div>`, `N` its first source
/// line (1-based) — what makes mirror-scroll possible (`sync-scroll-to-line`, above): the editor reports its
/// own topmost visible *source* line, and the web app scrolls to the nearest tagged block at or before it.
/// Reuses `pulldown_cmark`'s own byte-offset tracking (`into_offset_iter`) rather than re-parsing or scanning
/// the rendered HTML; a plain `<div>` around any top-level block (a heading, a paragraph, a list, a table, a
/// quote, a code block, a rule, a raw-html block) changes nothing about how it's laid out — `div` is the least
/// opinionated block element there is, and every CSS selector in `STYLE` above still matches its target as a
/// descendant. A block with no `Start`/`End` pair of its own (a thematic break, `Event::Rule`) is wrapped the
/// same way: opened and closed around that one event, rather than only around `Start`/`End` pairs.
///
/// **One exception: a top-level raw-html block that is *purely* one ayran tag (`ayran_tags`) is left
/// unwrapped.** `ayran_tags::apply` (run afterward, over this function's whole output) matches two ayran
/// tags by being *direct siblings* in the rendered markup — but every top-level block, HTML blocks
/// included, otherwise gets its own individual `data-line` div (verified live: a lone `<a-x .../>` written
/// as its own paragraph, between blank lines as `ayran_tags`' own module doc says it "most probably" would
/// be, is exactly such a top-level block), which would nest each tag of a pair inside a *different* div —
/// not siblings of each other at all, so nothing could ever match. Skipping the wrapper for just these
/// blocks (`Start`/`End` pair and all — an ayran tag, matched or not, has nothing of its own worth
/// scrolling to anyway) is what makes the two features compose correctly.
fn body_with_line_anchors<'a>(events: impl Iterator<Item = (Event<'a>, Range<usize>)>, source: &str, ayran: &ayran_tags::AyranConfig) -> String {
    let mut annotated: Vec<Event<'a>> = Vec::new();
    let mut depth: i32 = 0;
    let mut skipping_wrap = false;
    for (event, range) in events {
        let is_start = matches!(event, Event::Start(_));
        let is_end = matches!(event, Event::End(_));
        if depth == 0 && is_start && matches!(event, Event::Start(Tag::HtmlBlock)) && ayran.is_enabled() && ayran_tags::is_bare_tag(&source[range.clone()], ayran) {
            skipping_wrap = true;
        }
        if depth == 0 && !is_end && !skipping_wrap {
            let line = source[..range.start.min(source.len())].matches('\n').count() + 1;
            annotated.push(Event::Html(format!("<div data-line=\"{line}\">").into()));
        }
        if is_start {
            depth += 1;
        }
        annotated.push(event);
        if is_end {
            depth -= 1;
            if depth == 0 {
                if !skipping_wrap {
                    annotated.push(Event::Html("</div>\n".into()));
                }
                skipping_wrap = false;
            }
        } else if depth == 0 {
            if !skipping_wrap {
                annotated.push(Event::Html("</div>\n".into()));
            }
            skipping_wrap = false;
        }
    }
    let mut body = String::new();
    html::push_html(&mut body, annotated.into_iter());
    body
}

/// The whole html page for markdown `source` (a file called `file_name`). `ayran` is the ayran-tag
/// transform's current configuration (`ayran_tags::current()`, read once by the caller — see that
/// module's own doc for what it does); disabled (an empty `tag_name`) it costs nothing beyond the one
/// substring check `ayran_tags::apply` itself makes. `global_name` is the configured name of the one
/// JavaScript global the bootstrap script below creates (`ayran_global::current()`, default `"ayran"`) —
/// substituted into `BOOTSTRAP`'s own text only, never into the final page as a whole: `title`/`body` are
/// a person's own content and could perfectly well contain the literal word "ayran" with nothing to do
/// with this feature, which a blind replace over the whole page would silently corrupt (see
/// `ayran_global`'s own module doc for the full reasoning).
pub fn render_page(source: &str, file_name: &str, ayran: &ayran_tags::AyranConfig, global_name: &str) -> String {
    let options = Options::ENABLE_TABLES | Options::ENABLE_FOOTNOTES | Options::ENABLE_STRIKETHROUGH | Options::ENABLE_TASKLISTS;
    let events: Vec<(Event, Range<usize>)> = Parser::new_ext(source, options).into_offset_iter().collect();

    // The title is the first heading's text, else the file's name.
    let mut title = String::new();
    let mut in_heading = false;
    for (event, _) in &events {
        match event {
            Event::Start(Tag::Heading { .. }) if title.is_empty() => in_heading = true,
            Event::End(TagEnd::Heading(_)) if in_heading => break,
            Event::Text(text) | Event::Code(text) if in_heading => title.push_str(text),
            _ => {}
        }
    }
    let title = if title.trim().is_empty() { file_name.to_string() } else { title.trim().to_string() };

    let body = body_with_line_anchors(events.into_iter(), source, ayran);
    let body = ayran_tags::apply(&body, ayran);
    // Scoped to the bootstrap script's own fixed text — see this function's own doc for why the whole
    // assembled page (title/body, a person's own content) must never go through this replace.
    let bootstrap = BOOTSTRAP.replace(ayran_global::DEFAULT_NAME, global_name).replace("/*CSDRIVE_TOP_BAR_KEYS*/", crate::hosted_top_bar::KEYS_SCRIPT);
    format!(
        "<!doctype html>\n<html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\
         <title>{}</title><style>{STYLE}</style></head><body>\n{body}\n<script>{CODE_HIGHLIGHT_SCRIPT}</script>\n<script>{bootstrap}</script></body></html>",
        escape(&title)
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `render_page` with the ayran-tag transform at its ordinary default config (enabled, but a no-op for
    /// any of these fixtures — none of them mention `a-x`) — what every pre-existing test here uses, so a
    /// change to this module doesn't silently stop exercising the composition of the two features.
    fn render_page(source: &str, file_name: &str) -> String {
        super::render_page(source, file_name, &ayran_tags::AyranConfig::default(), ayran_global::DEFAULT_NAME)
    }

    #[test]
    fn markdown_files_are_recognised_by_extension() {
        assert!(is_markdown(Path::new("notes/a.md")));
        assert!(is_markdown(Path::new("A.MARKDOWN")));
        assert!(!is_markdown(Path::new("a.html")));
        assert!(!is_markdown(Path::new("md")));
    }

    #[test]
    fn a_page_has_the_first_headings_text_as_its_title_and_the_files_name_otherwise() {
        let page = render_page("intro\n\n# The *big* `plan`\n\ntext\n\n# Second\n", "plan.md");
        assert!(page.contains("<title>The big plan</title>"), "{page}");
        assert!(page.contains("<h1>The <em>big</em> <code>plan</code></h1>"));
        assert!(render_page("no heading here", "plain.md").contains("<title>plain.md</title>"));
        assert!(render_page("# <script>x</script> & \"q\"", "f.md").contains("&amp; &quot;q&quot;"), "a title is escaped");
    }

    #[test]
    fn markdown_becomes_html_and_raw_html_style_and_script_are_left_as_they_are() {
        let page = render_page(
            "| a | b |\n|---|---|\n| 1 | 2 |\n\n~~gone~~ and a [link](other.md) and ![pic](img/p.png)\n\n- [x] done\n\n<style>p { color: red }</style>\n\n<script>window.hello = 1</script>\n",
            "t.md",
        );
        assert!(page.contains("<table>") && page.contains("<del>gone</del>"));
        assert!(page.contains("<a href=\"other.md\">link</a>") && page.contains("src=\"img/p.png\""), "relative paths stay relative");
        assert!(page.contains("checked"), "task lists");
        assert!(page.contains("<style>p { color: red }</style>") && page.contains("<script>window.hello = 1</script>"), "{page}");
        assert!(page.contains("init_window_tab"), "the page registers itself as a tab");
        assert!(page.starts_with("<!doctype html>"));
    }

    /// Reported live: "in the rendered html no code block is highlighted at all" — `render_page` itself does
    /// no highlighting (that's pure `pulldown_cmark`), so this only checks that the page carries the script
    /// and the colour rules that highlight a fenced CSS/JS/JSON block once it loads in a real browser; the
    /// tokenizing itself (the ported `highlightCss`/`highlightJavaScript`/`highlightJson`) is the exact logic
    /// `lib/highlightCode.ts` already has its own tests for, and is verified live in CLAUDE.md.
    #[test]
    fn a_fenced_code_block_carries_the_highlighting_script_and_its_colours() {
        let page = render_page("```css\n.a { color: red; }\n```\n\n```js\nfunction f() {}\n```\n", "t.md");
        assert!(page.contains(r#"<code class="language-css">"#), "{page}");
        assert!(page.contains(r#"<code class="language-js">"#), "{page}");
        assert!(page.contains("function highlightCss("), "the highlighter script is embedded");
        assert!(page.contains("function highlightJavaScript("));
        assert!(page.contains("function highlightJson("));
        assert!(page.contains("pre > code[class*=\"language-\"]"), "it finds fenced blocks by their class");
        assert!(page.contains(".tok-keyword"), "the colour rules are present");
        assert!(page.contains("--tok-string"));
        // An html fence is deliberately left alone (no `highlightHtml` port): still rendered, just plain text.
        let html_fence = render_page("```html\n<b>x</b>\n```\n", "t.md");
        assert!(html_fence.contains(r#"<code class="language-html">"#));
    }

    #[test]
    fn the_bootstrap_script_pins_the_scroll_to_the_bottom_across_a_reload() {
        let page = render_page("text", "t.md");
        // Saved before the page unloads (a reload, whatever triggers it — a sync, a tab switch, a
        // manual reload — is the only way this page's content ever changes), restored as soon as
        // there's something to restore it against, and again once every resource has loaded.
        assert!(page.contains("addEventListener('beforeunload'"), "{page}");
        assert!(page.contains("sessionStorage.setItem(SCROLL_KEY"), "{page}");
        assert!(page.contains("restoreScrollIfWasAtBottom()"), "called once outright, not just registered");
        assert!(page.contains("addEventListener('load', restoreScrollIfWasAtBottom)"), "{page}");
    }

    #[test]
    fn the_bootstrap_script_can_optionally_restore_a_partial_scroll_by_percentage() {
        let page = render_page("text", "t.md");
        // Recorded unconditionally (cheap, no network) — only *restoring* it is gated on the setting.
        assert!(page.contains("sessionStorage.setItem(PERCENT_KEY, String(scrollPercent()))"), "{page}");
        assert!(page.contains("function scrollPercent()"), "{page}");
        // The setting lives in global_settings, not this window's own app state (see this function's own
        // doc comment for why `get_app_state` would be meaningless here) — fetched fresh, not cached, so
        // toggling it in Settings takes effect on the very next reload.
        assert!(page.contains("'notes.webAppPreservePartialScroll'"), "{page}");
        assert!(page.contains("t.core.invoke('get_global_setting'"), "{page}");
        // At-the-bottom still wins outright, unconditionally — the percentage check only runs once that one
        // has already returned without restoring anything.
        let at_bottom_at = page.find("sessionStorage.getItem(SCROLL_KEY)").unwrap();
        let percent_at = page.find("sessionStorage.getItem(PERCENT_KEY)").unwrap();
        assert!(at_bottom_at < percent_at, "{page}");
    }

    #[test]
    fn every_top_level_block_is_tagged_with_its_own_source_line() {
        let page = render_page("# Heading\n\nA paragraph.\n\n- one\n- two\n\n---\n\n> quoted\n", "t.md");
        // pulldown-cmark's own html writer puts a newline between a block's opening tag and what follows it
        // (including our synthetic wrapper) — these check for that exact, actually-rendered shape.
        assert!(page.contains("<div data-line=\"1\">\n<h1>Heading</h1>\n</div>"), "{page}");
        assert!(page.contains("<div data-line=\"3\">\n<p>A paragraph.</p>\n</div>"), "{page}");
        assert!(page.contains("<div data-line=\"5\">\n<ul>\n<li>one</li>\n<li>two</li>\n</ul>\n</div>"), "a list, as a whole, from its first item's line: {page}");
        // A rule (`---`) has no Start/End pair of its own — still tagged, opened and closed around the one event.
        assert!(page.contains("<div data-line=\"8\">\n<hr />\n</div>"), "{page}");
        assert!(page.contains("<div data-line=\"10\">\n<blockquote>\n<p>quoted</p>\n</blockquote>\n</div>"), "{page}");
        // Nothing *inside* a top-level block gets its own wrapper (only depth-0 blocks do) — one `data-line="…"`
        // attribute per top-level construct (heading, paragraph, list, rule, quote), never one per list item or
        // inline span. (`data-line="` rather than just `data-line`, which the bootstrap script's own JS also
        // mentions — `[data-line]`, `getAttribute('data-line')` — twice, in the selector it reads them back with.)
        assert_eq!(page.matches("data-line=\"").count(), 5, "{page}");
    }

    #[test]
    fn the_bootstrap_script_relays_the_editors_own_scroll_and_refresh_events() {
        let page = render_page("text", "t.md");
        assert!(page.contains("win.listen('sync-scroll-to-line'"), "{page}");
        assert!(page.contains("querySelectorAll('[data-line]')"), "{page}");
        assert!(page.contains("win.listen('sync-scroll-nudge'"), "{page}");
        assert!(page.contains("win.listen('sync-refresh-no-scroll'"), "{page}");
        // The refresh-without-scroll flag is checked (and cleared) *before* the at-bottom one, so it wins.
        // (`getItem(SCROLL_KEY)` isn't itself a substring of `getItem(NO_SCROLL_KEY)` — the character right
        // after the opening parenthesis differs — so the two searches can't accidentally find the same spot.)
        let no_scroll_at = page.find("getItem(NO_SCROLL_KEY)").unwrap();
        let at_bottom_at = page.find("getItem(SCROLL_KEY)").unwrap();
        assert!(no_scroll_at < at_bottom_at, "{page}");
        // The webview's own history has its own idea of restoring the previous scroll position across a reload,
        // outside this script entirely — found live to override `NO_SCROLL_KEY`'s own decision unless disabled.
        assert!(page.contains("history.scrollRestoration = 'manual'"), "{page}");
    }

    #[test]
    fn the_page_draws_its_own_top_bar_wired_to_the_same_backend_commands_as_example_toolbar() {
        let page = render_page("text", "t.md");
        assert!(page.contains("bar.id = 'csdrive-top-bar'"), "{page}");
        // The same four actions and shape as csdrive-webhost-userapps/example-toolbar/index.html.
        assert!(page.contains("window_go_back"), "{page}");
        assert!(page.contains("suspend_secondary_window"), "{page}");
        assert!(page.contains("close_tab"), "{page}");
        assert!(page.contains("close_secondary_window"), "{page}");
        // A fifth, this page's own: Refresh — a plain reload, not a backend command.
        assert!(page.contains("csdrive-tb-refresh"), "{page}");
        assert!(page.contains("location.reload()"), "{page}");
        // Starts shown (`persistedHidden = false`), not following the shared `tabs.top_bar_hidden`/
        // `topBar.autohide` default every other page's bar does — tracked instead in this page's own
        // `app_state`, defaulting to shown when the person has never explicitly closed or re-shown it.
        // On a reload it starts as last seen in this window (`BAR_STATE_KEY`), until the stored choice arrives.
        assert!(page.contains("var persistedHidden = lastBarState === 'closed'"), "{page}");
        assert!(page.contains("var BAR_STATE_KEY = 'csdrive-md-bar-state'"), "{page}");
        assert!(page.contains("csdrive-tb-no-anim"), "{page}");
        assert!(page.contains("get_app_state"), "{page}");
        assert!(page.contains("set_app_state"), "{page}");
        assert!(page.contains("var HIDDEN_KEY = 'csdrive-top-bar-hidden'"), "{page}");
        assert!(page.contains("tab.topBarHtml"), "{page}");
        assert!(page.contains("win.listen('show-top-bar'"), "{page}");
        // The CSS that makes the bar collapse — both the persisted-closed and the scroll-collapsed class share
        // the same collapse, including the `margin-bottom` fix ("Leftover space when hidden").
        assert!(page.contains("#csdrive-top-bar.csdrive-tb-persisted-hidden"), "{page}");
        assert!(page.contains("#csdrive-top-bar.csdrive-tb-scroll-hidden"), "{page}");
        assert!(page.contains("margin-bottom: -16px;"), "{page}");
    }

    #[test]
    fn on_tab_initialized_is_exposed_under_the_ayran_namespace_and_cached_before_snippets_are_applied() {
        let page = render_page("text", "t.md");
        // Scoped under `window.ayran.events`, not a bare `window` leaf — the one global this bootstrap
        // ever creates is the `ayran` namespace object itself; a code snippet, injected moments later as
        // a real <script> tag by `apply()`, has no other way to reach anything this page's own closure
        // holds, but reaches it through that one namespace rather than a scattered top-level name.
        assert!(page.contains("window.ayran = window.ayran || {}"), "{page}");
        assert!(page.contains("window.ayran.events = window.ayran.events || {}"), "{page}");
        assert!(page.contains("window.ayran.events.onTabInitialized = function (handler)"), "{page}");
        // `lastTabInit = tab` (the cache write) must come before `apply(tab.codeSnippets)` — a snippet's own
        // script runs synchronously the instant `apply()` appends it, so the cache has to already be set by
        // then, or a snippet calling `onTabInitialized` from its own top-level code would see nothing yet.
        let cache_write = page.find("lastTabInit = tab").expect("the cache write is present");
        let apply_call = page.find("apply(tab.codeSnippets)").expect("apply() is called");
        assert!(cache_write < apply_call, "the cache must be set before snippets are applied");
    }

    #[test]
    fn the_top_bars_scroll_collapse_guards_against_the_pinned_at_bottom_echo() {
        let page = render_page("text", "t.md");
        // The fix for "the shake": a negative scroll delta that still leaves the page at its own maximum
        // scroll position is ignored, rather than read as a genuine upward scroll that would show the bar
        // again (see `lib/scrollAutohide.ts`'s own identical guard and CLAUDE.md's "Top bar autohide…").
        assert!(page.contains("pinnedAtBottom"), "{page}");
        assert!(page.contains("y + window.innerHeight >= document.documentElement.scrollHeight"), "{page}");
        assert!(page.contains("delta < -DIRECTION_THRESHOLD_PX && !pinnedAtBottom"), "{page}");
        // The collapse is a plain scroll listener on the window, not gated behind any element-specific
        // ResizeObserver dance — this page has exactly one scrollable area (the whole document).
        assert!(page.contains("window.addEventListener('scroll'"), "{page}");
    }

    #[test]
    fn the_page_opts_out_of_scroll_anchoring() {
        // A second, distinct feedback-loop mechanism from the pinned-at-bottom one above — found live
        // ("I see a flicker") even with that guard in place and working: scroll anchoring compensates for a
        // content-above-the-viewport height change from any scroll position, not only the document's own
        // maximum, so only opting out of it entirely (not a delta-based guard) closes the loop everywhere.
        let page = render_page("text", "t.md");
        assert!(page.contains("html, body { overflow-anchor: none; }"), "{page}");
    }

    #[test]
    fn ayran_tags_written_as_their_own_top_level_blocks_are_paired_and_wrapped() {
        // The scenario `body_with_line_anchors`'s own doc describes: a bare ayran tag on its own, between
        // blank lines, is a top-level HTML block like any other — which would otherwise get its own
        // `data-line` div and end up *not* a sibling of its partner (each nested one level down inside a
        // different div), so neither could ever be recognised as matching the other. This is the actual
        // rendering pipeline (`render_page`, not `ayran_tags::apply` called directly on a hand-built
        // string), so it also proves the two features compose, not just that each works in isolation.
        let source = "<a-x a-y=\"1\" a-z=\"div#wrap\"/>\n\nsome **markdown** content\n\n<a-x a-y=\"1\"/>\n";
        let page = super::render_page(source, "t.md", &ayran_tags::AyranConfig::default(), ayran_global::DEFAULT_NAME);
        // A text node holding the newline that used to separate the marker from the paragraph's own
        // `data-line` div survives the parse/reserialize round trip as insignificant whitespace between
        // block elements (harmless — browsers collapse it) — so this checks structure and content, not one
        // exact contiguous string.
        assert!(page.contains("<div id=\"wrap\">"), "{page}");
        assert!(page.contains("<p>some <strong>markdown</strong> content</p>"), "{page}");
        // The wrapper's own content keeps its ordinary `data-line` anchoring — only the two marker blocks
        // themselves lost theirs.
        assert!(page.contains("data-line=\"3\""), "the paragraph between the tags still has its own anchor: {page}");
        assert!(!page.contains("a-x"), "no literal ayran tag survives once a pair is matched: {page}");
    }

    #[test]
    fn an_unmatched_ayran_tag_still_gets_no_data_line_wrapper_of_its_own() {
        // Left untouched by the pairing (nothing to match it), but still correctly recognised by
        // `is_bare_tag` as a marker rather than ordinary content — so it doesn't get a meaningless
        // `data-line` div wrapped around a single inert tag either.
        let page = super::render_page("<a-x a-y=\"1\"/>\n", "t.md", &ayran_tags::AyranConfig::default(), ayran_global::DEFAULT_NAME);
        // `data-line` on its own also matches the bootstrap script's own `querySelectorAll('[data-line]')`,
        // present on every markdown page regardless — `data-line="` (an actual attribute) is the real check.
        assert!(!page.contains("data-line=\""), "{page}");
        assert!(page.contains("<a-x a-y=\"1\"></a-x>"), "{page}");
    }

    #[test]
    fn ayran_tags_disabled_leaves_a_literal_tag_wrapped_like_any_other_html_block() {
        let disabled = ayran_tags::AyranConfig { tag_name: String::new(), ..ayran_tags::AyranConfig::default() };
        let page = super::render_page("<a-x a-y=\"1\"/>\n", "t.md", &disabled, ayran_global::DEFAULT_NAME);
        assert!(page.contains("data-line=\"1\""), "disabled, it's an ordinary top-level html block again: {page}");
    }

    #[test]
    fn a_custom_global_name_renames_the_bootstraps_own_namespace_and_nothing_else() {
        // The bootstrap script's own JS statements and comments all use the configured name instead of the
        // default — including inside its comments, which is correct: they're prose about this same global,
        // not functional code, and stay accurate to whatever name is actually configured.
        let page = super::render_page("text", "t.md", &ayran_tags::AyranConfig::default(), "csdrive");
        assert!(page.contains("window.csdrive = window.csdrive || {}"), "{page}");
        assert!(page.contains("window.csdrive.events = window.csdrive.events || {}"), "{page}");
        assert!(page.contains("window.csdrive.events.onTabInitialized = function (handler)"), "{page}");
        assert!(!page.contains("window.ayran"), "the default name must not survive once a custom one is set: {page}");

        // A person's own markdown content that happens to contain the literal word "ayran" — unrelated to
        // this feature (it's a product name in its own right) — must never be touched by the substitution:
        // confirms the replace is scoped to the bootstrap script's own fixed text, not the whole page.
        let page_with_the_word = super::render_page(
            "# ayran\n\nI like ayran, the drink.\n",
            "t.md",
            &ayran_tags::AyranConfig::default(),
            "csdrive",
        );
        assert!(page_with_the_word.contains("<title>ayran</title>"), "{page_with_the_word}");
        assert!(page_with_the_word.contains("<p>I like ayran, the drink.</p>"), "{page_with_the_word}");
        assert!(page_with_the_word.contains("window.csdrive.events.onTabInitialized"), "{page_with_the_word}");
    }
}
