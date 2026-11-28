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
