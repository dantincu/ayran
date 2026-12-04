//! The sync, end to end, between "devices" (each a data folder with its own database) and an
//! in-memory stand-in for Filen.

use super::*;
use std::collections::BTreeMap;

// ── An in-memory Filen ────────────────────────────────────────────────────────

struct Node {
    parent: String,
    name: String,
    is_dir: bool,
    content: Vec<u8>,
}

#[derive(Default)]
struct MemoryRemote {
    nodes: Mutex<HashMap<String, Node>>,
    trashed: Mutex<Vec<String>>,
}

const BASE: &str = "base";
const ROOT_NAME: &str = "Ayran Dictionary";

impl MemoryRemote {
    fn new_id() -> String {
        uuid::Uuid::new_v4().to_string()
    }

    fn add(&self, parent: &str, name: &str, is_dir: bool, content: &[u8]) -> Result<String, String> {
        let mut nodes = self.nodes.lock().unwrap();
        if nodes.values().any(|n| n.parent == parent && n.name.to_lowercase() == name.to_lowercase()) {
            return Err(format!("{name} already exists"));
        }
        let id = Self::new_id();
        nodes.insert(id.clone(), Node { parent: parent.to_string(), name: name.to_string(), is_dir, content: content.to_vec() });
        Ok(id)
    }

    /// Every file, by path below the root folder: `001/hello.md` → content.
    fn files(&self) -> BTreeMap<String, String> {
        let nodes = self.nodes.lock().unwrap();
        let path_of = |id: &str| {
            let mut parts = Vec::new();
            let mut id = id.to_string();
            while let Some(node) = nodes.get(&id) {
                if node.parent == BASE {
                    break;
                }
                parts.push(node.name.clone());
                id = node.parent.clone();
            }
            parts.reverse();
            parts.join("/")
        };
        nodes
            .iter()
            .filter(|(_, n)| !n.is_dir)
            .map(|(id, n)| (path_of(id), String::from_utf8_lossy(&n.content).into_owned()))
            .collect()
    }

    fn dirs(&self) -> BTreeSet<String> {
        let nodes = self.nodes.lock().unwrap();
        let root = nodes.iter().find(|(_, n)| n.parent == BASE).map(|(id, _)| id.clone()).unwrap_or_default();
        nodes.values().filter(|n| n.is_dir && n.parent == root).map(|n| n.name.clone()).collect()
    }

    fn remove_tree(nodes: &mut HashMap<String, Node>, id: &str) {
        let children: Vec<String> = nodes.iter().filter(|(_, n)| n.parent == id).map(|(c, _)| c.clone()).collect();
        for child in children {
            Self::remove_tree(nodes, &child);
        }
        nodes.remove(id);
    }
}

