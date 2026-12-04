import { FileSource, notes, type NoteRef } from "./notes";

const $wa = <T>(callback: ($a: MyLibNamespace) => T) => {
    const $a = (window as any).$a as MyLibNamespace;
    return callback($a);
}

export const n: MyNotesApi = {
    list: async ($s: FileSource, $p: string, opts?: {
        print?: boolean | null,
        expandPrintTo?: number | null,
        select?: ((note: NoteRef) => NoteRef | any) | null,
        logArgs?: ((notesList: (NoteRef | any)[]) => any[]) | null,
        afterLoad?: ((notesList: (NoteRef | any)[]) => Promise<void>) | null,
    } | null) => $wa(async ($a) => {
        opts ??= {};
        opts = {...opts};
        opts.print ??= true;
        opts.expandPrintTo ??= 2;

        opts.select ??= (note: NoteRef) => ({
            index: note.index,
            title: note.title
        });
        
        opts.logArgs ??= (notesList) => [{
            value: notesList,
            expandTo: opts!.expandPrintTo
        }];

        opts.afterLoad ??= async (_) => {};

        const notesList = await notes.notes.children($s, $p);
        await opts.afterLoad(notesList);

        if (opts.print) {
            const notesToPrint = notesList.map(opts.select);
            const args = opts.logArgs(notesToPrint);
            $a.cons!.log(args);
        }
    })
}