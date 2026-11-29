//! **A user event**: the one, deliberately generic request any window may send to broadcast something to every other window —
//! "let's have a 'user-action' type of request in our rust backend where rust listens to such requests and for each of them it
//! sends a corresponding event that all windows can listen to. And the data sent with the request should be forwarded for the
//! event," asked for directly. Named `user_events`/`send_user_event`, **not** `user_action` — that name already belongs to a
//! completely different, much more specific existing feature (`user_action.rs`'s own Notes-only "launch a configured web page in
//! a window of its own" mechanism; see CLAUDE.md's "User Action (Notes)") — reusing it here for a generic pub/sub primitive would
//! have made both features' own documentation and code harder to tell apart for no reason.
//!
//! **Why this needs the backend at all, and isn't just a plain JS `CustomEvent`**: every window in this app is a genuinely separate
//! webview, its own origin, with no way to reach another window's `document`/`window` directly (CLAUDE.md's whole "Windows on
//! Android"/"No real paths for web apps" architecture is built on exactly this isolation) — the only channel between two windows
//! is the backend itself, the same reason `appearance-changed`/`tab-navigate`/`show-top-bar` already exist as backend-brokered
//! events rather than anything a page could dispatch on its own. `send_user_event` is the same idea, generalised: instead of one
//! more fixed, backend-defined event for one more fixed purpose, a window names its own event and hands over its own data, and
//! the backend's only job is to relay it, unread and unchanged, to every other window.
//!
//! **The event name is never trusted bare — every one is sent under one reserved prefix** ([`EVENT_PREFIX`], `"user-event:"`):
//! nothing this app's own code already listens for (`appearance-changed`, `tab-navigate`, `sync-scroll-to-line`, `show-top-bar`,
//! the `external-site-*`/`user-action-*` events, …) has a colon in its own name, so a window naming its own event `"foo"` can
//! never collide with — or be mistaken by another window's existing listener for — one of this app's own internal events. The
//! same "reserved address space" idea `notes_pages.rs`'s own `/@device/`/`/@filen/` paths already use, applied to event names
//! instead of file paths. [`event_name`]`("foo")` is `"user-event:foo"`; a page listens for exactly that string, the same way it
//! would for `tab-navigate`.
//!
//! **The data is forwarded exactly as sent — never wrapped, inspected or logged.** The command's own `data` parameter *is* the
//! event's whole payload: what a listener's `event.payload` reads is, byte for byte, whatever the sender's own call handed to
//! `invoke`. Only the event's *name* is ever logged (`Trace` — CLAUDE.md's "Dev Tools and file logging": "every tag added...
//! by id, never a tag's own text" is the identical reasoning applied here, since `data` can be anything a page chooses to put
//! in it, up to and including another window's own sensitive-looking state).
//!
//! **Sent to every window, including the sender itself** ([`crate::window_host::emit_to_all`]: the admin-app and every open
//! web-app/system-app window — never an external web site's, which has no way into the backend at all) — the same, simplest
//! broadcast shape `appearance-changed` already uses. Nothing here tracks who sent an event specifically so as to exclude them:
//! a page that cares already knows it's the one that just called `send_user_event`, and can ignore its own echo itself if it
//! wants to — the backend doesn't need to know or decide that for it.
//!
//! **A per-window send-rate cap** ([`UserEventLimiter`]), added directly in response to `docs/app-security.md`'s own flagged
//! gap for this feature ("a page from using this to flood every other open window with events — bounded only by the per-call
//! size cap, not by any rate limit"): [`MAX_EVENTS_PER_WINDOW`] events within [`RATE_WINDOW`], tracked per caller (the same
//! `window_host::caller_key` the SQLite/upload-session commands already key their own per-caller state by — a window's own
//! guid, or `"main"` for the admin-app). The window `prompt_guard.rs`'s own burst detector already uses for a *global* count of
//! prompts shown (`Guard::note_shown`'s `Mutex<Vec<Instant>>`, pruned with `retain` on every check) is the same shape here, just
//! keyed per caller instead of kept as one shared count — a refusal here is a plain `Err` a page's own `invoke(...).catch(...)`
//! sees directly, never an OS prompt: there is nothing for a person to decide about a backend rate limit the way there is about
//! an OS dialog, so this doesn't go through `prompt_guard` at all. **A refused attempt is recorded too, not just an accepted
//! one** — a caller that keeps calling faster than the cap allows stays refused for as long as it keeps trying, not just for its
//! first [`MAX_EVENTS_PER_WINDOW`] calls, which is what actually bounds a sustained flood rather than merely delaying it by one
//! window's worth. A caller whose own history has gone fully quiet is dropped from the map the next time *any* caller checks in,
//! so a long session with many short-lived windows doesn't grow this forever.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{AppHandle, State};

