import { safeFilename } from '../utils/fileDownload'
import JSZip from 'jszip'
import { buildDrawio, buildSvg, buildVisio } from '../utils/exportDiagram'
import { compactChenLayout } from '../utils/erCompactLayout'
import { needsErLayout } from '../utils/erPlacement'
import { runErWorker } from '../utils/browserErLayout'
import { chenProjection, configToERState, erToJson } from '../utils/erEditor'
import { parseDiagram } from '../utils/configSerialize'
import { svgToPng } from '../utils/browserPng'
import type { Drawing } from './documents'

export const formats = ['png', 'svg', 'drawio', 'vsdx'] as const
export type Format = typeof formats[number]
interface Options {
  entries: { drawing: Drawing; sql?: string }[]
  name: string
  mergeMn: boolean
  useModel: boolean
  formats: Format[]
  scale: number
  font: string
  first: number
  originalSql: boolean
  word: boolean
  project?: string
  en: boolean
}
async function forExport(item: Drawing, options: Options, signal: AbortSignal) {
  const notation = item.notation ?? 'chen' as const
  let config = item.config
  let fallback = false
  if (item.type === 'er' && notation === 'chen') {
    const state = configToERState(config)
    const projected = options.mergeMn ? chenProjection(state) : state
    if (state !== projected) config = parseDiagram(erToJson(projected))
    const compact = compactChenLayout(config)
    if (compact) config = compact
    else if (needsErLayout(config.nodes)) {
      const layout = await runErWorker(config, options.useModel, signal)
      signal.throwIfAborted()
      fallback = !!layout.error
      config = layout.config ?? config
    }
  }
  if (options.font) {
    const nodes = config.nodes.map(n => ({ ...n, data: { ...n.data, fontFamily: options.font } }))
    config = { ...config, nodes }
  }
  return { config, notation, fallback }
}

/** Small jobs run sequentially so only one raster canvas and layout worker are needed. */
export async function bundle(options: Options, signal: AbortSignal, progress: (name: string) => void) {
  const zip = new JSZip()
  const errors: string[] = []
  const warnings: string[] = []
  const { en, entries } = options
  const prefix = safeFilename(options.name)
  for (const [index, { drawing, sql }] of entries.entries()) {
    signal.throwIfAborted()
    const basename = String(options.first + index).padStart(2, '0') + '-' + safeFilename(drawing.name)
    progress(basename)
    try {
      const { config, notation, fallback } = await forExport(drawing, options, signal)
      if (fallback) warnings.push(basename + (en ? ' · Fallback layout' : ' · 已用备用布局'))
      let svg = ''
      for (const format of options.formats) {
        signal.throwIfAborted()
        const path = format + '/' + basename + '.' + format
        try {
          if (format === 'drawio') {
            const xml = buildDrawio(drawing.type, config.nodes, config.edges, notation)
            if (!xml) throw Error()
            zip.file(path, xml)
          } else if (format === 'vsdx') {
            const { blob } = await buildVisio(drawing.type, config.nodes, config.edges, notation)
            zip.file(path, await blob.arrayBuffer())
          } else {
            svg ||= buildSvg(drawing.type, config.nodes, config.edges, notation)
            if (!svg) throw Error()
            if (format === 'svg') zip.file(path, svg)
            else {
              const { url, scale } = await svgToPng(svg, signal, options.scale)
              zip.file(path, url.slice(url.indexOf(',') + 1), { base64: true })
              if (scale < options.scale) warnings.push(basename + ' · PNG ' + scale.toFixed(2) + '×')
            }
          }
        } catch { signal.throwIfAborted(); errors.push(path) }
      }
    } catch { signal.throwIfAborted(); errors.push(basename) }
    if (sql && options.originalSql) zip.file('sql/' + basename + '.sql', sql)
    if (sql && options.word) {
      const path = 'word/' + basename + '.docx'
      try {
        const { buildSqlDocx } = await import('../utils/sqlDocx')
        const document = await buildSqlDocx(sql, en ? 'en' : 'zh')
        zip.file(path, document.bytes)
        warnings.push(...document.warnings.map(text => basename + ' · ' + text))
      } catch { errors.push(path) }
    }
    await new Promise(resolve => window.setTimeout(resolve, 0))
  }
  signal.throwIfAborted()
  if (options.project) zip.file(prefix + '.json', options.project)
  if (errors.length || warnings.length) zip.file('notes.txt', [
    ...errors.map(path => (en ? 'Failed to export ' : '未成功导出 ') + path), ...warnings,
  ].join('\n'))
  progress(en ? 'Creating ZIP…' : '正在打包…')
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: {level: 3} })
  signal.throwIfAborted()
  return { name: prefix + '.zip', blob, errors, warnings }
}
