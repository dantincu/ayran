import { t3i } from './t3i';

export class MyLibDataImpl<TData> implements MyLibDataIntf<TData> {
    data: TData;

    constructor(public readonly filePath: string) {
        this.data = {} as TData;
        this.load = this.load.bind(this);
        this.update = this.update.bind(this);
    }

    async load() {
        this.data = JSON.parse(await t3i.fs.readTextFile("user", `jspg/my-lib/${this.filePath}`)) as TData;
    }
    async update() {
        await t3i.fs.writeFile("user", `jspg/my-lib/${this.filePath}`, JSON.stringify(this.data, null, 2));
    }
}

export const myRemoteData = new MyLibDataImpl<MyLibRemoteData>("remote-data.json");
export const myLocalData = new MyLibDataImpl<MyLibLocalData>("local-data.json");

export const rd = (callback?: ((data: MyLibRemoteData, update: () => Promise<void>) => void) | null) => {
    if (callback) {
        callback(myRemoteData.data, myRemoteData.update);
    }

    return myRemoteData.data;
};

export const ld = (callback?: ((data: MyLibLocalData, update: () => Promise<void>) => void) | null) => {
    if (callback) {
        callback(myLocalData.data, myLocalData.update);
    }

    return myLocalData.data;
};

await myRemoteData.load();
await myLocalData.load();