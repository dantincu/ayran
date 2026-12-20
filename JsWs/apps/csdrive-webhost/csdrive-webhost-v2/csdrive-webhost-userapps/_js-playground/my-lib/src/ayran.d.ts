/**
 * Types for the `window.ayran` namespace object as the JS Playground page sees it.
 *
 * The namespace's name is configurable from the admin-app's Settings ("Markdown: the ayran global object");
 * `ayran` is the default. If you rename it there, rename the `ayran` property below to match.
 *
 * Mirrors what `JsPlaygroundApp.tsx` puts on the namespace — keep the two in step by hand.
 *
 * Everything that acts on a tab acts on the playground tab that is **active at the moment of the call** —
 * not necessarily the tab whose code made it.
 */

export {}

declare global {
  /** A key pressed — what `readKey()` resolves with, and what `terminal.onKeyDown` handlers receive. */
  interface AyranKeyEvent {
    key: string
    code: string
    ctrlKey: boolean
    shiftKey: boolean
    altKey: boolean
    metaKey: boolean
  }

  /**
   * One element of the array `jsPlayground.console.*` takes. Anything that isn't an object is printed as it
   * is; an object is this config.
   */
  interface AyranLogItemConfig {
    /** What gets printed. */
    value: unknown
    /**
     * How many levels of `value` start expanded: `0` or absent starts collapsed, `1` opens its own members,
     * `2` theirs too, and so on. Capped at 100 (so `Infinity` opens everything up to that).
     */
    expandTo?: number
  }

  /** The configurable counterparts of `console.*`: each takes one array of items (see `AyranLogItemConfig`). */
  interface AyranPlaygroundConsole {
    log(items: unknown[]): void
    info(items: unknown[]): void
    warn(items: unknown[]): void
    error(items: unknown[]): void
    debug(items: unknown[]): void
  }

  /** One cell of the terminal panel. `fg`/`bg` are CSS colors, normally `#rrggbb`. */
  interface AyranTerminalCell {
    ch: string
    fg: string
    bg: string
  }

  /**
   * The terminal panel (its contents are kept with the tab): a grid of character cells that does nothing by itself once a key handler is
   * registered (with none, it echoes typed characters, Backspace and Enter).
   */
  interface AyranTerminal {
    /** Changes the grid size (clamped to 4000×150); what still fits keeps its place. */
    resize(cols: number, rows: number): void
    /** Sets one cell; an argument left out keeps that cell's own current value. Out of bounds does nothing. */
    setCell(row: number, col: number, ch?: string, fg?: string, bg?: string): void
    /** One cell, or `null` out of bounds. */
    getCell(row: number, col: number): AyranTerminalCell | null
    /** Blanks every cell, with these colors (the panel's own defaults when left out). */
    clear(fg?: string, bg?: string): void
    setCaret(row: number, col: number): void
    showCaret(show: boolean): void
    /** A linear selection, from start to end, rows in between selected whole. */
    setSelection(startRow: number, startCol: number, endRow: number, endCol: number): void
    clearSelection(): void
    getSize(): { cols: number; rows: number }
    focus(): void
    /** Called for every key pressed while the panel has the focus. Returns a function that unsubscribes. */
    onKeyDown(handler: (e: AyranKeyEvent) => void): () => void
    /** The panel's own current colors, from the active theme, as `#rrggbb`. */
    getDefaultColors(): { foreground: string; background: string }
    /** The grid as plain text: a line per row (an empty cell reads as a space), trailing spaces and trailing empty lines dropped. */
    getText(): string
    /** Clears the grid and writes `text` from the top-left corner (a new row at each `
`, or when a line is wider than the grid). */
    setText(text: string): void
    /** Where the caret is, or `null`. */
    getCaret(): { row: number; col: number } | null
    /** On (the default): a row wider than the panel wraps onto more lines. Off: rows keep their width and the panel scrolls
     * sideways to keep the caret in view. It always scrolls up and down to keep the caret in view. Kept with the tab. */
    setWrapLines(wrap: boolean): void
    getWrapLines(): boolean
    /** On (the default), the grid fits the panel and grows and shrinks with it; `resize()` turns it off. */
    setAutoFit(fit: boolean): void
    getAutoFit(): boolean
    /** Text pasted into the panel; returns an unsubscribe function. */
    onPaste(handler: (text: string) => void): () => void
    /** The title in the terminal's header ("Terminal" until set); kept with the tab. */
    setTitle(title: string): void
    getTitle(): string
  }

  /** The fourth panel: a plain DOM node of your own, kept for as long as its tab exists. */
  interface AyranCustomPanel {
    /** The node itself — fill it with `innerHTML`, `appendChild`, listeners… */
    readonly root: HTMLDivElement
    focus(): void
  }

  type AyranLayoutMode = 'grid' | 'row' | 'columns'
  type AyranColumnHidden = 'none' | 'left' | 'right'
  type AyranRowHidden = 'none' | 'top' | 'bottom'
  type AyranDividerHidden = 'none' | 'left' | 'right'
  /** A divider of the row layout: 0 between panels 1–2, 1 between 2–3, 2 between 3–4. */
  type AyranDivider = 0 | 1 | 2

  /** The 2×2 grid layout. The `press…Arrow` calls do exactly what clicking that arrow does. */
  interface AyranGridLayout {
    getState(): { colHidden: AyranColumnHidden; rowHidden: AyranRowHidden; colSplit: number; rowSplit: number }
    setColumnHidden(value: AyranColumnHidden): void
    setRowHidden(value: AyranRowHidden): void
    /** The left column's share of the width, clamped to 0.1–0.9. */
    setColumnSplit(fraction: number): void
    /** The top row's share of the height, clamped to 0.1–0.9. */
    setRowSplit(fraction: number): void
    pressLeftArrow(): void
    pressRightArrow(): void
    pressUpArrow(): void
    pressDownArrow(): void
  }

  /**
   * The single-row layout (editor, terminal, output, custom panel, left to right). The `press…Arrow` calls do
   * exactly what clicking that divider's arrow does.
   */
  interface AyranRowLayout {
    getState(): { hidden: [AyranDividerHidden, AyranDividerHidden, AyranDividerHidden]; weights: [number, number, number, number] }
    setWeights(weights: [number, number, number, number]): void
    setDividerHidden(divider: AyranDivider, value: AyranDividerHidden): void
    pressLeftArrow(divider: AyranDivider): void
    pressRightArrow(divider: AyranDivider): void
  }

  /**
   * The three-column layout: the editor over the terminal on the left, the output in the middle, the custom
   * panel on the right. The `press…Arrow` calls do exactly what clicking that arrow does.
   */
  interface AyranColumnsLayout {
    getState(): {
      rowHidden: AyranRowHidden
      rowSplit: number
      hidden: [AyranDividerHidden, AyranDividerHidden]
      weights: [number, number, number]
    }
    /** The editor (top) and the terminal (bottom) of the left column. */
    setRowHidden(value: AyranRowHidden): void
    /** The editor's share of the left column's height, clamped to 0.1–0.9. */
    setRowSplit(fraction: number): void
    pressUpArrow(): void
    pressDownArrow(): void
    /** One weight per column, left to right. */
    setWeights(weights: [number, number, number]): void
    /** Divider 0 is between the left and middle columns, 1 between the middle and right ones. */
    setDividerHidden(divider: 0 | 1, value: AyranDividerHidden): void
    pressLeftArrow(divider: 0 | 1): void
    pressRightArrow(divider: 0 | 1): void
  }

  /** The four panels' layout. Every mode's controls work whichever mode is showing. */
  interface AyranLayout {
    getMode(): AyranLayoutMode
    setMode(mode: AyranLayoutMode): void
    grid: AyranGridLayout
    row: AyranRowLayout
    columns: AyranColumnsLayout
  }

  /** One playground tab, as `tabs.list()` describes it. */
  interface AyranPlaygroundTabInfo {
    id: string
    name: string
    /** The tab currently shown. */
    active: boolean
    /** Linked to a file in the scripts folder. */
    saved: boolean
    /** Has changes not saved yet. */
    dirty: boolean
  }

  /** The playground's own tabs — what the tabs list does. */
  interface AyranPlaygroundTabs {
    /** Every tab, in the tabs list's order. Reflects `add` calls made just before. */
    list(): AyranPlaygroundTabInfo[]
    getActiveId(): string | null
    /**
     * Adds a tab and resolves with its id. `name` is cleaned to a valid file name (`Untitled`, `Untitled 2`…
     * when left out or empty). With no `code`, it starts with the default template, if one is set (read before
     * this resolves, and not counted as an unsaved change). It becomes the active tab unless `activate` is `false`.
     */
    add(options?: { name?: string; code?: string; activate?: boolean }): Promise<string>
    /**
     * Saves a tab: one linked to a file writes to it; any other becomes a new file in the scripts folder named
     * after the tab, `.js` added when missing (the tab takes that name). An existing file is refused unless
     * `overwrite`; with no scripts folder set, it throws.
     */
    save(id: string, options?: { overwrite?: boolean }): Promise<void>
    /** Shows that tab. Throws for an unknown id. */
    activate(id: string): void
    /** Closes that tab — asking first if it has unsaved changes, unless `force`. Its file is never deleted. */
    close(id: string, options?: { force?: boolean }): void
    /** Closes several tabs — asking once if any has unsaved changes, unless `force`. Their files are kept. */
    closeMany(ids: string[], options?: { force?: boolean }): Promise<void>
    /**
     * Opens every file directly inside the scripts folder as a tab linked to it, except the ones already open;
     * resolves with how many were opened. The shown tab doesn't change.
     */
    openAllSaved(): Promise<number>
  }

  /** The files directly inside the scripts folder. */
  interface AyranPlaygroundScripts {
    /** The names of the files directly inside the scripts folder; `[]` when no folder is set. */
    list(): Promise<string[]>
    /** Deletes one of them, by name. A tab linked to it is left alone. Throws when no folder is set. */
    remove(name: string): Promise<void>
  }

  /** The JS Playground's own helpers, available to the editor's code and to every profile. */
  interface AyranJsPlayground extends CoreJsPlayground {
    /**
     * Runs a string of JavaScript as a fresh, top-level module script (not `eval`: no access to the caller's
     * locals, no return value; top-level `await` works). Replaces whatever script it most recently ran; never
     * clears the output pane.
     */
    run(code: string): void

    /**
     * Reads a local file as text. `root` is `'user'` for the user folder, or a picked folder's opaque id;
     * `path` is relative to that root (e.g. `'scripts/util.js'`).
     */
    readFile(root: string, path: string): Promise<string>

    /** Reads a file of a connected Filen account as text. `path` is the path in the drive (e.g. `'/a/b.js'`). */
    readFilenFile(userId: number, path: string): Promise<string>

    /** The default template's code (starred in Manage templates…), or `null` when none is set or it can't be read. */
    readDefaultTemplate(): Promise<string | null>

    /** Replaces the active tab's code in the editor (saved like typing; the running code is unaffected). */
    setCode(code: string): void

    /** Log lines whose objects can start expanded — see `AyranPlaygroundConsole`. */
    console: AyranPlaygroundConsole

    /** Shows a prompt line in the output pane; resolves with the first key pressed (a bare modifier doesn't count). */
    readKey(message?: string): Promise<AyranKeyEvent>
    /** Shows a one-line box in the output pane; resolves on Enter with what was typed. */
    readLine(message?: string): Promise<string>
    /** Shows a multi-line box in the output pane; resolves on Shift+Enter with what was typed. */
    readText(message?: string): Promise<string>

    terminal: AyranTerminal
    panel: AyranCustomPanel
    layout: AyranLayout
    tabs: AyranPlaygroundTabs
    scripts: AyranPlaygroundScripts
  }

  /** The shared `window.ayran` namespace. Members are present only on the pages that define them. */
  interface AyranNamespace {
    /** Present in the JS Playground window. */
    jsPlayground?: AyranJsPlayground

    /** Present in a markdown / note page opened as a web app (not in the JS Playground). */
    events?: {
      /** Called with the page's `init_window_tab` answer — at once if it already arrived. */
      onTabInitialized(callback: (tab: unknown) => void): void
    }

    [member: string]: unknown
  }

  /** `$a`. `TJspg` is the type of `jsPlayground` it was made with (`createLib`). */
  interface MyLibNamespace extends MyLibCoreNamespace<AyranJsPlayground> {
  }

  interface Window {
    ayran?: AyranNamespace;
    $a?: MyLibNamespace
  }

  // eslint-disable-next-line no-var
  var ayran: AyranNamespace | undefined;
  var $a: MyLibNamespace | undefined;
}
