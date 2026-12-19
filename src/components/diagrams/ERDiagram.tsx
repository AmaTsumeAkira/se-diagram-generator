import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Move, RotateCcw } from 'lucide-react'
import type { DiagramConfig, ERNotation } from '../../types/diagram'
import { attributeStructure, hasAttributeMoves, moveAttribute, resetAttributeMoves, type AttributeMove } from '../../utils/erAttributeMove'
import { prepareAttributeScene } from '../../utils/erScene'
import { erSceneSvg, erSvg } from '../../utils/erSvg'
import SvgCanvas from './SvgCanvas'

interface Props extends DiagramConfig {
  notation?: ERNotation
  onNodesChange?: (nodes: DiagramConfig['nodes']) => void
}

function AttributeCanvas({ nodes, edges, onNodesChange }: Props) {
  const { t } = useTranslation()
  // The parent key changes on structural edits only. Keep the automatic
  // placement fixed while dragging, undoing or redoing manual offsets.
  const [render] = useState(() => prepareAttributeScene({ nodes, edges }))
  const [preview, setPreview] = useState<AttributeMove | null>(null)
  const [reset, setReset] = useState(0)
  const svg = useMemo(() => erSceneSvg(render(preview ? moveAttribute(nodes, preview) : nodes), true),
    [render, preview, nodes])
  const changed = hasAttributeMoves(nodes)
  return <>
    <SvgCanvas svg={svg} viewKey={String(reset)}
      onItemMove={(move, commit) => {
        setPreview(commit ? null : move)
        if (commit && move) onNodesChange?.(moveAttribute(nodes, move))
      }} />
    <div className="attribute-tools tool-group">
      <span><Move size={15} aria-hidden />{t('editor.dragAttributes')}</span>
      <button type="button" disabled={!changed} onClick={() => {
        onNodesChange?.(resetAttributeMoves(nodes))
        setReset(n => n + 1)
      }} title={t('editor.resetAttributesHint')}>
        <RotateCcw size={14} aria-hidden />{t('editor.resetAttributes')}
      </button>
    </div>
  </>
}

export default function ERDiagram({ nodes, edges, notation = 'chen', onNodesChange }: Props) {
  const editable = notation === 'attribute' && !!onNodesChange
  const content = useMemo(() => editable ? attributeStructure({ nodes, edges }) : erSvg(nodes, edges, { notation }),
    [editable, nodes, edges, notation])
  return editable
    ? <AttributeCanvas key={content} nodes={nodes} edges={edges} onNodesChange={onNodesChange} />
    : <SvgCanvas svg={content} />
}
