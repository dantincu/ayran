# my-lib-core

The reusable part of my JS Playground lib, for any web app inside Ayran CsDrive WebHost — a page of the user folder, a
note's page in Notes, a page nested in a notebook — not only the JS Playground. `_js-playground/my-lib` is built on it.

## Building

```
npm install
npm run build      # type-checks, then bundles src/main.ts into dist/my-lib-core.js
npm run watch      # rebuilds dist/my-lib-core.js on every save
npm run typecheck  # type-check only
```

Needs the app's repo next to this folder (`@app/*` in `tsconfig.json` points at `../../csdrive-webhost-tauriapp/src/*`),
with its `node_modules` installed, and the four config files of `src/trmrk/config/` (see its README).

## Using it in a web app

`dist/my-lib-core.js` is one ES module that sets up `window.$a` when it runs. Copy it next to the page and load it as a
module script — `$a` is there once it has run:

```html
<script type="module" src="./my-lib-core.js"></script>
<script type="module">
  // module scripts run in order, so $a is ready here
  const src = await $a.notes.sources.user()
  $a.cons.log(['notes here:', { value: await $a.notes.notes.children(src, 'books/work') }])
</script>
```

or from code, `await import('./my-lib-core.js')`. Its data files (`$a.rd`, `$a.ld`) are `remote-data.json` and
`local-data.json` in `my-lib-core/` of the user folder. A function put on `window.$a` before the bundle loads is called
with the new `$a` first; returning `false` from it keeps `$a` from being replaced.

## `$a.jspg` — a console-based jsPlayground

A page outside the JS Playground has no output pane, so core gives `$a.jspg` only what makes sense anywhere, with
**everything logged to the browser's console** (`src/jspg.ts`):

- `console.log/info/warn/error/debug(items)` — each takes one array, as the JS Playground's do; an object item
  `{ value, expandTo }` prints its `value` (`expandTo` only means something in the playground's output pane).
- `readLine(message?)` / `readText(message?)` — ask with the browser's prompt (in the app, a prompt window of its own);
  `readText` gets one line there, the prompt has no more. Cancelling rejects with "Cancelled.".
- `readKey(message?)` — the next key pressed on the page (a bare modifier doesn't count).
- `readFile(root, path)`, `readFilenFile(userId, path)`, `run(code)` — as in the JS Playground.

`$a.cons` is `$a.jspg.console`. In the JS Playground, my-lib passes the playground's real `jsPlayground` instead (with
its output pane, terminal, tabs…), so the same code logs there and asks its questions in the output pane.

## Building on it

`src/index.ts` exports everything (`createLib`, `installLib`, `t3i`, `notes`, `n`, `consoleJsPlayground`,
`runTrmrk`…). Another bundle imports it — my-lib maps `my-lib-core` to `../../my-lib-core/src/index.ts` in its
`tsconfig.json` (`paths`, and `include` for the global types of `src/types.d.ts`) — and makes its own `$a`:

```ts
import { createLib, installLib } from 'my-lib-core'
await installLib(createLib({ jspg: myOwnJsPlayground, dataDir: 'my-app/data' }))
```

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
source (`@app/*` in `tsconfig.json` points at `../../csdrive-webhost-tauriapp/src/*`), so notebooks,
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

**`notebooks.list()` is the list of the app it runs in (the JS Playground's, or your web app's), not the one in Notes.** The app keeps each app's state
apart, so Notes' list of notebooks can't be read from here. Add the notebooks you want with
`notebooks.addExisting(src, folder, '[note-book].json')`, `addFolder` or `create`; their files and notes are the
same data either way. Notes' own settings are out of reach for the same reason. `userAction.ts` and
`settings.ts` use React, so they aren't bundled; the User Action page file is read and written by
`settingsFiles.userActionPage` instead, mirroring what `userAction.ts` does.

## `$a.n.cmd.trmrk.run` — the turmerik command-line tools

`src/trmrk/` ports four of the turmerik repository's .NET tools — the ones behind `Scripts/global/_p`, `_rf`, `_uc`
and `_ux` — on top of the Notes app's own notes logic, so they make exactly the notes Notes makes. Type commands as
in CMD (in the JS Playground usually in its terminal panel) and run them:

```js
const src = await $a.notes.sources.user()
await $a.n.cmd.trmrk.run(src, 'notes/books', $a.jspg.terminal.getText())
```

Every non-empty line is a command (`#` or `rem` starts a comment); they run in order and stop at the first error.
There is no `cd`: the folder given (`'notes/books'`) is where commands start, a path in a command is relative to it,
and a path starting with `/` starts at the source's root. `opts.pathMacros` maps `|$NAME|` macros to paths, like
the tools' `trmrk-localdevice-paths.json`.

| Command | .NET tool | What it does |
| --- | --- | --- |
| `_p` | Turmerik.MkFsDirsPair | makes a note (`:n`), a section (`:s[:rank]`), an internals pair (`:nb`, `:ni`, `:nf`) or a plain pair — or a tree of them (`:+`, `:=`, `:-`) |
| `_rf` | Turmerik.RfDirsPairNames | renames a pair (its md file, full folder and `[note].json`) after its title or a new one |
| `_uc` | Turmerik.UpdateNoteChildren | rewrites `[note-children].json` from the folders (`:rec` for every note below) |
| `_ux` | Turmerik.UpdFsDirPairsIdxes | renumbers the notes of a folder, or converts notes to sections and back |

Each prints its options with `:h`. The arguments read exactly as the tools read them: `:flag:value`, `::` for a
literal colon, `:m:name` argument macros and `|name|` title macros (from `src/trmrk/config/`, see its README),
numbering by the app's own intervals (note items 999→401; sections 199→111, 299→201, 399→301; a section with no
rank is the archive section, 109→101).

Left out, as they need the web, a browser engine or the OS: fetching a url's page title (it is typed instead, or
taken from the url with `:url:-:…` or from the clipboard with `:url:_:…`), making pdf files, and opening the md file
in an editor (`:o`, `:ow`, `:oi`, `:od` are ignored with a warning). Questions the tools asked on the console (a
title, which md file, y/n/r) are asked with `$a.jspg.readLine` — in the JS Playground's output pane, elsewhere with the
browser's prompt.
