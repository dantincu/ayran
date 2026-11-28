import { t3i } from './t3i';

export class MyLibDataImpl<TData> implements MyLibDataIntf<TData> {
    data: TData;

    constructor(public readonly filePath: string) {
        this.data = {} as TData;
    }

    async load() {
        this.data = JSON.parse(await t3i.fs.readTextFile("user", `jspg/my-lib/${this.filePath}`)) as TData;
    }
    async update() {
        await t3i.fs.writeFile("user", `jspg/my-lib/${this.filePath}`, JSON.stringify(this.data));
    }
}

export const myData = new MyLibDataImpl<MyLibData>("data.json");
export const myLocalData = new MyLibDataImpl<MyLibLocalData>("local-data.json");

export const d = (callback?: ((data: MyLibData, update: () => Promise<void>) => void) | null) => {
    if (callback) {
        callback(myData.data, myData.update);
    }

    return myData.data;
};

export const ld = (callback?: ((data: MyLibLocalData, update: () => Promise<void>) => void) | null) => {
    if (callback) {
        callback(myLocalData.data, myLocalData.update);
    }

    return myLocalData.data;
};

await myData.load();
await myLocalData.load();