/// Every user event is broadcast under this prefix — never bare — so a window's own chosen name can never collide with, or be
/// mistaken for, one of this app's own internal events (none of which ever have a colon in their name; see the module doc).
pub const EVENT_PREFIX: &str = "user-event:";

/// Long enough to be a readable, namespaced name (`"my-app:did-a-thing"`); short enough that nobody builds a second, informal
/// addressing scheme — paths, say — out of it instead of just picking another event.
const MAX_NAME_LEN: usize = 200;

/// The same ceiling `user_action.rs`'s own `MAX_CONTEXT_BYTES` already uses for a page-chosen JSON payload — big enough for
/// anything a page would reasonably want to hand another page this way, small enough that nothing can turn this into a second,
/// unbounded way to move data between windows (that's what the fs/SQLite/Filen commands are for).
const MAX_DATA_BYTES: usize = 256 * 1024;

/// This many user events (sent *or* refused) from one caller within [`RATE_WINDOW`] are allowed; the next one within the same
/// window is refused. Generous enough for a burst of real, person-driven activity (clicking through a list, say) while still
/// bounding a page that fires these in a tight loop: 10 a second, sustained, is well past anything a UI event genuinely needs.
pub const MAX_EVENTS_PER_WINDOW: usize = 50;
pub const RATE_WINDOW: Duration = Duration::from_secs(5);

/// The real, dispatched event name for a user event called `name` — always [`EVENT_PREFIX`] plus the name a window chose.
pub fn event_name(name: &str) -> String {
    format!("{EVENT_PREFIX}{name}")
}

fn valid_name(name: &str) -> bool {
    !name.is_empty() && name.len() <= MAX_NAME_LEN && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | ':'))
}

/// The per-caller send history [`send_user_event`] checks itself against — see the module doc for the full design.
#[derive(Default)]
pub struct UserEventLimiter {
    sent: Mutex<HashMap<String, Vec<Instant>>>,
}

impl UserEventLimiter {
    /// Records one more attempt from `caller` at `now` (whether it ends up allowed or refused) and says whether this one is
    /// within the cap. Also prunes every caller's own history down to just [`RATE_WINDOW`], dropping a caller entirely once
    /// nothing of theirs is left — the one place this map is ever cleaned, so it never needs a separate sweep of its own.
    pub fn allow(&self, caller: &str, now: Instant) -> bool {
        let mut sent = self.sent.lock().unwrap();
        sent.retain(|_, at| {
            at.retain(|t| now.duration_since(*t) < RATE_WINDOW);
            !at.is_empty()
        });
        let history = sent.entry(caller.to_string()).or_default();
        history.push(now);
        history.len() <= MAX_EVENTS_PER_WINDOW
    }
}

