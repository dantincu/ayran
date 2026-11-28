export {}

declare global {
    interface TauriNamespace {
    }
    
    interface Window {
      __TAURI__?: TauriNamespace & any
    }
}