// `_rf` — Turmerik.RfDirsPairNames: makes a folder pair's names follow its title. The title is the one given, else the
// first heading of the pair's markdown (else, with `:tjs`, the `[note].json` title, else the full folder's name part);
// the markdown file, its heading (when a title is given) and the full folder are renamed after it, and `[note].json`
// takes the title. Works for any pair (`001`, `0002`, `nb`…), not only notes.
//
//   _rf <short folder | md file> [<md file name>] [<title>] [:t:<title>] [:tjs] [:i] [:oal | :oil]
//       [:skcrnt] [:skup:<path>] [:rec:<regex>…]

import { join, isNoteMarkdown, markdownName, markdownTitle, partOf, titleFromMarkdown, withTitleHeading } from '@app/system/notes/noteModel'
import { KEEP_CONTENT, KEEP_FILE, NOTE_JSON } from '@app/lib/appConfig'
import { applyMacros, noValue, parseArgs, replaceTextMacros } from './args'
import { ARG_OPTS, DEFAULT_JOIN_STR, DIR_NAMES_MACROS } from './config'
import { askForLinks, exists, list, mdLinkLine, nameOf, parentOf, pickOne, readJson, readText, updateNoteJson, writeText, type Ctx, type MdLink } from './ctx'
import { updateNoteChildren } from './uc'

interface RfArgs {
  path: string
  mdFileName: string | null
  title: string | null
  updateTitleFromJson: boolean
  interactive: boolean
  addLinks: boolean
  insertLinks: boolean
  skipCurrent: boolean
  skipUntil: string | null
  recursive: RegExp[] | null
}

export async function runRf(ctx: Ctx, rawArgs: string[]): Promise<void> {
  const args: RfArgs = { path: '', mdFileName: null, title: null, updateTitleFromJson: false, interactive: false, addLinks: false, insertLinks: false, skipCurrent: false, skipUntil: null, recursive: null }
  let items = 0
  let path: string | null = null
  for (const arg of parseArgs(applyMacros(rawArgs))) {
    if (arg.flag === null) {
      const value = arg.item.trim() || null
      if (items === 0) path = value
      else if (items === 1) args.mdFileName = value
      else if (items === 2) args.title = value
      else throw new Error('Too many arguments: expected no more than 3 non-flag arguments')
      items++
      continue
    }
    switch (arg.flag) {
      case ARG_OPTS.PrintHelpMessage:
        ctx.log(RF_HELP)
        return
      case ARG_OPTS.SkipCurrentNode:
        noValue(arg)
        args.skipCurrent = true
        break
      case ARG_OPTS.SkipUntilPath:
        args.skipUntil = arg.values.join(':')
        break
      case ARG_OPTS.RecursiveMatchingDirNames:
        args.recursive = arg.values.map((v) => new RegExp(v))
        break
      case ARG_OPTS.InteractiveMode:
        args.interactive = true
        break
      case ARG_OPTS.OpenMdFileAndAddLinks:
        args.addLinks = true
        break
      case ARG_OPTS.OpenMdFileAndInsertLinks:
        args.addLinks = args.insertLinks = true
        break
      case ARG_OPTS.UpdateTitleFromJson:
        args.updateTitleFromJson = true
        break
      case ARG_OPTS.Title:
        args.title = arg.values.join(':')
        break
      case ARG_OPTS.UpdateTimeStamp: // [note].json's UpdatedAt is always updated
      case ARG_OPTS.SkipPdfFileCreation: // no pdf is made here
        break
      case ARG_OPTS.OpenMdFileAndDeferUpdate:
        ctx.print('warn', `:${arg.flag} (open the md file and wait) isn't available here: edit the file first, then run _rf.`)
        return
      default:
        throw new Error(`Invalid flag :${arg.flag}`)
    }
  }
  args.path = ctx.resolve(path)
  if (args.skipUntil !== null) args.skipUntil = ctx.resolve(args.skipUntil)
  await refresh(ctx, args)
  await updateNoteChildren(ctx, { workDir: parentOf(args.path), onlyIfValidJsonExists: true })
}

