// my-lib-core's API, for a bundle that builds on it (like the JS Playground's my-lib). `main.ts` is the standalone bundle
// a web app loads instead.

export { t3i } from './t3i';
export type { T3i } from './t3i';
export { notes, notesApi } from './notes';
export type { NotesApiType } from './notes';
export { n } from './myNotes';
export { MyLibDataImpl, createMyData } from './myData';
export { consoleJsPlayground } from './jspg';
export type { CoreJsPlayground, CoreConsole, CoreKeyEvent, CoreLogItemConfig } from './jspg';
export { createLib, installLib } from './lib';
export type { CreateLibOptions } from './lib';
export { runTrmrk } from './trmrk';
export type { TrmrkOptions } from './trmrk';
export * from "./MyToolsCore";
export * from "./UtilityCore";