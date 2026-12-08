// my-lib: my-lib-core (`../../my-lib-core`) set up with the JS Playground's own `jsPlayground` — its output pane, terminal,
// tabs… — in place of core's console-based one. Everything else is core's; add here only what needs the playground.

import { createLib, installLib, t3i } from "my-lib-core";

// The namespace's name is the shared setting "ayranGlobal.name" (null until renamed in Settings, i.e. "ayran").
const globalAyranPropName: string = (await t3i.settings.get("ayranGlobal.name")) ?? "ayran";
const ayran = (window as any)[globalAyranPropName] as AyranNamespace | undefined;
const jsPlayground = ayran?.jsPlayground;

if (!jsPlayground) {
    throw new Error("my-lib runs in the JS Playground; anywhere else, load my-lib-core's own bundle.");
}

import { MyToolsImpl } from "./MyTools";
import { Utility } from "./Utility";

const $a = createLib<AyranJsPlayground, typeof MyToolsImpl, Utility>({ jspg: jsPlayground, dataDir: "jspg/my-lib", myTools: MyToolsImpl, ut: new Utility() });

// Reading both data files now, as my-lib always has: a missing or broken one stops the profile at once.
// await $a.myRemoteData.load();
// await $a.myLocalData.load();

await installLib($a);
