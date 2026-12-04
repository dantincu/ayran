import { FileSource, notes, type NoteRef } from "./notes";

const $wa = <T>(callback: ($a: MyLibNamespace) => T) => {
    const $a = (window as any).$a as MyLibNamespace;
    return callback($a);
}

export const n: MyNotesApi = {
    list: async ($s: FileSource, $p: string, opts?: {
        print?: boolean | null,
        expandPrintTo?: number | null,
        select?: ((notesList: NoteRef[]) => { [idx: string]: any } | any) | null,
        logArgs?: ((notesMap: ({ [idx: string]: any } | any)) => any[]) | null,
        afterLoad?: ((notesList: (NoteRef | any)[]) => Promise<void>) | null,
    } | null) => $wa(async ($a) => {
        opts ??= {};
        opts = {...opts};
        opts.print ??= true;
        opts.expandPrintTo ??= 1;

        opts.select ??= $a.w<{ [idx: string]: string }>(
            {}, notesMap => (notesList: NoteRef[]) => $a.aw(notesMap, () => notesList.forEach(
                note => notesMap[note.index] = note.title)));

        opts.logArgs ??= (notesMap) => [{
            value: notesMap,
            expandTo: opts!.expandPrintTo
        }];

        opts.afterLoad ??= async (_) => {};

        const notesList = await notes.notes.children($s, $p);
        await opts.afterLoad(notesList);

        if (opts.print) {
            const notesMap = opts.select!(notesList);
            const args = opts.logArgs(notesMap);
            $a.cons!.log(args);
        }
    })
}