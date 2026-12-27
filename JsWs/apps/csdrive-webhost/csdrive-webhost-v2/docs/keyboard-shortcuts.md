# Keyboard shortcuts

Every keyboard shortcut in Ayran CsDrive WebHost. **Ctrl** below is **⌘** on a Mac. On a phone or tablet everything can be done by touch; the shortcuts
are for a keyboard (or an emulator's).

## Anywhere in the admin-app

| Keys | What it does |
| --- | --- |
| **Ctrl+K, T** | Opens the **tab switcher**: every tab of the admin-app with a number in front. Type the tab's number (the box is focused at once) and press **Enter** to go there. Pressing a row goes there too. Press **Ctrl+K, T** again or **Esc** to close it. A number that isn't a tab turns the box red. |

### Two-key shortcuts — Ctrl+K, then a letter

There are only so many letters to hold with Ctrl, so the app's shortcuts are **chords**: press **Ctrl+K** (⌘K on a Mac), let go, then press a letter (within 3 seconds). While the chord waits, a small hint at the bottom of the window — **glowing**, and above any dialog — lists what the letters do *here*, and the entry of the letter you press lights up for a moment; **Esc** or a letter that isn't a shortcut cancels it. **Ctrl+K on its own no longer opens the tab switcher** — that is now Ctrl+K, T.

| Chord | Where | What it does |
| --- | --- | --- |
| **Ctrl+K, T** | admin-app | The tab switcher (above). |
| **Ctrl+K, M** | anywhere a popup is open | **Maximizes** the popup on top (a dialog or an editor) — the whole window less a margin, so it still reads as a popup: 6px on a phone, growing with the width up to 40px on a Full HD screen — or restores it. The popups also have a button for it. |
| **Ctrl+K, C** | a text box or editor has the focus, with text selected | Copies the selection to the **app's own clipboard** (the one shared by every window; not the system's). |
| **Ctrl+K, V** | a text box or editor has the focus | Pastes the app's clipboard over the selection. |
| **Ctrl+K, X** | anywhere | **Clears** the app's clipboard. (Settings shows what it holds, and has a button for it.) |
| **Ctrl+K, A** | anywhere | **Focuses the admin-app's own window**, bringing it to the front — getting back to it from Notes or a web app without hunting for it by hand. Not available on Android yet. |
| **Ctrl+K, B** | a Notes window, a note opened as a web app, an html page opened from Notes | **Shows the top bar and focuses its first button** — or, when the bar already has the focus, **hides** it (remembered, like its own ×). |
| **Ctrl+K, H** | an editor page (a note's, Notes' file editor, the Files tab's) | **Shows the editor's header** — the row with the title, Back and Save, which hides when you scroll down — **and focuses its first button**; or, when the header already has the focus, **hides** it. |
| **Ctrl+K, Q** | the same as Ctrl+K, B | **Suspends this window**: closes it and keeps its entry (with its tabs) in the admin-app, to reopen later — what the window's own OS close button does. |
| **Ctrl+K, W** | the same | **Closes this window** after asking: its entry is removed from the admin-app, with its tabs and tags. |
| **Ctrl+K, 2** | a file or note editor has the focus | Inserts **two tab-units'** worth of indentation at the caret (or indents every selected line). A quick multi-level indent, the same insertion Tab makes (Settings decides whether that is a real tab or a number of spaces). |
| **Ctrl+K, 4** | a file or note editor has the focus | The same, with **four** tab-units. |

The tabs are numbered in the order of the tab bar: 1 System Apps, 2 User Apps, 3 Files, 4 Filen.io, 5 SQLite, 6 Storage, 7 Settings. Hover a
tab to see its number.

## Lists

These work on every list you can browse — no need to click it first, the keys are heard on the whole window.

| Keys | What it does |
| --- | --- |
| **↓** / **↑** | Focus the next / previous item. (With nothing focused yet, either one focuses the first item — in a paginated list, the first item of the page shown.) |
| **Home** / **End** | Focus the first / last item — in a paginated list, of the **page** the focus is on (not of all the pages). |
| **Page Down** / **Page Up** | Move the focus 10 items down / up. In a paginated list this stays inside the page: with fewer than 10 items left it stops at the page's last / first item, and pressed *there* it goes on to the **next page's first item** / **previous page's last item**. |
| **Alt+N** / **Alt+P** | Move the focus **2** items down / up (the same page-boundary rule as Page Down/Up). |
| **Alt+.** / **Alt+,** | Move the focus **5** items down / up. |
| **Alt+]** / **Alt+[** | Move the focus **20** items down / up. |
| **Alt+'** / **Alt+;** | Move the focus **50** items down / up. |
| **←** | Go to the **parent**: up a folder, or up a level (opened item → tab → tab group → window → app), or close the open database / object store. The item you just came from is focused. |
| **→** | Go into the **focused item**: open a folder, open a file to edit it, open an app's windows, a window's tab groups, a tab group's tabs, what was **opened from a tab** (its web apps and external web sites), a database's tables or stores. On an external web site, → brings its window to the front (or opens it again). A folder you enter has its first item focused. |
| **Enter** | The focused item's own action: on a **tab**, show it (its window opens if need be); on anything else, the same as →. (Not heard while a button or link has the focus — Enter presses that.) |
| **Alt+J** | Move the keyboard focus into the focused item's own **row of action buttons** (below) — the first button. |

The focused item is outlined. Pressing on an item with the mouse or a finger moves the focus there, so the keys carry on from where you clicked.

## A row of icon buttons — a page's own, or an item's

Every list item's own row of action buttons (edit, delete, details, …), and a page's own **top row of icon buttons** (the toolbar above the list), can be reached and moved along from the keyboard too — the button that's focused is a *real* one (its own outline shows, and Enter/Space presses it, the same as clicking).

| Keys | What it does |
| --- | --- |
| **Alt+Shift+J** | Focus the **first button of the page's own top row of icon buttons** (or, with a popup open, its own header's row). |
| **Alt+J** | With a list item focused (above), focus the **first button of that item's own row of action buttons**. |
| **↓** | From the page's own top row: jump down to the **first button of the page's own second, page-specific header** (the text editor's own row of buttons — Undo/Redo/Find/…), on pages that have one. |
| **↑** | From that second row: jump back up to the **first button of the page's own top row**. |
| **←** / **→** | Move to the previous / next button in the row. |
| **Home** / **End** | Move to the first / last button in the row. |
| **Page Down** / **Page Up** | Move 10 buttons forward / back (rarely does anything, most rows are shorter). |
| **Alt+N** / **Alt+P** / **Alt+.** / **Alt+,** / **Alt+]** / **Alt+[** / **Alt+'** / **Alt+;** | The same "fast navigation" as a list's own (above), moving by 2 / 5 / 20 / 50 buttons instead of items. |
| **Enter** or **Space** | Presses the focused button. |
| **Esc** | Leaves the row (nothing stays focused). |

This works everywhere a row of icon buttons appears — the admin-app, Notes, and popup dialogs.

Where the list keys apply:

- **System Apps** and **User Apps** — apps → windows → tab groups → tabs → what was opened from the tab (web apps opened from a Notes tab, and external web sites)
- **Files** and **Filen.io** — the folder's entries
- **Notes** — the folder's entries, on this device and in a Filen account (in a branch too); and the list of notebooks (→ / Enter shows the notebook's folder in the file manager, ← goes to the Notes home page)
- **SQLite** — the databases, then the tables of the open one
- **Storage → IndexedDB** — databases → object stores → records

