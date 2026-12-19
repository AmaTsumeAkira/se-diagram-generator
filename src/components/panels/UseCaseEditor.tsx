import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ClipboardPaste, GripVertical, X } from 'lucide-react'
import { useEditorDraft, useEditorInput } from '../../hooks/useEditorDraft'
import { uid } from '../../utils/uid'
import ApplyBar from './ApplyBar'
import QuickImport from './QuickImport'
import { serializeUseCase, type UseCaseState } from '../../utils/useCaseEditor'
import { DEFAULT_FONT_FAMILY, DEFAULT_FONT_SIZE } from '../../utils/hierarchyEditor'
import { FontSettings, InlineEdit, NodeCard } from './EditorControls'
import { itemLabels } from './hierarchyDraft'

export default function UseCaseEditor({ state: initial, onApply }: { state: UseCaseState; onApply: (json: string) => void }) {
  const { t } = useTranslation()
  const [state, setState] = useState<UseCaseState>({
    ...initial,
    fontFamily: initial.fontFamily || DEFAULT_FONT_FAMILY,
    fontSize: initial.fontSize || DEFAULT_FONT_SIZE,
  })
  const serialize = () => serializeUseCase(state)
  useEditorDraft({
    fontSize: state.fontSize, fontFamily: state.fontFamily,
    actors: state.actors.map(actor => [actor.id, actor.label, itemLabels(actor.useCases)]),
    unlinked: itemLabels(state.unlinkedUseCases),
  }, serialize)
  const [editingId, setEditingId] = useEditorInput('editing', '')

  const addActor = () => {
    setState((s) => ({ ...s, actors: [...s.actors, { id: uid(), label: t('editor.newActor'), useCases: [] }] }))
  }
  const removeActor = (actorId: string) => {
    setState((s) => ({ ...s, actors: s.actors.filter((a) => a.id !== actorId) }))
  }
  const renameActor = (actorId: string, label: string) => {
    setState((s) => ({ ...s, actors: s.actors.map((a) => a.id === actorId ? { ...a, label } : a) }))
  }
  const addUseCase = (actorId: string, id: string, label: string) => {
    setState((s) => ({
      ...s,
      actors: s.actors.map((a) => a.id === actorId ? { ...a, useCases: [...a.useCases, { id, label }] } : a),
    }))
  }
  const moveUseCase = (actorId: string, from: number, to: number) => {
    setState((s) => ({
      ...s,
      actors: s.actors.map((a) => {
        if (a.id !== actorId) return a
        const arr = [...a.useCases]; const [item] = arr.splice(from, 1); arr.splice(to, 0, item)
        return { ...a, useCases: arr }
      }),
    }))
  }
  const removeUseCase = (actorId: string, ucId: string) => {
    setState((s) => ({
      ...s,
      actors: s.actors.map((a) => a.id === actorId ? { ...a, useCases: a.useCases.filter((uc) => uc.id !== ucId) } : a),
    }))
    if (editingId === ucId) setEditingId('')
  }
  const renameUseCase = (actorId: string, ucId: string, label: string) => {
    setState((s) => ({
      ...s,
      actors: s.actors.map((a) => a.id === actorId ? {
        ...a, useCases: a.useCases.map((uc) => uc.id === ucId ? { ...uc, label } : uc),
      } : a),
    }))
  }

  const [showImport, setShowImport] = useState(false)

  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        <button onClick={addActor} className="flex-1 py-2 text-sm border-2 border-dashed border-gray-300 rounded hover:border-gray-500 hover:bg-gray-100 text-gray-500">
          {t('editor.addActor')}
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

      {state.actors.map((actor) => (
        <ActorSection key={actor.id} actor={actor} editingId={editingId} setEditingId={setEditingId}
          onRename={(l) => renameActor(actor.id, l)} onRemove={() => removeActor(actor.id)}
          onAddUc={(id, l) => addUseCase(actor.id, id, l)} onRemoveUc={(id) => removeUseCase(actor.id, id)}
          onRenameUc={(id, l) => renameUseCase(actor.id, id, l)}
          onMoveUc={(from, to) => moveUseCase(actor.id, from, to)} />
      ))}

      {!!state.unlinkedUseCases?.length && (
        <section className="space-y-2 rounded-lg border border-gray-200 bg-white p-3">
          <h3 className="text-xs font-medium text-gray-600">{t('editor.unlinkedUseCases')}</h3>
          {state.unlinkedUseCases.map(uc => (
            <div key={uc.id} className="flex items-center gap-2 text-sm">
              <span className="min-w-0 flex-1 truncate" title={uc.label}>{uc.label}</span>
              <select className="max-w-40 rounded border border-gray-300 p-1 text-xs"
                aria-label={t('editor.assignActor')} value="" disabled={!state.actors.length}
                onChange={event => {
                  const actorId = event.target.value
                  setState(s => ({
                    ...s,
                    actors: s.actors.map(actor => actor.id === actorId
                      ? { ...actor, useCases: [...actor.useCases, uc] } : actor),
                    unlinkedUseCases: s.unlinkedUseCases?.filter(other => other.id !== uc.id),
                  }))
                }}>
                <option value="" disabled>{t('editor.assignActor')}</option>
                {state.actors.map(actor => <option key={actor.id} value={actor.id}>{actor.label}</option>)}
              </select>
              <button title={t('editor.delete')} className="text-gray-400 hover:text-red-500"
                onClick={() => setState(s => ({
                  ...s, unlinkedUseCases: s.unlinkedUseCases?.filter(other => other.id !== uc.id),
                }))}>×</button>
            </div>
          ))}
        </section>
      )}

      <ApplyBar onApply={() => onApply(serialize())} />

      {showImport && (
        <QuickImport title={t('quickImport.usecaseTitle')} example={`管理员 业主管理 维修人员管理 公寓设施管理
业主 个人中心 报修服务 维修评价`}
          onClose={() => setShowImport(false)}
          onImport={(lines) => {
            lines.forEach((words) => {
              if (words.length >= 1) {
                const actorId = uid(); const actorLabel = words[0]
                const useCases = words.slice(1).map((w) => ({ id: uid(), label: w }))
                setState((s) => ({ ...s, actors: [...s.actors, { id: actorId, label: actorLabel, useCases }] }))
              }
            })
            setShowImport(false)
          }} />
      )}
    </div>
  )
}

