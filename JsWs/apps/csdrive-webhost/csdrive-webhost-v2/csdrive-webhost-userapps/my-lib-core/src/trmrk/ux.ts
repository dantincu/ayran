// `_ux` — Turmerik.UpdFsDirPairsIdxes: gives the notes of a folder new indexes, within an interval or converting them
// between note items and note sections. The renaming itself is the Notes app's own (`reassignIndexes`: both folders of
// each pair, in two phases through the temporary prefix, the parent's `[note-children].json` following).
//
//   _ux [:wd:<folder>] [:i] [:n | :s[:<target rank>[:<source rank>]] | :cts[:<rank>] | :ctn[:<rank>]] [<src>:<trg> | <src>::<trg>]…
//
// A mapping is `src:trg` — each a comma-separated list of an index (`199`) or a range (`190-`, `-150`, `-`, `190-180`) — and
// `src::trg` swaps the two. With none, the notes of the interval are renumbered from its start, closing the gaps. Section
// ranks are 1, 2, 3, 4 (primary, secondary, ternary, quaternary); a section with no rank is the archive section (the tools' 100-109).

import { readChildren, reassignIndexes, type NoteRef } from '@app/system/notes/noteModel'
import { NOTE_INTERVALS, NOTE_ITEMS, descends, inInterval, indexText, type NoteInterval } from '@app/system/notes/noteIndexes'
import { applyMacros, noValue, parseArgs, parseIdxesUpdateMapping, type IdxesFilter, type IdxesUpdateMapping } from './args'
import { ARG_OPTS } from './config'
import { updateNoteChildren } from './uc'
import type { Ctx } from './ctx'

const byKey = (key: string) => NOTE_INTERVALS.find((i) => i.key === key)!

/** The interval of a section rank (`1`, `2`, `3`, `4`), or the archive section with none. */
export function sectionInterval(rank: string | null | undefined): NoteInterval {
  switch (rank ?? '') {
    case '':
      return byKey('archiveSection')
    case '1':
      return byKey('primarySections')
    case '2':
      return byKey('secondarySections')
    case '3':
      return byKey('ternarySections')
    case '4':
      return byKey('quaternarySections')
    default:
      throw new Error(`There is no note section rank "${rank}" (1, 2, 3 or 4; none for the archive section).`)
  }
}

interface UxArgs {
  workDir: string
  interactive: boolean
  src: NoteInterval
  trg: NoteInterval
  mappings: IdxesUpdateMapping[]
}

export async function runUx(ctx: Ctx, rawArgs: string[]): Promise<void> {
  let workDir: string | null = null
  let interactive = false
  let srcFromSections = false
  let trgFromSections = false
  let srcRank: string | null = null
  let trgRank: string | null = null
  const mappings: IdxesUpdateMapping[] = []
  for (const arg of parseArgs(applyMacros(rawArgs))) {
    if (arg.flag === null) {
      mappings.push(...parseIdxesUpdateMapping(arg.item))
      continue
    }
    switch (arg.flag) {
      case ARG_OPTS.PrintHelpMessage:
        ctx.log(UX_HELP)
        return
      case ARG_OPTS.InteractiveMode:
        noValue(arg)
        interactive = true
        break
      case ARG_OPTS.WorkDir:
        workDir = arg.values.join(':')
        break
      case ARG_OPTS.CreateNoteSection:
        if (arg.values.length > 2) throw new Error('The flag :s should not be given more than 2 values.')
        srcFromSections = trgFromSections = true
        if (arg.values.length > 0) {
          trgRank = arg.values[0] || null
          srcRank = arg.values[arg.values.length - 1] || null
        }
        break
      case ARG_OPTS.CreateNote:
        noValue(arg)
        srcFromSections = trgFromSections = false
        break
      case ARG_OPTS.ConvertToNoteSections:
        if (arg.values.length > 1) throw new Error('The flag :cts should not be given more than 1 value.')
        trgRank = arg.values[0] || null
        srcFromSections = false
        trgFromSections = true
        break
      case ARG_OPTS.ConvertToNoteItems:
        if (arg.values.length > 1) throw new Error('The flag :ctn should not be given more than 1 value.')
        srcRank = arg.values[0] || null
        srcFromSections = true
        trgFromSections = false
        break
      default:
        throw new Error(`Invalid flag :${arg.flag}`)
    }
  }
  if (mappings.length === 0) mappings.push({ src: [{}], trg: [{}] })
  await updateIndexes(ctx, {
    workDir: ctx.resolve(workDir),
    interactive,
    src: srcFromSections ? sectionInterval(srcRank) : NOTE_ITEMS,
    trg: trgFromSections ? sectionInterval(trgRank) : NOTE_ITEMS,
    mappings,
  })
}