They do **not** apply to the Local / Session storage tables, Settings or the tag editors.

The list keys are **ignored** while you are typing in a text box, while a dialog or a popover is open, and while a file is open in the editor — those
keep their own keys (below).

## Paginated lists — go to a page

Every paginated list (Files, Filen.io, Notes) has the page indicator, `3 / 12`, between the previous / next buttons.

| Keys | What it does |
| --- | --- |
| **Ctrl+G** | Opens the **page list** with a box to **type a page number**: **Enter** goes to that page (a number outside the range turns the box red). |
| *Press the indicator* (mouse or touch) | Opens the same page list *without* the number box: press a page number to go there. |
| **Esc** | Closes the page list (so does pressing anywhere outside it). |

The current page is highlighted in the list, and a second outline — the **cursor** — shows where the keys have taken you. While the page list is open:

| Keys | What it does |
| --- | --- |
| **←** / **→** | Move the cursor to the previous / next page number. |
| **↑** / **↓** | Move the cursor to the same column of the previous / next **row** of page numbers (on a shorter last row, to its last number). |
| **Page Up** / **Page Down** | Move the cursor up / down by **half the height** of the list, in rows. |
| **Home** / **End** | Move the cursor to the first / last page. |
| **Enter** | Go to the page under the cursor (when no number has been typed; with one typed, to that number). |
| *Typing a number* | The cursor follows it. |

