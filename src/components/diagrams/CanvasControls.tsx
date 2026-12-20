import { Maximize, Minus, Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { ZOOM_MAX, ZOOM_MIN } from './canvasViewport'

const steps = [ZOOM_MIN, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, ZOOM_MAX]
const button = 'inline-flex h-8 items-center justify-center rounded-[6px] text-slate-600 transition-colors hover:bg-teal-50 hover:text-[var(--accent)] focus-visible:outline-2 focus-visible:outline-[var(--accent)] active:bg-teal-100 disabled:pointer-events-none disabled:opacity-35'

interface Props {
  zoom: number
  onZoom: (value: number) => void
  onFit: () => void
}

export default function CanvasControls({ zoom, onZoom, onFit }: Props) {
  const { t } = useTranslation()
  const percent = Math.round(zoom * 100)
  const smaller = steps.findLast(step => step * 100 < percent)
  const larger = steps.find(step => step * 100 > percent)
  return (
    <div data-testid="canvas-controls" className="absolute bottom-5 right-5 z-10 flex h-10 items-center rounded-[10px] border border-slate-200 bg-white px-1 shadow-[0_2px_8px_rgba(15,23,42,0.08),0_1px_2px_rgba(15,23,42,0.04)]">
      <button type="button" className={`${button} w-8`} disabled={!smaller} onClick={() => onZoom(smaller ?? ZOOM_MIN)}
        title={t('diagram.zoomOut')} aria-label={t('diagram.zoomOut')}>
        <Minus size={16} aria-hidden="true" />
      </button>
      <button type="button" className={`${button} w-14 text-[13px] font-medium tabular-nums`}
        title={t('diagram.zoomReset')} onClick={() => onZoom(1)}>
        {percent}%
      </button>
      <button type="button" className={`${button} w-8`} disabled={!larger} onClick={() => onZoom(larger ?? ZOOM_MAX)}
        title={t('diagram.zoomIn')} aria-label={t('diagram.zoomIn')}>
        <Plus size={16} aria-hidden="true" />
      </button>
      <span className="mx-1 h-4 w-px bg-slate-200" aria-hidden="true" />
      <button type="button" className={`${button} w-8`} onClick={onFit}
        title={t('diagram.fitView')} aria-label={t('diagram.fitView')}>
        <Maximize size={16} aria-hidden="true" />
      </button>
    </div>
  )
}
