import { useTranslation } from 'react-i18next'
import { FileScan, ScanSearch, Grid2X2, Expand, Shrink, PanelLeftOpen, Shapes, SlidersHorizontal } from 'lucide-react'
import type { ERNotation } from '../types/diagram'

interface Props {
  notation?: ERNotation
  flowchart?: boolean
  onNotation: (notation: ERNotation) => void
  mobile: boolean
  showEditor: boolean
  onOpenEditor: () => void
  grid: boolean
  onGrid: () => void
  review:(panel:'paper'|'checks')=>void
  unavailable:boolean
  focused: boolean
  onFocus: () => void
}

const notations = [
  ['chen', 'erNotationChen'], ['entity', 'erNotationEntity'],
  ['attribute', 'erNotationAttribute'], ['table', 'erNotationTable'],
] as const

export default function CanvasToolbar({
  notation, flowchart, onNotation, review, unavailable, mobile, showEditor, onOpenEditor, grid, onGrid, focused, onFocus,
}: Props) {
  const { t, i18n } = useTranslation()
  const en=i18n.language.startsWith('en')
  const focusLabel = t(focused ? 'toolbar.exitFocus' : 'toolbar.focus')
  return <div className="canvas-tools">
    {!focused && !showEditor && (
      <button className="tool-group open-editor" onClick={onOpenEditor} aria-controls="editor">
        {flowchart ? <Shapes size={17} /> : mobile ? <SlidersHorizontal size={16} /> : <PanelLeftOpen size={17} />}
        {t(flowchart ? 'flowSteps.open' : 'toolbar.openEditor')}
      </button>
    )}
    {notation && <div className="tool-group er-tabs" role="group" aria-label={t('editor.erNotation')}
      title={t('editor.erNotationHint')}>
      {notations.map(([key, label]) => (
        <button key={key} onClick={() => onNotation(key)} aria-pressed={notation === key}>
          {t('editor.' + label)}
        </button>
      ))}
    </div>}
    <div className="tool-group view-tools">
      <button title={en?'Diagram checks':'图表检查'} aria-label={en?'Diagram checks':'图表检查'} onClick={()=>review('checks')} disabled={unavailable}><ScanSearch size={16}/></button>
      <button title={en?'Page preview':'排版预览'} aria-label={en?'Page preview':'排版预览'} onClick={()=>review('paper')} disabled={unavailable}><FileScan size={16}/></button>
      <button title={t('toolbar.canvasGrid')} onClick={onGrid} aria-label={t('toolbar.canvasGrid')} aria-pressed={grid}>
        <Grid2X2 size={16} aria-hidden />
      </button>
      <span className="divider" />
      <button onClick={onFocus} title={focusLabel} aria-label={focusLabel} aria-pressed={focused}>
        {focused ? <Shrink size={17} /> : <Expand size={17} />}
      </button>
    </div>
  </div>
}
