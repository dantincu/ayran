import { type FileSource, type FilenAccountInfo } from '@app/system/notes/sources'

export const getSrc = async (srcIdx?: number | null): Promise<FileSource> => {
    const $ld = await $a!.ld();
    const srcId = (srcIdx ?? -1) >= 0 ? $ld.s.all[srcIdx!].id : $ld.s.main!.id;
    const $s = await $a!.notes.sources.get(srcId);
    return $s;
}