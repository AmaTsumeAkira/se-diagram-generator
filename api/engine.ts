import { compactChenLayout } from '../src/utils/erCompactLayout.ts'
import { readFileSync } from 'node:fs'
import { rolePredictor } from '../src/utils/sqlRoleModel.ts'
import { createRelationNamer } from '../src/utils/sqlNaming.ts'
import { repairChenRoutes } from '../src/utils/erScene.ts'
import { renderAsync } from '@resvg/resvg-js'
import { fitPngScale } from '../src/utils/pngScale.ts'
import { parseConfigPatch, serializeDiagram, TAB_KEYS } from '../src/utils/configSerialize.ts'
import { buildDrawio, buildSvg, buildVisio } from '../src/utils/exportDiagram.ts'
import { needsErLayout } from '../src/utils/erPlacement.ts'
import { isMermaidType, parseMermaidInput, mermaidToJson } from '../src/utils/mermaidInput.ts'
import { inferMermaidType, type MermaidIssue } from '../src/utils/mermaidSource.ts'
import { parseQuickFile, quickFormatTypes } from '../src/utils/editorInput.ts'
import { deriveRelationships, parseSql, sqlToERConfig } from '../src/utils/sqlParser.ts'
import { applyInferredRelationships, inferRelationships } from '../src/utils/sqlInference.ts'
import type { DiagramConfig, DiagramType, ERNotation } from '../src/types/diagram.ts'
import type { LayoutResult } from './er-pool.ts'

export type { DiagramType, ERNotation }
export const DIAGRAM_TYPES = TAB_KEYS
export const ER_NOTATIONS: ERNotation[] = ['chen', 'entity', 'attribute', 'table']
export const MIME = {
  png: 'image/png', svg: 'image/svg+xml', drawio: 'application/xml',
  vsdx: 'application/vnd.ms-visio.drawing', json: 'application/json',
}
export interface DiagramSpec {
  type: DiagramType
  nodes: { id: string; type: string; label?: string; [key: string]: unknown }[]
  edges: { id?: string; source: string; target: string; label?: string; data?: Record<string, unknown> }[]
}

export class InputError extends Error {}

const predictRole = (() => {
  try {
    return rolePredictor(JSON.parse(readFileSync(new URL('../src/models/roles.json', import.meta.url), 'utf8')))
  } catch { return undefined }
})()

function parseDdl(sql: unknown) {
  if (typeof sql !== 'string') throw new InputError('需要 sql 字符串')
  const parsed = parseSql(sql)
  if (!parsed.tables.length || parsed.errors.length) throw new InputError(parsed.errors.join('；') || '未识别到 CREATE TABLE')
  if (parsed.tables.length > 500) throw new InputError('最多支持 500 张表')
  return parsed
}

/** Read-only preview. The client chooses which proposed links, if any, to render. */
export function inspectSql(input: unknown) {
  if (!input || typeof input !== 'object' || !('sql' in input)) throw new InputError('需要 sql 字符串')
  const parsed = parseDdl(input.sql)
  return {
    tables: parsed.tables.map(t => t.name),
    relationships: deriveRelationships(parsed.tables, createRelationNamer(parsed.tables, predictRole)),
    suggestions: inferRelationships(parsed, predictRole),
    warnings: parsed.warnings,
  }
}

export async function renderSqlDocx(input: unknown) {
  if (!input || typeof input !== 'object' || !('sql' in input) || typeof input.sql !== 'string')
    throw new InputError('需要 sql 字符串')
  const language = 'language' in input ? input.language : 'zh'
  if (language !== 'zh' && language !== 'en') throw new InputError('language 只支持 zh 或 en')

  const { buildSqlDocx, DOCX_MIME, SqlDocxInputError } = await import('../src/utils/sqlDocx.ts')
  try {
    const { bytes, filename, warnings } = await buildSqlDocx(input.sql, language)
    return { data: bytes, filename, mime: DOCX_MIME, warnings }
  } catch (error) {
    if (error instanceof SqlDocxInputError) throw new InputError(error.message)
    throw error
  }
}

