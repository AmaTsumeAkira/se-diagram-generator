import { useRef, useState } from 'react'
import { Copy, PencilLine, Shapes, Trash2 } from 'lucide-react'
import { useStore, useViewport } from '@xyflow/react'
import { useTranslation } from 'react-i18next'
import type { FlowBox, FlowPath, FlowScene } from '../../../utils/flowSvg'
import { edgeMidpoint } from '../../../utils/flowRouting'
import type { FlowSymbol } from '../../../utils/flowShapes'
import FlowShapePicker from './FlowShapePicker'

export type Target = { kind: 'node' | 'edge'; id: string }
interface Props {
  scene: FlowScene
  node?: FlowBox
  path?: FlowPath
  count: number
  editing: boolean
  change: (type: FlowSymbol) => void
  begin: () => void
  end: (label?: string) => void
  duplicate: () => void
  remove: () => void
}

function LabelEditor({ label, edge, end }: { label: string; edge: boolean; end: Props['end'] }) {
  const { t } = useTranslation()
  const [text, setText] = useState(label)
  const done = useRef(false)
  function finish(cancel = false) {
    if (done.current) return
    done.current = true
    end(cancel || text === label ? undefined : text)
  }
  const name = t(edge ? 'flowSteps.condition' : 'flowSteps.stepName')
  return <textarea autoFocus aria-label={name} placeholder={name} rows={Math.min(5, Math.max(1, text.split('\n').length))}
    className="flow-edit" onFocus={e => e.target.select()} value={text} onChange={e => setText(e.target.value)}
    onBlur={() => finish()} onKeyDown={e => {
      e.stopPropagation()
      if (e.nativeEvent.isComposing || e.keyCode === 229) return
      if (e.key === 'Escape') { e.preventDefault(); finish(true) }
      if (e.key === 'Enter' && (edge || !e.shiftKey)) { e.preventDefault(); finish() }
    }} />
}

export default function FlowOverlay({ scene, node, path, count, editing, change, begin, end, duplicate, remove }: Props) {
  const { t } = useTranslation()
  const [changing, setChanging] = useState(false)
  const { x, y, zoom } = useViewport()
  const width = useStore(s => s.width)
  const height = useStore(s => s.height)
  if (!node && !path) return null
  const [cx, cy] = node ? [node.cx, node.cy] : edgeMidpoint(path!.points)
  const sx = x + cx * zoom, sy = y + cy * zoom
  const label = node ? node.node.data.label : path?.caption?.text ?? ''
  const halfH = node ? node.h * zoom / 2 : 0
  if (editing) {
    const w = Math.min(width - 16, Math.max(164, node ? node.w * zoom : 180))
    return <div className="flow-text-editor" style={{
      width: w, left: Math.min(width - w / 2 - 8, Math.max(w / 2 + 8, sx)), top: Math.max(25, Math.min(sy, height - 25)),
      fontSize: Math.max(14, Math.min(24, (node?.fs ?? 12) * zoom)),
    }}>
      <LabelEditor label={label} edge={!!path} end={end} />
    </div>
  }
  if (node && count === 1 && changing) return <FlowShapePicker at={{ x: cx, y: cy }} current={node.symbol}
    onPick={type => { setChanging(false); change(type) }} close={() => setChanging(false)} />
  if (sx < 0 || sx > width || sy < 0 || sy > height) return null
  // Try the nearest positions first, leaving ports, adjacent shapes and arrows visible.
  const halfW = node ? node.w * zoom / 2 : 0
  const pad = node && count === 1 ? 78 : 48
  const above = sy - halfH - 35, below = sy + halfH + 35
  const right = sx + halfW + pad + 9, left = sx - halfW - pad - 9
  const candidates = [[sx, above], [right, above], [left, above], [sx, below],
    [right, below], [left, below], [right, sy], [left, sy]]
  const [tx, ty] = candidates.find(([px, py]) => {
    if (px < pad || px > width - pad || py < 71 || py > height - 70) return false
    const l = (px - pad - x) / zoom, r = (px + pad - x) / zoom
    const t = (py - 24 - y) / zoom, b = (py + 24 - y) / zoom
    for (const box of scene.placed.values()) {
      if (box.x < r && box.x + box.w > l && box.y < b && box.y + box.h > t) return false
    }
    return !scene.paths.some(({ points }) => points.some(([u, v], i) => i > 0 &&
      Math.min(u, points[i - 1][0]) < r && Math.max(u, points[i - 1][0]) > l &&
      Math.min(v, points[i - 1][1]) < b && Math.max(v, points[i - 1][1]) > t))
  }) ?? [width / 2, width < 460 ? 83 : 34]
  return <div className="flow-actions tool-group" role="group" aria-label={t('flowSteps.selection')}
    style={{ left: tx, top: ty }}>
    {count <= 1 && <button type="button" title={t('flowSteps.rename')} aria-label={t('flowSteps.rename')} onClick={begin}><PencilLine size={15}/></button>}
    {node && count === 1 && <button type="button" title={t('flowSteps.change')} aria-label={t('flowSteps.change')} onClick={() => setChanging(true)}><Shapes size={16}/></button>}
    {node && <button type="button" title={t('flowSteps.duplicate')} aria-label={t('flowSteps.duplicate')} onClick={duplicate}><Copy size={15}/></button>}
    <button type="button" className="flow-delete" title={t('flowSteps.delete')} aria-label={t('flowSteps.delete')} onClick={remove}><Trash2 size={15}/></button>
  </div>
}
