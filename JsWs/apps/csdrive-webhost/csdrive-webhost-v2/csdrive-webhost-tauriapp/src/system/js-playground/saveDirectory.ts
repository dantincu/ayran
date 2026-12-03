import { getAppState, setAppState } from '../../lib/appState'
import { getUserRoot, loadSavedRoots, pickNewRoot, listRootDir, readRootTextFile, writeRootTextFile, mkdirRoot, rootPathExists, renameRootPath, removeRootPath, type FileRoot } from '../../lib/fileRoots'
import { joinRelative } from '../../lib/localFs'

export type { FileRoot }

/** Where a JS Playground tab's own code is saved to, as a file — asked for directly: "it will be saved as a
 * file in a directory previously picked by the user... and it can be any directory from the allowed
 * sources." **One remembered location for the whole feature**, not per tab and not per window — picked once
 * (the first time it's actually needed, the same "ask once, then remember" shape this app already uses
 * elsewhere — e.g. a picked root for the Files tab), reusable by every tab of every JS Playground window
 * from then on. Kept in `global_settings` (`getAppState`/`setAppState` — a plain app-wide preference, the
 * same scope the profiles *list* already uses, not `tab_state`: this is one location for the whole feature,
 * the same way there's one shared library of profiles).
 *
 * **A location is a root plus a path *within* it, not just a root** — "it should be any directory relative
 * to one of the existing roots, right now I can only pick a root or add a new root," reported live after
 * the first version only ever let scripts live directly at a root's own top level. `path` is `''` for the
 * root's own top level, or a real relative path inside it (`'scripts/js-playground'`, say) — composed with
 * a file's own bare name via `joinRelative` everywhere a real file operation actually happens, so nothing
 * downstream of this module ever has to know the difference between "at the root" and "in a subfolder."
 *
 * **Scoped to local roots only for this first pass — the user folder and a picked folder, not a Filen
 * account** — a real, disclosed gap against "any directory from the allowed sources," which in this app
 * elsewhere also includes Filen. Building a full, branch-aware Filen folder browser for this one picker was
 * judged a substantial sub-feature of its own, outside what this request's own, already-large scope asked
 * for in such precise detail; `jsPlayground.readFilenFile` already gives running *code* direct Filen access
 * regardless, so this is a gap in the *save-location picker* specifically, not in what a script can reach. */

/** **Two such folders, each remembered on its own**: `scripts` — where a tab is saved to and opened from —
 * and `templates` — script templates, loaded into a tab's code ("Load a template…") and edited from
 * **Manage templates…**. Loading a template never links the tab to it: the tab keeps saving to its own file
 * in the scripts folder (or, if it was never saved, asks for a name there). */
export type DirectoryKind = 'scripts' | 'templates'

const DIR_KEYS: Record<DirectoryKind, string> = {
  scripts: 'jsPlayground.saveDirectory',
  templates: 'jsPlayground.templatesDirectory',
}

/** A root plus a path within it — what the whole feature actually saves to and lists from. */
export interface SaveLocation extends FileRoot {
  path: string
}

interface StoredSaveLocation {
  root: string
  label: string
  path: string
}

export async function getSaveDirectory(kind: DirectoryKind = 'scripts'): Promise<SaveLocation | null> {
  const raw = await getAppState<unknown>(DIR_KEYS[kind])
  if (typeof raw !== 'object' || raw === null) return null
  const r = raw as Partial<StoredSaveLocation>
  if (typeof r.root !== 'string' || typeof r.label !== 'string') return null
  return { id: r.root, label: r.label, path: typeof r.path === 'string' ? r.path : '' }
}

async function rememberSaveDirectory(location: SaveLocation, kind: DirectoryKind): Promise<void> {
  await setAppState(DIR_KEYS[kind], { root: location.id, label: location.label, path: location.path } satisfies StoredSaveLocation)
}

const DEFAULT_TEMPLATE_KEY = 'jsPlayground.defaultTemplate'

/** The template (a file name in the templates folder) a new tab starts with, or `null` for an empty tab —
 * one for the whole app, like the folder itself, chosen with the star in Manage templates…. */
export async function getDefaultTemplate(): Promise<string | null> {
  const raw = await getAppState<unknown>(DEFAULT_TEMPLATE_KEY)
  return typeof raw === 'string' && raw ? raw : null
}

