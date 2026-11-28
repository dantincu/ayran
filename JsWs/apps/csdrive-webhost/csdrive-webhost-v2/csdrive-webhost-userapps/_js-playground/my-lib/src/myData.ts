import { t3i } from './t3i';

export const myData: MyLibDataIntf = {
    data: {} as MyLibData,
    load: async () => {
        myData.data = JSON.parse(await t3i.fs.readTextFile("user", "jspg/my-lib/data.json")) as MyLibData;
    },
    update: async () => {
        await t3i.fs.writeFile("user", "jspg/my-lib/data.json", JSON.stringify(myData.data));
    }
}

export const d = (callback?: ((data: MyLibData, update: () => Promise<void>) => void) | null) => {
    if (callback) {
        callback(myData.data, myData.update);
    }

    return myData.data;
};