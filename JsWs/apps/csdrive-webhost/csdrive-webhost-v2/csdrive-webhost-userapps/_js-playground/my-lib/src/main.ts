import { t3i } from './t3i';
import { myData, myLocalData, d, ld } from "./myData";
import { notes, n } from "./notes";
import { fetchSources } from "./sources";

// The namespace's name is the shared setting "ayranGlobal.name" (null until renamed in Settings, i.e. "ayran").
const globalAyranPropName: string = (await t3i.settings.get("ayranGlobal.name")) ?? "ayran";
const ayran = (window as any)[globalAyranPropName] as AyranNamespace | undefined;

const $a: MyLibNamespace = {
    jspg: ayran?.jsPlayground,
    t3i,
    myData,
    d,
    myLocalData,
    ld,
    notes,
    n,
    tmp: {},
    s: await fetchSources()
};

await $a.myData.load();

window.$a = $a;

console.log("My lib has been initialized");
