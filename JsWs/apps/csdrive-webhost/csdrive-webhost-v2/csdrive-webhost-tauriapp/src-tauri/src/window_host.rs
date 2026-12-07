//! What "a window" means, per platform — the only module that needs to know.
//!
//! - **Desktop:** every web app entry (see `secondary_windows`) is a real OS window,
//!   labelled with the entry's guid; the admin-app owns the window labelled `main`.
//! - **Android:** every entry is an activity of its own (`android_windows.rs`, strategy in
//!   `docs/strategies/android-windows-strategy.md`) holding a plain WebView with a bridge of our own;
//!   the admin-app stays in Tauri's one webview, `main`. Nothing on a page says who is calling: which
//!   window a call comes from is decided by the activity that sent it.
//! - **iOS:** not implemented.
//!
//! Everything else (`secondary_windows`, `app_state`, `sqlite_db`, the admin-only
//! commands) asks this module instead of touching windows or labels directly.

use std::collections::HashSet;
use std::ops::Deref;
use std::sync::OnceLock;

use tauri::ipc::{CommandArg, CommandItem, InvokeError};
use tauri::{AppHandle, Runtime, Url, WebviewWindow};

use crate::USER_PROTOCOL;

/// The admin-app's window on every platform.
pub const MAIN_WINDOW_LABEL: &str = "main";

// ── URLs ──────────────────────────────────────────────────────────────────────

/// `csuser://localhost/<relative_path>` — where a web app is served.
pub fn user_page_url(relative_path: &str) -> Result<Url, String> {
    let base = Url::parse(&format!("{USER_PROTOCOL}://localhost/")).map_err(|e| e.to_string())?;
    base.join(relative_path).map_err(|e| e.to_string())
}

/// Which of the two sets of windows an entry belongs to: web apps from the user folder, or the
/// system apps that ship inside this one (see `system_apps.rs`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    User,
    System,
}

impl Kind {
    pub fn as_str(self) -> &'static str {
        match self {
            Kind::User => "user",
            Kind::System => "system",
        }
    }

    /// `None` means the user apps (what every caller had before there were two kinds).
    pub fn parse(text: Option<&str>) -> Result<Self, String> {
        match text {
            None | Some("user") => Ok(Kind::User),
            Some("system") => Ok(Kind::System),
            Some(other) => Err(format!("Unknown kind of window: \"{other}\".")),
        }
    }
}

/// What a window shows: a web app in the user folder (`relative_path` is its html file) or a system
/// app (`relative_path` is `system:<id>`).
#[derive(Debug, Clone, PartialEq)]
pub struct Page {
    pub kind: Kind,
    pub relative_path: String,
}

impl Page {
    pub fn new(kind: Kind, relative_path: impl Into<String>) -> Self {
        Self { kind, relative_path: relative_path.into() }
    }

    /// The page's URL, in the form `navigation_url` expects.
    pub fn url(&self) -> Result<Url, String> {
        match self.kind {
            Kind::User => user_page_url(&self.relative_path),
            Kind::System => crate::system_apps::page_url(
                crate::system_apps::app_of_relative_path(&self.relative_path).ok_or("That system app doesn't exist.")?,
            ),
        }
    }

    /// The window's title (until its page says what to show — see `secondary_windows::window_title`).
    pub fn title(&self) -> String {
        match self.kind {
            Kind::User => self.relative_path.clone(),
            Kind::System => crate::system_apps::app_of_relative_path(&self.relative_path).map_or_else(|| self.relative_path.clone(), |app| app.name.to_string()),
        }
    }
}

/// Which pages a window may be at (see `lock_down_navigation`).
#[derive(Debug, Clone, Copy, Default)]
pub struct Allowed {
    pub user: bool,
    pub system: bool,
    pub admin: bool,
}

impl Allowed {
    /// The pages of one kind of secondary window.
    pub fn for_kind(kind: Kind) -> Self {
        Self { user: kind == Kind::User, system: kind == Kind::System, admin: false }
    }
}

/// The URL a webview must be *navigated* to for a custom-protocol `url`. (`WebviewUrl::CustomProtocol`
/// converts it for you when a window is built; `navigate` does not.) On Windows and
/// Android a custom scheme `x` is served as `http://x.localhost/...`.
#[cfg_attr(desktop, allow(dead_code))] // used by the mobile window host, which navigates one webview
pub fn navigation_url(url: &Url) -> Url {
    #[cfg(any(windows, target_os = "android"))]
    {
        let mut rewritten = format!("http://{}.localhost{}", url.scheme(), url.path());
        if let Some(query) = url.query() {
            rewritten.push('?');
            rewritten.push_str(query);
        }
        if let Some(fragment) = url.fragment() {
            rewritten.push('#');
            rewritten.push_str(fragment);
        }
        if let Ok(parsed) = Url::parse(&rewritten) {
            return parsed;
        }
    }
    url.clone()
}

