import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertCircle, Boxes, Download, FileCode2, ImageDown, Images, LoaderCircle, MousePointer2, Waypoints, ZoomIn, ZoomOut } from 'lucide-react'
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
  const [dimensions, setDimensions] = useState('')
  const [pngScale, setPngScale] = useState(2)
  const [exportError, setExportError] = useState(false)
  const [makingVisio, setMakingVisio] = useState(false)
  // 仅用例图/实体属性图支持按角色/实体分图导出
  const splitSupported = active === 'usecase' || active === 'entity'
  const [fullUrl, setFullUrl] = useState('')
  const [splitUrls, setSplitUrls] = useState<string[]>([])
  const [splitLabels, setSplitLabels] = useState<string[]>([])
  const [loading, setLoading] = useState(true)

  const [previewFailed, setPreviewFailed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    async function preview() {
      setLoading(true)
      setPreviewFailed(false)
      setFullUrl('')
      setSplitUrls([])
      const svg = buildSvg(active, config.nodes, config.edges, erNotation)
      if (!svg) throw new Error('Empty diagram')
      const full = await svgToPng(svg, signal)
      const groups = buildExportGroups(active, config.nodes, config.edges)
      const urls: string[] = []
      for (const group of groups) {
        const part = groups.length === 1 ? full :
          await svgToPng(buildSvg(active, group.nodes, group.edges, erNotation), signal)
        urls.push(part.url)
      }
      if (signal.aborted) return
      setFullUrl(full.url)
      setPngScale(full.scale)
      setSplitLabels(groups.map(g => g.owner?.data.label ?? t(active === 'usecase' ? 'editor.unlinkedUseCases' : 'editor.unlinkedAttributes')))
      setSplitUrls(urls)
      setLoading(false)
    }
    preview().catch(error => {
      if (signal.aborted) return
      console.error('Preview failed', error)
      setPreviewFailed(true)
      setLoading(false)
    })
    return () => controller.abort()
  }, [active, config.nodes, config.edges, erNotation, t])

  const download = (url: string, name: string, ext = 'png') => {
    const anchor = document.createElement('a')
    anchor.download = `${name}.${ext}`
    anchor.href = url
    anchor.click()
  }

  const downloadBlob = (blob: Blob, name: string, ext: string) => {
    const url = URL.createObjectURL(blob)
    download(url, name, ext)
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const downloadEditable = async (format: 'svg' | 'drawio' | 'vsdx') => {
    setExportError(false)
    try {
      if (format === 'vsdx') {
        setMakingVisio(true)
        const { blob, name } = await buildVisio(active, config.nodes, config.edges, erNotation)
        downloadBlob(blob, name.slice(0, -5), format)
      } else {
        const render = format === 'svg' ? buildSvg : buildDrawio
        const text = render(active, config.nodes, config.edges, erNotation)
        if (!text) throw new Error('Empty diagram')
        const type = format === 'svg' ? 'image/svg+xml' : 'application/xml'
        downloadBlob(new Blob([text], { type }), `diagram-${active}`, format)
      }
    } catch {
      setExportError(true)
    } finally {
      if (format === 'vsdx') setMakingVisio(false)
    }
  }

  const splitName = (i: number) => splitLabels[i] || `${t('export.splitLabel')}${i + 1}`
  const downloadSplit = () => {
    splitUrls.forEach((url, i) => window.setTimeout(() => download(url, splitName(i)), i * 200))
  }
  const zoomLabel = zoomed ? (en ? 'Fit to view' : '适应窗口') : (en ? 'Actual size' : '实际大小')
  const ZoomIcon = zoomed ? ZoomOut : ZoomIn

  return (
    <ModalFrame title={t('export.exportImage')} icon={ImageDown} subtitle={t(`app.${active}`)}
      onClose={onClose} width={1120} className="dm-export" bodyClassName="dm-export-preview" footer={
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
          <button className="dm-button dm-primary" onClick={() => download(fullUrl, `${t('export.fullLabel')}-${active}`)}
            disabled={!fullUrl} aria-label={`${t('export.fullExport')} PNG`}>
            <Download size={16} aria-hidden /><span><span className="dm-download-label">{t('export.fullExport')} </span>PNG</span>
          </button>
        </>
      }>
      {exportError && <p role="alert" className="mb-3 text-sm text-red-700">
        {en ? 'Export failed. Please try again.' : '导出失败，请重试。'}
      </p>}
      {loading && <div className="dm-preview-status" role="status">
        <LoaderCircle size={20} className="motion-safe:animate-spin text-indigo-600" aria-hidden />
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
              <button className="dm-text-button ml-auto" onClick={() => setZoomed(!zoomed)} aria-pressed={zoomed}>
                <ZoomIcon size={15} aria-hidden />{zoomLabel}
              </button>
            </div>
            <div className={`dm-preview-stage${zoomed ? ' is-zoomed' : ''}`}>
              <img src={fullUrl} alt={t('export.fullLabel')} title={zoomLabel} onClick={() => setZoomed(!zoomed)}
                onLoad={({ currentTarget }) => setDimensions(`${currentTarget.naturalWidth} × ${currentTarget.naturalHeight} px`)} />
            </div>
          </section>
          {splitSupported && <section className="min-w-0">
            <div className="dm-preview-heading">
              <h3 className="dm-label">{t('export.splitLabel')} ({splitUrls.length})</h3>
              <button className="dm-text-button ml-auto" onClick={downloadSplit} disabled={!splitUrls.length}>
                <Images size={15} aria-hidden />{t('export.splitExport')} ({splitUrls.length})
              </button>
            </div>
            <div className="dm-preview-parts">
              {splitUrls.map((url, i) => (
                <figure key={i}>
                  <img src={url} alt={splitName(i)} />
                  <figcaption>
                    <span className="truncate" title={splitName(i)}>{splitName(i)}</span>
                    <button className="dm-icon-button" onClick={() => download(url, splitName(i))}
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
          {t('export.copyHint')}
        </p>
      </>}
    </ModalFrame>
  )
}
