declare module '*.css' {
  const text: string
  export default text
}

interface Window {
  __TAURI__?: {
    core: { invoke: (cmd: string, args?: Record<string, unknown>) => Promise<any> }
    webviewWindow?: { getCurrentWebviewWindow: () => { listen: (event: string, cb: (e: { payload: any }) => void) => Promise<unknown> } }
  }
}