The popover is as tall as the screen allows; the list scrolls (vertically, inside the popover) when there are more pages than fit, and follows the cursor. **Ctrl+G** is ignored while a dialog or the editor is open.

## Dialogs, editors and text boxes

| Keys | What it does |
| --- | --- |
| **Esc** | Closes the topmost dialog (a dialog opened from another closes alone, not both). In the conflict dialog Esc means **Cancel**. |
| **Enter** | In a rename box (Files, Notes): applies the new name. In a name box of a dialog (rename a tab group, deploy an app, add a tag…) and in *new database*: confirms. In the tab switcher and the page list: goes to the number typed. |
| **Esc** | In a rename box (Files, Notes) or when editing a value in Local / Session storage: cancels. |
| **Ctrl+Z** | In a **file or note editor**: undoes the last step (a burst of typing is one step; a paste too). The editors also have **Undo** and **Redo** buttons above the text — the only way on a phone. |
| **Ctrl+Y** or **Ctrl+Shift+Z** | In a file or note editor: redoes what was undone (until something new is typed). |
| **Tab** | In a file or note editor: inserts one tab-unit of indentation at the caret (a real tab or a number of spaces — Settings' "Text editors" section decides), or, with more than one line selected, indents every line the selection touches. |
| **Shift+Tab** | In a file or note editor: **outdents** — removes one tab-unit's worth of leading whitespace from the line the caret is on, or from every line the selection touches. |
| **Page Down** / **Page Up** | In a file or note editor: moves the caret down / up by one screenful of lines and pages the view with it (**Shift** extends the selection instead of moving the caret). |
| **Alt+J** | On a page that has a file or note editor, with the focus **outside** it (a toolbar button, a text box elsewhere on the page, nowhere at all…): gives the editor the focus. Ignored while a dialog is open over the page, and while the editor already has the focus. |

## Text boxes and editors — select, copy, paste

Not keys, but the same job: while a text editor or a single-line text box has the focus, a small **…** button appears at its top-right corner (touch and mouse). It opens:

| Item | What it does |
| --- | --- |
| **Select paragraphs** (a single-line box: **Select all**) | Selects the paragraph(s) the selection touches or the caret is in — a paragraph is what lies between blank lines — without the blank space around them. |
| **Copy to the app's clipboard** / **Paste from the app's clipboard** | The app's own clipboard: one text, shared by every window of the app, separate from the system's. Pasting replaces the selection. |
| **Copy to the clipboard** / **Paste from the clipboard** | The system's clipboard. Where the webview won't let the app read it, use **Ctrl+V** (or press and hold in the box). |

**Esc** closes the menu.

In the **Notes** app, two more small buttons sit beside the **…** — **⚡** launches the **User Action** window from this box (the page it runs is told which box, what was selected and what page it was) and **⚡✕** closes that window. The same two buttons are in the header of every Notes page.

## The media viewer (Notes' File Manager and Note Files Explorer)

| Keys | What it does |
| --- | --- |
| **Esc** | Close the viewer (leaves full screen first, in a browser that does so itself). |
| **PageDown** / **PageUp** | The next / previous picture, video or sound of the folder. |
| **→** / **←** | A picture: the next / previous one. A video or sound: forward / back 10 seconds. |
| **Space** | Play or pause a video or a sound. |
| **F** | Full screen (and back). |
| **+** / **−** / **0** | A picture: zoom in / out / show the whole picture. (The wheel zooms too, a double click toggles, and a pinch works on a touch screen.) |

One press on a picture (or on a playing video) hides or brings back the bars. The ten-second buttons act on the press, not the release.

## Notes

| Keys | What it does |
| --- | --- |
| **Ctrl+S** | In any text editor — the Files tab's own, Notes' File Manager/Note Files Explorer editor, and a note's editing page — saves the file (while it has unsaved changes). |
| **F2** | In a list of notes, files or folders: **renames** the focused item — its name (a file's without its extension) becomes a box. |
| **Shift+F2** | In a list of notes: edits the focused note's **index**. |
| **↓** / **↑** *(in a rename box)* | Submits the new name (or index) **and goes on to rename the item after / before it** — as in Total Commander. Enter submits, Esc cancels. |
| **Ctrl+Alt+↑** / **Ctrl+Alt+↓** | On a note's editing page: nudges the scroll of its **syncing web app** (open in a window of its own) up / down a little, without leaving the editor. Settings → "Editor ↔ syncing web app" has a checkbox for this. |
| **Ctrl+Alt+Page Up** / **Ctrl+Alt+Page Down** | The same, by almost a screenful. |

## "Insert custom text…" and "Create image from the clipboard…" (the notebook-scoped three-dots menu)

Both popups' own browsing list is navigable with the keyboard (arrows, Home/End, Page Up/Page Down, the
fast-nav Alt+ combinations) the instant either one opens — but **not while a text box inside the popup has
the focus**: those keys are left to the box itself (moving the caret, selecting text), the same as any other
text box in the app.

| Keys | What it does |
| --- | --- |
| **Ctrl+S** | "Insert custom text…": moves the focus to the **search box**. |
| **Ctrl+Enter** | "Insert custom text…", browsing a notebook: switches between its **notebooks** list and its **notes** list. |
| **Ctrl+N** | "Create image from the clipboard…": moves the focus to the **file name** box. |
| **Alt+J** | In the popup that asks for a snippet's own variables (after picking one with at least one `{name}` in it): with no text box in it already focused, focuses the **first** variable's own box — already focused the moment the popup opens. |
| **Enter** | In "Create image from the clipboard…"'s own file name box: the same as pressing **Create**. |
| **↑ / ↓**, **Home / End**, **Page Up / Page Down**, the fast-nav Alt+ keys | In the popup that follows — **Insert this image** (markdown image or plain path, each relative or absolute) and, after "Insert a path…", **Insert this path** — move between its choices like a list (the first is focused when it opens; ←/→ work too). **Enter** inserts the focused one, **Esc** leaves the choices. |

## JS Playground

| Keys | What it does |
| --- | --- |
| **Ctrl+Shift+Enter** | Runs the typed code (the same as the **Run** button) — works with the focus in the editor itself. Not plain Ctrl+Enter: CodeMirror (the mobile editor) binds that by default to "insert a blank line," which would also fire alongside Run. Ignored while a prompt's own input (below) has the focus. |
| **Ctrl+S** | While editing a profile's own code (**Manage profiles…**): saves it (while it has unsaved changes) — the same "every text editor answers to Ctrl+S" rule as everywhere else. |
| **Ctrl+Alt+1** | Focuses the **JS code editor**, from anywhere on the page. |
| **Ctrl+Alt+2** | Focuses the **terminal panel** (below the editor — see its own entry just below). |
| **Ctrl+Alt+3** | Focuses the **output pane** (the log and the prompts below). |
| **Ctrl+Alt+4** | Focuses the **custom panel** (bottom-right — see its own entry below). |
| **Ctrl+T** | Opens the popup listing every internal tab (name/code/output/terminal/custom-panel, all independent) — the same as the toolbar's own **Tabs…** button. |
| **Ctrl+W** | Closes the active internal tab. Asks first only if it has unsaved changes (Cancel / Close without saving / Save and close). |
| **Ctrl+Shift+Backspace** | Discards the active internal tab's unsaved changes, reverting it to its last-saved content (only while it's both saved and dirty). |
| **Ctrl+Tab** | Swaps to the *previous* internal tab, and swaps back on a second press — a 2-item history, reversed each time. |
| **Ctrl+Shift+E** | Resets the active internal tab's code to the default template (the one starred in **Manage templates…**) — the same as the toolbar's reset button. Only the code: the tab keeps its name and its file, and shows as unsaved. With no default template set, says so in the output pane. |

