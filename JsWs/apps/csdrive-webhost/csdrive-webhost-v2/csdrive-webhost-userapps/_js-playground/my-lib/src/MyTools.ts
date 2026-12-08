import { MyToolsCoreImpl, PgArgsType } from "my-lib-core";

export const getActiveTabIdx = () => {
    const activeId = $a!.jspg.tabs.getActiveId()!;
    const tabsArr = $a!.jspg.tabs.list();
    const tab = tabsArr.find(tab => tab.id === activeId)!;
    const tabName = tab.name;
    const nameIdxPart = tabName.split('.')[0];
    const tabIdx = parseInt(nameIdxPart);
    return tabIdx;
}

export class MyToolsImpl extends MyToolsCoreImpl {
    constructor(
        funcs: Record<string, (pgArgs: PgArgsType) => Promise<void | unknown>>,
        prepFuncs: Record<string, (pgArgs: PgArgsType) => Promise<void | unknown>>
    ) {
        super(funcs, prepFuncs);
        this.ti = getActiveTabIdx();
        this.funcs["x"] = this.x.bind(this);
    }

    async x(pgArgs: PgArgsType) {
        const { $s } = pgArgs;
        const $tb = await this.tb();
        const $ld = await $a!.ld();
        const $p = this.p($tb, $ld);
        await $a!.n.cmd.trmrk.run($s, $p.join("/"), $a!.jspg.terminal.getText());
    }
}

export type MyToolsType = MyToolsImpl;