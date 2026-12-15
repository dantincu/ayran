import { type FileSource, type FilenAccountInfo } from '@app/system/notes/sources'
import type { ParsedInput, PgArgsType } from "./inputParser";
import type { MyToolsCoreType } from "./MyToolsCore";
import type { SecondaryWindowRecord } from "./t3i";
import type { UtilityCore, UtilityCoreType } from "./UtilityCore";

export {}

declare global {
    /** The typed proxy over the app's backend API — see `src/t3i/`. */
    type TauriApi = import('./t3i').T3i;
    type 

    interface FilesSource {
        id: string,
        kind: 'local' | 'filen',
        label: string
    }

    interface MyFileSources {
        main: FilesSource | null;
        all: FilesSource[];
    }

    interface MyDataCore extends Record<string, any> {
    }

    interface MyLibRemoteData extends MyDataCore {
        tmp: any;
    }

    interface LocalTabData extends MyDataCore {
        p1: (string | number)[];
        p2: (string | number)[];
    }

    interface LocalTabDefaultData {
        si: number | null;
        p: string;
        ap: string;
    }

    interface MyLibLocalData {
        tmp: any;
        s: MyFileSources;
        df: LocalTabDefaultData;
    }

    type MyLibDataWithCallback<TData extends MyDataCore> = (
        data: TData, update: (data: TData) => Promise<void>) => Promise<TData | void | null | undefined>;

    interface MyLibDataIntf<TData extends MyDataCore> {
        load: () => Promise<TData>;
        update: (data: TData) => Promise<void>;
        with: (callback?: MyLibDataWithCallback<TData> | null) => Promise<TData>;
    }

    interface MyDataMap {
        d: <TData extends MyDataCore>(jsonFilePath: string) => MyLibDataIntf<TData>;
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
        openNoteEditor: ($s: FileSource, $p: string) => Promise<SecondaryWindowRecord>,
        deleteNote: ($s: FileSource, $p: string) => Promise<void>,
        moveNote: ($s: FileSource, $sourcePath: string, $destnPath: string) => Promise<void>,
        /** Deletes the child notes of `$parentPath` from `$startIndex` on, in its interval's direction, at most `$max` (0 or less: all) and
         * never past the end of that interval. No index normalization. Resolves to the notes deleted. */
        deleteNotes: ($s: FileSource, $parentPath: string, $startIndex: number | string, $max?: number) => Promise<NoteRef[]>,
        /** Moves the same range under `$destnParentPath`. A negative `$destnStartIndex`: each keeps its interval and takes its
         * next free index there (`$fillGaps`: the first free ones). Otherwise they go into `$destnStartIndex`'s interval from that
         * index on — the free indexes from it (`$fillGaps`), or consecutive ones from it or past the furthest used index at or
         * beyond it. No index normalization. Resolves to the notes as they are now. */
        moveNotes: (
            $s: FileSource,
            $parentPath: string,
            $startIndex: number | string,
            $max: number,
            $destnParentPath: string,
            $destnStartIndex: number | string,
            $fillGaps: boolean) => Promise<NoteRef[]>,
        cmd: {
            trmrk: {
                /** Runs the ported turmerik tools (_p, _rf, _uc, _ux): every non-empty line of `cmd` is a command, typed as in CMD;
                 * `$p` (a folder of `$s`) stands in for the current directory. Questions are asked with `$a.jspg.readLine`.
                 * See src/trmrk/index.ts. */
                run: ($s: FileSource, $p: string, cmd: string, opts?: import('./trmrk').TrmrkOptions) => Promise<void>;
            };
        };
    }

    /** What `jsPlayground` gives the lib — the console-based one outside the JS Playground, the real one inside it (whose
     * own type, `AyranJsPlayground`, has all of this and more). See `src/jspg.ts`. */
    type CoreJsPlayground = import('./jspg').CoreJsPlayground;
    type CoreConsole = import('./jspg').CoreConsole;
    type MyTools = import('./MyToolsCore').MyToolsCoreIntf;

    /** `$a`. `TJspg` is the type of `jsPlayground` it was made with (`createLib`). */
    interface MyLibCoreNamespace<
            TJspg extends CoreJsPlayground = CoreJsPlayground,
            TMyTools extends new (...args: any[]) => MyToolsCoreImpl = typeof MyToolsCoreImpl,
            TUtility extends UtilityCore = UtilityCore> {
        jspg: TJspg;
        t3i: TauriApi;
        myRemoteData: MyLibDataIntf<MyLibRemoteData>;
        rd: (callback?: ((data: MyLibRemoteData, update: (data: MyLibRemoteData) => Promise<void>) => Promise<MyLibRemoteData | void | null | undefined>) | null) => Promise<MyLibRemoteData>;
        myLocalData: MyLibDataIntf<MyLibLocalData>;
        ld: (callback?: ((data: MyLibLocalData, update: (data: MyLibLocalData) => Promise<void>) => Promise<MyLibLocalData | void | null | undefined>) | null) => Promise<MyLibLocalData>;
        dMap: MyDataMap;
        notes: NotesApi;
        n: MyNotesApi;
        tmp: any;
        /** `jspg.console`. */
        cons: CoreConsole;
        s: (srcIdx?: number | null) => Promise<FileSource>;
        tb: (ti: number, callback?: (($tb: LocalTabData,
                update: (data: LocalTabData) => Promise<void>) => Promise<LocalTabData | null | undefined | void>) | LocalTabData | null) => Promise<LocalTabData>;
        parseInput: (input: string) => ParsedInput;
        MyTools: TMyTools;
        aw: <T>(val: T, callback: (val: T) => void) => T;
        w: <TIn, TOut = any>(inVal: TIn, callback: (inVal: TIn) => TOut) => TOut;
        ut: TUtility
    }
    
    interface Window {
      $a?: MyLibCoreNamespace
    }

    // eslint-disable-next-line no-var
    var $a: MyLibCoreNamespace | undefined
}