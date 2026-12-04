//! Folder pairs, as the global folder-pairs strategy defines them (default numbering only): a thing gets
//! a **short folder** `NNN` that holds its data and a **full folder** `NNN-<name part>` beside it that
//! holds only a `.keep` file (content: one dash), so a person browsing the disk (or Filen) can tell
//! which short folder is which.
//!
//! Here each pair is a language. Indexes are at least three digits and chosen "first free" (FillGaps),
//! with the disk as the only source of truth: a bare short folder without its full folder also counts
//! as in use.

use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

pub const KEEP_FILE: &str = ".keep";
pub const KEEP_CONTENT: &str = "-";
const DIGITS: usize = 3;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Pair {
    pub index: u32,
    /// The full folder's name part; `None` when the full folder is missing.
    pub part: Option<String>,
    /// Whether the short folder (the data) exists.
    pub has_short: bool,
}

pub fn short_name(index: u32) -> String {
    format!("{index:0DIGITS$}")
}

pub fn full_name(index: u32, part: &str) -> String {
    format!("{}-{part}", short_name(index))
}

/// The index of a short folder name: only digits, at least three, written canonically (`001`, `1000`).
pub fn parse_short(name: &str) -> Option<u32> {
    if name.len() < DIGITS || !name.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let index: u32 = name.parse().ok()?;
    (short_name(index) == name).then_some(index)
}

/// The index and name part of a full folder name: three or more digits, a dash, the part.
pub fn parse_full(name: &str) -> Option<(u32, &str)> {
    let digits = name.bytes().take_while(u8::is_ascii_digit).count();
    if name.as_bytes().get(digits) != Some(&b'-') {
        return None;
    }
    let index = parse_short(&name[..digits])?;
    Some((index, &name[digits + 1..]))
}

/// The lowest index, from 1, that isn't in `used`.
pub fn first_free(used: &BTreeSet<u32>) -> u32 {
    (1..).find(|i| !used.contains(i)).unwrap()
}

/// Every pair in `parent`, by index (an absent parent has none).
pub fn list(parent: &Path) -> Result<Vec<Pair>, String> {
    let mut pairs: BTreeMap<u32, Pair> = BTreeMap::new();
    let entries = match std::fs::read_dir(parent) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(format!("{}: {e}", parent.display())),
    };
    let mut fulls: Vec<(u32, String)> = Vec::new();
    for entry in entries.flatten() {
        if !entry.file_type().map(|t| t.is_dir()).unwrap_or(false) {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if let Some(index) = parse_short(&name) {
            pairs.entry(index).or_insert(Pair { index, part: None, has_short: false }).has_short = true;
        } else if let Some((index, part)) = parse_full(&name) {
            fulls.push((index, part.to_string()));
        }
    }
    fulls.sort();
    for (index, part) in fulls {
        let pair = pairs.entry(index).or_insert(Pair { index, part: None, has_short: false });
        pair.part.get_or_insert(part);
    }
    Ok(pairs.into_values().collect())
}

pub fn used_indexes(parent: &Path) -> Result<BTreeSet<u32>, String> {
    Ok(list(parent)?.into_iter().map(|p| p.index).collect())
}

/// Creates a new pair with the first free index.
pub fn create(parent: &Path, part: &str) -> Result<u32, String> {
    let index = first_free(&used_indexes(parent)?);
    create_at(parent, index, part)?;
    Ok(index)
}

/// Creates (or completes) the pair `index`: its short folder, its full folder named after `part` and the
/// `.keep`. Full folders of the same index with another part are renamed to it.
pub fn create_at(parent: &Path, index: u32, part: &str) -> Result<(), String> {
    let short = parent.join(short_name(index));
    std::fs::create_dir_all(&short).map_err(|e| format!("{}: {e}", short.display()))?;
    set_part(parent, index, part)
}

/// Makes the full folder of pair `index` be named after `part` (renaming the existing one, or creating
/// it), and makes sure it holds its `.keep`.
pub fn set_part(parent: &Path, index: u32, part: &str) -> Result<(), String> {
    let wanted = full_name(index, part);
    let target = parent.join(&wanted);
    let existing = full_folders(parent, index)?;
    if !existing.iter().any(|n| n == &wanted) {
        match existing.first() {
            // Case-only renames work on case-insensitive file systems too.
            Some(old) => std::fs::rename(parent.join(old), &target).map_err(|e| format!("{}: {e}", target.display()))?,
            None => std::fs::create_dir_all(&target).map_err(|e| format!("{}: {e}", target.display()))?,
        }
    }
    ensure_keep(&target)
}

/// Deletes both folders of pair `index` and everything in the short one.
pub fn delete(parent: &Path, index: u32) -> Result<(), String> {
    let short = parent.join(short_name(index));
    if short.exists() {
        std::fs::remove_dir_all(&short).map_err(|e| format!("{}: {e}", short.display()))?;
    }
    for name in full_folders(parent, index)? {
        let path = parent.join(name);
        std::fs::remove_dir_all(&path).map_err(|e| format!("{}: {e}", path.display()))?;
    }
    Ok(())
}