impl Remote for MemoryRemote {
    fn ensure_root(&self) -> impl Future<Output = Result<String, String>> + Send {
        async move {
            let existing = self.nodes.lock().unwrap().iter().find(|(_, n)| n.parent == BASE && n.name == ROOT_NAME).map(|(id, _)| id.clone());
            match existing {
                Some(id) => Ok(id),
                None => self.add(BASE, ROOT_NAME, true, b""),
            }
        }
    }
    fn list(&self, dir: &str) -> impl Future<Output = Result<Vec<Item>, String>> + Send {
        let dir = dir.to_string();
        async move {
            let nodes = self.nodes.lock().unwrap();
            Ok(nodes
                .iter()
                .filter(|(_, n)| n.parent == dir)
                .map(|(id, n)| Item {
                    uuid: id.clone(),
                    name: n.name.clone(),
                    is_dir: n.is_dir,
                    hash: (!n.is_dir).then(|| content_hash(&n.content)),
                })
                .collect())
        }
    }
    fn create_dir(&self, parent: &str, name: &str) -> impl Future<Output = Result<String, String>> + Send {
        let (parent, name) = (parent.to_string(), name.to_string());
        async move { self.add(&parent, &name, true, b"") }
    }
    fn rename_dir(&self, uuid: &str, name: &str) -> impl Future<Output = Result<(), String>> + Send {
        let (uuid, name) = (uuid.to_string(), name.to_string());
        async move {
            self.nodes.lock().unwrap().get_mut(&uuid).ok_or("no such folder")?.name = name;
            Ok(())
        }
    }
    fn trash(&self, item: &Item) -> impl Future<Output = Result<(), String>> + Send {
        let uuid = item.uuid.clone();
        async move {
            Self::remove_tree(&mut self.nodes.lock().unwrap(), &uuid);
            self.trashed.lock().unwrap().push(uuid);
            Ok(())
        }
    }
    fn download(&self, uuid: &str) -> impl Future<Output = Result<Vec<u8>, String>> + Send {
        let uuid = uuid.to_string();
        async move { self.nodes.lock().unwrap().get(&uuid).map(|n| n.content.clone()).ok_or_else(|| "no such file".to_string()) }
    }
    fn upload(&self, parent: &str, name: &str, content: &[u8], replaces: Option<&str>) -> impl Future<Output = Result<String, String>> + Send {
        let (parent, name, content, replaces) = (parent.to_string(), name.to_string(), content.to_vec(), replaces.map(str::to_string));
        async move {
            if let Some(old) = replaces {
                self.nodes.lock().unwrap().remove(&old);
            }
            self.add(&parent, &name, false, &content)
        }
    }
}

// ── Devices ───────────────────────────────────────────────────────────────────

struct Device {
    root: PathBuf,
    db: Mutex<Connection>,
    lock: tokio::sync::Mutex<()>,
}

impl Device {
    fn new(name: &str) -> Device {
        let dir = crate::fsutil::test_dir(&format!("sync-{name}"));
        let db = crate::cache::open(&dir.join("cache.db")).unwrap();
        let root = dir.join("data");
        std::fs::create_dir_all(&root).unwrap();
        Device { root, db: Mutex::new(db), lock: tokio::sync::Mutex::new(()) }
    }

    fn sync_only(&self, remote: &MemoryRemote, only: Option<&[u32]>) -> Report {
        let progress = |_: String| {};
        let ctx = Ctx { remote, db: &self.db, root: self.root.clone(), scope: "scope".to_string(), progress: &progress };
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let report = rt.block_on(sync(&ctx, &self.lock, only)).unwrap();
        assert!(report.errors.is_empty(), "{:?}", report.errors);
        report
    }

    fn sync(&self, remote: &MemoryRemote) -> Report {
        self.sync_only(remote, None)
    }

    /// Does one change made here in Filen too (as the app does right after making it).
    fn mirror(&self, remote: &MemoryRemote, change: Change) -> Report {
        let progress = |_: String| {};
        let ctx = Ctx { remote, db: &self.db, root: self.root.clone(), scope: "scope".to_string(), progress: &progress };
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let report = rt.block_on(mirror(&ctx, &self.lock, &change)).unwrap();
        assert!(report.errors.is_empty(), "{:?}", report.errors);
        report
    }

    fn entries(index: u32, files: &[&str]) -> Change {
        Change::Entries { index, files: files.iter().map(|f| f.to_string()).collect() }
    }

    /// Nothing left to sync: a full sync finds no difference.
    fn assert_in_step(&self, remote: &MemoryRemote) {
        let report = self.sync(remote);
        assert_eq!(
            (report.uploaded, report.downloaded, report.deleted_here, report.deleted_in_filen, report.conflicts.len()),
            (0, 0, 0, 0, 0),
            "a full sync after mirroring has nothing to do"
        );
    }

    fn language(&self, name: &str) -> u32 {
        dictionary::create_language(&self.root, name, "").unwrap()
    }

    fn save(&self, lang: u32, file: Option<&str>, word: &str, description: &str) -> String {
        let folder = dictionary::language_folder(&self.root, lang).unwrap();
        dictionary::save_entry(&self.db.lock().unwrap(), &folder, file, word, description).unwrap()
    }

