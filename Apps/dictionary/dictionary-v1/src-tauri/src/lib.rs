//! Ayran Dictionary: a personal dictionary organised by language, kept as plain markdown files in a
//! data folder (chosen by the person, or the default one) that mirrors a Filen folder.
//!
//! - `dictionary`: languages (folder pairs, see `folder_pairs`) and entries (markdown files) on disk.
//! - `cache`: SQLite, for the search index and the sync's bookkeeping only.
//! - `sync`: the two-way sync with Filen; `autosync`: doing each change in Filen as it's made; `filen`: Filen's protocol; `secure_store`: the encrypted
//!   file holding the Filen session, keyed by the Android Keystore.
//! - `settings`: `settings.json` (data folder, Filen folder, which account is connected).
//!
//! Every command is `async`, so none runs on the main thread: on Android, the Keystore and the folder
//! picker are reached by waiting for that thread (see `android_jni`).

mod autosync;
mod cache;
mod dictionary;
mod filen;
mod folder_pairs;
mod folder_picker;
mod fsutil;
mod names;
mod secure_store;
mod settings;
mod sync;

#[cfg(target_os = "android")]
mod android_jni;

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use rusqlite::Connection;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use dictionary::{Entry, EntrySummary, Language};
use settings::Settings;

pub const MAIN_WINDOW: &str = "main";

pub struct AppState {
    /// The default app data folder: settings, the database, the encrypted Filen session, and the
    /// default data folder.
    app_data: PathBuf,
    settings: Mutex<Settings>,
    db: Mutex<Connection>,
    /// Held while the data folder is written to: by each change, and by a sync for one language at a time.
    data_lock: tokio::sync::Mutex<()>,
    session: Mutex<Option<filen::Session>>,
    /// A sync (automatic or manual) is running.
    syncing: AtomicBool,
    /// Hands each change made here to the worker that does it in Filen too (see `autosync`).
    changes: tokio::sync::mpsc::UnboundedSender<sync::Change>,
}

impl AppState {
    fn settings_path(&self) -> PathBuf {
        self.app_data.join("settings.json")
    }

    fn session_path(&self) -> PathBuf {
        self.app_data.join("filen-session.enc")
    }

    fn default_data_folder(&self) -> PathBuf {
        self.app_data.join("dictionary")
    }

    fn settings(&self) -> Settings {
        self.settings.lock().unwrap().clone()
    }

    fn update_settings(&self, change: impl FnOnce(&mut Settings)) -> Result<(), String> {
        let mut settings = self.settings.lock().unwrap();
        let mut updated = settings.clone();
        change(&mut updated);
        settings::save(&self.settings_path(), &updated)?;
        *settings = updated;
        Ok(())
    }

    /// The data folder in use (created if it doesn't exist).
    fn data_folder(&self) -> Result<PathBuf, String> {
        let path = self.settings().data_folder.map(PathBuf::from).unwrap_or_else(|| self.default_data_folder());
        std::fs::create_dir_all(&path).map_err(|e| format!("The data folder {} can't be used: {e}", path.display()))?;
        Ok(path)
    }

    fn db<T>(&self, job: impl FnOnce(&Connection) -> Result<T, String>) -> Result<T, String> {
        let conn = self.db.lock().map_err(|_| "The database is unavailable.".to_string())?;
        job(&conn)
    }

    /// The connected Filen account's session, read from its encrypted file the first time.
    fn session(&self) -> Result<filen::Session, String> {
        if let Some(session) = self.session.lock().unwrap().clone() {
            return Ok(session);
        }
        let stored: filen::StoredSession = secure_store::read_json(&self.session_path())?
            .ok_or_else(|| "Connect a Filen account first (in Settings).".to_string())?;
        let session = stored.into_session()?;
        *self.session.lock().unwrap() = Some(session.clone());
        Ok(session)
    }
}

// ── Settings ──────────────────────────────────────────────────────────────────

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SettingsInfo {
    data_folder: String,
    is_default_folder: bool,
    remote_folder: String,
    /// The connected Filen account's email.
    account: Option<String>,
    platform: &'static str,
}

fn settings_info(state: &AppState) -> Result<SettingsInfo, String> {
    let settings = state.settings();
    Ok(SettingsInfo {
        data_folder: state.data_folder()?.to_string_lossy().into_owned(),
        is_default_folder: settings.data_folder.is_none(),
        remote_folder: settings.remote_folder,
        account: settings.filen_email,
        platform: std::env::consts::OS,
    })
}

#[tauri::command]
async fn get_settings(state: State<'_, AppState>) -> Result<SettingsInfo, String> {
    settings_info(&state)
}

#[tauri::command]
async fn pick_data_folder(app: AppHandle) -> Result<Option<String>, String> {
    folder_picker::pick(&app).await
}

