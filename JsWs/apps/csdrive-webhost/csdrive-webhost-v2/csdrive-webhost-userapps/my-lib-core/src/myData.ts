import { t3i } from './t3i';

/** A JSON file of the lib's own data, in `dataDir` of the root `root` (the user folder unless told otherwise). */
export class MyLibDataImpl<TData> implements MyLibDataIntf<TData> {
    constructor(public readonly filePath: string, public readonly dataDir: string, public readonly root: string = "user") {
        this.load = this.load.bind(this);
        this.update = this.update.bind(this);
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
}

/** The lib's two data files (`remote-data.json`, `local-data.json`) in `dataDir`, and the `rd`/`ld` shortcuts over them. */
export const createMyData = (dataDir: string, root: string = "user") => {
    const myRemoteData = new MyLibDataImpl<MyLibRemoteData>("remote-data.json", dataDir, root);
    const myLocalData = new MyLibDataImpl<MyLibLocalData>("local-data.json", dataDir, root);

    const rd = async (callback?: ((data: MyLibRemoteData, update: (data: MyLibRemoteData) => Promise<void>) => Promise<MyLibRemoteData | void | null | undefined>) | null) => {
        let data = await myRemoteData.load();

        if (callback) {
            data = (await callback(data, myRemoteData.update)) ?? data;
        }

        return data;
    };

    const ld = async (callback?: ((data: MyLibLocalData, update: (data: MyLibLocalData) => Promise<void>) => Promise<MyLibLocalData | void | null | undefined>) | null) => {
        let data = await myLocalData.load();

        if (callback) {
            data = (await callback(data, myLocalData.update)) ?? data;
        }

        return data;
    };

    return { myRemoteData, myLocalData, rd, ld };
};
