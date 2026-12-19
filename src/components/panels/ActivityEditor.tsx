import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { GripVertical, Trash2 } from 'lucide-react'
import { useEditorDraft, useEditorInput } from '../../hooks/useEditorDraft'
import { uid } from '../../utils/uid'
import type { ActivityState } from '../../utils/mermaidActivity'
import { activityToJson } from '../../utils/umlEditor'
import ConnectionEditor from './ConnectionEditor'
import ApplyBar from './ApplyBar'
import { InlineEdit } from './EditorControls'
import MermaidImport from './MermaidImport'

export default function ActivityEditor({ state: initial, onApply }: { state?: ActivityState; onApply: (json: string) => void }) {
  const { t } = useTranslation()
  const [nodes, setNodes] = useState<ActivityState['nodes']>(initial?.nodes || [])
  const [edges, setEdges] = useState<ActivityState['edges']>(initial?.edges || [])
  // 编辑态键带父级维度（序号 + id），重复 id 也不会两行互抢焦点
  const [editingKey, setEditingKey] = useEditorInput('editing', '')
  const [dragNodeIdx, setDragNodeIdx] = useState<number | null>(null)
  const [showMermaid, setShowMermaid] = useState(false)

  const addNode = (nodeType: 'action' | 'decision' | 'fork' | 'join') => {
    setNodes((n) => [...n, { id: uid(), label: nodeType === 'action' ? t('editor.newAction') : t(`editor.${nodeType}Node`), nodeType }])
  }

  const moveNode = (from: number, to: number) => {
    setNodes((n) => { const arr = [...n]; const [item] = arr.splice(from, 1); arr.splice(to, 0, item); return arr })
  }

  const addStartEnd = (nodeType: 'start' | 'end') => {
    setNodes((n) => [...n, { id: uid(), label: '', nodeType }])
  }

  const removeNode = (id: string) => {
    setNodes((n) => n.filter((item) => item.id !== id))
    setEdges((e) => e.filter((edge) => edge.source !== id && edge.target !== id))
    setEditingKey('')
  }

  /** 开始/结束节点是流程锚点，删除前确认一次，避免误删 */
  const requestRemoveNode = (id: string, nodeType: string) => {
    if ((nodeType === 'start' || nodeType === 'end') &&
      !window.confirm(t('editor.deleteNodeConfirm'))) return
    removeNode(id)
  }

  const renameNode = (id: string, label: string) => {
    setNodes((n) => n.map((item) => item.id === id ? { ...item, label } : item))
  }

  const draft = { nodes, edges }
  const serialize = () => activityToJson(draft)
  useEditorDraft(draft, serialize)

  const importMermaid = (result: ActivityState) => {
    setNodes(result.nodes)
    setEdges(result.edges)
    setEditingKey('')
  }

  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        <button onClick={() => addStartEnd('start')}
          className="flex-1 py-2 text-sm border-2 border-dashed border-gray-300 rounded hover:border-gray-500 hover:bg-gray-100 text-gray-500">
          {t('editor.addStart')}
        </button>
        <button onClick={() => addStartEnd('end')}
          className="flex-1 py-2 text-sm border-2 border-dashed border-gray-300 rounded hover:border-gray-500 hover:bg-gray-100 text-gray-500">
          {t('editor.addEnd')}
        </button>
        <button onClick={() => setShowMermaid(true)}
          className="px-3 py-2 text-sm border border-gray-300 rounded hover:bg-gray-100 text-gray-500">
          {t('editor.importMermaid')}
        </button>
      </div>
      <div className="flex gap-2">
        <button onClick={() => addNode('action')}
          className="flex-1 py-2 text-sm border-2 border-dashed border-gray-300 rounded hover:border-gray-500 hover:bg-gray-100 text-gray-500">
          {t('editor.addAction')}
        </button>
        <button onClick={() => addNode('decision')}
          className="flex-1 py-2 text-sm border-2 border-dashed border-gray-300 rounded hover:border-gray-500 hover:bg-gray-100 text-gray-500">
          {t('editor.addDecision')}
        </button>
        {(['fork', 'join'] as const).map(nodeType => (
          <button key={nodeType} onClick={() => addNode(nodeType)}
            className="flex-1 py-2 text-sm border-2 border-dashed border-gray-300 rounded hover:border-gray-500 hover:bg-gray-100 text-gray-500">
            + {t(`editor.${nodeType}Node`)}
          </button>
        ))}
      </div>

      <div className="space-y-2">
        {nodes.map((node, i) => (
          <div key={`${node.id}:${i}`} draggable={editingKey !== `a:${i}:${node.id}`} tabIndex={0}
            className={`uml-node bg-white border border-gray-200 transition-opacity ${dragNodeIdx === i ? 'opacity-40' : ''}`}
            onDragStart={() => { if (editingKey === `a:${i}:${node.id}`) return; setDragNodeIdx(i) }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => { if (dragNodeIdx !== null && dragNodeIdx !== i) moveNode(dragNodeIdx, i); setDragNodeIdx(null) }}
            onDragEnd={() => setDragNodeIdx(null)}
            onKeyDown={(e) => {
              if (e.target !== e.currentTarget) return
              if ((e.key === 'Delete' || e.key === 'Backspace') && editingKey !== `a:${i}:${node.id}`) {
                e.preventDefault()
                requestRemoveNode(node.id, node.nodeType)
              }
            }}>
            <div className="flex items-center justify-between mb-1">
              <span className="uml-node-type">
                <GripVertical size={14} className="drag-icon" aria-hidden />{t(`editor.${node.nodeType}Node`)}
              </span>
              <button onClick={() => requestRemoveNode(node.id, node.nodeType)} className="row-delete" title={t('editor.deleteAction')} aria-label={t('editor.deleteAction')}><Trash2 size={14} /></button>
            </div>
            {node.nodeType === 'start' || node.nodeType === 'end' ? (
              <div className="text-sm text-gray-500">{node.nodeType === 'start' ? t('editor.startNode') : t('editor.endNode')}</div>
            ) : (
              editingKey === `a:${i}:${node.id}` ? (
                <InlineEdit field={node.id} value={node.label}
                  onSave={(v) => { renameNode(node.id, v); setEditingKey('') }}
                  onDelete={() => { removeNode(node.id) }}
                  onTab={() => {
                    if (i + 1 < nodes.length) setEditingKey(`a:${i + 1}:${nodes[i + 1].id}`)
                    else { const id = uid(); setNodes((n) => [...n, { id, label: '', nodeType: 'action' }]); setEditingKey(`a:${nodes.length}:${id}`) }
                  }} />
              ) : (
                <div className="text-sm cursor-pointer" onDoubleClick={() => setEditingKey(`a:${i}:${node.id}`)}>{node.label}</div>
              )
            )}
          </div>
        ))}
      </div>

      <ConnectionEditor nodes={nodes} edges={edges} onChange={setEdges} field="guard" />
      <ApplyBar onApply={() => onApply(serialize())} />

      {showMermaid && <MermaidImport type="activity" onImport={importMermaid} onClose={() => setShowMermaid(false)} />}
    </div>
  )
}
