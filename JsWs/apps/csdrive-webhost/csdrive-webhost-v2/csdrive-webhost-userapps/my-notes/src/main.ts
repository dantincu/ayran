// my-notes: what a note opened as a web app gets on top of the plain page. Always: the note's own styles
// (src/note.css), which take the app's current theme (the colours the page's bootstrap sets as CSS variables). With
// the header (the default): a header with the contents, a theme picker and a page box (pages split by
// `<div class="page-number">Page N</div>` markers), the note scrolling in a box of its own below it, the scroll kept
// across a reload, both headers hiding on scrolling down, and the editor's mirror-scroll and nudges followed.
//
// Built (`npm run build`) into one classic script, dist/my-notes.js, which a note loads with
// `<script src="01/code/my-notes.js"></script>` (a hard link to the bundle, in the note's own files folder).
// `<script src="01/code/my-notes.js" data-header="off"></script>` leaves the header out: the page then behaves like
// any other note's (the window scrolls, the app's own top bar and scroll handling), with only the styles applied.
// It runs where it is placed, so the note's styles are in place before the rest of the note is drawn.
import noteCss from './note.css'
import headerCss from './header.css'

/** A theme's colours, as `list_theme_catalog`/`list_custom_themes` give them. */
interface ThemeColors { bg: string; fg: string; muted: string; border: string; accent: string; accentFg: string; accentText?: string; panel: string; hover: string }
interface Theme { id: string; name: string; family?: string; light: ThemeColors; dark: ThemeColors }

const noteStyle = document.createElement('style')
noteStyle.textContent = noteCss
document.head.appendChild(noteStyle)

// Read while this script runs: `document.currentScript` is only set then.
const withHeader = (document.currentScript as HTMLScriptElement | null)?.dataset.header !== 'off'

