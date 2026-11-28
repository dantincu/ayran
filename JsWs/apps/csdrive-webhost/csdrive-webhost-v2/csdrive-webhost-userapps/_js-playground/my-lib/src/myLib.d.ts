export {}

declare global {
    /** The typed proxy over the app's backend API — see `src/t3i/`. */
    type TauriApi = import('./t3i').T3i

    interface MyLibNamespace {
        jspg?: AyranJsPlayground;
        t3i: TauriApi
    }
    
    interface Window {
      $a?: MyLibNamespace
    }

    // eslint-disable-next-line no-var
    var $a: MyLibNamespace | undefined
}