# My JS Playground Library

## Script for loading this profile

The code below is to be pasted into the profile code editor:

```JS
const jspg = ayran.jsPlayground;
jspg.run(await jspg.readFile("user", "jspg/my-lib/main.js"));
```

## Script to create n tabs

The following code, when executed by a tab, will create n tabs whose name will be 000, 001, 002, ..., 00n-1, according to the argument passed in (if its greater than 10, there will be only 1 leading zero and so on):

```JS

```