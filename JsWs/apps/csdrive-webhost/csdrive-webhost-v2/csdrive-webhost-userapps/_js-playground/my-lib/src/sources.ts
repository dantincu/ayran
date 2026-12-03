import { notes } from "./notes";
import { myLocalData } from "./myData";

export const fetchSources = async () => {
    const srcs: MyFileSources = {
        main: null,
        all: await notes.sources.list()
    };

    srcs.main = myLocalData.data.s?.main ?? null;

    return srcs;
}