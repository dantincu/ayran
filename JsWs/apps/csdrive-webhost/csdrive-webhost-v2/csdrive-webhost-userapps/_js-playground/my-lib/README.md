# My JS Playground Library

This directory serves as the development place for the javascript bundle that I'm planning to use as my own default js playground profile when using Ayran CSDrive WebHost app on this machine. I plan to develop it myself mostly, but I need you to set it up for typescript (add a package.json file with the script for building the bundle under the dist directory here). And then, besides src/main.ts, add another typescript file where you should but the typescript interfaces for the ayran global objects and its members (namely, the jsPlayground object with its own members).

## Building

```
npm install
npm run build      # type-checks, then bundles src/main.ts into dist/main.js
npm run watch      # rebuilds dist/main.js on every save
npm run typecheck  # type-check only
```

`dist/main.js` is a single ES module (ES2022), because the JS Playground runs every piece of code as a
module script — so top-level `await` works, and top-level declarations stay inside the module (assign to
`window` what should be global, as `main.ts` does with `window.$a`). Paste its contents into a profile, or
load it from a profile with
`ayran.jsPlayground.run(await ayran.jsPlayground.readFile('user', '<path>/dist/main.js'))`.

`src/ayran.d.ts` declares `window.ayran` and its `jsPlayground` member (`run`, `readFile`, `readFilenFile`);
it's picked up by `tsconfig.json` automatically, no import needed. If you rename the namespace in Settings,
rename it there too.

## `$a.t3i` — the app's API, typed

`src/t3i/` is a typed proxy over every command the app grants a web app (`window.__TAURI__.core.invoke`),
grouped as the admin-app's Help tab groups them, plus its events:

```js
await $a.t3i.fs.writeFile('user', 'notes/a.txt', 'hello')      // strings, Uint8Array or ArrayBuffer
const text = await $a.t3i.fs.readTextFile('user', 'notes/a.txt')
await $a.t3i.clipboard.push(text)
const off = await $a.t3i.on.appearanceChanged((a) => console.log(a.mode))
off()                                                          // stop listening
await $a.t3i.invoke('any_command', { ... })                    // the raw call, for anything else
```

Groups: `fs`, `pickedFolders`, `sqlite`, `tabs`, `windows`, `tags`, `externalSites`, `filen`, `filenCache`,
`localBranches`, `clipboard`, `appearance`, `state`, `settings`, `device`, `dialogs`, `snippets`, `convert`,
`notes`, `userAction`, `on`. Commands that take bytes (`fs.writeFile`, `filen.writeFile`, `device.save`…) send
them the way the app itself does (a raw body on desktop, base64 on Android); `*.upload(…, file)` sends a big
`Blob`/`File` in 4 MiB pieces. Types are in `src/t3i/types.ts`. These were written against the app's own
command signatures; when the app's API changes, they need updating by hand.

## `$a.notes` — the Notes app's own notes logic

`src/notes.ts` doesn't reimplement notes: it bundles the Notes app's own modules straight from the app's
source (`@app/*` in `tsconfig.json` points at `../../../csdrive-webhost-tauriapp/src/*`), so notebooks,
notes, indexes, moving/copying and search behave exactly as in Notes. **Rebuild after updating the app** to
pick up its changes; this needs the app's repo next to this folder, with its `node_modules` installed.

```js
const src = await $a.notes.sources.user()                    // or sources.get('local:<rootId>' | 'filen:<userId>', branch?)
const book = await $a.notes.notebooks.create(src, 'books/work', 'Work')   // the folder must exist
const note = await $a.notes.notes.create(src, book.folder, 'First note')
const { text } = await $a.notes.notes.readMarkdown(src, note)
await $a.notes.notes.writeMarkdown(src, note, '# A new title\n\nbody')    // renames the note to follow its heading
const c = $a.notes.search.criteria(); c.content.text = 'body'; c.depth = null
const hits = await $a.notes.search.collect($a.notes.search.notes(src, book.folder, c))
```

Groups: `sources`, `notebooks`, `notes` (children, create, rename, changeIndex, delete, markdown, files,
open as a web app, place = move/copy, reassign/normalize indexes, and the whole `model`), `settingsFiles`
(a notebook's viewer script, custom-text locations and User Action page), `customText` (render templates,
build a notebook's custom-text hierarchy), `search`, `indexes`, `paths`.

**`notebooks.list()` is the JS Playground's own list, not the one in Notes.** The app keeps each app's state
apart, so Notes' list of notebooks can't be read from here. Add the notebooks you want with
`notebooks.addExisting(src, folder, '[note-book].json')`, `addFolder` or `create`; their files and notes are the
same data either way. Notes' own settings are out of reach for the same reason. `userAction.ts` and
`settings.ts` use React, so they aren't bundled; the User Action page file is read and written by
`settingsFiles.userActionPage` instead, mirroring what `userAction.ts` does.
