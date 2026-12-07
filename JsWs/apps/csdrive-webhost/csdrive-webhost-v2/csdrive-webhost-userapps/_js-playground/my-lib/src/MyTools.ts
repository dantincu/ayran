import { MyToolsCore, PgArgsType } from "my-lib-core";

export const getActiveTabIdx = () => {
    const activeId = $a!.jspg.tabs.getActiveId()!;
    const tabsArr = $a!.jspg.tabs.list();
    const tab = tabsArr.find(tab => tab.id === activeId)!;
    const tabName = tab.name;
    const nameIdxPart = tabName.split('.')[0];
    const tabIdx = parseInt(nameIdxPart);
    return tabIdx;
}

export class MyTools extends MyToolsCore {
    constructor(
        funcs: Record<string, (pgArgs: PgArgsType) => Promise<void | unknown>>,
        prepFuncs: Record<string, (pgArgs: PgArgsType) => Promise<void | unknown>>
    ) {
        super(funcs, prepFuncs);
        this.ti = getActiveTabIdx();
    }

    async x(pgArgs: PgArgsType) {
      const {$s, $tb} = pgArgs;
      await $a!.n.cmd.trmrk.run($s, $tb.p1.join("/"), $a!.jspg.terminal.getText());
    }
}

export type MyToolsType = typeof MyTools;