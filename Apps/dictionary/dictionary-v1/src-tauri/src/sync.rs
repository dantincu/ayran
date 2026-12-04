//! Two-way sync between the data folder and a Filen folder, which mirror each other: the same folder
//! pairs, the same `[language].json` and entry files.
//!
//! **Per file**, a three-way comparison of the local file, the Filen file and the *base* (what both were
//! at the last sync: the content hash and the Filen file id, in `cache.db`'s `sync_state`). Filen files
//! are immutable (changing one uploads a new file with a new id), so "changed in Filen" is simply "the
//! id isn't the one we recorded":
//!
//! | here | in Filen | → |
//! |---|---|---|
//! | changed | unchanged | upload |
//! | unchanged | changed | download |
//! | changed | changed | same content: nothing; else **conflict**: the Filen version is kept as a second entry, `<name> (conflict <time>).md`, on both sides |
//! | deleted | unchanged | delete in Filen (to its trash) |
//! | unchanged | deleted | delete here |
//! | deleted / changed | changed / deleted | the changed one is kept |
//! | new | new | same content: nothing; else conflict |
//!
//! `[language].json` never makes a conflict copy: on a conflict, this device's version wins.
//!
//! **Per language** (a folder pair, matched by index):
//! - a language deleted in the app leaves a tombstone; the next sync of its index (the automatic one
//!   right after deleting it, or a full one) moves it to Filen's trash;
//! - a language that was synced before and is gone from Filen is deleted here too, unless it changed
//!   here since (then it is uploaded again);
//! - a language missing here (or deleted outside the app) is downloaded;
//! - two *different* languages with the same index (told apart by `LanguageGuid`): if this device's one
//!   was synced before and hasn't changed since, it was deleted elsewhere (and the index reused), so it
//!   is deleted here; otherwise (both new, say) this device's one moves to an index free on both sides.
//! - if either side's folder is entirely empty while there is a base (or the whole Filen folder has no
//!   language at all), the base is dropped instead of deleting everything on the other side.
//!
//! The full folders (`NNN-<name>`) follow the language's title, and always get their `.keep`.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet, VecDeque};
use std::future::Future;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use futures::StreamExt;
use rusqlite::Connection;
use serde::Serialize;

use crate::cache::{self, SyncedFile};
use crate::dictionary::{self, LANGUAGE_FILE};
use crate::filen::ops::{self, content_hash, Item};
use crate::folder_pairs::{self, short_name, KEEP_CONTENT, KEEP_FILE};
use crate::{fsutil, names};

/// How many files are transferred at once.
const PARALLEL_TRANSFERS: usize = 4;

/// The remote side of a sync (Filen in the app; an in-memory stand-in in the tests).
pub trait Remote: Sync {
    /// The id of the remote root folder, created if needed.
    fn ensure_root(&self) -> impl Future<Output = Result<String, String>> + Send;
    fn list(&self, dir: &str) -> impl Future<Output = Result<Vec<Item>, String>> + Send;
    fn create_dir(&self, parent: &str, name: &str) -> impl Future<Output = Result<String, String>> + Send;
    fn rename_dir(&self, uuid: &str, name: &str) -> impl Future<Output = Result<(), String>> + Send;
    fn trash(&self, item: &Item) -> impl Future<Output = Result<(), String>> + Send;
    fn download(&self, uuid: &str) -> impl Future<Output = Result<Vec<u8>, String>> + Send;
    fn upload(&self, parent: &str, name: &str, content: &[u8], replaces: Option<&str>) -> impl Future<Output = Result<String, String>> + Send;
}

pub struct FilenRemote {
    pub session: crate::filen::Session,
    pub root_path: String,
}

impl Remote for FilenRemote {
    fn ensure_root(&self) -> impl Future<Output = Result<String, String>> + Send {
        ops::ensure_path(&self.session, &self.root_path)
    }
    fn list(&self, dir: &str) -> impl Future<Output = Result<Vec<Item>, String>> + Send {
        ops::list(&self.session, dir)
    }
    fn create_dir(&self, parent: &str, name: &str) -> impl Future<Output = Result<String, String>> + Send {
        ops::create_dir(&self.session, parent, name)
    }
    fn rename_dir(&self, uuid: &str, name: &str) -> impl Future<Output = Result<(), String>> + Send {
        ops::rename_dir(&self.session, uuid, name)
    }
    fn trash(&self, item: &Item) -> impl Future<Output = Result<(), String>> + Send {
        ops::trash(&self.session, item)
    }
    fn download(&self, uuid: &str) -> impl Future<Output = Result<Vec<u8>, String>> + Send {
        ops::download(&self.session, uuid)
    }
    fn upload(&self, parent: &str, name: &str, content: &[u8], replaces: Option<&str>) -> impl Future<Output = Result<String, String>> + Send {
        ops::upload(&self.session, parent, name, content, replaces)
    }
}

