//! A bare Alt press is a Win32 "system key": if nothing consumes it, the window's own default handling
//! (`DefWindowProc`) treats it as the classic "toggle menu mode" — keyboard focus jumps to the window's
//! system-menu icon (top-left corner, invisible on a window with no title-bar menu of its own), and the
//! arrow keys, which the person meant for the page, open that menu instead (reported live: "after I press
//! the ALT key the focus remains on the top left corner of the window and then pressing up or down arrows
//! opens the accessibility menu, but I want the focus to stay where it was"). WebView2 exposes exactly the
//! hook meant for this — `AcceleratorKeyPressed`, fired for every key WebView2 would otherwise hand up to
//! the browser's own accelerator handling *before* the outer window ever sees it — so marking the Alt key
//! `Handled` here stops it from reaching that default behavior at all. None of this app's own shortcuts use
//! a bare Alt (they're all Ctrl-based — see CLAUDE.md's "Keyboard"), so there's no real mnemonic to lose;
//! Alt+Tab and Alt+F4 are unaffected (the shell, and `DefWindowProc`'s own `WM_SYSCOMMAND`, see those
//! independently of this event, which only concerns the *bare* key finishing a menu-activation sequence).
//!
//! **Ctrl+Alt+1/2/3/4 (the JS Playground's own "focus a panel" shortcuts) ride the same hook, for a
//! different reason** — reported live, repeatedly, as doing nothing at all, "no matter which DOM node of
//! the js playground app currently has the focus." The original implementation was a plain
//! `window.addEventListener('keydown', ...)` in `JsPlaygroundApp.tsx`, and extensive live testing (real CDP-
//! dispatched `Input.dispatchKeyEvent` keydowns, from every panel's own real focus) never reproduced the
//! failure — every dispatched combination correctly reached the page and moved focus. That gap between "a
//! synthetic keydown always works" and "a real one never does" points at something CDP's own direct-into-
//! the-renderer injection skips entirely: on a real keyboard, a keystroke is first delivered to Win32, then
//! to WebView2's own input pipeline — including whatever the active **keyboard layout's own IME composition
//! logic** does with it — and only *then*, if anything's left of it, to the page's DOM as a `KeyboardEvent`
//! carrying an already-*translated* `key`. A composed-character combination (Ctrl+Alt is the software
//! equivalent of AltGr on a layout with no separate physical AltGr key) can be consumed or reinterpreted at
//! that translation step with no DOM `keydown` ever following it — invisible to a plain DOM listener, and
//! invisible to CDP's own dispatch too, since that bypasses the whole translation pipeline and talks to the
//! renderer directly. `AcceleratorKeyPressedEventHandler` fires *before* any of that: its own `VirtualKey` is
//! the **raw, untranslated** virtual-key code Win32 itself reports, immune to whatever a layout's own IME
//! does with the *character* a key combination would otherwise compose. Reading Ctrl's and Alt's own current
//! up/down state directly via `GetKeyState` (rather than trusting a translated `KeyboardEvent`'s own
//! `ctrlKey`/`altKey`, which depend on the very pipeline being sidestepped) and emitting a plain Tauri event
//! to the window directly, bypassing the DOM keyboard pipeline entirely, is what makes this immune to the
//! exact class of translation-layer interference a DOM-level listener can never rule out. (A genuine
//! *system-wide* hotkey conflict — some other, already-running application having globally registered this
//! exact combination via `RegisterHotKey` — would pre-empt the key before it ever reaches any window of
//! ours at all, this hook included; nothing short of changing that other application's own binding could
//! fix that, and nothing here claims to.)

use tauri::{Emitter, Manager, WebviewWindow};
use webview2_com::AcceleratorKeyPressedEventHandler;
use windows::Win32::UI::Input::KeyboardAndMouse::{GetKeyState, GetKeyboardLayout, ToUnicodeEx};

/// `VK_MENU` — the Alt key's virtual-key code, either side (`VK_LMENU`/`VK_RMENU` are reported as this).
const VK_MENU: u32 = 0x12;
/// `VK_CONTROL` — either side, the same way `VK_MENU` above is.
const VK_CONTROL: i32 = 0x11;
const VK_1: u32 = 0x31;
const VK_2: u32 = 0x32;
const VK_3: u32 = 0x33;
const VK_4: u32 = 0x34;

