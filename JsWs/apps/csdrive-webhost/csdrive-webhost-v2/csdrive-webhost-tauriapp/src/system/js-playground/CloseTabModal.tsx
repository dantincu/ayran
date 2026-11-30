import Modal from '../../components/Modal'

/** "A tab can be closed with or without saving current changes," asked for directly — shown only when the
 * tab being closed actually has unsaved changes (an already-clean tab, or one with no content at all,
 * closes immediately with no prompt, the same as every other "nothing to lose" case in this app). A plain
 * three-button choice, the same shape this app's own branch-overwrite and version-conflict dialogs already
 * use for "more than a yes/no" — closing a dialog (Esc/the ×) answers as Cancel, never as one of the two
 * destructive-adjacent choices. */
export default function CloseTabModal({ name, onSaveAndClose, onCloseWithoutSaving, onCancel }: { name: string; onSaveAndClose: () => void; onCloseWithoutSaving: () => void; onCancel: () => void }) {
  return (
    <Modal title="Close this tab?" onClose={onCancel}>
      <p>
        "{name}" has unsaved changes. What would you like to do?
      </p>
      <div className="dialog-actions">
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" onClick={onCloseWithoutSaving}>
          Close without saving
        </button>
        <button type="button" className="primary" onClick={onSaveAndClose}>
          Save and close
        </button>
      </div>
    </Modal>
  )
}
