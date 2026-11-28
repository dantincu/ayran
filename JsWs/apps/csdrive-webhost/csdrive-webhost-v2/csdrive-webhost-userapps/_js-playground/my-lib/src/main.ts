const invoke = async (cmd: string, args: any) => {
    return window.__TAURI__.core.invoke(cmd, args);
};

// The namespace's name is the shared setting "ayranGlobal.name" (null until renamed in Settings, i.e. "ayran").
const globalAyranPropName: string = (await invoke("get_global_setting", { key: "ayranGlobal.name" })) ?? "ayran";
const ayran = (window as any)[globalAyranPropName] as AyranNamespace | undefined;

const $a: MyLibNamespace = {
    jspg: ayran?.jsPlayground,
    ivk: invoke,
};

window.$a = $a;

console.log("My lib has been initialized");
