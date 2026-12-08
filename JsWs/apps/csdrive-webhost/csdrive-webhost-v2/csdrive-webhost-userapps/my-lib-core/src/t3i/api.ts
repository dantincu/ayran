// One typed method per backend command a web app (and so the JS Playground) is granted — every
// `allow-*` permission in `src-tauri/capabilities/user-apps.json`, grouped as the Help tab's API reference
// groups them. Argument names are the commands' own (camelCase, as Tauri expects them).

import { bytesOf, invoke, invokeWithBytes, toBytes, uploadInPieces, type Bytes } from './core'
import type {
  AccountCacheInfo, Appearance, BranchChange, BranchClearScope, BranchInfo, CodeSnippet, ColorMode, CommitReport,
  ConvertResult, CustomTheme, DirEntry, DirEntryDetailed, ExecuteResult, FileInfo, FileRef, FileVersion, FilenAccount,
  FilenEntry, KeyColor, Listing, PickedRoot, RootId, SavedKeyColorList, ScrollNudge, SecondaryWindowRecord, SqlValue,
  SyncingTab, SystemAppInfo, TabGroupRecord, TabInitResponse, TabRecord, TabText, TagRecord, ThemeColors,
  TranscodeAvailability, TranscodeStatus, UserActionLaunch, VersionCheck, VideoPlayability, WindowKind,
} from './types'

/** `branch` in a header: absent means "the account/folder itself". */
function withBranch(fields: Record<string, string>, branch?: number | null): Record<string, string> {
  if (branch !== undefined && branch !== null) fields.branch = String(branch)
  return fields
}

// ── Files (the user folder and picked folders) ─────────────────────────────────

export const fs = {
  readDir: (root: RootId, path: string) => invoke<DirEntry[]>('fs_read_dir', { root, path }),
  readDirDetailed: (root: RootId, path: string) => invoke<DirEntryDetailed[]>('fs_read_dir_detailed', { root, path }),
  stat: (root: RootId, path: string) => invoke<FileInfo>('fs_stat', { root, path }),
  exists: (root: RootId, path: string) => invoke<boolean>('fs_exists', { root, path }),
  readFile: (root: RootId, path: string) => bytesOf(invoke<ArrayBuffer>('fs_read_file', { root, path })),
  readTextFile: async (root: RootId, path: string) => new TextDecoder().decode(await fs.readFile(root, path)),
  /** Creates or replaces a file; its folder must exist. */
  writeFile: (root: RootId, path: string, data: Bytes) => invokeWithBytes('fs_write_file', toBytes(data), { root, path }),
  mkdir: (root: RootId, path: string, recursive = false) => invoke<void>('fs_mkdir', { root, path, recursive }),
  remove: (root: RootId, path: string, recursive = false) => invoke<void>('fs_remove', { root, path, recursive }),
  rename: (root: RootId, from: string, to: string) => invoke<void>('fs_rename', { root, from, to }),
  copy: (fromRoot: RootId, from: string, toRoot: RootId, to: string) => invoke<void>('fs_copy', { fromRoot, from, toRoot, to }),
  /** Uploads a `Blob`/`File` in 4 MiB pieces; the file appears only once complete. */
  upload: (root: RootId, path: string, file: Blob) =>
    uploadInPieces(file, () => invoke<string>('fs_upload_begin', { root, path }), 'fs_upload_chunk', 'fs_upload_finish', 'fs_upload_abort'),
  /** The raw session commands, for driving an upload by hand. */
  uploadBegin: (root: RootId, path: string) => invoke<string>('fs_upload_begin', { root, path }),
  uploadChunk: (id: string, piece: Uint8Array) => invokeWithBytes('fs_upload_chunk', piece, { id }),
  uploadFinish: (id: string) => invoke<void>('fs_upload_finish', { id }),
  uploadAbort: (id: string) => invoke<void>('fs_upload_abort', { id }),
}

export const pickedFolders = {
  /** The OS folder dialog; null if the person cancelled. */
  pick: () => invoke<PickedRoot | null>('pick_folder'),
  list: () => invoke<PickedRoot[]>('list_picked_roots'),
  /** Revokes access at once. */
  remove: (id: string) => invoke<void>('remove_picked_root', { id }),
  /** A stable guid for a root, made the first time it's asked for. */
  rootGuid: (root: RootId) => invoke<string>('root_guid', { root }),
}