/// Where the admin-app is served from: the app's own compiled-in frontend (`frontendDist`
/// in `tauri.conf.json`), which Tauri serves at `tauri://localhost` — or, on Windows and
/// Android, `http://tauri.localhost` (see `navigation_url`) — and, while running under
/// `tauri dev`, from the dev server (`devUrl`).
static ADMIN_URL: OnceLock<Url> = OnceLock::new();

/// Records where the admin-app is served from. Called once, at startup.
pub fn init(app: &AppHandle) {
    let dev_url = if tauri::is_dev() { app.config().build.dev_url.clone() } else { None };
    let _ = ADMIN_URL.set(dev_url.unwrap_or_else(default_admin_url));
}

fn default_admin_url() -> Url {
    Url::parse("tauri://localhost/index.html").expect("a valid URL")
}

/// The admin-app's page (in the form to pass to `navigation_url`).
#[cfg_attr(desktop, allow(dead_code))] // used by the mobile window host
pub fn admin_page_url() -> Url {
    ADMIN_URL.get().cloned().unwrap_or_else(default_admin_url)
}

/// Whether `url` is on `scheme`'s origin — on Windows and Android a custom scheme `x`
/// is served as `http://x.localhost`.
fn url_is_on(url: &Url, scheme: &str) -> bool {
    (url.scheme() == scheme && url.host_str() == Some("localhost"))
        || (matches!(url.scheme(), "http" | "https")
            && url.host_str().is_some_and(|host| host.strip_suffix(".localhost") == Some(scheme)))
}

/// Whether `url` is one of the web apps' pages (`csuser://…`).
pub fn is_user_url(url: &Url) -> bool {
    url_is_on(url, USER_PROTOCOL)
}

/// Whether `url` is on the app's own frontend origin (`tauri://localhost`, `http://tauri.localhost`,
/// or the dev server's under `tauri dev`).
pub(crate) fn is_app_origin(url: &Url) -> bool {
    url_is_on(url, "tauri")
        || ADMIN_URL.get().is_some_and(|admin| {
            url.scheme() == admin.scheme() && url.host_str() == admin.host_str() && url.port_or_known_default() == admin.port_or_known_default()
        })
}

/// Whether `url` is one of this app's own origins — its frontend, the web apps' custom protocol, or any
/// `*.localhost` name (`ipc.localhost`, `asset.localhost`…, which is how the platform serves them). Pages
/// there have access to the backend, so an external web site must never be sent to one.
pub fn is_own_origin(url: &Url) -> bool {
    is_app_origin(url) || is_user_url(url) || url.host_str().is_some_and(|host| host.ends_with(".localhost"))
}

/// Whether `url` is the admin-app's page. The frontend has more than one page — each system app is
/// its own — so the origin isn't enough: only the root page is the admin-app, and only it has
/// admin privileges.
pub fn is_admin_url(url: &Url) -> bool {
    is_app_origin(url) && matches!(url.path(), "" | "/" | "/index.html")
}

/// Whether `url` is a system app's page (under `/system/`). These are ordinary pages of the same
/// frontend and get the privileges of a user app, nothing more.
pub fn is_system_url(url: &Url) -> bool {
    is_app_origin(url) && url.path().starts_with("/system/")
}

// ── Who is calling ────────────────────────────────────────────────────────────

/// Whether an `Origin` header (`http://csuser.localhost`) names the origin `page` is at. `null` (a sandboxed frame) and anything that
/// isn't an address is not the same as any page's.
#[cfg_attr(not(desktop), allow(dead_code))]
pub(crate) fn same_origin_as(origin: &str, page: &Url) -> bool {
    same_origin(origin, page)
}

#[cfg_attr(not(desktop), allow(dead_code))]
fn same_origin(origin: &str, page: &Url) -> bool {
    let Ok(origin) = Url::parse(origin) else { return false };
    origin.scheme() == page.scheme() && origin.host_str() == page.host_str() && origin.port_or_known_default() == page.port_or_known_default()
}

/// The commands a window (of a web app or a system app — they have the same rights) may call: what `capabilities/user-apps.json`
/// grants every window (`allow-some-command` → `some_command`). Tauri applies that file to a desktop window by its label;
/// the Android bridge (`android_windows.rs`) applies the same list itself, so there is one.
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
pub fn window_commands() -> &'static HashSet<String> {
    static COMMANDS: OnceLock<HashSet<String>> = OnceLock::new();
    COMMANDS.get_or_init(|| granted_commands(include_str!("../capabilities/user-apps.json")).into_iter().collect())
}

/// The commands a capability file grants (its `allow-some-command` permissions).
fn granted_commands(capability_file: &str) -> Vec<String> {
    let parsed: serde_json::Value = serde_json::from_str(capability_file).expect("a capability file is valid json");
    parsed["permissions"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|permission| permission.as_str()?.strip_prefix("allow-"))
        .map(|command| command.replace('-', "_"))
        .collect()
}

