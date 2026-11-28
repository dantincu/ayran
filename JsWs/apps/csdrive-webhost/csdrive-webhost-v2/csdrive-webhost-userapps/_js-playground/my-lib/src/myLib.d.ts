export {}

declare global {
    /** The typed proxy over the app's backend API — see `src/t3i/`. */
    type TauriApi = import('./t3i').T3i;

    interface MyLibData extends any {
    }

    interface MyLibDataIntf {
        data: MyLibData;
        load: () => Promise<void>;
        update: () => Promise<void>;
    }

    /** Contains the notes api */
    interface NotesApi {

    }

    interface MyNotesApi {

    }

    interface MyLibNamespace {
        jspg?: AyranJsPlayground;
        t3i: TauriApi;
        myData: MyLibDataIntf;
        d: (callback?: ((data: MyLibData, update: () => Promise<void>) => void) | null) => MyLibData;
        notes: NotesApi;
        n: MyNotesApi;
    }
    
    interface Window {
      $a?: MyLibNamespace
    }

    // eslint-disable-next-line no-var
    var $a: MyLibNamespace | undefined
}