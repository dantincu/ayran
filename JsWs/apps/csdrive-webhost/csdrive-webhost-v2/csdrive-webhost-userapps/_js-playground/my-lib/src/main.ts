import { t3i } from './t3i';
import { myRemoteData, myLocalData, ld, rd } from "./myData";
import { notes } from "./notes";
import { n } from "./myNotes";

// The namespace's name is the shared setting "ayranGlobal.name" (null until renamed in Settings, i.e. "ayran").
const globalAyranPropName: string = (await t3i.settings.get("ayranGlobal.name")) ?? "ayran";
const ayran = (window as any)[globalAyranPropName] as AyranNamespace | undefined;

const $a: MyLibNamespace = {
    jspg: ayran?.jsPlayground,
    t3i,
    myRemoteData: myRemoteData,
    rd,
    myLocalData,
    ld,
    notes,
    n,
    tmp: {},
    cons: ayran?.jsPlayground?.console,
    aw: <T>(val: T, callback: (val: T) => void): T => {
        callback(val);
        return val;
    },
    w: <TIn, TOut>(inVal: TIn, callback: (inVal: TIn) => TOut): TOut => callback(inVal)
};

const $prevA = (window as any).$a;
let initialize = true;

if ("function" === typeof $prevA) {
    initialize = await $prevA($a);
}

if (initialize !== false) {
    window.$a = $a;
}
