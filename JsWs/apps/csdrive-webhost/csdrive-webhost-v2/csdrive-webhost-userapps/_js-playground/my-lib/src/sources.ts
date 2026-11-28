import { notes } from "./notes";
import { myData } from "./myData";

export const fetchSources = async () => {
    const srcs: MyFileSources = {
        main: null,
        all: await notes.sources.list()
    };

    srcs.main = myData.data.s.main ?? srcs.all.find(
        source => source.label === "0000") ?? null;

    return srcs;
}