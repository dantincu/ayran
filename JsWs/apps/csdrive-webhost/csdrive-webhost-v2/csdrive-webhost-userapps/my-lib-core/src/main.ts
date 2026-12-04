// The standalone bundle (`dist/my-lib-core.js`) for any web app of the app — a page of the user folder, a note's page
// in Notes — that has no JS Playground: it sets up `window.$a` with the console-based `jsPlayground` (everything logged
// to the browser's console). Load it as a module script; `$a` is there once it has run:
//
//   <script type="module" src="../my-lib-core.js"></script>
//
// or from code: `await import('<address of my-lib-core.js>')`. Its data files are in `my-lib-core/` of the user folder.

import { createLib, installLib } from './lib';

await installLib(createLib({ dataDir: 'my-lib-core' }));
