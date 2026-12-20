import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckCircle2, Download, FileScan, LocateFixed, Printer, ScanSearch, WandSparkles } from 'lucide-react'
import type { DiagramConfig, DiagramType, ERNotation } from '../../types/diagram'
import { canvasScene, type CanvasScene } from '../../utils/canvasScene'
import { checkDiagram, repairDiagram } from '../../utils/diagramChecks'
import { initialPaper, paperHtml, type PaperChoices } from '../../utils/paper'
import { downloadFile, safeFilename } from '../../utils/fileDownload'
import ModalFrame from './ModalFrame'

interface Props {
  panel: 'checks' | 'paper'
  type: DiagramType
  notation: ERNotation
  config: DiagramConfig
  rendered: DiagramConfig
  title: string
  close: () => void
  change: (config: DiagramConfig) => void
}
function PrintPanel({
  scene,
  en,
  title,
  close,
}: {
  scene: CanvasScene
  en: boolean
  title: string
  close: () => void
}) {
  const [options, setOptions] = useState<PaperChoices>(() => initialPaper(scene))
  const frame = useRef<HTMLIFrameElement>(null)
  const [ready, setReady] = useState(false)
  const { plan, html } = useMemo(() => paperHtml(scene, options, title), [scene, options, title])
  const set = (values: Partial<PaperChoices>) => {
    setReady(false)
    setOptions({ ...options, ...values })
  }
  const download = () =>
    downloadFile(safeFilename(title) + '-A4.html', new Blob([html], { type: 'text/html;charset=utf-8' }))
  return (
    <ModalFrame
      title={en ? 'A4 print preview' : 'A4 排版预览'}
      icon={FileScan}
      width={940}
      onClose={close}
      subtitle={en ? title + ' · Saved drawing' : title + ' · 按画布已应用内容排版'}
      footer={
        <>
          <button className="studio-btn" onClick={download}>
            <Download size={15} />
            {en ? 'Save HTML' : '保存排版 HTML'}
          </button>
          <button
            className="studio-btn primary"
            disabled={!ready}
            onClick={() => frame.current?.contentWindow?.print()}
          >
            <Printer size={15} />
            {en ? 'Print / PDF' : '打印或另存 PDF'}
          </button>
        </>
      }
    >
      <div className="paper-layout">
        <div className="studio-form">
          <label>
            {en ? 'Paper' : '纸张'}
            <select value={+options.landscape} onChange={e => set({ landscape: !!Number(e.target.value) })}>
              <option value="0">{en ? 'A4 portrait' : 'A4 纵向'}</option>
              <option value="1">{en ? 'A4 landscape' : 'A4 横向'}</option>
            </select>
          </label>
          <label>
            {en ? 'Columns' : '分栏'}
            <select value={options.columns} onChange={e => set({ columns: e.target.value === '1' ? 1 : 2 })}>
              <option value="1">{en ? 'Single' : '单栏'}</option>
              <option value="2">{en ? 'Double' : '双栏'}</option>
            </select>
          </label>
          <label>
            {en ? 'Style' : '样式'}
            <select value={+options.color} onChange={e => set({ color: !!Number(e.target.value) })}>
              <option value="0">{en ? 'Monochrome' : '学术黑白'}</option>
              <option value="1">{en ? 'Color' : '彩色'}</option>
            </select>
          </label>
          <label>
            {en ? 'Minimum text' : '最小字号'}
            <select value={options.minPt} onChange={e => set({ minPt: Number(e.target.value) })}>
              {[6, 7, 8, 9, 10, 11, 12].map(n => (
                <option value={n} key={n}>
                  {n} pt
                </option>
              ))}
            </select>
          </label>
          <label className="paper-check">
            <input type="checkbox" checked={options.split} onChange={e => set({ split: e.target.checked })} />
            {en ? 'Split large diagrams' : '大图自动分页'}
          </label>
          <p>
            {plan.pages}
            {en ? ' pages · min. ' : ' 页 · 最小字号 '}
            {plan.font.toFixed(1)} pt
          </p>
          {plan.fitFont + 0.01 < options.minPt && (
            <p className="studio-warn">
              {en ? 'Single tile would use ' : '整图缩放后仅 '}
              {plan.fitFont.toFixed(1)} pt{en ? '. ' : '。'}
              {plan.font + 0.01 < options.minPt
                ? en
                  ? 'Try splitting or changing orientation.'
                  : '建议分页、换方向或分图。'
                : en
                  ? 'Overlapping strips keep connections readable.'
                  : '已分片并保留 5 mm 重叠区，角标表示行列。'}
            </p>
          )}
        </div>
        <iframe
          title={en ? 'Print layout' : '纸张预览'}
          ref={frame}
          sandbox="allow-same-origin allow-modals"
          srcDoc={html}
          onLoad={() => setReady(true)}
        />
      </div>
    </ModalFrame>
  )
}

export default function DiagramReview({ type, notation, config, rendered, panel, title, close, change }: Props) {
  const { i18n } = useTranslation(),
    en = i18n.language.startsWith('en')
  const scene = useMemo(() => canvasScene(type, rendered, notation), [type, rendered, notation])
  const issues = useMemo(
    () => (panel === 'checks' ? checkDiagram(type, config, scene, en) : []),
    [config, scene, en, type, panel]
  )
  if (panel === 'paper') return <PrintPanel scene={scene} en={en} title={title} close={close} />
  const fixable = issues.filter(item => item.fix)
  const locate = (id: string) => {
    close()
    requestAnimationFrame(() => window.dispatchEvent(new CustomEvent('diagram-locate', { detail: id })))
  }
  const visible = new Set([...scene.boxes.map(b => b.id), ...scene.lines.map(l => l.id)])
  return (
    <ModalFrame
      icon={ScanSearch}
      title={en ? 'Diagram checks' : '图表检查'}
      onClose={close}
      width={560}
      subtitle={
        en ? 'Applied drawing · ' + issues.length + ' findings' : '已应用的图纸 · ' + issues.length + ' 项待检查'
      }
      footer={
        <>
          <button className="studio-btn" onClick={close}>
            {en ? 'Close' : '关闭'}
          </button>
          <button
            className="studio-btn primary"
            disabled={!fixable.length}
            onClick={() => change(repairDiagram(type, config, fixable))}
          >
            <WandSparkles size={15} />
            {en ? 'Fix marked items' : '修复已标记项'} ({fixable.length})
          </button>
        </>
      }
    >
      <div className="review-list">
        {!issues.length && (
          <p>
            <CheckCircle2 size={19} />
            {en ? 'No issues detected by these checks.' : '本次检查未发现问题。'}
          </p>
        )}
        {issues.map((item, i) => (
          <div key={i} data-issue={item.kind}>
            <span>
              {item.text}
              {item.fix && <small>{en ? 'Auto-fix' : '可修复'}</small>}
            </span>
            {item.id && visible.has(item.id) && (
              <button className="studio-btn" onClick={() => locate(item.id!)}>
                <LocateFixed size={14} />
                {en ? 'Locate' : '定位'}
              </button>
            )}
          </div>
        ))}
      </div>
    </ModalFrame>
  )
}
