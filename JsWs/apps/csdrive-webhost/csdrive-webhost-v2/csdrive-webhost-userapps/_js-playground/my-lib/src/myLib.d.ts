export {}

declare global {
    /** The typed proxy over the app's backend API — see `src/t3i/`. */
    type TauriApi = import('./t3i').T3i;

    interface FilesSource {
        id: string,
        kind: 'local' | 'filen',
        label: string
    }

    interface MyFileSources {
        main: FilesSource | null;
        all: FilesSource[];
    }

    interface MyLibRemoteData extends any {
        tmp: any;
    }

    interface MyLibLocalData extends any {
        tmp: any;
        s: MyFileSources;
    }

    interface MyLibDataIntf<TData> {
        load: () => Promise<TData>;
        update: (data: TData) => Promise<void>;
    }

    /** Contains the notes api — the Notes app's own notes logic, see `src/notes.ts`. */
    type NotesApi = import('./notes').NotesApiType

    interface MyNotesApi {
        loadAncestors: ($s: FileSource, $p: string) => Promise<NoteRef[]>;
        list: ($s: FileSource, $p: string, opts?: {
                print?: boolean | null;
                expandPrintTo?: number | null;
                select?: ((descs: NoteRef[]) => {
                    [idx: string]: any;
                } | any) | null;
                logArgs?: ((descsMap: ({
                    [idx: string]: any;
                } | any)) => any[]) | null;
                afterLoad?: ((descs: (NoteRef | any)[]) => Promise<void>) | null;
            } | null) => Promise<void>;
    }

    interface MyLibNamespace {
        jspg?: AyranJsPlayground;
        t3i: TauriApi;
        myRemoteData: MyLibDataIntf<MyLibRemoteData>;
        rd: (callback?: ((data: MyLibRemoteData, update: (data: MyLibRemoteData) => Promise<void>) => void) | null) => Promise<MyLibRemoteData>;
        myLocalData: MyLibDataIntf<MyLibLocalData>;
        ld: (callback?: ((data: MyLibLocalData, update: (data: MyLibLocalData) => Promise<void>) => void) | null) => Promise<MyLibLocalData>;
        notes: NotesApi;
        n: MyNotesApi;
        tmp: any;
        cons?: AyranPlaygroundConsole;
        aw: <T>(val: T, callback: (val: T) => void) => T;
        w: <TIn, TOut = any>(inVal: TIn, callback: (inVal: TIn) => TOut) => TOut;
    }
    
    interface Window {
      $a?: MyLibNamespace
    }

    // eslint-disable-next-line no-var
    var $a: MyLibNamespace | undefined
}