// ── SQLite ─────────────────────────────────────────────────────────────────────

export const sqlite = {
  /** Opens (or creates) a .db file; the handle works in this window only. */
  load: (root: RootId, path: string) => invoke<string>('sqlite_load', { root, path }),
  execute: (db: string, query: string, values: SqlValue[] = []) => invoke<ExecuteResult>('sqlite_execute', { db, query, values }),
  select: <Row = Record<string, unknown>>(db: string, query: string, values: SqlValue[] = []) =>
    invoke<Row[]>('sqlite_select', { db, query, values }),
  /** Without `db`: closes every handle of this window. */
  close: (db?: string) => invoke<void>('sqlite_close', { db: db ?? null }),
}

// ── Windows and tabs ───────────────────────────────────────────────────────────

export const tabs = {
  /** Binds this page to the tab waiting for it. Attach a `tab-navigate` listener first. */
  init: (appVersion: number, url = location.href, resourceType: string | null = null) =>
    invoke<TabInitResponse>('init_window_tab', { appVersion, url, resourceType }),
  /** Adds a new tab in this window for another resource, and makes it current. */
  add: (appVersion: number, url: string, resourceType: string | null = null) =>
    invoke<TabInitResponse>('add_window_tab', { appVersion, url, resourceType }),
  /** Replaces the tab's two-line label (send it every time) and optionally the window title, type and id. */
  update: (tabGuid: string, tabText: TabText, opts: { appTitle?: string | null; resourceType?: string | null; resourceId?: string | null } = {}) =>
    invoke<{ topBarHtml: string }>('update_tab_resource', {
      tabGuid,
      tabText,
      appTitle: opts.appTitle ?? null,
      resourceType: opts.resourceType ?? null,
      resourceId: opts.resourceId ?? null,
    }),
  /** Icons for resource types, as `{ type: dataUrlOrSvg }`. */
  submitIcons: (icons: Record<string, string>) => invoke<void>('submit_resource_icons', { icons }),
  activate: (tabGuid: string) => invoke<void>('activate_tab', { tabGuid }),
  close: (tabGuid: string) => invoke<void>('close_tab', { tabGuid }),
  reload: (tabGuid: string) => invoke<void>('reload_tab', { tabGuid }),
  addBlank: (groupGuid: string) => invoke<TabRecord>('add_blank_tab', { groupGuid }),
  clone: (tabGuid: string) => invoke<TabRecord>('clone_tab', { tabGuid }),
  /** Only between windows of the same app. */
  moveToGroup: (tabGuid: string, targetGroupGuid: string) => invoke<void>('move_tab_to_group', { tabGuid, targetGroupGuid }),
  setTopBarHidden: (tabGuid: string, hidden: boolean) => invoke<void>('set_top_bar_hidden', { tabGuid, hidden }),
  createGroup: (windowGuid: string) => invoke<TabGroupRecord>('create_tab_group', { windowGuid }),
  renameGroup: (guid: string, name: string) => invoke<void>('rename_tab_group', { guid, name }),
  deleteGroup: (groupGuid: string) => invoke<void>('delete_tab_group', { groupGuid }),
}

export const windows = {
  list: (kind?: WindowKind) => invoke<SecondaryWindowRecord[]>('list_secondary_windows', { kind: kind ?? null }),
  /** `relativePath`: an html file of the user folder, or `system:<id>` for a system app. `resourceId`
   * (`<relativePath>?…`): the place the first tab starts at. */
  open: (relativePath: string, kind: WindowKind = 'user', resourceId?: string | null) =>
    invoke<SecondaryWindowRecord>('open_new_secondary_window', { relativePath, kind, resourceId: resourceId ?? null }),
  /** An entry without a window (shows as suspended). */
  addEntry: (relativePath: string, kind: WindowKind = 'user') => invoke<SecondaryWindowRecord>('add_secondary_window_entry', { relativePath, kind }),
  reopen: (guid: string) => invoke<void>('reopen_secondary_window', { guid }),
  /** Closes the window only; its entry stays. */
  suspend: (guid: string) => invoke<void>('suspend_secondary_window', { guid }),
  /** Closes the window and removes its entry. */
  close: (guid: string) => invoke<void>('close_secondary_window', { guid }),
  suspendAll: (opts: { kind?: WindowKind; relativePath?: string } = {}) =>
    invoke<void>('suspend_all_secondary_windows', { kind: opts.kind ?? null, relativePath: opts.relativePath ?? null }),
  closeAll: (opts: { kind?: WindowKind; relativePath?: string } = {}) =>
    invoke<void>('close_all_secondary_windows', { kind: opts.kind ?? null, relativePath: opts.relativePath ?? null }),
  focus: (guid: string) => invoke<void>('focus_secondary_window', { guid }),
  reload: (guid: string) => invoke<void>('reload_secondary_window', { guid }),
  focusAdmin: () => invoke<void>('focus_admin_window'),
  /** Undoes one tab switch / link step of this window; false when there was nothing to undo. */
  goBack: () => invoke<boolean>('window_go_back'),
  listSystemApps: () => invoke<SystemAppInfo[]>('list_system_apps'),
  openPdfViewer: (file: FileRef) => invoke<string>('open_pdf_viewer_window', { file }),
}