#[derive(Serialize, Default, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub languages: u32,
    pub uploaded: u32,
    pub downloaded: u32,
    pub deleted_here: u32,
    pub deleted_in_filen: u32,
    pub conflicts: Vec<String>,
    pub errors: Vec<String>,
    /// Languages moved to another index (two devices had made different ones with the same index).
    #[serde(skip)]
    pub moved: u32,
    /// The languages that couldn't be synced (their errors are in `errors`).
    #[serde(skip)]
    pub failed: Vec<u32>,
}

pub struct Ctx<'a, R: Remote> {
    pub remote: &'a R,
    pub db: &'a Mutex<Connection>,
    pub root: PathBuf,
    /// Keys the sync state: the data folder, the Filen account and the Filen folder together.
    pub scope: String,
    pub progress: &'a (dyn Fn(String) + Send + Sync),
}

impl<R: Remote> Ctx<'_, R> {
    fn db<T>(&self, job: impl FnOnce(&Connection) -> Result<T, String>) -> Result<T, String> {
        let conn = self.db.lock().map_err(|_| "The database is unavailable.".to_string())?;
        job(&conn)
    }

    fn root_key(&self) -> String {
        self.root.to_string_lossy().into_owned()
    }
}

/// A language's folders in Filen.
#[derive(Default, Clone, Debug)]
struct RemotePair {
    short: Option<Item>,
    fulls: Vec<Item>,
}

fn remote_pairs(items: &[Item]) -> BTreeMap<u32, RemotePair> {
    let mut pairs: BTreeMap<u32, RemotePair> = BTreeMap::new();
    for item in items.iter().filter(|i| i.is_dir) {
        if let Some(index) = folder_pairs::parse_short(&item.name) {
            pairs.entry(index).or_default().short = Some(item.clone());
        } else if let Some((index, _)) = folder_pairs::parse_full(&item.name) {
            pairs.entry(index).or_default().fulls.push(item.clone());
        }
    }
    pairs
}

/// Syncs every language (`only` = `None`) or the given ones. `lock` is the data folder's write lock,
/// held for one language at a time, so the app stays usable for the others.
pub async fn sync<R: Remote>(ctx: &Ctx<'_, R>, lock: &tokio::sync::Mutex<()>, only: Option<&[u32]>) -> Result<Report, String> {
    let mut report = Report::default();
    (ctx.progress)("Opening the Filen folder…".to_string());
    let remote_root = ctx.remote.ensure_root().await?;
    let mut remote_langs = remote_pairs(&ctx.remote.list(&remote_root).await?);
    if remote_langs.is_empty() {
        // The Filen folder is new or was emptied: never take that as "delete everything here".
        ctx.db(|c| cache::forget_synced_prefix(c, &ctx.scope, ""))?;
    }

    let local: Vec<folder_pairs::Pair> = folder_pairs::list(&ctx.root)?;
    let mut reserved: BTreeSet<u32> = local.iter().map(|p| p.index).chain(remote_langs.keys().copied()).collect();
    let mut queue: VecDeque<u32> = match only {
        Some(indexes) => indexes.iter().copied().collect(),
        None => local
            .iter()
            .filter(|p| p.has_short)
            .map(|p| p.index)
            .chain(remote_langs.iter().filter(|(_, p)| p.short.is_some()).map(|(i, _)| *i))
            .collect::<BTreeSet<u32>>()
            .into_iter()
            .collect(),
    };

    while let Some(index) = queue.pop_front() {
        let _guard = lock.lock().await;
        match sync_language(ctx, &remote_root, &mut remote_langs, index, &mut reserved, &mut report).await {
            Ok(Some(moved_to)) => {
                report.moved += 1;
                queue.push_back(moved_to);
            }
            Ok(None) => {}
            Err(e) => {
                report.errors.push(format!("Language {}: {e}", short_name(index)));
                report.failed.push(index);
            }
        }
    }
    (ctx.progress)("Done.".to_string());
    Ok(report)
}

