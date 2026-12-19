import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import type { EditorScope } from '../workspace/drafts'
import { attributeStructure } from '../utils/erAttributeMove'
import type { ERState } from '../utils/erEditor'

export const EditorDraftContext = createContext<EditorScope | null>(null)

/**
 * Compare editor values, not serialized output. Serializers can allocate edge IDs,
 * normalize names and run a layout, none of which should dirty a pristine form.
 * Only publish actual edits. A newly mounted editor can already contain a restored draft.
 */
export function useEditorDraft(value: unknown, serialize: () => string, initial?: unknown) {
  const scope = useContext(EditorDraftContext)
  const er = scope?.type === 'er'
  const signature = er ? attributeStructure(value) : JSON.stringify(value)
  const baseline = er && initial ? attributeStructure(initial) : undefined
  const previous = useRef(signature)
  const original = useRef(scope?.store.get(scope.id)?.original ?? signature)
  const base = scope?.base
  const lastBase = useRef(base)
  useLayoutEffect(() => {
    if (!scope) return
    const { store, id } = scope
    if (lastBase.current !== base) {
      lastBase.current = base
      original.current = store.get(id)?.original ?? baseline ?? signature
      previous.current = signature
      return
    }
    if (previous.current === signature) return
    previous.current = signature
    const existing = store.get(id)
    const first = existing?.original ?? original.current
    // Reverting a stale draft to its original content does not match the newer
    // drawing. Keep the draft and its conflict check until an explicit choice.
    if (signature === first && (!existing || existing.base === base)) {
      store.save(id)
      return
    }
    const fields = er ? Object.fromEntries((value as { state: ERState }).state.entities
      .flatMap(entity => entity.fieldsText === undefined ? [] : [[entity.id, entity.fieldsText]])) : undefined
    let json = ''
    try { json = serialize() } catch { /* A partial form cannot be exported. */ }
    store.save(id, { base: existing?.base ?? scope.base, original: first, json, fields })
  }, [scope, value, serialize, signature, baseline, base, er])
}

/** Inputs not yet added to the document (including SQL and code) are scoped to this tab only. */
export function useEditorInput<T>(key: string, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const scope = useContext(EditorDraftContext)
  const [value, setValue] = useState<T>(() => {
    const saved = scope?.store.input(scope.id, key)
    return saved != null && typeof saved === typeof initial && Array.isArray(saved) === Array.isArray(initial)
      ? saved as T : initial
  })
  const original = useRef(JSON.stringify(initial))
  const current = useRef(value)
  const change = useCallback<Dispatch<SetStateAction<T>>>(action => {
    const next = typeof action === 'function'
      ? (action as (previous: T) => T)(current.current)
      : action
    if (Object.is(current.current, next)) return
    current.current = next
    // Clearing a modal and unmounting it can happen in the same event.
    scope?.store.setInput(scope.id, key, original.current === JSON.stringify(next) ? undefined : next)
    setValue(() => next)
  }, [scope, key])
  return [value, change]
}
