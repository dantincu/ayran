import { t3i } from './t3i';

/** A JSON file of the lib's own data, in `dataDir` of the root `root` (the user folder unless told otherwise). */
export class MyLibDataImpl<TData extends MyDataCore> implements MyLibDataIntf<TData> {
    constructor(public readonly filePath: string, public readonly dataDir: string, public readonly root: string = "user") {
        this.load = this.load.bind(this);
        this.update = this.update.bind(this);
        this.with = this.with.bind(this);
    }

    private get path() {
        return this.dataDir ? `${this.dataDir}/${this.filePath}` : this.filePath;
    }

    async load() {
        const data = JSON.parse(await t3i.fs.readTextFile(this.root, this.path)) as TData;
        return data;
    }

    async update(data: TData) {
        await t3i.fs.writeFile(this.root, this.path, JSON.stringify(data, null, 2));
    }

    async with(callback?: MyLibDataWithCallback<TData> | null) {
        let data = await this.load();

        if (callback) {
            data = (await callback(data, this.update)) ?? data;
        }

        return data;
    }
}

export class MyDataMapImpl implements MyDataMap {
    private readonly map: { [jsonFilePath: string]: MyLibDataIntf<MyDataCore> } = {};
    
    constructor(private readonly dataDir: string, private readonly root: string = "user") {
    }

    d<TData extends MyDataCore>(jsonFilePath: string): MyLibDataIntf<TData> {
        if (!this.map[jsonFilePath]) {
            this.map[jsonFilePath] = (new MyLibDataImpl<TData>(jsonFilePath, this.dataDir, this.root)) as unknown as MyLibDataIntf<MyDataCore>;
        }

        return this.map[jsonFilePath] as unknown as MyLibDataIntf<TData>;
    }
}

/** The lib's two data files (`remote-data.json`, `local-data.json`) in `dataDir`, and the `rd`/`ld` shortcuts over them. */
export const createMyData = (dataDir: string, root: string = "user") => {
    const dMap = new MyDataMapImpl(dataDir, root);

    const myRemoteData = dMap.d<MyLibRemoteData>("remote-data.json");
    const myLocalData = dMap.d<MyLibLocalData>("local-data.json");

    const rd = myRemoteData.with;
    const ld = myLocalData.with;

    return { dMap, myRemoteData, myLocalData, rd, ld };
};
