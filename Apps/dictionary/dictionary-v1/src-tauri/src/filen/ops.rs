//! Operations on one Filen account, by folder/file id (uuid), which is what a sync wants: it lists a
//! folder once and then works on what it found. Filen stores every name encrypted, so listing decrypts
//! each child's metadata; uploads and downloads go through Filen's 1 MiB encrypted chunks.
//!
//! Adapted from Ayran CsDrive WebHost's path-based `filen/ops.rs` (same protocol code).

use serde::Deserialize;
use sha2::{Digest, Sha512};

use super::{api, crypto, Session};

const CHUNK_SIZE: usize = 1_048_576;

/// A file or folder in a Filen folder.
#[derive(Debug, Clone, PartialEq)]
pub struct Item {
    pub uuid: String,
    pub name: String,
    pub is_dir: bool,
    /// For files: hex SHA-512 of the content, when the uploader recorded it (this app always does).
    pub hash: Option<String>,
}

#[derive(Deserialize)]
struct DirContentResponse {
    uploads: Vec<DirUpload>,
    folders: Vec<DirFolder>,
}

#[derive(Deserialize)]
struct DirUpload {
    uuid: String,
    metadata: String,
}

#[derive(Deserialize)]
struct DirFolder {
    uuid: String,
    name: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FileMetadata {
    name: String,
    key: String,
    #[serde(default)]
    hash: Option<String>,
}

#[derive(Deserialize)]
struct FileInfoResponse {
    region: String,
    bucket: String,
    metadata: String,
    chunks: u32,
    version: u8,
}

#[derive(Deserialize)]
struct CreateDirResponse {
    uuid: String,
}

fn decrypt_folder_name(encrypted: &str, master_keys: &[String]) -> Result<String, String> {
    let plain = crypto::decrypt_metadata(encrypted, master_keys)?;
    // Stored as `{"name":"…"}`, though older data may be the bare name.
    if let Ok(value) = serde_json::from_str::<serde_json::Value>(&plain) {
        if let Some(name) = value.get("name").and_then(|n| n.as_str()) {
            return Ok(name.to_string());
        }
    }
    Ok(plain)
}

/// The children of a folder. Anything whose name can't be decrypted is left out.
pub async fn list(s: &Session, dir_uuid: &str) -> Result<Vec<Item>, String> {
    let content: DirContentResponse =
        api::post(&s.client, "/v3/dir/content", &serde_json::json!({ "uuid": dir_uuid }), Some(&s.api_key)).await?;
    let mut items = Vec::with_capacity(content.folders.len() + content.uploads.len());
    for folder in content.folders {
        if let Ok(name) = decrypt_folder_name(&folder.name, &s.master_keys) {
            items.push(Item { uuid: folder.uuid, name, is_dir: true, hash: None });
        }
    }
    for upload in content.uploads {
        let meta = crypto::decrypt_metadata(&upload.metadata, &s.master_keys)
            .and_then(|plain| serde_json::from_str::<FileMetadata>(&plain).map_err(|e| e.to_string()));
        if let Ok(meta) = meta {
            items.push(Item { uuid: upload.uuid, name: meta.name, is_dir: false, hash: meta.hash.filter(|h| !h.is_empty()) });
        }
    }
    Ok(items)
}

/// Filen names are unique case-insensitively, so look up that way, preferring an exact match.
pub fn find<'a>(items: &'a [Item], name: &str) -> Option<&'a Item> {
    items
        .iter()
        .find(|i| i.name == name)
        .or_else(|| items.iter().find(|i| i.name.to_lowercase() == name.to_lowercase()))
}

/// The id of the folder at `path` (`/Ayran Dictionary`), creating it and any missing parents.
pub async fn ensure_path(s: &Session, path: &str) -> Result<String, String> {
    let mut uuid = s.base_folder_uuid.clone();
    for name in path.split('/').filter(|n| !n.is_empty()) {
        if name == "." || name == ".." {
            return Err(format!("\"{path}\": \".\" and \"..\" aren't allowed in a Filen path."));
        }
        let items = list(s, &uuid).await?;
        uuid = match find(&items, name) {
            Some(item) if item.is_dir => item.uuid.clone(),
            Some(_) => return Err(format!("\"{name}\" in \"{path}\" is a file in Filen, not a folder.")),
            None => create_dir(s, &uuid, name).await?,
        };
    }
    Ok(uuid)
}

pub async fn create_dir(s: &Session, parent_uuid: &str, name: &str) -> Result<String, String> {
    let master_key = s.master_keys.last().ok_or("The account has no master key.")?;
    let name_enc = crypto::encrypt_metadata(&serde_json::json!({ "name": name }).to_string(), master_key)?;
    let created: CreateDirResponse = api::post(
        &s.client,
        "/v3/dir/create",
        &serde_json::json!({
            "uuid": uuid::Uuid::new_v4().to_string(), "name": name_enc,
            "nameHashed": s.hash_name(name)?, "parent": parent_uuid
        }),
        Some(&s.api_key),
    )
    .await?;
    Ok(created.uuid)
}

