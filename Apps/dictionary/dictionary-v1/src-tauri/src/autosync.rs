//! Every change made in the app (adding, editing or deleting a language or an entry) is done in Filen
//! too, right after, as the matching operation (see `sync::mirror`). A background worker does them one
//! by one, in the order they were made, so the change itself never waits for the network.
//!
//! - One Filen operation runs at a time: a manual sync waits for the worker and the other way round.
//! - What couldn't be done in Filen (offline, say) isn't lost: any later sync compares every file with
//!   its state at the last sync and finds it. The app shows the failure, with "Retry" (a full sync).
//! - Every operation and sync reports how it went with a `sync-status` event (`SyncStatus`).

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::mpsc;

use crate::sync::{self, Change};
use crate::AppState;

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct SyncStatus {
    /// `syncing`, `synced` or `failed`.
    pub state: &'static str,
    /// For `failed`: what went wrong.
    pub message: Option<String>,
    /// Entries changed on two devices, kept twice (see `sync.rs`).
    pub conflicts: Vec<String>,
    /// The data folder changed (downloads, deletions, conflict copies, a language moved), so what the
    /// screens show may be out of date.
    pub changed_here: bool,
}

pub fn emit_syncing(app: &AppHandle) {
    let _ = app.emit("sync-status", SyncStatus { state: "syncing", ..Default::default() });
}

pub fn emit_outcome(app: &AppHandle, result: &Result<sync::Report, String>) {
    let status = match result {
        Ok(report) => SyncStatus {
            state: if report.errors.is_empty() { "synced" } else { "failed" },
            message: (!report.errors.is_empty()).then(|| report.errors.join("\n")),
            conflicts: report.conflicts.clone(),
            changed_here: report.downloaded + report.deleted_here + report.moved > 0 || !report.conflicts.is_empty(),
        },
        Err(e) => SyncStatus { state: "failed", message: Some(e.clone()), ..Default::default() },
    };
    let _ = app.emit("sync-status", status);
}

/// Starts the worker; changes are handed to it through the returned sender.
pub fn start_worker(app: &AppHandle) -> mpsc::UnboundedSender<Change> {
    let (sender, mut changes) = mpsc::unbounded_channel::<Change>();
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        while let Some(change) = changes.recv().await {
            let state = app.state::<AppState>();
            emit_syncing(&app);
            let result = crate::run_mirror(&app, &state, &change).await;
            emit_outcome(&app, &result);
        }
    });
    sender
}

/// Has a change made here done in Filen too. Nothing happens while no Filen account is connected: the
/// first sync after connecting compares everything anyway.
pub fn after_change(app: &AppHandle, change: Change) {
    let state = app.state::<AppState>();
    if state.settings().filen_email.is_some() {
        let _ = state.changes.send(change);
    }
}
