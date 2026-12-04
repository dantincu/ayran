//! The app's SQLite database, `cache.db` in the default app data folder. It only ever holds what can
//! be rebuilt or is local bookkeeping; the dictionary itself is the markdown files.
//!
//! - `entries`: a search index of each language folder (word, normalised word and description), kept
//!   in step with the files by their modification time and size.
//! - `sync_state`: for every file synced, its content hash and Filen file id at the last sync (the
//!   "base" of the three-way comparison in `sync.rs`).
//! - `language_tombstones`: languages deleted in the app, so the next full sync deletes them in Filen too.

use std::collections::HashMap;
use std::path::Path;

use rusqlite::{params, Connection, OptionalExtension};

pub fn open(path: &Path) -> Result<Connection, String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let conn = Connection::open(path).map_err(|e| e.to_string())?;
    init(&conn)?;
    Ok(conn)
}

fn init(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "PRAGMA journal_mode = WAL;
         CREATE TABLE IF NOT EXISTS entries (
             folder TEXT NOT NULL, file TEXT NOT NULL, word TEXT NOT NULL, word_norm TEXT NOT NULL,
             desc_norm TEXT NOT NULL, mtime INTEGER NOT NULL, size INTEGER NOT NULL,
             PRIMARY KEY (folder, file));
         CREATE TABLE IF NOT EXISTS sync_state (
             scope TEXT NOT NULL, rel TEXT NOT NULL, local_hash TEXT NOT NULL, remote_uuid TEXT NOT NULL,
             PRIMARY KEY (scope, rel));
         CREATE TABLE IF NOT EXISTS language_tombstones (
             root TEXT NOT NULL, guid TEXT NOT NULL, idx INTEGER NOT NULL,
             PRIMARY KEY (root, guid));",
    )
    .map_err(|e| e.to_string())
}

fn err(e: rusqlite::Error) -> String {
    e.to_string()
}

// ── Search index ──────────────────────────────────────────────────────────────

#[derive(Debug, Clone, PartialEq)]
pub struct IndexedFile {
    pub word: String,
    pub mtime: i64,
    pub size: i64,
}

pub fn indexed_files(conn: &Connection, folder: &str) -> Result<HashMap<String, IndexedFile>, String> {
    let mut stmt = conn.prepare("SELECT file, word, mtime, size FROM entries WHERE folder = ?1").map_err(err)?;
    let rows = stmt
        .query_map(params![folder], |r| Ok((r.get::<_, String>(0)?, IndexedFile { word: r.get(1)?, mtime: r.get(2)?, size: r.get(3)? })))
        .map_err(err)?;
    rows.collect::<Result<_, _>>().map_err(err)
}

pub fn put_indexed(conn: &Connection, folder: &str, file: &str, word: &str, description: &str, mtime: i64, size: i64) -> Result<(), String> {
    conn.execute(
        "INSERT INTO entries (folder, file, word, word_norm, desc_norm, mtime, size) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(folder, file) DO UPDATE SET word = excluded.word, word_norm = excluded.word_norm,
             desc_norm = excluded.desc_norm, mtime = excluded.mtime, size = excluded.size",
        params![folder, file, word, crate::names::normalize(word), crate::names::normalize(description), mtime, size],
    )
    .map_err(err)?;
    Ok(())
}

pub fn remove_indexed(conn: &Connection, folder: &str, file: &str) -> Result<(), String> {
    conn.execute("DELETE FROM entries WHERE folder = ?1 AND file = ?2", params![folder, file]).map_err(err)?;
    Ok(())
}

pub fn forget_folder(conn: &Connection, folder: &str) -> Result<(), String> {
    conn.execute("DELETE FROM entries WHERE folder = ?1", params![folder]).map_err(err)?;
    Ok(())
}

/// The files of `folder` whose word or description contains `query` (both normalised).
pub fn search(conn: &Connection, folder: &str, query: &str, in_descriptions: bool) -> Result<Vec<String>, String> {
    let pattern = format!("%{}%", escape_like(&crate::names::normalize(query.trim())));
    let sql = if in_descriptions {
        "SELECT file FROM entries WHERE folder = ?1 AND (word_norm LIKE ?2 ESCAPE '\\' OR desc_norm LIKE ?2 ESCAPE '\\')"
    } else {
        "SELECT file FROM entries WHERE folder = ?1 AND word_norm LIKE ?2 ESCAPE '\\'"
    };
    let mut stmt = conn.prepare(sql).map_err(err)?;
    let rows = stmt.query_map(params![folder, pattern], |r| r.get::<_, String>(0)).map_err(err)?;
    rows.collect::<Result<_, _>>().map_err(err)
}

fn escape_like(text: &str) -> String {
    text.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_")
}

// ── Sync state ────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, PartialEq)]
pub struct SyncedFile {
    pub local_hash: String,
    pub remote_uuid: String,
}

/// The sync state of every file under `prefix` (`"001/"`), keyed by the rest of the key.
pub fn synced_files(conn: &Connection, scope: &str, prefix: &str) -> Result<HashMap<String, SyncedFile>, String> {
    let mut stmt = conn
        .prepare("SELECT rel, local_hash, remote_uuid FROM sync_state WHERE scope = ?1 AND substr(rel, 1, length(?2)) = ?2")
        .map_err(err)?;
    let rows = stmt
        .query_map(params![scope, prefix], |r| {
            Ok((r.get::<_, String>(0)?, SyncedFile { local_hash: r.get(1)?, remote_uuid: r.get(2)? }))
        })
        .map_err(err)?;
    let mut out = HashMap::new();
    for row in rows {
        let (rel, state) = row.map_err(err)?;
        out.insert(rel[prefix.len()..].to_string(), state);
    }
    Ok(out)
}

