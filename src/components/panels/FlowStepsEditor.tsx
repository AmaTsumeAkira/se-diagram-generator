import { uid } from '../../utils/uid'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, Trash2, ChevronDown, CornerUpLeft, GitBranch, Circle, Square, Flag } from 'lucide-react'
import { useEditorInput } from '../../hooks/useEditorDraft'
import { parseMermaidInput } from '../../utils/mermaidInput'
import { confirmMermaidWarnings } from './mermaidConfirmation'
import { insertFlowStep, removeFlowStep, type FlowState } from '../../utils/flowSteps'

type Props = {
  state: FlowState
  onChange: (state: FlowState) => void
  selected?: string | null
  onSelect?: (id: string) => void
}


function DestinationPicker({ nodes, value, onChange, label, placeholder, searchLabel }: {
  nodes: FlowState['nodes']; value: string; onChange: (value: string) => void; label: string; placeholder: string; searchLabel: string
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (event: PointerEvent) => { if (!ref.current?.contains(event.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [open])
  return <div ref={ref} className="relative mt-1" onKeyDown={(event) => { if (event.key === 'Escape') { setOpen(false); event.stopPropagation() } }}>
    <button type="button" aria-label={label} aria-expanded={open} aria-haspopup="listbox"
      className="flex w-full items-center justify-between gap-2 rounded-md border border-gray-300 bg-white px-3 py-2 text-left text-sm leading-5 focus-visible:outline-2 focus-visible:outline-blue-500"
      onClick={() => { setOpen(!open); setQuery('') }}><span className="break-words">{nodes.find((node) => node.id === value)?.label || placeholder}</span><ChevronDown size={14} className="shrink-0" /></button>
    {open && <div className="absolute left-0 right-0 z-20 rounded-md border border-gray-200 bg-white p-2 shadow-lg">
      <input autoFocus aria-label={searchLabel} placeholder={searchLabel} className="mb-1 w-full rounded border border-gray-200 px-2 py-2 text-sm" value={query} onChange={(event) => setQuery(event.target.value)} />
      <div role="listbox" aria-label={label} className="max-h-40 overflow-y-auto">
        {[{ id: '', label: placeholder }, ...nodes].filter((node) => !query || node.label.toLowerCase().includes(query.toLowerCase())).map((node) =>
          <button type="button" role="option" aria-selected={value === node.id} key={node.id} className="block w-full rounded px-2 py-2 text-left text-sm hover:bg-blue-50 focus:bg-blue-50" onClick={() => { onChange(node.id); setOpen(false) }}>{node.label}</button>)}
      </div>
    </div>}
  </div>
}

export default function FlowStepsEditor({ state, onChange, selected, onSelect }: Props) {
  const { t, i18n } = useTranslation()
  const [adding, setAdding] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [code, setCode] = useEditorInput('mermaid', '')
  const [error, setError] = useState('')
  const [draftConditions, setDraftConditions] = useEditorInput<Record<string, string>>('flow.conditions', {})
  const activeId = state.nodes.some((node) => node.id === selected) ? selected : state.nodes.find((node) => node.nodeType === 'process')?.id || state.nodes[0]?.id
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!selected) return
    const card = [...(root.current?.querySelectorAll<HTMLElement>('[data-step-id]') || [])].find((el) => el.dataset.stepId === selected)
    card?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [selected])
  const word = (key: string) => t(`flowSteps.${key}`)
  const name = (id: string) => state.nodes.find((node) => node.id === id)?.label || word('unnamed')
  const types = { start: word('start'), process: word('process'), decision: word('decision'), end: word('end') }
  const control = 'w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500'
  const button = 'inline-flex items-center justify-center gap-1.5 rounded-md border border-gray-200 bg-white px-3 py-2 text-xs hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-blue-500'
  const insert = (source: string | null, nodeType: 'process' | 'decision', routeId?: string, label?: string) => {
    const id = uid()
    let next = insertFlowStep(state, source, { id, label: types[nodeType], nodeType }, uid(), routeId)
    if (label) next = { ...next, edges: next.edges.map((edge) => edge.source === source && edge.target === id ? { ...edge, label } : edge) }
    if (nodeType === 'decision') next = { ...next, edges: next.edges.map((edge) => edge.source === id ? { ...edge, label: word('yes') } : edge) }
    onChange(next)
    setAdding(null)
    onSelect?.(id)
  }
  const importMermaid = () => {
    const result = parseMermaidInput('flowchart', code, i18n.language)
    if (!result) { setError(word('importError')); return }
    setError('')
    if (!confirmMermaidWarnings(result.warnings, i18n.language)) return
    onChange(result.state)
    setDraftConditions({})
    setCode('')
  }
  const routeEditor = (source: string, edge: FlowState['edges'][number] | undefined, label?: string) => {
    const target = edge?.target || ''
    const routeKey = edge?.id || `${source}-${label}`
    const condition = edge?.label ?? draftConditions[routeKey] ?? label
    return <div key={routeKey} className="space-y-2 rounded-lg bg-gray-50 p-3">
      {label !== undefined && <label className="block text-xs text-gray-600">{word('condition')}
        <input aria-label={word('condition')} className={`${control} mt-1`} value={condition}
          onChange={(event) => {
            if (edge) onChange({ ...state, edges: state.edges.map((item) => item.id === edge.id ? { ...item, label: event.target.value } : item) })
            else setDraftConditions({ ...draftConditions, [routeKey]: event.target.value })
          }} />
      </label>}
      <div className="block text-xs text-gray-600">{label === undefined ? word('next') : word('then')}
        <DestinationPicker nodes={state.nodes.filter((node) => node.id !== source)} value={target}
          label={`${name(source)} ${label ?? word('next')}`} placeholder={word('chooseNext')} searchLabel={word('searchSteps')}
          onChange={(nextTarget) => {
            if (!edge && !nextTarget) return
            onChange({ ...state, edges: edge
              ? nextTarget ? state.edges.map((item) => item.id === edge.id ? { ...item, target: nextTarget } : item) : state.edges.filter((item) => item.id !== edge.id)
              : [...state.edges, { id: uid(), source, target: nextTarget, label: condition }] })
          }} />
      </div>
      {target && state.nodes.findIndex((node) => node.id === target) < state.nodes.findIndex((node) => node.id === source) &&
        <p className="flex items-center gap-1 text-xs text-gray-500"><CornerUpLeft size={13} />{word('returnTo')} {name(target)}</p>}
      <button type="button" className={`${button} w-full`} onClick={() => setAdding(adding === routeKey ? null : routeKey)}><Plus size={13} />{word('insert')}</button>
      {adding === routeKey && <div className="flex gap-2">
        <button className={`${button} flex-1`} onClick={() => insert(source, 'process', edge?.id, condition)}>{word('addProcess')}</button>
        <button className={`${button} flex-1`} onClick={() => insert(source, 'decision', edge?.id, condition)}>{word('addDecision')}</button>
      </div>}
    </div>
  }
  return <div ref={root} className="space-y-3" data-testid="flow-steps-editor">
    <p className="text-xs leading-5 text-gray-500">{word('intro')}</p>
    {!state.nodes.length && <button className={`${button} w-full`} onClick={() => {
      const start = uid(), end = uid()
      onChange({ nodes: [{ id: start, label: types.start, nodeType: 'start' }, { id: end, label: types.end, nodeType: 'end' }], edges: [{ id: uid(), source: start, target: end }] })
    }}><Plus size={14} />{word('create')}</button>}
    {state.nodes.map((node, index) => {
      const outgoing = state.edges.filter((edge) => edge.source === node.id)
      const Icon = node.nodeType === 'decision' ? GitBranch : node.nodeType === 'start' ? Circle : node.nodeType === 'end' ? Flag : Square
      return <section key={node.id} data-step-id={node.id} data-testid="flow-step-card"
        className={`rounded-xl border bg-white p-3 transition-colors ${activeId === node.id ? 'border-blue-500 ring-1 ring-blue-500' : 'border-gray-200'}`}
        onClick={() => { if (activeId !== node.id) onSelect?.(node.id) }}>
        <div className="mb-2 flex items-center gap-2">
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-gray-100 text-xs text-gray-600">{index + 1}</span>
          <Icon size={14} className="text-gray-500" /><span className="flex-1 text-xs font-medium text-gray-500">{types[node.nodeType]}</span>
          <button className="rounded p-2 text-gray-500 hover:bg-red-50 hover:text-red-600" aria-label={`${word('delete')} ${node.label}`} onClick={() => setDeleting(node.id)}><Trash2 size={14} /></button>
        </div>
        {activeId !== node.id ? <button className="w-full text-left text-sm font-medium leading-6" onClick={() => onSelect?.(node.id)} aria-expanded={false}>
          {node.label || word('unnamed')}
          <span className="mt-1 block text-xs font-normal text-gray-500">{node.nodeType === 'end' ? word('finished') : outgoing.length ? outgoing.map((edge) => `${edge.label ? edge.label + ' → ' : word('next') + ' → '}${name(edge.target)}`).join('；') : word('chooseNext')}</span>
        </button> : <>
        <input className={`${control} font-medium`} aria-label={`${word('stepName')} ${index + 1}`} placeholder={word('stepName')} value={node.label}
          onChange={(event) => onChange({ ...state, nodes: state.nodes.map((item) => item.id === node.id ? { ...item, label: event.target.value } : item) })} />
        <div className="mt-3 space-y-2">
          {node.nodeType === 'decision' ? <>
            {(outgoing.length ? outgoing : [undefined, undefined]).map((edge, i) => routeEditor(node.id, edge, edge?.label || (i === 0 ? word('yes') : word('no'))))}
            {outgoing.length === 1 && routeEditor(node.id, undefined, outgoing[0].label === word('no') ? word('yes') : word('no'))}
            <button className={`${button} w-full`} onClick={() => insert(node.id, 'process', undefined, word('newCondition'))}><Plus size={13} />{word('addBranch')}</button>
          </> : node.nodeType !== 'end' && <>
            {(outgoing.length ? outgoing : [undefined]).map((edge) => routeEditor(node.id, edge, outgoing.length > 1 ? edge?.label || word('condition') : undefined))}
          </>}
          {node.nodeType === 'end' && <p className="py-1 text-xs text-gray-400">{word('finished')}</p>}
        </div>
        </>}
        {deleting === node.id && <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-xs leading-5" role="alert">
          <p>{outgoing.length > 1 ? word('deleteBranchWarning') : outgoing.length === 1 ? word('deleteReconnect') : word('deleteDisconnect')}</p>
          <div className="mt-2 flex gap-2"><button className={button} onClick={() => { onChange(removeFlowStep(state, node.id)); setDeleting(null) }}>{word('confirmDelete')}</button><button className={button} onClick={() => setDeleting(null)}>{word('cancel')}</button></div>
        </div>}
      </section>
    })}
    <details className="rounded-lg border border-gray-200 bg-white p-3">
      <summary className="flex cursor-pointer items-center gap-2 text-xs text-gray-600"><ChevronDown size={13} />{word('advanced')}</summary>
      <p className="my-3 text-xs leading-5 text-gray-500">{word('mermaidHint')}</p>
      <textarea className={`${control} h-32 font-mono text-xs`} aria-label="Mermaid" placeholder={'flowchart TD\n  A[输入账号密码] --> B{验证通过？}\n  B -->|是| C[进入首页]'} value={code} onChange={(event) => setCode(event.target.value)} />
      {error && <p role="alert" className="mt-2 text-xs text-red-600">{error}</p>}
      <button className={`${button} mt-2`} onClick={importMermaid}>{word('import')}</button>
      <details className="mt-3 border-t border-gray-100 pt-3"><summary className="cursor-pointer text-xs text-gray-500">{word('allConnections')}</summary>
        {state.edges.map((edge) => <div key={edge.id} className="mt-2 space-y-1 border-b border-gray-100 pb-2 text-xs">
          <p className="break-words">{name(edge.source)} → {name(edge.target)}</p>
          <label className="block">{word('condition')}<input className={`${control} mt-1`} value={edge.label || ''} onChange={(event) => onChange({ ...state, edges: state.edges.map((item) => item.id === edge.id ? { ...item, label: event.target.value } : item) })} /></label>
          <button className={`${button} text-red-600`} onClick={() => onChange({ ...state, edges: state.edges.filter((item) => item.id !== edge.id) })}>{word('disconnect')}</button>
        </div>)}
      </details>
    </details>
  </div>
}
