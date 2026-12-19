import { useRef, useState, type RefObject, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { ChevronDown, CodeXml, LayoutGrid, Trash2, Waypoints } from 'lucide-react'
import { useEditorInput } from '../../hooks/useEditorDraft'
import { parseMermaidInput } from '../../utils/mermaidInput'
import { flowchartToJson } from '../../utils/umlEditor'
import { confirmMermaidWarnings } from './mermaidConfirmation'
import SymbolIcon from '../diagrams/flow/SymbolIcon'
import { flowSymbols, type FlowSymbol } from '../../utils/flowShapes'
import type { FlowTools } from '../../utils/flowEditing'
import './flowPalette.css'

interface Props {
  tools: RefObject<FlowTools | null>
  onApply: (json: string) => boolean
}

type Drag = { symbol: FlowSymbol; x: number; y: number }

export default function FlowPalette({ tools, onApply }: Props) {
  const { t, i18n } = useTranslation()
  const [code, setCode] = useEditorInput('mermaid', '')
  const [error, setError] = useState('')
  const [ghost, setGhost] = useState<Drag | null>(null)
  const start = useRef<Drag | null>(null)
  const skipClick = useRef(false)
  const importer = useRef<HTMLDetailsElement>(null)
  const title = (symbol: FlowSymbol) => t('flowSteps.' + symbol)
  const insert = (type: FlowSymbol, client?: { x: number; y: number }) =>
    tools.current?.insert(type, type === 'connector' ? 'A' : title(type), client)

  function begin(e: PointerEvent<HTMLButtonElement>, symbol: FlowSymbol) {
    if (!e.isPrimary || e.button !== 0) return
    skipClick.current = false
    start.current = { symbol, x: e.clientX, y: e.clientY }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  function move(e: PointerEvent<HTMLButtonElement>) {
    if (!start.current || !e.isPrimary) return
    const { x, y, symbol } = start.current
    if (Math.hypot(x - e.clientX, y - e.clientY) > 5 || skipClick.current) {
      skipClick.current = true
      setGhost({ x: e.clientX, y: e.clientY, symbol })
      tools.current?.hover({ x: e.clientX, y: e.clientY })
    }
  }
  function cancel() {
    if (start.current && skipClick.current) tools.current?.hover()
    start.current = null
    setGhost(null)
  }
  function drop(e: PointerEvent<HTMLButtonElement>) {
    if (start.current && skipClick.current) insert(start.current.symbol, { x: e.clientX, y: e.clientY })
    cancel()
  }

  function importMermaid() {
    const result = parseMermaidInput('flowchart', code, i18n.language)
    if (!result) { setError(t('flowSteps.importError')); return }
    if (!confirmMermaidWarnings(result.warnings, i18n.language)) return
    if (onApply(flowchartToJson(result.state))) {
      setError('')
      setCode('')
      if (importer.current) importer.current.open = false
    }
  }

  return <div className="flow-palette" data-testid="flow-palette">
    <div className="flow-symbols">
      {flowSymbols.map(symbol => <button key={symbol} type="button" data-symbol={symbol}
        onPointerDown={e => begin(e, symbol)} onPointerMove={move} onPointerUp={drop}
        onPointerCancel={cancel} onLostPointerCapture={cancel} onKeyDown={e => { if (e.key === 'Escape') cancel() }}
        onClick={e => { if (!e.detail || !skipClick.current) insert(symbol) }}>
        <SymbolIcon type={symbol}/><span>{title(symbol)}</span>
      </button>)}
    </div>
    {ghost && createPortal(<div className="flow-ghost" style={{ left: ghost.x, top: ghost.y }}>
      <SymbolIcon type={ghost.symbol}/>
    </div>, document.body)}
    <div className="flow-help"><Waypoints size={15}/>
      <span className="flow-desktop">{t('flowSteps.connectHint')}</span>
      <span className="flow-mobile">{t('flowSteps.tapHint')}</span>
    </div>
    <div className="flow-utilities">
      <button type="button" onClick={() => tools.current?.arrange()}><LayoutGrid size={16}/>{t('flowSteps.arrange')}</button>
      <details ref={importer}>
        <summary><CodeXml size={16}/>{t('flowSteps.mermaid')}<ChevronDown size={14}/></summary>
        <p>{t('flowSteps.mermaidHint')}</p>
        <textarea aria-label="Mermaid" placeholder={'flowchart TD\n  A([Start]) --> B{OK?}\n  B -->|Yes| C([End])'}
          value={code} onChange={e => { setCode(e.target.value); setError('') }} />
        {error && <p role="alert">{error}</p>}
        <button type="button" disabled={!code.trim()} onClick={importMermaid}>{t('flowSteps.import')}</button>
      </details>
      <button type="button" className="flow-clear" onClick={() => {
        if (window.confirm(t('flowSteps.clearConfirm'))) tools.current?.clear()
      }}><Trash2 size={16}/>{t('flowSteps.clear')}</button>
    </div>
  </div>
}
