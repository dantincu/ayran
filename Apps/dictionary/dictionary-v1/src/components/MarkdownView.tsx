import MarkdownIt from 'markdown-it'
import { useMemo, type MouseEvent } from 'react'
import { openUrl } from '@tauri-apps/plugin-opener'

// Raw HTML in a description is shown as text, never run: `html: false`. markdown-it also refuses
// `javascript:` and similar links on its own.
const md = new MarkdownIt({ html: false, linkify: true, typographer: true })

/** A description, as rich text. Links open in the system browser, never inside the app. */
export default function MarkdownView({ source }: { source: string }) {
  const html = useMemo(() => md.render(source), [source])

  const onClick = (event: MouseEvent<HTMLDivElement>) => {
    const link = (event.target as HTMLElement).closest('a')
    if (!link) return
    event.preventDefault()
    const url = link.getAttribute('href') ?? ''
    if (/^(https?:|mailto:)/i.test(url)) void openUrl(url)
  }

  if (!source.trim()) return <p className="muted">No description yet.</p>
  return <div className="markdown" onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />
}