function parseInput(body: Record<string, unknown>) {
  const { mermaid, quick, sql, nodes, edges, acceptedRelationships } = body
  const type = body.type ?? (sql !== undefined ? 'er' : typeof mermaid === 'string' ? inferMermaidType(mermaid) : null)
  if (!DIAGRAM_TYPES.some(key => key === type)) throw new InputError('未知图类型，请查看 /api/v1/catalog')
  const key = type as DiagramType
  if ([mermaid !== undefined, quick !== undefined, sql !== undefined, nodes !== undefined || edges !== undefined].filter(Boolean).length !== 1)
    throw new InputError('请提供一种输入：nodes + edges、quick、mermaid 或 sql')
  if (acceptedRelationships !== undefined && sql === undefined) throw new InputError('acceptedRelationships 仅支持 SQL 输入')
  let warnings: string[] = []
  let issues: MermaidIssue[] = []
  let diagram: { nodes: unknown; edges: unknown } = { nodes, edges }
  if (mermaid !== undefined) {
    if (typeof mermaid !== 'string' || !isMermaidType(key))
      throw new InputError('Mermaid 支持 flowchart、activity、sequence、class 和 deployment')
    const result = parseMermaidInput(key, mermaid)
    if (!result) throw new InputError('无法解析 Mermaid，请检查图类型、节点、连线和区块闭合')
    warnings = result.warnings
    issues = result.issues
    diagram = JSON.parse(mermaidToJson(key, result.state))
  }
  if (quick !== undefined) {
    if (typeof quick !== 'string' || !quickFormatTypes.includes(key))
      throw new InputError('快速文本支持 usecase、structure 和 entity')
    const result = parseQuickFile(quick, key)
    const config = result?.configs[key]
    if (!result || !config) throw new InputError('无法读取快速文本，请检查图类型、分节名称和双引号')
    warnings = result.warnings
    const others = Object.keys(result.configs).filter(type => type !== key)
    if (others.length) warnings.push('本次仅生成 ' + key + '，未导出 ' + others.join('、'))
    diagram = serializeDiagram(config)
  }
  if (sql !== undefined) {
    if (key !== 'er') throw new InputError('SQL 仅支持 er')
    let parsed = parseDdl(sql)
    if (acceptedRelationships !== undefined) {
      if (!Array.isArray(acceptedRelationships) || acceptedRelationships.some(id => typeof id !== 'string'))
        throw new InputError('acceptedRelationships 必须为候选关系 ID 数组')
      const valid = new Set(inferRelationships(parsed, predictRole).map(item => item.id))
      if (acceptedRelationships.some(id => !valid.has(id))) throw new InputError('候选关系已失效，请重新检查 SQL')
      parsed = applyInferredRelationships(parsed, [...new Set<string>(acceptedRelationships)], predictRole)
    }
    warnings = parsed.warnings
    diagram = sqlToERConfig(parsed, { mergeManyToMany: false, predictRole })
  }
  if (!Array.isArray(diagram.nodes) || !diagram.nodes.length || diagram.nodes.length > 500 ||
      !Array.isArray(diagram.edges) || diagram.edges.length > 1000)
    throw new InputError('需要 1–500 个节点和 0–1000 条连线')
  const config = parseConfigPatch(JSON.stringify({ [key]: diagram }))?.[key]
  if (!config) throw new InputError('图数据无效，请检查节点类型、重复 ID 和连线端点')
  return { type: key, config, warnings, issues }
}

/** Read-only preview using the same validation and editor serialization as render(). */
export function inspectMermaid(input: unknown) {
  if (!input || typeof input !== 'object' || !('mermaid' in input) || typeof input.mermaid !== 'string')
    throw new InputError('需要 mermaid 字符串')
  const { type, config, warnings, issues } = parseInput(input)
  return { type, config: { [type]: serializeDiagram(config) }, warnings, issues }
}

