export {}

declare global {
    /** The typed proxy over the app's backend API — see `src/t3i/`. */
    type TauriApi = import('./t3i').T3i;

    interface MyLibData extends any {
        l: any,
        t: any,
        s: {
            main: FilesSource | null;
        }
    }

    interface MyLibLocalData extends any {
    }

    interface MyLibDataIntf<TData> {
        data: TData;
        load: () => Promise<void>;
        update: () => Promise<void>;
    }

    interface FilesSource {
        id: string,
        kind: 'local' | 'filen',
        label: string
    }

    interface MyFileSources {
        main: FilesSource | null;
        all: FilesSource[];
    }

    /** Contains the notes api — the Notes app's own notes logic, see `src/notes.ts`. */
    type NotesApi = import('./notes').NotesApiType

    interface MyNotesApi {

    }

    interface MyLibNamespace {
        jspg?: AyranJsPlayground;
        t3i: TauriApi;
        myData: MyLibDataIntf<MyLibData>;
        d: (callback?: ((data: MyLibData, update: () => Promise<void>) => void) | null) => MyLibData;
        myLocalData: MyLibDataIntf<MyLibLocalData>;
        ld: (callback?: ((data: MyLibLocalData, update: () => Promise<void>) => void) | null) => MyLibLocalData;
        notes: NotesApi;
        n: MyNotesApi;
        tmp: any;
        s: MyFileSources;
        cons?: AyranPlaygroundConsole;
    }
    
    interface Window {
      $a?: MyLibNamespace
    }

    // eslint-disable-next-line no-var
    var $a: MyLibNamespace | undefined
}