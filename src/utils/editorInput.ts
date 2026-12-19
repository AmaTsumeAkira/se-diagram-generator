import type { Edge, Node } from '@xyflow/react'
import type { ConfigMap, DiagramConfig, DiagramNodeData, DiagramType } from '../types/diagram'
import { parseConfigPatch } from './configSerialize'

/** Use the same validation and normalization as imported files and restored sessions. */
export function parseEditorDiagram(type: DiagramType, json: string) {
  const candidate = parseConfigPatch(JSON.stringify({ [type]: JSON.parse(json) }))?.[type]
  if (!candidate) throw new Error('Invalid diagram')
  return candidate
}

/**
 * One record per line. Plain labels keep the original whitespace-separated format.
 * A quoted value uses JSON string escapes so labels with spaces, quotes or newlines
 * round-trip. Reject the whole paste if any quoted token is malformed.
 */
export function parseQuickLines(text: string): string[][] | null {
  const rows: string[][] = []
  const token = /"(?:[^"\\]|\\.)*"|[^\s"]+/y
  for (const line of text.split(/\r\n?|\n/)) {
    const row: string[] = []
    for (let i = 0; i < line.length;) {
      if (/\s/.test(line[i])) { i++; continue }
      token.lastIndex = i
      const match = token.exec(line)
      if (!match || (token.lastIndex < line.length && !/\s/.test(line[token.lastIndex]))) return null
      const value = match[0]
      try { row.push(value.startsWith('"') ? JSON.parse(value) : value) }
      catch { return null }
      i = token.lastIndex
    }
    if (row.length) rows.push(row)
  }
  return rows.length ? rows : null
}