The tabs popup itself takes the regular list keys (Up/Down/Home/End/Page Up/Down, Enter to switch to the
focused tab) once nothing else is open on top of it (a save-as prompt, a rename prompt, "Open from a saved
file…", or the close-tab confirmation each take over the list keys for themselves while they're open). **Shift+click** on a checkbox selects every tab from the last checkbox clicked (any reorderable list does this). Its own
shortcuts:

| Keys | What it does |
| --- | --- |
| **Ctrl+F** | Moves the focus to the **search box** (filters the tabs by name), switching to search mode if needed. Not Ctrl+S, which saves the active tab here. |
| **Ctrl+G** | Switches to **number mode** — every tab shows its number (1 for the first) and a number box takes the focus — or focuses that box if already in it. The popup opens in whichever mode was used last. |
| **Ctrl+I** | Toggles between search mode and number mode (the same as the button beside the box). |
| **Ctrl+L** | Leaves the search or number box and goes back to the **list** — so does **Down** pressed in the box. |
| **Enter** | In the search box: switches to the focused match (the first one, as you type). In the number box: switches to the tab with that number; a number no tab has turns the box red and says so. A range such as `2-5` selects those tabs instead (for **Delete the selected tabs**). |
| **Ctrl+N** | Adds a new tab (the same as **Add a tab**). |

`window.<name>.jsPlayground.readKey()` / `readLine()` / `readText()` each show one interactive line in the output pane:

| Keys (while that one line has the focus) | What it does |
| --- | --- |
| *any key* | `readKey()` resolves at once, with that key and whichever modifiers were held (a bare Shift/Ctrl/Alt/Meta press alone doesn't resolve it — it waits for the next real key and reports the modifiers held with *that* one). |
| **Enter** | `readLine()` resolves with what was typed. |
| **Shift+Enter** | `readText()` (a multi-line box) resolves with what was typed; plain **Enter** there just starts a new line, as usual. |

The **terminal panel** itself (`window.<name>.jsPlayground.terminal`) relays every key it receives while focused, raw, to whatever handler the running code registered with `terminal.onKeyDown(...)` — with one, caret movement/echoing/everything else is entirely up to that code. With **no** handler registered at all, it falls back to a minimal built-in default instead: a printable character echoes at the caret and advances it, **Backspace** erases the character behind it, **Enter** moves to the start of the next row — so plain typing already works before any code has run. Registering even one handler turns this default off completely.

The **custom panel** (`window.<name>.jsPlayground.panel`, bottom-right) is a plain, persistent DOM node the running code owns completely — it has no keyboard behavior of its own at all; whatever it does with a keypress is entirely up to whatever listeners the running code itself attaches to `panel.root`.

The four panels' own **resize strips** (between them) can be dragged with the mouse or a finger. In the default **2×2 grid** layout, the small cluster of four arrows where the strips cross toggles each axis — pressing an arrow collapses the two panels on that side, pressing the opposite arrow brings them back, and pressing the same arrow again collapses the *other* side instead. Switched to the **single-row** layout (the toolbar's own grid/row toggle button), each of the 3 dividers between the 4 panels has its own left/right arrow pair instead, working the identical way but scoped to just that divider's two immediate neighbors.

## Keeping this list right

The shortcuts are defined in code — `src/lib/keyboard.ts` (the list keys, and `useModalListKeyboard`'s own
Ctrl+S/Ctrl+Enter), `src/lib/chords.ts` and `src/components/ChordHost.tsx` (the two-key shortcuts),
`src/system/notes/NotesTopBar.tsx` and `src-tauri/src/hosted_top_bar.rs` (Ctrl+K, B/Q/W on Notes' pages, a note's web app and an html page opened from Notes),
`src/components/Pagination.tsx`, `src/components/CodeEditor.tsx` (Alt+J, giving an editor the focus),
`src/system/notes/InsertCustomTextModal.tsx` (its own Alt+J, scoped to the variable-filling popup),
`src/system/notes/CreateImageFromClipboardModal.tsx` (Ctrl+N) and
`src/system/js-playground/JsPlaygroundApp.tsx` (Ctrl+Shift+Enter, Ctrl+S while editing a profile, Ctrl+Alt+1/2/3/4 to focus each of the four panels,
and Ctrl+T/Ctrl+W/Ctrl+Shift+Backspace/Ctrl+Tab for the internal tabs), `src/system/js-playground/TabsModal.tsx`
(the tabs popup's own list-keyboard navigation, and its Ctrl+F/Ctrl+G/Ctrl+I/Ctrl+L/Ctrl+N) and
`src/system/js-playground/TerminalPanel.tsx` for the terminal panel's own raw keydown forwarding) — and described for developers in the
"Keyboard" section of `CLAUDE.md`. **A new shortcut is added to this list in the same change.**