    fn delete(&self, lang: u32, file: &str) {
        let folder = dictionary::language_folder(&self.root, lang).unwrap();
        dictionary::delete_entry(&self.db.lock().unwrap(), &folder, file).unwrap();
    }

    fn delete_language(&self, lang: u32) {
        let db = self.db.lock().unwrap();
        let guid = dictionary::delete_language(&db, &self.root, lang).unwrap().unwrap();
        cache::add_tombstone(&db, &self.root.to_string_lossy(), &guid, lang).unwrap();
    }

    /// Every file of the data folder by relative path (with `/`), and every folder (with a trailing `/`).
    fn tree(&self) -> BTreeMap<String, String> {
        fn walk(base: &Path, dir: &Path, out: &mut BTreeMap<String, String>) {
            for entry in std::fs::read_dir(dir).unwrap().flatten() {
                let rel = entry.path().strip_prefix(base).unwrap().to_string_lossy().replace('\\', "/");
                if entry.file_type().unwrap().is_dir() {
                    out.insert(format!("{rel}/"), String::new());
                    walk(base, &entry.path(), out);
                } else {
                    out.insert(rel, std::fs::read_to_string(entry.path()).unwrap());
                }
            }
        }
        let mut out = BTreeMap::new();
        walk(&self.root, &self.root, &mut out);
        out
    }

    fn files(&self) -> BTreeMap<String, String> {
        self.tree().into_iter().filter(|(k, _)| !k.ends_with('/')).collect()
    }
}

// ── Scenarios ─────────────────────────────────────────────────────────────────

#[test]
fn a_dictionary_goes_to_filen_and_from_there_to_another_device() {
    let remote = MemoryRemote::default();
    let a = Device::new("a1");
    let en = a.language("English");
    let de = a.language("Deutsch");
    a.save(en, None, "hello", "A greeting.");
    a.save(en, None, "world", "The *Earth*.");
    a.save(de, None, "Haus", "house");

    let report = a.sync(&remote);
    assert_eq!((report.languages, report.uploaded, report.downloaded), (2, 5, 0));
    assert_eq!(remote.dirs(), ["001", "001-English", "002", "002-Deutsch"].map(String::from).into());
    let files = remote.files();
    assert_eq!(files["001/hello.md"], "# hello\n\nA greeting.\n");
    assert_eq!(files["001-English/.keep"], "-");
    assert!(files.contains_key("002/[language].json"));

    let b = Device::new("b1");
    let report = b.sync(&remote);
    assert_eq!((report.uploaded, report.downloaded), (0, 5));
    assert_eq!(b.tree(), a.tree(), "the second device has exactly the same folders and files");

    // Nothing changed: nothing to do.
    let report = a.sync(&remote);
    assert_eq!((report.uploaded, report.downloaded, report.deleted_here, report.deleted_in_filen), (0, 0, 0, 0));
}

#[test]
fn edits_and_deletions_travel_both_ways() {
    let remote = MemoryRemote::default();
    let (a, b) = (Device::new("a2"), Device::new("b2"));
    let en = a.language("English");
    let hello = a.save(en, None, "hello", "v1");
    a.save(en, None, "world", "w");
    a.sync(&remote);
    b.sync(&remote);

    b.save(en, Some(&hello), "hello", "v2 from b");
    b.delete(en, "world.md");
    b.save(en, None, "new", "added on b");
    let report = b.sync(&remote);
    assert_eq!((report.uploaded, report.deleted_in_filen), (2, 1));

    let report = a.sync(&remote);
    assert_eq!((report.downloaded, report.deleted_here), (2, 1));
    assert_eq!(a.files(), b.files());
    assert!(!a.files().contains_key("001/world.md"));

    // And back: renaming an entry is a deletion and a creation.
    a.save(en, Some("new.md"), "newer", "renamed on a");
    a.sync(&remote);
    b.sync(&remote);
    assert_eq!(a.files(), b.files());
    assert!(b.files().contains_key("001/newer.md") && !b.files().contains_key("001/new.md"));
}

