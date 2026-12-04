# docs/private-template

Templates for `docs/private/`, which is gitignored and holds things that must never be committed.

| file in `docs/private/` | what it is |
|---|---|
| `android-release-signing.properties` | the passwords and alias of the Android release key (copy the template and fill it in) |
| `android-release.keystore` | the keystore itself (any name; `storeFile` in the properties file names it) |

Without them, a release build is still produced, but **unsigned** (Gradle prints a warning), and it can't be installed.
