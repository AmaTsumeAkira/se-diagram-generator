import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ClipboardPaste, GripVertical, X } from 'lucide-react'
import { useEditorDraft, useEditorInput } from '../../hooks/useEditorDraft'
import { uid } from '../../utils/uid'
import ApplyBar from './ApplyBar'
import QuickImport from './QuickImport'
import { entityToJson, DEFAULT_FONT_FAMILY, DEFAULT_FONT_SIZE, type EntityState } from '../../utils/hierarchyEditor'
import { FontSettings, InlineEdit, NodeCard } from './EditorControls'
import { itemLabels } from './hierarchyDraft'

export default function EntityEditor({ state: initial, onApply }: { state: EntityState; onApply: (json: string) => void }) {
  const { t } = useTranslation()
  const [state, setState] = useState<EntityState>({
    ...initial,
    fontFamily: initial.fontFamily || DEFAULT_FONT_FAMILY,
    fontSize: initial.fontSize || DEFAULT_FONT_SIZE,
  })
  const serialize = () => entityToJson(state)
  useEditorDraft({
    fontSize: state.fontSize, fontFamily: state.fontFamily,
    entities: state.entities.map(ent => [ent.id, ent.label, itemLabels(ent.attributes)]),
    unlinked: itemLabels(state.unlinkedAttributes),
  }, serialize)
  // 编辑态键带父级维度：同一个属性 id 被两个实体引用时，两行不会互抢焦点
  const [editingKey, setEditingKey] = useEditorInput('editing', '')
  const [showImport, setShowImport] = useState(false)

  const addEntity = () => {
    setState((s) => ({ ...s, entities: [...s.entities, { id: uid(), label: t('editor.newEntity'), attributes: [] }] }))
  }
  const removeEntity = (entId: string) => {
    setState((s) => ({ ...s, entities: s.entities.filter((e) => e.id !== entId) }))
    setEditingKey('')
  }
  const renameEntity = (entId: string, label: string) => {
    setState((s) => ({ ...s, entities: s.entities.map((e) => e.id === entId ? { ...e, label } : e) }))
  }
  const addAttr = (entId: string, id: string, label: string) => {
    setState((s) => ({
      ...s,
      entities: s.entities.map((e) => e.id === entId ? { ...e, attributes: [...e.attributes, { id, label }] } : e),
    }))
  }
  const removeAttr = (entId: string, attrId: string) => {
    setState((s) => ({
      ...s,
      entities: s.entities.map((e) => e.id === entId ? { ...e, attributes: e.attributes.filter((a) => a.id !== attrId) } : e),
    }))
    setEditingKey((k) => (k === `${entId}:${attrId}` ? '' : k))
  }
  // A shared attribute has a single label even when edited from its second owner.
  const renameAttr = (attrId: string, label: string) => {
    setState((s) => ({
      ...s,
      entities: s.entities.map((e) => ({
        ...e, attributes: e.attributes.map((a) => a.id === attrId ? { ...a, label } : a),
      })),
    }))
  }
  const moveAttr = (entId: string, from: number, to: number) => {
    setState((s) => ({
      ...s,
      entities: s.entities.map((e) => {
        if (e.id !== entId) return e
        const arr = [...e.attributes]; const [item] = arr.splice(from, 1); arr.splice(to, 0, item)
        return { ...e, attributes: arr }
      }),
    }))
  }
  const removeUnlinked = (attrId: string) => {
    setState((s) => ({ ...s, unlinkedAttributes: (s.unlinkedAttributes || []).filter((a) => a.id !== attrId) }))
    setEditingKey((k) => (k === `unlinked:${attrId}` ? '' : k))
  }
  const renameUnlinked = (attrId: string, label: string) => {
    setState((s) => ({
      ...s,
      unlinkedAttributes: (s.unlinkedAttributes || []).map((a) => a.id === attrId ? { ...a, label } : a),
    }))
  }

  const unlinked = state.unlinkedAttributes || []

  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        <button onClick={addEntity} className="flex-1 py-2 text-sm border-2 border-dashed border-gray-300 rounded hover:border-gray-500 hover:bg-gray-100 text-gray-500">
          {t('editor.addEntity')}
        </button>
        <button onClick={() => setShowImport(true)} className="px-3 py-2 text-sm border border-gray-300 rounded hover:bg-gray-100 text-gray-500">
          <ClipboardPaste size={15} aria-hidden />{t('editor.quickImport')}
        </button>
      </div>

      <FontSettings
        fontFamily={state.fontFamily || DEFAULT_FONT_FAMILY}
        fontSize={state.fontSize || DEFAULT_FONT_SIZE}
        onFontFamilyChange={(fontFamily) => setState((s) => ({ ...s, fontFamily }))}
        onFontSizeChange={(fontSize) => setState((s) => ({ ...s, fontSize }))}
      />

      {state.entities.map((ent) => (
        <NodeCard key={ent.id} type="entity" label={ent.label} count={ent.attributes.length}
          onRename={label => renameEntity(ent.id, label)} onRemove={() => removeEntity(ent.id)}>
            <AttrList scope={ent.id} attributes={ent.attributes} editingKey={editingKey} setEditingKey={setEditingKey}
              onAdd={(id, l) => addAttr(ent.id, id, l)} onRemove={(id) => removeAttr(ent.id, id)}
              onRename={renameAttr} onMove={(f, t) => moveAttr(ent.id, f, t)} />
        </NodeCard>
      ))}

      {unlinked.length > 0 && (
        <div className="border border-dashed border-amber-300 rounded-lg bg-amber-50/40">
          <div className="flex items-center gap-2 px-3 py-2 border-b border-amber-200">
            <span className="text-xs font-medium text-amber-700">{t('editor.unlinkedAttributes')}</span>
            <span className="text-xs text-amber-600">({unlinked.length})</span>
          </div>
          <div className="px-3 py-2 space-y-1">
            {unlinked.map((a) => (
              <div key={a.id} tabIndex={0}
                className="flex items-center justify-between px-2 py-1 bg-white border border-gray-200 rounded text-sm"
                onDoubleClick={() => setEditingKey(`unlinked:${a.id}`)}
                onKeyDown={(e) => {
                  if (editingKey !== `unlinked:${a.id}` && (e.key === 'Delete' || e.key === 'Backspace')) removeUnlinked(a.id)
                  if (editingKey !== `unlinked:${a.id}` && e.key === 'Enter') setEditingKey(`unlinked:${a.id}`)
                }}>
                {editingKey === `unlinked:${a.id}` ? (
                  <InlineEdit field={a.id} value={a.label} className="flex-1"
                    onSave={(v) => { renameUnlinked(a.id, v); setEditingKey('') }}
                    onDelete={() => { removeUnlinked(a.id); setEditingKey('') }} />
                ) : (
                  <span className="flex-1">{a.label}</span>
                )}
                <button onClick={() => removeUnlinked(a.id)} className="row-delete" title={t('editor.delete')} aria-label={t('editor.delete')}><X size={14} /></button>
              </div>
            ))}
          </div>
        </div>
      )}

      <ApplyBar onApply={() => onApply(serialize())} />

      {showImport && (
        <QuickImport title={t('quickImport.entityTitle')} example={`用户 用户ID 用户名 密码 手机号 角色
维修人员 员工ID 姓名 技能类型 联系电话 当前状态`}
          onClose={() => setShowImport(false)}
          onImport={(lines) => {
            lines.forEach((words) => {
              if (words.length >= 1) {
                const entId = uid(); const entLabel = words[0]
                const attrs = words.slice(1).map((w) => ({ id: uid(), label: w }))
                setState((s) => ({ ...s, entities: [...s.entities, { id: entId, label: entLabel, attributes: attrs }] }))
              }
            })
            setShowImport(false)
          }} />
      )}
    </div>
  )
}

