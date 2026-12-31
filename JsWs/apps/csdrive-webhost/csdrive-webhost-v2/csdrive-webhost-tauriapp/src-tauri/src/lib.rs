#[cfg(target_os = "android")]
mod android_jni;
#[cfg(target_os = "android")]
mod android_windows;
mod app_state;
mod appearance;
mod audio_transcode;
mod ayran_global;
mod ayran_tags;
mod html_to_markdown;
mod pdf_convert;
mod code_snippets;
mod config;
mod data_location;
mod deployable_apps;
mod device_files;
mod external_sites;
mod file_serving;
mod files_cache;
mod filen;
mod filen_cache;
mod folder_pairs;
mod fs_commands;
mod fs_scope;
mod fs_upload;
mod help_docs;
mod hosted_top_bar;
mod internal_clipboard;
mod ipc;
mod link_navigation;
mod local_branch_commands;
mod layout;
mod logging;
mod markdown;
mod note_viewer_script;
mod notes_pages;
mod page_dialogs;
mod picked_roots;
mod prompt_guard;
mod secure_store;
mod secondary_windows;
mod sqlite_db;
mod system_apps;
mod top_bar;
mod user_action;
mod user_events;
mod video_transcode;
mod window_accelerators;
mod window_geometry;
mod window_host;
mod window_scripts;

use std::path::{Path, PathBuf};

use tauri::http::{header::CONTENT_TYPE, Request, Response, StatusCode};
use tauri::webview::NewWindowResponse;
use tauri::{Manager, Url, WebviewUrl, WebviewWindowBuilder};

pub(crate) const USER_PROTOCOL: &str = "csuser";

/// The Content-Security-Policy for every page. It's written once, in `tauri.conf.json`
/// (`app.security.csp`): Tauri applies it to the admin-app's own pages, and `respond`
/// sends the very same string with every page we serve to the web apps. Under it no
/// script in any window can talk to the network: the only things `connect-src` allows are
/// the window's own origin (its own files), the IPC channel to this backend (`ipc:` /
/// `http://ipc.localhost`, depending on the OS), in-memory `data:`/`blob:` URLs, and — the
/// same exception `img-src`/`media-src` already carry for Notes' viewer and thumbnails —
/// this app's own web-app origin (`csuser:`/`http://csuser.localhost`), so a *system app*
/// can `fetch()` a user-origin file's bytes itself (the pdf-viewer system app does, for
/// PDF.js's own range-based loading of a PDF — see `pdf_convert.rs`) rather than only being
/// able to show one as an `<img>`/`<video>` element. Everything else is locked to the same
/// origin or in-memory sources too, so fonts/scripts/frames can't be used to reach out
/// either (nor can forms). Inline scripts and styles stay allowed, since web apps commonly
/// are one self-contained file.
pub(crate) fn content_security_policy<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> String {
    app.config()
        .app
        .security
        .csp
        .as_ref()
        .map(|csp| csp.to_string())
        // Never serve a page without one, even if the config were ever edited to drop it.
        .unwrap_or_else(|| "default-src 'none'".to_string())
}

/// CSP doesn't cover navigating the window itself (`location.href = "https://…"`
/// would ship data out in the URL, and leave our CSP behind), so windows may only
/// ever be at our own pages, and only those their kind needs: a web app's window at web apps' pages
/// (`csuser`), a system app's at system apps' pages, and the main window at the admin-app's.
fn is_internal_url(url: &Url, allowed: window_host::Allowed) -> bool {
    (allowed.user && window_host::is_user_url(url))
        || (allowed.system && window_host::is_system_url(url))
        || (allowed.admin && window_host::is_admin_url(url))
}

/// What a window's navigation to `url` does.
#[derive(Debug, PartialEq)]
pub(crate) enum Nav {
    /// It goes ahead.
    Allow,
    /// The link goes to the OS browser; the window stays where it is.
    Browser,
    /// A link (or an address the page asked for) to another page of the app's own kind: the window stays where it is
    /// and the person is asked what to do with it (`link_navigation`).
    Request,
    /// Nothing happens.
    Block,
}

/// Whether `url` is the page `own` (the same path and query; a fragment is not part of it).
pub(crate) fn same_page(url: &Url, own: &Url) -> bool {
    url.path() == own.path() && url.query() == own.query()
}

