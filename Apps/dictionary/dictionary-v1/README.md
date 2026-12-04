# Ayran Dictionary

A personal dictionary for Android (Tauri 2): languages, and in each language a searchable list of
entries, each a word or expression with a description written in markdown. The description is shown
as rich text and edited in a markdown editor (CodeMirror 6).

The dictionary is plain files in a data folder, either one you choose or the default one in the
app's own storage. That folder mirrors a folder in your Filen drive. You can sync everything, or
only the languages you tick.

## The data folder

Languages are folder pairs, as in the global folder-pairs strategy (default numbering: first free index):

```text
<data folder>/
  001/                          the language's data
    [language].json             {"Title", "Code", "CreatedAt", "UpdatedAt", "LanguageGuid"}
    hello.md                    an entry: "# hello", an empty line, then the description
    Polish.md
    polish ~2.md                a second entry whose file name would clash ("Polish" vs "polish")
  001-English/.keep             says what 001 is ("-", so the folder is never empty)
  002/ …
  002-Deutsch/.keep
```

- **An entry's word is its file's first heading.** The file name is derived from the word with the
  notes strategy's rule: characters not allowed in file names are dropped, `/` becomes `%` and `%`
  becomes `%%`, and the name is at most 100 characters. It only has to be unique, ignoring case
  (Filen, Windows and Android's shared storage all ignore case). Changing the word renames the file.
- A `.md` file put there by hand works too. Without a `# heading` its file name is the word.
- Renaming a language rewrites its `[language].json` and renames its full folder. The data folder
  (`001`) never moves.
- Nothing else in the folder is touched, and the sync ignores files that aren't `.md` or `[language].json`.

## What is stored where

| what | where |
|---|---|
| the dictionary | the data folder (and Filen) |
| `settings.json`: data folder, Filen folder, the connected account's email | the default app data folder |
| `filen-session.enc`: Filen's API key and master keys (never the password), AES-256-GCM | the default app data folder |
| the key that encrypts it | Android Keystore (wrapped by a Keystore key that can't leave it, `SecureKey.kt`); the OS keychain on desktop |
| `cache.db` (SQLite): search index, sync bookkeeping, deleted languages waiting for a sync | the default app data folder |

Nothing is kept in the webview's storage. Unsaved edits are kept in memory only, so leaving the
editor with the back button doesn't lose them.

## Sync

**Each change is made in Filen too, right away** (`src-tauri/src/sync/mirror.rs`), as the matching
operation on what it touched: saving an entry uploads its file (and trashes the old one, for a renamed
word), deleting an entry trashes its file, adding a language creates its folders, renaming one renames
its folder, deleting one moves it to Filen's trash. This runs in the background, one change at a time
in the order they were made, so saving never waits for the network. A spinner in the header shows it,
and a ⚠ shows a failure (with "Retry") or conflict copies.

Before overwriting or trashing a file in Filen, it checks that no other device changed it since the
last sync. If one did, both versions are kept, as below. If Filen can't be reached, nothing is lost:
the next sync finds what's missing. Only a change in a language that isn't in Filen yet uploads that
whole language.

**Sync** (the ⇅ button) brings in what changed on your other devices: everything, or the languages
you tick. `src-tauri/src/sync.rs` has the full rules. In short, each file is compared three ways: here, in
Filen, and as it was at the last sync. A file changed on one side is copied to the other. A file
deleted on one side, and unchanged on the other, is deleted there too (Filen deletions go to Filen's
trash). If the same entry was changed on both sides, both versions are kept: the other device's
version becomes a second entry, `<name> (conflict <date>).md`, marked "conflict copy" in the list.

Languages:
- Deleting a language in the app moves it to Filen's trash (or, if Filen can't be reached then, the
  next **Sync everything** does), and the other devices delete it at their next sync. A device that changed it in the meantime keeps it and uploads it again.
- Two different languages created with the same index on two devices before syncing are both kept.
  This device's one moves to a free index.
- If a whole Filen folder is empty or missing, it is never taken as "delete everything here". The
  same holds for an empty language folder on either side.

## Building and installing on the phone

Requirements (already on this machine): Node, Rust with the Android targets, `cargo tauri` (tauri-cli
2), Android SDK with NDK, and JDK 17.

**Release signing.** Copy `docs/private-template/android-release-signing.properties` to
`docs/private/` (gitignored) and fill in the passwords and the key alias. `storeFile` is either an
absolute path to a keystore kept elsewhere (forward slashes) or a path relative to `docs/private/`.
If that keystore doesn't exist yet, `scripts\create-release-keystore.ps1` creates it, with the key
and password the file names. Back the keystore up: the installed app only accepts updates signed with it.

Then, with the phone connected over USB with USB debugging on:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\deploy-android.ps1
```

The script builds the signed arm64 release APK, installs it with `adb install -r`, and starts the
app. Without the keystore settings, Gradle still builds, but the APK is unsigned and can't be installed.

Other commands:

```powershell
npm install
npm run build                      # type-check and build the UI
cd src-tauri; cargo test           # the backend's tests (sync scenarios included)
cargo tauri dev                    # run on the desktop, for quick UI work
cargo tauri android build --apk --target aarch64
```

**Icons.** `cargo tauri icon app-icon.svg` makes every icon, the Android ones included, but its
Android adaptive icon is the whole tile, which launchers crop. Afterwards, render
`app-icon-foreground.svg` (`cargo tauri icon app-icon-foreground.svg -o <temp folder>`) and copy its
`android/mipmap-*/ic_launcher_foreground.png` over the app's, then set `ic_launcher_background` to
`#1f5f8b` in `res/values/ic_launcher_background.xml`.

`cargo tauri android …` needs `ANDROID_HOME` (`%LOCALAPPDATA%\Android\Sdk`) and `NDK_HOME`
(`%ANDROID_HOME%\ndk\<version>`). The deploy script sets both when they're missing.

## Using a data folder outside the app's storage

**Settings → Data folder → Choose a folder…** asks for Android's "All files access" the first time,
then browses the real file system. (Android's own picker only returns `content://` addresses, which
plain file access can't use.) Switching folders moves and deletes nothing. A **Sync everything**
fills an empty folder from Filen.

## Code map

| | |
|---|---|
| `src/` | the UI (React): `views/` (screens), `components/` (header, dialogs, markdown view and editor), `api.ts` (every backend call) |
| `src-tauri/src/lib.rs` | app state and the commands |
| `dictionary.rs` | languages and entries on disk |
| `folder_pairs.rs`, `names.rs` | the folder-pairs and naming rules |
| `cache.rs` | SQLite |
| `sync.rs` (+ `sync/tests.rs`) | the sync, and its multi-device tests against an in-memory Filen |
| `filen/` | Filen's protocol; `crypto.rs`/`api.rs` come unchanged from Ayran CsDrive WebHost |
| `secure_store.rs`, `android_jni.rs`, `folder_picker.rs` | encrypted secrets, the JNI bridge, choosing a folder |
| `gen/android/app/src/main/java/com/ayran/dictionary/` | `MainActivity`, `SecureKey`, `FolderPicker` |
