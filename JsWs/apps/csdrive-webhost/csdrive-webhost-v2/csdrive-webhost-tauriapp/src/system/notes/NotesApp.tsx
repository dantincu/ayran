import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { confirm } from '../../lib/dialogs'
import {
  ArrowLeft,
  ClipboardPaste,
  Cloud,
  CloudOff,
  Copy,
  Download,
  Eraser,
  FileArchive,
  Link2,
  Eye,
  File as FileIcon,
  Folders,
  FileCheck,
  FilePlus,
  Folder,
  FolderPlus,
  FolderSearch,
  GitBranch,
  GitBranchPlus,
  GitMerge,
  House,
  ImageDown,
  Info,
  LayoutGrid,
  List,
  Navigation,
  AppWindow,
  CheckSquare,
  ListChecks,
  Lock,
  Pencil,
  RefreshCw,
  RotateCcw,
  Save,
  Scissors,
  Search,
  Square,
  Trash2,
  Undo2,
  Unlock,
  Upload,
  X,
} from 'lucide-react'
import CodeEditor, { type CodeEditorHandle } from '../../components/CodeEditor'
import PathStyleModal from '../../components/PathStyleModal'
import DetailsModal, { type DetailField } from '../../components/DetailsModal'
import GoToPathModal from '../../components/GoToPathModal'
import IconButton from '../../components/IconButton'
import RowActions from '../../components/RowActions'
import Modal from '../../components/Modal'
import MediaViewer, { type MediaItem } from '../../components/MediaViewer'
import { type MenuItem } from '../../components/ContextMenu'
import Pagination from '../../components/Pagination'
import { isPdfFile, mediaKindOf } from '../../lib/media'
import { decodeText, isDefaultTextFile, MAX_EDIT_BYTES, notDefaultTextMessage } from '../../lib/textFiles'
import { readOsClipboardImage } from '../../lib/clipboard'
import ThumbnailGrid from './ThumbnailGrid'
import SearchPanel from './SearchPanel'
import { FileSearchResults } from './SearchResults'
import { DEFAULT_SORT, sortEntries, type FileHit, type SearchCriteria, type SortSpec } from './search'
import FolderPairModal from './FolderPairModal'
import NamePromptModal from './NamePromptModal'
import { selectBaseName } from './renaming'
import { useNotesSettings } from './settings'
import { exportPathToDevice, isMobile, pickDeviceFiles } from '../../lib/platform'
import { DEFAULT_PAGE_SIZE, getResourceTypePageSize, getNotebookPageSize, setNotebookPageSize, getPagePageSize, setPagePageSize, PAGE_IDS } from '../../lib/listPageSize'
import { joinRelative } from '../../lib/localFs'
import { formatBytesExact } from '../../lib/format'
import { pathForInput } from '../../lib/pathInput'
import { forgetRoot, getUserRoot, loadSavedRoots, pickNewRoot, type FileRoot } from '../../lib/fileRoots'
import { listFilenAccounts } from '../../lib/filen'
import {
  audioTranscodeBegin,
  audioTranscodeExport,
  audioTranscodeProgress,
  onShowTopBar,
  openExternalSite,
  openPdfViewerWindow,
  videoTranscodeBegin,
  videoTranscodeExport,
  videoTranscodeProgress,
} from '../../lib/secondaryWindows'
import { useScrollAutohide } from '../../lib/scrollAutohide'
import { useEditorHeaderActionsWrap, useEditorHeaderChord } from '../../lib/editorHeaderActions'
import { findMarkdown, readNote } from './noteModel'
import { isNoteQuery, resolveLinkedPath, type LinkHit } from '../../lib/textLinks'
import { getAppState, setAppState } from '../../lib/appState'
import { clearMediaProgress, mediaProgress, saveMediaProgress } from '../../lib/mediaProgress'
import { offsetOfPage, pageOfOffset } from '../../lib/pagedPosition'
import { kbdItem, useListKeyboard } from '../../lib/keyboard'
import {
  copyTree,
  filenBranchApi,
  filenCache,
  filenSource,
  FILEN_PREFIX,
  isSameOrWithin,
  LOCAL_PREFIX,
  localBranchApi,
  localSource,
  rootGuid,
  scopedSource,
  uniqueName,
  type BranchApi,
  type BranchChange,
  type BranchClearScope,
  type BranchInfo,
  type CacheInfo,
  type DirListing,
  type Entry,
  type FileSource,
  type FileVersion,
  type FilenAccountInfo,
  type VersionCheck,
} from './sources'
import { discardOwner, pushOwned } from './backStack'
import { isFolderTrusted, trustFolder } from './trustedFolders'
import { decodeLocation, reportLocation, subscribeNavigate, type Location, type Tab } from './tabs'
import UserActionButton from './UserActionButton'
import CacheMenu, { cacheMenuItems, type CacheTarget } from './CacheMenu'
import InsertPathModal from './InsertPathModal'
import { loadNotebooks, entryKey, type NotebookEntry } from './notebooks'
import { notebookContaining } from './userAction'
import { pathsForMode, readCustomTextLocations, type CustomTextLocation } from './customTextLocations'
import CreateImageFromClipboardModal from './CreateImageFromClipboardModal'
import InsertCustomTextModal from './InsertCustomTextModal'
import { absolutePathFrom, relativePathFrom } from '../../lib/relativePath'
import { draftsInTheWay, setWindowBranch, windowBranchOf, type UnsavedEdit } from './windowBranch'
import { listSecondaryWindows } from '../../lib/secondaryWindows'
import ContextMenu, { contextTrigger, type MenuItem as ContextMenuItem } from '../../components/ContextMenu'

/** What a right click (or a long press) on a root's pill offers: showing the ids it is known by. */
interface RootMenu {
  x: number
  y: number
  root: FileRoot | null
  account: FilenAccountInfo | null
}

const LAST_LOCATION_KEY = 'notes.lastLocation'
/** Unsaved text of files being edited, kept per tab so that it survives switching tabs and restarting the
 * app: tab guid → the draft. (Only while there is something unsaved; saved, discarded or closed, it goes.) */
const DRAFTS_KEY = 'notes.drafts'

interface Draft {
  sourceId: string
  branch: number | null
  path: string
  content: string
  version: FileVersion | null
}

/** A place without the file being edited or viewed: for a tab that names no place of its own, the last place is
 * only a fallback for where to be — not for what to be doing. */
const withoutEdit = (location: Location | null | undefined): Location | null => {
  if (!location) return null
  if (!location.edit && !location.viewing) return location
  return { sourceId: location.sourceId, branch: location.branch, path: location.path, ...(location.offset ? { offset: location.offset } : {}) }
}
const MAX_BRANCH_NAME_CHARS = 100

/** How long cached Filen data stays valid — `null` never expires it, which makes it available offline. */
const INTERVAL_CHOICES: { secs: number | null; label: string }[] = [
  { secs: null, label: 'Never (available offline)' },
  { secs: 60, label: '1 minute' },
  { secs: 300, label: '5 minutes' },
  { secs: 900, label: '15 minutes' },
  { secs: 3600, label: '1 hour' },
  { secs: 6 * 3600, label: '6 hours' },
  { secs: 24 * 3600, label: '1 day' },
  { secs: 7 * 24 * 3600, label: '7 days' },
]

function intervalLabel(secs: number | null): string {
  return INTERVAL_CHOICES.find((c) => c.secs === secs)?.label ?? `${secs} seconds`
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return `${value.toFixed(1)} ${units[unit]}`
}

const formatTime = (ms: number) => new Date(ms).toLocaleString()

/** What the details popup is about: an entry of the folder shown, or the folder itself — with what had to be asked for. */
interface DetailsOf {
  entry: Entry | null
  path: string
  isDirectory: boolean
  size: number | null
  mtimeMs: number | null
  id: string | null
}

interface Clipboard {
  source: FileSource
  mode: 'copy' | 'cut'
  path: string
  name: string
  isDirectory: boolean
}

interface Editing {
  /** Where the file is — kept, because switching tabs can change what the file manager shows. */
  source: FileSource
  path: string
  content: string
  dirty: boolean
  /** Filen: the version of the file that was opened (or saved last) — what is checked against Filen
   * before saving over it. `null` for a file that isn't one. */
  version: FileVersion | null
}

/** The folder a path is in (paths have no leading slash; the root is `''`). */
const parentPath = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')

/** What a scoped explorer reports of itself to `Scope.onPlaceChange` — the same three extras a plain `Location`
 * carries (`offset`/`edit`/`viewing`), minus `sourceId`/`branch`, which the scope already fixes. */
export interface ScopedPlace {
  /** Relative to `Scope.root`, the same shape `Scope.onOpenInFileManager` takes. */
  path: string
  /** Records skipped in the listing shown (see `lib/pagedPosition.ts`) — absent: the start. */
  offset?: number
  /** A file open in the editor, relative to `Scope.root`; absent: none. */
  edit?: string
  /** A picture, video or sound open in the media viewer, relative to `Scope.root`; absent: none. */
  viewing?: string
}

/** A file explorer that works inside one folder of a source and nowhere else (a note's files, see `NoteFilesPage`): what it shows
 * is that folder, its breadcrumbs start at `label`, Back leaves it, and each entry can be shown in the File Manager. */
export interface Scope {
  sourceId: string
  /** The folder, relative to the source's root. */
  root: string
  label: string
  onBack: () => void
  /** Shows `path` (relative to `root`) in the File Manager, at its place in the whole source. */
  onOpenInFileManager: (path: string) => void
  /** The scoped explorer's own current place — its path, how far into the listing it is, and whether a file
   * is open in its editor or its media viewer — asked for directly: "the note's file explorer's current
   * relative path should also be persisted," and later, once that shipped: "now that the current path is
   * persisted, so should the current page of the listing, and editing/viewing a media file." Called whenever
   * any of it changes, so the caller (`NoteFilesPage.tsx`) can report it as part of its own place — this
   * component's *own* "last location" persistence (`LAST_LOCATION_KEY`, `reportLocation`) is skipped entirely
   * for a scoped explorer (see `showLocation`'s own `!scope` guard), since that mechanism is the plain File
   * Manager's, keyed for browsing the whole source, not one note's own `01` folder. */
  onPlaceChange?: (place: ScopedPlace) => void
}

