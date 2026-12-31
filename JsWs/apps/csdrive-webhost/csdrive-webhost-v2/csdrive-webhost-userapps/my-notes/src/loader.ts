// my-notes-loader: a notebook's viewer script (Notes → Manage notebooks → "Set its viewer script…") that loads the
// my-notes bundle into every note of the notebook. Built twice (`npm run build`, the `WITH_HEADER` constant set by
// esbuild's --define): dist/my-notes-loader.js loads it with its header, dist/my-notes-loader-no-header.js with
// `data-header="off"` — the note's own styles in the app's current theme, and nothing else changed.
//
// Why a loader: the app doesn't put a viewer script in the page as `<script src=…>` — it reads the file and inserts
// its text as an inline script, after the page has bound to its tab — so there is nowhere to write
// `data-header="off"`. This small script does it instead: it adds a real `<script src="…/my-notes.js">`, with the
// attribute or without it.
//
// Where the bundle is: BUNDLE_IN_NOTEBOOK, relative to the notebook's own root folder. The page doesn't know where
// that root is in its storage (it depends on which folder of this device was added to the app), so the loader
// tries the folders above the note's page, nearest first, until the bundle answers there. A note can still load
// the bundle itself (`<script src="…/my-notes.js">`, with or without the header): the loader then does nothing.
declare const WITH_HEADER: boolean

const BUNDLE_IN_NOTEBOOK = '0001/287/294/199/397/998/996/599/01/FF/my-notes.js'

function alreadyLoaded(): boolean {
  return [...document.scripts].some((s) => /(^|\/)my-notes\.js(\?|$)/.test(new URL(s.src || 'x:', location.href).pathname))
}

async function bundleUrl(): Promise<string | null> {
  // The page's own folder, then each one above it, up to the root of its storage's address.
  const parts = location.pathname.split('/').slice(1, -1)
  for (let n = parts.length; n >= 0; n--) {
    const url = '/' + [...parts.slice(0, n), BUNDLE_IN_NOTEBOOK].join('/')
    try {
      const res = await fetch(url, { headers: { Range: 'bytes=0-0' } })
      if (res.ok) return url
    } catch {
      // Not there (or not reachable): try the folder above.
    }
  }
  return null
}

if (!alreadyLoaded()) {
  bundleUrl().then((url) => {
    if (!url || alreadyLoaded()) {
      if (!url) console.warn(`my-notes-loader: ${BUNDLE_IN_NOTEBOOK} wasn't found in any folder above this note.`)
      return
    }
    const script = document.createElement('script')
    script.src = url
    if (!WITH_HEADER) script.dataset.header = 'off'
    document.head.appendChild(script)
  })
}
