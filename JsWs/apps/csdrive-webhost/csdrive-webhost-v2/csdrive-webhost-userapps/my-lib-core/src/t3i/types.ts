// The shapes Ayran CsDrive WebHost's backend sends and accepts. Kept in step by hand with the app's own
// definitions (`csdrive-webhost-tauriapp/src/lib/*.ts`, `src/system/notes/sources.ts` and the Rust structs).

// ── Files ──────────────────────────────────────────────────────────────────────

/** `'user'` (the user folder) or the opaque id of a folder the person picked. */
export type RootId = string

export interface DirEntry {
  name: string
  isDirectory: boolean
  isFile: boolean
  isSymlink: boolean
}

export interface DirEntryDetailed extends DirEntry {
  size: number | null
  mtimeMs: number | null
  createdMs: number | null
}

export interface FileInfo {
  isFile: boolean
  isDirectory: boolean
  isSymlink: boolean
  size: number
  mtimeMs: number | null
}

export interface PickedRoot {
  id: string
  label: string
}

/** A file anywhere the app can reach — what the Notes-related commands and `media_url` take. */
export interface FileRef {
  storage: 'UserFolder' | 'DeviceFolder' | 'FilenCloud'
  /** For `DeviceFolder`: the picked folder's id (`UserFolder` needs none). */
  root?: string
  /** For `FilenCloud`. */
  userId?: number
  /** For `FilenCloud`: a branch index, or null for the account itself. */
  branch?: number | null
  /** Relative to the root, or (Filen) an absolute drive path. */
  path: string
}

// ── SQLite ─────────────────────────────────────────────────────────────────────

export type SqlValue = string | number | boolean | null | number[]

export interface ExecuteResult {
  rowsAffected: number
  lastInsertId: number
}

// ── Windows, tabs, tags ────────────────────────────────────────────────────────

export type WindowKind = 'user' | 'system'

export interface TagRecord {
  id: number
  guid: string
  text: string
  fgColor: string
  bgColor: string
}

export interface TabTextSpan {
  text: string
  bold?: boolean
  italic?: boolean
  mono?: boolean
}

export interface TabText {
  firstRow: TabTextSpan[]
  secondRow: TabTextSpan[]
}

export interface ExternalPageRecord {
  guid: string
  tabGuid: string
  windowGuid: string
  initialUrl: string
  url: string
  title: string | null
  createdAt: number
  isOpen: boolean
  tags: TagRecord[]
}

export interface OpenedAppRecord {
  guid: string
  kind: WindowKind
  relativePath: string
  path: string
  storage: 'UserFolder' | 'DeviceFolder' | 'FilenCloud'
  createdAt: number
  isOpen: boolean
  tabText: TabText | null
  tags: TagRecord[]
}

export interface TabRecord {
  guid: string
  appTitle?: string | null
  groupGuid: string
  windowGuid: string
  relativePath: string
  appVersion: number
  resourceId: string
  resourceType: string | null
  icon: string | null
  tabText: TabText | null
  createdAt: number
  tags: TagRecord[]
  externalPages: ExternalPageRecord[]
  openedApps: OpenedAppRecord[]
  showing: boolean
}

export interface TabGroupRecord {
  guid: string
  windowGuid: string
  createdAt: number
  name: string | null
  tags: TagRecord[]
  tabs: TabRecord[]
}

export interface SecondaryWindowRecord {
  guid: string
  kind: WindowKind
  relativePath: string
  createdAt: number
  isOpen: boolean
  tags: TagRecord[]
  tabGroups: TabGroupRecord[]
}

export interface CodeSnippet {
  code: string
  type: 'css' | 'html' | 'javascript'
}

export interface TabInitResponse {
  tabGuid: string
  resourceId: string
  relativePath: string
  openedBy: 'AdminApp' | 'NotesApp'
  role?: string
  storage: 'UserFolder' | 'DeviceFolder' | 'FilenCloud' | 'Bundled'
  filen?: { accountId: number; email: string; branch: string | null; branchIndex?: number | null } | null
  codeSnippets?: CodeSnippet[]
  topBarHtml: string
  topBarHidden: boolean
}

