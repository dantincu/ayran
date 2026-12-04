// The low-level part: calling a command, sending bytes, and uploading a big file in pieces.

const tauri = () => {
  const t = window.__TAURI__
  if (!t) throw new Error('window.__TAURI__ is not available on this page.')
  return t
}

/** Calls a backend command, exactly like `window.__TAURI__.core.invoke`. */
export function invoke<T = unknown>(cmd: string, args?: unknown, options?: { headers?: Record<string, string> }): Promise<T> {
  return tauri().core.invoke(cmd, args, options) as Promise<T>
}

const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)

/** Calls a command that takes raw bytes: on desktop the bytes are the request body and `fields` go as
 * percent-encoded headers; on Android (whose webview can't send a raw body) everything goes as JSON with the
 * bytes base64-encoded under `data` — the same rule the app's own `invokeWithBytes` follows. */
export async function invokeWithBytes<T = void>(cmd: string, bytes: Uint8Array, fields: Record<string, string>): Promise<T> {
  if (isMobile) return invoke<T>(cmd, { ...fields, data: await toBase64(bytes) })
  const headers = Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, encodeURIComponent(v)]))
  return invoke<T>(cmd, bytes, { headers })
}

function toBase64(bytes: Uint8Array): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',', 2)[1] ?? '')
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(new Blob([bytes as BlobPart]))
  })
}

/** Anything that can be sent as a file's content. */
export type Bytes = Uint8Array | ArrayBuffer | string

export function toBytes(data: Bytes): Uint8Array {
  if (typeof data === 'string') return new TextEncoder().encode(data)
  return data instanceof Uint8Array ? data : new Uint8Array(data)
}

/** The size of one upload piece (matches the app's own). */
export const UPLOAD_PIECE = 4 * 1024 * 1024

/** Sends a `Blob`/`File` through a begin → chunk… → finish session, aborting it on failure. */
export async function uploadInPieces(
  file: Blob,
  begin: () => Promise<string>,
  chunkCommand: string,
  finishCommand: string,
  abortCommand: string | null,
): Promise<void> {
  const id = await begin()
  try {
    for (let at = 0; at < file.size; at += UPLOAD_PIECE) {
      const piece = new Uint8Array(await file.slice(at, at + UPLOAD_PIECE).arrayBuffer())
      await invokeWithBytes(chunkCommand, piece, { id })
    }
    await invoke(finishCommand, { id })
  } catch (e) {
    if (abortCommand) await invoke(abortCommand, { id }).catch(() => {})
    throw e
  }
}

/** A command answering raw bytes comes back as an `ArrayBuffer`; this makes it a `Uint8Array`. */
export async function bytesOf(p: Promise<ArrayBuffer>): Promise<Uint8Array> {
  return new Uint8Array(await p)
}

/** Listens to an event sent to *this* window only (never the global `listen`, which also hears events
 * meant for other windows). */
export function listenHere<T>(event: string, handler: (payload: T) => void): Promise<() => void> {
  return tauri().webviewWindow.getCurrentWebviewWindow().listen(event, (e: { payload: T }) => handler(e.payload))
}

/** Listens to an app-wide event (one the backend broadcasts to every window). */
export function listenGlobal<T>(event: string, handler: (payload: T) => void): Promise<() => void> {
  return tauri().event.listen(event, (e: { payload: T }) => handler(e.payload))
}
