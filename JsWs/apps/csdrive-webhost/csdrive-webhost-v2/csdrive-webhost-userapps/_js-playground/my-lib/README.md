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

`src/ayran.d.ts` declares `window.ayran` and its `jsPlayground` member; it's picked up by `tsconfig.json`
automatically, no import needed. If you rename the namespace in Settings, rename it there too.

## What's here and what's in my-lib-core

Almost everything lives in `../../my-lib-core` (`$a.t3i`, `$a.notes`, `$a.n` with the turmerik commands, the data
files, the global types), so other web apps can use it too — see its README. This folder only adds what needs the JS
Playground: `src/main.ts` builds `$a` with core's `createLib`, passing the playground's real `jsPlayground` (its output
pane, terminal, tabs…) instead of core's console-based one, and keeps its data files in `jspg/my-lib/` of the user
folder. `my-lib-core` is mapped to `../../my-lib-core/src/index.ts` in `tsconfig.json`, and everything is bundled into
`dist/main.js` — no separate file to load. Run `npm install` in `my-lib-core` too, once, before building.
