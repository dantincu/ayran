# This app's own Kotlin classes are kept whole: Rust calls SecureKey and FolderPicker by name over JNI
# (src-tauri/src/android_jni.rs), which R8 can't see, so it would otherwise remove or rename them and the
# calls would fail with a ClassNotFoundException / NoSuchMethodError.
-keep class com.ayran.dictionary.** { *; }