/// The rule for a window's navigations. A link to the web goes to the browser. Of our own pages a window may
/// be at the ones its kind needs (`is_internal_url`) — and, when it has a page of its own (`own`: a web app's or
/// system app's window), **only that page**: a web app can't move itself to another page of ours — by a link,
/// `location.href`, a redirect, `history.pushState` — any more than it can change its address without navigating (see
/// `code_snippets::FROZEN_ADDRESS_INIT_SCRIPT`). Reloading it is going to the same address, which is allowed. What a
/// *web app's* page asks for by such a navigation is a `Nav::Request`: nothing happens until the person has chosen what
/// to do with it (`link_navigation`); a system app's window just refuses.
pub(crate) fn navigation_verdict(url: &Url, allowed: window_host::Allowed, own: Option<&Url>) -> Nav {
    if is_internal_url(url, allowed) {
        return match own {
            // Another page of a *web app's* kind is a request the person decides on; a system app's window never moves.
            Some(own) if !same_page(url, own) => {
                if allowed.user && window_host::is_user_url(url) {
                    Nav::Request
                } else {
                    Nav::Block
                }
            }
            _ => Nav::Allow,
        };
    }
    // Our own origins (the admin-app, another kind's pages, the IPC name) are never for the browser.
    if matches!(url.scheme(), "http" | "https") && !window_host::is_own_origin(url) {
        Nav::Browser
    } else {
        Nav::Block
    }
}

/// What a web app's or system app's window is at, and who hears of a request it makes for another page: the window's
/// navigation rule reads `url` each time (it changes when the person opens a link in the window's tab — see
/// `link_navigation`), and `on_request` is called with an address the page asked to go to (`Nav::Request`).
#[derive(Clone)]
pub(crate) struct OwnPage {
    pub url: std::sync::Arc<std::sync::Mutex<Url>>,
    pub on_request: std::sync::Arc<dyn Fn(Url) + Send + Sync>,
}

/// Applies the network lockdown to a window under construction.
///
/// `allowed`: which pages the window may be at (see `is_internal_url`). `own`: the one page a window that
/// never moves itself may be at (see `navigation_verdict`); `None` for the main window (the admin-app).
pub(crate) fn lock_down_navigation<R: tauri::Runtime>(
    builder: WebviewWindowBuilder<'_, R, impl Manager<R>>,
    allowed: window_host::Allowed,
    own: Option<OwnPage>,
) -> WebviewWindowBuilder<'_, R, impl Manager<R>> {
    let frozen = own.is_some();
    let own_for_windows = own.clone();
    let builder = builder
        .on_navigation(move |url| {
            let current = own.as_ref().map(|own| own.url.lock().unwrap().clone());
            // What a window may be at follows the page it is at: a system app's window that shows a web page in one of its tabs
            // has a web page's rules (links to other pages of the app are put to the person), and back on its own page its own.
            let allowed = current
                .as_ref()
                .map_or(allowed, |page| window_host::Allowed { user: window_host::is_user_url(page), system: window_host::is_system_url(page), admin: false });
            match navigation_verdict(url, allowed, current.as_ref()) {
                Nav::Allow => true,
                Nav::Browser => {
                    external_sites::open_in_browser(url);
                    false
                }
                Nav::Request => {
                    if let Some(own) = &own {
                        (own.on_request)(url.clone());
                    }
                    false
                }
                Nav::Block => false,
            }
        })
        .on_new_window(move |url, _features| {
            // A link that wants a window of its own (`target=_blank`, `window.open`): to the web, the browser; to another
            // page of ours, the same question as for any other link.
            let user_page = own_for_windows.as_ref().is_some_and(|own| window_host::is_user_url(&own.url.lock().unwrap()));
            match &own_for_windows {
                Some(own) if user_page && window_host::is_user_url(&url) => (own.on_request)(url),
                _ => external_sites::open_in_browser(&url),
            }
            NewWindowResponse::Deny
        });
    let builder = if frozen {
        builder
            .initialization_script(code_snippets::FROZEN_ADDRESS_INIT_SCRIPT)
            .initialization_script(code_snippets::DIALOGS_INIT_SCRIPT)
            // An html page opened from Notes gets a top bar (`hosted_top_bar`); the script leaves every other page alone.
            .initialization_script(hosted_top_bar::script())
    } else {
        builder
    };
    // Publishes the Android system-bar insets to the page as CSS variables (see `code_snippets`).
    #[cfg(mobile)]
    let builder = builder.initialization_script(code_snippets::SAFE_AREA_INIT_SCRIPT);
    builder
}

pub(crate) fn respond(status: StatusCode, content_type: &str, body: Vec<u8>, csp: &str) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(CONTENT_TYPE, content_type)
        .header("Content-Security-Policy", csp)
        .body(body)
        .unwrap()
}

