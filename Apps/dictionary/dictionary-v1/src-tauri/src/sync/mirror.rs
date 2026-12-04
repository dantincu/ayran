//! Each change made in the app, done in Filen too, as the matching operation on just what it touched:
//! saving an entry uploads that file (and trashes its old name's file, for a renamed word); deleting an
//! entry trashes its file; adding a language creates its folders and uploads its `[language].json`;
//! renaming one uploads that file and renames its full folder; deleting one trashes its folders.
//!
//! Each touched file goes through the same three-way decision as in a sync (`decide`), against the
//! same bookkeeping, so nothing another device changed in Filen is overwritten: if the same entry
//! changed there, both versions are kept (a conflict copy), as a sync would.
//!
//! Only two cases sync the whole language instead, because the change alone can't be done in Filen:
//! - a change in a language that isn't in Filen yet (it was added while offline, say): all its files
//!   are missing there;
//! - Filen has a *different* language with this index (added on another device, unsynced here).

use super::*;

#[derive(Debug, Clone)]
pub enum Change {
    /// A language was added, renamed, or its code changed.
    Language { index: u32 },
    /// A language was deleted here; `guid` is its `LanguageGuid`.
    LanguageDeleted { index: u32, guid: String },
    /// Entries were written or deleted, by file name (a renamed entry: its old and its new name).
    Entries { index: u32, files: Vec<String> },
}

impl Change {
    pub fn index(&self) -> u32 {
        match self {
            Change::Language { index } | Change::LanguageDeleted { index, .. } | Change::Entries { index, .. } => *index,
        }
    }
}

/// Does `change` in Filen. `lock` is the data folder's write lock, held throughout.
pub async fn mirror<R: Remote>(ctx: &Ctx<'_, R>, lock: &tokio::sync::Mutex<()>, change: &Change) -> Result<Report, String> {
    let index = change.index();
    let mut report = Report::default();
    let done = {
        let _guard = lock.lock().await;
        let remote_root = ctx.remote.ensure_root().await?;
        let pair = remote_pairs(&ctx.remote.list(&remote_root).await?).remove(&index).unwrap_or_default();
        match change {
            Change::LanguageDeleted { guid, .. } => {
                delete_language(ctx, &pair, index, guid, &mut report).await?;
                true
            }
            Change::Language { .. } => write_language(ctx, &remote_root, &pair, index, &mut report).await?,
            Change::Entries { files, .. } => match same_language(ctx, &pair, index).await? {
                Some(there) => {
                    let keys = files.iter().map(|f| f.to_lowercase()).collect();
                    apply(ctx, index, &there, &keys, &mut report).await?;
                    true
                }
                None => false,
            },
        }
    };
    if done {
        Ok(report)
    } else {
        (ctx.progress)(format!("Language {}: not in Filen as it is here; syncing all of it…", short_name(index)));
        sync(ctx, lock, Some(&[index])).await
    }
}

/// A language's folder in Filen, what's in it, and what was synced of it.
struct There {
    dir: String,
    items: Vec<Item>,
    states: HashMap<String, SyncedFile>,
}

/// The language's folder in Filen, if it holds this device's language (`None`: it isn't in Filen,
/// or Filen has a different language with this index).
async fn same_language<R: Remote>(ctx: &Ctx<'_, R>, pair: &RemotePair, index: u32) -> Result<Option<There>, String> {
    let Some(dir) = &pair.short else { return Ok(None) };
    let Some(local_guid) = dictionary::language_guid(&dictionary::short_folder(&ctx.root, index)) else { return Ok(None) };
    let items = ctx.remote.list(&dir.uuid).await?;
    let Some(file) = ops::find(&items, LANGUAGE_FILE).filter(|i| !i.is_dir).cloned() else { return Ok(None) };
    let states = ctx.db(|c| cache::synced_files(c, &ctx.scope, &format!("{}/", short_name(index))))?;
    // Unchanged in Filen since it was synced: the same language, no need to read it.
    let same = match states.get(LANGUAGE_FILE) {
        Some(base) if base.remote_uuid == file.uuid => true,
        _ => {
            let theirs = ctx.remote.download(&file.uuid).await?;
            serde_json::from_slice::<dictionary::LanguageFile>(&theirs).is_ok_and(|f| f.language_guid == local_guid)
        }
    };
    Ok(same.then(|| There { dir: dir.uuid.clone(), items, states }))
}

