import type { Edge, Node } from '@xyflow/react'
import type { DiagramNodeData, DiagramType } from '../types/diagram'
import { parseConfigPatch } from './configSerialize'

/** Use the same validation and normalization as imported files and restored sessions. */
export function parseEditorDiagram(type: DiagramType, json: string) {
  const candidate = parseConfigPatch(JSON.stringify({ [type]: JSON.parse(json) }))?.[type]
  if (!candidate) throw new Error('Invalid diagram')
  return candidate
}

export function parseQuickFormat(text: string, type: DiagramType) {
  const lines = text.trim().split('\n').filter(l => l.trim()).map((l) => l.trim().split(/\s+/))
  if (lines.length === 0) return null

  if (type === 'structure') {
    const rootLabel = lines[0][0] || '系统'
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