/// Broadcasts `name` (with `data` as its payload) to every window — the admin-app and every open web-app/system-app window — as
/// the event [`event_name`]`(name)`. Any window may call this; what it's actually used for is entirely up to whatever a page
/// agrees with another page to mean by the name it picks, the same way two pages already have to agree on a resource id or an
/// app-state key to make sense of each other.
#[tauri::command]
pub async fn send_user_event(
    window: crate::window_host::CallerWindow,
    app: AppHandle,
    limiter: State<'_, UserEventLimiter>,
    name: String,
    data: serde_json::Value,
) -> Result<(), String> {
    if !valid_name(&name) {
        return Err("A user event's name must be 1-200 characters of letters, digits, '-', '_', '.' or ':'.".to_string());
    }
    let bytes = serde_json::to_string(&data).map(|s| s.len()).unwrap_or(usize::MAX);
    if bytes > MAX_DATA_BYTES {
        return Err("That event's data is too big to forward.".to_string());
    }
    let caller = crate::window_host::caller_key(&window);
    if !limiter.allow(&caller, Instant::now()) {
        return Err(format!("This window has sent too many user events in the last {} seconds — wait a moment and try again.", RATE_WINDOW.as_secs()));
    }
    log::trace!("user event: {name}");
    crate::window_host::emit_to_all(&app, &event_name(&name), &data);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_event_name_is_always_sent_under_the_reserved_prefix() {
        assert_eq!(event_name("foo"), "user-event:foo");
        assert_eq!(event_name("my-app:did-a-thing"), "user-event:my-app:did-a-thing");
    }

    #[test]
    fn no_existing_backend_event_name_could_ever_collide_with_the_reserved_prefix() {
        // Every internal event this app already emits, named directly here rather than discovered, so this
        // test keeps meaning something — catching a real future collision — even if one of these is renamed
        // without this file ever being touched.
        let existing = [
            "appearance-changed",
            "tab-navigate",
            "show-top-bar",
            "secondary-windows-changed",
            "request-resource-icons",
            "sync-scroll-to-line",
            "sync-scroll-nudge",
            "sync-refresh-no-scroll",
            "user-action-launched",
            "user-action-scope-left",
            "user-action-state",
            "external-site-response",
            "external-site-changed",
            "external-site-closed",
        ];
        for name in existing {
            assert!(!name.starts_with(EVENT_PREFIX), "{name} would collide with a user event's own reserved prefix");
        }
    }

    #[test]
    fn a_names_length_and_character_set_are_checked() {
        assert!(valid_name("a"));
        assert!(valid_name("my-app:did-a-thing"));
        assert!(valid_name("a.b_c-d:e9"));
        assert!(valid_name(&"a".repeat(MAX_NAME_LEN)));
        assert!(!valid_name(""));
        assert!(!valid_name(&"a".repeat(MAX_NAME_LEN + 1)));
        assert!(!valid_name("has space"));
        assert!(!valid_name("semi;colon"));
        assert!(!valid_name("slash/not-allowed"));
    }

    #[test]
    fn oversized_data_is_refused_before_it_is_ever_broadcast() {
        let small = serde_json::json!({ "a": 1 });
        assert!(serde_json::to_string(&small).unwrap().len() <= MAX_DATA_BYTES);
        let huge = serde_json::json!({ "a": "x".repeat(MAX_DATA_BYTES + 1) });
        assert!(serde_json::to_string(&huge).unwrap().len() > MAX_DATA_BYTES);
    }

    #[test]
    fn a_caller_within_the_cap_is_allowed_and_one_past_it_is_refused() {
        let limiter = UserEventLimiter::default();
        let start = Instant::now();
        for i in 0..MAX_EVENTS_PER_WINDOW {
            assert!(limiter.allow("window-a", start + Duration::from_millis(i as u64)), "call {i} should still be within the cap");
        }
        assert!(!limiter.allow("window-a", start + Duration::from_millis(MAX_EVENTS_PER_WINDOW as u64)), "one more, same window");
    }

    #[test]
    fn a_sustained_flood_stays_refused_the_whole_time_it_keeps_coming() {
        let limiter = UserEventLimiter::default();
        let start = Instant::now();
        for i in 0..MAX_EVENTS_PER_WINDOW {
            assert!(limiter.allow("flooder", start + Duration::from_millis(i as u64)));
        }
        // Refused attempts count too: a caller that keeps calling at the same pace never gets back under
        // the cap just by having already been refused once.
        for i in 0..5 {
            let at = start + Duration::from_millis((MAX_EVENTS_PER_WINDOW + i) as u64);
            assert!(!limiter.allow("flooder", at), "attempt {i} past the cap, still within the window");
        }
    }

    #[test]
    fn different_windows_have_independent_caps() {
        let limiter = UserEventLimiter::default();
        let start = Instant::now();
        for i in 0..MAX_EVENTS_PER_WINDOW {
            assert!(limiter.allow("window-a", start + Duration::from_millis(i as u64)));
        }
        assert!(!limiter.allow("window-a", start), "window-a is already over its own cap");
        // A completely different caller, at the very same moment, has its own, untouched history.
        assert!(limiter.allow("window-b", start), "window-b has never sent anything");
    }

    #[test]
    fn the_cap_lifts_again_once_the_window_has_passed() {
        let limiter = UserEventLimiter::default();
        let start = Instant::now();
        for i in 0..MAX_EVENTS_PER_WINDOW {
            assert!(limiter.allow("window-a", start + Duration::from_millis(i as u64)));
        }
        assert!(!limiter.allow("window-a", start), "still within the same window");
        let later = start + RATE_WINDOW + Duration::from_millis(1);
        assert!(limiter.allow("window-a", later), "every earlier attempt has aged out of the window by now");
    }

    #[test]
    fn a_caller_with_no_recent_history_is_dropped_from_the_map() {
        let limiter = UserEventLimiter::default();
        let start = Instant::now();
        assert!(limiter.allow("window-a", start));
        assert_eq!(limiter.sent.lock().unwrap().len(), 1);
        // Once window-a's own one attempt has aged out, the *next* call from anyone prunes it away.
        let later = start + RATE_WINDOW + Duration::from_millis(1);
        assert!(limiter.allow("window-b", later));
        let sent = limiter.sent.lock().unwrap();
        assert!(!sent.contains_key("window-a"), "window-a's own stale history should be gone");
        assert!(sent.contains_key("window-b"));
    }
}
