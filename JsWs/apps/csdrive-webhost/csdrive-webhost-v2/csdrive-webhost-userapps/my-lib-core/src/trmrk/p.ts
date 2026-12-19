// `_p` — Turmerik.MkFsDirsPair: makes a pair of folders — a note (`:n`), a note section (`:s[:rank]`), a note's files /
// internals / notebook pair (`:nf`, `:ni`, `:nb`) or a plain pair — and, with `:+` / `:=` / `:-`, a whole tree of them in
// one command. Notes and sections are made by the Notes app's own `createNote`, so they are numbered and laid out exactly
// as Notes makes them; a plain pair gets the first free index (or the short name given).
//
//   _p <title> [<short name>] [<join string>] [flags]… [:+ <child node> | := <sibling node> | :- (back to the parent)]…
//
// Not ported (they need the web, a browser engine or the OS): fetching a url's page title (it is typed or taken from the
// url / the clipboard instead), making pdf files, and opening the md file in an editor.

import { changeNoteIndex, createNote, ensureNoteFiles, ensureNotebookInternals, findMarkdown, join, markdownName, markdownTitle, partOf } from '@app/system/notes/noteModel'
import { NOTE_ITEMS, type NoteInterval } from '@app/system/notes/noteIndexes'
import { dotNetTimestamp } from '@app/system/notes/notebookFile'
import { nextPairIndex } from '@app/lib/folderPairs'
import { config, KEEP_CONTENT, KEEP_FILE, NOTE_JSON } from '@app/lib/appConfig'
import { applyMacros, noValue, P_MACRO_MODIFIERS, parseArgs, replaceTextMacros } from './args'
import { ARG_MACROS, ARG_OPTS, DEFAULT_JOIN_STR, DIR_NAMES_MACROS } from './config'
import { askForLinks, clipboardText, encodeForMd, exists, list, mdLinkLine, readText, titleFromUrl, writeJson, writeText, type Ctx, type MdLink } from './ctx'
import { sectionInterval } from './ux'
import { updateNoteChildren } from './uc'

interface PNode {
  title: string | null
  shortDirName: string | null
  joinStr: string | null
  resTitle: string | null
  url: string | null
  isUri: boolean
  titleFrom: 'url' | 'clipboard' | null
  firstContent: string | null
  skipMd: boolean
  createNote: boolean
  section: { rank: string | null } | null
  notebook: boolean
  internals: boolean
  files: boolean
  addLinks: boolean
  insertLinks: boolean
  argsCount: number
  parent: PNode | null
  children: PNode[]
}

const newNode = (parent: PNode | null): PNode => ({
  title: null, shortDirName: null, joinStr: null, resTitle: null, url: null, isUri: false, titleFrom: null, firstContent: null,
  skipMd: false, createNote: false, section: null, notebook: false, internals: false, files: false, addLinks: false, insertLinks: false,
  argsCount: 0, parent, children: [],
})

