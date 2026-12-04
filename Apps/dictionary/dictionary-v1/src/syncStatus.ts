// How the Filen side is doing, for every screen: each change made here is done in Filen right after it
// (see src-tauri/src/autosync.rs), and each outcome arrives as a `sync-status` event. Kept in memory only.
import { useSyncExternalStore } from 'react'
import { api, type SyncStatus } from './api.ts'

interface SyncState {
  /** The latest status (null: nothing has happened yet). */
  status: SyncStatus | null
  /** Goes up whenever Filen brought changes here: screens showing data reload when it does. */
  dataVersion: number
  /** Conflicts not acknowledged yet. */
  conflicts: string[]
}

let state: SyncState = { status: null, dataVersion: 0, conflicts: [] }
const listeners = new Set<() => void>()

function set(next: SyncState) {
  state = next
  listeners.forEach((listener) => listener())
}

void api.onSyncStatus((status) =>
  set({
    status,
    dataVersion: state.dataVersion + (status.changedHere ? 1 : 0),
    conflicts: status.conflicts.length > 0 ? [...state.conflicts, ...status.conflicts] : state.conflicts,
  }),
)

export function dismissConflicts() {
  set({ ...state, conflicts: [] })
}

export function useSyncState(): SyncState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => state,
  )
}

/** For screens that show data: changes when a sync or a change done in Filen brought changes here. */
export function useDataVersion(): number {
  return useSyncState().dataVersion
}
