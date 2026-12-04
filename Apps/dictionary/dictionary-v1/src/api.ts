// Every call to the Rust side. Nothing is kept in the webview's own storage: the data is in the
// data folder's files, the rest in the app data folder (see src-tauri/src/lib.rs).
import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'

export interface Language {
  index: number
  name: string
  code: string
  entryCount: number
  problem: string | null
}

export interface EntrySummary {
  file: string
  word: string
}

export interface Entry {
  file: string
  word: string
  description: string
}

export interface SettingsInfo {
  dataFolder: string
  isDefaultFolder: boolean
  remoteFolder: string
  account: string | null
  platform: string
}

export interface SyncReport {
  languages: number
  uploaded: number
  downloaded: number
  deletedHere: number
  deletedInFilen: number
  conflicts: string[]
  errors: string[]
}

/** How the last Filen operation went: a change done in Filen as it's made, or a sync. */
export interface SyncStatus {
  state: 'syncing' | 'synced' | 'failed'
  message: string | null
  /** Entries changed on two devices, kept twice. */
  conflicts: string[]
  /** The data folder changed, so screens should reload. */
  changedHere: boolean
}

export const api = {
  getSettings: () => invoke<SettingsInfo>('get_settings'),
  pickDataFolder: () => invoke<string | null>('pick_data_folder'),
  setDataFolder: (path: string | null) => invoke<SettingsInfo>('set_data_folder', { path }),
  setRemoteFolder: (path: string) => invoke<SettingsInfo>('set_remote_folder', { path }),
  filenLogin: (email: string, password: string, twoFactorCode: string | null) =>
    invoke<SettingsInfo>('filen_login', { email, password, twoFactorCode }),
  filenLogout: () => invoke<SettingsInfo>('filen_logout'),

  listLanguages: () => invoke<Language[]>('list_languages'),
  createLanguage: (name: string, code: string) => invoke<number>('create_language', { name, code }),
  updateLanguage: (index: number, name: string, code: string) => invoke<void>('update_language', { index, name, code }),
  deleteLanguage: (index: number) => invoke<void>('delete_language', { index }),

  listEntries: (index: number) => invoke<EntrySummary[]>('list_entries', { index }),
  searchEntries: (index: number, query: string, inDescriptions: boolean) =>
    invoke<string[]>('search_entries', { index, query, inDescriptions }),
  readEntry: (index: number, file: string) => invoke<Entry>('read_entry', { index, file }),
  saveEntry: (index: number, file: string | null, word: string, description: string) =>
    invoke<string>('save_entry', { index, file, word, description }),
  deleteEntry: (index: number, file: string) => invoke<void>('delete_entry', { index, file }),

  sync: (indexes: number[] | null) => invoke<SyncReport>('sync', { indexes }),
  onSyncProgress: (handler: (message: string) => void): Promise<UnlistenFn> =>
    listen<string>('sync-progress', (event) => handler(event.payload)),
  onSyncStatus: (handler: (status: SyncStatus) => void): Promise<UnlistenFn> =>
    listen<SyncStatus>('sync-status', (event) => handler(event.payload)),
}

/** A Rust error (always a string) or anything else, as text to show. */
export function errorText(error: unknown): string {
  return typeof error === 'string' ? error : error instanceof Error ? error.message : String(error)
}
