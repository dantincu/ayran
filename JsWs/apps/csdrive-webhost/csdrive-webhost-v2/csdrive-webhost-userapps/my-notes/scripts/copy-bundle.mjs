// Copies the built bundle and its two loaders (dist/my-notes.js, dist/my-notes-loader.js,
// dist/my-notes-loader-no-header.js) to the folders that use them as plain copies rather than hard links.
// Each target is relative to the folder in the environment variable A (%A% on Windows).
import { copyFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const targets = ['D/399/999/01/0001/0001/287/294/199/397/998/996/599/01/FF']

const base = process.env.A
if (!base) {
  console.error('The environment variable A is not set.')
  process.exit(1)
}
const files = ['my-notes.js', 'my-notes-loader.js', 'my-notes-loader-no-header.js']
for (const file of files) {
  if (!existsSync(new URL(`../dist/${file}`, import.meta.url))) {
    console.error(`dist/${file} does not exist yet: run npm run build first.`)
    process.exit(1)
  }
}
for (const target of targets) {
  const folder = join(base, target)
  if (!existsSync(folder)) {
    console.error(`${folder} does not exist.`)
    process.exitCode = 1
    continue
  }
  for (const file of files) {
    copyFileSync(new URL(`../dist/${file}`, import.meta.url), join(folder, file))
    console.log(`Copied to ${join(folder, file)}`)
  }
}
