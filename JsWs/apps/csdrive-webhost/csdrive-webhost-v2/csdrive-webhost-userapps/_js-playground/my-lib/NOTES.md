# My JS Playground Library

## Script for loading this profile

The code below is to be pasted into the profile code editor:

```JS
const jspg = ayran.jsPlayground;
jspg.run(await jspg.readFile("user", "jspg/my-lib/main.js"));
```

## Script to create n tabs

The following code, when executed by a tab, will create n tabs whose name will be 000.js, 001.js, 002.js, ..., 00n-1.js, according to the argument passed in (if its greater than 10, there will be only 1 leading zero and so on):

```JS
const n = 13; // how many tabs to create
const { jspg } = $a;
// Pad to 3 digits: 000..009, then 010..099 (one leading zero), then 100.. as they are.
for (let i = 0; i < n; i++) {
  // Starts with the default template (the one starred in Manage templates…), then is saved to the scripts folder.
  const id = await jspg.tabs.add({ name: String(i).padStart(3, "0") + ".js", activate: false });
  await jspg.tabs.save(id);
}
```

Each tab is saved as a file of the same name in the scripts folder (set it once by saving any tab by hand). A file that already exists stops the script with an error instead of being replaced; pass `{ overwrite: true }` to `save` to replace it. Leave `activate: false` out to switch to each tab as it is created (the last one stays shown).

## Script to list sources

Lists every place the playground can read files from — the user folder, each picked folder and each connected Filen account — as `$a.s` has them (read once, when `main.js` loads), with the call to read a file from each. A source's `id` is `local:<root>` (`root` is what `readFile(root, path)` takes) or `filen:<userId>` (what `readFilenFile(userId, path)` takes). Run `await $a.notes.sources.refresh()` and reload the profile to pick up a folder picked or an account connected since.

```JS
const { cons } = $a;
const s = { all: await $a.notes.sources.list(), main: null };

for (const src of s.all) {
  const key = src.id.slice(src.id.indexOf(":") + 1);
  const call = src.kind === "local" ? `readFile("${key}", path)` : `readFilenFile(${key}, path)`;
  const main = src.id === s.main?.id ? " (main)" : "";
  cons.log([`${src.label}${main} — ${call}`]);
}
cons.log(["All sources:", { value: s, expandTo: 2 }]);
```

## Script to dump the main source to local data

```JS
const mainSrc = (await $a.notes.sources.list()).find(source => source.label === "0000");

await $a.ld(async (data, update) => {
    data.s ??= {};
    data.s.main = mainSrc;
    await update();
});
```