/** `IdxesUpdater.UpdateIdxes`: the new index of every note a mapping picks, checked for overlaps. */
export function computeIndexMap(src: NoteInterval, srcIdxes: number[], trg: NoteInterval, trgIdxes: number[], mappings: IdxesUpdateMapping[]): Map<number, number> {
  const srcStep = descends(src) ? -1 : 1
  const trgStep = descends(trg) ? -1 : 1
  // In the interval's own direction, so "from 190 on" follows the way its indexes are handed out.
  const cmp = (step: number) => (a: number, b: number) => (a - b) * step
  const prev = [...srcIdxes].sort(cmp(srcStep))
  const out = new Map<number, number>()

  for (const mapping of mappings) {
    const from: number[] = []
    for (const f of mapping.src) from.push(...pickSource(prev, f, cmp(srcStep)))
    const to: number[] = []
    for (const f of mapping.trg) to.push(...pickTarget(from.length, f, trg, trgStep))
    if (to.length !== from.length) throw new Error(`The mapping picks ${from.length} source index(es) but ${to.length} target one(s).`)
    from.forEach((s, i) => {
      if (out.has(s)) throw new Error(`Some pair idxes filters overlap. Src idx ${s} already has trg idx ${out.get(s)} when trying to add a second one ${to[i]}`)
      out.set(s, to[i])
    })
  }
  const targets = [...out.values()]
  if (new Set(targets).size !== targets.length) throw new Error('Detected multiple pairs being set to the same idx')
  const staying = trgIdxes.filter((i) => !out.has(i))
  if (staying.some((i) => targets.includes(i))) throw new Error('Detected some pairs being set to existing idxes that would not be changed themselves')
  return out
}

function pickSource(prev: number[], f: IdxesFilter, cmp: (a: number, b: number) => number): number[] {
  if (f.single !== undefined) return [f.single]
  let picked = prev
  if (f.start !== undefined) {
    const start = f.start
    const firstIn = picked.findIndex((i) => cmp(start, i) <= 0)
    picked = firstIn < 0 ? [] : picked.slice(firstIn)
  }
  if (f.end !== undefined) {
    const end = f.end
    const firstOut = picked.findIndex((i) => cmp(end, i) < 0)
    picked = firstOut < 0 ? picked : picked.slice(0, firstOut)
  }
  return picked
}

function pickTarget(count: number, f: IdxesFilter, trg: NoteInterval, step: number): number[] {
  if (f.single !== undefined) return [f.single]
  const idx = Array.from({ length: count }, (_, i) => i)
  if (f.start !== undefined) {
    if (f.end !== undefined) {
      const span = Math.abs(f.end - f.start) + 1
      if (span !== count) throw new Error(`Filter with start idx ${f.start} and end idx ${f.end} totals a count of ${span} which is different than the source idxes count which is ${count}`)
      if ((f.start - f.end) * step > 0) throw new Error(`The provided interval boundaries are not in the correct order: ${f.start} - ${f.end}`)
    }
    return idx.map((i) => f.start! + i * step)
  }
  if (f.end !== undefined) return idx.map((i) => f.end! - (count - i - 1) * step)
  return idx.map((i) => trg.from + i * step)
}

async function updateIndexes(ctx: Ctx, args: UxArgs): Promise<void> {
  const { notes } = await readChildren(ctx.source, args.workDir)
  const inSrc = notes.filter((n) => inInterval(args.src, Number(n.index)))
  const inTrg = notes.filter((n) => inInterval(args.trg, Number(n.index)))
  const map = computeIndexMap(args.src, inSrc.map((n) => Number(n.index)), args.trg, inTrg.map((n) => Number(n.index)), args.mappings)

  const moves: Array<{ note: NoteRef; to: number }> = []
  for (const [from, to] of map) {
    const note = inSrc.find((n) => Number(n.index) === from)
    if (!note) throw new Error(`There is no note with the index ${indexText(from)} in ${args.src.label}.`)
    if (from !== to) {
      moves.push({ note, to })
      ctx.log(`${note.index} -> ${indexText(to)}  ${note.title}`)
    }
  }
  if (moves.length === 0) {
    ctx.log('Nothing to rename: every note already has its index.')
    return
  }
  if (args.interactive) {
    const answer = await ctx.ask('Do you want to go on with the renaming of dir pairs? Type Y for yes, or anything else for no.')
    if (answer.trim().toUpperCase() !== 'Y') {
      ctx.log('No renaming will be performed.')
      return
    }
  }
  await reassignIndexes(ctx.source, args.workDir, moves)
  ctx.print('info', 'Successfully renamed dir pairs to final names')
  await updateNoteChildren(ctx, { workDir: args.workDir })
}

const UX_HELP = `_ux — gives the notes of a folder new indexes (Turmerik.UpdFsDirPairsIdxes)

  :wd:<folder>     the folder whose notes are renumbered (default: the current one)
  :i               asks before renaming
  :n               note items (the default)
  :s[:<trg>[:<src>]] note sections of a rank (1, 2, 3; none: the archive section)
  :cts[:<rank>]    converts note items to note sections
  :ctn[:<rank>]    converts note sections to note items
  <src>:<trg>      maps indexes (199, 190-, -150, 190-180, comma-separated); <src>::<trg> swaps them
                   with no mapping, the interval is renumbered from its start, closing the gaps`
