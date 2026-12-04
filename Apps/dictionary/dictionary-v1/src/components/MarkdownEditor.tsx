import { useEffect, useRef } from 'react'
import { EditorState } from '@codemirror/state'
import { EditorView, keymap, placeholder as placeholderExtension, drawSelection, highlightActiveLine } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, indentWithTab, undo, redo } from '@codemirror/commands'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { languages } from '@codemirror/language-data'
import { syntaxHighlighting, defaultHighlightStyle, HighlightStyle } from '@codemirror/language'
import { tags } from '@lezer/highlight'

const markdownStyle = HighlightStyle.define([
  { tag: tags.heading1, fontSize: '1.3em', fontWeight: '700' },
  { tag: tags.heading2, fontSize: '1.15em', fontWeight: '700' },
  { tag: [tags.heading3, tags.heading4, tags.heading5, tags.heading6], fontWeight: '700' },
  { tag: tags.strong, fontWeight: '700' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.link, color: 'var(--accent)' },
  { tag: tags.url, color: 'var(--muted)' },
  { tag: tags.monospace, fontFamily: 'var(--mono)' },
  { tag: [tags.processingInstruction, tags.meta], color: 'var(--muted)' },
])

const theme = EditorView.theme({
  '&': { backgroundColor: 'var(--surface)', color: 'var(--text)', fontSize: '16px' },
  '.cm-content': { fontFamily: 'var(--sans)', padding: '12px 4px', caretColor: 'var(--text)' },
  '.cm-cursor': { borderLeftColor: 'var(--text)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-activeLine': { backgroundColor: 'var(--active-line)' },
  '.cm-placeholder': { color: 'var(--muted)' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: 'var(--selection)' },
})

/** Wraps the selection in `before`/`after`, or inserts them around a placeholder. */
function wrap(view: EditorView, before: string, after: string, placeholderText: string) {
  const { from, to } = view.state.selection.main
  const selected = view.state.sliceDoc(from, to) || placeholderText
  view.dispatch({
    changes: { from, to, insert: before + selected + after },
    selection: { anchor: from + before.length, head: from + before.length + selected.length },
  })
  view.focus()
}

/** Adds `prefix` to the start of every selected line. */
function prefixLines(view: EditorView, prefix: string) {
  const { from, to } = view.state.selection.main
  const changes = []
  for (let pos = from; pos <= to; ) {
    const line = view.state.doc.lineAt(pos)
    changes.push({ from: line.from, insert: prefix })
    pos = line.to + 1
  }
  view.dispatch({ changes })
  view.focus()
}

/** The markdown editor (CodeMirror 6), with a small toolbar for the things that are hard to type on a phone. */
export default function MarkdownEditor({ value, onChange, placeholder }: {
  value: string
  onChange: (value: string) => void
  placeholder?: string
}) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  useEffect(() => {
    const editor = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          history(),
          drawSelection(),
          highlightActiveLine(),
          EditorView.lineWrapping,
          markdown({ base: markdownLanguage, codeLanguages: languages }),
          syntaxHighlighting(markdownStyle),
          syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
          keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
          placeholderExtension(placeholder ?? ''),
          theme,
          EditorView.contentAttributes.of({ autocapitalize: 'sentences', spellcheck: 'true' }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) onChangeRef.current(update.state.doc.toString())
          }),
        ],
      }),
    })
    view.current = editor
    return () => editor.destroy()
    // Created once: later values come from the editor's own edits.
  }, [])

  const run = (action: (v: EditorView) => void) => () => view.current && action(view.current)

  return (
    <div className="editor">
      <div className="editor-toolbar" onMouseDown={(e) => e.preventDefault()}>
        <button title="Bold" onClick={run((v) => wrap(v, '**', '**', 'bold'))}><b>B</b></button>
        <button title="Italic" onClick={run((v) => wrap(v, '*', '*', 'italic'))}><i>I</i></button>
        <button title="Heading" onClick={run((v) => prefixLines(v, '## '))}>H</button>
        <button title="List" onClick={run((v) => prefixLines(v, '- '))}>•</button>
        <button title="Numbered list" onClick={run((v) => prefixLines(v, '1. '))}>1.</button>
        <button title="Quote" onClick={run((v) => prefixLines(v, '> '))}>❝</button>
        <button title="Code" onClick={run((v) => wrap(v, '`', '`', 'code'))}>{'</>'}</button>
        <button title="Link" onClick={run((v) => wrap(v, '[', '](https://)', 'text'))}>🔗</button>
        <button title="Undo" onClick={run((v) => { undo(v); v.focus() })}>↶</button>
        <button title="Redo" onClick={run((v) => { redo(v); v.focus() })}>↷</button>
      </div>
      <div className="editor-host" ref={host} />
    </div>
  )
}