/// Switches to another data folder (`None`: the default one). Nothing is moved or deleted; a sync
/// fills a new folder from Filen.
#[tauri::command]
async fn set_data_folder(state: State<'_, AppState>, path: Option<String>) -> Result<SettingsInfo, String> {
    if state.syncing.load(Ordering::SeqCst) {
        return Err("Wait for the sync to finish first.".to_string());
    }
    let _guard = state.data_lock.lock().await;
    let path = match path {
        Some(path) => Some(settings::check_writable(&PathBuf::from(path.trim()))?.to_string_lossy().into_owned()),
        None => None,
    };
    state.update_settings(|s| s.data_folder = path)?;
    let root = state.data_folder()?;
    let _ = folder_pairs::repair(&root);
    settings_info(&state)
}

#[tauri::command]
async fn set_remote_folder(state: State<'_, AppState>, path: String) -> Result<SettingsInfo, String> {
    if state.syncing.load(Ordering::SeqCst) {
        return Err("Wait for the sync to finish first.".to_string());
    }
    let path = settings::normalize_remote_folder(&path)?;
    state.update_settings(|s| s.remote_folder = path)?;
    settings_info(&state)
}

#[tauri::command]
async fn filen_login(
    state: State<'_, AppState>,
    email: String,
    password: String,
    two_factor_code: Option<String>,
) -> Result<SettingsInfo, String> {
    let stored = filen::login(&email, &password, two_factor_code.as_deref()).await?;
    secure_store::write_json(&state.session_path(), &stored)?;
    let (email, user_id) = (stored.email.clone(), stored.user_id);
    *state.session.lock().unwrap() = Some(stored.into_session()?);
    state.update_settings(|s| {
        s.filen_email = Some(email);
        s.filen_user_id = Some(user_id);
    })?;
    settings_info(&state)
}

#[tauri::command]
async fn filen_logout(state: State<'_, AppState>) -> Result<SettingsInfo, String> {
    if state.syncing.load(Ordering::SeqCst) {
        return Err("Wait for the sync to finish first.".to_string());
    }
    secure_store::delete(&state.session_path())?;
    *state.session.lock().unwrap() = None;
    state.update_settings(|s| {
        s.filen_email = None;
        s.filen_user_id = None;
    })?;
    settings_info(&state)
}

// ── Languages ─────────────────────────────────────────────────────────────────

#[tauri::command]
async fn list_languages(state: State<'_, AppState>) -> Result<Vec<Language>, String> {
    dictionary::list_languages(&state.data_folder()?)
}

#[tauri::command]
async fn create_language(app: AppHandle, state: State<'_, AppState>, name: String, code: String) -> Result<u32, String> {
    let index = {
        let _guard = state.data_lock.lock().await;
        dictionary::create_language(&state.data_folder()?, &name, &code)?
    };
    autosync::after_change(&app, sync::Change::Language { index });
    Ok(index)
}

#[tauri::command]
async fn update_language(app: AppHandle, state: State<'_, AppState>, index: u32, name: String, code: String) -> Result<(), String> {
    {
        let _guard = state.data_lock.lock().await;
        dictionary::update_language(&state.data_folder()?, index, &name, &code)?;
    }
    autosync::after_change(&app, sync::Change::Language { index });
    Ok(())
}

/// Deletes a language here, and in Filen (to Filen's trash). The tombstone lets a later full sync
/// finish the job if Filen can't be reached now.
#[tauri::command]
async fn delete_language(app: AppHandle, state: State<'_, AppState>, index: u32) -> Result<(), String> {
    let guid = {
        let _guard = state.data_lock.lock().await;
        let root = state.data_folder()?;
        state.db(|c| {
            let guid = dictionary::delete_language(c, &root, index)?;
            if let Some(guid) = &guid {
                cache::add_tombstone(c, &root.to_string_lossy(), guid, index)?;
            }
            Ok(guid)
        })?
    };
    if let Some(guid) = guid {
        autosync::after_change(&app, sync::Change::LanguageDeleted { index, guid });
    }
    Ok(())
}

// ── Entries ───────────────────────────────────────────────────────────────────

#[tauri::command]
async fn list_entries(state: State<'_, AppState>, index: u32) -> Result<Vec<EntrySummary>, String> {
    let folder = dictionary::language_folder(&state.data_folder()?, index)?;
    state.db(|c| dictionary::list_entries(c, &folder))
}

#[tauri::command]
async fn search_entries(state: State<'_, AppState>, index: u32, query: String, in_descriptions: bool) -> Result<Vec<String>, String> {
    let folder = dictionary::language_folder(&state.data_folder()?, index)?;
    state.db(|c| dictionary::search(c, &folder, &query, in_descriptions))
}

#[tauri::command]
async fn read_entry(state: State<'_, AppState>, index: u32, file: String) -> Result<Entry, String> {
    dictionary::read_entry(&dictionary::language_folder(&state.data_folder()?, index)?, &file)
}

