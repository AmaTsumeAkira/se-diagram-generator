import type { ERState } from './erEditor'
import { chenProjection } from './erEditor'
import { relConfig } from './canvasActions'
import { prepareSqlUpdate, defaultOptions } from './sqlUpdate'
import { sqlDictionary } from './sqlDocx'
import { packageWord, run, wordImageFill, wordTables, type DocumentOptions, type WordColumn } from './wordThreeLine'
import { runErWorker } from './browserErLayout'
import { canArrangeChen } from './erPlacement'
import { compactChenLayout } from './erCompactLayout'
import { loadLocalRoles } from './loadLocalRoles'
import { erScene } from './erScene'
import { erOfficeSvg } from './erSvg'
import { svgToPng } from './browserPng'

export type ReportSettings = { chapter: number; font: DocumentOptions['font']; margin: number }
interface Request {
  sql: string
  en: boolean
  current: ERState
  settings: ReportSettings
  signal: AbortSignal
  model: boolean
  fold: boolean
  progress: (value: string) => void
}

function heading(text: string, level: number, page = false) {
  return `<w:p><w:pPr><w:pStyle w:val="Heading${level}"/>${page ? '<w:pageBreakBefore/>' : ''}</w:pPr>${run(text)}</w:p>`
}
function scaleCols(columns: WordColumn[], width: number) {
  const total = columns.reduce((s, c) => s + c.width, 0)
  let used = 0
  return columns.map((c, i) => {
    const w = i === columns.length - 1 ? width - used : Math.round((c.width * width) / total)
    used += w
    return { ...c, width: w }
  })
}
function picture(id: number, w: number, h: number, caption: string, number: string) {
  const size = `cx="${w}" cy="${h}"`
  return `<w:p><w:pPr><w:keepNext/><w:jc w:val="center"/></w:pPr><w:r><w:drawing>
<wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent ${size}/><wp:docPr id="${id}" name="Figure ${id}"/>
<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>
<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
<pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="figure${id}.svg"/><pic:cNvPicPr/></pic:nvPicPr>
${wordImageFill(id)}
<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ${size}/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>
</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>
<w:p><w:pPr><w:pStyle w:val="Caption"/><w:keepNext w:val="0"/><w:spacing w:before="60" w:after="180"/></w:pPr>${run(number)}<w:fldSimple w:instr="SEQ Figure">${run(String(id))}</w:fldSimple>${run('　' + caption)}</w:p>`
}

/** Physical rows always come from DDL. Inferred links enter the logical
 * model only after a matching confirmation on the current drawing. */
export async function databaseDocx({ sql, en, current, settings, signal, model, fold, progress }: Request) {
  const { input, data, columns, prefix, warnings, tableCount, columnCount } = sqlDictionary(sql, en ? 'en' : 'zh')
  const chapter = Math.min(99, Math.max(1, Math.trunc(settings.chapter) || 4))
  const margin = Math.round((Math.min(35, Math.max(12, settings.margin || 22)) * 1440) / 25.4)
  const width = 11906 - margin * 2
  const images: DocumentOptions['images'] = []
  const predictor = model ? await loadLocalRoles(signal) : undefined
  signal.throwIfAborted()
  const old = {
    entities: current.entities.filter(e => e.sqlOrigin),
    relationships: current.relationships.filter(r => r.sqlOrigin),
  }
  const source = { input, current: old, mode: 'chen' as const, predictor }
  const { next: state } = prepareSqlUpdate(source, { ...defaultOptions, manual: false, positions: false })
  const conceptual = fold ? chenProjection(state) : state
  let config = relConfig(conceptual)
  const compact = compactChenLayout(config)
  if (compact) config = compact
  else if (canArrangeChen(config) && conceptual.relationships.length && conceptual.entities.length <= 120) {
    const result = await runErWorker(config, model, signal)
    if (result.config) config = result.config
    if (result.error) warnings.push(en ? 'Used a fallback layout for the overview.' : '总图已使用备用布局。')
  }
  signal.throwIfAborted()
  const name = chapter + '.'
  let body =
    heading(en ? 'Chapter ' + chapter + '  Database Design' : '第' + chapter + '章　数据库设计', 1) +
    heading(name + '1　' + (en ? 'Conceptual design' : '数据库概念结构设计'), 2) +
    heading(name + '1.1　' + (en ? 'Overall ER diagram' : '总体 ER 图'), 3)
  const add = async (scene: ReturnType<typeof erScene>, title: string) => {
    signal.throwIfAborted()
    const id = images.length + 1
    progress(id + ' / ' + (tableCount + 1))
    const scale = Math.min(
      (width * 635) / scene.w,
      ((16838 - 2 * margin - 2850) * 635) / scene.h,
      id === 1 ? 23000 : 13400
    )
    const svg = erOfficeSvg(scene)
    // Word uses 914400 EMUs per inch. Size the fallback for 300 dpi at
    // the actual printed size and bound the canvas for large schemas.
    const fallbackScale = Math.min(scale * 300 / 914400, 3200 / Math.max(scene.w, scene.h))
    const { url } = await svgToPng(svg, signal, fallbackScale)
    images.push({ svg, pngBase64: url.slice(url.indexOf(',') + 1) })
    body += picture(
      id,
      Math.round(scene.w * scale),
      Math.round(scene.h * scale),
      title,
      (en ? 'Figure ' : '图 ') + chapter + '-'
    )
  }
  await add(erScene(config, 'chen'), en ? 'Overall ER diagram' : '总体 ER 图')
  body += heading(name + '1.2　' + (en ? 'Entity attributes' : '实体属性图'), 3, true)
  for (const e of state.entities) {
    const single = relConfig({ entities: [e], relationships: [] })
    await add(erScene(single, 'attribute'), e.label + (en ? ' — attributes' : '实体属性图'))
  }
  const byId = new Map(state.entities.map(e => [e.id, e.sqlOrigin?.table ?? e.label]))
  const rows = state.relationships.map(r => [
    byId.get(r.source)!,
    r.label,
    byId.get(r.target)!,
    r.sourceCard + ' ∶ ' + r.targetCard,
    r.sqlOrigin?.columns?.join(', ') || '—',
    r.sqlOrigin?.accepted ? (en ? 'Confirmed' : '已确认推断') : en ? 'Foreign key' : '外键',
  ])
  const headings = en
    ? ['From', 'Relationship', 'To', 'Ratio', 'Column', 'Source']
    : ['主表', '联系', '从表', '基数', '关联字段', '依据']
  body += heading(name + '2　' + (en ? 'Logical design' : '数据库逻辑结构设计'), 2, true)
  const table = prefix + ' ' + chapter + '-'
  if (rows.length)
    body += wordTables(
      scaleCols(
        headings.map((title, i) => ({ title, width: [21, 13, 21, 10, 21, 14][i], centered: i === 3 })),
        width
      ),
      [{ title: en ? 'Relationships' : '数据表关系列表', rows }],
      table
    )
  else
    body +=
      '<w:p>' + run(en ? 'No declared or confirmed relationships.' : '未发现已声明或已确认的表间关系。') + '</w:p>'
  body +=
    heading(name + '3　' + (en ? 'Physical design' : '数据库物理结构设计'), 2, true) +
    wordTables(scaleCols(columns, width), data, table, rows.length ? 2 : 1)
  progress(en ? 'Packaging' : '正在打包')
  signal.throwIfAborted()
  const bytes = await packageWord(body, { font: settings.font, margin, images })
  return { bytes, filename: en ? 'Database design.docx' : '数据库设计.docx', tableCount, columnCount, warnings }
}