/// The window a command was called from — the admin-app, or the web app / system app entry (secondary window) with
/// a given guid. A command that needs to know who is calling takes this instead of a `WebviewWindow` (which it
/// derefs to: for a call made through Tauri's own webview — desktop windows, the admin-app — it *is* that window).
///
/// Who it is is worked out **when the command is extracted, from something the page cannot influence**: on desktop the
/// window's label (Tauri's capability files also keep the windows apart by label); on Android the activity the call came
/// from (`android_windows::caller_in`) — the page's address is not consulted, so nothing a page does can pass it off
/// as another window.
pub struct CallerWindow<R: Runtime = tauri::Wry> {
    window: WebviewWindow<R>,
    /// The entry's guid, or `None` for the admin-app.
    guid: Option<String>,
    /// Whether the window is one of the app's own system apps (Notes...).
    system: bool,
}

impl<R: Runtime> Deref for CallerWindow<R> {
    type Target = WebviewWindow<R>;

    fn deref(&self) -> &WebviewWindow<R> {
        &self.window
    }
}

impl<R: Runtime> CallerWindow<R> {
    /// Whether the caller is the admin-app.
    pub fn is_admin(&self) -> bool {
        self.guid.is_none()
    }
}

impl<'de, R: Runtime> CommandArg<'de, R> for CallerWindow<R> {
    fn from_command(command: CommandItem<'de, R>) -> Result<Self, InvokeError> {
        let headers = command.message.headers().clone();
        let window = WebviewWindow::<R>::from_command(command)?;
        let (guid, system) = platform::identify(&headers, &window).map_err(InvokeError::from)?;
        *LAST_CALLER.lock().unwrap() = guid.clone();
        Ok(Self { window, guid, system })
    }
}

/// Who called last (the window's guid, `None` for the admin-app) — only to choose where to show a warning that nobody asked for
/// (the window limit): never used to decide what anyone may do.
static LAST_CALLER: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

/// Whether the calling window is the admin-app.
pub fn is_admin_page<R: Runtime>(window: &CallerWindow<R>) -> bool {
    window.is_admin()
}

/// The web app entry (secondary window guid) the caller is, or `None` if the caller is
/// the admin-app.
pub fn caller_guid<R: Runtime>(window: &CallerWindow<R>) -> Option<String> {
    window.guid.clone()
}

/// Stable per-caller key (the guid, or `main` for the admin-app) — e.g. to scope open
/// SQLite databases to whoever opened them.
pub fn caller_key<R: Runtime>(window: &CallerWindow<R>) -> String {
    caller_guid(window).unwrap_or_else(|| MAIN_WINDOW_LABEL.to_string())
}

/// For commands only the admin-app may use. (Capabilities keep web apps out of them on desktop, by window label; this
/// is what does it on Android, where every call reaches Tauri through the one webview, and on desktop too.)
///
/// `operation`: a short, fixed name for what's being asked (the command's own name is the obvious, always-correct
/// choice) — logged at `Info` on success (`logging.rs`'s "every admin-only operation"), so this one choke point
/// every admin-only command already passes through is also the one place that category of logging needed to be
/// added, rather than a line in each of the ~15 commands themselves. Nothing is logged on refusal — a refusal
/// means the caller *isn't* the admin-app, which can't happen through the real UI at all (capabilities and, on
/// Android, this same check keep it out), so it would only ever mean a bug or something probing the IPC directly;
/// either way it's the caller's own `Result<_, String>` that reports it, same as any other refusal.
pub fn require_admin<R: Runtime>(window: &CallerWindow<R>, operation: &str) -> Result<(), String> {
    if is_admin_page(window) {
        log::info!("admin operation: {operation}");
        Ok(())
    } else {
        Err("Only the admin-app can do that.".to_string())
    }
}

/// Whether the calling window is one of the app's own system apps (Notes...).
pub fn is_system_page<R: Runtime>(window: &CallerWindow<R>) -> bool {
    window.system
}

// ── Opening, closing, focusing ────────────────────────────────────────────────

pub fn is_open(app: &AppHandle, guid: &str) -> bool {
    platform::is_open(app, guid)
}

/// Shows the page for entry `guid`.
pub fn open(app: &AppHandle, guid: &str, page: &Page) -> Result<(), String> {
    ensure_room(app, guid)?;
    platform::open(app, guid, page)
}

/// **At most this many secondary windows are open at once** (`docs/app-security.md`): the person's device isn't the app's to fill.
/// Suspending or closing one makes room. The windows of the apps and the external web sites' windows both count (on Android the
/// sites are activities of their own, counted from `external_sites`).
pub const MAX_OPEN_WINDOWS: usize = 10;

/// Whether one more window may open when `open` are open and the one to open is (`already_open`) or isn't showing already — a
/// window that is showing is only brought to the front.
fn has_room(open: usize, already_open: bool) -> bool {
    already_open || open < MAX_OPEN_WINDOWS
}

/// How many secondary windows are open now.
pub fn open_windows(app: &AppHandle) -> usize {
    platform::open_windows(app)
}