#[test]
fn concurrent_edits_keep_both_versions() {
    let remote = MemoryRemote::default();
    let (a, b) = (Device::new("a3"), Device::new("b3"));
    let en = a.language("English");
    a.save(en, None, "hello", "original");
    a.sync(&remote);
    b.sync(&remote);

    a.save(en, Some("hello.md"), "hello", "edited on a");
    b.save(en, Some("hello.md"), "hello", "edited on b");
    a.sync(&remote);
    let report = b.sync(&remote);
    assert_eq!(report.conflicts, ["hello"]);

    let files = b.files();
    assert_eq!(files["001/hello.md"], "# hello\n\nedited on b\n");
    let copy = files.keys().find(|k| k.contains("(conflict ")).expect("a conflict copy").clone();
    assert_eq!(files[&copy], "# hello\n\nedited on a\n");

    a.sync(&remote);
    assert_eq!(a.files(), b.files(), "after one more sync both devices have both versions");
}

#[test]
fn the_same_new_entry_on_both_sides_is_not_a_conflict() {
    let remote = MemoryRemote::default();
    let (a, b) = (Device::new("a4"), Device::new("b4"));
    let en = a.language("English");
    a.sync(&remote);
    b.sync(&remote);
    a.save(en, None, "same", "identical");
    b.save(en, None, "same", "identical");
    a.sync(&remote);
    let report = b.sync(&remote);
    assert!(report.conflicts.is_empty());
    assert_eq!((report.uploaded, report.downloaded), (0, 0));
}

#[test]
fn renaming_a_language_renames_its_full_folders_everywhere() {
    let remote = MemoryRemote::default();
    let (a, b) = (Device::new("a5"), Device::new("b5"));
    let en = a.language("English");
    a.sync(&remote);
    b.sync(&remote);

    dictionary::update_language(&a.root, en, "British English", "en-GB").unwrap();
    a.sync(&remote);
    assert_eq!(remote.dirs(), ["001", "001-British English"].map(String::from).into());
    assert_eq!(remote.files()["001-British English/.keep"], "-");

    b.sync(&remote);
    assert!(b.tree().contains_key("001-British English/") && !b.tree().contains_key("001-English/"));
    assert_eq!(dictionary::list_languages(&b.root).unwrap()[0].code, "en-GB");
}

#[test]
fn deleting_a_language_deletes_it_in_filen_and_then_on_other_devices() {
    let remote = MemoryRemote::default();
    let (a, b) = (Device::new("a6"), Device::new("b6"));
    a.language("English");
    let de = a.language("Deutsch");
    a.save(de, None, "Haus", "house");
    a.sync(&remote);
    b.sync(&remote);

    a.delete_language(de);
    let report = a.sync(&remote);
    assert_eq!(report.deleted_in_filen, 1);
    assert_eq!(remote.dirs(), ["001", "001-English"].map(String::from).into());

    let report = b.sync(&remote);
    assert_eq!(report.deleted_here, 1);
    assert_eq!(dictionary::list_languages(&b.root).unwrap().len(), 1);
    assert!(!b.root.join("002").exists() && !b.root.join("002-Deutsch").exists());
}

#[test]
fn a_language_deleted_elsewhere_but_changed_here_is_kept() {
    let remote = MemoryRemote::default();
    let (a, b) = (Device::new("a7"), Device::new("b7"));
    a.language("English");
    let de = a.language("Deutsch");
    a.sync(&remote);
    b.sync(&remote);

    a.delete_language(de);
    a.sync(&remote);
    b.save(de, None, "Baum", "tree");
    b.sync(&remote);
    assert!(b.files().contains_key("002/Baum.md"));
    assert!(remote.files().contains_key("002/Baum.md"), "uploaded again, with the new entry");
}

