import { t3i } from './t3i';
import { myRemoteData, myLocalData, ld, rd } from "./myData";
import { notes, n } from "./notes";
import { fetchSources } from "./sources";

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
    s: await fetchSources(),
    cons: ayran?.jsPlayground?.console
};

const $prevA = (window as any).$a;

if ("function" === typeof $prevA) {
    await $prevA($a);
}

window.$a = $a;

console.log("My lib has been initialized");