// A header above the note (never over it): the note scrolls in its own box below the header.
// "Contents" lists the headings, each with its page; the box shows the page at the top of the view and takes a page to go to.
// Built once the whole note is there: on DOMContentLoaded when this script is in the note itself, at once when a
// loader added it later (a notebook's viewer script runs after the page has loaded).
function setUpHeader() {
  const style = document.createElement('style')
  style.textContent = headerCss
  document.head.appendChild(style)


  const bar = document.getElementById('csdrive-top-bar')
  const scroller = document.createElement('div')
  scroller.id = 'note-scroller'
  const content = document.createElement('div')
  content.id = 'note-content'
  for (const node of [...document.body.childNodes]) if (node !== bar) content.appendChild(node)
  scroller.appendChild(content)

  const header = document.createElement('div')
  header.id = 'note-header'
  header.innerHTML = `
    <div class="row">
      <button type="button" id="note-toc-button" aria-expanded="false" aria-controls="note-toc">Contents</button>
      <label for="note-theme">Theme</label>
      <select id="note-theme" title="The theme of this page, apart from the quoted blocks, which keep the app's own"></select>
      <span style="flex: 1"></span>
      <label for="note-page">Page</label>
      <input id="note-page" inputmode="numeric" autocomplete="off" title="The page at the top of the view — type a page and press Enter to go there">
      <span id="note-page-count"></span>
    </div>
    <ul id="note-toc" hidden></ul>`
  document.body.appendChild(header)
  document.body.appendChild(scroller)

  const markers = [...content.querySelectorAll('.page-number')]
  const pageOf = (el: Element) => {
    // A "Page N" marker ends page N, so an element is on page (markers above it) + 1.
    let n = 0
    for (const m of markers) { if (m.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) n++; else break }
    return n + 1
  }
  // Page 1 starts at the last chapter heading before its marker (what comes before it is unnumbered front matter).
  const headings = [...content.querySelectorAll('h1, h2, h3, h4')]
  const page1Start = markers.length ? headings.filter((h) => pageOf(h) === 1 && h.tagName === 'H2').pop() ?? null : null
  const lastPage = markers.length + (markers.length && markers[markers.length - 1].closest('#note-content > *')?.nextElementSibling ? 1 : 0)
  const frontMatter = (el: Element) => page1Start && pageOf(el) === 1 && (page1Start.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING)

  const top = () => scroller.getBoundingClientRect().top
  const scrollToEl = (el: Element, edge: 'top' | 'bottom' = 'top') => {
    pinned = false
    scroller.scrollTop += el.getBoundingClientRect()[edge] - top()
  }
  function goToPage(n: number) {
    if (n === 1) { if (page1Start) scrollToEl(page1Start); else scroller.scrollTop = 0 }
    else scrollToEl(markers[n - 2], 'bottom')
  }

  // The contents.
  const toc = header.querySelector<HTMLUListElement>('#note-toc')!
  const tocButton = header.querySelector<HTMLButtonElement>('#note-toc-button')!
  headings.forEach((h) => {
    const li = document.createElement('li')
    const a = document.createElement('a')
    a.href = '#'
    a.style.paddingLeft = (parseInt(h.tagName[1], 10) - 1) * 16 + 'px'
    const title = document.createElement('span')
    title.textContent = h.textContent
    const page = document.createElement('span')
    page.textContent = frontMatter(h) ? '' : String(pageOf(h))
    a.append(title, page)
    a.addEventListener('click', (e) => { e.preventDefault(); showToc(false); scrollToEl(h) })
    li.appendChild(a)
    toc.appendChild(li)
  })
  function showToc(show: boolean) {
    toc.hidden = !show
    tocButton.setAttribute('aria-expanded', String(show))
    if (show) toc.querySelector('a')?.focus()
  }
  tocButton.addEventListener('click', () => showToc(toc.hidden))
  toc.addEventListener('keydown', (e) => {
    const links = [...toc.querySelectorAll<HTMLAnchorElement>('a')]
    const i = links.indexOf(document.activeElement as HTMLAnchorElement)
    if (e.key === 'Escape') { showToc(false); tocButton.focus() }
    else if (e.key === 'ArrowDown') { e.preventDefault(); links[Math.min(i + 1, links.length - 1)]?.focus() }
    else if (e.key === 'ArrowUp') { e.preventDefault(); links[Math.max(i - 1, 0)]?.focus() }
    else if (e.key === 'Home') { e.preventDefault(); links[0]?.focus() }
    else if (e.key === 'End') { e.preventDefault(); links[links.length - 1]?.focus() }
  })

  // The page box: follows the scroll, and takes a page to go to.
  const box = header.querySelector<HTMLInputElement>('#note-page')!
  header.querySelector('#note-page-count')!.textContent = lastPage ? `of ${lastPage}` : ''
  function currentPage() {
    const y = top() + 2
    let n = 0
    for (const m of markers) { if (m.getBoundingClientRect().bottom <= y) n++; else break }
    if (n === 0 && page1Start && page1Start.getBoundingClientRect().top > y) return null
    return n + 1
  }
  function showPage() {
    if (document.activeElement === box) return
    const n = currentPage()
    box.value = n === null ? '' : String(n)
    box.placeholder = n === null ? '–' : ''
    box.classList.remove('invalid')
  }
  let frame = 0
  scroller.addEventListener('scroll', () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; showPage() }) })
  box.addEventListener('input', () => { box.value = box.value.replace(/\D/g, ''); box.classList.remove('invalid') })
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const n = parseInt(box.value, 10)
      if (n >= 1 && n <= lastPage) { goToPage(n); box.blur() } else box.classList.add('invalid')
    } else if (e.key === 'Escape') box.blur()
  })
  box.addEventListener('focus', () => box.select())
  box.addEventListener('blur', showPage)

  // Themes: the app's own theme (the colours the page's bootstrap puts on the root element) stays on the quoted
  // blocks; the rest of the page takes the theme chosen here, set on the body. "The app's theme" (the default)
  // sets nothing on the body, so it simply inherits. Light or dark follows the app's mode either way. The choice is
  // kept in this page's own app state.
  const THEME_VARS = ['bg', 'fg', 'muted', 'border', 'accent', 'accent-fg', 'accent-text', 'panel-bg', 'row-hover']
  const colorsToVars = (c: ThemeColors): Record<string, string> => ({ 'bg': c.bg, 'fg': c.fg, 'muted': c.muted, 'border': c.border, 'accent': c.accent, 'accent-fg': c.accentFg, 'accent-text': c.accentText || c.accent, 'panel-bg': c.panel, 'row-hover': c.hover })
  const themeSelect = header.querySelector<HTMLSelectElement>('#note-theme')!
  const quoteStyle = document.createElement('style')
  document.head.appendChild(quoteStyle)
  const themes = new Map<string, Theme>()
  let chosenTheme = ''
  const isDark = () => document.documentElement.getAttribute('data-theme-mode') === 'dark'
  const applyThemes = () => {
    const root = document.documentElement.style
    quoteStyle.textContent = '#note-content blockquote:not(blockquote blockquote) { ' +
      THEME_VARS.map((v) => root.getPropertyValue('--' + v) ? `--${v}: ${root.getPropertyValue('--' + v)};` : '').join(' ') + ' }'
    const t = themes.get(chosenTheme)
    const vars = t ? colorsToVars(isDark() ? t.dark : t.light) : null
    for (const v of THEME_VARS) {
      if (vars && vars[v]) document.body.style.setProperty('--' + v, vars[v])
      else document.body.style.removeProperty('--' + v)
    }
  }
  new MutationObserver(applyThemes).observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'data-theme-mode'] })
  const invoke = window.__TAURI__?.core?.invoke
  const option = (value: string, text: string) => { const o = document.createElement('option'); o.value = value; o.textContent = text; return o }
  if (invoke) {
    Promise.all([invoke('list_theme_catalog'), invoke('list_custom_themes').catch(() => []), invoke('get_app_state', { key: 'note-theme' }).catch(() => null)])
      .then(([catalog, custom, saved]: [Theme[], Theme[], unknown]) => {
        themeSelect.appendChild(option('', "The app's theme"))
        const groups = new Map<string, Theme[]>()
        for (const t of catalog) {
          themes.set(t.id, t)
          if (!groups.has(t.family!)) groups.set(t.family!, [])
          groups.get(t.family!)!.push(t)
        }
        for (const t of custom) themes.set(t.id, t)
        if (custom.length) groups.set('Your saved themes', custom)
        for (const [family, list] of groups) {
          const g = document.createElement('optgroup')
          g.label = family
          for (const t of list) g.appendChild(option(t.id, t.name))
          themeSelect.appendChild(g)
        }
        chosenTheme = typeof saved === 'string' && themes.has(saved) ? saved : ''
        themeSelect.value = chosenTheme
        applyThemes()
      })
      .catch(() => {
        themeSelect.appendChild(option('', "The app's theme"))
        themeSelect.disabled = true
      })
  }
  themeSelect.addEventListener('change', () => {
    chosenTheme = themeSelect.value
    applyThemes()
    invoke?.('set_app_state', { key: 'note-theme', value: chosenTheme }).catch(() => {})
  })
  applyThemes()

  // Keep the scroll across a reload, and follow the editor's mirror-scroll and nudges (the page's own handling
  // of those scrolls the window, which doesn't scroll any more).
  const KEY = 'note-header-scroll:' + location.pathname
  window.addEventListener('beforeunload', () => {
    sessionStorage.setItem(KEY, atBottom() ? 'bottom' : String(scroller.scrollTop))
  })
  // At the bottom, stay at the bottom while things resize after the page has loaded (the app's own top bar slides
  // open, the theme and the code blocks' colours arrive). Only the person lets go (the wheel, a key, a press or
  // touch on the box): a scroll event alone can't tell, since resizing moves the scroll on its own. Reaching the
  // bottom again pins it again.
  let pinned = false
  const atBottom = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 4
  // Only a scroll *down* to the bottom pins it again: a small scroll up starts within a few pixels of the bottom,
  // and re-pinning there would snap it back down (and the headers, shown by that scroll up, hidden again).
  let pinTop = 0
  scroller.addEventListener('scroll', () => {
    if (scroller.scrollTop > pinTop && atBottom()) pinned = true
    pinTop = scroller.scrollTop
  })
  const letGo = () => { pinned = false }
  scroller.addEventListener('wheel', (e) => { if (e.deltaY < 0) letGo() }, { passive: true })
  scroller.addEventListener('pointerdown', letGo)
  scroller.addEventListener('touchstart', letGo, { passive: true })
  window.addEventListener('keydown', (e) => { if (['ArrowUp', 'PageUp', 'Home'].includes(e.key)) letGo() })
  new ResizeObserver(() => { if (pinned) scroller.scrollTop = scroller.scrollHeight }).observe(scroller)
  new ResizeObserver(() => { if (pinned) scroller.scrollTop = scroller.scrollHeight }).observe(content)
  // Hide both headers (the app's top bar and this one) while scrolling down, show them again on scrolling up or
  // near the top. The app's bar hides itself only when the window scrolls, which it doesn't any more, so this
  // collapses it with its own class. Whenever the app shows its bar again (Ctrl+K, B, "Show the top bar"), this
  // header comes back with it. Neither hides while this header is in use (the contents open, the page box focused).
  let headersHidden = false
  let lastTop = 0
  const inUse = () => !toc.hidden || header.contains(document.activeElement)
  const setHeadersHidden = (hide: boolean) => {
    if (hide && inUse()) hide = false
    headersHidden = hide
    header.classList.toggle('scroll-hidden', hide)
    if (bar && !bar.classList.contains('csdrive-tb-persisted-hidden')) bar.classList.toggle('csdrive-tb-scroll-hidden', hide)
  }
  scroller.addEventListener('scroll', () => {
    const top = scroller.scrollTop
    const delta = top - lastTop
    lastTop = top
    // A collapse makes the box taller, which at the bottom pulls the scroll up on its own: not the person scrolling.
    const pinnedAtBottom = top + scroller.clientHeight >= scroller.scrollHeight - 2
    if (top <= 40) setHeadersHidden(false)
    else if (delta > 4) setHeadersHidden(true)
    else if (delta < -4 && !pinnedAtBottom) setHeadersHidden(false)
  }, { passive: true })
  header.addEventListener('focusin', () => setHeadersHidden(false))
  // After a reload the app's bar starts the way it was left; start this header the same way, without sliding.
  if (bar && bar.classList.contains('csdrive-tb-scroll-hidden')) {
    headersHidden = true
    header.classList.add('scroll-hidden')
  }
  header.classList.add('no-anim')
  requestAnimationFrame(() => requestAnimationFrame(() => header.classList.remove('no-anim')))
  if (bar) new MutationObserver(() => {
    if (headersHidden && !bar.classList.contains('csdrive-tb-scroll-hidden') && !bar.classList.contains('csdrive-tb-persisted-hidden')) {
      headersHidden = false
      header.classList.remove('scroll-hidden')
    }
  }).observe(bar, { attributes: true, attributeFilter: ['class'] })
  const restore = () => {
    const saved = sessionStorage.getItem(KEY)
    if (saved === 'bottom') { pinned = true; scroller.scrollTop = scroller.scrollHeight }
    else if (saved !== null) scroller.scrollTop = parseFloat(saved)
    showPage()
  }
  restore()
  // Back at the top (or never scrolled): both headers show, still without sliding.
  lastTop = scroller.scrollTop
  if (lastTop <= 40) setHeadersHidden(false)
  if (document.readyState !== 'complete') window.addEventListener('load', restore)
  const win = window.__TAURI__?.webviewWindow?.getCurrentWebviewWindow()
  win?.listen('sync-refresh-no-scroll', () => sessionStorage.removeItem(KEY))
  win?.listen('sync-scroll-to-line', (event) => {
    const line = event.payload?.line
    if (typeof line !== 'number') return
    let best: Element | null = null, bestLine = -1
    for (const node of content.querySelectorAll('[data-line]')) {
      const n = parseInt(node.getAttribute('data-line') ?? '', 10)
      if (n <= line && n > bestLine) { best = node; bestLine = n }
    }
    if (best) scrollToEl(best)
  })
  win?.listen('sync-scroll-nudge', (event) => {
    const page = scroller.clientHeight * 0.9
    const by = ({ up: -60, down: 60, pageUp: -page, pageDown: page } as Record<string, number>)[event.payload]
    if (by < 0) pinned = false
    if (by) scroller.scrollBy(0, by)
  })
}

if (withHeader) {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setUpHeader)
  else setUpHeader()
}
