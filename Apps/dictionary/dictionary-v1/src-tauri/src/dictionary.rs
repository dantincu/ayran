//! The dictionary on disk, in the data folder:
//!
//! ```text
//! <data folder>/
//!   001/                       a language's short folder (folder-pairs strategy): its data
//!     [language].json          {"Title", "Code", "CreatedAt", "UpdatedAt", "LanguageGuid"}
//!     hello.md                 one entry: "# hello" then the description, in markdown
//!     polish ~2.md             a second entry whose name would clash ("Polish" / "polish")
//!   001-English/.keep          the language's full folder: says what 001 is
//! ```
//!
//! An entry's word is its file's primary heading (so the files read well anywhere: on disk, in Filen,
//! in any markdown editor); the file name is derived from the word and only has to be unique.

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use crate::{cache, folder_pairs, fsutil, names};

pub const LANGUAGE_FILE: &str = "[language].json";

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "PascalCase")]
pub struct LanguageFile {
    pub title: String,
    #[serde(default)]
    pub code: String,
    pub created_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<String>,
    pub language_guid: String,
    /// Any other keys, kept as they are.
    #[serde(flatten)]
    pub extra: serde_json::Map<String, serde_json::Value>,
}

pub fn read_language_file(short: &Path) -> Result<Option<LanguageFile>, String> {
    let path = short.join(LANGUAGE_FILE);
    match std::fs::read(&path) {
        Ok(bytes) => serde_json::from_slice(&bytes).map(Some).map_err(|e| format!("{LANGUAGE_FILE} isn't valid: {e}")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("{}: {e}", path.display())),
    }
}

pub fn write_language_file(short: &Path, file: &LanguageFile) -> Result<(), String> {
    let mut json = serde_json::to_string_pretty(file).map_err(|e| e.to_string())?;
    json.push('\n');
    fsutil::write_atomic(&short.join(LANGUAGE_FILE), json.as_bytes())
}

pub fn language_guid(short: &Path) -> Option<String> {
    read_language_file(short).ok().flatten().map(|f| f.language_guid)
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Language {
    pub index: u32,
    pub name: String,
    pub code: String,
    pub entry_count: usize,
    /// Why the language's `[language].json` couldn't be read, if it couldn't.
    pub problem: Option<String>,
}

pub fn short_folder(root: &Path, index: u32) -> PathBuf {
    root.join(folder_pairs::short_name(index))
}

/// A language's short folder, which must exist.
pub fn language_folder(root: &Path, index: u32) -> Result<PathBuf, String> {
    let folder = short_folder(root, index);
    if folder.is_dir() {
        Ok(folder)
    } else {
        Err(format!("There is no language {} in the data folder.", folder_pairs::short_name(index)))
    }
}

pub fn list_languages(root: &Path) -> Result<Vec<Language>, String> {
    let mut languages = Vec::new();
    for pair in folder_pairs::list(root)?.into_iter().filter(|p| p.has_short) {
        let short = short_folder(root, pair.index);
        let (file, problem) = match read_language_file(&short) {
            Ok(Some(file)) => (Some(file), None),
            Ok(None) => (None, Some(format!("{LANGUAGE_FILE} is missing."))),
            Err(e) => (None, Some(e)),
        };
        let name = file
            .as_ref()
            .map(|f| f.title.clone())
            .or(pair.part.clone())
            .unwrap_or_else(|| format!("Language {}", folder_pairs::short_name(pair.index)));
        languages.push(Language {
            index: pair.index,
            name,
            code: file.map(|f| f.code).unwrap_or_default(),
            entry_count: entry_files(&short)?.len(),
            problem,
        });
    }
    Ok(languages)
}

fn check_language_name(root: &Path, name: &str, except: Option<u32>) -> Result<String, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("The language needs a name.".to_string());
    }
    if name.contains(['\n', '\r']) || name.chars().count() > 200 {
        return Err("A language name is one line of at most 200 characters.".to_string());
    }
    let wanted = names::normalize(name);
    if let Some(other) = list_languages(root)?.into_iter().find(|l| Some(l.index) != except && names::normalize(&l.name) == wanted) {
        return Err(format!("There already is a language called \"{}\".", other.name));
    }
    Ok(name.to_string())
}

