//! Encrypted-at-rest storage for the app's secrets: the Filen session (API key and master keys).
//!
//! **One random 32-byte key**, generated the first time it's needed and kept by the operating system,
//! encrypts everything; the secrets themselves live in an ordinary AES-256-GCM encrypted file in the
//! **default** app data folder (never the user's data folder): `nonce (12 bytes) || ciphertext+tag`.
//!
//! - Android: the key is wrapped by an AES key that lives in the Android Keystore and can never leave it
//!   (`SecureKey.kt`, reached over JNI through `android_jni.rs`).
//! - Windows / macOS / Linux (for development): the OS keychain, via the `keyring` crate.
//!
//! Adapted from Ayran CsDrive WebHost's `secure_store.rs`.

use std::path::Path;
use std::sync::OnceLock;

use aes_gcm::aead::{Aead, Generate, KeyInit};
use aes_gcm::{Aes256Gcm, Key, Nonce};
use serde::de::DeserializeOwned;
use serde::Serialize;

const NONCE_LEN: usize = 12;

/// Cached for the life of the process, so the key store is asked once.
static APP_KEY: OnceLock<[u8; 32]> = OnceLock::new();

/// The app's encryption key: read from the platform key store, or generated and saved there on first use.
pub fn app_key() -> Result<[u8; 32], String> {
    if let Some(key) = APP_KEY.get() {
        return Ok(*key);
    }
    let key = platform::resolve_key()?;
    let _ = APP_KEY.set(key);
    Ok(key)
}

#[cfg(desktop)]
mod platform {
    use super::*;

    const SERVICE: &str = "com.ayran.dictionary";
    const KEY_ENTRY_NAME: &str = "app-encryption-key";

    pub fn resolve_key() -> Result<[u8; 32], String> {
        let entry = keyring::Entry::new(SERVICE, KEY_ENTRY_NAME).map_err(|e| format!("keychain: {e}"))?;
        match entry.get_password() {
            Ok(stored) => {
                let bytes = hex::decode(stored.trim()).map_err(|e| format!("keychain key isn't hex: {e}"))?;
                <[u8; 32]>::try_from(bytes.as_slice()).map_err(|_| "keychain key has the wrong length".to_string())
            }
            Err(keyring::Error::NoEntry) => {
                let key: [u8; 32] = Key::<Aes256Gcm>::generate().into();
                entry.set_password(&hex::encode(key)).map_err(|e| format!("keychain: {e}"))?;
                Ok(key)
            }
            Err(e) => Err(format!("keychain: {e}")),
        }
    }
}

#[cfg(target_os = "android")]
mod platform {
    use jni::objects::{JByteArray, JValue};

    const HELPER_CLASS: &str = "com.ayran.dictionary.SecureKey";

    pub fn resolve_key() -> Result<[u8; 32], String> {
        // Not from the UI thread (it waits for it); commands run elsewhere.
        let bytes = crate::android_jni::on_activity(|env, activity| {
            let class = crate::android_jni::helper_class(env, activity, HELPER_CLASS)?;
            let bytes = env
                .call_static_method(&class, "getOrCreateAppKey", "(Landroid/content/Context;)[B", &[JValue::Object(activity)])?
                .l()?;
            env.convert_byte_array(&JByteArray::from(bytes))
        })?;
        <[u8; 32]>::try_from(bytes.as_slice()).map_err(|_| "the Keystore key has the wrong length".to_string())
    }
}

#[cfg(target_os = "ios")]
mod platform {
    pub fn resolve_key() -> Result<[u8; 32], String> {
        Err("Secure key storage isn't implemented on iOS.".to_string())
    }
}

fn encrypt_with(key: &[u8; 32], plaintext: &[u8]) -> Result<Vec<u8>, String> {
    let cipher = Aes256Gcm::new(&Key::<Aes256Gcm>::from(*key));
    let nonce = Nonce::generate();
    let ciphertext = cipher.encrypt(&nonce, plaintext).map_err(|e| e.to_string())?;
    let mut out = Vec::with_capacity(NONCE_LEN + ciphertext.len());
    out.extend_from_slice(nonce.as_slice());
    out.extend_from_slice(&ciphertext);
    Ok(out)
}

fn decrypt_with(key: &[u8; 32], data: &[u8]) -> Result<Vec<u8>, String> {
    if data.len() < NONCE_LEN {
        return Err("encrypted file is too short to be valid".to_string());
    }
    let (nonce_bytes, ciphertext) = data.split_at(NONCE_LEN);
    let cipher = Aes256Gcm::new(&Key::<Aes256Gcm>::from(*key));
    let nonce = Nonce::try_from(nonce_bytes).map_err(|e| e.to_string())?;
    cipher.decrypt(&nonce, ciphertext).map_err(|_| "decryption failed (wrong key or corrupted file)".to_string())
}

pub fn write_json<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    let plain = serde_json::to_vec(value).map_err(|e| e.to_string())?;
    write_bytes_with(&app_key()?, path, &plain)
}

/// `Ok(None)` if the file doesn't exist (and then the key store isn't touched at all).
pub fn read_json<T: DeserializeOwned>(path: &Path) -> Result<Option<T>, String> {
    let data = match std::fs::read(path) {
        Ok(data) => data,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.to_string()),
    };
    let plain = decrypt_with(&app_key()?, &data)?;
    serde_json::from_slice(&plain).map(Some).map_err(|e| e.to_string())
}

pub fn delete(path: &Path) -> Result<(), String> {
    match std::fs::remove_file(path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

fn write_bytes_with(key: &[u8; 32], path: &Path, plaintext: &[u8]) -> Result<(), String> {
    let encrypted = encrypt_with(key, plaintext)?;
    crate::fsutil::write_atomic(path, &encrypted)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_is_written_is_ciphertext_and_reads_back_only_with_the_same_key() {
        let dir = crate::fsutil::test_dir("secure-store");
        let path = dir.join("secret.enc");
        let secret = br#"{"api_key":"very-secret-value"}"#;
        write_bytes_with(&[1; 32], &path, secret).unwrap();

        let on_disk = std::fs::read(&path).unwrap();
        assert!(!on_disk.windows(10).any(|w| w == b"very-secre"), "the secret must not appear in the file");
        assert_eq!(decrypt_with(&[1; 32], &on_disk).unwrap(), secret);
        assert!(decrypt_with(&[2; 32], &on_disk).is_err(), "a different key must fail");
        let mut tampered = on_disk.clone();
        *tampered.last_mut().unwrap() ^= 1;
        assert!(decrypt_with(&[1; 32], &tampered).is_err(), "tampering must be detected");
    }
}
