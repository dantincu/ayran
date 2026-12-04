import { t3i } from './t3i';

export class MyLibDataImpl<TData> implements MyLibDataIntf<TData> {
    constructor(public readonly filePath: string) {
        this.load = this.load.bind(this);
        this.update = this.update.bind(this);
    }

    async load() {
        const data = JSON.parse(await t3i.fs.readTextFile("user", `jspg/my-lib/${this.filePath}`)) as TData;
        return data;
    }
    async update(data: TData) {
        await t3i.fs.writeFile("user", `jspg/my-lib/${this.filePath}`, JSON.stringify(data, null, 2));
    }
}

export const myRemoteData = new MyLibDataImpl<MyLibRemoteData>("remote-data.json");
export const myLocalData = new MyLibDataImpl<MyLibLocalData>("local-data.json");

export const rd = async (callback?: ((data: MyLibRemoteData, update: (data: MyLibRemoteData) => Promise<void>) => void) | null) => {
    const data = await myRemoteData.load();

    if (callback) {
        callback(data, myRemoteData.update);
    }

    return data;
};

export const ld = async (callback?: ((data: MyLibLocalData, update: (data: MyLibLocalData) => Promise<void>) => void) | null) => {
    const data = await myLocalData.load();

    if (callback) {
        callback(data, myLocalData.update);
    }

    return data;
};

await myRemoteData.load();
await myLocalData.load();