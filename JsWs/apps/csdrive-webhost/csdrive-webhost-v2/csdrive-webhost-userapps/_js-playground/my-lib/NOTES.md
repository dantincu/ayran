# My JS Playground Library

## Script for loading this profile

The code below is to be pasted into the profile code editor:

```JS
const jspg = ayran.jsPlayground;
jspg.run(await jspg.readFile("user", "jspg/my-lib/main.js"));
```

## Script to create n tabs

`createTabs(n, makeCode)` creates and saves n tabs named 000.js, 001.js, 002.js, …, padded to 3 digits (010.js and on have one leading zero, 100.js and on none). Each tab's code is what `makeCode(template, i)` returns: `template` is the default template's code (the one starred in Manage templates…, `""` when none is set) and `i` is the tab's number, from 0. Leave `makeCode` out to use the template as it is.

```JS
// The default template's code, or "" when none is set or it can't be read.
async function readDefaultTemplate() {
  const name = JSON.parse((await $a.t3i.invoke("get_app_state", { key: "jsPlayground.defaultTemplate" })) ?? "null");
  const dir = JSON.parse((await $a.t3i.invoke("get_app_state", { key: "jsPlayground.templatesDirectory" })) ?? "null");
  if (!name || !dir) return "";
  try {
    return await $a.jspg.readFile(dir.root, dir.path ? `${dir.path}/${name}` : name);
  } catch {
    return "";
  }
}

async function createTabs(n, makeCode = (template) => template) {
  const template = await readDefaultTemplate();
  for (let i = 0; i < n; i++) {
    const code = await makeCode(template, i);
    const id = await $a.jspg.tabs.add({ name: String(i).padStart(3, "0") + ".js", code, activate: false });
    await $a.jspg.tabs.save(id);
  }
}

await createTabs(12, (template, i) => {
    let name = '';

    switch(i) {
        case 0:
            break;
        case 1:
        case 2:
            name = '288';
            break;
        case 3:
        case 4:
            name = '287';
            break;
        case 5:
        case 6:
            name = '293';
            break;
        case 7:
        case 8:
            name = '294';
            break;
    }

    template = template.replaceAll("// {!!}", name);
    return template;
});
```

Each tab is saved as a file of the same name in the scripts folder (set it once by saving any tab by hand). A file that already exists stops the script with an error instead of being replaced; pass `{ overwrite: true }` to `save` to replace it. Remove `activate: false` to switch to each tab as it's created (the last one stays shown). `makeCode` may be `async`.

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