#[test]
fn two_new_languages_with_the_same_index_are_both_kept() {
    let remote = MemoryRemote::default();
    let (a, c) = (Device::new("a8"), Device::new("c8"));
    let en = a.language("English");
    a.save(en, None, "hello", "en");
    a.sync(&remote);

    let it = c.language("Italiano");
    assert_eq!(it, 1);
    c.save(it, None, "ciao", "it");
    c.sync(&remote);

    let names: Vec<(u32, String)> = dictionary::list_languages(&c.root).unwrap().into_iter().map(|l| (l.index, l.name)).collect();
    assert_eq!(names, [(1, "English".to_string()), (2, "Italiano".to_string())]);
    assert!(c.files().contains_key("002/ciao.md") && c.files().contains_key("001/hello.md"));

    a.sync(&remote);
    assert_eq!(a.files(), c.files());
}

#[test]
fn a_language_deleted_elsewhere_whose_index_was_reused_is_deleted_here() {
    let remote = MemoryRemote::default();
    let (a, b) = (Device::new("a12"), Device::new("b12"));
    a.language("English");
    let de = a.language("Deutsch");
    a.sync(&remote);
    b.sync(&remote);

    a.delete_language(de);
    assert_eq!(a.language("Italiano"), de, "the freed index is reused");
    a.sync(&remote);

    let report = b.sync(&remote);
    assert_eq!(report.deleted_here, 1);
    let names: Vec<String> = dictionary::list_languages(&b.root).unwrap().into_iter().map(|l| l.name).collect();
    assert_eq!(names, ["English", "Italiano"], "Deutsch is gone, not moved and uploaded again");
    assert_eq!(a.files(), b.files());
}

#[test]
fn an_emptied_filen_folder_never_empties_this_device() {
    let a = Device::new("a9");
    let en = a.language("English");
    a.save(en, None, "hello", "x");
    a.sync(&MemoryRemote::default());

    let fresh = MemoryRemote::default();
    let report = a.sync(&fresh);
    assert_eq!((report.deleted_here, report.uploaded), (0, 2));
    assert!(a.files().contains_key("001/hello.md"));
    assert!(fresh.files().contains_key("001/hello.md"));
}

#[test]
fn syncing_only_some_languages_leaves_the_others_alone() {
    let remote = MemoryRemote::default();
    let a = Device::new("a10");
    let en = a.language("English");
    let de = a.language("Deutsch");
    a.save(en, None, "hello", "x");
    a.save(de, None, "Haus", "y");
    let report = a.sync_only(&remote, Some(&[de]));
    assert_eq!(report.languages, 1);
    assert!(remote.files().contains_key("002/Haus.md"));
    assert!(!remote.files().keys().any(|k| k.starts_with("001")));
}

#[test]
fn files_that_are_not_part_of_the_dictionary_are_left_alone() {
    let remote = MemoryRemote::default();
    let a = Device::new("a11");
    let en = a.language("English");
    std::fs::write(a.root.join("001").join("notes.txt"), "mine").unwrap();
    std::fs::write(a.root.join("001").join("half.md.tmp"), "partial").unwrap();
    a.save(en, None, "hello", "x");
    a.sync(&remote);
    assert!(!remote.files().keys().any(|k| k.ends_with(".txt") || k.ends_with(".tmp")));
}

// ── The decision table ────────────────────────────────────────────────────────

