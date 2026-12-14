import { FileSource, type NoteRef } from "./notes";
import { runTrmrk, type TrmrkOptions } from "./trmrk";

const $wa = <T>(callback: ($a: MyLibCoreNamespace) => T) => {
    const $a = (window as any).$a as MyLibCoreNamespace;
    return callback($a);
}

export type StrMapOrAny = { [idx: string]: any } | any;

export const n: MyNotesApi = {
    loadAncestors: async ($s: FileSource, $p: string) => $wa(async ($a) => {
        const ancs: NoteRef[] = $p === "" ? [] : [(await $a.notes.notes.read($s, $p))!];

        if (!ancs[0]) {
            ancs.splice(0, 1);
        } else {
            const parentPath = ancs[0]?.folder.split("/").slice(0, -1).join("/") || "";
            const parentAncs = await $a.n.loadAncestors($s, parentPath);
            ancs.splice(0, 0, ...parentAncs);
        }

        return ancs;
        
    }),
    list: async ($s: FileSource, $p: string, opts?: {
        print?: boolean | null,
        expandPrintTo?: number | null,
        select?: ((ancs: NoteRef[], descs: NoteRef[]) => StrMapOrAny) | null,
        logArgs?: (([ancs, descsMap]: [NoteRef[], StrMapOrAny]) => any[]) | null,
        afterLoad?: ((ancs: NoteRef[], descs: NoteRef[]) => Promise<void>) | null,
    } | null) => $wa(async ($a) => {
        opts ??= {};
        opts = {...opts};
        opts.print ??= true;
        opts.expandPrintTo ??= 3;

        opts.select ??= $a.w({} as StrMapOrAny,
            (descsMap) => (ancs: NoteRef[], descs: NoteRef[]) => {
                const retAncs = ancs.map(note => ({ index: note.index, title: note.title }));
                descs.forEach(note => descsMap[note.index] = note.title);
                return [retAncs, descsMap];
            });

        opts.logArgs ??= ([ancs, descsMap]) => [{
            value: [ancs, descsMap],
            expandTo: opts!.expandPrintTo
        }];

        opts.afterLoad ??= async () => {};

        const descs = await $a.notes.notes.children($s, $p);
        const ancs = await $a.n.loadAncestors($s, $p);
        await opts.afterLoad(ancs, descs);

        if (opts.print) {
            const [retAncs, descsMap] = opts.select!(ancs, descs);
            const args = opts.logArgs([retAncs, descsMap]);
            $a.cons!.log(args);
        }
    }),
    // Opens a new Notes window on the editor of the note whose folder is `$p` (relative to `$s`'s root), and
    // resolves to the new window's guid. The window starts on the main view, whatever branch `$s` is in.
    openNoteEditor: async ($s: FileSource, $p: string) => $wa(async ($a) => {
        const folder = $p.replace(/^\/+|\/+$/g, "");
        if (!(await $a.notes.notes.read($s, folder))) {
            throw new Error(`There's no note at "${folder}".`);
        }
        const params = new URLSearchParams({ v: "noteEdit", s: $s.id, f: folder });
        const record = await $a.t3i.windows.open("system:notes", "system", `system:notes?${params}`);
        return record;
    }),
    // Deletes the note whose folder is `$p` (relative to `$s`'s root) — its short folder with everything in it (child
    // notes, files), its marker folder, and its entry in the parent's `[note-children].json`. It doesn't ask first.
    deleteNote: async ($s: FileSource, $p: string) => $wa(async $a => {
        const folder = $p.replace(/^\/+|\/+$/g, "");
        const note = folder === "" ? null : await $a.notes.notes.read($s, folder);
        if (!note) {
            throw new Error(`There's no note at "${folder}".`);
        }
        await $a.notes.notes.delete($s, note);
    }),
    cmd: {
        trmrk: {
            // Runs the ported turmerik tools (_p, _rf, _uc, _ux — see src/trmrk/index.ts): every non-empty line of `cmd`
            // is a command, typed as in CMD; `$p` (a folder of `$s`) stands in for the current directory.
            run: async ($s: FileSource, $p: string, cmd: string, opts?: TrmrkOptions) => runTrmrk($s, $p, cmd, opts)
        }
    }
}