import { downloadFile, safeFilename } from '../../utils/fileDownload'
import { useState, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertCircle, Boxes, Download, FileCode2, ImageDown, Images, LoaderCircle, Maximize, MoveHorizontal, MousePointer2, Waypoints, ZoomIn, ZoomOut } from 'lucide-react'
import ModalFrame from './ModalFrame'
import { svgToPng } from '../../utils/browserPng'
import { buildExportGroups } from '../../utils/exportGroups'
import { buildSvg, buildDrawio, buildVisio } from '../../utils/exportDiagram'
import type { Node, Edge } from '@xyflow/react'
import type { DiagramNodeData, DiagramType, ERNotation } from '../../types/diagram'

interface Props {
  active: DiagramType
  config: { nodes: Node<DiagramNodeData>[]; edges: Edge[] }
  /** ER 图的表示法：导出与屏幕上看到的一致 */
  erNotation?: ERNotation
  onClose: () => void
}

export default function ExportModal({ active, config, erNotation = 'chen', onClose }: Props) {
  const { t, i18n } = useTranslation()
  const en = i18n.language.startsWith('en')
  const [zoomed, setZoomed] = useState(false)
  const [fitWidth, setFitWidth] = useState(false)
  const [dimensions, setDimensions] = useState('')
  const [pngScale, setPngScale] = useState(2)
  const stage = useRef<HTMLDivElement>(null)
  const er = active === 'er'
  const fit = (width: boolean) => {
    setFitWidth(width)
    setZoomed(false)
    stage.current?.scrollTo(0, 0)
  }
  const onPreviewLoad = (image: HTMLImageElement) => {
    setDimensions(`${image.naturalWidth} × ${image.naturalHeight} px`)
    if (!er || !stage.current) return
    // Prefer the complete image whenever its labels remain legible. A tall
    // dense ER drawing would otherwise shrink to a tiny strip in the centre.
    const w = (stage.current.clientWidth - 24) / image.naturalWidth
    const h = (stage.current.clientHeight - 24) / image.naturalHeight
    fit(h * pngScale < .78 && w > h * 1.18)
  }
  const [exportError, setExportError] = useState(false)
  const [makingVisio, setMakingVisio] = useState(false)
  // 仅用例图/实体属性图支持按角色/实体分图导出
  const splitSupported = active === 'usecase' || active === 'entity'
  const [fullUrl, setFullUrl] = useState('')
  const [splitUrls, setSplitUrls] = useState<string[]>([])
  const [splitLabels, setSplitLabels] = useState<string[]>([])
  const [zipping, setZipping] = useState(false)
  const splitJob = useRef<AbortSignal | null>(null)
  const [loading, setLoading] = useState(true)

  const [previewFailed, setPreviewFailed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    splitJob.current = signal
    async function preview() {
      setLoading(true)
      setPreviewFailed(false)
      setFullUrl('')
      setSplitUrls([])
      const svg = buildSvg(active, config.nodes, config.edges, erNotation)
      if (!svg) throw new Error('Empty diagram')
      const full = await svgToPng(svg, signal)
      if (signal.aborted) return
      // The full image is usable even when one of the smaller previews fails.
      setFullUrl(full.url)
      setPngScale(full.scale)
      setLoading(false)
      const groups = buildExportGroups(active, config.nodes, config.edges)
      setSplitLabels(groups.map(g => g.owner?.data.label ?? t(active === 'usecase' ? 'editor.unlinkedUseCases' : 'editor.unlinkedAttributes')))
      const urls: string[] = []
      for (const group of groups) {
        const part = groups.length === 1 ? full :
          await svgToPng(buildSvg(active, group.nodes, group.edges, erNotation), signal)
        urls.push(part.url)
      }
      if (signal.aborted) return
      setSplitUrls(urls)
    }
    preview().catch(error => {
      if (signal.aborted) return
      console.error('Preview failed', error)
      setPreviewFailed(true)
      setLoading(false)
    })
    return () => controller.abort()
  }, [active, config.nodes, config.edges, erNotation, t])

  const downloadEditable = async (format: 'svg' | 'drawio' | 'vsdx') => {
    setExportError(false)
    try {
      if (format === 'vsdx') {
        setMakingVisio(true)
        const { blob, name } = await buildVisio(active, config.nodes, config.edges, erNotation)
        downloadFile(name, blob)
      } else {
        const render = format === 'svg' ? buildSvg : buildDrawio
        const text = render(active, config.nodes, config.edges, erNotation)
        if (!text) throw new Error('Empty diagram')
        const type = format === 'svg' ? 'image/svg+xml' : 'application/xml'
        downloadFile(`diagram-${active}.${format}`, new Blob([text], { type }))
      }
    } catch {
      setExportError(true)
    } finally {
      if (format === 'vsdx') setMakingVisio(false)
    }
  }

  const splitName = (i: number) => splitLabels[i] || `${t('export.splitLabel')}${i + 1}`
  const savePart = (i: number) => downloadFile(safeFilename(splitName(i)) + '.png', splitUrls[i])
  async function downloadSplit() {
    if (splitUrls.length === 1) return savePart(0)
    const signal = splitJob.current
    setZipping(true)
    setExportError(false)
    try {
      // Browsers can silently block the second and subsequent downloads in a loop.
      const { default: JSZip } = await import('jszip')
      const zip = new JSZip()
      splitUrls.forEach((url, index) => {
        const filename = String(index + 1).padStart(2, '0') + '-' + safeFilename(splitName(index)) + '.png'
        zip.file(filename, url.slice(url.indexOf(',') + 1), { base64: true })
      })
      const archive = await zip.generateAsync({ type: 'blob' })
      if (!signal?.aborted) downloadFile('diagram-' + active + '-parts.zip', archive)
    } catch {
      if (!signal?.aborted) setExportError(true)
    } finally {
      if (!signal?.aborted) setZipping(false)
    }
  }
  const zoomLabel = zoomed
    ? fitWidth ? (en ? 'Fit width' : '适应宽度') : (en ? 'Fit to view' : '适应窗口')
    : (en ? 'Actual size' : '实际大小')
  const ZoomIcon = zoomed ? ZoomOut : ZoomIn

  return (
    <ModalFrame title={t('export.exportImage')} icon={ImageDown} subtitle={t(`app.${active}`)}
      onClose={onClose} width={1120} className={er ? "dm-export dm-export-er" : "dm-export"} bodyClassName="dm-export-preview" footer={
        <>
          <button className="dm-button" onClick={() => downloadEditable('svg')} aria-label={`${t('export.fullExport')} SVG`}>
            <FileCode2 size={16} aria-hidden />SVG
          </button>
          <button className="dm-button" onClick={() => downloadEditable('drawio')} aria-label={`${t('export.fullExport')} Drawio`}>
            <Waypoints size={16} aria-hidden />Drawio
          </button>
          <button className="dm-button" onClick={() => downloadEditable('vsdx')} disabled={makingVisio}
            aria-label={`${t('export.fullExport')} Visio`}>
            {makingVisio ? <LoaderCircle size={16} className="motion-safe:animate-spin" aria-hidden />
              : <Boxes size={16} aria-hidden />}Visio
          </button>
          <button className="dm-button dm-primary" onClick={() => downloadFile(`${t('export.fullLabel')}-${active}.png`, fullUrl)}
            disabled={!fullUrl} aria-label={`${t('export.fullExport')} PNG`}>
            <Download size={16} aria-hidden /><span><span className="dm-download-label">{t('export.fullExport')} </span>PNG</span>
          </button>
        </>
      }>
      {exportError && <p role="alert" className="mb-3 text-sm text-red-700">
        {en ? 'Export failed. Please try again.' : '导出失败，请重试。'}
      </p>}
      {loading && <div className="dm-preview-status" role="status">
        <LoaderCircle size={20} className="motion-safe:animate-spin text-teal-700" aria-hidden />
        {t('export.generating')}
      </div>}
      {previewFailed && <div role="alert" className="dm-preview-status">
        <AlertCircle size={18} className="text-amber-600" aria-hidden />{t('export.previewFailed')}
      </div>}
      {fullUrl && <>
        {pngScale < 2 && <p role="status" className="mb-3 text-xs text-amber-800">
          {t('export.pngScaled', { scale: Number(pngScale.toPrecision(3)) })}
        </p>}
        <div className={splitSupported ? 'dm-preview-split' : undefined}>
          <section className="min-w-0">
            <div className="dm-preview-heading">
              <h3 className="dm-label">{t('export.fullLabel')}</h3>
              <span className="dm-caption">{dimensions}</span>
              {er ? (
                <div className="dm-er-scale" role="group" aria-label={en ? 'Preview size' : '预览大小'}>
                  <button onClick={() => fit(false)} aria-pressed={!zoomed && !fitWidth}>
                    <Maximize size={14} aria-hidden />{en ? 'Fit to view' : '适应窗口'}
                  </button>
                  <button onClick={() => fit(true)} aria-pressed={!zoomed && fitWidth}>
                    <MoveHorizontal size={15} aria-hidden />{en ? 'Fit width' : '适应宽度'}
                  </button>
                  <button onClick={() => setZoomed(true)} aria-pressed={zoomed}>
                    <ZoomIn size={14} aria-hidden />{en ? 'Actual size' : '实际大小'}
                  </button>
                </div>
              ) : (
                <button className="dm-text-button ml-auto" onClick={() => setZoomed(!zoomed)} aria-pressed={zoomed}>
                  <ZoomIcon size={15} aria-hidden />{zoomLabel}
                </button>
              )}
            </div>
            <div ref={stage} className={`dm-preview-stage${zoomed ? ' is-zoomed' : fitWidth ? ' is-wide' : ''}`}>
              <img src={fullUrl} alt={t('export.fullLabel')} title={zoomLabel} onClick={() => setZoomed(!zoomed)}
                onLoad={({ currentTarget }) => onPreviewLoad(currentTarget)} />
            </div>
          </section>
          {splitSupported && <section className="min-w-0">
            <div className="dm-preview-heading">
              <h3 className="dm-label">{t('export.splitLabel')} ({splitLabels.length})</h3>
              <button className="dm-text-button ml-auto" onClick={downloadSplit} disabled={zipping || !splitUrls.length}>
                {zipping || (!splitUrls.length && !previewFailed)
                  ? <LoaderCircle size={15} className="motion-safe:animate-spin" aria-hidden /> : <Images size={15} aria-hidden />}
                {t('export.splitExport')}{splitLabels.length > 1 && ' ZIP'}
              </button>
            </div>
            <div className="dm-preview-parts">
              {splitUrls.map((url, i) => (
                <figure key={i}>
                  <img src={url} alt={splitName(i)} />
                  <figcaption>
                    <span className="truncate" title={splitName(i)}>{splitName(i)}</span>
                    <button className="dm-icon-button" onClick={() => savePart(i)}
                      title={`${t('export.splitExport')} · ${splitName(i)}`}>
                      <Download size={15} aria-hidden />
                    </button>
                  </figcaption>
                </figure>
              ))}
            </div>
          </section>}
        </div>
        <p className="dm-caption mt-4 flex items-start gap-2">
          <MousePointer2 size={14} className="mt-0.5 shrink-0" aria-hidden />
          {er ? (en ? 'Scroll to inspect the preview. Right-click the image to copy it.' :
            '滚动查看预览，右键图片可复制。预览大小不影响导出尺寸。') : t('export.copyHint')}
        </p>
      </>}
    </ModalFrame>
  )
}