#[test]
fn the_three_way_decisions() {
    let local = |hash: &str| LocalFile { name: "w.md".into(), hash: hash.into() };
    let remote = |uuid: &str, hash: &str| Item { uuid: uuid.into(), name: "w.md".into(), is_dir: false, hash: Some(hash.into()) };
    let base = |hash: &str, uuid: &str| SyncedFile { local_hash: hash.into(), remote_uuid: uuid.into() };
    let d = |l: Option<LocalFile>, r: Option<Item>, b: Option<SyncedFile>| decide("w.md", l.as_ref(), r.as_ref(), b.as_ref());

    assert_eq!(d(Some(local("h")), Some(remote("u", "h")), Some(base("h", "u"))), None, "nothing changed");
    assert!(matches!(d(Some(local("h2")), Some(remote("u", "h")), Some(base("h", "u"))), Some(Action::Upload { replaces: Some(_), .. })));
    assert!(matches!(d(Some(local("h")), Some(remote("u2", "h2")), Some(base("h", "u"))), Some(Action::Download { .. })));
    assert!(matches!(d(Some(local("h2")), Some(remote("u2", "h3")), Some(base("h", "u"))), Some(Action::Reconcile { .. })));
    assert!(matches!(d(Some(local("h2")), Some(remote("u2", "h2")), Some(base("h", "u"))), Some(Action::Record { .. })), "the same edit on both sides");
    assert!(matches!(d(None, Some(remote("u", "h")), Some(base("h", "u"))), Some(Action::TrashRemote { .. })));
    assert!(matches!(d(None, Some(remote("u2", "h2")), Some(base("h", "u"))), Some(Action::Download { .. })), "deleted here, changed there: kept");
    assert!(matches!(d(Some(local("h")), None, Some(base("h", "u"))), Some(Action::DeleteLocal { .. })));
    assert!(matches!(d(Some(local("h2")), None, Some(base("h", "u"))), Some(Action::Upload { replaces: None, .. })), "deleted there, changed here: kept");
    assert!(matches!(d(Some(local("h")), None, None), Some(Action::Upload { .. })));
    assert!(matches!(d(None, Some(remote("u", "h")), None), Some(Action::Download { .. })));
    assert!(matches!(d(Some(local("h")), Some(remote("u", "h")), None), Some(Action::Record { .. })));
    assert!(matches!(d(Some(local("h")), Some(remote("u", "x")), None), Some(Action::Reconcile { .. })));
    assert!(matches!(d(None, None, Some(base("h", "u"))), Some(Action::Forget { .. })));
}

#[test]
fn conflict_copies_get_unique_names() {
    let name = conflict_name("hello.md", &HashSet::new());
    assert!(name.starts_with("hello (conflict ") && name.ends_with(").md"), "{name}");
    let taken: HashSet<String> = [name.to_lowercase()].into();
    let second = conflict_name("hello.md", &taken);
    assert!(second.ends_with(" ~2.md"), "{second}");
    assert!(conflict_name(&format!("{}.md", "x".repeat(100)), &HashSet::new()).chars().count() <= names::MAX_PART + 3);
}

// ── Each change done in Filen as it's made (`mirror`) ─────────────────────────

#[test]
fn each_language_change_is_done_in_filen() {
    let remote = MemoryRemote::default();
    let a = Device::new("m1");
    let en = a.language("English");
    let report = a.mirror(&remote, Change::Language { index: en });
    assert_eq!(report.uploaded, 1);
    assert_eq!(remote.dirs(), ["001", "001-English"].map(String::from).into());
    assert!(remote.files().contains_key("001/[language].json"));
    assert_eq!(remote.files()["001-English/.keep"], "-");
    a.assert_in_step(&remote);

    dictionary::update_language(&a.root, en, "British English", "en-GB").unwrap();
    a.mirror(&remote, Change::Language { index: en });
    assert_eq!(remote.dirs(), ["001", "001-British English"].map(String::from).into());
    assert!(remote.files()["001/[language].json"].contains("en-GB"));
    a.assert_in_step(&remote);

    let guid = dictionary::language_guid(&dictionary::short_folder(&a.root, en)).unwrap();
    a.delete_language(en);
    let report = a.mirror(&remote, Change::LanguageDeleted { index: en, guid: guid.clone() });
    assert_eq!(report.deleted_in_filen, 1);
    assert!(remote.dirs().is_empty());
    assert!(!cache::is_tombstoned(&a.db.lock().unwrap(), &a.root.to_string_lossy(), &guid).unwrap());
}