export async function runP(ctx: Ctx, rawArgs: string[]): Promise<void> {
  const roots: PNode[] = [newNode(null)]
  let current = roots[0]
  let siblings = roots
  let workDir: string | null = null
  const unsupported = new Set<string>()

  for (const arg of parseArgs(applyMacros(rawArgs, { macros: ARG_MACROS, modifiers: P_MACRO_MODIFIERS }))) {
    if (arg.flag === null) {
      const value = arg.item
      if (current.argsCount === 0) current.title = value.trim() || null
      else if (current.argsCount === 1) current.shortDirName = value.trim() || null
      else if (current.argsCount === 2) current.joinStr = value
      else throw new Error('Expected no more than 3 arguments for each node but already received the 4th')
      current.argsCount++
      continue
    }
    switch (arg.flag) {
      case ARG_OPTS.HcyChildNode: {
        const child = newNode(current)
        current.children.push(child)
        siblings = current.children
        current = child
        break
      }
      case ARG_OPTS.HcyParentNode: {
        if (!current.parent) throw new Error(':- has no parent node to go back to.')
        current = current.parent
        siblings = current.parent ? current.parent.children : roots
        break
      }
      case ARG_OPTS.HcySibblingNode: {
        const sibling = newNode(current.parent)
        siblings.push(sibling)
        current = sibling
        break
      }
      case ARG_OPTS.PrintHelpMessage:
        ctx.log(P_HELP)
        return
      case ARG_OPTS.PrintConfigSection:
        printConfig(ctx, arg.values)
        return
      case ARG_OPTS.WorkDir:
        workDir = arg.values.join(':')
        break
      case ARG_OPTS.Title:
        current.resTitle = arg.values.join(':')
        break
      case ARG_OPTS.Url:
      case ARG_OPTS.Uri: {
        const values = [...arg.values]
        if (values.length < 2) throw new Error(`:${arg.flag} needs a url.`)
        if (values.length > 2 && (values[0] === '-' || values[0] === '_')) current.titleFrom = values.shift() === '-' ? 'url' : 'clipboard'
        current.url = values.join(':')
        current.isUri = arg.flag === ARG_OPTS.Uri
        break
      }
      case ARG_OPTS.SkipMdFileCreation:
        noValue(arg)
        current.skipMd = true
        break
      case ARG_OPTS.CreateNote:
        noValue(arg)
        current.createNote = true
        break
      case ARG_OPTS.CreateNoteSection:
        current.section = { rank: arg.values[0] || null }
        break
      case ARG_OPTS.CreateNoteBook:
        noValue(arg)
        current.notebook = true
        break
      case ARG_OPTS.CreateNoteInternalsDir:
        noValue(arg)
        current.internals = true
        break
      case ARG_OPTS.CreateNoteFilesDir:
        noValue(arg)
        current.files = true
        break
      case ARG_OPTS.OpenMdFileAndAddLinks:
        current.addLinks = true
        break
      case ARG_OPTS.OpenMdFileAndInsertLinks:
        current.addLinks = current.insertLinks = true
        break
      case ARG_OPTS.OpenMdFile:
      case ARG_OPTS.OpenMdFileAndWatch:
      case ARG_OPTS.OpenMdFileInteractively:
      case ARG_OPTS.CreatePdfFile:
      case ARG_OPTS.SkipPdfFileCreation:
        unsupported.add(arg.flag)
        break
      default:
        throw new Error(`Invalid flag :${arg.flag}`)
    }
  }
  for (const flag of unsupported) ctx.print('warn', `:${flag} is ignored here (opening the md file in an editor and making pdf files aren't available in the app).`)

  const dir = ctx.resolve(workDir)
  for (const node of roots) await normalizeNode(ctx, node)
  for (const node of roots) await createNode(ctx, dir, node)
  await updateNoteChildren(ctx, { workDir: dir, onlyIfValidJsonExists: true })
}

async function normalizeNode(ctx: Ctx, node: PNode): Promise<void> {
  if (node.url) await takeTitleFromUrl(ctx, node)
  node.title ??= node.resTitle
  if (node.title !== null) node.title = replaceTextMacros(node.title, DIR_NAMES_MACROS)
  for (const child of node.children) await normalizeNode(ctx, child)
}

async function takeTitleFromUrl(ctx: Ctx, node: PNode): Promise<void> {
  const url = node.url!
  if (node.resTitle === null) {
    if (node.titleFrom === 'clipboard') node.resTitle = await clipboardText()
    else {
      const fromUrl = titleFromUrl(url)
      if (node.titleFrom === 'url' && !node.isUri) node.resTitle = fromUrl
      else {
        // The tools fetched the page's title here; nothing in the app may reach the web, so it is typed.
        const answer = await ctx.ask(`Title for ${url} — press Enter to use "${fromUrl}", type a title, or type only spaces to take it from the clipboard:`)
        node.resTitle = answer.trim() ? answer.trim() : answer.length > 0 ? await clipboardText() : node.title ?? fromUrl
      }
    }
  }
  node.firstContent = `[${encodeForMd(node.resTitle!)}](${url})\n\n`
}

function intervalOf(node: PNode): NoteInterval | null {
  if (node.section) return sectionInterval(node.section.rank)
  return node.createNote ? NOTE_ITEMS : null
}

const INTERNALS_INDEX = String(config.notes.internals.noteInternals.from).padStart(config.notes.internals.noteInternals.digits, '0')
const INTERNALS_NAME = config.notes.internals.noteInternals.name ?? '[note-internals]'

/** The note internals pair (`02` + `02-[note-internals]`) — `noteModel` makes the files' and the notebook's, not this one. */
async function ensureNoteInternals(ctx: Ctx, folder: string): Promise<string> {
  const short = join(folder, INTERNALS_INDEX)
  const marker = join(folder, `${INTERNALS_INDEX}-${INTERNALS_NAME}`)
  if (!(await exists(ctx, short))) await ctx.source.mkdir(short)
  if (!(await exists(ctx, marker))) {
    await ctx.source.mkdir(marker)
    await writeText(ctx, join(marker, KEEP_FILE), KEEP_CONTENT)
  }
  return short
}

/** The markdown a new pair starts with: its heading, then the url's link and the links asked for (`:oil` puts those first). */
function appendToMarkdown(base: string, node: PNode, links: MdLink[] | null): string {
  const parts = [node.firstContent ?? '']
  if (links && links.length > 0) {
    const text = links.map((l) => `${mdLinkLine(l)}\n`).join('\n') + '\n'
    if (node.insertLinks) parts.unshift(text)
    else parts.push(text)
  }
  return base + parts.join('')
}

