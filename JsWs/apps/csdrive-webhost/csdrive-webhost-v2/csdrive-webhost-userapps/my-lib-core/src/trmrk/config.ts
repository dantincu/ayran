// The configuration the turmerik command-line tools (`_p`, `_rf`, `_uc`, `_ux`) read from
// `trmrk-dirpairs-config.json` and its nested files — ported here as plain constants. The two macro maps are the
// tools' own files, mirrored into `config/` as hard links to `turmerik/DotNet/Turmerik.Core` (base then main, main
// winning; not in git — see config/README.md): edit those to add a macro. What decides how notes are named and numbered is *not* here: that is the app's own config
// (`@app/lib/appConfig`), so these commands make exactly the notes the Notes app does.

import dirNamesMacrosBase from './config/trmrk-dirpairs-config.DirPairsMacrosMap.base.json'
import dirNamesMacrosMain from './config/trmrk-dirpairs-config.DirPairsMacrosMap.main.json'
import argMacrosBase from './config/trmrk-dirpairs-config.MacrosMap.base.json'
import argMacrosMain from './config/trmrk-dirpairs-config.MacrosMap.main.json'

/** The flag names (`:n`, `:s:1`, `:wd:path`…), as `ArgOpts` in `trmrk-dirpairs-config.json`. */
export const ARG_OPTS = {
  PrintHelpMessage: 'h',
  PrintConfigSection: 'cfg',
  WorkDir: 'wd',
  InteractiveMode: 'i',
  OpenMdFileAndDeferUpdate: 'od',
  OpenMdFileAndAddLinks: 'oal',
  OpenMdFileAndInsertLinks: 'oil',
  OpenMdFile: 'o',
  OpenMdFileAndWatch: 'ow',
  OpenMdFileInteractively: 'oi',
  UpdateTimeStamp: 'ut',
  UpdateTitleFromJson: 'tjs',
  SkipMdFileCreation: 'skmd',
  SkipPdfFileCreation: 'skpdf',
  SkipCurrentNode: 'skcrnt',
  SkipUntilPath: 'skup',
  CreatePdfFile: 'pdf',
  CreateNote: 'n',
  CreateNoteSection: 's',
  CreateNoteBook: 'nb',
  CreateNoteInternalsDir: 'ni',
  CreateNoteFilesDir: 'nf',
  ConvertToNoteSections: 'cts',
  ConvertToNoteItems: 'ctn',
  Url: 'url',
  Uri: 'uri',
  HcyChildNode: '+',
  HcyParentNode: '-',
  HcySibblingNode: '=',
  Macro: 'm',
  Title: 't',
  RecursiveMatchingDirNames: 'rec',
} as const

/** The join string between a pair's short name and its full name part (`001-Title`). */
export const DEFAULT_JOIN_STR = '-'

/** Title macros: `|abrvs|` in a title becomes `$abbreviations$` (`DirNames.MacrosMap`). */
export const DIR_NAMES_MACROS: Record<string, string> = { ...dirNamesMacrosBase, ...dirNamesMacrosMain }

/** Argument macros: `:m:abrvs` expands to the arguments listed for `abrvs` (`Macros.Map`). */
export const ARG_MACROS: Record<string, string[]> = { ...argMacrosBase, ...argMacrosMain }
