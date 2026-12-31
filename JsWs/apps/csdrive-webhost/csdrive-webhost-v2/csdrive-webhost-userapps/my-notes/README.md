# my-notes

The styles, and optionally a header with scroll handling, of a note opened as a web app (first used by the
Transcript note), kept out of the note's own `<style>`/`<script>` in one bundle.

- `src/note.css`: the note's own styles (layout helpers, the page markers), in the app's current theme.
- `src/header.css`: the header's and the scroll box's styles.
- `src/main.ts`: injects the styles and, unless the header is turned off, moves the note into a box of its own below
  a header (Contents, a Themes button, the page box), keeps the scroll across a reload, hides both headers on scrolling down,
  and follows the editor's mirror-scroll and nudges.

`npm install`, then `npm run build` writes `dist/my-notes.js`, one classic script (CSS included). A note loads it
with `<script src="01/code/my-notes.js"></script>`, a hard link to that file in the note's own files folder.
To leave the header out, so the page behaves like any other note's with only the styles applied:
`<script src="01/code/my-notes.js" data-header="off"></script>`.

esbuild rewrites the file in place, so the link survives a rebuild; anything that deletes `dist` breaks it (make it
again with `mklink /H <note>\01\code\my-notes.js dist\my-notes.js`).

`src/loader.ts` builds twice: `dist/my-notes-loader.js` and `dist/my-notes-loader-no-header.js`, a notebook's viewer
script that loads the bundle into every note of the notebook, with its header or without it. A viewer script is put
in the page as inline text, so it can't carry `data-header="off"` itself; the loader adds a real
`<script src="…/my-notes.js">`, with the attribute in the no-header build. The bundle's place is
`BUNDLE_IN_NOTEBOOK` in `src/loader.ts`, relative to the notebook's root folder; the loader looks for it in each
folder above the note, nearest first. A note that loads the bundle itself is left alone.

`npm run copy-bundle` copies `dist/my-notes.js` and both loaders to the folders listed in `scripts/copy-bundle.mjs` (relative to
`%A%`), for the notes that use a plain copy of the bundle instead of a hard link.

The Themes button opens a dialog with two themes: the page's and the quoted blocks' (both "The app's theme" by default). They are kept in the page's own app state (`note-theme`, `note-quote-theme`), one value each per note.
