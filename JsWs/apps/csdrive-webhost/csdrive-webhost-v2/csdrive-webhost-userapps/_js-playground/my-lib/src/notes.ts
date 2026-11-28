// $a.notes — the Notes app's own notes logic, bundled from the app's source (`@app/*` is
// `csdrive-webhost-tauriapp/src/*`, see tsconfig.json), so it behaves exactly as Notes does and follows
// it when it changes: rebuild after updating the app. Only the modules that don't need React are reused
// (`userAction.ts` and `settings.ts` do, so the User Action page file is handled here directly, and Notes'
// own settings aren't reachable anyway — see `notebooks` below).
//
// Everything works on a `FileSource` — a folder of this device (the user folder, a picked folder) or a
// Filen account, optionally in a branch — and on paths relative to that source's root.

import { getUserRoot, loadSavedRoots, type FileRoot } from '@app/lib/fileRoots'
import { listFilenAccounts } from '@app/lib/filen'
import { USER_ACTION_JSON } from '@app/lib/appConfig'
import * as customTextTemplate from '@app/lib/customTextTemplate'
import { buildCustomTextHierarchy, filterHierarchyLevel } from '@app/lib/customTextHierarchy'
import * as relativePath from '@app/lib/relativePath'
import * as sourcesModule from '@app/system/notes/sources'
import {
  FILEN_PREFIX, LOCAL_PREFIX, filenSource, localSource, scopedSource,
  type FileSource, type FilenAccountInfo,
} from '@app/system/notes/sources'
import * as notebookList from '@app/system/notes/notebooks'
import type { NotebookEntry } from '@app/system/notes/notebooks'
import * as notebookFile from '@app/system/notes/notebookFile'
import * as model from '@app/system/notes/noteModel'
import { ensureNotebookInternals, join, NOTEBOOK_INTERNALS_INDEX, type NoteRef } from '@app/system/notes/noteModel'
import * as indexes from '@app/system/notes/noteIndexes'
import * as transfer from '@app/system/notes/noteTransfer'
import * as search from '@app/system/notes/search'
import * as viewerScript from '@app/system/notes/noteViewerScript'
import * as customTextLocations from '@app/system/notes/customTextLocations'
import { t3i } from './t3i'

export type { FileSource, Entry, BranchApi } from '@app/system/notes/sources'
export type { NotebookEntry, NotebookCheck, AddResult } from '@app/system/notes/notebooks'
export type { NoteRef } from '@app/system/notes/noteModel'
export type { NoteInterval } from '@app/system/notes/noteIndexes'
export type { SearchCriteria, SortSpec, FileHit, NoteHit } from '@app/system/notes/search'

// ── Sources ────────────────────────────────────────────────────────────────────

interface Known {
  roots: FileRoot[]
  accounts: FilenAccountInfo[]
}

let known: Known | null = null

/** The user folder, the picked folders and the connected Filen accounts — read once, `refresh()` again. */
async function load(force = false): Promise<Known> {
  if (known && !force) return known
  const [user, saved, accounts] = await Promise.all([
    getUserRoot(),
    loadSavedRoots().catch(() => [] as FileRoot[]),
    listFilenAccounts().catch(() => [] as FilenAccountInfo[]),
  ])
  known = { roots: [user, ...saved], accounts }
  return known
}

export interface SourceInfo {
  /** As Notes names it: `local:user`, `local:<rootId>`, `filen:<userId>`. */
  id: string
  label: string
  kind: 'local' | 'filen'
}

const sources = {
  refresh: () => load(true),
  async list(): Promise<SourceInfo[]> {
    const { roots, accounts } = await load()
    return [
      ...roots.map((r) => ({ id: `${LOCAL_PREFIX}${r.id}`, label: r.label, kind: 'local' as const })),
      ...accounts.map((a) => ({ id: `${FILEN_PREFIX}${a.userId}`, label: a.email, kind: 'filen' as const })),
    ]
  },
  /** A source by its id — optionally in a branch (its index). Throws when there's no such source. */
  async get(sourceId: string, branch: number | null = null): Promise<FileSource> {
    const { roots, accounts } = await load()
    if (sourceId.startsWith(LOCAL_PREFIX)) {
      const root = roots.find((r) => `${LOCAL_PREFIX}${r.id}` === sourceId)
      if (root) return localSource(root, branch)
    } else if (sourceId.startsWith(FILEN_PREFIX)) {
      const account = accounts.find((a) => `${FILEN_PREFIX}${a.userId}` === sourceId)
      if (account) return filenSource(account, branch)
    }
    throw new Error(`There is no source "${sourceId}".`)
  },
  user: () => sources.get(`${LOCAL_PREFIX}user`),
  /** A source confined to one of its folders (as the Note Files Explorer is to a note's files). */
  scoped: scopedSource,
  /** The raw module: `localSource`, `filenSource`, `copyTree`, `uniqueName`, `filenCache`… */
  module: sourcesModule,
}

