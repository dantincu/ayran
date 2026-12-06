import { parseInput, ParsedInput } from "./inputParser";
import { getTabData } from "./tabs";

export class MyTools {
    constructor(
        public readonly ti: number,
        public readonly funcs: Record<string, (pgArgs: PgArgsType) => Promise<void | unknown>>) {
            this.funcs["cd"] = this.cd;

            for (let key of Object.keys(this.funcs)) {
                this.funcs[key] = this.funcs[key].bind(this);
            }
        }

    d: Record<string, any> = {};

    df: LocalTabDefaultData = {} as LocalTabDefaultData;

    tb(callback?: (($tb: LocalTabData, update: (data: LocalTabData) => Promise<void>) => Promise<LocalTabData | null | undefined | void>) | LocalTabData | null) {
        return $a!.tb(this.ti, callback) ;
    }

    async init() {
        const data = await $a!.ld();
        this.df = data.df;
    }

    async toPgArgs($args: ParsedInput) {
        const $si = ($args.named.si as number) ?? this.df.si;
        const $s = await $a!.s($si);
        const $tb = await getTabData(this.ti);
        const $p = ($tb as any)[($args.named.p as string) ?? this.df.p];

        return ({ $si, $s, $tb, $p, $args });
    }

    async pgArgs(input: string) {
        const retObj = await this.toPgArgs(parseInput(input));
        return retObj;
    }

    async execute() {
        const input = await $a!.jspg.readText("Type command to run:");
        const pgArgs = await this.pgArgs(input);
        await this.funcs[pgArgs.$args.args[0] as string](pgArgs);
    }

    async cd({ $si, $s, $tb, $p, $args }: PgArgsType) {
        const newDir = $args.args[1] as string ?? "";
        let update = false;

        if (update = (newDir.length > 1 && newDir !== ".")) {
          if (newDir === "..") {
            $p.splice(-1, 1);
          } else {
            $p.push(newDir);
          }
          
          await this.tb($tb);
        }

        return $p;
    }
}

export type PgArgsType = Awaited<ReturnType<MyTools["toPgArgs"]>>;

export type MyToolsType = typeof MyTools;