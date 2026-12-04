/** Text as it is compared when searching: lowercase, without diacritics (the same as `names::normalize` in Rust). */
export function normalize(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

/** Sorts words the way the language does, when the language has a code the browser knows. */
export function collator(code: string): Intl.Collator {
  try {
    return new Intl.Collator(code || undefined, { sensitivity: 'base', numeric: true })
  } catch {
    return new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })
  }
}

/** Whether an entry file is a copy the sync kept because of a conflict. */
export function isConflictCopy(file: string): boolean {
  return /\(conflict \d{4}-\d{2}-\d{2} [\d.]+\)/.test(file)
}