/// The event this window is sent (its own window, never broadcast — see `install`, below) the instant a
/// real Ctrl+Alt+1/2/3/4 is detected: `1`/`2`/`3`/`4`, matching exactly which panel `JsPlaygroundApp.tsx`
/// should focus. Named with this app's own `csdrive-` prefix, the same reserved-space convention
/// `user_events.rs`'s own page-chosen events already use, so it can never collide with one of those.
const FOCUS_PANEL_EVENT: &str = "csdrive-focus-panel";

/// True while the given virtual key (`VK_CONTROL`/`VK_MENU`'s own raw code) is held down *right now* — the
/// high bit of `GetKeyState`'s own return value, the ordinary Win32 idiom for this; read directly rather
/// than trusted from a translated `KeyboardEvent`'s own `ctrlKey`/`altKey` for the same reason the module's
/// own doc comment gives for reading `VirtualKey` instead of a DOM `key`.
fn key_is_down(vk: i32) -> bool {
    // SAFETY: a plain, side-effect-free Win32 query of the current keyboard state.
    unsafe { (GetKeyState(vk) as u16 & 0x8000) != 0 }
}

/// `VK_SPACE`, fed to the layout to flush a pending dead key (see `clear_dead_key`).
const VK_SPACE: u32 = 0x20;

/// Clears a **dead key** the shortcut itself left pending. On a layout where Ctrl+Alt is AltGr and AltGr+digit
/// is a dead key (Romanian (Programmers): AltGr+1..4 are the accents `~ ˇ ^ ˘`), the layout has already
/// started composing by the time this hook runs — so the next character the person typed came out with the
/// accent in front of it (reported live: "the first character I see typed in the editor is an unwanted one").
/// Marking the key `Handled` stops the page from seeing it, but not the layout's own pending accent. Asking
/// the layout to translate a Space, with no modifier held, finishes the composition (a dead key followed by
/// a Space yields the bare accent) and leaves nothing pending; the translated text is thrown away. The
/// pending state is the keyboard layout's own, not this thread's alone, which is why doing this here clears
/// it for the webview's own input thread too. Called twice: a layout may need a second Space when the
/// first translation itself reports a dead key (`ToUnicodeEx` answering below zero).
fn clear_dead_key() {
    let state = [0u8; 256];
    let mut out = [0u16; 8];
    // SAFETY: plain Win32 calls on local buffers; `GetKeyboardLayout(0)` is this thread's layout.
    unsafe {
        let layout = GetKeyboardLayout(0);
        for _ in 0..2 {
            if ToUnicodeEx(VK_SPACE, 0x39, &state, &mut out, 0, Some(layout)) >= 0 {
                break;
            }
        }
    }
}

fn focus_panel_digit(virtual_key: u32) -> Option<&'static str> {
    match virtual_key {
        VK_1 => Some("1"),
        VK_2 => Some("2"),
        VK_3 => Some("3"),
        VK_4 => Some("4"),
        _ => None,
    }
}

/// Installs the hook on `window`'s webview. Called for every window — the main one and every secondary
/// window (an app's, an external web site's, a prompt's) — since any of them can otherwise lose focus to
/// its own system menu the same way; the Ctrl+Alt+1-4 half only ever matters to a JS Playground window (the
/// only page with four panels to focus), but emitting the event to every window costs nothing — a window
/// with no listener for it simply never hears it.
pub fn install(window: &WebviewWindow) {
    let (app, guid) = (window.app_handle().clone(), window.label().to_string());
    let _ = window.with_webview(move |webview| {
        // SAFETY: called on the thread of the webview, with its own COM objects — the same pattern `page_dialogs_windows.rs` uses.
        unsafe {
            let controller = webview.controller();
            let handler = AcceleratorKeyPressedEventHandler::create(Box::new(move |_sender, args| {
                let Some(args) = args else { return Ok(()) };
                let mut virtual_key = 0u32;
                args.VirtualKey(&mut virtual_key)?;
                if virtual_key == VK_MENU {
                    args.SetHandled(true)?;
                } else if let Some(digit) = focus_panel_digit(virtual_key) {
                    if key_is_down(VK_CONTROL) && key_is_down(VK_MENU as i32) {
                        args.SetHandled(true)?;
                        clear_dead_key();
                        let _ = app.emit_to(&guid, FOCUS_PANEL_EVENT, digit);
                    }
                }
                Ok(())
            }));
            let mut token = 0;
            let _ = controller.add_AcceleratorKeyPressed(&handler, &mut token);
        }
    });
}