function quoteLabel(label: string): string {
  // A copied row can later be imported as a standalone .txt file. Protect
  // labels that would otherwise trigger JSON, SQL or Mermaid auto-detection.
  const reserved = /^(?:[#[{]|(?:create|graph|flowchart|classDiagram|sequenceDiagram)\b)/i.test(label)
  if (label && !reserved && !/[\s"\\]/.test(label)) return label
  return JSON.stringify(label).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')
}

type QuickType = 'usecase' | 'structure' | 'entity'

/** Never offer a partial tree or silently drop unlinked entities. JSON is lossless. */
export function quickExport(config: DiagramConfig | undefined, type: QuickType, language = 'zh'): { text: string; warning?: string } {
  if (!config?.nodes.length) return { text: '' }
  const en = language.startsWith('en')
  const { nodes, edges } = config
  const byId = new Map(nodes.map(node => [node.id, node]))
  const children = new Map<string, string[]>()
  const parent = new Set<string>()
  const unsupported = { text: '', warning: type === 'structure'
    ? en ? 'Quick format requires a single tree of up to three levels.' : '快速格式仅支持单根、最多三层的树。'
    : en ? 'Quick format requires each item to have exactly one owner.' : '快速格式仅支持每个子项都关联到唯一主项的图。' }
  for (const edge of edges) {
    if (parent.has(edge.target) || !byId.has(edge.source) || !byId.has(edge.target)) return unsupported
    parent.add(edge.target)
    const list = children.get(edge.source) ?? []
    list.push(edge.target)
    children.set(edge.source, list)
  }
  const roots = nodes.filter(node => !parent.has(node.id))
  const lines: string[] = []
  const label = (id: string) => quoteLabel(byId.get(id)!.data.label)
  let rowIds: string[]
  if (type === 'structure') {
    if (roots.length !== 1) return unsupported
    const root = roots[0].id
    lines.push(label(root))
    rowIds = children.get(root) ?? []
  } else {
    const owner = type === 'usecase' ? 'actor' : 'rectangle'
    if (nodes.some(n => n.type === owner ? parent.has(n.id) : !parent.has(n.id))) return unsupported
    rowIds = roots.map(n => n.id)
  }
  let count = lines.length
  for (const id of rowIds) {
    const row = [id, ...(children.get(id) ?? [])]
    lines.push(row.map(label).join(' '))
    count += row.length
  }
  if (count !== nodes.length) return unsupported
  return { text: lines.join('\n') }
}

export function parseQuickFormat(text: string, type: DiagramType) {
  if (!quickFormatTypes.includes(type)) return null
  const lines = parseQuickLines(text)
  if (!lines) return null

  if (type === 'structure') {
    const rootLabel = lines[0].join(' ')
    const nodes: Node<DiagramNodeData>[] = [{ id: 'root', type: 'rectangle', data: { label: rootLabel }, position: { x: 0, y: 0 } }]
    const edges: Edge[] = []
    lines.slice(1).forEach((words, mi) => {
      if (words.length < 1) return
      const modId = `m${mi}`; const modLabel = words[0]
      nodes.push({ id: modId, type: 'rectangle', data: { label: modLabel }, position: { x: 0, y: 0 } })
      edges.push({ id: `e_root_${modId}`, source: 'root', target: modId })
      words.slice(1).forEach((w, fi) => {
        const fId = `${modId}_f${fi}`
        nodes.push({ id: fId, type: 'rectangle', data: { label: w, vertical: true }, position: { x: 0, y: 0 } })
        edges.push({ id: `e_${modId}_${fId}`, source: modId, target: fId })
      })
    })
    return { nodes, edges }
  }

  const sourceType = type === 'usecase' ? 'actor' : 'rectangle'
  const targetType = type === 'usecase' ? 'usecase' : 'ellipse'
  const nodes: Node<DiagramNodeData>[] = []; const edges: Edge[] = []
  lines.forEach((words, ai) => {
    if (words.length < 1) return
    const srcId = `s${ai}`; const srcLabel = words[0]
    nodes.push({ id: srcId, type: sourceType, data: { label: srcLabel }, position: { x: 0, y: 0 } })
    words.slice(1).forEach((w, ti) => {
      const tId = `${srcId}_t${ti}`
      nodes.push({ id: tId, type: targetType, data: { label: w, rx: type === 'usecase' ? 60 : 45, ry: type === 'usecase' ? 15 : 18 }, position: { x: 0, y: 0 } })
      edges.push({ id: `e_${srcId}_${ti}`, source: srcId, target: tId })
    })
  })
  return { nodes, edges }
}

export const mdSectionMap: Record<string, DiagramType> = {
  '用例图': 'usecase', 'Use Case': 'usecase',
  '功能结构图': 'structure', 'Structure': 'structure',
  '实体属性图': 'entity', 'Entity': 'entity', 'E-R Diagram': 'entity',
  '总体ER图': 'er', 'ER Diagram': 'er',
  '时序图': 'sequence', 'Sequence': 'sequence',
  '类图': 'class', 'Class': 'class', 'Class Diagram': 'class',
  '活动图': 'activity', 'Activity': 'activity',
  '部署图': 'deployment', 'Deployment': 'deployment',
}
// 纯文本快速导入只支持这三种图（其余图的节点语义无法用「空格分隔的层级文本」表达）
export const quickFormatTypes: DiagramType[] = ['usecase', 'structure', 'entity']

/** Unknown Markdown sections are visible in the confirmation dialog; never overwrite a section twice. */
export function parseQuickFile(text: string, active: DiagramType, language = 'zh') {
  const en = language.startsWith('en')
  const configs: Partial<ConfigMap> = {}
  const warnings: string[] = []
  const content = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  if (!/^#[ \t]/m.test(content)) {
    const config = parseQuickFormat(content, active)
    if (!config) return null
    configs[active] = config
  } else {
    for (const section of content.split(/(?=^#[ \t])/m)) {
      if (!section.trim()) continue
      const [heading, ...body] = section.split('\n')
      const title = heading.replace(/^#[ \t]+/, '').trim()
      const type = Object.hasOwn(mdSectionMap, title) ? mdSectionMap[title] : undefined
      if (!heading.startsWith('#') || !type || !quickFormatTypes.includes(type) || !body.join('').trim()) {
        const name = title.slice(0, 70)
        warnings.push(en ? 'Skipped empty or unsupported section “' + name + '”.' : '已跳过空白或不支持的内容“' + name + '”。')
        continue
      }
      if (configs[type]) return null
      const config = parseQuickFormat(body.join('\n'), type)
      if (!config) return null
      configs[type] = config
    }
  }
  return Object.keys(configs).length ? { configs, warnings } : null
}