/// A local file taking part in the sync: its real name and content hash.
struct LocalFile {
    name: String,
    hash: String,
}

fn is_synced_file(name: &str) -> bool {
    name == LANGUAGE_FILE || (dictionary::is_entry_file(name) && !name.ends_with(fsutil::TEMP_SUFFIX))
}

fn local_files(folder: &Path) -> Result<HashMap<String, LocalFile>, String> {
    let mut files = HashMap::new();
    let entries = match std::fs::read_dir(folder) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(files),
        Err(e) => return Err(format!("{}: {e}", folder.display())),
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if !is_synced_file(&name) || !entry.file_type().map(|t| t.is_file()).unwrap_or(false) {
            continue;
        }
        let content = std::fs::read(entry.path()).map_err(|e| format!("{name}: {e}"))?;
        files.insert(name.to_lowercase(), LocalFile { name, hash: content_hash(&content) });
    }
    Ok(files)
}

async fn sync_language<R: Remote>(
    ctx: &Ctx<'_, R>,
    remote_root: &str,
    remote_langs: &mut BTreeMap<u32, RemotePair>,
    index: u32,
    reserved: &mut BTreeSet<u32>,
    report: &mut Report,
) -> Result<Option<u32>, String> {
    let root = &ctx.root;
    let short = short_name(index);
    let prefix = format!("{short}/");
    let local_folder = dictionary::short_folder(root, index);
    let mut local_exists = local_folder.is_dir();
    let mut pair = remote_langs.get(&index).cloned().unwrap_or_default();
    let mut moved = None;

    (ctx.progress)(format!("Language {short}: comparing…"));
    let mut remote_items = match &pair.short {
        Some(item) => ctx.remote.list(&item.uuid).await?,
        None => Vec::new(),
    };
    let remote_guid = match ops::find(&remote_items, LANGUAGE_FILE).filter(|i| !i.is_dir) {
        Some(item) => ctx
            .remote
            .download(&item.uuid)
            .await
            .ok()
            .and_then(|bytes| serde_json::from_slice::<dictionary::LanguageFile>(&bytes).ok())
            .map(|f| f.language_guid),
        None => None,
    };
    let local_guid = if local_exists { dictionary::language_guid(&local_folder) } else { None };

    // Deleted in the app since the last sync: delete it in Filen too.
    if let Some(guid) = &remote_guid {
        if local_guid.as_ref() != Some(guid) && ctx.db(|c| cache::is_tombstoned(c, &ctx.root_key(), guid))? {
            (ctx.progress)(format!("Language {short}: deleting it in Filen…"));
            for item in pair.short.iter().chain(pair.fulls.iter()) {
                ctx.remote.trash(item).await?;
            }
            ctx.db(|c| {
                cache::remove_tombstone(c, &ctx.root_key(), guid)?;
                cache::forget_synced_prefix(c, &ctx.scope, &prefix)
            })?;
            report.deleted_in_filen += 1;
            remote_langs.remove(&index);
            if !local_exists {
                return Ok(None);
            }
            pair = RemotePair::default();
            remote_items.clear();
        }
    }

    let mut states = ctx.db(|c| cache::synced_files(c, &ctx.scope, &prefix))?;
    let mut locals = if local_exists { local_files(&local_folder)? } else { HashMap::new() };
    // Synced before and not changed here since.
    let unchanged_here = local_exists
        && !states.is_empty()
        && locals.len() == states.len()
        && locals.iter().all(|(key, f)| states.get(key).is_some_and(|s| s.local_hash == f.hash));

    // Two different languages with the same index.
    if local_exists && pair.short.is_some() {
        if let (Some(here), Some(there)) = (&local_guid, &remote_guid) {
            if here != there {
                ctx.db(|c| {
                    cache::forget_folder(c, &dictionary::folder_key(&local_folder))?;
                    cache::forget_synced_prefix(c, &ctx.scope, &prefix)
                })?;
                if unchanged_here {
                    // This one was deleted elsewhere and its index reused: delete it here too.
                    (ctx.progress)(format!("Language {short}: it was deleted on another device; deleting it here…"));
                    folder_pairs::delete(root, index)?;
                    report.deleted_here += 1;
                } else {
                    // Both are new (or this one changed): this device's one moves out of the way.
                    let to = folder_pairs::first_free(reserved);
                    reserved.insert(to);
                    (ctx.progress)(format!("Language {short}: another device has a different language here; moving this one to {}…", short_name(to)));
                    folder_pairs::renumber(root, index, to)?;
                    moved = Some(to);
                }
                local_exists = false;
                states.clear();
                locals.clear();
            }
        }
    }

    if pair.short.is_none() {
        if unchanged_here {
            // Synced before, deleted elsewhere since, and not changed here: delete it here too.
            (ctx.progress)(format!("Language {short}: it was deleted in Filen; deleting it here…"));
            ctx.db(|c| {
                cache::forget_folder(c, &dictionary::folder_key(&local_folder))?;
                cache::forget_synced_prefix(c, &ctx.scope, &prefix)
            })?;
            folder_pairs::delete(root, index)?;
            report.deleted_here += 1;
            return Ok(moved);
        }
        if !local_exists {
            ctx.db(|c| cache::forget_synced_prefix(c, &ctx.scope, &prefix))?;
            return Ok(moved);
        }
    }

    // Nothing in common with the base on one side (a new folder, or one emptied): start afresh rather
    // than delete everything on the other side.
    let remote_files: HashMap<String, Item> = remote_items
        .iter()
        .filter(|i| !i.is_dir && is_synced_file(&i.name))
        .map(|i| (i.name.to_lowercase(), i.clone()))
        .collect();
    if !states.is_empty() && (locals.is_empty() || remote_files.is_empty()) {
        ctx.db(|c| cache::forget_synced_prefix(c, &ctx.scope, &prefix))?;
        states.clear();
    }

    let remote_dir = match &pair.short {
        Some(item) => item.uuid.clone(),
        None => {
            let uuid = ctx.remote.create_dir(remote_root, &short).await?;
            let item = Item { uuid: uuid.clone(), name: short.clone(), is_dir: true, hash: None };
            remote_langs.entry(index).or_default().short = Some(item.clone());
            pair.short = Some(item);
            uuid
        }
    };
    if !local_exists {
        std::fs::create_dir_all(&local_folder).map_err(|e| format!("{}: {e}", local_folder.display()))?;
        locals.clear();
    }

    // ── The files ──
    let mut keys: BTreeSet<&String> = locals.keys().collect();
    keys.extend(remote_files.keys());
    keys.extend(states.keys());
    let actions: Vec<Action> = keys
        .into_iter()
        .filter_map(|key| decide(key, locals.get(key), remote_files.get(key), states.get(key)))
        .collect();

    let total = actions.iter().filter(|a| a.transfers()).count();
    if total > 0 {
        (ctx.progress)(format!("Language {short}: {total} change(s) to sync…"));
    }
    let names_taken: HashSet<String> = locals.keys().chain(remote_files.keys()).cloned().collect();
    let job = FolderJob { ctx, folder: &local_folder, remote_dir: &remote_dir, prefix: &prefix, taken: &names_taken };
    let mut done = 0usize;
    let mut outcomes = futures::stream::iter(actions).map(|action| job.run(action)).buffer_unordered(PARALLEL_TRANSFERS);
    while let Some(outcome) = outcomes.next().await {
        match outcome {
            Ok(outcome) => {
                if outcome.transferred {
                    done += 1;
                    if done % 10 == 0 || done == total {
                        (ctx.progress)(format!("Language {short}: {done} of {total}…"));
                    }
                }
                report.uploaded += outcome.uploaded;
                report.downloaded += outcome.downloaded;
                report.deleted_here += outcome.deleted_here;
                report.deleted_in_filen += outcome.deleted_in_filen;
                report.conflicts.extend(outcome.conflict);
            }
            Err(e) => report.errors.push(format!("Language {short}: {e}")),
        }
    }
    drop(outcomes);

    ensure_full_folder(ctx, remote_root, &pair, index).await?;

    report.languages += 1;
    Ok(moved)
}

