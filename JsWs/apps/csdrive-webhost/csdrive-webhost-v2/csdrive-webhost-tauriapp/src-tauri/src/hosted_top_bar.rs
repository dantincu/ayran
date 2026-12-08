//! A top bar for an **html page opened from Notes** — the same bar a note opened as a web app draws for itself
//! (`markdown.rs`'s bootstrap), for a page that can't draw one: a plain html file has no script of ours in it.
//!
//! [`script`] is put into every secondary window's page — desktop: an initialization script of the window
//! (`lib.rs`'s `lock_down_navigation`); Android: appended to the window script every page loads
//! (`window_scripts.rs`) — and decides for itself whether to do anything: only in the main frame, only on the web
//! apps' origin (`csuser`), never for a markdown page (which has its own bar), and only when
//! [`hosted_top_bar_info`] says the window belongs to Notes — opened from it (`origin.openedBy` `NotesApp`, or a
//! child of a Notes tab) or a Notes window showing a page in one of its tabs. Anywhere else (an ordinary web app,
//! the User Action window) it answers `None` and the page is left exactly as it was.
//!
//! The bar: Back, Suspend this window, Close this tab, Close this window, the tab's label/tags/root markup and its
//! own ×. It **starts shown** unless the person closed it for this tab (`tabs.top_bar_hidden` = 1; the global
//! autohide default doesn't apply — the same choice the note web app's bar makes), and the admin-app's "Show the
//! top bar" shows it again.
//!
//! [`KEYS_SCRIPT`] is the keyboard half, shared with the markdown page's bar: the chords **Ctrl+K, B** (show the
//! bar and focus it, or hide it when it already has the focus), **Ctrl+K, Q** (suspend this window) and
//! **Ctrl+K, W** (close this window, after asking) — the same letters Notes' own pages use (`NotesTopBar.tsx`).

use serde::Serialize;
use sqlx::Row;

use crate::secondary_windows::{Origin, SecondaryWindowsState};
use crate::window_host::{caller_guid, CallerWindow};

/// What the bar of the calling window's page shows.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostedTopBar {
    pub window_guid: String,
    /// The tab the window shows (`None`: none known yet — the bar then has no "Close this tab").
    pub tab_guid: Option<String>,
    /// The tab's label/tags/root markup (`top_bar::render_html`).
    pub html: String,
    /// Whether the person closed the bar for this tab.
    pub hidden: bool,
}

/// Whether a window entry belongs to Notes: opened from it, a child of one of its tabs, or a Notes window itself.
pub fn belongs_to_notes(kind: &str, relative_path: &str, origin: Option<&str>, parent_tab: Option<&str>) -> bool {
    let origin: Option<Origin> = origin.and_then(|o| serde_json::from_str(o).ok());
    if origin.as_ref().and_then(|o| o.role.as_deref()) == Some(crate::user_action::ROLE) {
        return false;
    }
    parent_tab.is_some()
        || origin.as_ref().and_then(|o| o.opened_by.as_deref()) == Some("NotesApp")
        || (kind == "system" && relative_path == crate::system_apps::relative_path_of("notes"))
}

/// The calling window's bar, or `None` when its page shouldn't have one (see the module's doc comment).
#[tauri::command]
pub async fn hosted_top_bar_info(window: CallerWindow, state: tauri::State<'_, SecondaryWindowsState>) -> Result<Option<HostedTopBar>, String> {
    let Some(guid) = caller_guid(&window) else { return Ok(None) };
    let pool = state.pool();
    let Some(row) = sqlx::query("SELECT kind, relative_path, origin, parent_tab FROM secondary_windows WHERE guid = ?1")
        .bind(&guid)
        .fetch_optional(pool)
        .await
        .map_err(|e| e.to_string())?
    else {
        return Ok(None);
    };
    let kind: String = row.get("kind");
    let relative_path: String = row.get("relative_path");
    let origin: Option<String> = row.get("origin");
    let parent_tab: Option<String> = row.get("parent_tab");
    if !belongs_to_notes(&kind, &relative_path, origin.as_deref(), parent_tab.as_deref()) {
        return Ok(None);
    }
    let tab_guid = state.shown_tab_of(&guid);
    let (html, hidden) = match &tab_guid {
        Some(tab) => {
            let (html, _) = crate::top_bar::compute(pool, tab).await;
            let stored: Option<i64> =
                sqlx::query_scalar("SELECT top_bar_hidden FROM tabs WHERE guid = ?1").bind(tab).fetch_optional(pool).await.ok().flatten().flatten();
            (html, stored == Some(1))
        }
        None => (String::new(), false),
    };
    Ok(Some(HostedTopBar { window_guid: guid, tab_guid, html, hidden }))
}

