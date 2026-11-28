import { t3i } from './t3i';

// The namespace's name is the shared setting "ayranGlobal.name" (null until renamed in Settings, i.e. "ayran").
const globalAyranPropName: string = (await t3i.settings.get("ayranGlobal.name")) ?? "ayran";
const ayran = (window as any)[globalAyranPropName] as AyranNamespace | undefined;

const $a: MyLibNamespace = {
    jspg: ayran?.jsPlayground,
    t3i,
};

window.$a = $a;

console.log("My lib has been initialized");