// ── Notebooks ──────────────────────────────────────────────────────────────────

/** A notebook's own source (throws when it isn't reachable). */
const sourceOfNotebook = (entry: NotebookEntry) => sources.get(entry.sourceId)

const notebooks = {
  /** The list of known notebooks. **This is the JS Playground's own list, not Notes'**: the app keeps each
   * app's state apart, so the notebooks listed in Notes can't be read from here. Add them with `addExisting`
   * / `addFolder` (or `create`); everything else — the notebooks' files and notes — is the same data. */
  list: notebookList.loadNotebooks,
  update: notebookList.updateNotebooks,
  /** Creates a new notebook (its `[note-book].json`) in `folder`, which must exist, and lists it. */
  create: notebookList.createNotebook,
  addExisting: notebookList.addExistingNotebook,
  addFolder: notebookList.addFolderNotebook,
  retitle: async (entry: NotebookEntry, title: string) => notebookList.retitleNotebook(entry, await sourceOfNotebook(entry), title),
  unlist: notebookList.unlistNotebook,
  async check(entry: NotebookEntry) {
    const { roots, accounts } = await load()
    return notebookList.checkNotebook(entry, roots, accounts)
  },
  async describe(entry: NotebookEntry) {
    const { roots, accounts } = await load()
    return notebookList.describeLocation(entry, roots, accounts)
  },
  title: notebookList.notebookTitle,
  key: notebookList.entryKey,
  isFolderNotebook: notebookList.isFolderNotebook,
  source: sourceOfNotebook,
  /** The innermost listed notebook whose folder holds `folder` of `sourceId`. */
  async containing(sourceId: string, folder: string): Promise<NotebookEntry | null> {
    const list = await notebookList.loadNotebooks()
    const f = folder.replace(/^\/+|\/+$/g, '')
    let best: NotebookEntry | null = null
    for (const e of list) {
      if (e.sourceId !== sourceId) continue
      const root = e.folder.replace(/^\/+|\/+$/g, '')
      if ((root === '' || f === root || f.startsWith(`${root}/`)) && (!best || root.length > best.folder.replace(/^\/+|\/+$/g, '').length)) best = e
    }
    return best
  },
  /** The `[note-book].json` files directly in a folder, with their titles. */
  async filesIn(source: FileSource, folder: string) {
    const listing = await source.list(folder)
    return notebookList.describeNotebookFilesIn(source, folder, notebookList.notebookFilesIn(listing.entries))
  },
  readFile: notebookList.readNotebookFile,
  /** The notebook file format itself (parse, serialize, new, names). */
  file: notebookFile,
}

// ── Notes ──────────────────────────────────────────────────────────────────────

/** Where a note's markdown is, and its text. */
async function readMarkdown(source: FileSource, note: NoteRef | string): Promise<{ path: string; text: string } | null> {
  const folder = typeof note === 'string' ? note : note.folder
  const path = await model.findMarkdown(source, folder)
  if (!path) return null
  return { path, text: new TextDecoder().decode(await source.read(path)) }
}

/** Writes a note's markdown. If its first heading changed, renames the note to follow it (as Notes' editor
 * does) and returns the note as it is now. */
async function writeMarkdown(source: FileSource, note: NoteRef, text: string): Promise<NoteRef> {
  const path = (await model.findMarkdown(source, note.folder)) ?? join(note.folder, model.markdownName(note.title))
  await source.write(path, new TextEncoder().encode(text))
  const heading = model.titleFromMarkdown(text)
  if (heading && heading !== note.title) return model.renameNote(source, note, heading)
  await model.touchNote(source, note)
  return note
}

