// `t3i`: a typed proxy over the API Ayran CsDrive WebHost exposes through `window.__TAURI__.core.invoke`,
// plus its events. `invoke`/`invokeWithBytes` stay available for anything not wrapped here.

import * as api from './api'
import { invoke, invokeWithBytes } from './core'
import { on, rememberTabInit } from './events'

export * from './types'

export const t3i = {
  invoke,
  invokeWithBytes,
  ...api,
  tabs: {
    ...api.tabs,
    /** Binds this page to its tab, and feeds `on.tabInitialized`. Attach `on.tabNavigate` first. */
    init: (...args: Parameters<typeof api.tabs.init>) => api.tabs.init(...args).then(rememberTabInit),
  },
  on,
}

export type T3i = typeof t3i