pub fn create_language(root: &Path, name: &str, code: &str) -> Result<u32, String> {
    let name = check_language_name(root, name, None)?;
    let index = folder_pairs::create(root, &names::name_part_from_title(&name))?;
    let file = LanguageFile {
        title: name,
        code: code.trim().to_string(),
        created_at: names::timestamp_now(),
        updated_at: None,
        language_guid: uuid::Uuid::new_v4().to_string(),
        extra: Default::default(),
    };
    if let Err(e) = write_language_file(&short_folder(root, index), &file) {
        let _ = folder_pairs::delete(root, index);
        return Err(e);
    }
    Ok(index)
}

/// Renames a language and/or changes its code: its `[language].json` first, then its full folder.
pub fn update_language(root: &Path, index: u32, name: &str, code: &str) -> Result<(), String> {
    let short = language_folder(root, index)?;
    let name = check_language_name(root, name, Some(index))?;
    let mut file = read_language_file(&short).ok().flatten().unwrap_or_else(|| LanguageFile {
        title: String::new(),
        code: String::new(),
        created_at: names::timestamp_now(),
        updated_at: None,
        language_guid: uuid::Uuid::new_v4().to_string(),
        extra: Default::default(),
    });
    file.title = name.clone();
    file.code = code.trim().to_string();
    file.updated_at = Some(names::timestamp_now());
    write_language_file(&short, &file)?;
    folder_pairs::set_part(root, index, &names::name_part_from_title(&name))
}

/// Makes the language's full folder match the title in its `[language].json` (after a sync changed it).
pub fn refresh_language_marker(root: &Path, index: u32) -> Result<(), String> {
    let short = short_folder(root, index);
    let part = match read_language_file(&short) {
        Ok(Some(file)) => names::name_part_from_title(&file.title),
        _ => return Ok(()),
    };
    folder_pairs::set_part(root, index, &part)
}

/// Deletes a language's folders and returns its GUID (if it had one) so the deletion can be synced.
pub fn delete_language(conn: &Connection, root: &Path, index: u32) -> Result<Option<String>, String> {
    let short = language_folder(root, index)?;
    let guid = language_guid(&short);
    folder_pairs::delete(root, index)?;
    cache::forget_folder(conn, &folder_key(&short))?;
    Ok(guid)
}

// ── Entries ───────────────────────────────────────────────────────────────────

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EntrySummary {
    pub file: String,
    pub word: String,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub file: String,
    pub word: String,
    pub description: String,
}

pub fn is_entry_file(name: &str) -> bool {
    name.ends_with(names::ENTRY_EXTENSION) && name.len() > names::ENTRY_EXTENSION.len()
}

/// The entry files of a language folder: name, modification time (ms) and size.
fn entry_files(folder: &Path) -> Result<Vec<(String, i64, i64)>, String> {
    let mut files = Vec::new();
    for entry in std::fs::read_dir(folder).map_err(|e| format!("{}: {e}", folder.display()))?.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if !is_entry_file(&name) {
            continue;
        }
        let Ok(meta) = entry.metadata() else { continue };
        if !meta.is_file() {
            continue;
        }
        let mtime = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        files.push((name, mtime, meta.len() as i64));
    }
    Ok(files)
}

/// How the search index names a language folder.
pub fn folder_key(folder: &Path) -> String {
    folder.to_string_lossy().into_owned()
}

/// Brings the search index of `folder` up to date with its files (re-reading only the files whose
/// time or size changed) and returns every entry.
pub fn list_entries(conn: &Connection, folder: &Path) -> Result<Vec<EntrySummary>, String> {
    let key = folder_key(folder);
    let mut indexed = cache::indexed_files(conn, &key)?;
    let mut entries = Vec::new();
    for (file, mtime, size) in entry_files(folder)? {
        let word = match indexed.remove(&file) {
            Some(known) if known.mtime == mtime && known.size == size => known.word,
            _ => {
                let content = std::fs::read(folder.join(&file)).map_err(|e| format!("{file}: {e}"))?;
                let (word, description) = names::parse_entry(&String::from_utf8_lossy(&content), &names::fallback_word(&file));
                cache::put_indexed(conn, &key, &file, &word, &description, mtime, size)?;
                word
            }
        };
        entries.push(EntrySummary { file, word });
    }
    // What's left was deleted (or renamed) outside the app.
    for file in indexed.keys() {
        cache::remove_indexed(conn, &key, file)?;
    }
    Ok(entries)
}