export interface SystemAppInfo {
  id: string
  name: string
  relativePath: string
}

// ── Filen and the cache ────────────────────────────────────────────────────────

export interface FilenAccount {
  userId: number
  email: string
}

export interface FilenEntry {
  id: string
  name: string
  isDirectory: boolean
  size: number | null
  mtimeMs: number | null
}

export interface CacheEntry {
  /** Filen's id — none for something that only exists in a branch so far. */
  id: string | null
  name: string
  isDirectory: boolean
  size: number | null
  mtimeMs: number | null
  cached: boolean
  locked: boolean
  /** In a branch: `'put'`, `'mkdir'` or `'checkout'`. */
  changed: string | null
}

export interface Listing {
  entries: CacheEntry[]
  fetchedAt: number
  /** Expired, but Filen couldn't be reached, so it's shown as it was. */
  stale: boolean
}

export interface AccountCacheInfo {
  userId: number
  email: string
  /** null: never expires (available offline). */
  ttlSecs: number | null
  folder: string
}

export interface FileVersion {
  exists: boolean
  size: number | null
  mtimeMs: number | null
}

export interface VersionCheck {
  upToDate: boolean
  problem: string | null
  current: FileVersion
}

export interface BranchInfo {
  index: number
  name: string
  createdAt: number
  changes: number
}

export interface BranchChange {
  path: string
  kind: 'put' | 'mkdir' | 'delete' | 'checkout'
  isNew: boolean
}

export interface CommitReport {
  committed: boolean
  applied: number
  conflicts: string[]
}

export type BranchClearScope = { kind: 'accountOnly' } | { kind: 'current'; branch: number } | { kind: 'all' }

// ── Appearance ─────────────────────────────────────────────────────────────────

export type ColorMode = 'system' | 'light' | 'dark'

export interface ThemeColors {
  bg: string
  fg: string
  muted: string
  border: string
  accent: string
  accentFg: string
  accentText: string
  panel: string
  hover: string
}

export interface GeneratedPalette {
  keyIndex: number
  light: ThemeColors
  dark: ThemeColors
}

export interface CustomTheme {
  id: string
  name: string
  light: ThemeColors
  dark: ThemeColors
}

export interface KeyColor {
  name: string
  color: string
}

export interface SavedKeyColorList {
  id: string
  name: string
  colors: KeyColor[]
}

export interface Appearance {
  theme: string
  mode: ColorMode
  rotation: unknown
  generated: GeneratedPalette | null
  previousGenerated: GeneratedPalette | null
  custom: CustomTheme | null
}

// ── Media, conversions ─────────────────────────────────────────────────────────

export interface TranscodeStatus {
  percent: number
  done: boolean
  error: string | null
  /** Set once `done` with no error: point a `<video>`/`<audio>` at it. */
  url: string | null
}

export interface TranscodeAvailability {
  cached: boolean
  url: string | null
}

export interface VideoPlayability {
  videoCodec: string | null
  audioCodec: string | null
  playable: boolean
}

export interface ConvertResult {
  filesWritten: string[]
}

// ── Notes, User Action ─────────────────────────────────────────────────────────

export interface SyncingTab {
  tabGuid: string
  showing: boolean
}

export type ScrollNudge = 'up' | 'down' | 'pageUp' | 'pageDown'

export interface UserActionLaunch {
  resourceId: string
  context: unknown
  launchedAt: number
}

// ── Events ─────────────────────────────────────────────────────────────────────

export interface ExternalSiteResponse {
  requestId: string
  url: string
  confirmed: boolean
  pageGuid: string | null
  error: string | null
}

export interface ExternalSiteChanged {
  pageGuid: string
  url: string
  initialUrl: string
  title: string | null
}

export interface AppearanceChanged extends Appearance {
  dark: boolean
}

/** Stops listening. */
export type Unlisten = () => void
