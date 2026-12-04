//! Choosing the data folder.
//!
//! - Desktop: the system's folder dialog.
//! - Android: the system's own picker only hands back `content://` URIs, which plain file access (and
//!   so this app's data folder) can't use, so `FolderPicker.kt` browses the real file system itself,
//!   after asking for "All files access". Rust starts it and polls it until it answers.

use tauri::AppHandle;

/// The folder the person chose, or `None` if they cancelled.
#[cfg(desktop)]
pub async fn pick(app: &AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let app = app.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || app.dialog().file().blocking_pick_folder())
        .await
        .map_err(|e| e.to_string())?;
    match picked {
        None => Ok(None),
        Some(path) => Ok(Some(path.into_path().map_err(|e| e.to_string())?.to_string_lossy().into_owned())),
    }
}

#[cfg(target_os = "android")]
pub async fn pick(_app: &AppHandle) -> Result<Option<String>, String> {
    use jni::objects::{JString, JValue};

    const HELPER_CLASS: &str = "com.ayran.dictionary.FolderPicker";

    tauri::async_runtime::spawn_blocking(|| {
        crate::android_jni::on_activity(|env, activity| {
            let class = crate::android_jni::helper_class(env, activity, HELPER_CLASS)?;
            env.call_static_method(&class, "start", "(Landroid/app/Activity;)V", &[JValue::Object(activity)])?;
            Ok(())
        })
    })
    .await
    .map_err(|e| e.to_string())??;

    loop {
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        let state = tauri::async_runtime::spawn_blocking(|| {
            crate::android_jni::on_activity(|env, activity| {
                let class = crate::android_jni::helper_class(env, activity, HELPER_CLASS)?;
                let value = env.call_static_method(&class, "poll", "()Ljava/lang/String;", &[])?.l()?;
                let text: String = env.get_string(&JString::from(value))?.into();
                Ok(text)
            })
        })
        .await
        .map_err(|e| e.to_string())??;

        if state == "pending" {
            continue;
        }
        if let Some(path) = state.strip_prefix("picked:") {
            return Ok(Some(path.to_string()));
        }
        if let Some(message) = state.strip_prefix("error:") {
            return Err(message.to_string());
        }
        return Ok(None);
    }
}

#[cfg(target_os = "ios")]
pub async fn pick(_app: &AppHandle) -> Result<Option<String>, String> {
    Err("Choosing a folder isn't supported on iOS.".to_string())
}
