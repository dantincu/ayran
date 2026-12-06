import { MyToolsCore, PgArgsType } from "my-lib-core";

export class MyTools extends MyToolsCore {
    constructor(
        ti: number,
        funcs: Record<string, (pgArgs: PgArgsType) => Promise<void | unknown>>,
        prepFuncs: Record<string, (pgArgs: PgArgsType) => Promise<void | unknown>>
    ) {
        super(ti, funcs, prepFuncs);
    }

    async x(pgArgs: PgArgsType) {
      const {$s, $tb} = pgArgs;
      await $a!.n.cmd.trmrk.run($s, $tb.p1.join("/"), $a!.jspg.terminal.getText());
    }
}

export type MyToolsType = typeof MyTools;