/// The language's full folder in Filen (`NNN-<name>`): named as here (or, if it has no name here yet,
/// as in Filen), with its `.keep`, and only one of it.
async fn ensure_full_folder<R: Remote>(ctx: &Ctx<'_, R>, remote_root: &str, pair: &RemotePair, index: u32) -> Result<(), String> {
    let root = &ctx.root;
    let short = short_name(index);
    dictionary::refresh_language_marker(root, index)?;
    let local_part = folder_pairs::list(root)?.into_iter().find(|p| p.index == index).and_then(|p| p.part);
    let part = match local_part {
        Some(part) => part,
        None => match pair.fulls.first().and_then(|f| folder_pairs::parse_full(&f.name).map(|(_, p)| p.to_string())) {
            Some(part) => {
                folder_pairs::set_part(root, index, &part)?;
                part
            }
            None => {
                let part = names::name_part_from_title(&format!("Language {short}"));
                folder_pairs::set_part(root, index, &part)?;
                part
            }
        },
    };
    let wanted = folder_pairs::full_name(index, &part);
    let marker = match pair.fulls.iter().find(|f| f.name == wanted) {
        Some(f) => f.uuid.clone(),
        None => match pair.fulls.first() {
            Some(f) => {
                ctx.remote.rename_dir(&f.uuid, &wanted).await?;
                f.uuid.clone()
            }
            None => ctx.remote.create_dir(remote_root, &wanted).await?,
        },
    };
    for extra in pair.fulls.iter().filter(|f| f.uuid != marker) {
        ctx.remote.trash(extra).await?;
    }
    let keep = ctx.remote.list(&marker).await?;
    match ops::find(&keep, KEEP_FILE).filter(|i| !i.is_dir) {
        Some(item) if item.hash.as_deref() == Some(content_hash(KEEP_CONTENT.as_bytes()).as_str()) => {}
        existing => {
            ctx.remote.upload(&marker, KEEP_FILE, KEEP_CONTENT.as_bytes(), existing.map(|i| i.uuid.as_str())).await?;
        }
    }

    Ok(())
}

