//! Filen.io: login and the session, entirely on the Rust side. The webview never sees a credential
//! (only the account's email); the password goes from the login form straight to here and is never
//! stored.
//!
//! The session's secrets (API key, master keys…) live in one AES-256-GCM encrypted file in the default
//! app data folder (`filen-session.enc`), encrypted with the app key `secure_store` keeps in the
//! Android Keystore. `crypto`/`api` are Ayran CsDrive WebHost's, unchanged; `ops` is adapted from it.

mod api;
mod crypto;
pub mod ops;

use serde::{Deserialize, Serialize};

#[derive(Clone)]
pub struct Session {
    pub user_id: u64,
    api_key: String,
    /// Oldest first, newest last; decrypting tries newest first, encrypting uses the newest.
    master_keys: Vec<String>,
    base_folder_uuid: String,
    auth_version: u8,
    /// Salts name hashes on auth-version-3 accounts (see `crypto::derive_hmac_key`).
    hmac_key: Option<Vec<u8>>,
    client: reqwest::Client,
}

impl Session {
    /// The hash Filen uses server-side to detect duplicate names in a folder.
    fn hash_name(&self, name: &str) -> Result<String, String> {
        match (&self.hmac_key, self.auth_version) {
            (Some(key), 3) => crypto::hash_filename_hmac(name, key),
            (None, 3) => Err("This Filen account has to be reconnected before files can be changed.".to_string()),
            _ => Ok(crypto::hash_filename(name)),
        }
    }
}

/// What the encrypted session file holds.
#[derive(Serialize, Deserialize, Clone)]
pub struct StoredSession {
    api_key: String,
    master_keys: Vec<String>,
    base_folder_uuid: String,
    pub user_id: u64,
    pub email: String,
    auth_version: u8,
    #[serde(default)]
    hmac_key_hex: Option<String>,
}

impl StoredSession {
    pub fn into_session(self) -> Result<Session, String> {
        let hmac_key = self.hmac_key_hex.as_deref().map(hex::decode).transpose().map_err(|e| e.to_string())?;
        Ok(Session {
            user_id: self.user_id,
            api_key: self.api_key,
            master_keys: self.master_keys,
            base_folder_uuid: self.base_folder_uuid,
            auth_version: self.auth_version,
            hmac_key,
            client: http_client(),
        })
    }
}

fn http_client() -> reqwest::Client {
    reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(20))
        .timeout(std::time::Duration::from_secs(180))
        .build()
        .unwrap_or_default()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AuthInfoResponse {
    auth_version: u8,
    salt: String,
    id: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LoginResponse {
    api_key: String,
    master_keys: Option<String>,
}

#[derive(Deserialize)]
struct BaseFolderResponse {
    uuid: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct KeyPairResponse {
    private_key: Option<String>,
}

/// Logs in and returns the session to store. Nothing is stored here.
pub async fn login(email: &str, password: &str, two_factor_code: Option<&str>) -> Result<StoredSession, String> {
    let client = http_client();
    let email = email.trim();

    let info: AuthInfoResponse = api::post(&client, "/v3/auth/info", &serde_json::json!({ "email": email }), None).await?;
    let (derived_password, initial_master_key) = match info.auth_version {
        2 => crypto::derive_keys_v2(password, &info.salt),
        3 => crypto::derive_keys_v3(password, &info.salt)?,
        v => return Err(format!("Unsupported Filen auth version: {v}")),
    };

    let login: LoginResponse = api::post(
        &client,
        "/v3/login",
        &serde_json::json!({
            "email": email,
            "password": derived_password,
            "twoFactorCode": two_factor_code.map(str::trim).filter(|c| !c.is_empty()).unwrap_or("XXXXXX"),
            "authVersion": info.auth_version
        }),
        None,
    )
    .await?;

    let master_keys = match login.master_keys.as_deref() {
        Some(encrypted) if !encrypted.is_empty() => crypto::decrypt_with_key(encrypted, &initial_master_key)?
            .split('|')
            .filter(|k| !k.is_empty())
            .map(str::to_string)
            .collect(),
        _ => vec![initial_master_key],
    };

    let base: BaseFolderResponse = api::get(&client, "/v3/user/baseFolder", &login.api_key).await?;

    // Version-3 accounts salt their name hashes with a key derived from the account's RSA private key,
    // which is stored server-side encrypted with the master key.
    let key_pair: KeyPairResponse = api::get(&client, "/v3/user/keyPair/info", &login.api_key).await?;
    let hmac_key = match key_pair.private_key.as_deref().filter(|k| !k.is_empty()) {
        Some(encrypted) => Some(crypto::derive_hmac_key(&crypto::decrypt_metadata(encrypted, &master_keys)?)?),
        None if info.auth_version == 3 => return Err("Filen didn't return this account's key pair.".to_string()),
        None => None,
    };

    Ok(StoredSession {
        api_key: login.api_key,
        master_keys,
        base_folder_uuid: base.uuid,
        user_id: info.id,
        email: email.to_string(),
        auth_version: info.auth_version,
        hmac_key_hex: hmac_key.map(hex::encode),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stored_sessions_round_trip() {
        let stored = StoredSession {
            api_key: "key".into(),
            master_keys: vec!["m1".into(), "m2".into()],
            base_folder_uuid: "base".into(),
            user_id: 42,
            email: "me@example.com".into(),
            auth_version: 3,
            hmac_key_hex: Some("00".repeat(32)),
        };
        let json = serde_json::to_string(&stored).unwrap();
        let session = serde_json::from_str::<StoredSession>(&json).unwrap().into_session().unwrap();
        assert_eq!((session.user_id, session.auth_version, session.hmac_key.map(|k| k.len())), (42, 3, Some(32)));
    }

    #[test]
    fn name_hash_depends_on_the_accounts_auth_version() {
        let session = |v: u8, key: Option<Vec<u8>>| Session {
            user_id: 1,
            api_key: "k".into(),
            master_keys: vec!["m".into()],
            base_folder_uuid: "b".into(),
            auth_version: v,
            hmac_key: key,
            client: reqwest::Client::new(),
        };
        assert_eq!(session(2, None).hash_name("A.md").unwrap(), crypto::hash_filename("a.md"));
        assert!(session(3, None).hash_name("a.md").is_err());
        assert_eq!(
            session(3, Some(vec![7; 32])).hash_name("A.md").unwrap(),
            crypto::hash_filename_hmac("a.md", &[7; 32]).unwrap()
        );
    }
}
