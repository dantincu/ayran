import { useState } from 'react'
import { FolderOpen, Plus, Save, RotateCcw, X } from 'lucide-react'
import Modal from '../../components/Modal'
import IconButton from '../../components/IconButton'
import ReorderList from '../../components/ReorderList'
import { kbdItem, useModalListKeyboard } from '../../lib/keyboard'
import { isTabDirty, type PlaygroundTab } from './playgroundTabs'

/** "Opening a popup modal listing all tabs" — asked for directly, since the tabs themselves are
 * deliberately *not* shown as a regular, always-visible tab strip ("only the name of the current tab will
 * be shown at the top"). Reorderable with drag-and-drop or the up/down arrows (`ReorderList`, the same
 * component the window/tab/tab-group lists already use for exactly this), plus the ordinary keyboard-focus
 * navigation every other list in this app has (`useModalListKeyboard` — Up/Down/Home/End/Page Up/Down/Enter
 * to switch to the focused tab), layered on top: the two don't conflict — `ReorderList`'s own drag/arrow-
 * button reordering is driven by clicks and a checkbox-based selection, never by a `keydown` listener, so
 * this modal's own arrow-key *focus* navigation never fights it. */
export default function TabsModal({
  tabs,
  activeId,
  onReorder,
  onActivate,
  onAdd,
  onSave,
  onDiscard,
  onOpenFromFile,
  onCloseTab,
  onClose,
  nestedModalOpen,
}: {
  tabs: PlaygroundTab[]
  activeId: string
  onReorder: (tabs: PlaygroundTab[]) => void
  onActivate: (id: string) => void
  onAdd: () => void
  onSave: (id: string) => void
  onDiscard: (id: string) => void
  onOpenFromFile: (id: string) => void
  onCloseTab: (id: string) => void
  onClose: () => void
  /** True while "Open a saved file…", "Save this tab as…" or the close-tab confirmation is open *on top of*
   * this modal — found live: with none of this, this modal's own `useModalListKeyboard` (registered first,
   * so its listener runs before the nested modal's own) kept reacting to every arrow/Home/End/Enter press
   * meant for whatever opened over it, silently moving *this* modal's own focus and calling
   * `e.preventDefault()` before the nested modal's identical listener ever got a chance to see the key at
   * all. `useModalListKeyboard`'s own `enabled` option exists for exactly this ("another list on top") —
   * this was simply the first place in the app two list-driven modals were ever nested, so nothing had
   * needed it until now. */
  nestedModalOpen?: boolean
}) {
  const [focusedId, setFocusedId] = useState<string | null>(activeId)
  const focusedIndex = tabs.findIndex((t) => t.id === focusedId)

  useModalListKeyboard({
    count: tabs.length,
    focused: focusedIndex,
    setFocused: (i) => setFocusedId(tabs[i]?.id ?? null),
    onActivate: (i) => {
      const tab = tabs[i]
      if (tab) {
        onActivate(tab.id)
        onClose()
      }
    },
    enabled: !nestedModalOpen,
  })

  return (
    <Modal title="JS Playground — tabs" onClose={onClose} wide>
      <ReorderList
        items={tabs}
        getId={(t) => t.id}
        onChange={onReorder}
        renderItem={(tab) => {
          const dirty = isTabDirty(tab)
          const index = tabs.findIndex((t) => t.id === tab.id)
          return (
            <div className="window-item-row" {...kbdItem(focusedIndex, index, (i) => setFocusedId(tabs[i]?.id ?? null))}>
              <button
                type="button"
                className={`entry-name window-item-main link-button ${tab.id === activeId ? 'active' : ''}`}
                onClick={() => {
                  onActivate(tab.id)
                  onClose()
                }}
              >
                {tab.name}
                {dirty && <span className="muted"> — unsaved changes</span>}
              </button>
              <span className="row-actions">
                <IconButton icon={Save} label={`Save "${tab.name}"`} onClick={() => onSave(tab.id)} disabled={!dirty} />
                <IconButton icon={RotateCcw} label={`Discard "${tab.name}"'s unsaved changes`} onClick={() => onDiscard(tab.id)} disabled={!tab.saved || !dirty} />
                <IconButton icon={FolderOpen} label={`Open a saved file into "${tab.name}"`} onClick={() => onOpenFromFile(tab.id)} />
                <IconButton icon={X} label={`Close "${tab.name}"`} onClick={() => onCloseTab(tab.id)} />
              </span>
            </div>
          )
        }}
      />
      <div className="dialog-actions">
        <button type="button" onClick={onClose}>
          Close
        </button>
        <button type="button" className="primary" onClick={onAdd}>
          <Plus size={14} aria-hidden="true" /> Add a tab
        </button>
      </div>
    </Modal>
  )
}