/// The entries whose word, or (with `in_descriptions`) description, contains `query`.
pub fn search(conn: &Connection, folder: &Path, query: &str, in_descriptions: bool) -> Result<Vec<String>, String> {
    list_entries(conn, folder)?;
    cache::search(conn, &folder_key(folder), query, in_descriptions)
}

fn check_entry_file(file: &str) -> Result<(), String> {
    if !is_entry_file(file) || file.contains(['/', '\\']) || file.starts_with("..") {
        return Err(format!("\"{file}\" isn't an entry file."));
    }
    Ok(())
}

pub fn read_entry(folder: &Path, file: &str) -> Result<Entry, String> {
    check_entry_file(file)?;
    let content = std::fs::read(folder.join(file)).map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => "This entry no longer exists.".to_string(),
        _ => format!("{file}: {e}"),
    })?;
    let (word, description) = names::parse_entry(&String::from_utf8_lossy(&content), &names::fallback_word(file));
    Ok(Entry { file: file.to_string(), word, description })
}

/// Whether `file` is already the right name for an entry whose name part is `part`: `part.md` or
/// `part ~N.md` (case-sensitively, so a change of case renames the file).
fn file_fits(file: &str, part: &str) -> bool {
    let Some(stem) = file.strip_suffix(names::ENTRY_EXTENSION) else { return false };
    if stem == part {
        return true;
    }
    match stem.rsplit_once(" ~") {
        // The base is the whole part, or the part cut short to leave room for the suffix.
        Some((base, n)) => {
            n.parse::<u32>().is_ok()
                && (base == part || (base.chars().count() + n.len() + 2 >= names::MAX_PART - 1 && part.starts_with(base)))
        }
        None => false,
    }
}

/// Creates an entry (`file` = `None`) or rewrites one, renaming its file if the word changed. Returns
/// the entry's file name.
pub fn save_entry(conn: &Connection, folder: &Path, file: Option<&str>, word: &str, description: &str) -> Result<String, String> {
    let word = word.trim();
    if word.is_empty() {
        return Err("The entry needs a word or expression.".to_string());
    }
    if word.contains(['\n', '\r']) {
        return Err("The word or expression has to be one line.".to_string());
    }
    if let Some(current) = file {
        check_entry_file(current)?;
        if !folder.join(current).is_file() {
            return Err("This entry no longer exists (was it deleted or synced away?).".to_string());
        }
    }
    let content = names::compose_entry(word, description);
    let current_lower = file.map(str::to_lowercase);
    let taken: HashSet<String> = std::fs::read_dir(folder)
        .map_err(|e| format!("{}: {e}", folder.display()))?
        .flatten()
        .map(|e| e.file_name().to_string_lossy().to_lowercase())
        .filter(|name| Some(name) != current_lower.as_ref())
        .collect();

    let target = match file {
        Some(current) if file_fits(current, &names::name_part_from_title(word)) => current.to_string(),
        _ => names::entry_file_name(word, &taken),
    };

    match file {
        Some(current) if current != target && current.to_lowercase() == target.to_lowercase() => {
            // Only the case changes: write in place, then rename (on a case-insensitive file system,
            // writing the new name and deleting the old one would delete what was just written).
            fsutil::write_atomic(&folder.join(current), content.as_bytes())?;
            std::fs::rename(folder.join(current), folder.join(&target)).map_err(|e| e.to_string())?;
        }
        Some(current) if current != target => {
            fsutil::write_atomic(&folder.join(&target), content.as_bytes())?;
            std::fs::remove_file(folder.join(current)).map_err(|e| format!("{current}: {e}"))?;
        }
        _ => fsutil::write_atomic(&folder.join(&target), content.as_bytes())?,
    }

    let key = folder_key(folder);
    if let Some(current) = file.filter(|c| *c != target) {
        cache::remove_indexed(conn, &key, current)?;
    }
    // The index picks the new file up with its real time and size the next time the list is read.
    list_entries(conn, folder)?;
    Ok(target)
}

