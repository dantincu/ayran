//! Keeps a bare press of the Alt key from stealing keyboard focus to the window's own system menu, and
//! relays the JS Playground's own Ctrl+Alt+1/2/3/4 "focus a panel" shortcuts to the page directly from the
//! raw, untranslated keyboard state — immune to whatever a keyboard layout's own IME composition logic
//! might otherwise do to that exact combination before a DOM `keydown` ever follows it (see
//! `window_accelerators_windows.rs`'s own doc comment for the full account).
//!
//! **Windows (WebView2)** is implemented in `window_accelerators_windows.rs`. **Android and every other platform** don't have
//! this problem (there's no title bar or system menu to steal focus to, nor the same translation pipeline) — the function is
//! empty there, as `page_dialogs.rs`'s platform split does for the same reason; the JS Playground's own panel shortcuts fall
//! back to the plain DOM `keydown` listener there, unaffected by any of this.

#[cfg(windows)]
#[path = "window_accelerators_windows.rs"]
pub(crate) mod windows_impl;

#[cfg(windows)]
pub use windows_impl::install;

/// No-op outside Windows.
#[cfg(not(windows))]
pub fn install(_window: &tauri::WebviewWindow) {}
