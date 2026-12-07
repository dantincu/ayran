import { parseInput, ParsedInput } from "./inputParser";
import { getTabData } from "./tabs";

export class MyToolsCore {
    constructor(public readonly funcs: Record<string, (pgArgs: PgArgsType) => Promise<void | unknown>>,
            public readonly prepFuncs: Record<string, (pgArgs: PgArgsType) => Promise<void | unknown>>) {
        this.funcs["cd"] = this.cd;

        for (let key of Object.keys(this.funcs)) {
            this.funcs[key] = this.funcs[key].bind(this);
        }

        for (let key of Object.keys(this.prepFuncs)) {
            this.prepFuncs[key] = this.prepFuncs[key].bind(this);
        }
    }

    ti = -1;

    d: Record<string, any> = {};

    df: LocalTabDefaultData = {} as LocalTabDefaultData;

    tb(callback?: (($tb: LocalTabData, update: (data: LocalTabData) => Promise<void>) => Promise<LocalTabData | null | undefined | void>) | LocalTabData | null) {
        return $a!.tb(this.ti, callback) ;
    }

    p($tb: LocalTabData) {
        const $p = ($tb as any)[this.df.p];
        return $p as (string | number)[];
    }

    async init() {
        const data = await $a!.ld();
        this.df = data.df;
    }

    async toPgArgs($args: ParsedInput) {
        const $si = ($args.named.si as number) ?? this.df.si;
        const $s = await $a!.s($si);

        return ({ $si, $s, $args });
    }

    async pgArgs(input: string) {
        const retObj = await this.toPgArgs(parseInput(input));
        return retObj;
    }

    async run() {
        const input = await $a!.jspg.readText("Type command to run:");
        const pgArgs = await this.pgArgs(input);

        const [func, prepFunc] = (pgArgs.$args.args[0] as string).split(',');

        if ((prepFunc ?? null) !== null) {
            await this.prepFuncs[prepFunc](pgArgs);
        }

        await this.funcs[func](pgArgs);
    }

    async ls(pgArgs: PgArgsType) {
        const { $s } = pgArgs;
        const $tb = await this.tb();
        const $p = this.p($tb);
        const notes = await $a!.n.list($s, $p.join("/"));
        return notes;
    }

    async cd(pgArgs: PgArgsType) {
        const { $args } = pgArgs;
        const newPathStr = $args.args[1] as string ?? "";
        const newPath = newPathStr.split('/').filter(s => s.length);

        const $tb = await this.tb();
        const $p = this.p($tb);

        if (newPathStr.startsWith("/")) {
            $p.splice(0, $p.length, ...newPath);
        } else {
            for (let i = 0; i < newPath.length; i++) {
                const newDir = newPath[i];

                if (newDir !== ".") {
                  if (newDir === "..") {
                    $p.splice(-1, 1);
                  } else {
                    $p.push(newDir);
                  }
                }
            }
        }
                  
        await this.tb($tb);
        let _ = await this.ls(pgArgs);
    }
}

export type PgArgsType = Awaited<ReturnType<MyToolsCore["toPgArgs"]>>;

export type MyToolsCoreType = typeof MyToolsCore;