function ActorSection({ actor, editingId, setEditingId, onRename, onRemove, onAddUc, onRemoveUc, onRenameUc, onMoveUc }: {
  actor: UseCaseState['actors'][number]
  editingId: string | null; setEditingId: (id: string) => void
  onRename: (label: string) => void; onRemove: () => void
  onAddUc: (id: string, label: string) => void; onRemoveUc: (id: string) => void
  onRenameUc: (id: string, label: string) => void
  onMoveUc: (from: number, to: number) => void
}) {
  const { t } = useTranslation()
  const [newLabel, setNewLabel] = useEditorInput('usecase.add.' + actor.id, '')
  const [focusedIdx, setFocusedIdx] = useState<number | null>(null)
  const [dragIdx, setDragIdx] = useState<number | null>(null)

  const add = () => {
    const label = newLabel.trim()
    if (!label) return
    onAddUc(uid(), label)
    setNewLabel('')
  }

  return (
    <NodeCard type="actor" label={actor.label} count={actor.useCases.length} onRename={onRename} onRemove={onRemove}>
      <div className="flex gap-1 mb-2">
        <input className="flex-1 px-2 py-1 text-sm border border-gray-300 rounded focus:outline-none focus:ring-1 focus:ring-black"
          placeholder={t('editor.addUseCase')} value={newLabel}
          onChange={(e) => setNewLabel(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) add() }} />
        <button onClick={add} className="px-2 py-1 text-xs bg-black text-white rounded hover:bg-gray-800">{t('editor.add')}</button>
      </div>
      <div className="space-y-1">
        {actor.useCases.map((uc, i) => (
          <div key={uc.id} draggable={editingId !== uc.id} tabIndex={0}
            className={`item-row flex items-center justify-between px-2 py-1 bg-gray-50 border rounded text-sm cursor-default transition-colors ${focusedIdx === i ? 'border-black ring-1 ring-black' : 'border-gray-200'} ${dragIdx === i ? 'opacity-40' : ''}`}
            onDoubleClick={() => setEditingId(uc.id)}
            onDragStart={() => { if (editingId === uc.id) return; setDragIdx(i) }} onDragOver={(e) => e.preventDefault()}
            onDrop={() => { if (dragIdx !== null && dragIdx !== i) onMoveUc(dragIdx, i); setDragIdx(null) }}
            onDragEnd={() => setDragIdx(null)}
            onFocus={() => setFocusedIdx(i)} onBlur={() => setFocusedIdx(null)}
            onKeyDown={(e) => {
              if (e.target !== e.currentTarget) return
              if ((e.key === 'Delete' || e.key === 'Backspace') && editingId !== uc.id) onRemoveUc(uc.id)
              // 编辑框里的 Enter 由 InlineEdit 自己提交并关闭，这里不能再重新打开编辑态
              if (e.key === 'Enter' && editingId !== uc.id) setEditingId(uc.id)
            }}>
            <GripVertical size={14} className="drag-icon" aria-hidden />
            {editingId === uc.id ? (
              <InlineEdit field={uc.id} value={uc.label} className="flex-1"
                onSave={(v) => { onRenameUc(uc.id, v); setEditingId('') }}
                onDelete={() => { onRemoveUc(uc.id); setEditingId('') }}
                onTab={() => {
                  if (i + 1 < actor.useCases.length) { setEditingId(actor.useCases[i + 1].id) }
                  else { const id = uid(); onAddUc(id, ''); setEditingId(id) }
                }} />
            ) : (<span className="flex-1">{uc.label}</span>)}
            <button onClick={() => onRemoveUc(uc.id)} className="row-delete" title={t('editor.delete')} aria-label={t('editor.delete')}><X size={14} /></button>
          </div>
        ))}
        {actor.useCases.length === 0 && (
          <div className="text-xs text-gray-400 text-center py-2">{t('editor.noUc')}</div>
        )}
      </div>
    </NodeCard>
  )
}