async function localLayout({ nodes, edges }: DiagramConfig): Promise<LayoutResult> {
  const { layoutErWithElk } = await import('../src/utils/erElkLayout.ts')
  return layoutErWithElk(nodes, edges)
}

export async function render(input: unknown, layout = localLayout) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new InputError('请求体必须为 JSON 对象')
  const body = input as Record<string, unknown>
  const format = body.format ?? 'png'
  const scale = body.scale ?? 2
  const notation = (body.notation ?? 'chen') as ERNotation
  if (typeof format !== 'string' || !Object.hasOwn(MIME, format)) throw new InputError('format 支持 png、svg、drawio、vsdx、json')
  if (!ER_NOTATIONS.includes(notation)) throw new InputError('notation 支持 chen、entity、attribute、table')
  if (typeof scale !== 'number' || !Number.isFinite(scale) || scale < 0.5 || scale > 4) throw new InputError('scale 范围为 0.5 到 4')
  if (body.layout !== undefined && (format !== 'json' || typeof body.layout !== 'boolean'))
    throw new InputError('layout 仅支持 JSON 输出，值须为布尔型')
  const { type, config, warnings } = parseInput(body)
  let { nodes, edges } = config
  if (body.layout !== false && type === 'er' && notation === 'chen') {
    const placed: LayoutResult = compactChenLayout(config) ?? (needsErLayout(nodes) ? await layout(config) : config)
    if (placed.layoutWarning) warnings.push(placed.layoutWarning)
    const result = format === 'json' ? repairChenRoutes(placed) : placed
    nodes = result.nodes
    edges = result.edges
  }
  let data: Buffer
  let pngScale: number | undefined
  if (format === 'json') {
    data = Buffer.from(JSON.stringify({ [type]: serializeDiagram({ nodes, edges }) }, null, 2))
  } else if (format === 'vsdx') {
    const { blob } = await buildVisio(type, nodes, edges, notation)
    data = Buffer.from(await blob.arrayBuffer())
  } else if (format === 'drawio') {
    data = Buffer.from(buildDrawio(type, nodes, edges, notation))
  } else {
    const svg = buildSvg(type, nodes, edges, notation)
    if (!svg || svg.includes('="NaN"')) throw new InputError('没有可绘制的图形，请检查节点和关系')
    if (format === 'svg') data = Buffer.from(svg)
    else {
      const [, w, h] = svg.match(/^<svg\b[^>]*width="([^"]+)" height="([^"]+)"/) ?? []
      pngScale = fitPngScale(Number(w), Number(h), scale)
      if (!pngScale || Math.min(Number(w), Number(h)) * pngScale < 1)
        throw new InputError('PNG 尺寸无效或宽高比过大，请使用 SVG')
      if (pngScale < scale) warnings.push(`PNG 超出像素限制，缩放倍率已自动调整至 ${Number(pngScale.toPrecision(4))} 倍`)
      const image = await renderAsync(svg, {
        background: 'white', fitTo: { mode: 'zoom', value: pngScale },
        // Avoid re-indexing the entire macOS font library for each request.
        font: process.platform === 'darwin' ? {
          loadSystemFonts: false,
          fontFiles: ['/System/Library/Fonts/STHeiti Light.ttc', '/System/Library/Fonts/STHeiti Medium.ttc',
            '/System/Library/Fonts/Supplemental/Songti.ttc', '/System/Library/Fonts/Supplemental/Arial.ttf'],
          defaultFontFamily: 'Songti SC', sansSerifFamily: 'Heiti SC',
        } : {},
      })
      data = image.asPng()
    }
  }
  return { data, warnings, pngScale, mime: MIME[format as keyof typeof MIME], filename: `${type}.${format}` }
}

export async function renderSvg(spec: DiagramSpec, notation: ERNotation = 'chen') {
  return (await render({ ...spec, notation, format: 'svg' })).data.toString()
}

export async function renderVsdx(spec: DiagramSpec, notation: ERNotation = 'chen') {
  return { buffer: (await render({ ...spec, notation, format: 'vsdx' })).data }
}
