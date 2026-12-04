//! Small file-system helpers shared by the modules that write to disk.

use std::path::Path;

/// Writes `content` to a temporary file next to `path` and renames it into place, so a crash can't
/// leave a half-written file. Creates the parent folder if needed.
pub fn write_atomic(path: &Path, content: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("{}: {e}", parent.display()))?;
    }
    let mut temp_name = path.file_name().ok_or("path has no file name")?.to_os_string();
    temp_name.push(TEMP_SUFFIX);
    let temp = path.with_file_name(temp_name);
    std::fs::write(&temp, content).map_err(|e| format!("{}: {e}", temp.display()))?;
    std::fs::rename(&temp, path).map_err(|e| {
        let _ = std::fs::remove_file(&temp);
        format!("{}: {e}", path.display())
    })
}

/// What [`write_atomic`]'s temporary files end with; such files are never data.
pub const TEMP_SUFFIX: &str = ".tmp";

/// A fresh, empty folder for a test.
#[cfg(test)]
pub fn test_dir(name: &str) -> std::path::PathBuf {
    use std::sync::atomic::{AtomicU32, Ordering};
    static COUNTER: AtomicU32 = AtomicU32::new(0);
    let dir = std::env::temp_dir().join(format!(
        "ayran-dictionary-test-{name}-{}-{}",
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::SeqCst)
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}