pub fn put_synced(conn: &Connection, scope: &str, rel: &str, state: &SyncedFile) -> Result<(), String> {
    conn.execute(
        "INSERT INTO sync_state (scope, rel, local_hash, remote_uuid) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(scope, rel) DO UPDATE SET local_hash = excluded.local_hash, remote_uuid = excluded.remote_uuid",
        params![scope, rel, state.local_hash, state.remote_uuid],
    )
    .map_err(err)?;
    Ok(())
}

pub fn remove_synced(conn: &Connection, scope: &str, rel: &str) -> Result<(), String> {
    conn.execute("DELETE FROM sync_state WHERE scope = ?1 AND rel = ?2", params![scope, rel]).map_err(err)?;
    Ok(())
}

pub fn forget_synced_prefix(conn: &Connection, scope: &str, prefix: &str) -> Result<(), String> {
    conn.execute("DELETE FROM sync_state WHERE scope = ?1 AND substr(rel, 1, length(?2)) = ?2", params![scope, prefix])
        .map_err(err)?;
    Ok(())
}

// ── Deleted languages ─────────────────────────────────────────────────────────

pub fn add_tombstone(conn: &Connection, root: &str, guid: &str, index: u32) -> Result<(), String> {
    conn.execute(
        "INSERT OR REPLACE INTO language_tombstones (root, guid, idx) VALUES (?1, ?2, ?3)",
        params![root, guid, index],
    )
    .map_err(err)?;
    Ok(())
}

pub fn is_tombstoned(conn: &Connection, root: &str, guid: &str) -> Result<bool, String> {
    conn.query_row("SELECT 1 FROM language_tombstones WHERE root = ?1 AND guid = ?2", params![root, guid], |_| Ok(()))
        .optional()
        .map(|found| found.is_some())
        .map_err(err)
}

pub fn remove_tombstone(conn: &Connection, root: &str, guid: &str) -> Result<(), String> {
    conn.execute("DELETE FROM language_tombstones WHERE root = ?1 AND guid = ?2", params![root, guid]).map_err(err)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn conn() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        init(&conn).unwrap();
        conn
    }

    #[test]
    fn search_matches_words_and_optionally_descriptions_ignoring_diacritics() {
        let c = conn();
        put_indexed(&c, "/d/001", "cafe.md", "Café", "a place for coffee", 1, 1).unwrap();
        put_indexed(&c, "/d/001", "tea.md", "tea", "drink, not café", 1, 1).unwrap();
        put_indexed(&c, "/d/002", "cafe.md", "café", "", 1, 1).unwrap();
        put_indexed(&c, "/d/001", "pct.md", "100%_sure", "", 1, 1).unwrap();

        assert_eq!(search(&c, "/d/001", "CAFE", false).unwrap(), ["cafe.md"]);
        let mut both = search(&c, "/d/001", "café", true).unwrap();
        both.sort();
        assert_eq!(both, ["cafe.md", "tea.md"]);
        assert_eq!(search(&c, "/d/001", "%_", false).unwrap(), ["pct.md"], "LIKE wildcards are matched literally");

        put_indexed(&c, "/d/001", "cafe.md", "Cafe", "changed", 2, 2).unwrap();
        assert_eq!(indexed_files(&c, "/d/001").unwrap()["cafe.md"], IndexedFile { word: "Cafe".into(), mtime: 2, size: 2 });
        remove_indexed(&c, "/d/001", "cafe.md").unwrap();
        assert_eq!(indexed_files(&c, "/d/001").unwrap().len(), 2);
    }

    #[test]
    fn sync_state_is_kept_per_scope_and_prefix() {
        let c = conn();
        let s = |h: &str| SyncedFile { local_hash: h.into(), remote_uuid: format!("u-{h}") };
        put_synced(&c, "A", "001/x.md", &s("1")).unwrap();
        put_synced(&c, "A", "001/y.md", &s("2")).unwrap();
        put_synced(&c, "A", "002/x.md", &s("3")).unwrap();
        put_synced(&c, "B", "001/x.md", &s("4")).unwrap();

        let files = synced_files(&c, "A", "001/").unwrap();
        assert_eq!(files.len(), 2);
        assert_eq!(files["x.md"], s("1"));
        forget_synced_prefix(&c, "A", "001/").unwrap();
        assert!(synced_files(&c, "A", "001/").unwrap().is_empty());
        assert_eq!(synced_files(&c, "A", "002/").unwrap().len(), 1);
        assert_eq!(synced_files(&c, "B", "001/").unwrap().len(), 1);
    }

    #[test]
    fn tombstones() {
        let c = conn();
        add_tombstone(&c, "/d", "g1", 3).unwrap();
        assert!(is_tombstoned(&c, "/d", "g1").unwrap());
        assert!(!is_tombstoned(&c, "/other", "g1").unwrap());
        remove_tombstone(&c, "/d", "g1").unwrap();
        assert!(!is_tombstoned(&c, "/d", "g1").unwrap());
    }
}