export const tags = {
  list: (guids: string[]) => invoke<TagRecord[]>('list_tags', { guids }),
  add: (guid: string, text: string, fgColor: string, bgColor: string) => invoke<TagRecord>('add_window_tag', { guid, text, fgColor, bgColor }),
  update: (id: number, text: string, fgColor: string, bgColor: string) => invoke<void>('update_window_tag', { id, text, fgColor, bgColor }),
  reorder: (guid: string, ids: number[]) => invoke<void>('reorder_window_tags', { guid, ids }),
  remove: (id: number) => invoke<void>('remove_window_tag', { id }),
}

// ── External web sites ─────────────────────────────────────────────────────────

export const externalSites = {
  /** Asks the person; the answer comes as `on.externalSiteResponse`. Resolves to the request id. */
  open: (url: string) => invoke<string>('open_external_site', { url }),
  reopen: (guid: string) => invoke<void>('reopen_external_site', { guid }),
  focus: (guid: string) => invoke<void>('focus_external_site', { guid }),
  suspend: (guid: string) => invoke<void>('suspend_external_site', { guid }),
  close: (guid: string) => invoke<void>('close_external_site', { guid }),
}

// ── Filen (live, no cache) ─────────────────────────────────────────────────────

export const filen = {
  listAccounts: () => invoke<FilenAccount[]>('filen_list_accounts'),
  readdir: (userId: number, path: string) => invoke<FilenEntry[]>('filen_readdir', { userId, path }),
  stat: (userId: number, path: string) => invoke<FilenEntry>('filen_stat', { userId, path }),
  readFile: (userId: number, path: string) => bytesOf(invoke<ArrayBuffer>('filen_read_file', { userId, path })),
  readTextFile: async (userId: number, path: string) => new TextDecoder().decode(await filen.readFile(userId, path)),
  writeFile: (userId: number, path: string, data: Bytes) => invokeWithBytes('filen_write_file', toBytes(data), { userId: String(userId), path }),
  /** Recursive. */
  mkdir: (userId: number, path: string) => invoke<void>('filen_mkdir', { userId, path }),
  /** To Filen's trash. */
  rm: (userId: number, path: string) => invoke<void>('filen_rm', { userId, path }),
  /** Also moves. */
  rename: (userId: number, from: string, to: string) => invoke<void>('filen_rename', { userId, from, to }),
}

// ── The Filen cache (branch: null/omitted = the account itself) ────────────────

type Branch = number | null | undefined
const b = (branch: Branch) => branch ?? null

