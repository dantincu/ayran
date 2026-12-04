// `_uc` — Turmerik.UpdateNoteChildren: rewrites a folder's `[note-children].json` from the note folders actually in it
// (each child's own `[note].json`), optionally for every note below too.
//
//   _uc [:wd:<folder>] [:rec]

import { CHILDREN_JSON, join, NOTE_JSON, readNote } from '@app/system/notes/noteModel'
import { INDEX_DIGITS } from '@app/system/notes/noteIndexes'
import { applyMacros, noValue, parseArgs } from './args'
import { ARG_OPTS } from './config'
import { list, readJson, writeJson, type Ctx } from './ctx'

const NOTE_INDEX = new RegExp(`^\\d{${INDEX_DIGITS}}$`)

export interface UcArgs {
  workDir: string
  recursive?: boolean
  /** Only rewrite the file when there already is one whose every entry has a title (what the other tools ask for). */
  onlyIfValidJsonExists?: boolean
}

export async function runUc(ctx: Ctx, rawArgs: string[]): Promise<void> {
  let workDir: string | null = null
  let recursive = false
  for (const arg of parseArgs(applyMacros(rawArgs))) {
    if (arg.flag === null) throw new Error(`_uc takes no plain arguments (got "${arg.item}").`)
    if (arg.flag === ARG_OPTS.WorkDir) workDir = arg.values.join(':')
    else if (arg.flag === ARG_OPTS.RecursiveMatchingDirNames) {
      noValue(arg)
      recursive = true
    } else throw new Error(`Invalid flag :${arg.flag}`)
  }
  await updateNoteChildren(ctx, { workDir: ctx.resolve(workDir), recursive })
}

/** Returns `false` when the person chose to stop. */
export async function updateNoteChildren(ctx: Ctx, args: UcArgs): Promise<boolean> {
  ctx.log(`Fetching note children for path: /${args.workDir}`)
  const childrenPath = join(args.workDir, CHILDREN_JSON)
  const existing = await readJson(ctx, childrenPath)
  if (args.onlyIfValidJsonExists) {
    const notes = existing?.ChildNotes
    const valid = notes !== null && typeof notes === 'object' && Object.values(notes as Record<string, unknown>).every((v) => typeof (v as { Title?: unknown })?.Title === 'string')
    if (!valid) {
      ctx.print('warn', 'Valid existing json not found for this path')
      return true
    }
  }

  const folders = (await list(ctx, args.workDir)).filter((e) => e.isDirectory && NOTE_INDEX.test(e.name)).map((e) => e.name).sort()
  const childNotes: Record<string, { Title: string; CreatedAt?: string; UpdatedAt?: string }> = {}
  for (const index of folders) {
    const folder = join(args.workDir, index)
    let note = await readNote(ctx.source, folder)
    while (!note) {
      const json = await readJson(ctx, join(folder, NOTE_JSON))
      const problem = json ? 'There is no note title set' : 'There is no note json file'
      const answer = (await ctx.ask(`${problem} for short dir name ${index}; do you wish to continue (y/n/r)?`)).trim().toLowerCase()
      if (answer === 'r') {
        note = await readNote(ctx.source, folder)
        continue
      }
      if (answer === 'y') break
      ctx.print('warn', 'Stopping the updating of note children')
      return false
    }
    if (!note) continue
    childNotes[index] = { Title: note.title, ...(note.createdAt ? { CreatedAt: note.createdAt } : {}), ...(note.updatedAt ? { UpdatedAt: note.updatedAt } : {}) }
  }
  await writeJson(ctx, childrenPath, { ...(existing ?? {}), ChildNotes: childNotes })
  ctx.log(`Wrote ${Object.keys(childNotes).length} child note(s) to /${childrenPath}`)

  if (args.recursive) {
    for (const index of Object.keys(childNotes)) {
      if (!(await updateNoteChildren(ctx, { workDir: join(args.workDir, index), recursive: true }))) return false
    }
  }
  return true
}
