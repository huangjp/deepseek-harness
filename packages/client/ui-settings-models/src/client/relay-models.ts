/**
 * The 4SAPI relay's model rows, as its settings field stores them and as the
 * shared model editor drafts them.
 *
 * The relay replaces its whole catalog with the list the user records, and one
 * row declares `vision` — whether the model accepts images — where the shared
 * editor holds input types. The route reads that flag and infers it from the
 * model id when the flag is absent, so a row that names no input types leaves
 * the answer to the route. The card therefore reads a stored flag back as the
 * input types it implies and writes those types back as the flag: the editor's
 * image control then reaches the route, and the settings document carries
 * only the fields the route declares.
 */

import type { DeepSeekModelDraft } from './DeepSeekModelsEditor.tsx'

/** One relay model row as the settings field stores it. */
export interface RelayModelRow {
  /** Model id sent on the wire. */
  id?: string
  /** Display name shown in the model selector. */
  name?: string
  /** Whether the model accepts images; absent lets the route infer it from the id. */
  vision?: boolean
  /** Context window in tokens. */
  contextWindow?: number
  /** Output capability in tokens. */
  maxTokens?: number
}

/** The input types a stored flag implies. */
function impliedTypes(vision: boolean | undefined): string[] | undefined {
  if (vision === undefined) return undefined
  return vision ? ['text', 'image'] : ['text']
}

/**
 * The stored flag a row's input types imply.
 *
 * A row that names no input types leaves the flag out, so the route keeps
 * inferring it from the model id.
 * @param input - the row's input types.
 * @returns the flag to store, or undefined when the row names none.
 */
function impliedVision(input: unknown): boolean | undefined {
  if (!Array.isArray(input)) return undefined
  return input.includes('image')
}

/**
 * Read stored relay rows as the shared editor's draft rows.
 *
 * The stored flag becomes the input types it implies; every other field the
 * stored row carries survives, so a field this card does not show is not
 * dropped by an edit.
 * @param rows - the stored rows.
 * @returns the draft rows the editor shows.
 */
export function relayDrafts(rows: readonly DeepSeekModelDraft[]): DeepSeekModelDraft[] {
  return rows.map((row) => {
    const vision = row['vision']
    const types = impliedTypes(typeof vision === 'boolean' ? vision : undefined)
    return types === undefined ? { ...row } : { ...row, input: types }
  })
}

/**
 * Write the shared editor's draft rows as stored relay rows.
 *
 * The input types become the flag the route reads, and the editor's own field
 * leaves the row, so the settings document holds what the route declares.
 * @param rows - the draft rows.
 * @returns the rows to store.
 */
export function relayRows(rows: readonly DeepSeekModelDraft[]): RelayModelRow[] {
  return rows.map((row) => {
    const { input, ...rest } = row
    const stored: RelayModelRow = { ...rest }
    const vision = impliedVision(input)
    if (vision === undefined) Reflect.deleteProperty(stored, 'vision')
    else stored.vision = vision
    return stored
  })
}