/// A file's bytes as a response — a markdown file is not sent as it is but as the page it becomes (see markdown.rs).
pub(crate) fn respond_bytes(name: &Path, data: Vec<u8>, csp: &str) -> Response<Vec<u8>> {
    if markdown::is_markdown(name) {
        let file_name = name.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        let page =
            markdown::render_page(&String::from_utf8_lossy(&data), &file_name, &ayran_tags::current(), &ayran_global::current());
        return respond(StatusCode::OK, "text/html; charset=utf-8", page.into_bytes(), csp);
    }
    respond(StatusCode::OK, content_type_for(name), data, csp)
}

pub(crate) fn respond_text(status: StatusCode, message: &str, csp: &str) -> Response<Vec<u8>> {
    respond(status, "text/plain; charset=utf-8", message.as_bytes().to_vec(), csp)
}

/// Serves `request_path` from inside `base_dir` (whole, or the piece a range asks for — see `file_serving`).
/// The actual read runs off the async runtime's own worker threads (`respond_file_blocking`'s own doc
/// comment says why); this function is `async` only for that reason.
async fn serve_file(base_dir: &Path, request_path: &str, default_document: &str, meta: &file_serving::RequestMeta, csp: &str) -> Response<Vec<u8>> {
    match resolve_file_in(base_dir, request_path, default_document) {
        Some(file_path) => file_serving::respond_file_blocking(file_path, meta, csp).await,
        None => respond_text(StatusCode::FORBIDDEN, "Forbidden", csp),
    }
}