#[derive(Debug, PartialEq)]
enum Action {
    /// Both sides have the same content: just remember it.
    Record { key: String, hash: String, uuid: String },
    Forget { key: String },
    Upload { name: String, replaces: Option<String> },
    Download { item: Item },
    DeleteLocal { name: String },
    TrashRemote { item: Item },
    /// Both sides changed (or both are new): compare the contents, and keep both if they differ.
    Reconcile { name: String, item: Item },
}

impl Action {
    fn transfers(&self) -> bool {
        !matches!(self, Action::Record { .. } | Action::Forget { .. })
    }
}

/// The three-way decision for one file (`key` is its lowercased name).
fn decide(key: &str, local: Option<&LocalFile>, remote: Option<&Item>, base: Option<&SyncedFile>) -> Option<Action> {
    let record = |hash: &str, item: &Item| Action::Record { key: key.to_string(), hash: hash.to_string(), uuid: item.uuid.clone() };
    match (local, remote, base) {
        (Some(l), Some(r), None) => Some(if r.hash.as_deref() == Some(&l.hash) { record(&l.hash, r) } else { Action::Reconcile { name: l.name.clone(), item: r.clone() } }),
        (Some(l), Some(r), Some(b)) => {
            let changed_here = l.hash != b.local_hash;
            let changed_there = r.uuid != b.remote_uuid;
            if r.hash.as_deref() == Some(&l.hash) {
                return (changed_here || changed_there).then(|| record(&l.hash, r));
            }
            match (changed_here, changed_there) {
                (false, false) => None,
                (true, false) => Some(Action::Upload { name: l.name.clone(), replaces: Some(r.uuid.clone()) }),
                (false, true) => Some(Action::Download { item: r.clone() }),
                (true, true) => Some(Action::Reconcile { name: l.name.clone(), item: r.clone() }),
            }
        }
        (Some(l), None, None) => Some(Action::Upload { name: l.name.clone(), replaces: None }),
        (Some(l), None, Some(b)) => Some(if l.hash == b.local_hash {
            Action::DeleteLocal { name: l.name.clone() }
        } else {
            Action::Upload { name: l.name.clone(), replaces: None }
        }),
        (None, Some(r), None) => Some(Action::Download { item: r.clone() }),
        (None, Some(r), Some(b)) => Some(if r.uuid == b.remote_uuid { Action::TrashRemote { item: r.clone() } } else { Action::Download { item: r.clone() } }),
        (None, None, Some(_)) => Some(Action::Forget { key: key.to_string() }),
        (None, None, None) => None,
    }
}

#[derive(Default)]
struct Outcome {
    transferred: bool,
    uploaded: u32,
    downloaded: u32,
    deleted_here: u32,
    deleted_in_filen: u32,
    conflict: Option<String>,
}

/// One language folder's transfers.
struct FolderJob<'a, 'c, R: Remote> {
    ctx: &'a Ctx<'c, R>,
    folder: &'a Path,
    remote_dir: &'a str,
    prefix: &'a str,
    /// Lowercased names on either side, for naming conflict copies.
    taken: &'a HashSet<String>,
}