/// `csdriveTopBarKeys(actions)`: the bar's chords (see the module's doc comment). `actions` has `toggleAndFocus`,
/// `suspend` and `closeWindow`. Ctrl+K itself is left to the page; only the letter that completes one of these
/// chords, pressed within 3 seconds, is taken.
pub const KEYS_SCRIPT: &str = "
function csdriveTopBarKeys(actions) {
  var armedUntil = 0
  window.addEventListener('keydown', function (e) {
    var k = (e.key || '').toLowerCase()
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && k === 'k') { armedUntil = Date.now() + 3000; return }
    if (!armedUntil || k === 'control' || k === 'meta' || k === 'shift' || k === 'alt') return
    var armed = Date.now() < armedUntil
    armedUntil = 0
    if (!armed || e.ctrlKey || e.metaKey || e.altKey) return
    var run = k === 'b' ? actions.toggleAndFocus : k === 'q' ? actions.suspend : k === 'w' ? actions.closeWindow : null
    if (!run) return
    e.preventDefault()
    e.stopPropagation()
    run()
  }, true)
}
function csdriveConfirmCloseWindow() {
  return Promise.resolve(window.confirm('Close this window? Its entry is removed from the list, with its tabs and tags.'))
}
";

const BAR_CSS: &str = "
#csdrive-top-bar.csdrive-tb-hosted {
  position: sticky; top: 0; z-index: 2147483000; box-sizing: border-box;
  display: flex; align-items: center; gap: 6px; padding: 6px 12px;
  font: 13px/1.4 system-ui, sans-serif; color: CanvasText; background: Canvas; color-scheme: light dark;
  border-bottom: 1px solid color-mix(in srgb, CanvasText 20%, transparent);
  max-height: 60px; overflow: hidden;
  transition: max-height 0.25s ease, padding 0.25s ease, border-color 0.25s ease;
}
#csdrive-top-bar.csdrive-tb-hosted.csdrive-tb-hidden { max-height: 0; padding-top: 0; padding-bottom: 0; border-bottom-width: 0; }
#csdrive-top-bar.csdrive-tb-hosted button.icon {
  display: inline-flex; align-items: center; justify-content: center; flex: none; width: 28px; height: 28px;
  margin: 0; padding: 0; border: none; border-radius: 4px; background: transparent; color: inherit; cursor: pointer;
}
#csdrive-top-bar.csdrive-tb-hosted button.icon:hover { background: color-mix(in srgb, CanvasText 10%, transparent); }
#csdrive-top-bar.csdrive-tb-hosted button.icon:focus-visible { outline: 2px solid Highlight; outline-offset: -2px; }
#csdrive-top-bar.csdrive-tb-hosted button.icon svg { width: 16px; height: 16px; }
#csdrive-top-bar.csdrive-tb-hosted #csdrive-tb-info { flex: 1; min-width: 0; overflow: hidden; }
";

