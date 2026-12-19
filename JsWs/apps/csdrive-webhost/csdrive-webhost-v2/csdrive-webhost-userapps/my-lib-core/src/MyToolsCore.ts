import { parseInput, ParsedInput } from "./inputParser";

export class MyToolsCoreImpl {
    constructor(public readonly funcs: Record<string, (pgArgs: PgArgsType) => Promise<void | unknown>>,
            public readonly prepFuncs: Record<string, (pgArgs: PgArgsType) => Promise<void | unknown>>) {
        this.funcs["cd"] = this.cd;
        this.funcs["o"] = this.o;
        this.funcs["ls"] = this.ls;
        this.funcs["del"] = this.del;
        this.funcs["mov"] = this.mov;
        this.funcs["sap"] = this.sap;
        this.funcs["swp"] = this.swp;
        this.funcs["logData"] = this.logData;
        this.funcs["logTabData"] = this.logTabData;

        for (let key of Object.keys(this.funcs)) {
            this.funcs[key] = this.funcs[key].bind(this);
        }

        for (let key of Object.keys(this.prepFuncs)) {
            this.prepFuncs[key] = this.prepFuncs[key].bind(this);
        }
    }

    ti = -1;

    d: Record<string, any> = {};

    tb(callback?: (($tb: LocalTabData, update: (data: LocalTabData) => Promise<void>) => Promise<LocalTabData | null | undefined | void>) | LocalTabData | null) {
        return $a!.tb(this.ti, callback);
    }

    normPathPropName($ld: MyLibLocalData, pathPropName?: string | boolean | null) {
        if (pathPropName === false) {
            pathPropName = $ld.df.ap;
        } else {
            if ("string" !== typeof pathPropName || pathPropName.length === 0) {
                pathPropName = $ld.df.p;
            }
        }

        return pathPropName;
    }

    p($tb: LocalTabData, $ld: MyLibLocalData, pathPropName?: string | boolean | null) {
        pathPropName = this.normPathPropName($ld, pathPropName);

        const $p = ($tb as any)[pathPropName];
        return $p as (string | number)[];
    }

    sp($tb: LocalTabData, $ld: MyLibLocalData, $p: (string | number)[], pathPropName?: string | boolean | null) {
        pathPropName = this.normPathPropName($ld, pathPropName);

        ($tb as any)[pathPropName] = $p;
        return $tb;
    }

    async toPgArgs($args: ParsedInput) {
        const $ld = await $a!.ld();
        const $si = ($args.named.si as number) ?? $ld.df.si;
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
        const { $args, $s } = pgArgs;
        const newPathStr = $args.args[1] as string ?? "";
        const newPath = newPathStr.split('/').filter(s => s.length);

        const $tb = await this.tb();
        const $ld = await $a!.ld();
        const $p = [...this.p($tb, $ld)];
        this.joinPath($p, newPath, newPathStr.startsWith("/"));

        const notes = await $a!.n.list($s, $p.join("/"));
        return notes;
    }

    joinPath($p: (string | number)[], newPath: (string | number)[], isRoot: boolean) {
        if (isRoot) {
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
    }

    async cd(pgArgs: PgArgsType) {
        const { $args } = pgArgs;
        const newPathStr = $args.args[1] as string ?? "";
        const newPath = newPathStr.split('/').filter(s => s.length);

        const $tb = await this.tb();
        const $ld = await $a!.ld();
        const $p = this.p($tb, $ld);
        this.joinPath($p, newPath, newPathStr.startsWith("/"));

        await this.tb($tb);
        let _ = await this.ls({
            ...pgArgs,
            $args: {
                args: [],
                named: {}
            }
        });
    }

    async o(pgArgs: PgArgsType) {
        const { $args, $s } = pgArgs;
        const newPathStr = $args.args[1] as string ?? "";
        const newPath = newPathStr.split('/').filter(s => s.length);
        
        const $tb = await this.tb();
        const $ld = await $a!.ld();
        const $p = [...this.p($tb, $ld)];
        this.joinPath($p, newPath, newPathStr.startsWith("/"));

        await $a!.n.openNoteEditor($s, $p.join("/"));
    }

    async del(pgArgs: PgArgsType) {
        const { $args, $s } = pgArgs;
        const $startIndex = $args.args[1] as string ?? "";
        const $max = parseInt($args.args[2] as string ?? "0");
        
        const $tb = await this.tb();
        const $ld = await $a!.ld();
        const $p = [...this.p($tb, $ld)];

        await $a!.n.deleteNotes($s, $p.join("/"), $startIndex, $max);
    }

    async mov(pgArgs: PgArgsType) {
        const { $args, $s } = pgArgs;
        const $startIndex = $args.args[1] as string ?? "";
        const $max = parseInt($args.args[2] as string ?? "1");
        const $destnStartIndex = $args.args[3] as string ?? "-1";
        const $fillGaps = $args.args[4] as string ?? "0";
        
        const $tb = await this.tb();
        const $ld = await $a!.ld();
        const $p = [...this.p($tb, $ld)];

        const $destnParentPath = [...this.p($tb, $ld, false)];

        await $a!.n.moveNotes(
            $s,
            $p.join("/"),
            $startIndex,
            $max,
            $destnParentPath.join("/"),
            $destnStartIndex,
            $fillGaps === "0" ? false : true);
    }

    async swp(pgArgs: PgArgsType) {
        const $tb = await this.tb();
        const $ld = await $a!.ld();

        let $p = $tb.p1;
        $tb.p1 = $tb.p2;
        $tb.p2 = $p;
        await this.tb($tb);
        $p = this.p($tb, $ld);

        return $p;
    }

    async sap(pgArgs: PgArgsType) {
        let $tb = await this.tb();
        const srcTbIdx = pgArgs.$args.args[1] as string | undefined;
        let $srcTb = ((srcTbIdx ?? null) === null) ? $tb : await $a!.tb(parseInt(srcTbIdx!));
        const $ld = await $a!.ld();
        let $p = this.p($srcTb, $ld);
        $tb = this.sp($tb, $ld, $p, false);
        await this.tb($tb);
        $p = this.p($tb, $ld);

        return $p;
    }

    async logData(pgArgs: PgArgsType) {
        const $ld = await $a!.ld();
        $a!.cons.log([{
            value: $ld,
            expandTo: -1
        }]);
    }

    async logTabData(pgArgs: PgArgsType) {
        const tabIdxStrArr = pgArgs.$args.args.slice(1).filter(arg => (arg as string | undefined)?.length) as string[];
        const tabIdxArr: number[] = [];

        for (let idxStr of tabIdxStrArr) {
            const partsArr = idxStr.split("..");

            if (partsArr.length === 1) {
                tabIdxArr.push(parseInt(partsArr[0]))
            } else {
                const stIdx = parseInt(partsArr[0]);
                const endIdx = parseInt(partsArr[1]);
                tabIdxArr.push(...Array.from({ length: endIdx - stIdx + 1 }, (_, i) => stIdx + i));
            }
        }

        const tabsArr: LocalTabData[] = [];

        for (let idx of tabIdxArr) {
            tabsArr.push(await $a!.tb(idx));
        }

        $a!.cons.log([{
            value: tabsArr,
            expandTo: Number.MAX_VALUE
        }]);
    }
}

export type PgArgsType = Awaited<ReturnType<MyToolsCoreImpl["toPgArgs"]>>;

export type MyToolsCoreType = MyToolsCoreImpl;