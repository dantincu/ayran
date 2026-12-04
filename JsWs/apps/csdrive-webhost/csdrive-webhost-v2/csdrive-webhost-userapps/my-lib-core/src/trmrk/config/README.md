# Config files mirrored from the turmerik repository

`../config.ts` imports these four files, so they must be here for my-lib to build. They are the turmerik tools' own
macro maps, mirrored as hard links to the files of the same name in `C:\A\T\turmerik\DotNet\Turmerik.Core` — editing
either name edits both. They are git-ignored here; the turmerik repository is where they are tracked.

- `trmrk-dirpairs-config.DirPairsMacrosMap.base.json` — title macros (`|abrvs|` → `$abbreviations$`)
- `trmrk-dirpairs-config.DirPairsMacrosMap.main.json` — title macros, overriding the base ones
- `trmrk-dirpairs-config.MacrosMap.base.json` — argument macros (`:m:abrvs` → `:s:1 $abbreviations$`)
- `trmrk-dirpairs-config.MacrosMap.main.json` — argument macros, overriding the base ones

To make them on a new machine (from this folder, with both repositories on the same drive):

```
for %f in (DirPairsMacrosMap.base DirPairsMacrosMap.main MacrosMap.base MacrosMap.main) do mklink /H trmrk-dirpairs-config.%f.json C:\A\T\turmerik\DotNet\Turmerik.Core\trmrk-dirpairs-config.%f.json
```

Some editors save by writing a new file and renaming it over the old one, which breaks a hard link (the two names then
hold separate copies). If the two ever differ, delete the one here and run the command again.