pub async fn rename_dir(s: &Session, uuid: &str, new_name: &str) -> Result<(), String> {
    let master_key = s.master_keys.last().ok_or("The account has no master key.")?;
    let name_enc = crypto::encrypt_metadata(&serde_json::json!({ "name": new_name }).to_string(), master_key)?;
    api::post_ok(
        &s.client,
        "/v3/dir/rename",
        &serde_json::json!({ "uuid": uuid, "name": name_enc, "nameHashed": s.hash_name(new_name)? }),
        &s.api_key,
    )
    .await
}

/// Moves a file or folder to Filen's trash (from where it can still be restored).
pub async fn trash(s: &Session, item: &Item) -> Result<(), String> {
    let endpoint = if item.is_dir { "/v3/dir/trash" } else { "/v3/file/trash" };
    api::post_ok(&s.client, endpoint, &serde_json::json!({ "uuid": item.uuid }), &s.api_key).await
}

/// A file's whole content.
pub async fn download(s: &Session, uuid: &str) -> Result<Vec<u8>, String> {
    let info: FileInfoResponse = api::post(&s.client, "/v3/file", &serde_json::json!({ "uuid": uuid }), Some(&s.api_key)).await?;
    let meta: FileMetadata =
        serde_json::from_str(&crypto::decrypt_metadata(&info.metadata, &s.master_keys)?).map_err(|e| e.to_string())?;
    let mut content = Vec::new();
    for index in 0..info.chunks {
        let encrypted = api::download_chunk(&s.client, &info.region, &info.bucket, uuid, index).await?;
        content.extend_from_slice(&crypto::decrypt_chunk(&encrypted, &meta.key, info.version)?);
    }
    Ok(content)
}

/// Uploads `content` as `name` into the folder `parent_uuid` and returns the new file's id. If
/// `replaces` is given, that file (the old version) is trashed once the new one exists.
pub async fn upload(s: &Session, parent_uuid: &str, name: &str, content: &[u8], replaces: Option<&str>) -> Result<String, String> {
    let file_uuid = uuid::Uuid::new_v4().to_string();
    let file_key = crypto::generate_file_key_v2();
    let upload_key = crypto::generate_random_string(32);

    let mut chunks = 0u32;
    for chunk in content.chunks(CHUNK_SIZE) {
        let encrypted = crypto::encrypt_chunk_v2(chunk, &file_key)?;
        let chunk_hash = hex::encode(Sha512::digest(&encrypted));
        api::upload_chunk(&s.client, &file_uuid, chunks, parent_uuid, &upload_key, &chunk_hash, &encrypted, &s.api_key).await?;
        chunks += 1;
    }

    let master_key = s.master_keys.last().ok_or("The account has no master key.")?;
    let mime = if name.ends_with(".md") {
        "text/markdown"
    } else if name.ends_with(".json") {
        "application/json"
    } else {
        "text/plain"
    };
    let size = content.len() as u64;
    let name_enc = crypto::encrypt_metadata(name, &file_key)?;
    let size_enc = crypto::encrypt_metadata(&size.to_string(), &file_key)?;
    let mime_enc = crypto::encrypt_metadata(mime, &file_key)?;
    let metadata = serde_json::json!({
        "name": name, "size": size, "mime": mime, "key": file_key, "lastModified": now_ms(),
        "hash": content_hash(content)
    });
    let metadata_enc = crypto::encrypt_metadata(&metadata.to_string(), master_key)?;

    if chunks == 0 {
        api::post_ok(
            &s.client,
            "/v3/upload/empty",
            &serde_json::json!({
                "uuid": file_uuid, "name": name_enc, "nameHashed": s.hash_name(name)?, "size": size_enc,
                "mime": mime_enc, "metadata": metadata_enc, "version": 2, "parent": parent_uuid
            }),
            &s.api_key,
        )
        .await?;
    } else {
        api::post_ok(
            &s.client,
            "/v3/upload/done",
            &serde_json::json!({
                "uuid": file_uuid, "name": name_enc, "nameHashed": s.hash_name(name)?, "size": size_enc,
                "chunks": chunks, "mime": mime_enc, "rm": crypto::generate_random_string(32),
                "metadata": metadata_enc, "version": 2, "uploadKey": upload_key
            }),
            &s.api_key,
        )
        .await?;
    }

    if let Some(old) = replaces {
        // Filen may already have made the old file a previous version of the new one; either way it
        // must not stay as a second file of the same name.
        let _ = api::post_ok(&s.client, "/v3/file/trash", &serde_json::json!({ "uuid": old }), &s.api_key).await;
    }
    Ok(file_uuid)
}

/// The hash this app compares contents by (and records in the files it uploads): hex SHA-512.
pub fn content_hash(content: &[u8]) -> String {
    hex::encode(Sha512::digest(content))
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lookups_are_case_insensitive_but_prefer_an_exact_match() {
        let item = |name: &str| Item { uuid: name.to_string(), name: name.to_string(), is_dir: false, hash: None };
        let items = [item("Polish.md"), item("polish.md")];
        assert_eq!(find(&items, "polish.md").unwrap().uuid, "polish.md");
        assert_eq!(find(&items, "POLISH.md").unwrap().uuid, "Polish.md");
        assert!(find(&items, "other.md").is_none());
    }
}