const noteOps = {
  /** A notebook's (or a note's) child notes, from `[note-children].json` — repaired when it needs it. */
  children: async (source: FileSource, folder: string) => (await model.readChildren(source, folder)).notes,
  read: model.readNote,
  create: model.createNote,
  rename: model.renameNote,
  changeIndex: model.changeNoteIndex,
  touch: model.touchNote,
  delete: model.deleteNote,
  ancestors: model.ancestorsOf,
  findMarkdown: model.findMarkdown,
  readMarkdown,
  writeMarkdown,
  /** The note's files folder (`01`), made if it has none; resolves to its path. */
  ensureFiles: model.ensureNoteFiles,
  /** A source confined to the note's files, like the Note Files Explorer. */
  filesSource: async (source: FileSource, note: NoteRef) => scopedSource(source, await model.ensureNoteFiles(source, note.folder), `${note.title} · files`),
  /** A note's address, for a link: `/Book/999?note`. */
  address: model.noteAddress,
  /** Opens the note's markdown as a web app — in a tab of this window, or a window of its own. */
  async openAsWebApp(source: FileSource, note: NoteRef, opts: { sync?: boolean; newWindow?: boolean } = {}) {
    const path = await model.findMarkdown(source, note.folder)
    if (!path) throw new Error(`"${note.title}" has no markdown yet.`)
    if (!source.fileRef) throw new Error('This source has no file references.')
    return t3i.notes.openNoteTab(source.fileRef(path), opts.sync ?? true, opts.newWindow ?? false)
  },
  /** Tells the windows showing this note's page that it was saved (they reload). */
  async notifySaved(source: FileSource, note: NoteRef) {
    const path = await model.findMarkdown(source, note.folder)
    if (path) await source.notifySaved?.(path)
  },
  /** Moves or copies notes under another parent (any two sources). */
  place: transfer.placeNotes,
  indexesForPaste: transfer.indexesForPaste,
  indexesForPasteKeepingIntervals: transfer.indexesForPasteKeepingIntervals,
  /** Renumbers in two phases through the temporary prefix; `recoverInterrupted` finishes an interrupted one. */
  reassignIndexes: model.reassignIndexes,
  recoverInterrupted: model.recoverInterrupted,
  /** Closes the gaps of each interval, keeping the order. */
  normalize: model.normalizeChildren,
  nextIndex: model.nextNoteIndex,
  usedIndexes: model.usedIndexes,
  /** The whole note model module (names, markers, constants…). */
  model,
}

// ── Per-notebook settings files (in the notebook's `03` internals pair) ────────

interface UserActionPage {
  sourceId: string
  path: string
}

// The same file `userAction.ts` reads and writes (that module needs React, so this mirrors its three
// functions): `{ "Page": { "SourceId", "Path" } }` in `03/[user-action].json`.
const userActionSettingPath = (entry: NotebookEntry) => join(entry.folder, NOTEBOOK_INTERNALS_INDEX, USER_ACTION_JSON)

async function hasUserActionFile(source: FileSource, entry: NotebookEntry): Promise<boolean> {
  const inside = await source.list(join(entry.folder, NOTEBOOK_INTERNALS_INDEX), true).then((l) => l.entries, () => [])
  return inside.some((e) => !e.isDirectory && e.name === USER_ACTION_JSON)
}

const userActionPage = {
  /** The page a notebook's User Action shows, or null when none was chosen. Throws if the file is damaged. */
  async read(entry: NotebookEntry): Promise<UserActionPage | null> {
    const source = await sourceOfNotebook(entry)
    if (!(await hasUserActionFile(source, entry))) return null
    const raw = JSON.parse(new TextDecoder().decode(await source.read(userActionSettingPath(entry)))) as { Page?: { SourceId?: unknown; Path?: unknown } }
    const p = raw?.Page
    if (p === undefined) return null // an empty object names no page, as in Notes
    if (!p || typeof p.SourceId !== 'string' || typeof p.Path !== 'string' || !p.SourceId || !p.Path) {
      throw new Error(`${userActionSettingPath(entry)} is damaged.`)
    }
    return { sourceId: p.SourceId, path: p.Path }
  },
  /** Chooses the page (makes the notebook's `03` pair if it has none). */
  async save(entry: NotebookEntry, page: UserActionPage): Promise<void> {
    const source = await sourceOfNotebook(entry)
    await ensureNotebookInternals(source, entry.folder)
    const text = `${JSON.stringify({ Page: { SourceId: page.sourceId, Path: page.path } }, null, 2)}\n`
    await source.write(userActionSettingPath(entry), new TextEncoder().encode(text))
  },
  /** Forgets the chosen page; the `03` pair stays. */
  async reset(entry: NotebookEntry): Promise<void> {
    const source = await sourceOfNotebook(entry)
    if (await hasUserActionFile(source, entry)) await source.remove(userActionSettingPath(entry), false)
  },
}

