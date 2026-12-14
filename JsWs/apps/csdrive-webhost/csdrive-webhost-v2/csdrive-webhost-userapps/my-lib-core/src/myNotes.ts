import { FileSource, type NoteRef } from "./notes";
import { runTrmrk, type TrmrkOptions } from "./trmrk";

const $wa = <T>(callback: ($a: MyLibCoreNamespace) => T) => {
    const $a = (window as any).$a as MyLibCoreNamespace;
    return callback($a);
}

export type StrMapOrAny = { [idx: string]: any } | any;

const trimPath = (path: string) => path.replace(/^\/+|\/+$/g, "");

// The child notes of `parent` that a range operation acts on: those in the same interval of indexes as `startIndex`,
// from `startIndex` on in the interval's own direction (999, 998… for the note items), at most `max` of them (0 or
// less: no limit). `startIndex` itself needn't be a note's index; it must be inside an interval.
const notesInRange = async ($a: MyLibCoreNamespace, $s: FileSource, parent: string, startIndex: number | string, max: number) => {
    const ix = $a.notes.indexes;
    const start = typeof startIndex === "number" ? startIndex : ix.parseIndex(startIndex);
    if (start === null || !Number.isInteger(start)) {
        throw new Error(`"${startIndex}" isn't an index.`);
    }
    const interval = ix.intervalOf(start);
    if (!interval) {
        throw new Error(`The index ${ix.indexText(start)} is outside every interval of indexes.`);
    }
    const down = ix.descends(interval);
    const inRange = (await $a.notes.notes.children($s, parent))
        .map(note => ({ note, index: ix.parseIndex(note.index) }))
        .filter((row): row is { note: NoteRef; index: number } =>
            row.index !== null && ix.inInterval(interval, row.index) && (down ? row.index <= start : row.index >= start))
        .sort((a, b) => down ? b.index - a.index : a.index - b.index)
        .map(row => row.note);
    return max > 0 ? inRange.slice(0, max) : inRange;
};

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
    // Moves the note whose folder is `$sourcePath` under the note (or notebook folder) `$destnParentPath`, both relative
    // to `$s`'s root ("" = the root). It keeps its interval and takes the next free index there, as a cut and paste in
    // Notes does by default; its child notes and files go with it.
    moveNote: async ($s: FileSource, $sourcePath: string, $destnParentPath: string) => $wa(async $a => {
        const trim = (path: string) => path.replace(/^\/+|\/+$/g, "");
        const folder = trim($sourcePath);
        const parent = trim($destnParentPath);
        const note = folder === "" ? null : await $a.notes.notes.read($s, folder);
        if (!note) {
            throw new Error(`There's no note at "${folder}".`);
        }
        const indexes = await $a.notes.notes.indexesForPasteKeepingIntervals($s, parent, [note], "next");
        if (!indexes) {
            throw new Error(`"${note.title}"'s interval has no free index left in "${parent}".`);
        }
        await $a.notes.notes.place($s, [note], $s, parent, indexes, "cut");
    }),
    // Deletes a range of the child notes of `$parentPath` (see `notesInRange`): from `$startIndex` on, at most `$max`
    // of them (0 or less: all), never past the end of `$startIndex`'s interval. No index normalization. Resolves to the
    // notes deleted.
    deleteNotes: async ($s: FileSource, $parentPath: string, $startIndex: number | string, $max = 0) => $wa(async $a => {
        const notes = await notesInRange($a, $s, trimPath($parentPath), $startIndex, $max);
        for (const note of notes) {
            await $a.notes.notes.delete($s, note);
        }
        return notes;
    }),
    // Moves the same kind of range under `$destnParentPath`, in their order, each taking the next free index of the
    // interval there, as `moveNote` does. No index normalization. Resolves to the notes as they are now.
    moveNotes: async ($s: FileSource, $parentPath: string, $startIndex: number | string, $max: number, $destnParentPath: string) => $wa(async $a => {
        const notes = await notesInRange($a, $s, trimPath($parentPath), $startIndex, $max);
        if (notes.length === 0) {
            return [];
        }
        const parent = trimPath($destnParentPath);
        const indexes = await $a.notes.notes.indexesForPasteKeepingIntervals($s, parent, notes, "next");
        if (!indexes) {
            throw new Error(`Their interval doesn't have ${notes.length} free indexes left in "${parent}".`);
        }
        return $a.notes.notes.place($s, notes, $s, parent, indexes, "cut");
    }),
    cmd: {
        trmrk: {
            // Runs the ported turmerik tools (_p, _rf, _uc, _ux — see src/trmrk/index.ts): every non-empty line of `cmd`
            // is a command, typed as in CMD; `$p` (a folder of `$s`) stands in for the current directory.
            run: async ($s: FileSource, $p: string, cmd: string, opts?: TrmrkOptions) => runTrmrk($s, $p, cmd, opts)
        }
    }
}