export async function setDefaultTemplate(name: string | null): Promise<void> {
  await setAppState(DEFAULT_TEMPLATE_KEY, name)
}

/** The default template's code, or `null` when none is set or it can't be read (the folder changed, the
 * file was removed outside the app) — a new tab then simply starts empty. */
export async function readDefaultTemplate(): Promise<string | null> {
  const [name, location] = await Promise.all([getDefaultTemplate(), getSaveDirectory('templates')])
  if (!name || !location) return null
  try {
    return await readSavedFile(location, name)
  } catch {
    return null
  }
}

/** Lists the user folder and every picked folder — the same "allowed sources" (local half) every other
 * folder-picking surface in this app already offers — so the person can choose among roots already known to
 * the app, or pick a brand new one (`pickNewRoot`), before browsing *into* whichever one they land on
 * (`SaveDirectoryModal.tsx`). */
export async function listCandidateSaveDirectories(): Promise<FileRoot[]> {
  const [user, saved] = await Promise.all([getUserRoot(), loadSavedRoots()])
  return [user, ...saved]
}

/** Remembers a browsed-to location (a root plus whatever path within it was chosen) as the save location
 * from now on. */
export async function chooseSaveDirectory(location: SaveLocation, kind: DirectoryKind = 'scripts'): Promise<void> {
  await rememberSaveDirectory(location, kind)
}

/** Opens the native folder picker and remembers the *picked folder itself* as the save location (its own
 * top level, `path: ''`) — the other way in, for "none of my existing roots are the right place; here's a
 * brand new folder entirely." */
export async function pickNewSaveDirectory(kind: DirectoryKind = 'scripts'): Promise<SaveLocation | null> {
  const picked = await pickNewRoot()
  if (!picked) return null
  const location: SaveLocation = { ...picked, path: '' }
  await rememberSaveDirectory(location, kind)
  return location
}

/** Lists the entries of any folder within a root — the browsing primitive `SaveDirectoryModal.tsx` uses to
 * navigate into a subfolder before choosing it; a thin, path-aware sibling of `listSavedFiles` below. */
export async function listSaveDirectoryEntries(root: FileRoot, path: string) {
  return listRootDir(root, path)
}

export async function makeSaveSubfolder(root: FileRoot, path: string, name: string): Promise<void> {
  await mkdirRoot(root, joinRelative(path, name))
}

/** The files directly inside the save location — **files only, subdirectories ignored** entirely, asked
 * for directly ("show a list of existing files then, and ignore subdirectories") — for "Open from a saved
 * file…". Sorted by name, like every other plain folder listing in this app. */
export async function listSavedFiles(location: SaveLocation): Promise<string[]> {
  const entries = await listRootDir(location, location.path)
  return entries.filter((e) => !e.isDirectory).map((e) => e.name)
}

export async function readSavedFile(location: SaveLocation, name: string): Promise<string> {
  return readRootTextFile(location, joinRelative(location.path, name))
}

export async function writeSavedFile(location: SaveLocation, name: string, content: string): Promise<void> {
  await writeRootTextFile(location, joinRelative(location.path, name), content)
}

/** Renames a saved file inside the save location's folder — what renaming an already-saved tab does,
 * since a tab's name is its file's name. */
export async function renameSavedFile(location: SaveLocation, from: string, to: string): Promise<void> {
  await renameRootPath(location, joinRelative(location.path, from), joinRelative(location.path, to))
}

/** Deletes a file inside the folder — what deleting a template does (Manage templates…). */
export async function removeSavedFile(location: SaveLocation, name: string): Promise<void> {
  await removeRootPath(location, joinRelative(location.path, name), false)
}

export async function savedFileExists(location: SaveLocation, name: string): Promise<boolean> {
  return rootPathExists(location, joinRelative(location.path, name))
}

/** A tab's own name (already validated as a file name — see `sanitizeTabName`) becomes its saved file's
 * name, with `.js` appended unless it already ends with a recognizable JS extension — so a person who types
 * "my-script.js" doesn't end up with "my-script.js.js". */
export function fileNameForTabName(name: string): string {
  return /\.(js|mjs|cjs)$/i.test(name) ? name : `${name}.js`
}
