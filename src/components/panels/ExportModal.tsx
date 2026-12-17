import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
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
  const { t } = useTranslation()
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
        urls.push(part)
      }
      if (signal.aborted) return
      setFullUrl(full)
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

  const dl = (url: string, name: string, ext = 'png') => {
    const a = document.createElement('a'); a.download = `${name}.${ext}`; a.href = url; a.click()
  }

  const handleSvg = () => {
    const svg = buildSvg(active, config.nodes, config.edges, erNotation)
    if (!svg) return
    const blob = new Blob([svg], { type: 'image/svg+xml' })
    const url = URL.createObjectURL(blob)
    dl(url, `diagram-${active}`, 'svg')
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const handleDrawio = () => {
    const xml = buildDrawio(active, config.nodes, config.edges, erNotation)
    if (!xml) return
    const blob = new Blob([xml], { type: 'application/xml' })
    const url = URL.createObjectURL(blob)
    dl(url, `diagram-${active}`, 'drawio')
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const handleVisio = async () => {
    try {
      const { blob, name } = await buildVisio(active, config.nodes, config.edges, erNotation)
      const url = URL.createObjectURL(blob)
      dl(url, name.slice(0, -5), 'vsdx')
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (err) {
      console.error('Visio export failed:', err)
    }
  }

  const splitCols = Math.ceil(Math.sqrt(splitUrls.length))

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30" onClick={onClose}>
      <div className="bg-white rounded-lg shadow-xl w-[96vw] max-w-[1400px] max-h-[94vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-3 border-b border-gray-200">
          <div className="flex items-center gap-3">
            <h3 className="text-sm font-semibold">{t('export.exportImage')}</h3>
            <button onClick={() => dl(fullUrl, `${t('export.fullLabel')}-${active}`)} disabled={!fullUrl}
              className="px-3 py-1 text-xs bg-black text-white rounded hover:bg-gray-800 disabled:opacity-30">{t('export.fullExport')} PNG</button>
            <button onClick={handleSvg}
              className="px-3 py-1 text-xs border border-black rounded hover:bg-gray-50">{t('export.fullExport')} SVG</button>
            <button onClick={handleDrawio}
              className="px-3 py-1 text-xs border border-black rounded hover:bg-gray-50">{t('export.fullExport')} Drawio</button>
            <button onClick={handleVisio}
              className="px-3 py-1 text-xs border border-black rounded hover:bg-gray-50">{t('export.fullExport')} Visio</button>
            {splitSupported && <button onClick={() => splitUrls.forEach((url, i) => setTimeout(() => dl(url, `${splitLabels[i] || `${t('export.splitLabel')}${i + 1}`}`), i * 200))}
              disabled={splitUrls.length === 0}
              className="px-3 py-1 text-xs border border-black rounded hover:bg-gray-50 disabled:opacity-30">{t('export.splitExport')} ({splitUrls.length})</button>}
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-black text-lg leading-none">×</button>
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          {previewFailed && <p role="alert">{t('export.previewFailed')}</p>}
          {loading && <div className="text-center text-sm text-gray-400 py-8">{t('export.generating')}</div>}

          {!loading && (
            <div className="flex gap-4">
              {/* 左：全图 */}
              <div className={splitSupported ? 'flex-[2] min-w-0' : 'w-full'}>
                <p className="text-xs text-gray-500 mb-2 text-center font-medium">{t('export.fullLabel')}</p>
                {fullUrl && <img src={fullUrl} alt={t('export.fullLabel')} className="w-full border border-gray-200 rounded" />}
              </div>

              {splitSupported && <div className="w-px bg-gray-200 shrink-0" />}

              {/* 右：分图网格 */}
              {splitSupported && <div className="flex-[3] min-w-0">
                <p className="text-xs text-gray-500 mb-2 text-center font-medium">{t('export.splitLabel')} ({splitUrls.length})</p>
                <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${splitCols}, 1fr)` }}>
                  {splitUrls.map((url, i) => (
                    <div key={i}>
                      <img src={url} alt={splitLabels[i]} className="w-full border border-gray-200 rounded" />
                      <p className="text-[10px] text-gray-400 mt-0.5 text-center">{splitLabels[i]}</p>
                    </div>
                  ))}
                </div>
              </div>}
            </div>
          )}

          <div className="bg-blue-50 border border-blue-200 text-blue-700 text-xs px-3 py-2 rounded mt-4 text-center">
            {t('export.copyHint')}
          </div>
        </div>
      </div>
    </div>
  )
}
