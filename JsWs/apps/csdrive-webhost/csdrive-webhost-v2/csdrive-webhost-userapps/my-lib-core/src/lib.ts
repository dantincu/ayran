// Builds the `$a` namespace and puts it on `window`.

import { t3i } from './t3i';
import { createMyData } from './myData';
import { notes } from './notes';
import { n } from './myNotes';
import { consoleJsPlayground, type CoreJsPlayground } from './jspg';
import { getSrc } from './sources';
import { getTabData } from './tabs';
import { parseInput } from "./inputParser";
import { MyToolsCoreImpl } from "./MyToolsCore";
import { UtilityCore } from "./UtilityCore";

export interface CreateLibOptions<
        TJspg extends CoreJsPlayground = CoreJsPlayground,
        TMyTools extends new (...args: any[]) => MyToolsCoreImpl = typeof MyToolsCoreImpl,
        TUtility extends UtilityCore = UtilityCore> {
    /** The `jsPlayground` the lib uses (`$a.jspg`, `$a.cons`, and where the commands ask their questions). Default: the
     * console-based one (`consoleJsPlayground`); the JS Playground passes its real one. */
    jspg?: TJspg;
    /** Where `remote-data.json` and `local-data.json` live, relative to `dataRoot`. */
    dataDir: string;
    /** The root of `dataDir`: `'user'` (default) or a picked folder's id. */
    dataRoot?: string;
    myTools?: TMyTools;
    ut?: TUtility;
}

export function createLib<
        TJspg extends CoreJsPlayground = CoreJsPlayground,
        TMyTools extends new (...args: any[]) => MyToolsCoreImpl = typeof MyToolsCoreImpl,
        TUtility extends UtilityCore = UtilityCore>(
    opts: CreateLibOptions<TJspg, TMyTools>): MyLibCoreNamespace<TJspg> {
    const jspg = (opts.jspg ?? consoleJsPlayground) as TJspg;
    const data = createMyData(opts.dataDir, opts.dataRoot);

    return {
        jspg,
        t3i,
        myRemoteData: data.myRemoteData,
        rd: data.rd,
        myLocalData: data.myLocalData,
        ld: data.ld,
        dMap: data.dMap,
        notes,
        n,
        tmp: {},
        cons: jspg.console,
        s: getSrc,
        tb: getTabData,
        parseInput,
        MyTools: opts.myTools ?? MyToolsCoreImpl,
        aw: <T>(val: T, callback: (val: T) => void): T => {
            callback(val);
            return val;
        },
        w: <TIn, TOut>(inVal: TIn, callback: (inVal: TIn) => TOut): TOut => callback(inVal),
        ut: opts.ut ?? new UtilityCore()
    };
}

/** Puts `$a` on `window`. A function already there (set before the lib loaded) is called with the new `$a` first, and
 * returning `false` from it keeps the lib from replacing it. Returns whether `$a` was installed. */
export async function installLib($a: MyLibCoreNamespace<any>, libPropName = "$a"): Promise<boolean> {
    const $prevA = (window as any)[libPropName];
    let initialize = true;

    if ("function" === typeof $prevA) {
        initialize = await $prevA($a);
    }

    if (initialize !== false) {
        (window as any)[libPropName] = $a;
        return true;
    }

    return false;
}