pub(crate) fn content_type_for(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "html" | "htm" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "json" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "ico" => "image/x-icon",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "bmp" => "image/bmp",
        "mp4" | "m4v" => "video/mp4",
        "webm" => "video/webm",
        "ogv" => "video/ogg",
        "mov" => "video/quicktime",
        "mkv" => "video/x-matroska",
        "mp3" => "audio/mpeg",
        "m4a" => "audio/mp4",
        "aac" => "audio/aac",
        "wav" => "audio/wav",
        "oga" | "ogg" | "opus" => "audio/ogg",
        "flac" => "audio/flac",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

/// Resolves a request path against `base_dir` (the `user` folder, for `csuser://`),
/// rejecting attempts to escape it (e.g. via `..`) since the served content is
/// arbitrary user-authored HTML/JS.
fn resolve_file_in(base_dir: &Path, request_path: &str, default_document: &str) -> Option<PathBuf> {
    let relative = request_path.trim_start_matches('/');
    let relative = if relative.is_empty() {
        default_document
    } else {
        relative
    };

    let candidate = base_dir.join(relative);
    let canonical_base_dir = base_dir.canonicalize().ok()?;
    let canonical_candidate = candidate.canonicalize().ok()?;

    if canonical_candidate.starts_with(&canonical_base_dir) {
        Some(canonical_candidate)
    } else {
        None
    }
}

/// The answer to a request for `path` (decoded) on the web apps' origin: a file of the user folder, or — in the reserved
/// `/@…` space — a picked folder's or a Filen account's (see `notes_pages`). Used by the `csuser` protocol and, on Android,
/// by the windows' own WebViews (`android_windows`).
pub(crate) async fn serve_user_path(app: &tauri::AppHandle, path: &str, meta: &file_serving::RequestMeta) -> Response<Vec<u8>> {
    let csp = content_security_policy(app);
    match notes_pages::parse_special(path) {
        // The user folder, as ever.
        None => {
            let data_dir = data_location::effective_data_dir(app).expect("failed to resolve app data dir");
            serve_file(&layout::user_dir(&data_dir), path, "index.html", meta, &csp).await
        }
        Some(Err(())) => respond_text(StatusCode::FORBIDDEN, "Forbidden", &csp),
        Some(Ok(special)) => notes_pages::serve(app, special, meta, &csp).await,
    }
}

/// The whole app. `main.rs` (desktop) and the generated Android/iOS glue both call this.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        // Only Rust uses it (a link's address copied from the prompt — `link_navigation`): no capability grants a page its
        // commands.
        .plugin(tauri_plugin_clipboard_manager::init())
        .invoke_handler(tauri::generate_handler![
            secondary_windows::list_secondary_windows,
            secondary_windows::open_new_secondary_window,
            secondary_windows::add_secondary_window_entry,
            secondary_windows::reopen_secondary_window,
            secondary_windows::close_secondary_window,
            secondary_windows::suspend_secondary_window,
            secondary_windows::close_all_secondary_windows,
            secondary_windows::suspend_all_secondary_windows,
            secondary_windows::focus_secondary_window,
            secondary_windows::reload_secondary_window,
            secondary_windows::reload_tab,
            secondary_windows::show_top_bar,
            secondary_windows::set_top_bar_hidden,
            hosted_top_bar::hosted_top_bar_info,
            secondary_windows::window_go_back,
            secondary_windows::focus_admin_window,
            video_transcode::video_transcode_begin,
            video_transcode::video_transcode_progress,
            video_transcode::video_transcode_status,
            video_transcode::video_transcode_delete,
            video_transcode::video_transcode_export,
            video_transcode::video_playability,
            audio_transcode::audio_transcode_begin,
            audio_transcode::audio_transcode_progress,
            audio_transcode::audio_transcode_status,
            audio_transcode::audio_transcode_delete,
            audio_transcode::audio_transcode_export,
            secondary_windows::list_tags,
            secondary_windows::add_window_tag,
            secondary_windows::update_window_tag,
            secondary_windows::reorder_window_tags,
            secondary_windows::remove_window_tag,
            secondary_windows::init_window_tab,
            secondary_windows::update_tab_resource,
            secondary_windows::submit_resource_icons,
            secondary_windows::create_tab_group,
            secondary_windows::rename_tab_group,
            secondary_windows::add_blank_tab,
            secondary_windows::clone_tab,
            secondary_windows::activate_tab,
            secondary_windows::add_window_tab,
            secondary_windows::close_tab,
            secondary_windows::delete_tab_group,
            secondary_windows::move_tab_to_group,
            notes_pages::open_file_as_web_app,
            notes_pages::open_related_web_app,
            notes_pages::notify_file_saved,
            notes_pages::sync_scroll_to_line,
            notes_pages::sync_scroll_nudge,
            notes_pages::sync_refresh_without_scroll,
            notes_pages::sync_show_top_bar,
            notes_pages::media_url,
            notes_pages::open_note_tab,
            notes_pages::note_tab_state,
            notes_pages::note_tab_action,
            internal_clipboard::internal_clipboard_list,
            internal_clipboard::internal_clipboard_peek,
            internal_clipboard::internal_clipboard_push,
            internal_clipboard::internal_clipboard_pop,
            internal_clipboard::internal_clipboard_set_all,
            internal_clipboard::internal_clipboard_clear,
            external_sites::open_external_site,
            external_sites::open_web_address,
            prompt_guard::confirm_dialog,
            prompt_guard::alert_dialog,
            #[cfg(windows)]
            page_dialogs::windows_impl::prompt_dialog_info,
            #[cfg(windows)]
            page_dialogs::windows_impl::prompt_dialog_answer,
            prompt_guard::prompt_guard_status,
            logging::get_log_level,
            logging::set_log_level,
            logging::get_log_file_info,
            logging::read_log_tail,
            logging::export_log_file,
            appearance::get_appearance,
            ayran_tags::get_ayran_tag_config,
            ayran_tags::set_ayran_tag_config,
            ayran_global::get_ayran_global_name,
            ayran_global::set_ayran_global_name,
            user_action::user_action_launch,
            user_action::user_action_close,
            user_action::user_action_status,
            user_action::user_action_scope_left,
            user_action::user_action_context,
            user_events::send_user_event,
            filen_cache::filen_cache_hard_refresh,
            filen_cache::filen_cache_clear_item,
            filen_cache::filen_cache_clear_items,
            app_state::get_window_state,
            app_state::set_window_state,
            app_state::get_tab_state,
            app_state::set_tab_state,
            picked_roots::root_guid,
            local_branch_commands::local_branches,
            local_branch_commands::local_branch_create,
            local_branch_commands::local_branch_discard,
            local_branch_commands::local_branch_clear_cache,
            local_branch_commands::local_branch_changes,
            local_branch_commands::local_branch_commit,
            local_branch_commands::local_branch_list,
            local_branch_commands::local_branch_read,
            local_branch_commands::local_branch_write,
            local_branch_commands::local_branch_mkdir,
            local_branch_commands::local_branch_rm,
            local_branch_commands::local_branch_rename,
            local_branch_commands::local_branch_version,
            local_branch_commands::local_branch_check_version,
            local_branch_commands::local_branch_rebase,
            local_branch_commands::local_branch_checkout,
            local_branch_commands::local_branch_release,
            local_branch_commands::local_branch_put_from_path,
            local_branch_commands::local_branch_copy_to,
            local_branch_commands::local_branch_export,
            local_branch_commands::local_thumb_get,
            local_branch_commands::local_thumb_put,
            local_branch_commands::local_branch_upload_begin,
            local_branch_commands::local_branch_upload_finish,
            appearance::set_appearance,
            appearance::set_appearance_rotation,
            appearance::list_themes,
            appearance::list_theme_catalog,
            appearance::list_custom_themes,
            appearance::save_custom_theme,
            appearance::delete_custom_theme,
            appearance::get_key_colors,
            appearance::get_default_key_colors,
            appearance::set_key_colors,
            appearance::list_saved_key_color_lists,
            appearance::save_key_color_list,
            appearance::delete_key_color_list,
            external_sites::reopen_external_site,
            external_sites::focus_external_site,
            external_sites::suspend_external_site,
            external_sites::close_external_site,
            app_state::get_global_setting,
            app_state::set_global_setting,
            system_apps::list_system_apps,
            app_state::get_app_state,
            app_state::set_app_state,
            code_snippets::get_code_snippets,
            device_files::save_to_device,
            fs_commands::fs_read_dir,
            fs_commands::fs_read_dir_detailed,
            fs_commands::fs_stat,
            fs_commands::fs_exists,
            fs_commands::fs_read_file,
            fs_commands::fs_write_file,
            fs_commands::fs_mkdir,
            pdf_convert::pdf_convert_to_html,
            html_to_markdown::html_convert_to_markdown,
            secondary_windows::open_pdf_viewer_window,
            fs_commands::fs_remove,
            fs_commands::fs_rename,
            fs_commands::fs_root_path,
            fs_commands::fs_copy,
            fs_upload::fs_upload_begin,
            fs_upload::fs_upload_chunk,
            fs_upload::fs_upload_finish,
            fs_upload::fs_upload_abort,
            device_files::choose_save_location,
            filen_cache::filen_cache_account,
            filen_cache::filen_cache_set_interval,
            filen_cache::filen_cache_clear,
            filen_cache::filen_cache_list,
            filen_cache::filen_cache_read,
            filen_cache::filen_cache_write,
            filen_cache::filen_cache_thumb_get,
            filen_cache::filen_cache_thumb_put,
            filen_cache::filen_cache_mkdir,
            filen_cache::filen_cache_rm,
            filen_cache::filen_cache_rename,
            filen_cache::filen_cache_branches,
            filen_cache::filen_cache_create_branch,
            filen_cache::filen_cache_branch_changes,
            filen_cache::filen_cache_commit_branch,
            filen_cache::filen_cache_discard_branch,
            filen_cache::filen_cache_clear_branch_cache,
            filen_cache::filen_cache_version,
            filen_cache::filen_cache_download_progress,
            filen_cache::filen_cache_download_error,
            filen_cache::filen_cache_check_version,
            filen_cache::filen_cache_rebase,
            filen_cache::filen_cache_set_locked,
            filen_cache::filen_cache_checkout,
            filen_cache::filen_cache_release,
            filen_cache::filen_cache_upload_begin,
            filen_cache::filen_cache_upload_chunk,
            filen_cache::filen_cache_upload_finish,
            filen_cache::filen_cache_upload_abort,
            filen_cache::filen_cache_seed_begin,
            filen_cache::filen_cache_seed_chunk,
            filen_cache::filen_cache_seed_finish,
            filen_cache::filen_cache_seed_abort,
            filen_cache::filen_cache_upload_from_path,
            filen_cache::filen_cache_download_to,
            filen_cache::filen_cache_export,
            device_files::export_local_file,
            picked_roots::pick_folder,
            picked_roots::list_picked_roots,
            picked_roots::remove_picked_root,
            data_location::get_data_folder_info,
            data_location::pick_and_set_custom_data_folder,
            data_location::reset_data_folder_to_default,
            data_location::clear_custom_data_folder_contents,
            data_location::delete_app_data,
            deployable_apps::list_deployable_apps,
            deployable_apps::get_deployable_app_html,
            help_docs::get_keyboard_shortcuts_html,
            help_docs::get_codec_help_html,
            sqlite_db::sqlite_load,
            sqlite_db::sqlite_close,
            sqlite_db::sqlite_execute,
            sqlite_db::sqlite_select,
            filen::filen_list_accounts,
            filen::filen_login,
            filen::filen_logout,
            filen::filen_readdir,
            filen::filen_stat,
            filen::filen_read_file,
            filen::filen_write_file,
            filen::filen_mkdir,
            filen::filen_rm,
            filen::filen_rename,
        ])
        .register_asynchronous_uri_scheme_protocol(USER_PROTOCOL, |ctx, request: Request<Vec<u8>>, responder| {
            let app = ctx.app_handle().clone();
            let path = percent_encoding::percent_decode_str(request.uri().path()).decode_utf8_lossy().into_owned();
            let meta = file_serving::RequestMeta::of(request.headers());
            // (A picked folder or a Filen account may have to be fetched, so not on this thread.)
            tauri::async_runtime::spawn(async move {
                responder.respond(serve_user_path(&app, &path, &meta).await);
            });
        })
        .on_window_event(|window, event| {
            // Closing the main window first suspends every secondary window (see the function).
            #[cfg(desktop)]
            if window.label() == window_host::MAIN_WINDOW_LABEL {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    secondary_windows::main_window_close_requested(window.app_handle(), api);
                }
            }
            #[cfg(mobile)]
            let _ = (window, event);
        })
        .setup(|app| {
            #[cfg(target_os = "android")]
            android_jni::init(app.handle().clone());

            // The admin-app's own window, built *first* — before anything below that can read the encrypted
            // data-location pointer file (`effective_data_dir`, next). On Android, decrypting it needs the
            // Keystore-backed key, which goes through the *main window's* own JNI bridge (`secure_store`'s
            // Android `resolve_key` -> `android_jni::on_activity`, which needs `app.get_webview_window(...)` to
            // find something) — and this window used to be built at the very end of `.setup()`, so every read
            // attempted before that point failed outright with "The main window isn't available" (confirmed live:
            // even waiting many seconds for it inside `on_activity` never helped, because the window build call
            // itself hadn't run yet — no amount of waiting *before* a later line in the same synchronous closure
            // makes that line execute sooner). `read_custom_dir` treats every failure as "no custom folder set",
            // so a configured custom folder was silently ignored at real startup — `admin`/`user`/`files` were
            // created under the *default* location regardless — while a command invoked once the app was fully up
            // (by definition, after `.setup()` had long since returned and the window really existed) read the
            // same pointer file successfully and reported the custom path, contradicting where things actually
            // live. Building the window here is safe: `lock_down_navigation`'s callbacks only touch app-managed
            // state when a navigation actually happens, never synchronously during `.build()`, and the page itself
            // only starts calling commands well after `.setup()` has returned control to Tauri's event loop.
            let main_window = lock_down_navigation(
                WebviewWindowBuilder::new(app, window_host::MAIN_WINDOW_LABEL, WebviewUrl::App("index.html".into())),
                window_host::Allowed { user: false, system: false, admin: true },
                None,
            );
            #[cfg(desktop)]
            let main_window = main_window
            .title("Ayran CsDrive WebHost")
            .inner_size(1024.0, 768.0)
            // Shown once its remembered place and size are put back (`window_geometry`, below, after the database).
            .visible(false)
            // wry registers its own IDropTarget on the WebView2 child window (for OS
            // file drops) unless this is off, which prevents WebView2/Chromium's own
            // internal HTML5 drag-and-drop from ever receiving drag events on
            // Windows — permanently showing a "not allowed" cursor and the drop
            // never landing. `drag_and_drop(false)` (window-level, OS file drops
            // onto the window) alone is NOT enough; `disable_drag_drop_handler()`
            // (webview-level) is the one that actually stops wry's own handler —
            // both are documented as "required to use HTML5 drag and drop on
            // Windows," but only the webview one is.
            .drag_and_drop(false)
            .disable_drag_drop_handler();
            let main_window = main_window.build()?;
            // Keeps a bare Alt press from stealing focus to the window's own system menu (see the module doc).
            window_accelerators::install(&main_window);

            let app_data_dir = data_location::effective_data_dir(app.handle())?;
            let admin_dir = layout::admin_dir(&app_data_dir);
            let user_dir = layout::user_dir(&app_data_dir);
            // Always ensure both exist, regardless of which (if either) files
            // inside them are missing.
            std::fs::create_dir_all(&admin_dir)?;
            std::fs::create_dir_all(&user_dir)?;

            // Before the database — nothing this early can yet know a persisted level, so it starts at
            // logging::DEFAULT_LEVEL; apply_persisted_level (right after the pool opens) picks up what
            // Settings/Dev Tools last chose.
            logging::init(&app_data_dir)?;

            let pool = tauri::async_runtime::block_on(secondary_windows::init_db(&admin_dir))?;
            tauri::async_runtime::block_on(app_state::ensure_schema(&pool))?;
            tauri::async_runtime::block_on(filen::ensure_schema(&pool))?;
            tauri::async_runtime::block_on(picked_roots::ensure_schema(&pool))?;
            tauri::async_runtime::block_on(window_geometry::ensure_schema(&pool))?;
            tauri::async_runtime::block_on(window_geometry::load(&pool));
            tauri::async_runtime::block_on(logging::apply_persisted_level(&pool));
            app.manage(app_state::AppDbState { pool: pool.clone() });
            app.manage(secondary_windows::SecondaryWindowsState::new(pool));
            app.manage(sqlite_db::SqliteState::default());
            app.manage(filen::FilenState::default());
            app.manage(external_sites::ExternalSites::default());
            app.manage(user_action::UserActions::default());
            app.manage(user_events::UserEventLimiter::default());
            app.manage(internal_clipboard::InternalClipboard::default());
            app.manage(device_files::ExportState::default());
            app.manage(filen_cache::UploadSessions::default());
            app.manage(filen_cache::SeedSessions::default());
            app.manage(fs_upload::LocalUploads::new(layout::files_dir(&app_data_dir).join(layout::FILES_LOCAL_UPLOADS_FOLDER)));
            app.manage(video_transcode::TranscodeJobs::default());
            app.manage(audio_transcode::AudioTranscodeJobs::default());
            // The Notes app's cache of Filen accounts and branches: the `files` folder and its database.
            app.manage(tauri::async_runtime::block_on(files_cache::Cache::open(&layout::files_dir(&app_data_dir)))?);

            window_host::init(app.handle());
            // Every window's maximized state, place and size, remembered (see the module doc).
            #[cfg(desktop)]
            {
                window_geometry::start_writer(app.handle());
                window_geometry::restore_and_track(&main_window, window_geometry::MAIN_KEY);
            }
            appearance::init(app.handle());
            ayran_tags::init(app.handle());
            ayran_global::init(app.handle());

            // What the file commands and SQLite may touch (see `fs_scope.rs`): the user folder, always;
            // never the app's own database and secrets; and the folders picked in earlier sessions.
            let fs_scope = fs_scope::FsScope::new();
            fs_scope.allow_fixed_as("user", &user_dir);
            for protected in data_location::protected_paths(app.handle())? {
                fs_scope.deny(&protected);
            }
            picked_roots::allow_saved(&app.state::<app_state::AppDbState>().pool, &fs_scope);
            app.manage(fs_scope);

            Ok(())
        })