/// Brings these files (by lowercased name) in line between here and Filen, each with the sync's
/// three-way decision.
async fn apply<R: Remote>(ctx: &Ctx<'_, R>, index: u32, there: &There, keys: &BTreeSet<String>, report: &mut Report) -> Result<(), String> {
    let folder = dictionary::short_folder(&ctx.root, index);
    let prefix = format!("{}/", short_name(index));
    let mut local_names: HashMap<String, String> = HashMap::new();
    if let Ok(entries) = std::fs::read_dir(&folder) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if is_synced_file(&name) && entry.file_type().is_ok_and(|t| t.is_file()) {
                local_names.insert(name.to_lowercase(), name);
            }
        }
    }
    let remote_files: HashMap<String, Item> = there
        .items
        .iter()
        .filter(|i| !i.is_dir && is_synced_file(&i.name))
        .map(|i| (i.name.to_lowercase(), i.clone()))
        .collect();
    let taken: HashSet<String> = local_names.keys().chain(remote_files.keys()).cloned().collect();
    let job = FolderJob { ctx, folder: &folder, remote_dir: &there.dir, prefix: &prefix, taken: &taken };

    for key in keys {
        let local = match local_names.get(key) {
            Some(name) => {
                let content = std::fs::read(folder.join(name)).map_err(|e| format!("{name}: {e}"))?;
                Some(LocalFile { name: name.clone(), hash: content_hash(&content) })
            }
            None => None,
        };
        let remote = remote_files.get(key);
        let action = match (&local, remote) {
            // Just written here and not in Filen: upload it, even if a sync would take it for an
            // entry deleted elsewhere and unchanged here.
            (Some(l), None) => Some(Action::Upload { name: l.name.clone(), replaces: None }),
            _ => decide(key, local.as_ref(), remote, there.states.get(key)),
        };
        if let Some(action) = action {
            let outcome = job.run(action).await?;
            report.uploaded += outcome.uploaded;
            report.downloaded += outcome.downloaded;
            report.deleted_here += outcome.deleted_here;
            report.deleted_in_filen += outcome.deleted_in_filen;
            report.conflicts.extend(outcome.conflict);
        }
    }
    Ok(())
}

/// A language added or changed here: its `[language].json` and its full folder.
async fn write_language<R: Remote>(ctx: &Ctx<'_, R>, remote_root: &str, pair: &RemotePair, index: u32, report: &mut Report) -> Result<bool, String> {
    let keys = BTreeSet::from([LANGUAGE_FILE.to_string()]);
    let there = match same_language(ctx, pair, index).await? {
        Some(there) => there,
        None => {
            // Only a language that's new on both sides is simply created; anything else (entries
            // already in it, a different language in Filen) is the sync's to sort out.
            let folder = dictionary::short_folder(&ctx.root, index);
            let has_entries = local_files(&folder)?.keys().any(|k| k != LANGUAGE_FILE);
            if pair.short.is_some() || !pair.fulls.is_empty() || has_entries {
                return Ok(false);
            }
            let dir = ctx.remote.create_dir(remote_root, &short_name(index)).await?;
            ctx.db(|c| cache::forget_synced_prefix(c, &ctx.scope, &format!("{}/", short_name(index))))?;
            There { dir, items: Vec::new(), states: HashMap::new() }
        }
    };
    apply(ctx, index, &there, &keys, report).await?;
    ensure_full_folder(ctx, remote_root, pair, index).await?;
    report.languages += 1;
    Ok(true)
}

/// A language deleted here: its folders go to Filen's trash, if Filen still has it at this index.
async fn delete_language<R: Remote>(ctx: &Ctx<'_, R>, pair: &RemotePair, index: u32, guid: &str, report: &mut Report) -> Result<(), String> {
    let prefix = format!("{}/", short_name(index));
    let forget = || {
        ctx.db(|c| {
            cache::remove_tombstone(c, &ctx.root_key(), guid)?;
            cache::forget_synced_prefix(c, &ctx.scope, &prefix)
        })
    };
    let Some(dir) = &pair.short else { return forget() };
    let items = ctx.remote.list(&dir.uuid).await?;
    let remote_guid = match ops::find(&items, LANGUAGE_FILE).filter(|i| !i.is_dir) {
        Some(file) => ctx
            .remote
            .download(&file.uuid)
            .await
            .ok()
            .and_then(|bytes| serde_json::from_slice::<dictionary::LanguageFile>(&bytes).ok())
            .map(|f| f.language_guid),
        None => None,
    };
    // Filen has another language with this index: nothing of this one to delete there.
    if remote_guid.as_deref() != Some(guid) {
        return Ok(());
    }
    for item in pair.short.iter().chain(pair.fulls.iter()) {
        ctx.remote.trash(item).await?;
    }
    report.deleted_in_filen += 1;
    forget()
}
