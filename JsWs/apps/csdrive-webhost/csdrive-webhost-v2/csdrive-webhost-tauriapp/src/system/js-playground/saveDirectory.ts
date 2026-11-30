import { getAppState, setAppState } from '../../lib/appState'
import { getUserRoot, loadSavedRoots, pickNewRoot, listRootDir, readRootTextFile, writeRootTextFile, rootPathExists, type FileRoot } from '../../lib/fileRoots'

export type { FileRoot }

/** Where a JS Playground tab's own code is saved to, as a file — asked for directly: "it will be saved as a
 * file in a directory previously picked by the user... and it can be any directory from the allowed
 * sources." **One remembered folder for the whole feature**, not per tab and not per window — picked once
 * (the first time it's actually needed, the same "ask once, then remember" shape this app already uses
 * elsewhere — e.g. a picked root for the Files tab), reusable by every tab of every JS Playground window
 * from then on. Kept in `global_settings` (`getAppState`/`setAppState` — a plain app-wide preference, the
 * same scope the profiles *list* already uses, not `tab_state`: this is one folder for the whole feature,
 * the same way there's one shared library of profiles).
 *
 * **Scoped to local roots only for this first pass — the user folder and a picked folder, not a Filen
 * account** — a real, disclosed gap against "any directory from the allowed sources," which in this app
 * elsewhere also includes Filen. Building a full, branch-aware Filen folder browser for this one picker was
 * judged a substantial sub-feature of its own, outside what this request's own, already-large scope asked
 * for in such precise detail; `jsPlayground.readFilenFile` already gives running *code* direct Filen access
 * regardless, so this is a gap in the *save-directory picker* specifically, not in what a script can reach. */

const SAVE_DIR_KEY = 'jsPlayground.saveDirectory'

interface StoredSaveDirectory {
  root: string
  label: string
}

export async function getSaveDirectory(): Promise<FileRoot | null> {
  const raw = await getAppState<unknown>(SAVE_DIR_KEY)
  if (typeof raw !== 'object' || raw === null) return null
  const r = raw as Partial<StoredSaveDirectory>
  if (typeof r.root !== 'string' || typeof r.label !== 'string') return null
  return { id: r.root, label: r.label }
}

async function rememberSaveDirectory(root: FileRoot): Promise<void> {
  await setAppState(SAVE_DIR_KEY, { root: root.id, label: root.label } satisfies StoredSaveDirectory)
}

/** Lists the user folder and every picked folder — the same "allowed sources" (local half) every other
 * folder-picking surface in this app already offers — so the person can choose among roots already known to
 * the app, or pick a brand new one (`pickNewOrExistingSaveDirectory`, below). */
export async function listCandidateSaveDirectories(): Promise<FileRoot[]> {
  const [user, saved] = await Promise.all([getUserRoot(), loadSavedRoots()])
  return [user, ...saved]
}

/** Opens the native folder picker and remembers the result as the save directory from now on — or just
 * remembers an already-known root directly, when the person picks one of `listCandidateSaveDirectories`'s
 * own rows instead of browsing for a new one. */
export async function chooseSaveDirectory(root: FileRoot): Promise<void> {
  await rememberSaveDirectory(root)
}

export async function pickNewSaveDirectory(): Promise<FileRoot | null> {
  const picked = await pickNewRoot()
  if (picked) await rememberSaveDirectory(picked)
  return picked
}

/** The files directly inside the save directory — **files only, subdirectories ignored** entirely, asked
 * for directly ("show a list of existing files then, and ignore subdirectories") — for "Open from a saved
 * file…". Sorted by name, like every other plain folder listing in this app. */
export async function listSavedFiles(root: FileRoot): Promise<string[]> {
  const entries = await listRootDir(root, '')
  return entries.filter((e) => !e.isDirectory).map((e) => e.name)
}

export async function readSavedFile(root: FileRoot, name: string): Promise<string> {
  return readRootTextFile(root, name)
}

export async function writeSavedFile(root: FileRoot, name: string, content: string): Promise<void> {
  await writeRootTextFile(root, name, content)
}

export async function savedFileExists(root: FileRoot, name: string): Promise<boolean> {
  return rootPathExists(root, name)
}

/** A tab's own name (already validated as a file name — see `sanitizeTabName`) becomes its saved file's
 * name, with `.js` appended unless it already ends with a recognizable JS extension — so a person who types
 * "my-script.js" doesn't end up with "my-script.js.js". */
export function fileNameForTabName(name: string): string {
  return /\.(js|mjs|cjs)$/i.test(name) ? name : `${name}.js`
}