pub fn delete_entry(conn: &Connection, folder: &Path, file: &str) -> Result<(), String> {
    check_entry_file(file)?;
    match std::fs::remove_file(folder.join(file)) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(format!("{file}: {e}")),
        _ => {}
    }
    cache::remove_indexed(conn, &folder_key(folder), file)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn conn() -> Connection {
        crate::cache::open(&crate::fsutil::test_dir("dict-db").join("cache.db")).unwrap()
    }

    #[test]
    fn languages_are_folder_pairs_with_a_language_file() {
        let root = crate::fsutil::test_dir("dict-lang");
        let c = conn();
        assert_eq!(create_language(&root, "English", "en").unwrap(), 1);
        assert_eq!(create_language(&root, "Deutsch / German", "de").unwrap(), 2);
        assert!(create_language(&root, "english", "").is_err(), "names are unique, ignoring case");
        assert!(create_language(&root, "  ", "").is_err());
        assert!(root.join("002-Deutsch % German").join(".keep").exists());

        let langs = list_languages(&root).unwrap();
        assert_eq!(langs.len(), 2);
        assert_eq!((langs[1].name.as_str(), langs[1].code.as_str(), langs[1].entry_count), ("Deutsch / German", "de", 0));

        let guid = language_guid(&root.join("001")).unwrap();
        update_language(&root, 1, "British English", "en-GB").unwrap();
        assert!(root.join("001-British English").exists() && !root.join("001-English").exists());
        let file = read_language_file(&root.join("001")).unwrap().unwrap();
        assert_eq!((file.title.as_str(), file.language_guid.as_str()), ("British English", guid.as_str()));
        assert!(file.updated_at.is_some());

        assert_eq!(delete_language(&c, &root, 1).unwrap(), Some(guid));
        assert_eq!(list_languages(&root).unwrap().len(), 1);
    }

    #[test]
    fn unknown_keys_of_the_language_file_are_kept() {
        let root = crate::fsutil::test_dir("dict-extra");
        create_language(&root, "English", "").unwrap();
        let path = root.join("001").join(LANGUAGE_FILE);
        let mut value: serde_json::Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        value["Custom"] = serde_json::json!(42);
        std::fs::write(&path, value.to_string()).unwrap();
        update_language(&root, 1, "English", "en").unwrap();
        let value: serde_json::Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        assert_eq!(value["Custom"], 42);
        assert_eq!(value["Code"], "en");
    }

    #[test]
    fn entries_are_created_renamed_listed_searched_and_deleted() {
        let root = crate::fsutil::test_dir("dict-entries");
        let c = conn();
        create_language(&root, "English", "en").unwrap();
        let folder = language_folder(&root, 1).unwrap();

        let polish = save_entry(&c, &folder, None, "Polish", "From Poland.").unwrap();
        assert_eq!(polish, "Polish.md");
        let polish2 = save_entry(&c, &folder, None, "polish", "To make *shiny*.").unwrap();
        assert_eq!(polish2, "polish ~2.md");
        assert_eq!(read_entry(&folder, &polish2).unwrap().description, "To make *shiny*.");

        // Editing the description keeps the file; changing the word renames it.
        assert_eq!(save_entry(&c, &folder, Some(&polish2), "polish", "To shine.").unwrap(), "polish ~2.md");
        let shine = save_entry(&c, &folder, Some(&polish2), "shine", "To shine.").unwrap();
        assert_eq!(shine, "shine.md");
        assert!(!folder.join("polish ~2.md").exists());

        // A change of case only.
        let shine = save_entry(&c, &folder, Some(&shine), "Shine", "To shine.").unwrap();
        assert_eq!(shine, "Shine.md");
        assert!(folder.join("Shine.md").exists());
        assert_eq!(read_entry(&folder, "Shine.md").unwrap().word, "Shine");

        let mut words: Vec<String> = list_entries(&c, &folder).unwrap().into_iter().map(|e| e.word).collect();
        words.sort();
        assert_eq!(words, ["Polish", "Shine"]);
        assert_eq!(search(&c, &folder, "poland", true).unwrap(), ["Polish.md"]);
        assert!(search(&c, &folder, "poland", false).unwrap().is_empty());

        // Files changed outside the app are picked up.
        std::fs::write(folder.join("hand.md"), "# handmade\n\nby hand").unwrap();
        std::fs::remove_file(folder.join("Polish.md")).unwrap();
        let mut words: Vec<String> = list_entries(&c, &folder).unwrap().into_iter().map(|e| e.word).collect();
        words.sort();
        assert_eq!(words, ["Shine", "handmade"]);

        delete_entry(&c, &folder, "Shine.md").unwrap();
        assert_eq!(list_entries(&c, &folder).unwrap().len(), 1);
        assert!(read_entry(&folder, "../x.md").is_err());
        assert!(save_entry(&c, &folder, None, "two\nlines", "").is_err());
    }
}
