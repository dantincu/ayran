// The turmerik command-line tools, ported to run in the app: type a command as in CMD — in the JS Playground usually in
// the terminal panel, run with `$a.n.cmd.trmrk.run($s, $p, $a.jspg.terminal.getText())`; in any other page with
// my-lib-core, pass the text from wherever it comes. There is no `cd`: `$p` (a folder of
// the source `$s`) is where every command starts, and paths in a command are relative to it (or, with a leading `/`, to
// the source's root).
//
//   _p   Turmerik.MkFsDirsPair        make a pair of folders (a note, a section, …) or a tree of them
//   _rf  Turmerik.RfDirsPairNames     make a pair's names follow its title
//   _uc  Turmerik.UpdateNoteChildren  rewrite [note-children].json from the folders
//   _ux  Turmerik.UpdFsDirPairsIdxes  renumber the notes of a folder
//
// Each command prints its own help with `:h`.

import type { FileSource } from '@app/system/notes/sources'
import { splitCommandLine } from './args'
import { makeCtx, type TrmrkOptions } from './ctx'
import { runP } from './p'
import { runRf } from './rf'
import { runUc } from './uc'
import { runUx } from './ux'

export type { TrmrkOptions } from './ctx'

const COMMANDS: Record<string, (ctx: ReturnType<typeof makeCtx>, args: string[]) => Promise<void>> = {
  _p: runP,
  _rf: runRf,
  _uc: runUc,
  _ux: runUx,
}

/** Runs every non-empty line of `text` as a command, in order; a line starting with `#` or `rem` is a comment. Stops at the
 * first command that fails (the error is printed and thrown). */
export async function runTrmrk(source: FileSource, path: string, text: string, opts: TrmrkOptions = {}): Promise<void> {
  const ctx = makeCtx(source, path, opts)
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#') || /^rem(\s|$)/i.test(line)) continue
    const [name, ...args] = splitCommandLine(line)
    const command = COMMANDS[name.toLowerCase()] ?? COMMANDS[`_${name.toLowerCase()}`]
    if (!command) {
      ctx.print('error', `Unknown command "${name}" — the commands are ${Object.keys(COMMANDS).join(', ')} (each prints its help with :h).`)
      throw new Error(`Unknown command "${name}"`)
    }
    ctx.print('info', `> ${line}`)
    try {
      await command(ctx, args)
    } catch (e) {
      ctx.print('error', e instanceof Error ? e.message : String(e))
      throw e
    }
  }
}