export const filenCache = {
  account: (userId: number) => invoke<AccountCacheInfo>('filen_cache_account', { userId }),
  /** null: never expires (available offline). */
  setInterval: (userId: number, ttlSecs: number | null) => invoke<void>('filen_cache_set_interval', { userId, ttlSecs }),
  clear: (userId: number) => invoke<void>('filen_cache_clear', { userId }),
  list: (userId: number, path: string, branch?: Branch, force = false) => invoke<Listing>('filen_cache_list', { userId, path, branch: b(branch), force }),
  read: (userId: number, path: string, branch?: Branch) => bytesOf(invoke<ArrayBuffer>('filen_cache_read', { userId, path, branch: b(branch) })),
  readText: async (userId: number, path: string, branch?: Branch) => new TextDecoder().decode(await filenCache.read(userId, path, branch)),
  write: (userId: number, path: string, data: Bytes, branch?: Branch) =>
    invokeWithBytes('filen_cache_write', toBytes(data), withBranch({ userId: String(userId), path }, branch)),
  mkdir: (userId: number, path: string, branch?: Branch) => invoke<void>('filen_cache_mkdir', { userId, path, branch: b(branch) }),
  rm: (userId: number, path: string, branch?: Branch) => invoke<void>('filen_cache_rm', { userId, path, branch: b(branch) }),
  rename: (userId: number, from: string, to: string, branch?: Branch) => invoke<void>('filen_cache_rename', { userId, from, to, branch: b(branch) }),
  hardRefresh: (userId: number, path: string) => invoke<void>('filen_cache_hard_refresh', { userId, path }),
  clearItem: (userId: number, path: string) => invoke<void>('filen_cache_clear_item', { userId, path }),
  clearItems: (userId: number, paths: string[], scope: BranchClearScope = { kind: 'accountOnly' }) =>
    invoke<void>('filen_cache_clear_items', { userId, paths, scope }),
  setLocked: (userId: number, path: string, locked: boolean) => invoke<void>('filen_cache_set_locked', { userId, path, locked }),
  downloadProgress: (userId: number, path: string) => invoke<number | null>('filen_cache_download_progress', { userId, path }),
  downloadError: (userId: number, path: string) => invoke<string | null>('filen_cache_download_error', { userId, path }),
  /** Copies a (cached) Filen file into a local root. */
  downloadTo: (userId: number, path: string, root: RootId, dest: string, branch?: Branch) =>
    invoke<void>('filen_cache_download_to', { userId, path, root, dest, branch: b(branch) }),
  /** Uploads a local file (by its root and path) without it passing through the page. */
  uploadFromPath: (userId: number, path: string, root: RootId, source: string, branch?: Branch) =>
    invoke<void>('filen_cache_upload_from_path', { userId, path, root, source, branch: b(branch) }),
  upload: (userId: number, path: string, file: Blob, branch?: Branch) =>
    uploadInPieces(file, () => invoke<string>('filen_cache_upload_begin', { userId, path, branch: b(branch) }),
      'filen_cache_upload_chunk', 'filen_cache_upload_finish', 'filen_cache_upload_abort'),
  /** Caches a file from bytes you already have, with no download (refused if the size doesn't match Filen's). */
  seed: (userId: number, path: string, file: Blob) =>
    uploadInPieces(file, () => invoke<string>('filen_cache_seed_begin', { userId, path }),
      'filen_cache_seed_chunk', 'filen_cache_seed_finish', 'filen_cache_seed_abort'),
  /** Exports to the device; `token` from `device.chooseSaveLocation` on desktop. Resolves to the saved name. */
  export: (userId: number, path: string, name: string, token: string | null = null, branch?: Branch) =>
    invoke<string>('filen_cache_export', { userId, path, name, token, branch: b(branch) }),
  version: (userId: number, path: string, branch?: Branch) => invoke<FileVersion>('filen_cache_version', { userId, path, branch: b(branch) }),
  /** Asks Filen itself whether the file is still the version `base`. */
  checkVersion: (userId: number, path: string, base: FileVersion, branch?: Branch) =>
    invoke<VersionCheck>('filen_cache_check_version', { userId, path, base, branch: b(branch) }),
  rebase: (userId: number, branch: number, path: string) => invoke<void>('filen_cache_rebase', { userId, branch, path }),
  checkout: (userId: number, branch: number, path: string) => invoke<void>('filen_cache_checkout', { userId, branch, path }),
  release: (userId: number, branch: number, path: string) => invoke<void>('filen_cache_release', { userId, branch, path }),
  branches: (userId: number) => invoke<BranchInfo[]>('filen_cache_branches', { userId }),
  createBranch: (userId: number, name: string) => invoke<BranchInfo>('filen_cache_create_branch', { userId, name }),
  branchChanges: (userId: number, branch: number) => invoke<BranchChange[]>('filen_cache_branch_changes', { userId, branch }),
  commitBranch: (userId: number, branch: number, force = false) => invoke<CommitReport>('filen_cache_commit_branch', { userId, branch, force }),
  discardBranch: (userId: number, branch: number) => invoke<void>('filen_cache_discard_branch', { userId, branch }),
  clearBranchCache: (userId: number, branch: number) => invoke<void>('filen_cache_clear_branch_cache', { userId, branch }),
  /** A JPEG, or null when there's none for this version of the file. */
  thumbGet: async (userId: number, path: string, mtimeMs: number, size: number, branch?: Branch) => {
    const bytes = await bytesOf(invoke<ArrayBuffer>('filen_cache_thumb_get', { userId, path, mtimeMs, size, branch: b(branch) }))
    return bytes.length > 0 ? bytes : null
  },
  thumbPut: (userId: number, path: string, mtimeMs: number, size: number, jpeg: Uint8Array, branch?: Branch) =>
    invokeWithBytes('filen_cache_thumb_put', jpeg, withBranch({ userId: String(userId), path, mtimeMs: String(mtimeMs), size: String(size) }, branch)),
}