const settingsFiles = {
  viewerScript: {
    read: async (entry: NotebookEntry) => viewerScript.readNotebookScript(await sourceOfNotebook(entry), entry),
    save: async (entry: NotebookEntry, script: viewerScript.NoteViewerScript) => viewerScript.saveNotebookScript(await sourceOfNotebook(entry), entry, script),
    reset: async (entry: NotebookEntry) => viewerScript.resetNotebookScript(await sourceOfNotebook(entry), entry),
  },
  customTextLocations: {
    read: async (entry: NotebookEntry) => customTextLocations.readCustomTextLocations(await sourceOfNotebook(entry), entry),
    save: async (entry: NotebookEntry, locations: customTextLocations.CustomTextLocation[]) =>
      customTextLocations.saveCustomTextLocations(await sourceOfNotebook(entry), entry, locations),
    pathsForMode: customTextLocations.pathsForMode,
    newId: customTextLocations.randomId,
  },
  userActionPage,
}

// ── Custom text ────────────────────────────────────────────────────────────────

const customText = {
  /** Renders a template (`{name}`, `{$d:yyyy-MM-dd}`, `{$uuid}`, `{$p}`…) with the given variable values. */
  render(template: string, values: Record<string, string> = {}, now: Date = new Date()) {
    return customTextTemplate.renderCustomTextTemplate(customTextTemplate.parseCustomTextTemplate(template), values, now)
  },
  variables: (template: string) => customTextTemplate.templateVariables(customTextTemplate.parseCustomTextTemplate(template)),
  /** The merged hierarchy (folders, files and `.json` contents) of a notebook's locations for a mode. */
  async hierarchy(entry: NotebookEntry, mode: 'editor' | 'itemName') {
    const source = await sourceOfNotebook(entry)
    const locations = await customTextLocations.readCustomTextLocations(source, entry)
    return buildCustomTextHierarchy(source, customTextLocations.pathsForMode(locations, mode, entry.folder))
  },
  filter: filterHierarchyLevel,
  template: customTextTemplate,
}

// ── Search ─────────────────────────────────────────────────────────────────────

/** Collects up to `limit` hits of a search generator into an array. */
async function collect<T>(gen: AsyncGenerator<T>, limit = 1000): Promise<T[]> {
  const out: T[] = []
  for await (const hit of gen) {
    out.push(hit)
    if (out.length >= limit) break
  }
  return out
}

const searching = {
  /** Criteria with nothing set — fill in `name`, `content`, `modified`, `size`, `depth`… */
  criteria: search.emptyCriteria,
  defaultSort: search.DEFAULT_SORT,
  problems: search.problemsWith,
  /** Files and folders under `start` matching the criteria (an async generator; walks one folder at a time). */
  files: (source: FileSource, start: string, criteria: search.SearchCriteria, sort: search.SortSpec = search.DEFAULT_SORT) =>
    search.searchFiles(source, start, criteria, sort, search.newContext()),
  /** Notes under `folder` (a notebook's or a note's) matching the criteria. */
  notes: (source: FileSource, folder: string, criteria: search.SearchCriteria, sort: search.SortSpec = search.DEFAULT_SORT) =>
    search.searchNotes(source, folder, criteria, sort, search.newContext()),
  collect,
  sortEntries: search.sortEntries,
  sortNotes: search.sortNotes,
  module: search,
}

export const notesApi = {
  sources,
  notebooks,
  notes: noteOps,
  settingsFiles,
  customText,
  search: searching,
  /** The index intervals (note items, sections, archive) and their arithmetic. */
  indexes,
  /** Relative/absolute path helpers, as "Insert a path…" uses them. */
  paths: relativePath,
}

export type NotesApiType = typeof notesApi

export const notes = notesApi

export const n: MyNotesApi = {}
