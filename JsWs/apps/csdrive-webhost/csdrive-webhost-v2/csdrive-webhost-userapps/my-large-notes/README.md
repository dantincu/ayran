# my-large-notes

The styles, header and scroll handling of a long note opened as a web app (today: the Transcript note), moved out
of the note's own `<style>`/`<script>` into one bundle.

- `src/note.css`: the note's own styles (layout helpers, the page markers, the theme's colours).
- `src/header.css`: the header's and the scroll box's styles.
- `src/main.ts`: injects both, moves the note into a box of its own below a header (Contents, Theme, the page box),
  keeps the scroll across a reload, hides both headers on scrolling down, and follows the editor's mirror-scroll
  and nudges.

`npm install`, then `npm run build` writes `dist/my-large-notes.js`, one classic script (CSS included). The note
loads it with `<script src="01/code/my-large-notes.js"></script>`, a hard link to that file in the note's own files
folder. esbuild rewrites the file in place, so the link survives a rebuild; anything that deletes `dist` breaks it
(make it again with `mklink /H <note>\01\code\my-large-notes.js dist\my-large-notes.js`).