;

    builder
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Every video extension the frontend recognizes as playable media (`lib/media.ts`'s `mediaKindOf`,
    /// `video: ['mp4', 'm4v', 'webm', 'ogv', 'mov', 'mkv']`) must get a real video `Content-Type` here —
    /// anything that falls through to `application/octet-stream` makes WebView2's `<video>` element treat
    /// the response as an opaque, non-streamable blob rather than ranged media, which for a large file can
    /// mean fetching (or appearing to hang on) the whole thing before anything shows. Reported live:
    /// `.mkv` was the one extension missing from this table — opening even a local 2.7 GB `.mkv` left the
    /// viewer's window black and completely unresponsive, before the person had even pressed play.
    #[test]
    fn every_recognized_video_extension_gets_a_real_video_content_type() {
        for ext in ["mp4", "m4v", "webm", "ogv", "mov", "mkv"] {
            let ct = content_type_for(Path::new(&format!("file.{ext}")));
            assert!(ct.starts_with("video/"), "{ext} got {ct:?}, not a video/* content type");
        }
    }

    #[test]
    fn a_web_app_stays_on_its_own_page_and_links_to_the_web_go_to_the_browser() {
        let url = |u: &str| Url::parse(u).unwrap();
        let user = window_host::Allowed::for_kind(window_host::Kind::User);
        let own = url("http://csuser.localhost/qwer/index1.html");
        let verdict = |u: &str| navigation_verdict(&url(u), user, Some(&own));
        assert_eq!(verdict("http://csuser.localhost/qwer/index1.html"), Nav::Allow, "a reload");
        assert_eq!(verdict("http://csuser.localhost/qwer/index1.html#section"), Nav::Allow, "an in-page link");
        assert_eq!(verdict("http://csuser.localhost/qwer/index2.html"), Nav::Request, "another page of the same folder");
        assert_eq!(verdict("http://csuser.localhost/qwer/index1.html?file=x"), Nav::Request, "the same page at another address");
        assert_eq!(verdict("http://tauri.localhost/index.html"), Nav::Block, "the admin-app");
        assert_eq!(verdict("https://example.com/a?b=c"), Nav::Browser);
        assert_eq!(verdict("http://localhost:3000/"), Nav::Browser);
        assert_eq!(verdict("javascript:alert(1)"), Nav::Block);
        assert_eq!(verdict("data:text/html,x"), Nav::Block);
        assert_eq!(verdict("file:///C:/Windows/win.ini"), Nav::Block);
        // A system app's window never moves: another page of its kind is refused, not asked about.
        let system = window_host::Allowed::for_kind(window_host::Kind::System);
        let notes = url("http://tauri.localhost/system/notes/index.html");
        assert_eq!(navigation_verdict(&url("http://tauri.localhost/system/other/index.html"), system, Some(&notes)), Nav::Block);
        assert_eq!(navigation_verdict(&url("http://tauri.localhost/system/notes/index.html#x"), system, Some(&notes)), Nav::Allow);
        // A window that has no page of its own (the main window) moves between the pages it may be at.
        let main = window_host::Allowed { user: true, system: true, admin: true };
        assert_eq!(navigation_verdict(&url("http://csuser.localhost/qwer/index2.html"), main, None), Nav::Allow);
        assert_eq!(navigation_verdict(&url("https://example.com/"), main, None), Nav::Browser);
    }

    fn internal(url: &str, allowed: window_host::Allowed) -> bool {
        is_internal_url(&Url::parse(url).unwrap(), allowed)
    }

    #[test]
    fn windows_may_only_navigate_within_our_own_pages_of_their_kind() {
        use window_host::{Allowed, Kind};
        let user = Allowed::for_kind(Kind::User);
        let system = Allowed::for_kind(Kind::System);
        let main = Allowed { user: true, system: true, admin: true };

        for allowed in [user, system, main] {
            assert!(!internal("https://example.com/", allowed));
            assert!(!internal("http://example.com/", allowed));
            assert!(!internal("http://csuser.localhost.evil.com/", allowed));
            assert!(!internal("http://evilcsuser.localhost/", allowed));
            assert!(!internal("http://localhost/", allowed));
            assert!(!internal("data:text/html,<script>alert(1)</script>", allowed));
            assert!(!internal("blob:http://csuser.localhost/1234", allowed));
            assert!(!internal("file:///C:/Windows/win.ini", allowed));
            assert!(!internal("about:blank", allowed));
        }
        let (web_app, system_app, admin_app) =
            ("http://csuser.localhost/qwer/index1.html", "http://tauri.localhost/system/notes/index.html", "http://tauri.localhost/index.html");

        // A web app's window stays with web apps; a system app's with system apps.
        assert!(internal(web_app, user) && !internal(system_app, user) && !internal(admin_app, user));
        assert!(internal(system_app, system) && !internal(web_app, system) && !internal(admin_app, system));
        // The main window (all there is on Android) may be at any of them.
        assert!(internal(web_app, main) && internal(system_app, main) && internal(admin_app, main));
        assert!(internal("csuser://localhost/qwer/index1.html", user));
        assert!(internal("tauri://localhost/system/notes/index.html", system));
        assert!(!internal("tauri://localhost/index.html", user));
    }

    /// The policy lives in `tauri.conf.json`, so that is what's checked.
    #[test]
    fn the_csp_never_names_an_external_host_or_scheme() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let security = &conf["app"]["security"];
        for (key, extra_allowed) in [("csp", None), ("devCsp", Some("ws://localhost:1420"))] {
            let policy = security[key].as_str().unwrap_or_else(|| panic!("app.security.{key} must be set"));
            for directive in policy.split(';').map(str::trim) {
                // The app's own web-app origin may be loaded as a picture, as media (Notes' viewer and thumbnails), or
                // fetched directly (PDF.js's own loading of a PDF, in the pdf-viewer system app) — and only so.
                let shows_files = directive.starts_with("img-src ") || directive.starts_with("media-src ") || directive.starts_with("connect-src ");
                for source in directive.split_whitespace().skip(1) {
                    let allowed = matches!(
                        source,
                        "'none'" | "'self'" | "'unsafe-inline'" | "data:" | "blob:" | "ipc:" | "http://ipc.localhost"
                    ) || Some(source) == extra_allowed
                        || (shows_files && matches!(source, "csuser:" | "http://csuser.localhost"));
                    assert!(allowed, "unexpected source \"{source}\" in {key}: \"{directive}\"");
                }
            }
            assert!(policy.contains("default-src 'none'"), "{key}");
            assert!(policy.contains("connect-src 'self' data: blob: ipc: http://ipc.localhost"), "{key}");
            assert!(policy.contains("form-action 'none'"), "{key}");
        }
        assert!(!security["csp"].as_str().unwrap().contains("ws:"), "only the dev policy may allow the dev server's websocket");
    }

    #[test]
    fn every_response_carries_the_csp() {
        let dir = std::env::temp_dir().join(format!("csdrive-serve-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("index.html"), "<h1>hi</h1>").unwrap();

        for (path, status) in [("/index.html", StatusCode::OK), ("/", StatusCode::OK), ("/missing.html", StatusCode::FORBIDDEN), ("/../x", StatusCode::FORBIDDEN)] {
            let response = tauri::async_runtime::block_on(serve_file(&dir, path, "index.html", &file_serving::RequestMeta::default(), "default-src 'none'"));
            assert_eq!(response.status(), status, "{path}");
            assert_eq!(
                response.headers().get("Content-Security-Policy").and_then(|v| v.to_str().ok()),
                Some("default-src 'none'"),
                "{path}"
            );
        }
        let _ = std::fs::remove_dir_all(&dir);
    }
}