// ── Branches of a folder of this device ────────────────────────────────────────

export const localBranches = {
  list: (root: RootId) => invoke<BranchInfo[]>('local_branches', { root }),
  create: (root: RootId, name: string) => invoke<BranchInfo>('local_branch_create', { root, name }),
  changes: (root: RootId, branch: number) => invoke<BranchChange[]>('local_branch_changes', { root, branch }),
  commit: (root: RootId, branch: number, force = false) => invoke<CommitReport>('local_branch_commit', { root, branch, force }),
  discard: (root: RootId, branch: number) => invoke<void>('local_branch_discard', { root, branch }),
  clearCache: (root: RootId, branch: number) => invoke<void>('local_branch_clear_cache', { root, branch }),
  listDir: (root: RootId, branch: number, path: string) => invoke<Listing>('local_branch_list', { root, branch, path }),
  read: (root: RootId, branch: number, path: string) => bytesOf(invoke<ArrayBuffer>('local_branch_read', { root, branch, path })),
  readText: async (root: RootId, branch: number, path: string) => new TextDecoder().decode(await localBranches.read(root, branch, path)),
  write: (root: RootId, branch: number, path: string, data: Bytes) =>
    invokeWithBytes('local_branch_write', toBytes(data), { root, branch: String(branch), path }),
  /** Pieces go through `fs_upload_chunk`, as in the app itself. */
  upload: (root: RootId, branch: number, path: string, file: Blob) =>
    uploadInPieces(file, () => invoke<string>('local_branch_upload_begin', { root, branch, path }),
      'fs_upload_chunk', 'local_branch_upload_finish', 'fs_upload_abort'),
  mkdir: (root: RootId, branch: number, path: string) => invoke<void>('local_branch_mkdir', { root, branch, path }),
  rm: (root: RootId, branch: number, path: string) => invoke<void>('local_branch_rm', { root, branch, path }),
  rename: (root: RootId, branch: number, from: string, to: string) => invoke<void>('local_branch_rename', { root, branch, from, to }),
  /** Puts a local file (another root and path) into the branch. */
  putFromPath: (root: RootId, branch: number, path: string, fromRoot: RootId, source: string) =>
    invoke<void>('local_branch_put_from_path', { root, branch, path, fromRoot, source }),
  /** Copies a file as the branch has it into a local root. */
  copyTo: (root: RootId, branch: number, path: string, toRoot: RootId, dest: string) =>
    invoke<void>('local_branch_copy_to', { root, branch, path, toRoot, dest }),
  export: (root: RootId, branch: number, path: string, name: string, token: string | null = null) =>
    invoke<string>('local_branch_export', { root, branch, path, name, token }),
  version: (root: RootId, path: string, branch?: Branch) => invoke<FileVersion>('local_branch_version', { root, path, branch: b(branch) }),
  checkVersion: (root: RootId, path: string, base: FileVersion) => invoke<VersionCheck>('local_branch_check_version', { root, path, base }),
  rebase: (root: RootId, branch: number, path: string) => invoke<void>('local_branch_rebase', { root, branch, path }),
  checkout: (root: RootId, branch: number, path: string) => invoke<void>('local_branch_checkout', { root, branch, path }),
  release: (root: RootId, branch: number, path: string) => invoke<void>('local_branch_release', { root, branch, path }),
  thumbGet: async (root: RootId, path: string, mtimeMs: number, size: number, branch?: Branch) => {
    const bytes = await bytesOf(invoke<ArrayBuffer>('local_thumb_get', { root, path, mtimeMs, size, branch: b(branch) }))
    return bytes.length > 0 ? bytes : null
  },
  thumbPut: (root: RootId, path: string, mtimeMs: number, size: number, jpeg: Uint8Array, branch?: Branch) =>
    invokeWithBytes('local_thumb_put', jpeg, withBranch({ root, path, mtimeMs: String(mtimeMs), size: String(size) }, branch)),
}

