import Modal from './Modal'

/** The second (and last) step of "Insert a path…": the explorer (`FileExplorerModal`, or Notes' own
 * `InsertPathModal`) already named the file — this just asks whether to insert it relative to the file being
 * edited or as an absolute path (from the notebook root, in a note editor, or the storage root otherwise — the
 * caller has already worked out both strings, this only shows them). With `image` (a picture just made from the
 * clipboard), it offers four: a markdown image (`![](…)`) or the plain path, each relative or absolute. `onPick`
 * gets the text to insert, already wrapped. */
export default function PathStyleModal({
  relative,
  absolute,
  image = false,
  onPick,
  onClose,
}: {
  relative: string
  absolute: string
  image?: boolean
  onPick: (text: string) => void
  onClose: () => void
}) {
  const choices = image
    ? [
        { label: 'Markdown image, relative', text: `![](${relative})` },
        { label: 'Markdown image, absolute', text: `![](${absolute})` },
        { label: 'Path, relative', text: relative },
        { label: 'Path, absolute', text: absolute },
      ]
    : [
        { label: 'Relative', text: relative },
        { label: 'Absolute', text: absolute },
      ]
  return (
    <Modal title={image ? 'Insert this image' : 'Insert this path'} onClose={onClose}>
      {/* `data-primary-actions` (`lib/buttonRowKeyboard.ts`) is what makes these three buttons a recognized
       * "row of buttons" — Left/Right/Home/End/Page Up/Page Down and the Alt+N/P/./,/]/['/; fast-nav moves
       * already apply to *any* row matching that marker, with no keyboard handling of its own needed here
       * (item 2 of the todo). Without the marker, an unmounted modal's buttons were only ever reached by
       * Alt+Shift+J's own "first enabled button" fallback — which focuses one, but `currentRow()` then finds
       * no row to navigate *within*, since a plain, unmarked `.dialog-actions` matches none of `ROW_SELECTOR`.
       * `autoFocus` on the first button means the row is already usable the instant the modal opens, not only
       * once Alt+Shift+J is pressed by hand. */}
      <div className="dialog-actions" data-primary-actions data-vertical style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
        {choices.map((c, i) => (
          <button key={c.label} type="button" autoFocus={i === 0} onClick={() => onPick(c.text)}>
            {c.label} — <code>{c.text}</code>
          </button>
        ))}
        <button type="button" onClick={onClose}>
          Cancel
        </button>
      </div>
    </Modal>
  )
}
