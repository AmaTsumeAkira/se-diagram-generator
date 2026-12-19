import { useTranslation } from 'react-i18next'
import { uid } from '../../utils/uid'

interface Connection {
  id: string
  source: string
  target: string
  label?: string
  guard?: string
}

interface Props {
  nodes: { id: string; label: string; nodeType: string }[]
  edges: Connection[]
  onChange: (edges: Connection[]) => void
  field: 'guard' | 'label'
}

/** Activity and deployment diagrams both expose editable source, target and text. */
export default function ConnectionEditor({ nodes, edges, onChange, field }: Props) {
  const { t } = useTranslation()
  const condition = field === 'guard'
  const add = () => {
    const source = nodes[0]?.id
    if (source) onChange([...edges, { id: uid(), source, target: nodes[1]?.id ?? source }])
  }
  const update = (id: string, key: keyof Connection, value: string) => {
    onChange(edges.map(e => e.id === id ? { ...e, [key]: key === field && !value ? undefined : value } : e))
  }
  const options = nodes.map(({ id, label, nodeType }) => {
    const name = nodeType === 'start' || nodeType === 'end' ? t('editor.' + nodeType + 'Node') : id
    return <option key={id} value={id}>{label || name}</option>
  })

  return (
    <div className="border-t border-gray-200 pt-3">
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs font-medium text-gray-500">{t('editor.addEdge')}</span>
        <button onClick={add} disabled={!nodes.length}
          className="px-2 py-0.5 text-xs bg-black text-white rounded hover:bg-gray-800 disabled:opacity-30">
          + {t('editor.addEdge')}
        </button>
      </div>
      <div className="space-y-1">
        {edges.map(edge => (
          <div key={edge.id} className="flex items-center gap-1 text-xs bg-gray-50 border border-gray-200 rounded px-1 py-1">
            <select className="flex-1 min-w-0 px-1 py-0.5 border border-gray-300 rounded bg-white" aria-label={t('editor.msgFrom')}
              value={edge.source} onChange={e => update(edge.id, 'source', e.target.value)}>{options}</select>
            <span className="text-gray-400">→</span>
            <select className="flex-1 min-w-0 px-1 py-0.5 border border-gray-300 rounded bg-white" aria-label={t('editor.msgTo')}
              value={edge.target} onChange={e => update(edge.id, 'target', e.target.value)}>{options}</select>
            <input className="w-20 px-1 py-0.5 border border-gray-300 rounded"
              placeholder={t(condition ? 'editor.guard' : 'editor.edgeLabel')}
              value={edge[field] ?? ''} onChange={e => update(edge.id, field, e.target.value)} />
            <button onClick={() => onChange(edges.filter(e => e.id !== edge.id))}
              className="text-gray-400 hover:text-red-500 px-0.5" title={t('editor.removeEdge')}>×</button>
          </div>
        ))}
      </div>
    </div>
  )
}
