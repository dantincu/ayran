// Unsaved edits, kept in memory only (never in the webview's storage), so leaving the editor with
// Android's back button doesn't lose them: the editor offers them back the next time.

export interface Draft {
  word: string
  description: string
}

const drafts = new Map<string, Draft>()

export const draftKey = (index: number, file: string | null) => `${index}/${file ?? ''}`

export const getDraft = (key: string) => drafts.get(key)
export const setDraft = (key: string, draft: Draft) => drafts.set(key, draft)
export const clearDraft = (key: string) => drafts.delete(key)