const BAR_SCRIPT: &str = "
(function () {
  if (window.top !== window) return
  if (!(location.protocol === 'csuser:' || location.hostname === 'csuser.localhost')) return
  var path = ''
  try { path = decodeURIComponent(location.pathname).toLowerCase() } catch (e) { path = location.pathname.toLowerCase() }
  if (/\\.(md|markdown)$/.test(path)) return
  function icon(d) {
    return '<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\">' + d + '</svg>'
  }
  function start() {
    if (document.contentType && document.contentType !== 'text/html') return
    if (!document.body || document.getElementById('csdrive-top-bar')) return
    var internals = window.__TAURI_INTERNALS__
    if (!internals) return
    internals.invoke('hosted_top_bar_info', {}).then(function (info) { if (info) build(info, internals) }).catch(function () {})
  }
  function build(info, internals) {
    var invoke = function (cmd, args) { return internals.invoke(cmd, args || {}) }
    var style = document.createElement('style')
    style.textContent = __CSS__
    ;(document.head || document.documentElement).appendChild(style)
    var bar = document.createElement('div')
    bar.id = 'csdrive-top-bar'
    bar.className = 'csdrive-tb-hosted'
    bar.innerHTML =
      '<button type=\"button\" class=\"icon\" id=\"csdrive-tb-back\" title=\"Go back one step\">' + icon('<path d=\"m12 19-7-7 7-7\"/><path d=\"M19 12H5\"/>') + '</button>' +
      '<button type=\"button\" class=\"icon\" id=\"csdrive-tb-suspend\" title=\"Suspend this window — closes it, keeps its entry (Ctrl+K, Q)\">' + icon('<rect x=\"14\" y=\"4\" width=\"4\" height=\"16\" rx=\"1\"/><rect x=\"6\" y=\"4\" width=\"4\" height=\"16\" rx=\"1\"/>') + '</button>' +
      (info.tabGuid ? '<button type=\"button\" class=\"icon\" id=\"csdrive-tb-close-tab\" title=\"Close this tab\">' + icon('<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"m15 9-6 6\"/><path d=\"m9 9 6 6\"/>') + '</button>' : '') +
      '<button type=\"button\" class=\"icon\" id=\"csdrive-tb-close-window\" title=\"Close this window — removes its entry (Ctrl+K, W)\">' + icon('<rect x=\"3\" y=\"3\" width=\"18\" height=\"18\" rx=\"2\"/><path d=\"m9 9 6 6\"/><path d=\"m15 9-6 6\"/>') + '</button>' +
      '<span id=\"csdrive-tb-info\"></span>' +
      '<button type=\"button\" class=\"icon\" id=\"csdrive-tb-hide\" title=\"Hide this top bar (Ctrl+K, B)\">' + icon('<path d=\"M18 6 6 18\"/><path d=\"m6 6 12 12\"/>') + '</button>'
    var infoEl = bar.querySelector('#csdrive-tb-info')
    if (info.html) infoEl.innerHTML = info.html
    else infoEl.textContent = document.title // a page that never labels its tab: its own title, as plain text
    document.body.insertBefore(bar, document.body.firstChild)
    var hidden = !!info.hidden
    function apply() { bar.classList.toggle('csdrive-tb-hidden', hidden) }
    function setHidden(h) {
      hidden = h
      apply()
      if (info.tabGuid) invoke('set_top_bar_hidden', { tabGuid: info.tabGuid, hidden: h }).catch(function () {})
    }
    apply()
    function suspend() { invoke('suspend_secondary_window', { guid: info.windowGuid }).catch(function () {}) }
    function closeWindow() { invoke('close_secondary_window', { guid: info.windowGuid }).catch(function () {}) }
    bar.querySelector('#csdrive-tb-back').addEventListener('click', function () { invoke('window_go_back').catch(function () {}) })
    bar.querySelector('#csdrive-tb-suspend').addEventListener('click', suspend)
    var closeTab = bar.querySelector('#csdrive-tb-close-tab')
    if (closeTab) closeTab.addEventListener('click', function () { invoke('close_tab', { tabGuid: info.tabGuid }).catch(function () {}) })
    bar.querySelector('#csdrive-tb-close-window').addEventListener('click', closeWindow)
    bar.querySelector('#csdrive-tb-hide').addEventListener('click', function () { setHidden(true) })
    var t = window.__TAURI__
    if (t && t.webviewWindow) t.webviewWindow.getCurrentWebviewWindow().listen('show-top-bar', function () { setHidden(false) })
    csdriveTopBarKeys({
      toggleAndFocus: function () {
        if (!hidden && bar.contains(document.activeElement)) {
          setHidden(true)
          document.activeElement.blur()
          return
        }
        if (hidden) setHidden(false)
        bar.querySelector('button').focus()
      },
      suspend: suspend,
      closeWindow: function () { csdriveConfirmCloseWindow().then(function (ok) { if (ok) closeWindow() }) },
    })
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start)
  else start()
})()
";

/// The script every secondary window's page gets (see the module's doc comment).
pub fn script() -> String {
    format!("(function () {{\n{KEYS_SCRIPT}\n{}\n}})()\n", BAR_SCRIPT.replace("__CSS__", &js_string(&format!("{BAR_CSS}{}", crate::top_bar::TOP_BAR_INFO_CSS))))
}

/// `s` as a JavaScript string literal.
fn js_string(s: &str) -> String {
    serde_json::to_string(s).expect("a string always serializes")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_windows_of_notes_get_the_bar() {
        let notes = crate::system_apps::relative_path_of("notes");
        assert!(belongs_to_notes("system", &notes, None, None), "a Notes window");
        assert!(!belongs_to_notes("system", "system:js-playground", None, None), "another system app");
        assert!(!belongs_to_notes("user", "a/b.html", None, None), "an ordinary web app");
        assert!(belongs_to_notes("user", "@device/x/a.html", Some(r#"{"openedBy":"NotesApp"}"#), None), "opened from Notes");
        assert!(belongs_to_notes("user", "a.html", None, Some("tab-guid")), "a child of a Notes tab");
        assert!(!belongs_to_notes("user", "a.html", Some(r#"{"openedBy":"NotesApp","role":"UserAction"}"#), Some("tab")), "the User Action window");
        assert!(!belongs_to_notes("user", "a.html", Some(r#"{"openedBy":"AdminApp"}"#), None), "opened from the admin-app");
    }

    #[test]
    fn the_script_carries_the_css_and_the_chords_and_gates_itself() {
        let s = script();
        assert!(!s.contains("__CSS__"), "the css is spliced in");
        assert!(s.contains("csdrive-tb-hosted"));
        assert!(s.contains("function csdriveTopBarKeys"));
        assert!(s.contains("hosted_top_bar_info"));
        assert!(s.contains("window.top !== window"), "main frame only");
        assert!(s.contains("csuser.localhost"), "the web apps' origin only");
    }
}