export default function NotesApp({
  tab: initialTab,
  initial,
  onHome,
  scope,
}: {
  tab: Tab | null
  initial: Location | null
  onHome: () => void
  scope?: Scope
}) {
  // The tab this page is showing: the one it registered as, then whichever the user switches to.
  const [tab, setTab] = useState<Tab | null>(initialTab)
  const [roots, setRoots] = useState<FileRoot[]>([])
  const [accounts, setAccounts] = useState<FilenAccountInfo[]>([])
  const [ready, setReady] = useState(false)

  const [sourceId, setSourceId] = useState(initial?.sourceId ?? `${LOCAL_PREFIX}user`)
  // (A window's tabs share the branch: a place's own `b` only counts in a scoped explorer — see `showLocation`.)
  const [branch, setBranch] = useState<number | null>(scope ? (initial?.branch ?? null) : null)
  const [path, setPath] = useState(initial?.path ?? '')

  const [listing, setListing] = useState<DirListing | null>(null)
  const [meta, setMeta] = useState<Record<string, { size: number | null; mtimeMs: number | null }>>({})
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  /** "Compress and save a copy…" in progress — `null` when nothing is. Closing its dialog only stops
   * *showing* it: the backend job isn't cancellable (same as the media viewer's own "Convert for compatible
   * playback"), so it keeps running and its result is still cached for next time — see `compressDismissed`
   * and `compressAndExport`'s own doc comment. */
  const [compressing, setCompressing] = useState<{ entry: Entry; percent: number; error: string | null } | null>(null)
  const compressDismissed = useRef(false)

  const [page, setPage] = useState(0)
  const [pageSize, setPageSizeState] = useState(DEFAULT_PAGE_SIZE)

  const [cacheInfo, setCacheInfo] = useState<CacheInfo | null>(null)
  const [branches, setBranches] = useState<BranchInfo[]>([])
  const [branchesLoaded, setBranchesLoaded] = useState(false)
  const [changes, setChanges] = useState<BranchChange[] | null>(null)

  const [editing, setEditing] = useState<Editing | null>(null)
  // The file a place says is being edited (path in the source), waiting for the source to be there to open it.
  const [editToRestore, setEditToRestore] = useState<string | null>(null)
  // The file a place says is being viewed (path in the source), waiting for its folder to load so the other
  // media of the same folder can be listed alongside it — the same idea as editToRestore.
  const [viewingToRestore, setViewingToRestore] = useState<string | null>(null)
  const editingRef = useRef<Editing | null>(null)
  editingRef.current = editing
  const editorRef = useRef<CodeEditorHandle>(null)
  const [inserting, setInserting] = useState(false)
  const [pathChoice, setPathChoice] = useState<{ relative: string; absolute: string; image: boolean } | null>(null)
  // The listed notebook the file being edited sits inside, if any (item 2 of the todo's notebook-scoped
  // three-dots menu) — resolved from the *real*, source-root-relative folder, which in a scoped explorer
  // (`NoteFilesPage`) means translating `editing.path` (relative to `scope.root`) back through it first;
  // `notebookContaining` otherwise only ever gets a scope-relative path to compare against a source-relative
  // one, which could never match.
  const [editorNotebook, setEditorNotebook] = useState<NotebookEntry | null>(null)
  const [creatingImage, setCreatingImage] = useState(false)
  const [insertingCustomText, setInsertingCustomText] = useState(false)
  const [customTextLocations, setCustomTextLocations] = useState<CustomTextLocation[] | null>(null)
  // The editor's own header doubles as an autohiding header (`useScrollAutohide` — see CLAUDE.md's "Top bar
  // autohide and nested scrollable content"), following the same "show it" trigger as Notes' own top bar.
  const [editorHeaderHidden, showEditorHeader, hideEditorHeader] = useScrollAutohide()
  useEditorHeaderChord(editorHeaderHidden, showEditorHeader, hideEditorHeader, () => editing !== null)
  const { headerRef: editorHeaderRef, leadingRef: editorHeaderLeadingRef, actionsRef: editorHeaderActionsRef, wrap: editorHeaderActionsWrap } = useEditorHeaderActionsWrap()
  useEffect(() => {
    const stop = onShowTopBar(showEditorHeader)
    return () => {
      stop.then((unlisten) => unlisten())
    }
  }, [showEditorHeader])
  const tabRef = useRef<Tab | null>(initialTab)
  tabRef.current = tab
  // Filen has another version of the file being saved than the one being edited: what it found, until
  // the person has chosen what to do.
  const [conflict, setConflict] = useState<VersionCheck | null>(null)
  // The item the arrow keys are on (an index into all the entries), and which item of a folder that was
  // opened or left with the keys to start from.
  const [kbdFocus, setKbdFocus] = useState(-1)
  const pendingFocusRef = useRef<string | 'first' | null>(null)
  const [details, setDetails] = useState<DetailsOf | null>(null)
  /** **Multiple entries selected at once** (CLAUDE.md's item 13), by name — scoped to the folder shown, the
   * same as `kbdFocus`: cleared the moment `sourceId`/`branch`/`path` changes (below), the same place that
   * already resets everything else that only makes sense for one particular folder's own listing. The
   * selection bar (count, "Select all", the bulk actions, "Clear the selection") appears the moment it holds
   * anything; a checkbox on each row follows the same "selecting && …" gate `NotePage.tsx`'s own selection
   * already uses, so the list stays uncluttered until the person has actually started selecting. */
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const selecting = selected.size > 0
  const toggleSelected = (name: string) =>
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })
  /** The branch-scope choice for a bulk "Clear the cache…" (`null` when none is open): the paths it is about,
   * and — only when the account actually has at least one branch, else the choice could never make a real
   * difference and asking would just be friction — the two real choices to offer (see `clearCacheWithBranchChoice`). */
  const [clearingCache, setClearingCache] = useState<{ paths: string[] } | null>(null)
  const [rootMenu, setRootMenu] = useState<RootMenu | null>(null)
  /** The ids of a root being shown (its guid comes from the backend). */
  const [rootIds, setRootIds] = useState<{ title: string; fields: DetailField[] } | null>(null)
  const [goingTo, setGoingTo] = useState(false)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  /** Which entry is being renamed *now* — read by the handlers that can fire twice for one rename (a step with the arrow keys, then the blur). */
  const renamingRef = useRef<string | null>(null)
  /** The dialog that adds a folders pair. */
  const [pairing, setPairing] = useState(false)
  /** "New folder…"/"New file…" — plain `window.prompt()` boxes until item 1 of the todo asked for the same
   * "Insert custom text" button they'd get as a modal field (a native prompt can't host one). */
  const [creatingFolder, setCreatingFolder] = useState(false)
  const [creatingFile, setCreatingFile] = useState(false)
  /** The media viewer, when it is open: the media of the folder, and which one is shown first. */
  const [viewer, setViewer] = useState<{ items: MediaItem[]; start: number } | null>(null)
  /** The search and sort panel: open or not, how the listing is sorted, and — while results show — what is searched for (from `searchRoot`). */
  const [searchOpen, setSearchOpen] = useState(false)
  const [sort, setSort] = useState<SortSpec>(DEFAULT_SORT)
  const [criteria, setCriteria] = useState<SearchCriteria | null>(null)
  const [searchRoot, setSearchRoot] = useState('')
  const { settings, change: changeSettings } = useNotesSettings()
  const [clipboard, setClipboard] = useState<Clipboard | null>(null)

  // ── Sources ──

  // Where the person last was (the fallback for a tab that names no place), and — for a switch of tab
  // that arrives before the sources are loaded — the tab to show once they are.
  const lastRef = useRef<Location | null>(null)
  // The position in the listing (records skipped, see lib/pagedPosition.ts) to go to once it has loaded;
  // until then the place isn't reported, or it would be reported at the start of the folder.
  const restoredOffsetRef = useRef<number | null>(null)
  const [restoringPage, setRestoringPage] = useState(false)
  const pageSizeRef = useRef(DEFAULT_PAGE_SIZE)
  // The notebook the folder shown is inside (its own `entryKey`), or `null` outside every notebook — read
  // synchronously by `setPageSize` below, which needs to know *at the moment of the change* which store to
  // write to; kept as a ref, not state, since nothing renders from it directly (the resolved `pageSize`
  // itself is what's shown). Never resolved for a scoped explorer (`scope`): the Note Files Explorer has no
  // notebook concept of its own to persist against (see `showLocation`'s identical `!scope` guard for branches).
  const notebookKeyRef = useRef<string | null>(null)
  // Which page this instance is — the File Manager or the Note Files Explorer — decides which page-level
  // slot `setPageSize` below writes to (see `lib/listPageSize.ts`'s own "per page/modal" section). Fixed for
  // the component's whole lifetime (it follows `scope`, a prop that never changes after mount in practice).
  const pageId = scope ? PAGE_IDS.noteFilesExplorer : PAGE_IDS.notesFileManager
  const loadedForRef = useRef<string | null>(null)
  const earlyNavigationRef = useRef<Tab | null>(null)
  const sourcesRef = useRef<{ roots: FileRoot[]; accounts: FilenAccountInfo[] } | null>(null)

  /** Shows `target` if its source still exists, otherwise the start of the user folder. The branch is **the window's**: a place
   * names one too (it was the tab's own), but every tab of a window works in the branch the window is in, and a new window starts on
   * the main view. */
  async function showLocation(target: Location | null, allRoots: FileRoot[], filen: FilenAccountInfo[]) {
    const exists = (id: string) =>
      allRoots.some((r) => `${LOCAL_PREFIX}${r.id}` === id) || filen.some((a) => `${FILEN_PREFIX}${a.userId}` === id)
    const windowBranch = target && exists(target.sourceId) && !scope ? await windowBranchOf(target.sourceId) : null
    restoredOffsetRef.current = null
    setRestoringPage(false)
    // The editor follows the place: a tab that was editing a file opens it again, any other closes it (what
    // was unsaved has been kept as a draft — see flushDraft). The media viewer follows the same way.
    setEditToRestore(target && exists(target.sourceId) ? (target.edit ?? null) : null)
    if (!target?.edit) setEditing(null)
    setViewingToRestore(target && exists(target.sourceId) ? (target.viewing ?? null) : null)
    if (!target?.viewing) setViewer(null)
    if (target && exists(target.sourceId)) {
      setSourceId(target.sourceId)
      setBranch(scope ? (target.branch ?? null) : windowBranch)
      setPath(target.path ?? '')
      // Where in the folder's listing it was, restored when the listing is there (see load).
      if (target.offset) {
        restoredOffsetRef.current = target.offset
        setRestoringPage(true)
      }
    } else {
      setSourceId(`${LOCAL_PREFIX}user`)
      setBranch(null)
      setPath('')
    }
  }

  useEffect(() => {
    ;(async () => {
      const [userRoot, saved, filen, savedPageSize, last] = await Promise.all([
        getUserRoot(),
        loadSavedRoots().catch(() => []),
        listFilenAccounts().catch(() => []),
        getResourceTypePageSize('files').catch(() => DEFAULT_PAGE_SIZE),
        initial ? Promise.resolve(null) : getAppState<Location>(LAST_LOCATION_KEY).catch(() => null),
      ])
      lastRef.current = last ?? null
      const allRoots = [userRoot, ...saved]
      setRoots(allRoots)
      setAccounts(filen)
      setPageSizeState(savedPageSize)

      // Where to start: the tab the user switched to while this was loading, else the tab's own place,
      // else where the person last was — if it still exists.
      const early = earlyNavigationRef.current
      earlyNavigationRef.current = null
      if (early) setTab(early)
      sourcesRef.current = { roots: allRoots, accounts: filen }
      await showLocation((early ? (decodeLocation(early.resourceId) ?? withoutEdit(last)) : (initial ?? withoutEdit(last))) ?? null, allRoots, filen)
      setReady(true)
    })()
  }, [])

  useEffect(() => {
    if (ready) sourcesRef.current = { roots, accounts }
  }, [ready, roots, accounts])

  // The user switched to another tab of this window: show its place, in place — no reload. This isn't a step
  // the person took *inside* the file manager, so it must not be recorded as one on the shared back stack
  // (see `backStack.ts` and the signature effect below) — `suppressBackPush` tells that effect to skip the
  // one push it would otherwise make for this change, without having to know anything about tab switches itself.
  const suppressBackPush = useRef(false)
  useEffect(
    () =>
      subscribeNavigate((next) => {
        if (scope) return // the page that owns the tab chooses what it shows
        const sources = sourcesRef.current
        if (!sources) {
          earlyNavigationRef.current = next
          return
        }
        flushDraft() // the tab being left keeps what it hadn't saved
        suppressBackPush.current = true
        setTab(next)
        void showLocation(decodeLocation(next.resourceId) ?? withoutEdit(lastRef.current), sources.roots, sources.accounts)
      }),
    [],
  )

  // Records how to undo the file manager's own navigation (switching root/branch, browsing folders, opening
  // or closing the editor or the media viewer) on the shared back stack (`backStack.ts`) `NotesTopBar`'s "Go
  // back" button pops — covering every one of the many ways this component can change what it shows (a
  // breadcrumb, a row click, a search result, "Go to a path…", the editor, the viewer) from one place, rather
  // than wrapping each call site that changes one of these individually. Keyed on `editing?.path`/whether the
  // viewer is open, not the objects themselves, so a keystroke in the editor (which replaces `editing` with a
  // new object on every change) is never mistaken for a navigation step.
  const prevBackSignature = useRef<string | null>(null)
  const prevBackState = useRef<{ sourceId: string; branch: number | null; path: string; editing: Editing | null; viewer: { items: MediaItem[]; start: number } | null } | null>(null)
  // Leaving this component (its own "Notes home" button, say) while some of its own navigation is still
  // un-popped must not leave those entries stranded, pointing at an instance that's about to be gone — see
  // `discardOwner`'s own doc comment. One fresh id per mount, tagging every entry this instance pushes.
  const backOwner = useRef(Symbol('notesApp')).current
  useEffect(() => () => discardOwner(backOwner), [])
  useEffect(() => {
    const signature = JSON.stringify([sourceId, branch, path, editing?.path ?? null, viewer !== null])
    if (prevBackSignature.current !== null) {
      if (suppressBackPush.current) {
        suppressBackPush.current = false
      } else if (signature !== prevBackSignature.current) {
        const captured = prevBackState.current!
        pushOwned(() => {
          setSourceId(captured.sourceId)
          setBranch(captured.branch)
          setPath(captured.path)
          setEditing(captured.editing)
          setViewer(captured.viewer)
        }, backOwner)
      }
    }
    prevBackSignature.current = signature
    prevBackState.current = { sourceId, branch, path, editing, viewer }
  }, [sourceId, branch, path, editing, viewer])

  const account = useMemo(() => accounts.find((a) => `${FILEN_PREFIX}${a.userId}` === sourceId) ?? null, [accounts, sourceId])
  const localRoot = useMemo(() => roots.find((r) => `${LOCAL_PREFIX}${r.id}` === sourceId) ?? null, [roots, sourceId])
  /** The branches of what is shown — of the Filen account, or of the folder of this device (a scoped explorer has none of its own). */
  const branchApi = useMemo<BranchApi | null>(
    () => (scope ? null : account ? filenBranchApi(account) : localRoot ? localBranchApi(localRoot) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [account, localRoot, !!scope],
  )
  const source = useMemo<FileSource | null>(() => {
    let base: FileSource | null
    if (account) base = filenSource(account, branch)
    else base = localRoot ? localSource(localRoot, branch) : null
    return base && scope ? scopedSource(base, scope.root, scope.label) : base
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account, branch, localRoot, sourceId, scope?.root, scope?.label])

  /** The same base `source` above, *without* the scope wrap — a notebook's own custom-text locations are
   * always relative to its real source root (`customTextLocations.ts`'s own doc comment: "inside the current
   * root"), never to a scoped explorer's own note-files folder, so resolving/reading them needs this one, not
   * the (possibly scoped) `source`. */
  const realSource = useMemo<FileSource | null>(() => {
    if (account) return filenSource(account, branch)
    if (localRoot) return localSource(localRoot, branch)
    return null
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account, branch, localRoot, sourceId])

  const currentBranch = branches.find((b) => b.index === branch) ?? null

  // ── Filen account settings and branches ──

  const reloadBranches = useCallback(async () => {
    if (!branchApi) return
    try {
      setBranches(await branchApi.list())
      setBranchesLoaded(true)
    } catch (e) {
      setError(String(e))
    }
  }, [branchApi])

  useEffect(() => {
    setCacheInfo(null)
    setBranches([])
    setBranchesLoaded(false)
    if (account) filenCache.account(account.userId).then(setCacheInfo, (e) => setError(String(e)))
    reloadBranches()
  }, [account, reloadBranches])

  // A branch that no longer exists (committed or discarded elsewhere) is left.
  useEffect(() => {
    if (branch !== null && branchApi && branchesLoaded && !branches.some((b) => b.index === branch)) {
      setBranch(null)
      setWindowBranch(sourceId, null).catch(() => {})
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branch, branches, branchesLoaded, branchApi])

  // ── Listing ──

  const latestRequest = useRef(0)
  /** What the listing is sorted by (read by `load`, which is not re-made for it: a change of key reloads below). */
  const sortKeyRef = useRef<string>('default')
  sortKeyRef.current = sort.key

  const load = useCallback(
    async (force: boolean) => {
      if (!source) return
      const requestId = ++latestRequest.current
      setLoading(true)
      setError(null)
      try {
        // A folder of this device lists names only; sorting by size or date needs them all, in one call for the folder.
        const detailed = ['size', 'modified', 'created'].includes(sortKeyRef.current) && source.listDetailed
        const result = await (detailed ? source.listDetailed!(path) : source.list(path, force))
        if (requestId !== latestRequest.current) return
        setListing(result)
        setMeta({})
        loadedForRef.current = `${source.viewKey}|${path}` // (an effect below then applies a restored position)
      } catch (e) {
        if (requestId !== latestRequest.current) return
        restoredOffsetRef.current = null
        setRestoringPage(false)
        setListing(null)
        setError(String(e))
      } finally {
        if (requestId === latestRequest.current) setLoading(false)
      }
    },
    [source, path],
  )

  useEffect(() => {
    if (ready) load(false)
  }, [ready, load])

  useEffect(() => {
    setPage(0)
    setCriteria(null) // the results belong to the folder that was searched
  }, [sourceId, branch, path])

  // Sorting by size or date reads them for the whole folder (a folder of this device lists names only): list again when that starts or stops.
  const needsDetails = ['size', 'modified', 'created'].includes(sort.key)
  const detailsWere = useRef(needsDetails)
  useEffect(() => {
    if (detailsWere.current === needsDetails) return
    detailsWere.current = needsDetails
    if (ready && source?.listDetailed) load(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsDetails])

  const sorted = useMemo(() => (listing ? (sort === DEFAULT_SORT || (sort.key === 'default' && !sort.descending && sort.foldersFirst) ? listing.entries : sortEntries(listing.entries, sort)) : []), [listing, sort])
  const entries = sorted
  const pageCount = Math.max(1, Math.ceil(entries.length / pageSize))
  const currentPage = Math.min(page, pageCount - 1)
  const pagedEntries = entries.slice(currentPage * pageSize, (currentPage + 1) * pageSize)
  pageSizeRef.current = pageSize

  // Tell the window manager (and the address, and next start) where we are — including how far into the
  // folder's listing, as the number of records skipped so it means the same under any page size.
  useEffect(() => {
    if (!ready || !source || restoringPage || scope) return // a scoped explorer is not a place of the file manager
    const location: Location = {
      sourceId,
      branch,
      path,
      ...(currentPage > 0 ? { offset: offsetOfPage(currentPage, pageSize) } : {}),
      ...(editing ? { edit: editing.path } : {}),
      // The viewer's own item at the moment it was opened — not wherever its own arrows have since taken the
      // person, which it doesn't report back; reopening the tab returns to that file, not necessarily where
      // viewing had moved on to.
      ...(viewer ? { viewing: joinRelative(path, viewer.items[viewer.start].name) } : {}),
    }
    lastRef.current = location
    setAppState(LAST_LOCATION_KEY, location).catch(() => {})
    if (tab) reportLocation(tab, location, source.label, currentBranch?.name ?? null, !!editing?.dirty)
  }, [ready, source, sourceId, branch, path, currentPage, pageSize, restoringPage, tab, currentBranch, editing?.path, editing?.dirty, viewer])

  // ── Editing that outlives the editor: the place names the file, a draft keeps the unsaved text ──

  const draftKey = () => tabRef.current?.tabGuid ?? 'window'

  async function readDrafts(): Promise<Record<string, Draft>> {
    return (await getAppState<Record<string, Draft>>(DRAFTS_KEY).catch(() => undefined)) ?? {}
  }

  async function writeDraft(key: string, draft: Draft | null) {
    const drafts = await readDrafts()
    if (draft) drafts[key] = draft
    else delete drafts[key]
    await setAppState(DRAFTS_KEY, drafts).catch(() => {})
  }

  /** Keeps the editor's unsaved text as this tab's draft (right away, e.g. before another tab is shown). */
  function flushDraft() {
    const now = editingRef.current
    if (now?.dirty) writeDraft(draftKey(), { sourceId: now.source.id, branch: now.source.branch ?? null, path: now.path, content: now.content, version: now.version })
  }

  // While there are unsaved changes, the draft follows them (a moment after the last key).
  useEffect(() => {
    if (!editing?.dirty) return
    const timer = window.setTimeout(flushDraft, 500)
    return () => window.clearTimeout(timer)
  }, [editing?.content, editing?.dirty, editing?.path])

  // A place that says a file is being edited: open it in the editor, with the tab's draft if it has one for it.
  useEffect(() => {
    if (!ready || !source || editToRestore === null) return
    const wanted = editToRestore
    setEditToRestore(null)
    ;(async () => {
      try {
        const [bytes, drafts] = await Promise.all([source.read(wanted), readDrafts()])
        const saved = decodeText(bytes)
        if (saved === null) throw new Error(`"${wanted}" isn't a text file this small any more.`)
        const version = (await source.version?.(wanted).catch(() => null)) ?? null
        const draft = drafts[draftKey()]
        // The draft comes back whichever branch it was started in — the window may have moved to a branch since (from the main
        // view to a new one, which is allowed); it is saved wherever the window is now.
        const mine = draft && draft.sourceId === source.id && draft.path === wanted
        if (mine && (draft.branch ?? null) !== (source.branch ?? null)) {
          setNotice(`Your unsaved changes were made ${draft.branch === null ? 'on the main view' : 'in another branch'}; saving now puts them in ${source.branch === null || source.branch === undefined ? 'the main view' : 'this window\'s branch'}.`)
        }
        setEditing({
          source,
          path: wanted,
          content: mine ? draft.content : saved,
          dirty: !!mine && draft.content !== saved,
          version: mine ? (draft.version ?? version) : version,
        })
      } catch (e) {
        setError(String(e))
      }
    })()
  }, [ready, source, editToRestore])

  // A place that says a picture, video or sound is being viewed: open it in the viewer, listed alongside the
  // rest of its folder's media — the same list `viewMedia` itself builds, since a restored place's `path` is
  // always that file's own folder (`viewMedia` is never called with a different one).
  useEffect(() => {
    if (!ready || !source?.fileRef || viewingToRestore === null) return
    const wanted = viewingToRestore
    setViewingToRestore(null)
    const name = wanted.includes('/') ? wanted.slice(wanted.lastIndexOf('/') + 1) : wanted
    const folder = parentPath(wanted)
    ;(async () => {
      try {
        const listed = folder === path ? entries : (await source.list(folder)).entries
        const items: MediaItem[] = listed.flatMap((e) => {
          const kind = e.isDirectory ? null : mediaKindOf(e.name)
          return kind && source.fileRef ? [{ name: e.name, kind, file: source.fileRef(joinRelative(folder, e.name)), size: e.size ?? meta[e.name]?.size ?? null }] : []
        })
        const start = items.findIndex((item) => item.name === name)
        if (start >= 0) setViewer({ items, start })
      } catch (e) {
        setError(String(e))
      }
    })()
  }, [ready, source, viewingToRestore])

  // A position restored for the place shown (a tab switched to, or the start): go to the page that holds
  // the record it was at, as soon as the listing of that very place is in.
  useEffect(() => {
    if (!restoringPage || restoredOffsetRef.current === null || !listing || !source) return
    if (loadedForRef.current !== `${source.viewKey}|${path}`) return // that is another folder's listing
    setPage(pageOfOffset(restoredOffsetRef.current, pageSizeRef.current))
    restoredOffsetRef.current = null
    setRestoringPage(false)
  }, [restoringPage, listing, source, path])

  // Sizes and dates of a local folder aren't in its listing: fetch them for the page shown only.
  useEffect(() => {
    if (!source?.stat || !listing) return
    const stat = source.stat
    let cancelled = false
    for (const entry of pagedEntries) {
      if (entry.size !== null || entry.mtimeMs !== null || meta[entry.name]) continue
      stat(joinRelative(path, entry.name)).then(
        (info) => !cancelled && setMeta((prev) => ({ ...prev, [entry.name]: info })),
        () => {},
      )
    }
    return () => {
      cancelled = true
    }
  }, [source, listing, currentPage, pageSize])

  // The folder shown's own notebook, if any (asked for directly: "when in the scope of a notebook, persist
  // the page size separately for each notebook" — this app-wide setting shouldn't have to fight whatever a
  // notebook kept this way was last set to just because another listing elsewhere changed it). Resolved
  // whenever the folder changes, not once at mount, since moving between folders can move into, out of or
  // between notebooks; `pageSize` itself is re-resolved in the same pass, falling to **this page's own**
  // level (`pageId`, above — "preserve the page size on per location... [meaning] pages/modals in our app")
  // before the plain resource-type one, so a notebook with no size of its own still prefers whichever default
  // this exact page (File Manager vs. Note Files Explorer) was last left at. **Skipped for a scoped
  // explorer** (`scope`): the Note Files Explorer has no notebook concept of its own to persist against
  // (`showLocation`'s identical `!scope` guard for branches) — it goes straight to its own page-level value.
  useEffect(() => {
    const pageLevel = () => getPagePageSize(pageId, () => getResourceTypePageSize('files'))
    if (scope) {
      notebookKeyRef.current = null
      pageLevel().then(setPageSizeState).catch(() => {})
      return
    }
    let cancelled = false
    ;(async () => {
      const notebook = notebookContaining(await loadNotebooks().catch(() => []), sourceId, path)
      const key = notebook ? entryKey(notebook) : null
      if (cancelled) return
      notebookKeyRef.current = key
      setPageSizeState(key ? await getNotebookPageSize(key, 'files', pageLevel) : await pageLevel())
    })()
    return () => {
      cancelled = true
    }
    // Depends on whether `scope` is present, never the object itself — this effect's own body only ever asks
    // `if (scope)`, and `NoteFilesPage.tsx` hands this component a brand-new `scope` object literal on every
    // one of *its own* renders (see the matching fix, and its full reasoning, on the `onPlaceChange` effect
    // further down this file): depending on `scope` directly re-ran this effect's real backend calls
    // (`getPagePageSize`/`loadNotebooks`/`getNotebookPageSize`) on every single render a scoped explorer ever
    // caused, not only when whether it's scoped actually changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!scope, sourceId, path, pageId])

  function setPageSize(size: number) {
    setPageSizeState(size)
    const key = notebookKeyRef.current
    if (key) setNotebookPageSize(key, 'files', size).catch(() => {})
    else setPagePageSize(pageId, size).catch(() => {})
    setPage(0)
  }

  // ── Actions ──

  /** Runs a change, then shows the folder as it is now (and the branch's change count). Resolves
   * to whether the change worked. */
  async function act(work: () => Promise<void>): Promise<boolean> {
    setError(null)
    setNotice(null)
    let ok = true
    try {
      await work()
    } catch (e) {
      setError(String(e))
      ok = false
    }
    await load(false)
    if (account) await reloadBranches()
    return ok
  }

  // (The clipboard deliberately survives switching sources: copying between them is the point.)
  async function selectSource(id: string) {
    const windowBranch = scope ? null : await windowBranchOf(id)
    setSourceId(id)
    setBranch(windowBranch)
    setPath('')
  }

  /** What other tabs of this window have not saved and that a change of the window's branch to `toBranch` would strand. */
  async function otherTabsEditsInTheWay(toBranch: number | null): Promise<UnsavedEdit[]> {
    const mine = tabRef.current?.tabGuid
    if (!mine || !branchApi) return []
    const windows = await listSecondaryWindows('system').catch(() => [])
    const here = windows.find((w) => w.tabGroups.some((g) => g.tabs.some((t) => t.guid === mine)))
    if (!here) return []
    const others = new Set(here.tabGroups.flatMap((g) => g.tabs.map((t) => t.guid)).filter((guid) => guid !== mine))
    const drafts = await readDrafts()
    const edits: UnsavedEdit[] = Object.entries(drafts)
      .filter(([tab, d]) => others.has(tab) && d.sourceId === sourceId)
      .map(([, d]) => ({ path: d.path, branch: d.branch ?? null }))
    return draftsInTheWay(edits, toBranch, async (b) => new Set((await branchApi.changes(b)).filter((c) => c.kind === 'put' || c.kind === 'delete').map((c) => c.path)))
  }

  /** Whether the window may leave its branch for `toBranch` now (says why not when it may not). */
  async function changeBranchAllowed(toBranch: number | null): Promise<boolean> {
    const stuck = await otherTabsEditsInTheWay(toBranch)
    if (stuck.length === 0) return true
    const files = stuck.slice(0, 5).map((e) => `/${e.path}`).join(', ')
    setError(`Another tab of this window has unsaved changes to ${files}, which ${stuck.length === 1 ? 'is' : 'are'} not the same in the branch you are going to. Save or discard them in that tab first.`)
    return false
  }

  /** Puts this **window** in another branch (or, with `null`, on the main view): every tab of it follows, no other window does.
   * Refused when another tab of the window holds unsaved edits to a file that isn't the same in the two views — unless the window
   * goes from the main view to a branch that has just been made (`fresh`): that branch starts as the main view, so what the other
   * tab has open carries on into it. */
  async function changeBranch(next: number | null, fresh = false): Promise<boolean> {
    if (!(fresh && branch === null)) {
      if (!(await changeBranchAllowed(next))) return false
    }
    setBranch(next)
    setWindowBranch(sourceId, next).catch(() => {})
    return true
  }

  async function addFolder() {
    try {
      const root = await pickNewRoot()
      if (!root) return
      setRoots((prev) => (prev.some((r) => r.id === root.id) ? prev : [...prev, root]))
      selectSource(`${LOCAL_PREFIX}${root.id}`)
    } catch (e) {
      setError(String(e))
    }
  }

  async function removeFolder(root: FileRoot) {
    try {
      await forgetRoot(root)
    } catch (e) {
      setError(String(e))
      return
    }
    setRoots((prev) => prev.filter((r) => r.id !== root.id))
    if (sourceId === `${LOCAL_PREFIX}${root.id}`) selectSource(`${LOCAL_PREFIX}user`)
  }

  /** Opens the picture, video or sound in the viewer, with the folder's other media a step away. */
  async function viewMedia(entry: Entry, folder: string = path) {
    if (!source?.fileRef) return
    try {
      const listed = folder === path ? entries : (await source.list(folder)).entries
      const items: MediaItem[] = listed.flatMap((e) => {
        const kind = e.isDirectory ? null : mediaKindOf(e.name)
        return kind && source.fileRef ? [{ name: e.name, kind, file: source.fileRef(joinRelative(folder, e.name)), size: e.size ?? meta[e.name]?.size ?? null }] : []
      })
      const start = items.findIndex((item) => item.name === entry.name)
      if (start >= 0) setViewer({ items, start })
    } catch (e) {
      setError(String(e))
    }
  }

  /** Opens the file in a window of the pdf-viewer system app (`openPdfViewerWindow`) — the same command and
   * window the admin-app's Files tab uses, reached here through whichever source the file is in (the user
   * folder, a picked folder, or a Filen account/branch; `source.fileRef` already names it correctly for any
   * of them — see "No real paths for web apps" in CLAUDE.md, nothing here ever sees a real path). */
  async function viewPdf(entry: Entry, folder: string = path) {
    if (!source?.fileRef) return
    try {
      await openPdfViewerWindow(source.fileRef(joinRelative(folder, entry.name)))
    } catch (e) {
      setError(String(e))
    }
  }

  async function openEntry(entry: Entry, folder: string = path, asText = false) {
    if (!source) return
    const rel = joinRelative(folder, entry.name)
    if (entry.isDirectory) {
      setPath(rel)
      return
    }
    if (!asText && isPdfFile(entry.name) && source.fileRef) return viewPdf(entry, folder)
    if (!asText && mediaKindOf(entry.name) && source.fileRef) return viewMedia(entry, folder)
    // The default click opens only a recognized text file — for anything else, "Edit as text" (above) is how
    // it's opened on purpose; a plain click says why rather than silently trying to decode arbitrary bytes.
    if (!asText && !isDefaultTextFile(entry.name)) {
      setError(notDefaultTextMessage(entry.name))
      return
    }
    setError(null)
    const size = entry.size ?? meta[entry.name]?.size ?? (await source.stat?.(rel).catch(() => null))?.size ?? null
    if (size !== null && size > MAX_EDIT_BYTES) {
      setError(`"${entry.name}" is too big to edit here (${formatBytes(size)}) — export it instead.`)
      return
    }
    setLoading(true)
    try {
      const text = decodeText(await source.read(rel))
      if (text === null) {
        setError(`"${entry.name}" isn't a text file this small — export it instead.`)
      } else {
        // Right after the read, so it is the version of what was read that is remembered.
        const version = (await source.version?.(rel).catch(() => null)) ?? null
        setEditing({ source, path: rel, content: text, dirty: false, version })
      }
    } catch (e) {
      setError(String(e))
    } finally {
      setLoading(false)
      // Opening a Filen file caches it: show that.
      if (account) load(false)
    }
  }

  /** Saves the file being edited. A Filen file is first checked against Filen itself: if it isn't the
   * version that was being worked on any more, nothing is written and the person is asked (see
   * `conflict`). `overwrite` is the answer "overwrite it": the check is skipped, and in a branch the
   * change is then based on Filen's version, so the commit doesn't warn about it again. */
  async function save(overwrite = false) {
    if (!editing) return
    const { source: editedSource, path: filePath, content, version } = editing
    setError(null)
    setNotice(null)
    try {
      if (!overwrite && editedSource.checkVersion && version) {
        let check: VersionCheck | null = null
        try {
          check = await editedSource.checkVersion(filePath, version)
        } catch (e) {
          // In a branch the save stays on this device and the commit checks again; the account itself
          // can't be written to offline anyway, so the person is told.
          if (editedSource.branch === null) throw e
        }
        if (check && !check.upToDate) {
          setConflict(check)
          return
        }
      }
      await editedSource.write(filePath, new TextEncoder().encode(content))
      editedSource.notifySaved?.(filePath).catch(() => {}) // windows that show the file as a web app reload
      if (overwrite) await editedSource.rebase?.(filePath)
      const saved = (await editedSource.version?.(filePath).catch(() => null)) ?? null
      setEditing((e) => (e && e.path === filePath ? { ...e, dirty: false, version: saved ?? e.version } : e))
      writeDraft(draftKey(), null)
      await load(false)
      if (account) await reloadBranches()
    } catch (e) {
      setError(String(e))
    }
  }

  // Ctrl+S saves the open editor — asked for directly, item 3 of the todo: "we only have it for the note
  // editor." The same plain `window`-level listener `NoteEditPage.tsx`'s own Ctrl+S already uses.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 's' && editing) {
        e.preventDefault()
        if (editing.dirty) void save()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing])

  /** "Discard unsaved changes" — a direct toolbar button, asked for separately from "Discard changes" above
   * (CLAUDE.md's "Typing after a fast scroll, and a blank editor after one": the person asked for a way to
   * discard persisted drafts, having just been testing the large-file editor). Unlike the conflict dialog's own
   * "Discard changes" (one of three choices there, the choice itself already serving as confirmation), this one
   * is reachable at any moment the editor has unsaved changes, so it asks first — the same destructive-action
   * confirmation every other direct "lose your edits" button in this app already gets (closing the editor with
   * unsaved changes, below, is the existing precedent). Once confirmed it's exactly `discardEdits()` — the same
   * re-read-from-source, draft-clearing logic, not a second implementation that could drift from it. */
  async function discardUnsavedChanges() {
    if (!editing?.dirty) return
    if (!(await confirm('Discard your unsaved changes? This cannot be undone.'))) return
    await discardEdits()
  }

  /** "Discard changes": the edits are dropped and the file is read again — Filen's version, or in a
   * branch that already holds the file, the branch's. */
  async function discardEdits() {
    if (!editing) return
    const { source: editedSource, path: filePath } = editing
    setConflict(null)
    try {
      await editedSource.list(parentPath(filePath), true) // Filen's own idea of the folder, so a newer file replaces the cached one
      const text = decodeText(await editedSource.read(filePath))
      if (text === null) throw new Error(`"${filePath}" isn't a text file this small any more — export it instead.`)
      const fresh = (await editedSource.version?.(filePath).catch(() => null)) ?? null
      setEditing((e) => (e && e.path === filePath ? { ...e, content: text, dirty: false, version: fresh ?? e.version } : e))
      writeDraft(draftKey(), null)
      setNotice('Your changes were discarded; this is the file as it is now.')
    } catch (e) {
      setEditing(null) // it is gone (or isn't text now): there is nothing to go on editing
      setError(String(e))
    }
    await load(false)
  }

  /** "New branch…" from the editor: makes a branch and carries on in it — an unchanged file is checked
   * out there, an edited one is saved into it with the next Save. */
  async function newBranchFromEditor() {
    if (!editing) return
    const editedBranches = editing.source.branches
    if (!editedBranches) return
    const name = window.prompt(`Name of the new branch (up to ${MAX_BRANCH_NAME_CHARS} characters):`)?.trim()
    if (!name) return
    if ([...name].length > MAX_BRANCH_NAME_CHARS) return setError(`A branch name has at most ${MAX_BRANCH_NAME_CHARS} characters.`)
    setError(null)
    try {
      const created = await editedBranches.create(name)
      const inBranch = editedBranches.source(created.index)
      // (The file the editor shows came from the account or folder itself, so that is what is checked out — a file open
      // from another branch isn't its.)
      if (!editing.dirty && !editing.source.branch) await inBranch.checkout?.(editing.path)
      setEditing((e) => (e ? { ...e, source: inBranch } : e))
      if (editedBranches.id === branchApi?.id) {
        await reloadBranches()
        await changeBranch(created.index, true)
      }
      setNotice(`Working in the new branch "${name}".`)
    } catch (e) {
      setError(String(e))
    }
  }

  async function closeEditor() {
    if (editing?.dirty && !(await confirm('Close without saving your changes?'))) return
    writeDraft(draftKey(), null)
    setEditing(null)
  }

  // Which listed notebook (if any) the file now being edited sits inside — gates the notebook-only three-dots
  // menu (`notebookMenu`, below). Resolved from the *real* folder: in a scoped explorer `editing.path` is
  // relative to `scope.root`, so it's joined back onto it first — `notebookContaining` otherwise compares a
  // scope-relative path against `notebook.folder`'s source-relative one, which could never match.
  useEffect(() => {
    if (!editing) {
      setEditorNotebook(null)
      return
    }
    let cancelled = false
    const ownFolder = parentPath(editing.path)
    const realFolder = scope ? joinRelative(scope.root, ownFolder) : ownFolder
    loadNotebooks().then(
      (list) => !cancelled && setEditorNotebook(notebookContaining(list, sourceId, realFolder)),
      () => !cancelled && setEditorNotebook(null),
    )
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing?.path, scope, sourceId])

  /** "Insert a path…" picked one: the relative form (from the edited file's own folder) and the absolute one —
   * from the notebook's root when this folder is inside one, the source root otherwise (`lib/relativePath.ts`). */
  function pathPicked(target: string) {
    if (!editing) return
    setInserting(false)
    setPathChoice({ relative: relativePathFrom(parentPath(editing.path), target), absolute: absolutePathFrom(target, editorNotebook?.folder ?? null), image: false })
  }

  /** The notebook-scoped three-dots menu's own "Create image from the clipboard" (item 2 of the todo): the
   * new file's own path is offered the same relative/absolute choice as "Insert a path…" above, wrapped as a
   * markdown image (`![](...)`) once a style is chosen. */
  function imageCreatedInEditor(target: string) {
    setCreatingImage(false)
    if (!editing) return
    setPathChoice({ relative: relativePathFrom(parentPath(editing.path), target), absolute: absolutePathFrom(target, editorNotebook?.folder ?? null), image: true })
  }

  /** The notebook-scoped three-dots menu's own "Insert custom text at the caret": the notebook's own
   * configured locations are read fresh every time against the *real*, unscoped source (`realSource`) —
   * they're relative to the notebook's own source root, never to a scoped explorer's own note-files folder. */
  function insertCustomTextInEditor() {
    if (!editorNotebook) return
    setCustomTextLocations(null)
    setInsertingCustomText(true)
    if (realSource) readCustomTextLocations(realSource, editorNotebook).then(setCustomTextLocations, () => setCustomTextLocations([]))
  }

  function invalidNameMessage(name: string): string | null {
    return !name || name === '.' || name === '..' || /[/\\]/.test(name) ? 'That is not a valid file name.' : null
  }

  function nameOk(name: string): boolean {
    const problem = invalidNameMessage(name)
    if (problem) {
      setError(problem)
      return false
    }
    return true
  }

  /** Both the validity check and "already exists here" — what `NamePromptModal`'s own `validate` needs for
   * folder/file creation, which (unlike `pasteClipboardImage`'s own overwrite-with-confirmation flow, still
   * on `nameOk` alone) has always refused a taken name outright, never offered to replace it. */
  function nameProblem(name: string): string | null {
    return invalidNameMessage(name) ?? (entries.some((e) => e.name === name) ? `"${name}" already exists.` : null)
  }

  function createFolder() {
    if (source) setCreatingFolder(true)
  }

  async function submitNewFolder(name: string) {
    if (!source) return
    const problem = nameProblem(name)
    if (problem) throw new Error(problem)
    await act(() => source.mkdir(joinRelative(path, name)))
    setCreatingFolder(false)
  }

  function createFile() {
    if (source) setCreatingFile(true)
  }

  async function submitNewFile(name: string) {
    if (!source) return
    const problem = nameProblem(name)
    if (problem) throw new Error(problem)
    const rel = joinRelative(path, name)
    if (await act(() => source.write(rel, new Uint8Array()))) {
      const version = (await source.version?.(rel).catch(() => null)) ?? null
      setEditing({ source, path: rel, content: '', dirty: false, version })
    }
    setCreatingFile(false)
  }

  /** Asks before a destructive change (deleting an entry, overwriting one on upload) in `folder` — unless
   * that folder (or an ancestor of it) was already trusted this session, in which case it proceeds without
   * asking at all. The *first* such question in a folder offers trust for the whole folder (and everything
   * under it) instead of just the one action; declining falls back to the plain, single-action question —
   * so trusting a folder is always something the person opts into, never assumed. */
  async function confirmDestructive(folder: string, question: string): Promise<boolean> {
    if (isFolderTrusted(sourceId, branch, folder)) return true
    const grant = await confirm(
      `Allow changes (delete, overwrite) under "${folder || '/'}" — and everything under it — without asking again, for the rest of this session?\n\nCancel to be asked about just this one action instead.`,
    )
    if (grant) {
      trustFolder(sourceId, branch, folder)
      return true
    }
    return confirm(question)
  }

  async function uploadFiles() {
    if (!source) return
    try {
      // The files are handed over unread: a big one is read and sent on piece by piece.
      for (const file of await pickDeviceFiles()) {
        if (entries.some((e) => e.name === file.name) && !(await confirmDestructive(path, `Replace "${file.name}"?`))) continue
        await act(async () => {
          const target = joinRelative(path, file.name)
          if (source.writeFromFile) await source.writeFromFile(target, file)
          else await source.write(target, new Uint8Array(await file.arrayBuffer()))
        })
      }
    } catch (e) {
      setError(String(e))
    }
  }

  /** Saves the image on the OS clipboard — a screenshot just taken, a picture copied from elsewhere — as a new
   * file here, the way most image-editing programs' own "paste as file" does. Reported as wanted for exactly
   * that: pasting a screenshot straight into a notebook or the file manager without saving it to disk by hand
   * first. Not available on Android — the WebView there refuses to read the OS clipboard at all (`clipboard.ts`) —
   * so the error there is shown as-is rather than pretended away. */
  async function pasteClipboardImage() {
    if (!source) return
    setError(null)
    try {
      const image = await readOsClipboardImage()
      if (!image) return setError('There is no image on the clipboard.')
      const name = window.prompt('Save the clipboard image as:', `clipboard-${Date.now()}.${image.ext}`)?.trim()
      if (!name || !nameOk(name)) return
      if (entries.some((e) => e.name === name) && !(await confirmDestructive(path, `Replace "${name}"?`))) return
      const file = new File([image.blob], name, { type: image.blob.type })
      await act(async () => {
        const target = joinRelative(path, name)
        if (source.writeFromFile) await source.writeFromFile(target, file)
        else await source.write(target, new Uint8Array(await file.arrayBuffer()))
      })
    } catch (e) {
      setError(String(e))
    }
  }

  async function exportEntry(entry: Entry) {
    if (!source) return
    try {
      const saved = await exportPathToDevice(entry.name, (token) => source.exportFile(joinRelative(path, entry.name), entry.name, token))
      if (saved && isMobile) setNotice(`Saved to ${saved}`)
      if (account) load(false)
    } catch (e) {
      setError(String(e))
    }
  }

  /** A local video file only (`videoTranscodeBegin`'s own limit: Windows desktop, and "a Filen file isn't
   * a real local path until the cache has it" — the same restriction the media viewer's own "Convert for
   * compatible playback" already has) — `(root, path)` built the identical way `MediaViewer.tsx`'s own
   * `transcodeRoot` does, from the entry's `FileRef`. */
  function localVideoRoot(entry: Entry): { root: string; path: string } | null {
    const ref = source?.fileRef?.(joinRelative(path, entry.name))
    if (!ref) return null
    if (ref.storage === 'UserFolder') return { root: 'user', path: ref.path }
    if (ref.storage === 'DeviceFolder' && ref.root) return { root: ref.root, path: ref.path }
    return null
  }

  /** A local audio file only, and not one that's already MP3 (compressing MP3 to MP3 has nothing to gain —
   * CLAUDE.md's audio-compression ask was specifically about a *lossless or otherwise large* source) —
   * `audioTranscodeBegin`'s own limit (Windows desktop, local roots only) mirrors `localVideoRoot`'s. */
  function localAudioRoot(entry: Entry): { root: string; path: string } | null {
    if (entry.name.toLowerCase().endsWith('.mp3')) return null
    const ref = source?.fileRef?.(joinRelative(path, entry.name))
    if (!ref) return null
    if (ref.storage === 'UserFolder') return { root: 'user', path: ref.path }
    if (ref.storage === 'DeviceFolder' && ref.root) return { root: ref.root, path: ref.path }
    return null
  }

  /** "Compress and save a copy…" (CLAUDE.md's "item 9": a raw phone-camera or screen-recording file; the
   * audio counterpart — "convert lossless (or other large) audio files… to mp3" — reuses this exact
   * function, dispatching to `audioTranscode*` instead of `videoTranscode*` by the entry's own media kind,
   * since the flow — begin, poll, export — is otherwise identical) — the exact same conversion/bitrate
   * `videoTranscodeBegin`/`audioTranscodeBegin` already does for its own kind (the person's own choice, over
   * a second, separately tuned target), with an export step once it's done instead of caching it purely for
   * the media viewer. Compresses *before* asking where to save, not after: the result is cached regardless
   * (useful again later, or for in-app playback), so there's nothing wasted by not knowing the destination
   * up front, and the person isn't left staring at a native "save as" dialog for however long the conversion
   * actually takes.
   *
   * **Dismissing the progress dialog only stops *showing* it, not the job itself** (the backend job isn't
   * cancellable, same as the media viewer's own "Convert for compatible playback") — `compressDismissed`
   * tracks that separately from `compressing`'s own `null`-ness so a later poll tick doesn't silently pop
   * the dialog back open the instant it has new progress to report; the save-location dialog still opens
   * once the job finishes either way, since getting a saved copy is the whole point of having asked. */
  async function compressAndExport(entry: Entry) {
    const audio = mediaKindOf(entry.name) === 'audio'
    const target = audio ? localAudioRoot(entry) : localVideoRoot(entry)
    if (!target) return
    const begin = audio ? audioTranscodeBegin : videoTranscodeBegin
    const poll = audio ? audioTranscodeProgress : videoTranscodeProgress
    const doExport = audio ? audioTranscodeExport : videoTranscodeExport
    compressDismissed.current = false
    setCompressing({ entry, percent: 0, error: null })
    try {
      const jobId = await begin(target.root, target.path)
      for (;;) {
        const status = await poll(jobId)
        if (status.error) {
          if (compressDismissed.current) setError(status.error)
          else setCompressing({ entry, percent: status.percent, error: status.error })
          return
        }
        if (!compressDismissed.current) setCompressing({ entry, percent: status.percent, error: null })
        if (status.done) break
        await new Promise((r) => setTimeout(r, 500))
      }
    } catch (e) {
      if (compressDismissed.current) setError(String(e))
      else setCompressing({ entry, percent: 0, error: String(e) })
      return
    }
    setCompressing(null)
    try {
      const saved = await exportPathToDevice(entry.name, (token) => doExport(target.root, target.path, entry.name, token))
      if (saved && isMobile) setNotice(`Saved to ${saved}`)
    } catch (e) {
      setError(String(e))
    }
  }

  /** **Remove the cache for one or several files and folders at once, recursively** (CLAUDE.md's item 13) — each
   * path exactly as the plain, single-item "Clear its cache" already does (so a folder among them clears its
   * own listing, its children's cached content and, recursively, the same for every subfolder at any depth —
   * `files_cache.rs`'s `clear_item`, unchanged), reached both from a selected row of the parent listing (the
   * selection bar, below) and from the folder itself (the toolbar button beside the plain `CacheMenu`). The one
   * thing `clear_item` alone never reaches — a *branch's* own thumbnail cache (`tb`) — is what the branch-scope
   * choice is about: asked only when the account actually has at least one branch (with none, the two choices
   * could never make a real difference, so this clears right away with `accountOnly`, the plain single-item
   * path's own, unchanged behavior). */
  function clearCacheWithBranchChoice(paths: string[]) {
    if (!source?.cache || paths.length === 0) return
    if (branches.length === 0) {
      void runClearMany(paths, { kind: 'accountOnly' })
      return
    }
    setClearingCache({ paths })
  }

  async function runClearMany(paths: string[], scope: BranchClearScope) {
    if (!source?.cache) return
    setClearingCache(null)
    try {
      await source.cache.clearMany(paths, scope)
      setSelected(new Set())
      setNotice(paths.length === 1 ? 'Its cache was cleared.' : `The cache of ${paths.length} items was cleared.`)
      await load(false)
    } catch (e) {
      setError(String(e))
    }
  }

  async function deleteEntry(entry: Entry) {
    if (!source) return
    const where =
      branchApi && branch !== null
        ? `in this branch (${account ? 'the account' : 'the folder'} is only changed when you commit it)`
        : account
          ? "from the account — it goes to Filen's trash"
          : 'for good'
    if (!(await confirmDestructive(path, `Delete "${entry.name}" ${where}?`))) return
    await act(() => source.remove(joinRelative(path, entry.name), entry.isDirectory))
  }

  /** Locks the file against caching, or unlocks it: a locked file's cached copy is never refreshed, expired
   * or cleared. It is the account's file that is locked, so this is the same from the account and from
   * any branch. */
  async function toggleLock(entry: Entry) {
    if (!source?.setLocked) return
    const target = joinRelative(path, entry.name)
    const lock = !entry.locked
    if (await act(() => source.setLocked!(target, lock))) {
      setNotice(lock ? `"${entry.name}" is locked: this copy is kept as it is until you unlock it.` : `"${entry.name}" is unlocked: it is refreshed like the rest of the cache again.`)
    }
  }

  /** Takes the file into the branch without changing it, so it is among the branch's pending changes. */
  async function checkoutEntry(entry: Entry) {
    if (!source?.checkout) return
    if (await act(() => source.checkout!(joinRelative(path, entry.name)))) setNotice(`"${entry.name}" is checked out in this branch.`)
  }

  async function releaseEntry(entry: Entry) {
    if (!source?.release) return
    await act(() => source.release!(joinRelative(path, entry.name)))
  }

  /** Opens the html or markdown file as a web app: a window of its own, listed under this tab. */
  async function openAsWebApp(entry: Entry) {
    if (!source?.openAsWebApp) return
    setError(null)
    try {
      await source.openAsWebApp(joinRelative(path, entry.name))
    } catch (e) {
      setError(String(e))
    }
  }

  function startRename(entry: Entry) {
    renamingRef.current = entry.name
    setRenaming(entry.name)
    setRenameValue(entry.name)
  }

  function cancelRename() {
    renamingRef.current = null
    setRenaming(null)
  }

  /** Submits the new name. `step` is how the rename ended, as in Total Commander: Enter or a press elsewhere (0), or the Down / Up
   * arrow (1 / -1) — which submits *and* goes on to rename the item after / before it in the list. */
  async function commitRename(oldName: string, step: -1 | 0 | 1 = 0) {
    if (renamingRef.current !== oldName) return // already submitted: the box that closes fires its blur too
    renamingRef.current = null
    const newName = renameValue.trim()
    setRenaming(null)
    const at = entries.findIndex((e) => e.name === oldName)
    const next = step !== 0 && at >= 0 ? entries[at + step] : undefined
    if (source && newName && newName !== oldName && nameOk(newName)) await act(() => source.rename(joinRelative(path, oldName), joinRelative(path, newName)))
    if (next) {
      setKbdFocus(at + step)
      startRename(next)
    }
  }

  function clip(entry: Entry, mode: 'copy' | 'cut') {
    if (!source) return
    setClipboard({ source, mode, path: joinRelative(path, entry.name), name: entry.name, isDirectory: entry.isDirectory })
  }

  async function paste() {
    if (!clipboard || !source) return
    const sameSource = clipboard.source.viewKey === source.viewKey
    if (sameSource && clipboard.isDirectory && isSameOrWithin(clipboard.path, path)) {
      return setError('Cannot move or copy a folder into itself or one of its subfolders.')
    }
    const name = uniqueName(clipboard.name, entries.map((e) => e.name))
    const target = joinRelative(path, name)
    await act(async () => {
      if (clipboard.mode === 'cut' && sameSource) {
        if (target !== clipboard.path) await source.rename(clipboard.path, target)
      } else {
        await copyTree(clipboard.source, clipboard.path, clipboard.isDirectory, source, target)
        if (clipboard.mode === 'cut') await clipboard.source.remove(clipboard.path, clipboard.isDirectory)
      }
      setClipboard(null)
    })
  }

  // ── Filen cache and branches ──

  async function changeInterval(value: string) {
    if (!account) return
    const secs = value === 'never' ? null : Number(value)
    try {
      await filenCache.setInterval(account.userId, secs)
      setCacheInfo((info) => (info ? { ...info, ttlSecs: secs } : info))
      await load(false)
    } catch (e) {
      setError(String(e))
    }
  }

  async function clearCache() {
    if (!account) return
    if (!(await confirm('Throw away everything cached for this account? Branches, and files you locked against caching, are kept.'))) return
    try {
      await filenCache.clear(account.userId)
      await load(false)
    } catch (e) {
      setError(String(e))
    }
  }

  async function newBranch() {
    if (!branchApi) return
    const name = window.prompt(`Name of the new branch (up to ${MAX_BRANCH_NAME_CHARS} characters):`)?.trim()
    if (!name) return
    if ([...name].length > MAX_BRANCH_NAME_CHARS) return setError(`A branch name has at most ${MAX_BRANCH_NAME_CHARS} characters.`)
    try {
      const created = await branchApi.create(name)
      await reloadBranches()
      await changeBranch(created.index, true)
    } catch (e) {
      setError(String(e))
    }
  }

  async function showChanges() {
    if (!branchApi || branch === null) return
    try {
      setChanges(await branchApi.changes(branch))
    } catch (e) {
      setError(String(e))
    }
  }

  async function commitBranch() {
    if (!branchApi || branch === null) return
    if (!(await changeBranchAllowed(null))) return
    const name = currentBranch?.name ?? 'this branch'
    const whole = account ? 'the account' : 'the folder'
    if (!(await confirm(`Apply the changes of "${name}" to ${whole} and delete the branch?`))) return
    try {
      let report = await branchApi.commit(branch, false)
      if (!report.committed && report.conflicts.length > 0) {
        const shown = report.conflicts.slice(0, 8).join('\n') + (report.conflicts.length > 8 ? '\n…' : '')
        const overwrite = await confirm(
          `${account ? 'The account' : 'The folder'} changed since "${name}" touched these:\n\n${shown}\n\nNothing was applied. Apply the branch anyway and overwrite them?`,
        )
        if (!overwrite) return
        report = await branchApi.commit(branch, true)
      }
      if (report.committed) {
        setNotice(`Committed "${name}": ${report.applied} change${report.applied === 1 ? '' : 's'} applied.`)
        setBranch(null)
        setWindowBranch(sourceId, null).catch(() => {})
        await reloadBranches()
        await load(false)
      }
    } catch (e) {
      setError(String(e))
    }
  }

  /** "Delete all cache for a branch" (asked for directly) — the thumbnail cache and, for a Filen branch, the
   * account's own cached files and folder listings too (an unchanged file the branch reads through falls back
   * to that shared cache, so it's part of what clearing "this branch's cache" means in practice) — never the
   * branch's own pending changes, and never the branch itself: unlike Discard, the branch still exists
   * afterward, with its edits intact. A local branch has no account-wide cache to speak of (a local source
   * always reads the real folder directly), so there this comes down to just its own thumbnails. */
  async function clearBranchCache() {
    if (!branchApi || branch === null) return
    const name = currentBranch?.name ?? 'this branch'
    const question = account
      ? `Delete all cache for "${name}"? Every file's cached content and folder listings for the whole account, and this branch's own thumbnails, are cleared and fetched again when needed. The branch's own changes, and files you locked against caching, are kept.`
      : `Delete all cache for "${name}"? Its own thumbnails are cleared and made again when needed. The branch's own changes are kept.`
    if (!(await confirm(question))) return
    try {
      await branchApi.clearCache(branch)
      await load(false)
    } catch (e) {
      setError(String(e))
    }
  }

  async function discardBranch() {
    if (!branchApi || branch === null) return
    if (!(await changeBranchAllowed(null))) return
    const name = currentBranch?.name ?? 'this branch'
    if (!(await confirm(`Discard "${name}" and everything changed in it? This cannot be undone.`))) return
    try {
      await branchApi.discard(branch)
      setBranch(null)
      setWindowBranch(sourceId, null).catch(() => {})
      await reloadBranches()
      await load(false)
    } catch (e) {
      setError(String(e))
    }
  }

  /** The menu of a root's pill: its ids — for a folder of this device its guid (the name the app's own folders for it carry), for a
   * Filen account its user id — each copyable. */
  function rootMenuItems(menu: RootMenu): ContextMenuItem[] {
    return [
      {
        label: 'Show its ids…',
        icon: Info,
        onSelect: async () => {
          try {
            if (menu.root) {
              const guid = await rootGuid(menu.root.id)
              setRootIds({
                title: menu.root.id === 'user' ? 'The user folder' : `Folder "${menu.root.label}"`,
                fields: [
                  { label: 'Name', value: menu.root.id === 'user' ? 'user' : menu.root.label },
                  { label: 'Guid', value: guid, mono: true },
                  { label: 'Root identifier', value: menu.root.id, mono: true },
                ],
              })
            } else if (menu.account) {
              setRootIds({
                title: 'Filen account',
                fields: [
                  { label: 'Email', value: menu.account.email },
                  { label: 'User id', value: String(menu.account.userId), mono: true },
                ],
              })
            }
          } catch (e) {
            setError(String(e))
          }
        },
      },
    ]
  }

  // ── Keyboard ──

  // A new folder: nothing is focused until a key is pressed — unless it was entered with the keys.
  useEffect(() => {
    setKbdFocus(-1)
    setSelected(new Set())
  }, [sourceId, branch, path])

  // Tell a scoped explorer's own caller where it is now — path, how far into the listing, and whether a file
  // is open in the editor or the media viewer — so it can persist that itself (see `Scope.onPlaceChange`'s own
  // doc comment); this component's *own* place-persistence (the effect above) is deliberately skipped for a
  // scoped explorer, so this is its only route to being remembered at all. `restoringPage` is checked (and in
  // the deps, so this re-fires once it clears) the same way the effect above does: without it, a place with a
  // saved offset would briefly get reported as "at the very start" the instant this mounts, before the real
  // position has been restored, and that wrong report could be what a reload or a tab switch sees.
  useEffect(() => {
    if (!scope || restoringPage) return
    scope.onPlaceChange?.({
      path,
      ...(currentPage > 0 ? { offset: offsetOfPage(currentPage, pageSize) } : {}),
      ...(editing ? { edit: editing.path } : {}),
      ...(viewer ? { viewing: joinRelative(path, viewer.items[viewer.start].name) } : {}),
    })
    // Depends on `scope?.onPlaceChange` — the one field this effect's own body actually reads — never the
    // whole `scope` object: reported live as a genuine infinite loop (the CPU pegged, the admin app's own
    // window list stuck flickering "Loading…"). `NoteFilesPage.tsx` hands this component a brand-new `scope`
    // object literal on every one of *its own* renders, so depending on `scope` itself re-ran this effect on
    // every render regardless of whether anything it reports actually changed — and what it reports is a
    // freshly built object every time too, which `onPlaceChange` (`NoteFilesPage.tsx`'s `setPlace`) can never
    // see as "the same" as before (a fresh object is never `Object.is`-equal to the last one), so every call
    // forced a re-render, which built a new `scope`, which re-ran this effect again — self-sustaining,
    // nothing in the loop ever settling. `onPlaceChange` itself (`setPlace`, a `useState` setter) is the one
    // genuinely stable thing available through `scope`, which is what makes depending on it directly, instead
    // of the object wrapping it, the actual fix — the same way `scope?.root`/`scope?.label` are already
    // depended on individually a little further up in this file, not the whole object either.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope?.onPlaceChange, path, currentPage, pageSize, restoringPage, editing?.path, viewer])
  useEffect(() => {
    const pending = pendingFocusRef.current
    if (pending === null || loading) return
    pendingFocusRef.current = null
    setKbdFocus(pending === 'first' ? (entries.length > 0 ? 0 : -1) : Math.max(0, entries.findIndex((e) => e.name === pending)))
  }, [entries, loading])
  // The page shown follows the focus.
  useEffect(() => {
    if (kbdFocus >= 0) setPage(Math.floor(kbdFocus / pageSize))
  }, [kbdFocus, pageSize])

  // F2 renames the focused item (as in Total Commander); the Rename button does the same with a mouse or a finger.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== 'F2' || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.defaultPrevented) return
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
      if (document.querySelector('.modal-overlay, .editor-overlay, .media-viewer')) return
      const entry = entries[kbdFocus]
      if (!entry) return
      e.preventDefault()
      startRename(entry)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, kbdFocus])

  useListKeyboard({
    count: entries.length,
    focused: kbdFocus,
    setFocused: setKbdFocus,
    pageSize,
    page: currentPage,
    enabled: ready && !editing && !changes && !conflict && renaming === null && !details && !goingTo && criteria === null,
    onOpen: (i) => {
      const entry = entries[i]
      if (!entry) return
      pendingFocusRef.current = entry.isDirectory ? 'first' : null
      openEntry(entry)
    },
    onParent: () => {
      if (path === '') return
      pendingFocusRef.current = path.slice(path.lastIndexOf('/') + 1)
      setPath(parentPath(path))
    },
  })

  // ── "Open link" in the editor ──

  /** A web address is offered to the person as an external web site of this window (the same box as for a web app's); a
   * path — relative to the file, or absolute from the root of its folder or account — opens what it names: a page (html,
   * markdown) as a web app, another file in the editor (the changes held there must be saved first: it takes their
   * place), a folder in the listing. */
  async function openLinkFromEditor(link: LinkHit) {
    if (!editing) return
    if (link.kind === 'web') {
      await openExternalSite(link.target)
      return
    }
    const target = resolveLinkedPath(editing.path, link.target)
    if (!target) throw new Error('That path leaves the folder.')
    if (isNoteQuery(target.query)) throw new Error("Notes can't be opened from a link yet.")
    const cut = target.path.lastIndexOf('/')
    const folder = cut < 0 ? '' : target.path.slice(0, cut)
    const name = target.path.slice(cut + 1)
    const found = target.path === '' ? null : (await editing.source.list(folder)).entries.find((e) => e.name === name)
    if (target.path !== '' && !found) throw new Error(`There is nothing at ${pathForInput(target.path)}.`)
    if (found && !found.isDirectory && /\.(html?|md|markdown)$/i.test(name) && editing.source.openAsWebApp) {
      await editing.source.openAsWebApp(target.path)
      return
    }
    if (editing.dirty) throw new Error('Save the changes first — the linked file takes this one\'s place in the editor.')
    writeDraft(draftKey(), null)
    setEditing(null)
    if (!found || found.isDirectory) {
      setPath(target.path)
    } else {
      setPath(folder)
      await openEntry(found, folder)
    }
  }

  // ── Details and "Go to a path" ──

  /** Opens the details of an entry (`null`: the folder shown). What the listing doesn't say — a local file's size and date,
   * a Filen folder's id — is asked for, and fills in when it arrives. */
  /** What the three dots of a card (in the thumbnails view) offer for `entry`. */
  function menuFor(entry: Entry): MenuItem[] {
    const media = !entry.isDirectory && mediaKindOf(entry.name) !== null
    const viewable = media || (!entry.isDirectory && isPdfFile(entry.name))
    const items: MenuItem[] = [{ label: entry.isDirectory ? 'Open the folder' : viewable ? 'View' : 'Open', icon: entry.isDirectory ? Folder : viewable ? Eye : FileIcon, onSelect: () => openEntry(entry) }]
    // Offered whenever the default click *isn't* already "open as text" — a media file (svg included), a PDF,
    // or one whose extension isn't a recognized text one (see `lib/textFiles.ts`'s `isDefaultTextFile`).
    if (!entry.isDirectory && (viewable || !isDefaultTextFile(entry.name))) items.push({ label: 'Edit as text', icon: Pencil, onSelect: () => openEntry(entry, path, true) })
    if (scope) items.push({ label: 'Open in File Manager', icon: FolderSearch, onSelect: () => scope.onOpenInFileManager(joinRelative(path, entry.name)) })
    items.push({ label: 'Details', icon: Info, onSelect: () => showDetails(entry), separated: true })
    if (!entry.isDirectory) items.push({ label: 'Export', icon: Download, onSelect: () => exportEntry(entry) })
    if (!account && mediaKindOf(entry.name) === 'video' && localVideoRoot(entry))
      items.push({ label: 'Compress and save a copy…', icon: FileArchive, onSelect: () => compressAndExport(entry) })
    if (!account && mediaKindOf(entry.name) === 'audio' && localAudioRoot(entry))
      items.push({ label: 'Compress and save a copy…', icon: FileArchive, onSelect: () => compressAndExport(entry) })
    items.push({ label: selected.has(entry.name) ? 'Deselect' : 'Select', icon: selected.has(entry.name) ? Square : CheckSquare, onSelect: () => toggleSelected(entry.name) })
    items.push({ label: 'Copy', icon: Copy, onSelect: () => clip(entry, 'copy') })
    items.push({ label: 'Cut', icon: Scissors, onSelect: () => clip(entry, 'cut') })
    items.push({ label: 'Rename', icon: Pencil, onSelect: () => startRename(entry) })
    items.push(...cacheMenuItems(cacheTargetFor(entry), true))
    items.push({ label: 'Delete', icon: Trash2, danger: true, onSelect: () => deleteEntry(entry), separated: true })
    return items
  }

  /** The cache options of an item of the folder shown: a list is listed again when they are done. The item's editor, if one is open on it,
   * says so: a file being edited can't be hard-refreshed. */
  function cacheTargetFor(entry: Entry): CacheTarget {
    const rel = joinRelative(path, entry.name)
    const open = editing && source && editing.path === rel && editing.source.viewKey === source.viewKey
    return { source, path: rel, isDirectory: entry.isDirectory, editing: open ? (editing.dirty ? 'dirty' : 'open') : null, onDone: () => load(false), onError: setError, onNotice: setNotice }
  }

  /** The editor's cache options: the file is read again (soft refresh — only when nothing is unsaved), or its cache cleared. */
  async function refreshEditor(kind: 'soft' | 'hard' | 'clear') {
    const now = editingRef.current
    if (!now) return
    if (kind === 'soft' && !now.dirty) {
      const bytes = await now.source.read(now.path)
      const text = decodeText(bytes)
      if (text === null) throw new Error(`"${now.path}" isn't a text file this small any more.`)
      const version = (await now.source.version?.(now.path).catch(() => null)) ?? null
      setEditing((e) => (e && e.path === now.path ? { ...e, content: text, dirty: false, version: version ?? e.version } : e))
    }
    await load(false)
  }

  async function showDetails(entry: Entry | null) {
    if (!source) return
    const rel = entry ? joinRelative(path, entry.name) : path
    const opened: DetailsOf = {
      entry,
      path: rel,
      isDirectory: entry ? entry.isDirectory : true,
      size: entry ? (entry.size ?? meta[entry.name]?.size ?? null) : null,
      mtimeMs: entry ? (entry.mtimeMs ?? meta[entry.name]?.mtimeMs ?? null) : null,
      id: entry?.id ?? null,
    }
    setDetails(opened)
    try {
      let filled = opened
      if (source.stat && (opened.size === null || opened.mtimeMs === null) && rel !== '') {
        const info = await source.stat(rel)
        filled = { ...filled, size: filled.isDirectory ? null : (filled.size ?? info.size), mtimeMs: filled.mtimeMs ?? info.mtimeMs }
      }
      if (account && entry === null && rel !== '') {
        // A folder's own id is in its parent's listing (the cache has it: no trip to Filen).
        const inParent = (await source.list(parentPath(rel))).entries.find((e) => e.name === rel.slice(rel.lastIndexOf('/') + 1))
        filled = { ...filled, id: inParent?.id ?? null }
      }
      if (filled !== opened) setDetails((current) => (current === opened ? filled : current))
    } catch {
      // nothing more to say than the listing did
    }
  }

  function detailFields(): DetailField[] {
    if (!details || !source) return []
    const name = details.entry ? details.entry.name : details.path === '' ? source.label : details.path.slice(details.path.lastIndexOf('/') + 1)
    const fields: DetailField[] = [
      { label: 'Name', value: name },
      { label: 'Kind', value: details.isDirectory ? 'Folder' : 'File', copy: false },
      { label: 'Path', value: pathForInput(details.path), mono: true },
      { label: account ? 'Account' : 'In', value: source.label },
    ]
    if (account) {
      if (currentBranch) fields.push({ label: 'Branch', value: currentBranch.name })
      // The id is kept out of sight until asked for; it can be copied to either clipboard.
      fields.push({ label: 'Item id', value: details.id ?? '', mono: true, hidden: true })
    }
    if (details.size !== null && !details.isDirectory) fields.push({ label: 'Size', value: formatBytesExact(details.size) })
    if (details.mtimeMs !== null) fields.push({ label: 'Modified', value: formatTime(details.mtimeMs) })
    const e = details.entry
    if (account && e) {
      const state = [e.cached && !e.isDirectory ? 'cached' : '', e.locked ? 'locked' : '', e.changed ? (e.changed === 'mkdir' ? 'new folder in this branch' : e.changed === 'checkout' ? 'checked out in this branch' : 'changed in this branch') : '']
        .filter(Boolean)
        .join(', ')
      if (state) fields.push({ label: 'State', value: state, copy: false })
    }
    return fields
  }

  /** "Go to a path": a folder of this source — or a file, whose folder is opened with the file focused. */
  async function goToPath(segments: string[], query: string | null = null): Promise<string | null> {
    if (!source) return 'Nothing is open.'
    const rel = segments.join('/')
    if (rel === '') {
      setPath('')
      return null
    }
    // A note's address (`/Notebook/001?note`): the note itself — its markdown as a web app.
    if (isNoteQuery(query)) {
      const note = await readNote(source, rel)
      const markdown = note ? await findMarkdown(source, rel) : null
      if (!note || !markdown) return `There is no note at ${pathForInput(rel)}.`
      if (!source.openAsWebApp) return "This kind of place can't open a note as a web app."
      await source.openAsWebApp(markdown)
      return null
    }
    const cut = rel.lastIndexOf('/')
    const name = rel.slice(cut + 1)
    let found: Entry | undefined
    try {
      found = (await source.list(cut < 0 ? '' : rel.slice(0, cut))).entries.find((e) => e.name === name)
    } catch {
      found = undefined
    }
    if (!found) return `There is nothing at ${pathForInput(rel)} in ${source.label}${currentBranch ? ` (branch "${currentBranch.name}")` : ''}.`
    if (found.isDirectory) {
      setPath(rel)
    } else {
      // A file: the view its own kind has — the editor, for a text file — in its folder.
      const folder = cut < 0 ? '' : rel.slice(0, cut)
      pendingFocusRef.current = name
      setPath(folder)
      await openEntry(found, folder)
    }
    return null
  }

  // ── Rendering ──

  const crumbs = ['', ...path.split('/').filter(Boolean)]
  const rootLabel = source?.label ?? ''

  if (!ready) return null

  return (
    <div className="app-shell">
      <main className="tab-content">
        {editing ? (
          <div className="tab-panel note-edit-page">
            <div ref={editorHeaderRef} className={`notes-page-header editor-top-bar ${editorHeaderHidden ? 'editor-top-bar-hidden' : ''}`} data-primary-actions>
              <IconButton ref={editorHeaderLeadingRef} icon={ArrowLeft} label="Back" onClick={closeEditor} />
              <h2>{editing.path}</h2>
              <div ref={editorHeaderActionsRef} className={`editor-header-actions ${editorHeaderActionsWrap ? 'editor-header-actions-wrap' : ''}`}>
                {editing.dirty && <span className="muted">unsaved changes</span>}
                {editing.source.branches && (
                  <IconButton
                    icon={GitBranchPlus}
                    label={`New branch… — carry on in a branch of the ${editing.source.kind === 'filen' ? 'account' : 'folder'}`}
                    onClick={newBranchFromEditor}
                  />
                )}
                <CacheMenu source={editing.source} path={editing.path} isDirectory={false} editing={editing.dirty ? 'dirty' : 'open'} onDone={refreshEditor} onError={setError} onNotice={setNotice} />
                <IconButton icon={Link2} label="Insert a path…" onClick={() => setInserting(true)} />
                <IconButton icon={RotateCcw} label="Discard your unsaved changes" onClick={discardUnsavedChanges} disabled={!editing.dirty} />
                <IconButton icon={Save} label="Save" onClick={() => save()} disabled={!editing.dirty} />
              </div>
            </div>
            {error && <div className="error-banner">{error}</div>}
            {notice && <div className="status-banner">{notice}</div>}
            <CodeEditor
              ref={editorRef}
              value={editing.content}
              fileName={editing.path}
              onChange={(content) => setEditing({ ...editing, content, dirty: true })}
              onOpenLink={openLinkFromEditor}
              extra={<UserActionButton sourceId={editing.source.id} folder={editing.path.includes('/') ? editing.path.slice(0, editing.path.lastIndexOf('/')) : ''} />}
              notebookMenu={
                editorNotebook ? { onCreateImageFromClipboard: () => setCreatingImage(true), onInsertCustomText: insertCustomTextInEditor } : undefined
              }
            />
            {inserting && (
              <InsertPathModal source={editing.source} sourceId={sourceId} initialPath={parentPath(editing.path)} onPick={pathPicked} onClose={() => setInserting(false)} />
            )}
            {pathChoice && (
              <PathStyleModal
                relative={pathChoice.relative}
                absolute={pathChoice.absolute}
                image={pathChoice.image}
                onPick={(inserted) => {
                  editorRef.current?.insertAtCursor(inserted)
                  setPathChoice(null)
                }}
                onClose={() => setPathChoice(null)}
              />
            )}
            {creatingImage && editing && (
              <CreateImageFromClipboardModal
                source={editing.source}
                initialPath={parentPath(editing.path)}
                persistKey={`${editing.source.id}|${editing.path}`}
                onCreated={imageCreatedInEditor}
                onClose={() => setCreatingImage(false)}
              />
            )}
            {insertingCustomText && editing && realSource && editorNotebook && customTextLocations !== null && (
              <InsertCustomTextModal
                source={realSource}
                locationPaths={pathsForMode(customTextLocations, 'editor', editorNotebook.folder)}
                persistKey={`${editing.source.id}|${editing.path}`}
                onInsert={(text, caretOffset) => {
                  editorRef.current?.insertAtCursor(text, caretOffset ?? undefined)
                  setInsertingCustomText(false)
                }}
                onClose={() => setInsertingCustomText(false)}
              />
            )}
          </div>
        ) : (
        <div className="tab-panel files-tab">
          <div className="root-switcher">
            <IconButton
              icon={scope ? ArrowLeft : House}
              label={scope ? 'Back to the note' : 'Notes home'}
              onClick={() => {
                flushDraft() // what wasn't saved is kept as a draft, as when leaving for another tab
                if (scope) scope.onBack()
                else onHome()
              }}
            />
            {scope && <strong>{scope.label}</strong>}
            {!scope && roots.map((root) => {
              const id = `${LOCAL_PREFIX}${root.id}`
              return (
                <span key={id} className={`root-pill ${id === sourceId ? 'active' : ''}`} {...contextTrigger((x, y) => setRootMenu({ x, y, root, account: null }))}>
                  <button className="link-button" onClick={() => selectSource(id)} title={root.label}>
                    <Folder size={14} strokeWidth={2} aria-hidden="true" /> {root.label}
                  </button>
                  {root.id !== 'user' && (
                    <button className="root-pill-remove" onClick={() => removeFolder(root)} title="Stop browsing this folder">
                      <X size={12} strokeWidth={2} aria-hidden="true" />
                    </button>
                  )}
                </span>
              )
            })}
            {!scope && <IconButton icon={FolderPlus} label="Add folder…" onClick={addFolder} />}
            {!scope && accounts.map((a) => {
              const id = `${FILEN_PREFIX}${a.userId}`
              return (
                <span key={id} className={`root-pill ${id === sourceId ? 'active' : ''}`} {...contextTrigger((x, y) => setRootMenu({ x, y, root: null, account: a }))}>
                  <button className="link-button" onClick={() => selectSource(id)} title="Filen account">
                    <Cloud size={14} strokeWidth={2} aria-hidden="true" /> {a.email}
                  </button>
                </span>
              )
            })}
            {!scope && accounts.length === 0 && <span className="muted">Connect a Filen account in the admin-app's Filen.io tab to see it here.</span>}
          </div>

          {branchApi && !scope && (
            <div className="notes-filen-panel">
              {account && (
              <div className="notes-panel-row">
                <label className="notes-field">
                  <span className="muted">Cache expires after</span>
                  <select
                    value={cacheInfo?.ttlSecs === null ? 'never' : String(cacheInfo?.ttlSecs ?? '')}
                    onChange={(e) => changeInterval(e.target.value)}
                    disabled={!cacheInfo}
                  >
                    {cacheInfo && !INTERVAL_CHOICES.some((c) => c.secs === cacheInfo.ttlSecs) && (
                      <option value={String(cacheInfo.ttlSecs)}>{intervalLabel(cacheInfo.ttlSecs)}</option>
                    )}
                    {INTERVAL_CHOICES.map((c) => (
                      <option key={c.label} value={c.secs === null ? 'never' : String(c.secs)}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </label>
                <IconButton icon={Eraser} label="Clear the cache" onClick={clearCache} />
                {listing && (
                  <span className="muted notes-cache-status">
                    {listing.stale ? <CloudOff size={13} aria-hidden="true" /> : null}
                    {listing.stale ? ' Offline — showing the listing as it was ' : ' Listing fetched '}
                    {listing.fetchedAt ? formatTime(listing.fetchedAt) : ''}
                  </span>
                )}
              </div>
              )}
              <div className="notes-panel-row">
                <label className="notes-field">
                  <GitBranch size={14} aria-hidden="true" />
                  <select value={branch === null ? '' : String(branch)} onChange={(e) => void changeBranch(e.target.value === '' ? null : Number(e.target.value))}>
                    <option value="">{account ? 'Account (no branch)' : 'The folder itself (no branch)'}</option>
                    {branches.map((b) => (
                      <option key={b.index} value={String(b.index)}>
                        {b.name} ({b.changes} change{b.changes === 1 ? '' : 's'})
                      </option>
                    ))}
                  </select>
                </label>
                <IconButton icon={GitBranchPlus} label="New branch…" onClick={newBranch} />
                {branch !== null && (
                  <>
                    <IconButton icon={ListChecks} label="Show the branch's changes" onClick={showChanges} />
                    <IconButton icon={GitMerge} label={`Commit the branch to the ${account ? 'account' : 'folder'}`} onClick={commitBranch} />
                    <IconButton icon={Eraser} label="Delete all cache for this branch — its changes are kept" onClick={clearBranchCache} />
                    <IconButton icon={Trash2} label="Discard the branch" variant="danger" onClick={discardBranch} />
                  </>
                )}
              </div>
            </div>
          )}

          <div className="toolbar">
            <div className="breadcrumbs">
              {crumbs.map((seg, i) => {
                const target = crumbs.slice(1, i + 1).join('/')
                return (
                  <span key={i}>
                    {i > 0 && <span className="crumb-sep">/</span>}
                    <button className="link-button" onClick={() => setPath(target)}>
                      {i === 0 ? rootLabel : seg}
                    </button>
                  </span>
                )
              })}
            </div>
            <div className="toolbar-actions" data-primary-actions>
              <UserActionButton sourceId={sourceId} folder={scope ? joinRelative(scope.root, path) : path} />
              <IconButton icon={Navigation} label="Go to a path…" onClick={() => setGoingTo(true)} />
              <IconButton icon={Search} label="Search and sort…" onClick={() => setSearchOpen((open) => !open)} />
              <IconButton
                icon={settings.viewThumbnails ? List : LayoutGrid}
                label={settings.viewThumbnails ? 'View as a list' : 'View thumbnails'}
                onClick={() => changeSettings({ viewThumbnails: !settings.viewThumbnails })}
              />
              <IconButton icon={Info} label="Details of this folder" onClick={() => showDetails(null)} />
              <IconButton icon={FilePlus} label="New file" onClick={createFile} />
              <IconButton icon={FolderPlus} label="New folder" onClick={createFolder} />
              <IconButton icon={Folders} label="Add folders pair…" onClick={() => setPairing(true)} />
              <IconButton icon={Upload} label="Upload…" onClick={uploadFiles} />
              <IconButton icon={ImageDown} label="Paste the clipboard's image as a file…" onClick={pasteClipboardImage} />
              {clipboard && <IconButton icon={ClipboardPaste} label={`Paste "${clipboard.name}"`} onClick={paste} />}
              <IconButton icon={RefreshCw} label={account ? 'Refresh from Filen' : 'Refresh'} onClick={() => load(true)} />
              <CacheMenu source={source} path={path} isDirectory onDone={() => load(false)} onError={setError} onNotice={setNotice} />
              {source?.cache && (
                <IconButton
                  icon={Eraser}
                  label="Clear this folder's cache, recursively, with a branch choice…"
                  onClick={() => clearCacheWithBranchChoice([path])}
                />
              )}
            </div>
          </div>

          {selecting && !criteria && (
            <div className="notes-panel-row note-selection">
              <strong>{selected.size} selected</strong>
              <button type="button" className="link-button" onClick={() => setSelected(new Set(entries.map((e) => e.name)))}>
                Select all
              </button>
              {source?.cache && (
                <IconButton
                  icon={Eraser}
                  label="Clear the cache of the selected items, recursively, with a branch choice…"
                  onClick={() => clearCacheWithBranchChoice([...selected].map((name) => joinRelative(path, name)))}
                />
              )}
              <IconButton icon={X} label="Clear the selection" onClick={() => setSelected(new Set())} />
            </div>
          )}

          {error && <div className="error-banner">{error}</div>}
          {notice && <div className="status-banner">{notice}</div>}
          {loading && <div className="muted">Loading…</div>}

          <div hidden={!searchOpen}>
            <SearchPanel
              kind="files"
              sort={sort}
              onSort={setSort}
              searching={criteria !== null}
              onSearch={(c) => {
                setSearchRoot(path)
                setCriteria(c)
              }}
              onClear={() => setCriteria(null)}
            />
          </div>

          {criteria && source && (
            <FileSearchResults
              onError={setError}
              onNotice={setNotice}
              source={source}
              folder={searchRoot}
              criteria={criteria}
              sort={sort}
              pageSize={pageSize}
              onOpen={(hit: FileHit) => {
                if (hit.entry.isDirectory) setCriteria(null)
                openEntry(hit.entry, hit.folder)
              }}
              onShow={(hit: FileHit) => {
                setCriteria(null)
                const at = entries.findIndex((e) => e.name === hit.entry.name)
                if (hit.folder === path && at >= 0) setKbdFocus(at) // (the folder is already shown: nothing is listed again to focus it after)
                else {
                  pendingFocusRef.current = hit.entry.name
                  setPath(hit.folder)
                }
              }}
            />
          )}

          {!criteria && !loading && settings.viewThumbnails && source && (
            <ThumbnailGrid
              source={source}
              path={path}
              entries={pagedEntries}
              meta={meta}
              firstIndex={currentPage * pageSize}
              focused={kbdFocus}
              onFocus={setKbdFocus}
              onOpen={(entry) => openEntry(entry)}
              menuFor={menuFor}
              renaming={
                renaming === null
                  ? null
                  : {
                      name: renaming,
                      value: renameValue,
                      onChange: setRenameValue,
                      onCommit: () => commitRename(renaming),
                      onCancel: cancelRename,
                      onStep: (step) => commitRename(renaming, step),
                      isDirectory: entries.find((e) => e.name === renaming)?.isDirectory ?? false,
                    }
              }
            />
          )}

          {!criteria && !loading && !settings.viewThumbnails && (
            <table className="file-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Size</th>
                  <th>Modified</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {entries.length === 0 && (
                  <tr>
                    <td colSpan={4} className="muted">
                      {listing ? 'This folder is empty.' : ''}
                    </td>
                  </tr>
                )}
                {pagedEntries.map((entry, i) => {
                  const size = entry.size ?? meta[entry.name]?.size ?? null
                  const mtimeMs = entry.mtimeMs ?? meta[entry.name]?.mtimeMs ?? null
                  return (
                    <tr key={entry.name} {...kbdItem(kbdFocus, currentPage * pageSize + i, setKbdFocus)}>
                      <td>
                        {selecting && (
                          <input type="checkbox" checked={selected.has(entry.name)} onChange={() => toggleSelected(entry.name)} aria-label={`Select "${entry.name}"`} />
                        )}
                        {renaming === entry.name ? (
                          <input
                            autoFocus
                            data-ua-field="notes.fileManager.rename"
                            value={renameValue}
                            onChange={(e) => setRenameValue(e.target.value)}
                            onFocus={(e) => selectBaseName(e.currentTarget, entry.isDirectory)}
                            onBlur={() => commitRename(entry.name)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') commitRename(entry.name)
                              if (e.key === 'Escape') cancelRename()
                              // Up and Down submit the new name and go on to rename the item before / after (Total Commander).
                              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                                e.preventDefault()
                                commitRename(entry.name, e.key === 'ArrowDown' ? 1 : -1)
                              }
                            }}
                          />
                        ) : (
                          <button className="link-button entry-name" onClick={() => openEntry(entry)}>
                            {entry.isDirectory ? <Folder size={15} strokeWidth={2} aria-hidden="true" /> : <FileIcon size={15} strokeWidth={2} aria-hidden="true" />}
                            {entry.name}
                            {account && !entry.isDirectory && entry.cached && <span className="notes-badge" title="Its content is cached">cached</span>}
                            {account && !entry.isDirectory && entry.locked && (
                              <span className="notes-badge notes-badge-locked" title="Locked against caching: this copy is never refreshed, expired or cleared">
                                <Lock size={11} aria-hidden="true" /> locked
                              </span>
                            )}
                            {entry.changed && (
                              <span
                                className={`notes-badge notes-badge-${entry.changed}`}
                                title={entry.changed === 'checkout' ? 'Checked out in this branch, not changed' : 'Changed in this branch'}
                              >
                                {entry.changed === 'mkdir' ? 'new folder' : entry.changed === 'checkout' ? 'checked out' : 'changed'}
                              </span>
                            )}
                          </button>
                        )}
                      </td>
                      <td className="muted">{!entry.isDirectory && size !== null ? formatBytes(size) : ''}</td>
                      <td className="muted">{mtimeMs !== null ? formatTime(mtimeMs) : ''}</td>
                      <td className="row-actions">
                        <CacheMenu {...cacheTargetFor(entry)} />
                        <RowActions
                          actions={[
                            { icon: Info, label: 'Details', onClick: () => showDetails(entry) },
                            ...(scope ? [{ icon: FolderSearch, label: 'Open in File Manager', onClick: () => scope.onOpenInFileManager(joinRelative(path, entry.name)) }] : []),
                            ...(!entry.isDirectory && (mediaKindOf(entry.name) || isPdfFile(entry.name)) ? [{ icon: Eye, label: 'View', onClick: () => openEntry(entry) }] : []),
                            ...(!entry.isDirectory && (mediaKindOf(entry.name) !== null || isPdfFile(entry.name) || !isDefaultTextFile(entry.name))
                              ? [{ icon: Pencil, label: 'Edit as text', onClick: () => openEntry(entry, path, true) }]
                              : []),
                            ...(!entry.isDirectory && source?.openAsWebApp && /\.(html?|md|markdown)$/i.test(entry.name)
                              ? [{ icon: AppWindow, label: 'Open as web app — in a window of its own, listed under this tab', onClick: () => openAsWebApp(entry) }]
                              : []),
                            ...(!entry.isDirectory ? [{ icon: Download, label: 'Export', onClick: () => exportEntry(entry) }] : []),
                            ...(!account && !entry.isDirectory && mediaKindOf(entry.name) === 'video' && localVideoRoot(entry)
                              ? [{ icon: FileArchive, label: 'Compress and save a copy…', onClick: () => compressAndExport(entry) }]
                              : []),
                            ...(!account && !entry.isDirectory && mediaKindOf(entry.name) === 'audio' && localAudioRoot(entry)
                              ? [{ icon: FileArchive, label: 'Compress and save a copy…', onClick: () => compressAndExport(entry) }]
                              : []),
                            ...(account && !entry.isDirectory
                              ? [
                                  {
                                    icon: entry.locked ? Unlock : Lock,
                                    label: entry.locked
                                      ? 'Unlock — let it be refreshed like the rest of the cache'
                                      : 'Lock against caching — keep this copy: never refresh, expire or clear it',
                                    onClick: () => toggleLock(entry),
                                  },
                                ]
                              : []),
                            ...(branchApi && branch !== null && !entry.isDirectory && !entry.changed
                              ? [{ icon: FileCheck, label: 'Check out into this branch — it then appears in the pending changes', onClick: () => checkoutEntry(entry) }]
                              : []),
                            ...(branchApi && branch !== null && entry.changed === 'checkout'
                              ? [{ icon: Undo2, label: 'Let go of the checkout', onClick: () => releaseEntry(entry) }]
                              : []),
                            { icon: selected.has(entry.name) ? Square : CheckSquare, label: selected.has(entry.name) ? 'Deselect' : 'Select', onClick: () => toggleSelected(entry.name) },
                            { icon: Copy, label: 'Copy', onClick: () => clip(entry, 'copy') },
                            { icon: Scissors, label: 'Cut', onClick: () => clip(entry, 'cut') },
                            { icon: Pencil, label: 'Rename', onClick: () => startRename(entry) },
                            { icon: Trash2, label: 'Delete', danger: true, onClick: () => deleteEntry(entry) },
                          ]}
                        />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}

          {criteria === null && <Pagination page={currentPage} pageSize={pageSize} totalItems={entries.length} onPageChange={setPage} onPageSizeChange={setPageSize} />}
        </div>
        )}
      </main>

      {pairing && source && (
        <FolderPairModal
          source={source}
          folder={path}
          realFolder={scope ? joinRelative(scope.root, path) : path}
          taken={entries.map((e) => e.name)}
          onDone={() => {
            setPairing(false)
            load(false)
          }}
          onClose={() => setPairing(false)}
        />
      )}

      {creatingFolder && source && (
        <NamePromptModal
          title="New folder…"
          label="Folder name"
          validate={nameProblem}
          source={source}
          sourceId={source.id}
          folder={scope ? joinRelative(scope.root, path) : path}
          onSubmit={submitNewFolder}
          onClose={() => setCreatingFolder(false)}
        />
      )}

      {creatingFile && source && (
        <NamePromptModal
          title="New file…"
          label="File name"
          initialValue="untitled.md"
          validate={nameProblem}
          source={source}
          sourceId={source.id}
          folder={scope ? joinRelative(scope.root, path) : path}
          onSubmit={submitNewFile}
          onClose={() => setCreatingFile(false)}
        />
      )}

      {viewer && (
        <MediaViewer
          items={viewer.items}
          start={viewer.start}
          onClose={() => setViewer(null)}
          renderCache={(item, reload) => (
            <CacheMenu source={source} path={item.file.path.replace(/^\/+/, '')} isDirectory={false} onDone={async () => { reload(); await load(false) }} onError={setError} onNotice={setNotice} />
          )}
          downloadProgress={source?.cache ? (item) => source.cache!.downloadProgress(item.file.path.replace(/^\/+/, '')) : undefined}
          downloadError={source?.cache ? (item) => source.cache!.downloadError(item.file.path.replace(/^\/+/, '')) : undefined}
          initialTime={(item, duration) => mediaProgress(item.file, duration)}
          onProgress={(item, time) => { void saveMediaProgress(item.file, time) }}
          onFinished={(item) => { void clearMediaProgress(item.file) }}
        />
      )}

      {rootMenu && <ContextMenu items={rootMenuItems(rootMenu)} x={rootMenu.x} y={rootMenu.y} onClose={() => setRootMenu(null)} />}

      {rootIds && <DetailsModal title={rootIds.title} fields={rootIds.fields} onClose={() => setRootIds(null)} onError={setError} />}

      {details && (
        <DetailsModal
          title={details.isDirectory ? (account ? 'Folder in Filen' : 'Folder') : account ? 'File in Filen' : 'File'}
          fields={detailFields()}
          onClose={() => setDetails(null)}
          onError={setError}
        >
          {source?.cache && !details.isDirectory && (
            <CachingProgress
              source={source}
              path={details.path}
              size={details.size}
              onCached={() => {
                // Optimistic — we just watched this file finish caching — plus a real listing refresh in
                // the background, so the folder's own rows (and a reopened popup) agree with it too.
                setDetails((d) => (d && d.entry ? { ...d, entry: { ...d.entry, cached: true } } : d))
                void load(false)
              }}
              onError={setError}
            />
          )}
        </DetailsModal>
      )}

      {compressing && (
        <Modal
          title="Compress and save a copy…"
          onClose={() => {
            compressDismissed.current = true
            setCompressing(null)
          }}
        >
          <div className="modal-field-label">{compressing.entry.name}</div>
          {compressing.error ? (
            <div className="error-banner">{compressing.error}</div>
          ) : (
            <>
              <div className="progress-bar">
                <div className="progress-bar-fill" style={{ width: `${compressing.percent}%` }} />
              </div>
              <div className="muted">{compressing.percent}%</div>
            </>
          )}
          <div className="dialog-actions">
            <button
              type="button"
              onClick={() => {
                compressDismissed.current = true
                setCompressing(null)
              }}
            >
              {compressing.error ? 'Close' : 'Keep running in the background'}
            </button>
          </div>
        </Modal>
      )}

      {clearingCache && (
        <Modal title="Clear the cache…" onClose={() => setClearingCache(null)}>
          <div className="modal-field-label">
            {clearingCache.paths.length === 1
              ? `Clear the cache of "${clearingCache.paths[0]}", recursively?`
              : `Clear the cache of ${clearingCache.paths.length} items, recursively?`}
          </div>
          <div className="muted">
            The account's own cache is always cleared. Branches of this account also keep their own thumbnails of a file they changed — how far should this reach for those?
          </div>
          <div className="dialog-actions">
            <button type="button" onClick={() => void runClearMany(clearingCache.paths, branch === null ? { kind: 'accountOnly' } : { kind: 'current', branch })}>
              {branch === null ? "Just the account's cache" : 'Only for the current branch'}
            </button>
            <button type="button" onClick={() => void runClearMany(clearingCache.paths, { kind: 'all' })}>
              For all branches
            </button>
            <button type="button" onClick={() => setClearingCache(null)}>
              Cancel
            </button>
          </div>
        </Modal>
      )}

      {goingTo && (
        <GoToPathModal
          current={pathForInput(path)}
          hint={`A path in ${rootLabel}${currentBranch ? ` (branch "${currentBranch.name}")` : ''} — /folder/subfolder`}
          onGo={goToPath}
          onClose={() => setGoingTo(false)}
        />
      )}

      {conflict && editing && (
        <Modal title="Filen has changed this file" onClose={() => setConflict(null)}>
          <p>
            <strong>{editing.path}</strong>: {conflict.problem ?? 'Filen has another version of it'}.
          </p>
          {conflict.current.exists && (
            <p className="muted">
              Filen's version: {conflict.current.size !== null ? formatBytes(conflict.current.size) : '?'}
              {conflict.current.mtimeMs !== null ? `, changed ${formatTime(conflict.current.mtimeMs)}` : ''}.
            </p>
          )}
          <ul className="notes-conflict-options">
            <li>
              <strong>Overwrite</strong> — {editing.source.branch === null ? "your version replaces Filen's" : "your version is saved in the branch, based on Filen's version as it is now"}.
            </li>
            <li>
              <strong>Discard changes</strong> — your changes are lost and {editing.source.branch === null ? "Filen's version is loaded" : 'the file is loaded again as this branch has it'}.
            </li>
            <li>
              <strong>Cancel</strong> — back to the editor, as if Save had not been pressed.
            </li>
          </ul>
          <div className="dialog-actions">
            <button
              type="button"
              className="dialog-danger"
              onClick={() => {
                setConflict(null)
                save(true)
              }}
            >
              Overwrite
            </button>
            <button type="button" className="dialog-danger" onClick={discardEdits}>
              Discard changes
            </button>
            <button type="button" autoFocus onClick={() => setConflict(null)}>
              Cancel
            </button>
          </div>
        </Modal>
      )}

      {changes && (
        <Modal title={`Changes in "${currentBranch?.name ?? 'the branch'}"`} onClose={() => setChanges(null)}>
          {changes.length === 0 ? (
            <div className="muted">Nothing has been changed in this branch yet.</div>
          ) : (
            <ul className="notes-changes">
              {changes.map((c) => (
                <li key={`${c.kind}:${c.path}`}>
                  <span className={`notes-badge notes-badge-${c.kind}`}>{c.kind === 'put' ? (c.isNew ? 'new file' : 'changed') : c.kind === 'mkdir' ? 'new folder' : c.kind === 'checkout' ? 'checked out' : 'deleted'}</span> {c.path}
                </li>
              ))}
            </ul>
          )}
        </Modal>
      )}
    </div>
  )
}

/** The file details popup's own caching section (Filen only): **while a download of this exact file is
 * actually in flight**, a progress bar (polled every half second while the popup is open); **if the last
 * attempt failed**, the real error instead of a silent stop, with a *Retry* button; **always**, a *Cache
 * it manually…* option — the escape hatch for a file whose own download keeps failing: pick a copy of it
 * the person already has some other way (a previous export, a copy from another device, …) and it's
 * written straight into the cache, no network involved. Reported live (Android): a Filen download that
 * stopped partway through, while the person was looking at this exact popup, left no error anywhere —
 * reopening the file just started the whole thing over with no explanation. `onCached` fires once, the
 * moment a download (or a manual seed) finishes successfully, so the popup's own "State" field can refresh
 * rather than keep showing the stale snapshot from when it was opened. */
function CachingProgress({ source, path, size, onCached, onError }: { source: FileSource; path: string; size: number | null; onCached?: () => void; onError: (message: string) => void }) {
  const [bytes, setBytes] = useState<number | null>(null)
  const [downloadError, setDownloadError] = useState<string | null>(null)
  const [seeding, setSeeding] = useState(false)
  const wasDownloading = useRef(false)

  useEffect(() => {
    if (!source.cache) return
    const cache = source.cache
    let cancelled = false
    const poll = async () => {
      const [b, e] = await Promise.all([cache.downloadProgress(path).catch(() => null), cache.downloadError(path).catch(() => null)])
      if (cancelled) return
      if (wasDownloading.current && b === null && e === null) onCached?.()
      wasDownloading.current = b !== null
      setBytes(b)
      setDownloadError(e)
    }
    void poll()
    const id = window.setInterval(poll, 500)
    return () => {
      cancelled = true
      window.clearInterval(id)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, path])

  async function retry() {
    if (!source.cache) return
    try {
      await source.cache.hardRefresh(path)
    } catch (e) {
      onError(String(e))
    }
  }

  async function seedManually() {
    if (!source.cache) return
    const file = (await pickDeviceFiles())[0]
    if (!file) return
    setSeeding(true)
    try {
      await source.cache.seedFromFile(path, file)
      onCached?.()
    } catch (e) {
      onError(String(e))
    } finally {
      setSeeding(false)
    }
  }

  if (!source.cache) return null
  return (
    <div>
      {bytes !== null && (
        <>
          <div className="modal-field-label">Caching</div>
          {size ? (
            <>
              <div className="progress-bar">
                <div className="progress-bar-fill" style={{ width: `${Math.min(100, (bytes / size) * 100)}%` }} />
              </div>
              <div className="muted">
                {formatBytesExact(bytes)} of {formatBytesExact(size)}
              </div>
            </>
          ) : (
            <div className="muted">{formatBytesExact(bytes)} fetched so far</div>
          )}
        </>
      )}
      {bytes === null && downloadError && (
        <>
          <div className="modal-field-label">Caching failed</div>
          <div className="muted">{downloadError}</div>
          <button type="button" className="link-button" onClick={retry}>
            Retry
          </button>
        </>
      )}
      <div>
        <button type="button" className="link-button" onClick={seedManually} disabled={seeding}>
          {seeding ? 'Caching it manually…' : 'Cache it manually from a file you already have…'}
        </button>
      </div>
    </div>
  )
}