/// `Ok` when the window `guid` may open — or is open already. At the limit it answers with why, and the person is told in a native box
/// (in the window that asked last, or the admin-app's): no window opens until an existing one closes or suspends.
pub fn ensure_room(app: &AppHandle, guid: &str) -> Result<(), String> {
    if has_room(open_windows(app), is_open(app, guid)) {
        return Ok(());
    }
    let message = format!("{MAX_OPEN_WINDOWS} windows are open already. Close or suspend one to open another.");
    let (app, asker, shown) = (app.clone(), LAST_CALLER.lock().unwrap().clone(), message.clone());
    tauri::async_runtime::spawn(async move {
        crate::prompt_guard::notice(&app, asker.as_deref(), "Too many windows", &shown).await;
    });
    Err(message)
}

/// Sends `event` to entry `guid`'s window — to that window only, not to every window — if it is
/// showing, and returns whether it was.
pub fn emit_if_open<S: serde::Serialize + Clone>(app: &AppHandle, guid: &str, event: &str, payload: S) -> bool {
    platform::emit_if_open(app, guid, event, payload)
}

/// Sends `event` to the admin-app and to every open window of a web app or a system app (never to an external web site's window,
/// which has no way into the backend). Whoever doesn't listen ignores it.
pub fn emit_to_all<S: serde::Serialize + Clone>(app: &AppHandle, event: &str, payload: &S) {
    use tauri::Emitter;
    let _ = app.emit_to(MAIN_WINDOW_LABEL, event, payload.clone());
    for guid in platform::window_guids(app) {
        emit_if_open(app, &guid, event, payload.clone());
    }
}

/// Asks entry `guid`'s window to close. Once it has, `secondary_windows` deletes the
/// entry (or, if it was marked as suspending, keeps it). Returns whether it was open.
pub fn request_close(app: &AppHandle, guid: &str) -> bool {
    platform::request_close(app, guid)
}

/// Sets the title of entry `guid`'s window, if it is showing: the OS window's title on desktop, the card in the Recents screen
/// on Android.
pub fn set_title(app: &AppHandle, guid: &str, title: &str) {
    platform::set_title(app, guid, title)
}

/// Waits (briefly) until none of `guids` are open any more.
pub async fn wait_until_closed(app: &AppHandle, guids: &[String]) {
    platform::wait_until_closed(app, guids).await
}

pub fn focus(app: &AppHandle, guid: &str) -> Result<(), String> {
    platform::focus(app, guid)
}

/// The address of the page an open web app window is at now — what its navigation rule compares with (it moves when
/// the person opens a link in the window's tab, see `navigate`). `None` when the window isn't open.
pub fn current_page_url(app: &AppHandle, guid: &str) -> Option<Url> {
    platform::current_page_url(app, guid)
}

/// Reloads the page an open window shows (what `location.reload()` does). A no-op for a window that isn't open.
pub fn reload(app: &AppHandle, guid: &str) {
    platform::reload(app, guid)
}

/// Takes the open window to `page`: what it is allowed to be at from now on, and shown there. (Only the person's choice
/// in the link prompt, or a tab they activate, does this — a page never moves itself.)
pub fn navigate(app: &AppHandle, guid: &str, page: &Page) -> Result<(), String> {
    platform::navigate(app, guid, page)
}

/// The same as `navigate`, from a URL already in hand — used by `window_go_back` (`secondary_windows.rs`),
/// whose address is reconstructed from what the window showed before rather than built fresh from a `Page`.
pub fn navigate_to_url(app: &AppHandle, guid: &str, url: &Url) -> Result<(), String> {
    platform::navigate_to_url(app, guid, url)
}

/// Asks the person something in a native box that belongs to the window (`labels`: two or three buttons); the answer is the
/// index of the button pressed — `None` when the box was dismissed, or the window isn't open (any more).
///
/// **Every box goes through `prompt_guard`** — one at a time, and never when the person prevented prompts — so this is the guarded one.
pub async fn choose(app: &AppHandle, guid: &str, title: &str, message: &str, labels: &[&str]) -> Option<usize> {
    crate::prompt_guard::ask(app, guid, title, message, labels).await
}

/// The box itself, with none of the rules: only `prompt_guard` may call it.
pub(crate) async fn choose_unguarded(app: &AppHandle, guid: &str, title: &str, message: &str, labels: &[&str]) -> Option<usize> {
    platform::choose(app, guid, title, message, labels).await
}

// ── Desktop: real OS windows ──────────────────────────────────────────────────

#[cfg(desktop)]
mod platform {
    use super::*;
    use tauri::{Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};

    /// Who a call comes from: the window's label (the admin-app is `main`; every other window's label is its guid), and
    /// whether the page it shows is a system app's.
    pub fn identify<R: Runtime>(headers: &tauri::http::HeaderMap, window: &WebviewWindow<R>) -> Result<(Option<String>, bool), String> {
        // **A frame of another origin is not the window.** Tauri's IPC reaches every frame of a webview on Windows (WebView2 injects it
        // into each of them), so a page shown in a frame of a window could call any command *as the window*: its own app state, its
        // tabs. The browser says which origin a call comes from (the `Origin` header, which no script can set); a call whose origin
        // isn't the one the window's own page is at is refused. (The app itself shows no page in a frame: the User Action has a window
        // of its own, `user_action.rs`.)
        if let (Some(origin), Ok(page)) = (headers.get("Origin").and_then(|v| v.to_str().ok()), window.url()) {
            if !same_origin(origin, &page) {
                return Err("A frame of another origin can't call the app: it asks the window that shows it.".to_string());
            }
        }
        Ok(((window.label() != MAIN_WINDOW_LABEL).then(|| window.label().to_string()), window.url().is_ok_and(|url| is_system_url(&url))))
    }