/** Returns whether skipping (`:skup`) has stopped. */
async function refresh(ctx: Ctx, args: RfArgs): Promise<boolean> {
  let shortDir = args.path
  let mdFileName = args.mdFileName
  const entry = await exists(ctx, shortDir)
  if (!entry) throw new Error(`/${shortDir} doesn't exist.`)
  if (!entry.isDirectory) {
    mdFileName = nameOf(shortDir)
    shortDir = parentOf(shortDir)
  }
  const stopSkipping = args.skipUntil === null || args.skipUntil === shortDir
  if (!args.skipCurrent && stopSkipping) await refreshPair(ctx, shortDir, mdFileName, args)

  if (args.recursive) {
    const subFolders = (await list(ctx, shortDir)).filter((e) => e.isDirectory).map((e) => join(shortDir, e.name))
    const matching = subFolders.filter((f) => args.recursive!.some((re) => re.test(f) || re.test(f.replace(/\//g, '\\'))))
    let stopped = stopSkipping
    for (const folder of matching) {
      stopped = await refresh(ctx, { ...args, path: folder, mdFileName: null, title: null, skipCurrent: false, skipUntil: stopped ? null : args.skipUntil, addLinks: false, insertLinks: false })
    }
    if (matching.length > 0) await updateNoteChildren(ctx, { workDir: shortDir, onlyIfValidJsonExists: true })
    return stopped
  }
  return stopSkipping
}

async function refreshPair(ctx: Ctx, shortDir: string, mdFileNameArg: string | null, args: RfArgs): Promise<void> {
  const parent = parentOf(shortDir)
  const shortName = nameOf(shortDir)
  let title = args.title ? replaceTextMacros(args.title, DIR_NAMES_MACROS) : null
  const updateHeading = title !== null

  if (title === null && args.updateTitleFromJson) {
    const json = await readJson(ctx, join(shortDir, NOTE_JSON))
    if (!json) throw new Error('Could not update title from json file because the json file does not exist')
    const fromJson = typeof json.Title === 'string' ? json.Title.trim() : ''
    if (!fromJson) throw new Error('Could not update title from json file because there is no title in the json file')
    title = fromJson
  }

  // The markdown file and its title: the one named, else the only `…[note].md` with a heading (asked when there are several).
  let mdFileName = mdFileNameArg
  let mdTitle: string | null = null
  if (mdFileName === null) {
    const candidates: Array<{ name: string; title: string }> = []
    for (const e of await list(ctx, shortDir)) {
      if (e.isDirectory || !isNoteMarkdown(e.name)) continue
      const t = titleFromMarkdown(await readText(ctx, join(shortDir, e.name)))
      if (t) candidates.push({ name: e.name, title: t })
    }
    const chosen = candidates.length === 1 && !args.interactive ? candidates[0] : candidates.length === 0 ? null : await pickOne(ctx, 'These are the .md files to set the title from:', candidates, (c) => `${c.name}  ${c.title}`)
    if (!chosen) ctx.log('Did not find any .md file containing a valid title')
    mdFileName = chosen?.name ?? null
    mdTitle = chosen?.title ?? null
  } else {
    if (!(await exists(ctx, join(shortDir, mdFileName)))) throw new Error(`There is no file /${join(shortDir, mdFileName)} (the second argument names the md file; quote a title that has spaces).`)
    mdTitle = titleFromMarkdown(await readText(ctx, join(shortDir, mdFileName)))
  }

  // The full folder: one named `<short>-…` beside it (asked when there are several).
  const prefix = `${shortName}${DEFAULT_JOIN_STR}`
  const fullNames = (await list(ctx, parent)).filter((e) => e.isDirectory && e.name.startsWith(prefix)).map((e) => e.name)
  const fullName = fullNames.length === 1 && !args.interactive ? fullNames[0] : fullNames.length === 0 ? null : await pickOne(ctx, 'These are the full dir names candidate for being updated', fullNames, (n) => n)
  if (!fullName) ctx.log('Did not find any full dir names candidate for being updated')
  const oldPart = fullName ? fullName.slice(prefix.length) : null

  title = title ?? mdTitle ?? oldPart
  if (!title) throw new Error(`/${shortDir} has no title anywhere (no markdown heading, no full folder): give one.`)

  const links: MdLink[] | null = args.addLinks ? await askForLinks(ctx) : null
  await updateNoteJson(ctx, shortDir, title)

  const part = partOf(title)
  const newMdName = markdownName(title)
  if (mdFileName && newMdName !== mdFileName) {
    if (await exists(ctx, join(shortDir, newMdName))) ctx.print('error', `File ${newMdName} already exists`)
    else {
      await ctx.source.rename(join(shortDir, mdFileName), join(shortDir, newMdName))
      ctx.log(`Renamed ${mdFileName} to ${newMdName}`)
      mdFileName = newMdName
    }
  } else if (!mdFileName && oldPart !== null) {
    const hasAnyMd = (await list(ctx, shortDir)).some((e) => !e.isDirectory && e.name.toLowerCase().endsWith('.md'))
    if (!hasAnyMd) {
      await writeText(ctx, join(shortDir, newMdName), `${markdownTitle(title)}\n`)
      ctx.log(`No .md file found at all, so wrote title ${title} to new md file ${newMdName}`)
      mdFileName = newMdName
    }
  }

  const mdPath = mdFileName ? join(shortDir, mdFileName) : null
  if (mdPath && updateHeading) await writeText(ctx, mdPath, withTitleHeading(await readText(ctx, mdPath), title))

  const newFullName = `${prefix}${part}`
  if (fullName && fullName !== newFullName) {
    await ctx.source.rename(join(parent, fullName), join(parent, newFullName))
    ctx.log(`Renamed ${fullName} to ${newFullName}`)
  } else if (!fullName) {
    await ctx.source.mkdir(join(parent, newFullName))
    ctx.log(`Created ${newFullName}`)
  }
  await writeText(ctx, join(parent, newFullName, KEEP_FILE), KEEP_CONTENT)

  if (mdPath && links && links.length > 0) await addLinks(ctx, mdPath, links, args.insertLinks)
}

/** Appends the links to the markdown, or (`:oil`) puts them right under its first heading. */
export async function addLinks(ctx: Ctx, mdPath: string, links: MdLink[], insert: boolean): Promise<void> {
  const lines = (await readText(ctx, mdPath)).split(/\r?\n/)
  if (lines.length > 0 && lines[lines.length - 1].trim() !== '') lines.push('')
  const heading = insert ? lines.findIndex((l) => l.trim().startsWith('# ')) : -1
  if (heading < 0) {
    for (const link of links) lines.push(mdLinkLine(link), '')
  } else {
    let at = heading + 2
    for (const link of links) {
      lines.splice(at, 0, mdLinkLine(link), '')
      at += 2
    }
  }
  await writeText(ctx, mdPath, lines.join('\n'))
}

const RF_HELP = `_rf — makes a folder pair's names follow its title (Turmerik.RfDirsPairNames)

  <path>           the short folder (or its md file), relative to the current folder
  <md file name>   which md file to read the title from (default: the only …[note].md with a heading)
  <title> | :t:<title>  a new title: the md heading is rewritten too
  :tjs             takes the title from [note].json
  :i               asks which md file / full folder when there is more than one
  :oal / :oil      asks for links to append / insert under the heading
  :rec:<regex>…    also every subfolder whose path matches one of the regexes, recursively
  :skcrnt          skips the folder itself (with :rec)
  :skup:<path>     skips everything until that folder (with :rec)`