// ── The app's own clipboard (a stack shared by every window) ───────────────────

export const clipboard = {
  /** Top (most recent) first. */
  list: () => invoke<string[]>('internal_clipboard_list'),
  /** The top entry, without removing it. */
  peek: () => invoke<string | null>('internal_clipboard_peek'),
  push: (text: string) => invoke<void>('internal_clipboard_push', { text }),
  pop: () => invoke<string | null>('internal_clipboard_pop'),
  setAll: (entries: string[]) => invoke<void>('internal_clipboard_set_all', { entries }),
  clear: () => invoke<void>('internal_clipboard_clear'),
}

// ── Appearance ─────────────────────────────────────────────────────────────────

export const appearance = {
  get: () => invoke<Appearance>('get_appearance'),
  set: (theme: string, mode: ColorMode) => invoke<Appearance>('set_appearance', { theme, mode }),
  listThemes: () => invoke<string[]>('list_themes'),
  listCustomThemes: () => invoke<CustomTheme[]>('list_custom_themes'),
  saveCustomTheme: (name: string, light: ThemeColors, dark: ThemeColors) => invoke<CustomTheme>('save_custom_theme', { name, light, dark }),
  deleteCustomTheme: (id: string) => invoke<void>('delete_custom_theme', { id }),
  keyColors: () => invoke<KeyColor[]>('get_key_colors'),
  defaultKeyColors: () => invoke<KeyColor[]>('get_default_key_colors'),
  savedKeyColorLists: () => invoke<SavedKeyColorList[]>('list_saved_key_color_lists'),
}

// ── State and settings ─────────────────────────────────────────────────────────

/** Parses a stored JSON string; null when nothing is stored. */
function parsed<T>(p: Promise<string | null>): Promise<T | null> {
  return p.then((v) => (v === null ? null : (JSON.parse(v) as T)))
}

export const state = {
  /** This app's own state (raw JSON string). */
  getRaw: (key: string) => invoke<string | null>('get_app_state', { key }),
  setRaw: (key: string, value: string) => invoke<void>('set_app_state', { key, value }),
  get: <T>(key: string) => parsed<T>(state.getRaw(key)),
  set: (key: string, value: unknown) => state.setRaw(key, JSON.stringify(value)),
  /** This window's own state, gone with its entry. */
  getWindowRaw: (key: string) => invoke<string | null>('get_window_state', { key }),
  setWindowRaw: (key: string, value: string) => invoke<void>('set_window_state', { key, value }),
  getWindow: <T>(key: string) => parsed<T>(state.getWindowRaw(key)),
  setWindow: (key: string, value: unknown) => state.setWindowRaw(key, JSON.stringify(value)),
}

export const settings = {
  /** A preference shared by every app (`listPageSize`, `editor.wrapLines`, `ayranGlobal.name`…). */
  get: (key: string) => invoke<string | null>('get_global_setting', { key }),
  /** Refuses the keys only the admin-app may set (`appearance.*`, `ayranTag.*`, `ayranGlobal.*`…). */
  set: (key: string, value: string) => invoke<void>('set_global_setting', { key, value }),
}

// ── Exporting to the device ────────────────────────────────────────────────────

export const device = {
  /** Desktop: the native "save as"; resolves to a one-time token, or null when cancelled. */
  chooseSaveLocation: (name: string) => invoke<string | null>('choose_save_location', { name }),
  /** Writes bytes under `name` (with the desktop token; Android asks and saves to Downloads). Resolves to the saved name. */
  save: (name: string, data: Bytes, token: string | null = null) => {
    const fields: Record<string, string> = { name }
    if (token) fields.token = token
    return invokeWithBytes<string>('save_to_device', toBytes(data), fields)
  },
  /** Exports a local file without it passing through the page. */
  exportLocalFile: (root: RootId, path: string, name: string, token: string | null = null) =>
    invoke<string>('export_local_file', { root, path, name, token }),
}

// ── Dialogs (native, under the app's prompt rules) ─────────────────────────────

export const dialogs = {
  confirm: (message: string) => invoke<boolean>('confirm_dialog', { message }),
  alert: (message: string) => invoke<void>('alert_dialog', { message }),
}

