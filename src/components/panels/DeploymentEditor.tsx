import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { GripVertical, Trash2 } from 'lucide-react'
import { useEditorDraft, useEditorInput } from '../../hooks/useEditorDraft'
import { uid } from '../../utils/uid'
import type { DeploymentState } from '../../utils/mermaidUml'
import { deploymentToJson, DEPLOYMENT_TYPES } from '../../utils/umlEditor'
import ConnectionEditor from './ConnectionEditor'
import ApplyBar from './ApplyBar'
import { InlineEdit } from './EditorControls'
import MermaidImport from './MermaidImport'

export default function DeploymentEditor({ state: initial, onApply }: { state?: DeploymentState; onApply: (json: string) => void }) {
  const { t } = useTranslation()
  type DepNodeType = DeploymentState['nodes'][number]['nodeType']
  const depLabel = (tp: DepNodeType) =>
    t('editor.depNode' + (tp === 'node' ? 'Device' : tp.charAt(0).toUpperCase() + tp.slice(1)))
  const [nodes, setNodes] = useState<DeploymentState['nodes']>(initial?.nodes || [])
  const [edges, setEdges] = useState<DeploymentState['edges']>(initial?.edges || [])
  // 编辑态键带父级维度（序号 + id），重复 id 也不会两行互抢焦点
  const [editingKey, setEditingKey] = useEditorInput('editing', '')
  const [dragNodeIdx, setDragNodeIdx] = useState<number | null>(null)
  const [showMermaid, setShowMermaid] = useState(false)

  const addNode = (nodeType: DepNodeType) => {
    setNodes((n) => [...n, { id: uid(), label: depLabel(nodeType), nodeType, technology: '' }])
  }

  const moveNode = (from: number, to: number) => {
    setNodes((n) => { const arr = [...n]; const [item] = arr.splice(from, 1); arr.splice(to, 0, item); return arr })
  }

  const removeNode = (id: string) => {
    setNodes((n) => n.filter((item) => item.id !== id))
    setEdges((e) => e.filter((edge) => edge.source !== id && edge.target !== id))
    setEditingKey('')
  }

  const renameNode = (id: string, label: string) => {
    setNodes((n) => n.map((item) => item.id === id ? { ...item, label } : item))
  }

  const setTechnology = (id: string, technology: string) => {
    setNodes((n) => n.map((item) => item.id === id ? { ...item, technology: technology || undefined } : item))
  }

  const draft = { nodes, edges }
  const serialize = () => deploymentToJson(draft)
  useEditorDraft(draft, serialize)

  const importMermaid = (result: DeploymentState) => {
    setNodes(result.nodes)
    setEdges(result.edges)
    setEditingKey('')
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-2">
        {DEPLOYMENT_TYPES.map((tp) => (
          <button key={tp} onClick={() => addNode(tp)}
            className="px-1 py-2 text-sm border-2 border-dashed border-gray-300 rounded hover:border-gray-500 hover:bg-gray-100 text-gray-500">
            {'+ ' + depLabel(tp)}
          </button>
        ))}
        <button onClick={() => setShowMermaid(true)}
          className="col-span-2 px-3 py-2 text-sm border border-gray-300 rounded hover:bg-gray-100 text-gray-500">
          {t('editor.importMermaid')}
        </button>
      </div>

      <div className="space-y-2">
        {nodes.map((node, i) => (
          <div key={`${node.id}:${i}`} draggable={editingKey !== `d:${i}:${node.id}`} tabIndex={0}
            className={`uml-node bg-white border border-gray-200 transition-opacity ${dragNodeIdx === i ? 'opacity-40' : ''}`}
            onDragStart={() => { if (editingKey === `d:${i}:${node.id}`) return; setDragNodeIdx(i) }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => { if (dragNodeIdx !== null && dragNodeIdx !== i) moveNode(dragNodeIdx, i); setDragNodeIdx(null) }}
            onDragEnd={() => setDragNodeIdx(null)}
            onKeyDown={(e) => {
              if (e.target !== e.currentTarget) return
              if ((e.key === 'Delete' || e.key === 'Backspace') && editingKey !== `d:${i}:${node.id}`) {
                e.preventDefault()
                removeNode(node.id)
              }
            }}>
            <div className="flex items-center justify-between mb-1">
              <span className="uml-node-type"><GripVertical size={14} className="drag-icon" aria-hidden />{depLabel(node.nodeType)}</span>
              <button onClick={() => removeNode(node.id)} className="row-delete" title={t('editor.deleteServer')} aria-label={t('editor.deleteServer')}><Trash2 size={14} /></button>
            </div>
            {editingKey === `d:${i}:${node.id}` ? (
              <InlineEdit field={node.id} value={node.label}
                onSave={(v) => { renameNode(node.id, v); setEditingKey('') }}
                onDelete={() => { removeNode(node.id) }}
                onTab={() => {
                  if (i + 1 < nodes.length) setEditingKey(`d:${i + 1}:${nodes[i + 1].id}`)
                  else { const id = uid(); setNodes((n) => [...n, { id, label: '', nodeType: 'server', technology: '' }]); setEditingKey(`d:${nodes.length}:${id}`) }
                }} />
            ) : (
              <div className="text-sm cursor-pointer" onDoubleClick={() => setEditingKey(`d:${i}:${node.id}`)}>{node.label}</div>
            )}
            <input className="w-full mt-1 px-1 py-0.5 text-xs border border-gray-300 rounded"
              placeholder={t('editor.techPlaceholder')}
              value={node.technology || ''}
              onChange={(e) => setTechnology(node.id, e.target.value)} />
          </div>
        ))}
      </div>

      <ConnectionEditor nodes={nodes} edges={edges} onChange={setEdges} field="label" />
      <ApplyBar onApply={() => onApply(serialize())} />

      {showMermaid && <MermaidImport type="deployment" onImport={importMermaid} onClose={() => setShowMermaid(false)} />}
    </div>
  )
}
