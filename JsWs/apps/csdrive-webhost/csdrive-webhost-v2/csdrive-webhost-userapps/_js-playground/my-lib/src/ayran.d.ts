/**
 * Types for the `window.ayran` namespace object as the JS Playground page sees it.
 *
 * The namespace's name is configurable from the admin-app's Settings ("Markdown: the ayran global object");
 * `ayran` is the default. If you rename it there, rename the `ayran` property below to match.
 *
 * Mirrors what `JsPlaygroundApp.tsx` puts on the namespace — keep the two in step by hand.
 */

export {}

declare global {
  /** The JS Playground's own helpers, available to the editor's code and to every profile. */
  interface AyranJsPlayground {
    /**
     * Runs a string of JavaScript as a fresh, top-level classic script (not `eval`: no access to the caller's
     * locals, no return value). Replaces whatever script it most recently ran; never clears the output pane.
     */
    run(code: string): void

    /**
     * Reads a local file as text. `root` is `'user'` for the user folder, or a picked folder's opaque id;
     * `path` is relative to that root (e.g. `'scripts/util.js'`).
     */
    readFile(root: string, path: string): Promise<string>

    /** Reads a file of a connected Filen account as text. `path` is the path in the drive (e.g. `'/a/b.js'`). */
    readFilenFile(userId: number, path: string): Promise<string>
  }

  /** The shared `window.ayran` namespace. Members are present only on the pages that define them. */
  interface AyranNamespace {
    /** Present in the JS Playground window. */
    jsPlayground?: AyranJsPlayground

    /** Present in a markdown / note page opened as a web app (not in the JS Playground). */
    events?: {
      /** Called with the page's `init_window_tab` answer — at once if it already arrived. */
      onTabInitialized(callback: (tab: unknown) => void): void
    }

    [member: string]: unknown
  }

  interface Window {
    ayran?: AyranNamespace
  }

  // eslint-disable-next-line no-var
  var ayran: AyranNamespace | undefined
}
