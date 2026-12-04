//! The app's own settings, `settings.json` in the default app data folder (nothing is kept in the
//! webview's storage). No secrets here: the Filen session is in `filen-session.enc` (see `secure_store`).

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

pub const DEFAULT_REMOTE_FOLDER: &str = "/Ayran Dictionary";

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    /// The data folder the person chose; `None` = the default one inside the app data folder.
    #[serde(default)]
    pub data_folder: Option<String>,
    /// The Filen folder the data folder mirrors.
    #[serde(default = "default_remote_folder")]
    pub remote_folder: String,
    /// The connected Filen account (only what may be shown; the session itself is encrypted elsewhere).
    #[serde(default)]
    pub filen_email: Option<String>,
    #[serde(default)]
    pub filen_user_id: Option<u64>,
}

fn default_remote_folder() -> String {
    DEFAULT_REMOTE_FOLDER.to_string()
}

impl Default for Settings {
    fn default() -> Self {
        Settings { data_folder: None, remote_folder: default_remote_folder(), filen_email: None, filen_user_id: None }
    }
}

pub fn load(path: &Path) -> Settings {
    std::fs::read(path).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default()
}

pub fn save(path: &Path, settings: &Settings) -> Result<(), String> {
    let mut json = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    json.push('\n');
    crate::fsutil::write_atomic(path, json.as_bytes())
}

/// A Filen folder path as stored: starts with `/`, no trailing `/`, no empty, `.` or `..` parts.
pub fn normalize_remote_folder(path: &str) -> Result<String, String> {
    let parts: Vec<&str> = path.split(['/', '\\']).map(str::trim).filter(|p| !p.is_empty()).collect();
    if parts.is_empty() {
        return Err("Choose a folder inside your Filen drive, not the drive's root.".to_string());
    }
    if parts.iter().any(|p| *p == "." || *p == "..") {
        return Err("\".\" and \"..\" aren't allowed in the Filen folder.".to_string());
    }
    Ok(format!("/{}", parts.join("/")))
}

/// Checks that a folder exists and can be written to.
pub fn check_writable(folder: &Path) -> Result<PathBuf, String> {
    if !folder.is_dir() {
        return Err(format!("{} isn't a folder.", folder.display()));
    }
    let probe = folder.join(".ayran-dictionary-write-test");
    std::fs::write(&probe, b"-").map_err(|e| format!("The app can't write to {}: {e}", folder.display()))?;
    let _ = std::fs::remove_file(&probe);
    Ok(folder.to_path_buf())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn remote_folders_are_normalised() {
        assert_eq!(normalize_remote_folder("Ayran Dictionary").unwrap(), "/Ayran Dictionary");
        assert_eq!(normalize_remote_folder(" /a// b /").unwrap(), "/a/b");
        assert!(normalize_remote_folder("/").is_err());
        assert!(normalize_remote_folder("/a/../b").is_err());
    }

    #[test]
    fn settings_round_trip_and_missing_keys_get_defaults() {
        let dir = crate::fsutil::test_dir("settings");
        let path = dir.join("settings.json");
        assert_eq!(load(&path).remote_folder, DEFAULT_REMOTE_FOLDER);
        let settings = Settings { data_folder: Some("/x".into()), filen_email: Some("e".into()), ..Default::default() };
        save(&path, &settings).unwrap();
        assert_eq!(load(&path).data_folder.as_deref(), Some("/x"));
        std::fs::write(&path, "{}").unwrap();
        assert_eq!(load(&path).remote_folder, DEFAULT_REMOTE_FOLDER);
    }
}
