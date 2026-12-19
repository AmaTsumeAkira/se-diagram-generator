import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { GripVertical, Trash2 } from 'lucide-react'
import { useEditorDraft, useEditorInput } from '../../hooks/useEditorDraft'
import { uid } from '../../utils/uid'
import type { SequenceState } from '../../utils/mermaidUml'
import { sequenceToJson } from '../../utils/umlEditor'
import ApplyBar from './ApplyBar'
import { InlineEdit } from './EditorControls'
import MermaidImport from './MermaidImport'

export default function SequenceEditor({ state: initial, onApply }: { state?: SequenceState; onApply: (json: string) => void }) {
  const { t } = useTranslation()
  const [participants, setParticipants] = useState<SequenceState['participants']>(initial?.participants || [])
  const [messages, setMessages] = useState<SequenceState['messages']>(initial?.messages || [])
  // participant 之外的节点/边（activation 等）原样保留，应用时补回
  const [extraNodes, setExtraNodes] = useState(initial?.extraNodes ?? [])
  const [extraEdges, setExtraEdges] = useState(initial?.extraEdges ?? [])
  // 编辑态键带父级维度（p:/m: 前缀 + 序号），参与者与消息、以及重复 id 都不会互抢焦点
  const [editingKey, setEditingKey] = useEditorInput('editing', '')
  const [msgSource, setMsgSource] = useEditorInput('sequence.source', '')
  const [msgTarget, setMsgTarget] = useEditorInput('sequence.target', '')
  const [msgLabel, setMsgLabel] = useEditorInput('sequence.label', '')
  const [dragMsgIdx, setDragMsgIdx] = useState<number | null>(null)
  const [dragPartIdx, setDragPartIdx] = useState<number | null>(null)
  const [showMermaid, setShowMermaid] = useState(false)

  const addParticipant = () => {
    const id = uid()
    setParticipants((p) => [...p, { id, label: t('editor.newParticipant'), participantType: 'system' }])
    return id
  }

  const removeParticipant = (id: string) => {
    setParticipants((p) => p.filter((item) => item.id !== id))
    if (msgSource === id) setMsgSource('')
    if (msgTarget === id) setMsgTarget('')
    setMessages((m) => m.filter((msg) => msg.source !== id && msg.target !== id))
    // 与被删参与者相连的额外边也要去掉，避免悬空边
    setExtraEdges((e) => e.filter((edge) => edge.source !== id && edge.target !== id))
    setEditingKey('')
  }

  const renameParticipant = (id: string, label: string) => {
    setParticipants((p) => p.map((item) => item.id === id ? { ...item, label } : item))
  }

  const setType = (id: string, participantType: 'actor' | 'system' | 'database') => {
    setParticipants((p) => p.map((item) => item.id === id ? { ...item, participantType } : item))
  }

  const source = participants.some(p => p.id === msgSource) ? msgSource : ''
  const target = participants.some(p => p.id === msgTarget) ? msgTarget : ''
  const addMessage = () => {
    if (!source || !target || !msgLabel.trim()) return
    setMessages((m) => [...m, { id: uid(), source, target, label: msgLabel.trim(), messageType: 'sync' }])
    setMsgLabel('')
  }

  const removeMessage = (id: string) => {
    setMessages((m) => m.filter((msg) => msg.id !== id))
  }

  const renameMessage = (id: string, label: string) => {
    setMessages((m) => m.map((msg) => msg.id === id ? { ...msg, label } : msg))
  }

  const setMessageType = (id: string, messageType: 'sync' | 'async' | 'return') => {
    setMessages((m) => m.map((msg) => msg.id === id ? { ...msg, messageType } : msg))
  }

  const moveMessage = (from: number, to: number) => {
    setMessages((m) => {
      const arr = [...m]; const [item] = arr.splice(from, 1); arr.splice(to, 0, item); return arr
    })
  }

  const moveParticipant = (from: number, to: number) => {
    setParticipants((p) => {
      const arr = [...p]; const [item] = arr.splice(from, 1); arr.splice(to, 0, item); return arr
    })
  }

  const draft = { participants, messages, extraNodes, extraEdges }
  const serialize = () => sequenceToJson(draft)
  useEditorDraft(draft, serialize)

  const importMermaid = (result: SequenceState) => {
    setParticipants(result.participants)
    setMessages(result.messages)
    setExtraNodes(result.extraNodes ?? [])
    setExtraEdges(result.extraEdges ?? [])
    setMsgSource('')
    setMsgTarget('')
    setEditingKey('')
  }

  const getLabel = (id: string) => participants.find((p) => p.id === id)?.label || id

  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        <button onClick={addParticipant}
          className="flex-1 py-2 text-sm border-2 border-dashed border-gray-300 rounded hover:border-gray-500 hover:bg-gray-100 text-gray-500">
          {t('editor.addParticipant')}
        </button>
        <button onClick={() => setShowMermaid(true)}
          className="px-3 py-2 text-sm border border-gray-300 rounded hover:bg-gray-100 text-gray-500">
          {t('editor.importMermaid')}
        </button>
      </div>

      <div className="space-y-2">
        {participants.map((p, i) => (
          <div key={`${p.id}:${i}`} draggable={editingKey !== `p:${i}:${p.id}`} tabIndex={0}
            className={`uml-node bg-white border border-gray-200 transition-opacity ${dragPartIdx === i ? 'opacity-40' : ''}`}
            onDragStart={() => { if (editingKey === `p:${i}:${p.id}`) return; setDragPartIdx(i) }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => { if (dragPartIdx !== null && dragPartIdx !== i) moveParticipant(dragPartIdx, i); setDragPartIdx(null) }}
            onDragEnd={() => setDragPartIdx(null)}
            onKeyDown={(e) => {
              if (e.target !== e.currentTarget) return
              if ((e.key === 'Delete' || e.key === 'Backspace') && editingKey !== `p:${i}:${p.id}`) {
                e.preventDefault()
                removeParticipant(p.id)
              }
            }}>
            <div className="flex items-center justify-between mb-1">
              <span className="uml-node-type"><GripVertical size={14} className="drag-icon" aria-hidden />{t('editor.participantLabel')}</span>
              <button onClick={() => removeParticipant(p.id)} className="row-delete" title={t('editor.deleteParticipant')} aria-label={t('editor.deleteParticipant')}><Trash2 size={14} /></button>
            </div>
            {editingKey === `p:${i}:${p.id}` ? (
              <InlineEdit field={p.id} value={p.label}
                onSave={(v) => { renameParticipant(p.id, v); setEditingKey('') }}
                onDelete={() => { removeParticipant(p.id); setEditingKey('') }}
                onTab={() => {
                  if (i + 1 < participants.length) setEditingKey(`p:${i + 1}:${participants[i + 1].id}`)
                  else { const newId = addParticipant(); setEditingKey(`p:${participants.length}:${newId}`) }
                }} />
            ) : (
              <div className="text-sm cursor-pointer" onDoubleClick={() => setEditingKey(`p:${i}:${p.id}`)}>{p.label}</div>
            )}
            <div className="flex gap-1 mt-2">
              {(['actor', 'system', 'database'] as const).map((type) => (
                <button key={type} onClick={() => setType(p.id, type)}
                  aria-pressed={p.participantType === type}
                  className={`uml-choice ${p.participantType === type ? 'bg-black text-white' : 'bg-gray-100 hover:bg-gray-200'}`}>
                  {t('editor.participant.' + type)}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>

      {/* Messages section：不再要求 participants >= 2，否则自调用消息看不见也删不掉 */}
      <div className="border-t border-gray-200 pt-3">
          <div className="text-xs font-medium text-gray-500 mb-2">{t('editor.messageSection')}</div>

          {/* Add message form */}
          <div className="flex gap-1 mb-2">
            <select value={source} aria-label={t('editor.msgFrom')} onChange={(e) => setMsgSource(e.target.value)}
              className="flex-1 px-1 py-0.5 text-xs border border-gray-300 rounded bg-white">
              <option value="">{t('editor.msgFrom')}</option>
              {participants.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
            <span className="text-xs text-gray-400 self-center">→</span>
            <select value={target} aria-label={t('editor.msgTo')} onChange={(e) => setMsgTarget(e.target.value)}
              className="flex-1 px-1 py-0.5 text-xs border border-gray-300 rounded bg-white">
              <option value="">{t('editor.msgTo')}</option>
              {participants.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </div>
          <div className="flex gap-1 mb-2">
            <input className="flex-1 px-2 py-1 text-xs border border-gray-300 rounded focus:outline-none focus:ring-1 focus:ring-black"
              placeholder={t('editor.msgPlaceholder')} value={msgLabel}
              onChange={(e) => setMsgLabel(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) addMessage() }} />
            <button onClick={addMessage} className="px-2 py-1 text-xs bg-black text-white rounded hover:bg-gray-800">{t('editor.add')}</button>
          </div>

          {/* Message list */}
          <div className="space-y-1">
            {messages.map((msg, i) => (
              <div key={`${msg.id}:${i}`} draggable={editingKey !== `m:${i}:${msg.id}`} tabIndex={0}
                className={`flex items-center gap-1 px-2 py-1 bg-gray-50 border border-gray-200 rounded text-xs ${dragMsgIdx === i ? 'opacity-40' : ''}`}
                onDragStart={() => { if (editingKey === `m:${i}:${msg.id}`) return; setDragMsgIdx(i) }}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => { if (dragMsgIdx !== null && dragMsgIdx !== i) moveMessage(dragMsgIdx, i); setDragMsgIdx(null) }}
                onDragEnd={() => setDragMsgIdx(null)}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return
                  if ((e.key === 'Delete' || e.key === 'Backspace') && editingKey !== `m:${i}:${msg.id}`) {
                    e.preventDefault()
                    removeMessage(msg.id)
                  }
                }}>
                <GripVertical size={14} className="drag-icon" aria-hidden />
                <span className="text-gray-500 truncate">{getLabel(msg.source)}</span>
                <span className="text-gray-400">→</span>
                <span className="text-gray-500 truncate">{getLabel(msg.target)}</span>
                {editingKey === `m:${i}:${msg.id}` ? (
                  <InlineEdit field={msg.id} value={msg.label} className="flex-1 min-w-0"
                    onSave={(v) => { renameMessage(msg.id, v); setEditingKey('') }}
                    onDelete={() => { removeMessage(msg.id); setEditingKey('') }}
                    onTab={() => {
                      if (i + 1 < messages.length) setEditingKey(`m:${i + 1}:${messages[i + 1].id}`)
                      else { const id = uid(); setMessages((m) => [...m, { id, source: msg.source, target: msg.target, label: '', messageType: 'sync' }]); setEditingKey(`m:${messages.length}:${id}`) }
                    }} />
                ) : (
                  <span className="flex-1 min-w-0 truncate cursor-pointer" onDoubleClick={() => setEditingKey(`m:${i}:${msg.id}`)}>: {msg.label}</span>
                )}
                <div className="flex gap-0.5 shrink-0">
                  {(['sync', 'async', 'return'] as const).map((type) => (
                    <button key={type} onClick={() => setMessageType(msg.id, type)}
                      className={`px-1 text-[10px] rounded ${msg.messageType === type ? 'bg-black text-white' : 'bg-gray-100 hover:bg-gray-200'}`}>
                      {type === 'sync' ? 'S' : type === 'async' ? 'A' : 'R'}
                    </button>
                  ))}
                </div>
                <button onClick={() => removeMessage(msg.id)} className="text-gray-400 hover:text-red-500 text-xs shrink-0">×</button>
              </div>
            ))}
            {messages.length === 0 && (
              <div className="text-xs text-gray-400 text-center py-1">{t('editor.noMessages')}</div>
            )}
          </div>
        </div>

      <ApplyBar onApply={() => onApply(serialize())} />

      {showMermaid && <MermaidImport type="sequence" onImport={importMermaid} onClose={() => setShowMermaid(false)} />}
    </div>
  )
}