function AttrList({ scope, attributes, editingKey, setEditingKey, onAdd, onRemove, onRename, onMove }: {
  scope: string
  attributes: { id: string; label: string }[]
  editingKey: string | null; setEditingKey: (key: string) => void
  onAdd: (id: string, label: string) => void; onRemove: (id: string) => void
  onRename: (id: string, label: string) => void; onMove: (from: number, to: number) => void
}) {
  const { t } = useTranslation()
  const [newLabel, setNewLabel] = useEditorInput('entity.add.' + scope, '')
  const [focusedIdx, setFocusedIdx] = useState<number | null>(null)
  const [dragIdx, setDragIdx] = useState<number | null>(null)
  // 父级（实体）维度：共享属性 id 出现在两个实体下时，两行的编辑态互不影响
  const keyOf = (id: string) => `${scope}:${id}`

  const add = () => {
    const label = newLabel.trim()
    if (!label) return
    onAdd(uid(), label)
    setNewLabel('')
  }

  return (
    <div>
      <div className="flex gap-1 mb-2">
        <input className="flex-1 px-2 py-1 text-sm border border-gray-300 rounded focus:outline-none focus:ring-1 focus:ring-black"
          placeholder={t('editor.addAttribute')} value={newLabel}
          onChange={(e) => setNewLabel(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) add() }} />
        <button onClick={add} className="px-2 py-1 text-xs bg-black text-white rounded hover:bg-gray-800">{t('editor.add')}</button>
      </div>
      <div className="space-y-1">
        {attributes.map((a, i) => (
          <div key={`${a.id}:${i}`} draggable={editingKey !== keyOf(a.id)} tabIndex={0}
            className={`item-row flex items-center justify-between px-2 py-1 bg-gray-50 border rounded text-sm cursor-default transition-colors ${focusedIdx === i ? 'border-black ring-1 ring-black' : 'border-gray-200'} ${dragIdx === i ? 'opacity-40' : ''}`}
            onDoubleClick={() => setEditingKey(keyOf(a.id))}
            onFocus={() => setFocusedIdx(i)} onBlur={() => setFocusedIdx(null)}
            onKeyDown={(e) => {
              if (e.target !== e.currentTarget) return
              if ((e.key === 'Delete' || e.key === 'Backspace') && editingKey !== keyOf(a.id)) onRemove(a.id)
              // 同上：编辑框里的 Enter 不应重新打开编辑态
              if (e.key === 'Enter' && editingKey !== keyOf(a.id)) setEditingKey(keyOf(a.id))
            }}
            onDragStart={() => { if (editingKey === keyOf(a.id)) return; setDragIdx(i) }} onDragOver={(e) => e.preventDefault()}
            onDrop={() => { if (dragIdx !== null && dragIdx !== i) onMove(dragIdx, i); setDragIdx(null) }}
            onDragEnd={() => setDragIdx(null)}>
            <GripVertical size={14} className="drag-icon" aria-hidden />
            {editingKey === keyOf(a.id) ? (
              <InlineEdit field={a.id} value={a.label} className="flex-1"
                onSave={(v) => { onRename(a.id, v); setEditingKey('') }}
                onDelete={() => { onRemove(a.id); setEditingKey('') }}
                onTab={() => {
                  if (i + 1 < attributes.length) { setEditingKey(keyOf(attributes[i + 1].id)) }
                  else { const id = uid(); onAdd(id, ''); setEditingKey(keyOf(id)) }
                }} />
            ) : (<span className="flex-1">{a.label}</span>)}
            <button onClick={() => onRemove(a.id)} className="row-delete" title={t('editor.delete')} aria-label={t('editor.delete')}><X size={14} /></button>
          </div>
        ))}
        {attributes.length === 0 && (
          <div className="text-xs text-gray-400 text-center py-2">{t('editor.noAttr')}</div>
        )}
      </div>
    </div>
  )
}
