import { useState, useCallback, useEffect } from 'react'

/** 判断事件目标是否为可编辑元素（输入框内应放行浏览器原生撤销/重做） */
function isEditableTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  if (!el) return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || !!el.isContentEditable
}

export function useUndoRedo<T>(initial: T) {
  const [{ present, past, future, version }, setHistory] = useState(() => ({
    present: initial,
    past: [] as T[], future: [] as T[], version: 0,
  }))
  const push = useCallback((value: T) => {
    setHistory(h => ({ past: [...h.past.slice(-99), h.present], present: value, future: [], version: h.version + 1 }))
  }, [])
  const undo = useCallback(() => {
    setHistory(h => !h.past.length ? h : {
      past: h.past.slice(0, -1), present: h.past.at(-1)!, future: [h.present, ...h.future], version: h.version + 1,
    })
  }, [])
  const redo = useCallback(() => {
    setHistory(h => !h.future.length ? h : {
      past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1), version: h.version + 1,
    })
  }, [])

  // Ctrl+Z / Ctrl+Y（焦点在输入框时交给浏览器原生处理）
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target)) return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault()
        undo()
      }
      if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
        e.preventDefault()
        redo()
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [undo, redo])

  return { present, version, push, undo, redo, canUndo: past.length > 0, canRedo: future.length > 0 }
}