impl<R: Remote> FolderJob<'_, '_, R> {
    fn remember(&self, name: &str, hash: String, uuid: String) -> Result<(), String> {
        let rel = format!("{}{}", self.prefix, name.to_lowercase());
        self.ctx.db(|c| cache::put_synced(c, &self.ctx.scope, &rel, &SyncedFile { local_hash: hash, remote_uuid: uuid }))
    }

    fn forget(&self, name: &str) -> Result<(), String> {
        let rel = format!("{}{}", self.prefix, name.to_lowercase());
        self.ctx.db(|c| cache::remove_synced(c, &self.ctx.scope, &rel))
    }

    fn read(&self, name: &str) -> Result<Vec<u8>, String> {
        std::fs::read(self.folder.join(name)).map_err(|e| format!("{name}: {e}"))
    }

    async fn run(&self, action: Action) -> Result<Outcome, String> {
        let mut outcome = Outcome { transferred: action.transfers(), ..Default::default() };
        match action {
            Action::Record { key, hash, uuid } => self.remember(&key, hash, uuid)?,
            Action::Forget { key } => self.forget(&key)?,
            Action::Upload { name, replaces } => {
                let content = self.read(&name)?;
                let uuid = self.ctx.remote.upload(self.remote_dir, &name, &content, replaces.as_deref()).await?;
                self.remember(&name, content_hash(&content), uuid)?;
                outcome.uploaded = 1;
            }
            Action::Download { item } => {
                let content = self.ctx.remote.download(&item.uuid).await?;
                fsutil::write_atomic(&self.folder.join(&item.name), &content)?;
                self.remember(&item.name, content_hash(&content), item.uuid)?;
                outcome.downloaded = 1;
            }
            Action::DeleteLocal { name } => {
                std::fs::remove_file(self.folder.join(&name)).map_err(|e| format!("{name}: {e}"))?;
                self.forget(&name)?;
                outcome.deleted_here = 1;
            }
            Action::TrashRemote { item } => {
                self.ctx.remote.trash(&item).await?;
                self.forget(&item.name)?;
                outcome.deleted_in_filen = 1;
            }
            Action::Reconcile { name, item } => {
                let theirs = self.ctx.remote.download(&item.uuid).await?;
                let ours = self.read(&name)?;
                let ours_hash = content_hash(&ours);
                if content_hash(&theirs) == ours_hash {
                    self.remember(&name, ours_hash, item.uuid)?;
                    outcome.transferred = false;
                    return Ok(outcome);
                }
                // Ours stays in place (and goes to Filen); theirs is kept beside it, on both sides.
                let uuid = self.ctx.remote.upload(self.remote_dir, &name, &ours, Some(&item.uuid)).await?;
                self.remember(&name, ours_hash, uuid)?;
                outcome.uploaded = 1;
                if name != LANGUAGE_FILE {
                    let copy = conflict_name(&name, self.taken);
                    fsutil::write_atomic(&self.folder.join(&copy), &theirs)?;
                    let uuid = self.ctx.remote.upload(self.remote_dir, &copy, &theirs, None).await?;
                    self.remember(&copy, content_hash(&theirs), uuid)?;
                    let (word, _) = names::parse_entry(&String::from_utf8_lossy(&theirs), &names::fallback_word(&name));
                    outcome.conflict = Some(word);
                }
            }
        }
        Ok(outcome)
    }
}

/// `<stem> (conflict 2026-12-04 15.30.00).md`, or with ` ~2`… if that is taken.
fn conflict_name(name: &str, taken: &HashSet<String>) -> String {
    let stem = names::fallback_word(name);
    let stamp = chrono::Utc::now().format("%Y-%m-%d %H.%M.%S");
    let suffix = format!(" (conflict {stamp})");
    let room = names::MAX_PART.saturating_sub(suffix.chars().count() + 4);
    let base: String = stem.chars().take(room).collect();
    let first = format!("{base}{suffix}{}", names::ENTRY_EXTENSION);
    if !taken.contains(&first.to_lowercase()) {
        return first;
    }
    (2..)
        .map(|n| format!("{base}{suffix} ~{n}{}", names::ENTRY_EXTENSION))
        .find(|candidate| !taken.contains(&candidate.to_lowercase()))
        .unwrap()
}

mod mirror;
pub use mirror::{mirror, Change};

#[cfg(test)]
mod tests;
