import { X } from 'lucide-react'
import { useStore, useViewport, type XYPosition } from '@xyflow/react'
import { useTranslation } from 'react-i18next'
import { flowSymbols, type FlowSymbol } from '../../../utils/flowShapes'
import SymbolIcon from './SymbolIcon'

interface Props {
  at: XYPosition
  current?: FlowSymbol
  onPick: (type: FlowSymbol, label: string) => void
  close: () => void
}

export default function FlowShapePicker({ at, current, onPick, close }: Props) {
  const { t } = useTranslation()
  const { x, y, zoom } = useViewport()
  const width = useStore(s => s.width)
  const height = useStore(s => s.height)
  const title = t(current ? 'flowSteps.change' : 'flowSteps.next')
  const left = Math.max(8, Math.min(width - 284, at.x * zoom + x - 138))
  const top = Math.max(8, Math.min(height - 245, at.y * zoom + y - 89))
  return <div className="flow-quick-add" style={{ left, top }} role="group" aria-label={title}>
    <div>{title}
      <button type="button" onClick={close} aria-label={t('flowSteps.close')}><X size={15}/></button>
    </div>
    {flowSymbols.map(type => {
      const name = t('flowSteps.' + type)
      return <button key={type} type="button" data-symbol={type} aria-label={name} title={name}
        disabled={current === type} onClick={() => onPick(type, type === 'connector' ? 'A' : name)}>
        <SymbolIcon type={type}/><span>{name}</span>
      </button>
    })}
  </div>
}