// ── Code snippets ──────────────────────────────────────────────────────────────

export const snippets = {
  get: () => invoke<CodeSnippet[]>('get_code_snippets'),
}

// ── Conversions (Windows desktop only for video/audio) ─────────────────────────

export const convert = {
  pdfToHtml: (root: RootId, path: string, opts: { perPage?: boolean; embedImages?: boolean; overwrite?: boolean } = {}) =>
    invoke<ConvertResult>('pdf_convert_to_html', {
      root, path, perPage: opts.perPage ?? false, embedImages: opts.embedImages ?? true, overwrite: opts.overwrite ?? false,
    }),
  /** One html file, or every html file directly inside a folder. */
  htmlToMarkdown: (root: RootId, path: string, overwrite = false) => invoke<ConvertResult>('html_convert_to_markdown', { root, path, overwrite }),
  videoPlayability: (root: RootId, path: string) => invoke<VideoPlayability>('video_playability', { root, path }),
  videoBegin: (root: RootId, path: string) => invoke<string>('video_transcode_begin', { root, path }),
  videoProgress: (jobId: string) => invoke<TranscodeStatus>('video_transcode_progress', { jobId }),
  videoStatus: (root: RootId, path: string) => invoke<TranscodeAvailability>('video_transcode_status', { root, path }),
  videoDelete: (root: RootId, path: string) => invoke<void>('video_transcode_delete', { root, path }),
  videoExport: (root: RootId, path: string, name: string, token: string | null = null) =>
    invoke<string>('video_transcode_export', { root, path, name, token }),
  audioBegin: (root: RootId, path: string) => invoke<string>('audio_transcode_begin', { root, path }),
  audioProgress: (jobId: string) => invoke<TranscodeStatus>('audio_transcode_progress', { jobId }),
  audioStatus: (root: RootId, path: string) => invoke<TranscodeAvailability>('audio_transcode_status', { root, path }),
  audioDelete: (root: RootId, path: string) => invoke<void>('audio_transcode_delete', { root, path }),
  audioExport: (root: RootId, path: string, name: string, token: string | null = null) =>
    invoke<string>('audio_transcode_export', { root, path, name, token }),
}

// ── Notes-related pages ────────────────────────────────────────────────────────

export const notes = {
  /** The address to load a picture/video/sound at. */
  mediaUrl: (file: FileRef) => invoke<string>('media_url', { file }),
  openFileAsWebApp: (file: FileRef) => invoke<string>('open_file_as_web_app', { file }),
  /** From a page opened via Notes: a sibling page, relative to this page's own address. */
  openRelatedWebApp: (path: string) => invoke<string>('open_related_web_app', { path }),
  openNoteTab: (file: FileRef, sync = true, newWindow = false) => invoke<string>('open_note_tab', { file, sync, newWindow }),
  noteTabState: (file: FileRef) => invoke<SyncingTab | null>('note_tab_state', { file }),
  noteTabAction: (file: FileRef, action: 'show' | 'suspend' | 'close') => invoke<void>('note_tab_action', { file, action }),
  /** Reloads the windows whose syncing tab shows `file`; resolves to how many. */
  notifyFileSaved: (file: FileRef) => invoke<number>('notify_file_saved', { file }),
  syncScrollToLine: (file: FileRef, line: number) => invoke<void>('sync_scroll_to_line', { file, line }),
  syncScrollNudge: (file: FileRef, direction: ScrollNudge) => invoke<void>('sync_scroll_nudge', { file, direction }),
  syncRefreshWithoutScroll: (file: FileRef) => invoke<number>('sync_refresh_without_scroll', { file }),
  syncShowTopBar: (file: FileRef) => invoke<number>('sync_show_top_bar', { file }),
}

export const userAction = {
  launch: (file: FileRef, resourceId: string, context: unknown = { kind: 'button' }) =>
    invoke<void>('user_action_launch', { file, resourceId, context }),
  close: () => invoke<void>('user_action_close'),
  /** Whether this window's User Action window is open. */
  status: () => invoke<boolean>('user_action_status'),
  /** In the User Action window: the last launch it was told of. */
  context: () => invoke<UserActionLaunch | null>('user_action_context'),
  scopeLeft: (resourceId: string, now: string) => invoke<void>('user_action_scope_left', { resourceId, now }),
}