    pub fn is_open(app: &AppHandle, guid: &str) -> bool {
        app.get_webview_window(guid).is_some()
    }

    /// The windows of web apps and system apps that are showing.
    pub fn window_guids(app: &AppHandle) -> Vec<String> {
        let open = app.webview_windows();
        owns().keys().filter(|guid| open.contains_key(guid.as_str())).cloned().collect()
    }

    /// Every window but the admin-app's (the apps' windows and the external web sites').
    pub fn open_windows(app: &AppHandle) -> usize {
        // (Not the windows that show a page's own dialog: they are the app's, and gone when the question is answered.)
        app.webview_windows().keys().filter(|label| label.as_str() != MAIN_WINDOW_LABEL && !crate::page_dialogs::is_prompt_window(label)).count()
    }

    /// The page each open web app or system app window is at: what its navigation rule compares with.
    fn owns() -> std::sync::MutexGuard<'static, std::collections::HashMap<String, std::sync::Arc<std::sync::Mutex<Url>>>> {
        static OWNS: OnceLock<std::sync::Mutex<std::collections::HashMap<String, std::sync::Arc<std::sync::Mutex<Url>>>>> = OnceLock::new();
        OWNS.get_or_init(Default::default).lock().unwrap()
    }

    pub fn current_page_url(app: &AppHandle, guid: &str) -> Option<Url> {
        app.get_webview_window(guid)?;
        owns().get(guid).map(|own| own.lock().unwrap().clone())
    }

    pub fn reload(app: &AppHandle, guid: &str) {
        if let Some(window) = app.get_webview_window(guid) {
            let _ = window.eval("location.reload()");
        }
    }

    pub fn navigate(app: &AppHandle, guid: &str, page: &Page) -> Result<(), String> {
        navigate_to_url(app, guid, &page.url()?)
    }

    /// The same as `navigate`, from a URL already in hand rather than a `Page` — for `go_back`, whose
    /// address is reconstructed from what the window showed before, not built fresh from a `Page`.
    pub fn navigate_to_url(app: &AppHandle, guid: &str, url: &Url) -> Result<(), String> {
        let window = app.get_webview_window(guid).ok_or("That window isn't open.")?;
        // The rule is told first: the navigation below is one it must let through.
        if let Some(own) = owns().get(guid) {
            *own.lock().unwrap() = url.clone();
        }
        window.navigate(navigation_url(url)).map_err(|e| e.to_string())
    }

    pub async fn choose(app: &AppHandle, guid: &str, title: &str, message: &str, labels: &[&str]) -> Option<usize> {
        use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind, MessageDialogResult};
        app.get_webview_window(guid)?; // the window must still be open
        let buttons = match labels {
            [a] => MessageDialogButtons::OkCustom(a.to_string()),
            [a, b] => MessageDialogButtons::OkCancelCustom(a.to_string(), b.to_string()),
            [a, b, c] => MessageDialogButtons::YesNoCancelCustom(a.to_string(), b.to_string(), c.to_string()),
            _ => return None,
        };
        let (sender, receiver) = tokio::sync::oneshot::channel();
        app.dialog().message(message).title(title).kind(MessageDialogKind::Info).buttons(buttons).show_with_result(move |answer| {
            let _ = sender.send(answer);
        });
        let labels: Vec<String> = labels.iter().map(|l| l.to_string()).collect();
        match receiver.await.ok()? {
            MessageDialogResult::Custom(label) => labels.iter().position(|l| *l == label),
            MessageDialogResult::Ok | MessageDialogResult::Yes => Some(0),
            MessageDialogResult::No => Some(1),
            _ => None,
        }
    }

    pub fn set_title(app: &AppHandle, guid: &str, title: &str) {
        if let Some(window) = app.get_webview_window(guid) {
            let _ = window.set_title(title);
        }
    }

    /// Builds the `csuser://localhost/<relative_path>` window and wires up the close
    /// handler that deletes (or, if suspending, preserves) its `data.db` row. The
    /// window's own label is its guid — that's how `init_window_tab` knows which
    /// window called it, without needing to pass the guid through the URL.
    pub fn open(app: &AppHandle, guid: &str, page: &Page) -> Result<(), String> {
        // A web app is served by our own protocol; a system app is a page of the frontend Tauri embeds.
        let url = match page.kind {
            Kind::User => WebviewUrl::CustomProtocol(page.url()?),
            Kind::System => WebviewUrl::App(
                crate::system_apps::app_of_relative_path(&page.relative_path).ok_or("That system app doesn't exist.")?.entry.into(),
            ),
        };

        // A web app's or system app's window stays at its own page (see `lock_down_navigation`); what it asks for beyond that
        // is put to the person (`link_navigation`).
        let own = std::sync::Arc::new(std::sync::Mutex::new(page.url()?));
        owns().insert(guid.to_string(), own.clone());
        let (app_for_request, guid_for_request) = (app.clone(), guid.to_string());
        let on_request: std::sync::Arc<dyn Fn(Url) + Send + Sync> = std::sync::Arc::new(move |target| {
            let (app, guid) = (app_for_request.clone(), guid_for_request.clone());
            tauri::async_runtime::spawn(async move { crate::link_navigation::request(&app, &guid, target).await });
        });
        let window = crate::lock_down_navigation(
            WebviewWindowBuilder::new(app, guid, url),
            Allowed::for_kind(page.kind),
            Some(crate::OwnPage { url: own, on_request }),
        )
            .title(page.title())
            .inner_size(1024.0, 768.0)
            // Shown by `window_geometry::restore_and_track`, once its remembered place and size are put back.
            .visible(false)
            // Without this, wry hands the page the *real paths* of files dropped on it (Tauri's
            // drag-drop event) — and web apps never see a real path. Turning it off also lets the page
            // use HTML5 drag and drop, whose `File` objects carry no path.
            .disable_drag_drop_handler()
            .build()
            .map_err(|e| e.to_string())?;
        // The page's own `alert`/`confirm`/`prompt` follow the prompt rules (`page_dialogs.rs`).
        crate::page_dialogs::install(&window);
        // Keeps a bare Alt press from stealing focus to the window's own system menu (`window_accelerators.rs`).
        crate::window_accelerators::install(&window);
        // Where this window was last time, if it has been open before (its key is its guid).
        crate::window_geometry::restore_and_track(&window, guid);

        let app_for_event = app.clone();
        let guid_for_event = guid.to_string();
        window.on_window_event(move |event| match event {
            WindowEvent::CloseRequested { api, .. } => {
                crate::secondary_windows::secondary_window_close_requested(&app_for_event, &guid_for_event, api);
            }
            WindowEvent::Destroyed => {
                owns().remove(&guid_for_event);
                let app_handle = app_for_event.clone();
                let guid = guid_for_event.clone();
                tauri::async_runtime::spawn(async move {
                    crate::secondary_windows::handle_window_destroyed(&app_handle, &guid).await;
                });
            }
            _ => {}
        });
        Ok(())
    }

    pub fn emit_if_open<S: serde::Serialize + Clone>(app: &AppHandle, guid: &str, event: &str, payload: S) -> bool {
        use tauri::Emitter;
        // A window's label is its guid.
        app.get_webview_window(guid).is_some() && app.emit_to(guid, event, payload).is_ok()
    }

    pub fn request_close(app: &AppHandle, guid: &str) -> bool {
        match app.get_webview_window(guid) {
            Some(window) => window.close().is_ok(),
            None => false,
        }
    }

    /// `.close()` only *requests* a close — the window isn't actually gone until its
    /// `Destroyed` event fires on a later event-loop tick — so callers that need to
    /// know a window's file handles have truly been released (e.g. before deleting the
    /// data folder) must wait for this rather than assuming `.close()` was enough.
    pub async fn wait_until_closed(app: &AppHandle, guids: &[String]) {
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while guids.iter().any(|g| app.get_webview_window(g).is_some()) {
            if std::time::Instant::now() >= deadline {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
    }

    pub fn focus(app: &AppHandle, guid: &str) -> Result<(), String> {
        if let Some(window) = app.get_webview_window(guid) {
            let _ = window.unminimize();
            window.set_focus().map_err(|e| e.to_string())?;
            window.show().map_err(|e| e.to_string())?;
        }
        Ok(())
    }
}

// ── Android: one activity per window ─────────────────────────────────────────

#[cfg(target_os = "android")]
mod platform {
    use super::*;
    use crate::android_windows as host;

    /// Who a call comes from: the activity that sent it (see `android_windows::caller_in`), or — a call made through
    /// Tauri's own webview, which shows nothing but the admin-app — the admin-app.
    pub fn identify<R: Runtime>(headers: &tauri::http::HeaderMap, _window: &WebviewWindow<R>) -> Result<(Option<String>, bool), String> {
        Ok(host::caller_in(headers)?.map_or((None, false), |(guid, system)| (Some(guid), system)))
    }

    pub fn is_open(_app: &AppHandle, guid: &str) -> bool {
        host::is_open(guid)
    }

    /// The windows of the apps and the external web sites' activities.
    pub fn open_windows(_app: &AppHandle) -> usize {
        host::open_count() + crate::external_sites::open_count()
    }

    pub fn window_guids(_app: &AppHandle) -> Vec<String> {
        host::guids()
    }

    pub fn current_page_url(_app: &AppHandle, guid: &str) -> Option<Url> {
        host::page_of(guid)?.url().ok()
    }

    pub fn navigate(_app: &AppHandle, guid: &str, page: &Page) -> Result<(), String> {
        host::navigate(guid, page)
    }

    pub fn navigate_to_url(_app: &AppHandle, guid: &str, url: &Url) -> Result<(), String> {
        host::navigate_to_url(guid, url)
    }

    pub fn reload(_app: &AppHandle, guid: &str) {
        host::reload(guid)
    }

    pub async fn choose(_app: &AppHandle, guid: &str, title: &str, message: &str, labels: &[&str]) -> Option<usize> {
        host::ask(guid, title, message, labels).await
    }

    pub fn set_title(_app: &AppHandle, guid: &str, title: &str) {
        host::set_title(guid, title)
    }

    pub fn open(app: &AppHandle, guid: &str, page: &Page) -> Result<(), String> {
        host::open(app, guid, page)
    }

    pub fn emit_if_open<S: serde::Serialize + Clone>(_app: &AppHandle, guid: &str, event: &str, payload: S) -> bool {
        host::emit_if_open(guid, event, &payload)
    }

    pub fn request_close(_app: &AppHandle, guid: &str) -> bool {
        host::request_close(guid)
    }

    pub async fn wait_until_closed(_app: &AppHandle, guids: &[String]) {
        host::wait_until_closed(guids).await
    }

    pub fn focus(app: &AppHandle, guid: &str) -> Result<(), String> {
        host::focus(app, guid)
    }
}

// ── iOS: not implemented ─────────────────────────────────────────────────────

#[cfg(target_os = "ios")]
mod platform {
    use super::*;

    const NOT_IMPLEMENTED: &str = "Windows aren't implemented on iOS yet.";

    pub fn identify<R: Runtime>(_headers: &tauri::http::HeaderMap, _window: &WebviewWindow<R>) -> Result<(Option<String>, bool), String> {
        Ok((None, false))
    }

    pub fn is_open(_app: &AppHandle, _guid: &str) -> bool {
        false
    }

    pub fn open_windows(_app: &AppHandle) -> usize {
        0
    }

    pub fn window_guids(_app: &AppHandle) -> Vec<String> {
        Vec::new()
    }

    pub fn set_title(_app: &AppHandle, _guid: &str, _title: &str) {}

    pub fn open(_app: &AppHandle, _guid: &str, _page: &Page) -> Result<(), String> {
        Err(NOT_IMPLEMENTED.to_string())
    }

    pub fn emit_if_open<S: serde::Serialize + Clone>(_app: &AppHandle, _guid: &str, _event: &str, _payload: S) -> bool {
        false
    }

    pub fn request_close(_app: &AppHandle, _guid: &str) -> bool {
        false
    }

    pub async fn wait_until_closed(_app: &AppHandle, _guids: &[String]) {}

    pub fn focus(_app: &AppHandle, _guid: &str) -> Result<(), String> {
        Err(NOT_IMPLEMENTED.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn urls_are_recognised_by_origin_and_path_on_every_platform() {
        let admin = |u: &str| is_admin_url(&Url::parse(u).unwrap());
        let system = |u: &str| is_system_url(&Url::parse(u).unwrap());
        let user = |u: &str| is_user_url(&Url::parse(u).unwrap());
        assert!(admin("tauri://localhost/index.html"));
        assert!(admin("http://tauri.localhost/index.html"));
        assert!(admin("https://tauri.localhost/"));
        assert!(admin("http://tauri.localhost/index.html?x=1#top"));
        assert!(!admin("csuser://localhost/x.html"));
        assert!(!admin("http://csuser.localhost/x.html"));
        assert!(!admin("http://tauri.localhost.evil.com/index.html"));
        assert!(!admin("tauri://evil/index.html"));
        assert!(!admin("https://example.com/tauri"));
        // Only the development server's own origin is added while developing.
        assert!(!admin("http://localhost:1420/"));

        // A system app is a page of the same frontend, but it is not the admin-app.
        assert!(system("tauri://localhost/system/notes/index.html"));
        assert!(system("http://tauri.localhost/system/notes/index.html?root=1"));
        assert!(!admin("tauri://localhost/system/notes/index.html"), "a system app never has admin privileges");
        assert!(!admin("http://tauri.localhost/system/notes/index.html"));
        assert!(!system("tauri://localhost/index.html"));
        assert!(!system("tauri://localhost/systemx/notes.html"));
        assert!(!system("http://csuser.localhost/system/notes/index.html"), "a user app's file at that path isn't a system app");
        assert!(!system("http://tauri.localhost.evil.com/system/notes/index.html"));

        assert!(user("csuser://localhost/x.html"));
        assert!(user("http://csuser.localhost/x.html"));
        assert!(!user("tauri://localhost/index.html"));
        assert!(!user("http://csuser.localhost.evil.com/"));
        assert!(!user("csuser://evil/x.html"));
    }

    #[test]
    fn what_a_window_may_call_is_what_the_capability_files_grant_to_every_window_and_nothing_of_the_admin_apps() {
        let windows = window_commands();
        for command in ["list_secondary_windows", "init_window_tab", "fs_read_file", "sqlite_select", "open_external_site", "filen_cache_list", "save_to_device", "choose_save_location", "export_local_file", "filen_cache_export", "media_url", "open_note_tab", "notify_file_saved", "open_file_as_web_app"] {
            assert!(windows.contains(command), "{command}");
        }
        // What only the admin-app may do (admin.json) is never on the list — nor is anything of Tauri's own plugins.
        for command in granted_commands(include_str!("../capabilities/admin.json")) {
            assert!(!windows.contains(&command), "{command} is the admin-app's");
        }
        for command in ["filen_login", "filen_logout", "delete_app_data", "get_data_folder_info", "fs_root_path", "list_deployable_apps"] {
            assert!(!windows.contains(command), "{command}");
        }
        assert!(windows.iter().all(|c| !c.contains(':') && !c.starts_with("plugin")));
        // Every one of them is a command the app defines (build.rs lists them all: granting one that isn't there is a typo).
        let build = include_str!("../build.rs");
        for command in windows {
            assert!(build.contains(&format!("\"{command}\"")), "{command} is granted to windows but isn't a command of the app");
        }
    }

    #[test]
    fn a_call_is_the_windows_only_if_it_comes_from_the_origin_the_window_is_at() {
        let notes = Url::parse("http://tauri.localhost/system/notes/index.html").unwrap();
        assert!(same_origin("http://tauri.localhost", &notes), "the window's own page");
        assert!(!same_origin("http://csuser.localhost", &notes), "a page of the web apps' origin in a frame of Notes");
        assert!(!same_origin("null", &notes), "a sandboxed frame");
        assert!(!same_origin("http://tauri.localhost.evil.example", &notes) && !same_origin("https://tauri.localhost", &notes) && !same_origin("http://tauri.localhost:81", &notes));
        let user = Url::parse("csuser://localhost/qwer/index1.html").unwrap();
        assert!(same_origin("csuser://localhost", &user) && !same_origin("tauri://localhost", &user));
        assert!(same_origin("http://localhost:1420", &Url::parse("http://localhost:1420/").unwrap()), "the dev server");
    }

    #[test]
    fn at_most_ten_windows_are_open_and_one_that_is_showing_is_only_brought_to_the_front() {
        assert_eq!(MAX_OPEN_WINDOWS, 10, "the limit the person asked for (docs/app-security.md)");
        assert!(has_room(0, false) && has_room(MAX_OPEN_WINDOWS - 1, false), "room up to the tenth");
        assert!(!has_room(MAX_OPEN_WINDOWS, false), "the eleventh doesn't open");
        assert!(!has_room(MAX_OPEN_WINDOWS + 3, false));
        assert!(has_room(MAX_OPEN_WINDOWS, true), "a window that is showing already only comes to the front");
    }

    #[test]
    fn windows_ask_their_questions_with_confirm_dialog_and_the_dialog_plugin_is_the_admin_apps() {
        assert!(window_commands().contains("confirm_dialog"));
        assert!(!window_commands().contains("prompt_guard_status"), "the prompt flag and window count are for Settings");
        let user = include_str!("../capabilities/user-apps.json");
        assert!(!user.contains("dialog:"), "no window may use the dialog plugin: its boxes are outside the prompt rules");
        assert!(include_str!("../capabilities/admin.json").contains("dialog:allow-confirm"));
    }

    #[test]
    fn a_page_knows_its_url_and_title() {
        let user = Page::new(Kind::User, "qwer/index1.html");
        assert_eq!(user.url().unwrap().as_str(), "csuser://localhost/qwer/index1.html");
        assert_eq!(user.title(), "qwer/index1.html");
        let system = Page::new(Kind::System, "system:notes");
        assert_eq!(system.url().unwrap().as_str(), "tauri://localhost/system/notes/index.html");
        assert_eq!(system.title(), "Notes");
        assert!(Page::new(Kind::System, "system:nope").url().is_err());
        assert_eq!(Kind::parse(None).unwrap(), Kind::User);
        assert_eq!(Kind::parse(Some("system")).unwrap(), Kind::System);
        assert!(Kind::parse(Some("other")).is_err());
    }

    #[test]
    fn navigation_urls_use_the_form_the_webview_actually_serves() {
        let url = user_page_url("qwer/index1.html?doc=1#top").unwrap();
        let nav = navigation_url(&url);
        if cfg!(any(windows, target_os = "android")) {
            assert_eq!(nav.as_str(), "http://csuser.localhost/qwer/index1.html?doc=1#top");
        } else {
            assert_eq!(nav, url);
        }
    }

    #[test]
    fn page_urls_are_built_from_the_relative_path() {
        assert_eq!(user_page_url("qwer/index1.html").unwrap().as_str(), "csuser://localhost/qwer/index1.html");
        assert_eq!(admin_page_url().as_str(), "tauri://localhost/index.html");
    }
}