async function createNode(ctx: Ctx, workDir: string, node: PNode): Promise<void> {
  const links = node.addLinks ? await askForLinks(ctx) : null
  const interval = intervalOf(node)
  let shortDir: string

  if (interval) {
    if (!node.title) throw new Error('A note needs a title.')
    let note = await createNote(ctx.source, workDir, node.title, new Date(), interval)
    if (node.shortDirName && node.shortDirName !== note.index) note = await changeNoteIndex(ctx.source, note, node.shortDirName)
    shortDir = note.folder
    const md = await findMarkdown(ctx.source, shortDir)
    if (md) {
      if (node.skipMd) await ctx.source.remove(md, false)
      else if (node.firstContent || links) await writeText(ctx, md, appendToMarkdown((await readText(ctx, md)).replace(/\n*$/, '\n\n'), node, links))
    }
    if (node.internals) await ensureNoteInternals(ctx, shortDir)
    if (node.files) await ensureNoteFiles(ctx.source, shortDir)
    ctx.log(`Created ${interval.label === NOTE_ITEMS.label ? 'note' : interval.label.toLowerCase().replace(/s$/, '')} ${note.index} "${note.title}" in /${workDir}`)
  } else if (node.notebook || node.internals || node.files) {
    // Internal pairs of the folder itself, at the indexes the app's config gives them.
    if (node.notebook) shortDir = await ensureNotebookInternals(ctx.source, workDir)
    if (node.internals) shortDir = await ensureNoteInternals(ctx, workDir)
    if (node.files) shortDir = await ensureNoteFiles(ctx.source, workDir)
    ctx.log(`Created the internal pair(s) of /${workDir}`)
  } else {
    if (!node.title) throw new Error('A pair needs a title (the first argument).')
    const names = (await list(ctx, workDir)).map((e) => e.name)
    const short = node.shortDirName ?? nextPairIndex(names)
    const full = `${short}${node.joinStr ?? DEFAULT_JOIN_STR}${partOf(node.title)}`
    for (const name of [short, full]) if (names.includes(name)) throw new Error(`File path /${join(workDir, name)} already exists`)
    shortDir = join(workDir, short)
    await ctx.source.mkdir(shortDir)
    await ctx.source.mkdir(join(workDir, full))
    await writeText(ctx, join(workDir, full, KEEP_FILE), KEEP_CONTENT)
    if (!node.skipMd) {
      await writeText(ctx, join(shortDir, markdownName(node.title)), appendToMarkdown(`${markdownTitle(node.title)}\n\n`, node, links))
      await writeJson(ctx, join(shortDir, NOTE_JSON), { Title: node.title, CreatedAt: dotNetTimestamp(new Date()) })
    }
    ctx.log(`Created ${short} / ${full} in /${workDir}`)
  }

  for (const child of node.children) await createNode(ctx, shortDir!, child)
}

function printConfig(ctx: Ctx, values: string[]): void {
  const sections: Record<string, unknown> = { ArgOpts: ARG_OPTS, DirNamesMacrosMap: DIR_NAMES_MACROS, MacrosMap: ARG_MACROS }
  const names = ['AllowedValues', ...Object.keys(sections)]
  const which = values[0] === undefined ? 'AllowedValues' : /^\d+$/.test(values[0]) ? names[Number(values[0])] : values[0]
  const filter = values.length > 1 ? values.slice(1).join(':') : null
  if (!which || which === 'AllowedValues') {
    ctx.log(names.map((n, i) => `${i}: ${n}`).join('\n'))
    return
  }
  let section = sections[which]
  if (section === undefined) throw new Error(`There is no config section "${which}".`)
  if (filter && which !== 'ArgOpts') {
    section = Object.fromEntries(Object.entries(section as Record<string, string | string[]>).filter(([, v]) => (Array.isArray(v) ? v[1] ?? '' : v).includes(filter)))
  }
  ctx.log(JSON.stringify(section, null, 2))
}

const P_HELP = `_p — makes a pair of folders, or a tree of them (Turmerik.MkFsDirsPair)

  <title> [<short name>] [<join string>]   per node; the short name defaults to the next index
  :n               a note item          :s[:<rank>]  a note section (1, 2, 3, 4; none: the archive section)
  :nb / :ni / :nf  the notebook's / the note internals / the note files pair (inside a new note with :n or :s)
  :t:<title>       the title, when the first argument is left empty
  :url:<url>       adds a link to the url to the md file; :url:-:<url> takes the title from the url,
                   :url:_:<url> from the clipboard; otherwise it is asked (:uri always asks)
  :oal / :oil      asks for links to append / insert in the md file
  :skmd            makes no md file
  :wd:<folder>     where to make it (default: the current folder)
  :+  a child node    :=  a sibling node    :-  back to the parent node
  :m:<name>…       expands argument macros (:sm: siblings, :cm: children)   |name| in a title: title macros
  :cfg[:<section>[:<filter>]]  prints the config (0 lists the sections)`