/// Creates (`file` = `None`) or saves an entry; returns its file name, which changes with the word.
#[tauri::command]
async fn save_entry(
    app: AppHandle,
    state: State<'_, AppState>,
    index: u32,
    file: Option<String>,
    word: String,
    description: String,
) -> Result<String, String> {
    let saved = {
        let _guard = state.data_lock.lock().await;
        let folder = dictionary::language_folder(&state.data_folder()?, index)?;
        state.db(|c| dictionary::save_entry(c, &folder, file.as_deref(), &word, &description))?
    };
    // A renamed word renames the file: the old name goes too.
    let files = std::iter::once(saved.clone()).chain(file.filter(|f| *f != saved)).collect();
    autosync::after_change(&app, sync::Change::Entries { index, files });
    Ok(saved)
}

#[tauri::command]
async fn delete_entry(app: AppHandle, state: State<'_, AppState>, index: u32, file: String) -> Result<(), String> {
    {
        let _guard = state.data_lock.lock().await;
        let folder = dictionary::language_folder(&state.data_folder()?, index)?;
        state.db(|c| dictionary::delete_entry(c, &folder, &file))?;
    }
    autosync::after_change(&app, sync::Change::Entries { index, files: vec![file] });
    Ok(())
}

// ── Sync ──────────────────────────────────────────────────────────────────────

struct SyncFlag<'a>(&'a AtomicBool);

impl Drop for SyncFlag<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

/// Syncs every language (`indexes` = `None`) or the given ones with Filen. Progress messages arrive
/// as `sync-progress` events, the outcome as a `sync-status` event too (see `autosync`).
#[tauri::command]
async fn sync(app: AppHandle, state: State<'_, AppState>, indexes: Option<Vec<u32>>) -> Result<sync::Report, String> {
    autosync::emit_syncing(&app);
    let result = run_sync(&app, &state, indexes.as_deref()).await;
    autosync::emit_outcome(&app, &result);
    result
}

/// One Filen operation at a time (a sync, or a change done in Filen): waits for the running one.
async fn exclusive(state: &AppState) -> SyncFlag<'_> {
    while state.syncing.swap(true, Ordering::SeqCst) {
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    SyncFlag(&state.syncing)
}

/// Does a change made here in Filen too (see `sync::mirror`).
async fn run_mirror(app: &AppHandle, state: &AppState, change: &sync::Change) -> Result<sync::Report, String> {
    let _flag = exclusive(state).await;
    let session = state.session()?;
    let remote_folder = state.settings().remote_folder;
    let root = state.data_folder()?;
    let scope = format!("{}|{}|{}", root.to_string_lossy(), session.user_id, remote_folder);
    let remote = sync::FilenRemote { session, root_path: remote_folder };
    let app = app.clone();
    let progress = move |message: String| {
        let _ = app.emit("sync-progress", message);
    };
    let ctx = sync::Ctx { remote: &remote, db: &state.db, root, scope, progress: &progress };
    sync::mirror(&ctx, &state.data_lock, change).await
}

async fn run_sync(app: &AppHandle, state: &AppState, indexes: Option<&[u32]>) -> Result<sync::Report, String> {
    let _flag = exclusive(state).await;

    let session = state.session()?;
    let remote_folder = state.settings().remote_folder;
    let root = state.data_folder()?;
    let scope = format!("{}|{}|{}", root.to_string_lossy(), session.user_id, remote_folder);
    let remote = sync::FilenRemote { session, root_path: remote_folder };
    let app = app.clone();
    let progress = move |message: String| {
        let _ = app.emit("sync-progress", message);
    };
    let ctx = sync::Ctx { remote: &remote, db: &state.db, root, scope, progress: &progress };
    sync::sync(&ctx, &state.data_lock, indexes).await
}

// ── Start ─────────────────────────────────────────────────────────────────────

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            #[cfg(target_os = "android")]
            android_jni::init(app.handle().clone());

            let app_data = app.path().app_data_dir()?;
            std::fs::create_dir_all(&app_data)?;
            let settings = settings::load(&app_data.join("settings.json"));
            let db = cache::open(&app_data.join("cache.db"))?;
            let state = AppState {
                app_data,
                settings: Mutex::new(settings),
                db: Mutex::new(db),
                data_lock: tokio::sync::Mutex::new(()),
                session: Mutex::new(None),
                syncing: AtomicBool::new(false),
                changes: autosync::start_worker(app.handle()),
            };
            // The folder-pairs rule "every full folder has its .keep" is kept retroactively too.
            if let Ok(root) = state.data_folder() {
                let _ = folder_pairs::repair(&root);
            }
            app.manage(state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_settings,
            pick_data_folder,
            set_data_folder,
            set_remote_folder,
            filen_login,
            filen_logout,
            list_languages,
            create_language,
            update_language,
            delete_language,
            list_entries,
            search_entries,
            read_entry,
            save_entry,
            delete_entry,
            sync,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Ayran Dictionary");
}