#[test]
fn each_entry_change_touches_only_that_entry_in_filen() {
    let remote = MemoryRemote::default();
    let a = Device::new("m2");
    let en = a.language("English");
    a.save(en, None, "untouched", "stays as it is");
    a.sync(&remote);
    let untouched_id = remote.nodes.lock().unwrap().iter().find(|(_, n)| n.name == "untouched.md").map(|(id, _)| id.clone()).unwrap();

    let hello = a.save(en, None, "hello", "v1");
    let report = a.mirror(&remote, Device::entries(en, &[&hello]));
    assert_eq!((report.uploaded, report.deleted_in_filen), (1, 0));
    assert_eq!(remote.files()["001/hello.md"], "# hello\n\nv1\n");

    // A renamed word: the new file is uploaded, the old one trashed.
    let renamed = a.save(en, Some(&hello), "hi", "v2");
    let report = a.mirror(&remote, Device::entries(en, &[&renamed, &hello]));
    assert_eq!((report.uploaded, report.deleted_in_filen), (1, 1));
    assert!(remote.files().contains_key("001/hi.md") && !remote.files().contains_key("001/hello.md"));

    a.delete(en, &renamed);
    let report = a.mirror(&remote, Device::entries(en, &[&renamed]));
    assert_eq!(report.deleted_in_filen, 1);
    assert!(!remote.files().contains_key("001/hi.md"));

    assert!(remote.nodes.lock().unwrap().contains_key(&untouched_id), "the other entry's file was never replaced");
    a.assert_in_step(&remote);
}

#[test]
fn a_change_never_overwrites_an_edit_made_on_another_device() {
    let remote = MemoryRemote::default();
    let (a, b) = (Device::new("m3a"), Device::new("m3b"));
    let en = a.language("English");
    a.save(en, None, "hello", "original");
    a.sync(&remote);
    b.sync(&remote);

    b.save(en, Some("hello.md"), "hello", "edited on b");
    b.mirror(&remote, Device::entries(en, &["hello.md"]));
    a.save(en, Some("hello.md"), "hello", "edited on a");
    let report = a.mirror(&remote, Device::entries(en, &["hello.md"]));
    assert_eq!(report.conflicts, ["hello"]);
    let files = a.files();
    assert_eq!(files["001/hello.md"], "# hello\n\nedited on a\n");
    let copy = files.keys().find(|k| k.contains("(conflict ")).expect("a conflict copy");
    assert_eq!(files[copy], "# hello\n\nedited on b\n");
    assert_eq!(remote.files(), a.files(), "Filen has both versions too");

    // Deleting an entry another device has changed meanwhile brings that version back instead.
    b.save(en, Some("hello.md"), "hello", "edited on b again");
    b.sync(&remote);
    a.delete(en, "hello.md");
    let report = a.mirror(&remote, Device::entries(en, &["hello.md"]));
    assert_eq!((report.deleted_in_filen, report.downloaded), (0, 1));
    assert_eq!(a.files()["001/hello.md"], "# hello\n\nedited on b again\n");
}

#[test]
fn a_change_in_a_language_not_in_filen_yet_uploads_all_of_it() {
    let remote = MemoryRemote::default();
    let a = Device::new("m4");
    let en = a.language("English");
    a.save(en, None, "one", "1");
    let two = a.save(en, None, "two", "2");
    let report = a.mirror(&remote, Device::entries(en, &[&two]));
    assert_eq!(report.uploaded, 3, "the language file and both entries");
    a.assert_in_step(&remote);
}

#[test]
fn a_new_language_where_filen_has_another_one_is_moved_as_in_a_sync() {
    let remote = MemoryRemote::default();
    let (a, b) = (Device::new("m5a"), Device::new("m5b"));
    let en = a.language("English");
    a.mirror(&remote, Change::Language { index: en });
    let de = b.language("Deutsch");
    assert_eq!(de, en);
    let report = b.mirror(&remote, Change::Language { index: de });
    assert_eq!(report.moved, 1);
    assert_eq!(remote.dirs(), ["001", "001-English", "002", "002-Deutsch"].map(String::from).into());
}
