# my-notes

The styles, and optionally a header with scroll handling, of a note opened as a web app (first used by the
Transcript note), kept out of the note's own `<style>`/`<script>` in one bundle.

- `src/note.css`: the note's own styles (layout helpers, the page markers), in the app's current theme.
- `src/header.css`: the header's and the scroll box's styles.
- `src/main.ts`: injects the styles and, unless the header is turned off, moves the note into a box of its own below
  a header (Contents, Theme, the page box), keeps the scroll across a reload, hides both headers on scrolling down,
  and follows the editor's mirror-scroll and nudges.

`npm install`, then `npm run build` writes `dist/my-notes.js`, one classic script (CSS included). A note loads it
with `<script src="01/code/my-notes.js"></script>`, a hard link to that file in the note's own files folder.
To leave the header out, so the page behaves like any other note's with only the styles applied:
`<script src="01/code/my-notes.js" data-header="off"></script>`.

esbuild rewrites the file in place, so the link survives a rebuild; anything that deletes `dist` breaks it (make it
again with `mklink /H <note>\01\code\my-notes.js dist\my-notes.js`).

The theme chosen in the header is kept in the page's own app state (`note-theme`), one value per note.