/// Moves pair `from` to the free index `to` (both folders).
pub fn renumber(parent: &Path, from: u32, to: u32) -> Result<(), String> {
    if used_indexes(parent)?.contains(&to) {
        return Err(format!("Index {} is already in use in {}.", short_name(to), parent.display()));
    }
    let short = parent.join(short_name(from));
    if short.exists() {
        std::fs::rename(&short, parent.join(short_name(to))).map_err(|e| format!("{}: {e}", short.display()))?;
    }
    for name in full_folders(parent, from)? {
        let (_, part) = parse_full(&name).expect("listed as a full folder");
        std::fs::rename(parent.join(&name), parent.join(full_name(to, part))).map_err(|e| format!("{name}: {e}"))?;
    }
    Ok(())
}

/// Gives every full folder in `parent` its `.keep` if it lacks one; returns how many it wrote.
pub fn repair(parent: &Path) -> Result<usize, String> {
    let mut written = 0;
    for pair in list(parent)? {
        for name in full_folders(parent, pair.index)? {
            let keep = parent.join(&name).join(KEEP_FILE);
            if std::fs::read_to_string(&keep).ok().as_deref() != Some(KEEP_CONTENT) {
                ensure_keep(&parent.join(&name))?;
                written += 1;
            }
        }
    }
    Ok(written)
}

fn ensure_keep(full_folder: &Path) -> Result<(), String> {
    let keep = full_folder.join(KEEP_FILE);
    if std::fs::read_to_string(&keep).ok().as_deref() == Some(KEEP_CONTENT) {
        return Ok(());
    }
    std::fs::write(&keep, KEEP_CONTENT).map_err(|e| format!("{}: {e}", keep.display()))
}

/// The names of the full folders of pair `index` (normally one), sorted.
fn full_folders(parent: &Path, index: u32) -> Result<Vec<String>, String> {
    let entries = match std::fs::read_dir(parent) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(format!("{}: {e}", parent.display())),
    };
    let mut names: Vec<String> = entries
        .flatten()
        .filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false))
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|name| parse_full(name).map(|(i, _)| i) == Some(index))
        .collect();
    names.sort();
    Ok(names)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_parse_back_only_when_written_canonically() {
        assert_eq!(short_name(7), "007");
        assert_eq!(short_name(1000), "1000");
        assert_eq!(parse_short("007"), Some(7));
        assert_eq!(parse_short("07"), None);
        assert_eq!(parse_short("0007"), None);
        assert_eq!(parse_short("1000"), Some(1000));
        assert_eq!(parse_full("001-English"), Some((1, "English")));
        assert_eq!(parse_full("001-a-b"), Some((1, "a-b")));
        assert_eq!(parse_full("001"), None);
        assert_eq!(parse_full("01-x"), None);
    }

    #[test]
    fn pairs_are_created_first_free_and_keep_their_keep_file() {
        let dir = crate::fsutil::test_dir("pairs");
        assert_eq!(create(&dir, "English").unwrap(), 1);
        assert_eq!(create(&dir, "Deutsch").unwrap(), 2);
        assert_eq!(create(&dir, "Français").unwrap(), 3);
        assert_eq!(std::fs::read_to_string(dir.join("001-English").join(KEEP_FILE)).unwrap(), "-");

        delete(&dir, 2).unwrap();
        assert!(!dir.join("002").exists() && !dir.join("002-Deutsch").exists());
        assert_eq!(create(&dir, "Italiano").unwrap(), 2, "gaps are filled");

        // A bare short folder (its marker lost) still counts as in use.
        std::fs::create_dir(dir.join("004")).unwrap();
        assert_eq!(create(&dir, "Español").unwrap(), 5);

        let listed = list(&dir).unwrap();
        assert_eq!(listed.iter().map(|p| p.index).collect::<Vec<_>>(), [1, 2, 3, 4, 5]);
        assert_eq!(listed[3], Pair { index: 4, part: None, has_short: true });
    }

    #[test]
    fn renaming_renumbering_and_repairing() {
        let dir = crate::fsutil::test_dir("pairs-rename");
        create(&dir, "english").unwrap();
        set_part(&dir, 1, "English").unwrap();
        assert_eq!(list(&dir).unwrap()[0].part.as_deref(), Some("English"));
        assert!(dir.join("001-English").join(KEEP_FILE).exists());

        std::fs::write(dir.join("001").join("x.md"), "x").unwrap();
        renumber(&dir, 1, 7).unwrap();
        assert!(dir.join("007").join("x.md").exists() && dir.join("007-English").exists());
        assert!(!dir.join("001").exists());

        std::fs::remove_file(dir.join("007-English").join(KEEP_FILE)).unwrap();
        assert_eq!(repair(&dir).unwrap(), 1);
        assert_eq!(repair(&dir).unwrap(), 0);
    }
}
