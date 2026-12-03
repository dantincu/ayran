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
const n = 12; // how many tabs to create
const jspg = ayran.jsPlayground;
// Pad to 3 digits: 000..009, then 010..099 (one leading zero), then 100.. as they are.
for (let i = 0; i < n; i++) {
  jspg.tabs.add({ name: String(i).padStart(3, "0"), activate: false });
}
```

Each new tab starts with the default template (if one is starred in Manage templates…). Pass `code: ""` to `add` to start them empty instead, and leave `activate: false` out to switch to each tab as it is created (the last one stays shown).