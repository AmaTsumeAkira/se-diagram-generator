import { readMermaidSource, unwrapLabel, type ReportIssue } from './mermaidSource'

export interface ActivityState {
  nodes: {
    id: string
    label: string
    nodeType: 'start' | 'end' | 'action' | 'decision' | 'fork' | 'join'
  }[]
  edges: {
    id: string
    source: string
    target: string
    guard?: string
  }[]
}

/**
 * 拆一行 Mermaid 连线：返回各节点片段与每段箭头上的 |guard|
 * 支持一行链式 `A -->|是| B --> C`，且不会把 `|HTTPS| server[服务器]` 当成节点。
 */
export function splitMermaidEdgeLine(line: string, onSpecialArrow?: () => void): { parts: string[]; guards: (string | undefined)[] } | null {
  // Match only outside node shapes. Both "-- 否 -->" and "-->|否|" can
  // occur in the same chain. Never consume a second arrow as part of a label.
  const arrow = /(?:--[ \t]+((?:(?!-->|==>|-\.->).)+?)[ \t]+--+>|--+>|==+>|-\.->|--x|-x)(?:[ \t]*\|([^|]*)\|)?/y
  const parts: string[] = []
  const guards: (string | undefined)[] = []
  let start = 0
  let depth = 0
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if ('[({'.includes(ch)) depth++
    if ('])}'.includes(ch)) depth = Math.max(0, depth - 1)
    if (depth || (ch !== '-' && ch !== '=')) continue
    arrow.lastIndex = i
    const match = arrow.exec(line)
    if (!match) continue
    if (match[0].startsWith('=') || /^-\.|^--?x/.test(match[0])) onSpecialArrow?.()
    parts.push(line.slice(start, i).trim())
    const guard = (match[1] ?? match[2])?.trim()
    guards.push(guard ? unwrapLabel(guard) : guard)
    start = arrow.lastIndex
    i = start - 1
  }
  if (!parts.length) return null
  parts.push(line.slice(start).trim())
  return { parts, guards }
}

export { mermaidLines } from './mermaidSource'

/** Both graph-based importers must treat malformed links and subgraphs identically. */
export function readGraph(
  code: string,
  node: (ref: string, line: number) => string | null,
  report?: ReportIssue,
) {
  const lines = readMermaidSource(code, 'graph', report)
  if (!lines) return null
  const edges: ActivityState['edges'] = []
  let groups = 0
  for (const { text, line } of lines) {
    if (/^subgraph\s/i.test(text)) {
      groups++
      report?.(line, 'group')
      continue
    }
    if (text === 'end') {
      if (!groups) return null
      groups--
      continue
    }
    if (/^(?:direction|style|classDef|class|cssClass|click|linkStyle)\s/i.test(text)) {
      report?.(line, 'presentation')
      continue
    }
    const split = splitMermaidEdgeLine(text, () => report?.(line, 'arrow'))
    if (!split) {
      if (!node(text, line)) report?.(line, 'unsupported')
      continue
    }
    // Parse each endpoint exactly once, including shared intermediate nodes.
    let source = node(split.parts[0], line)
    if (!source) return null
    for (const [i, guard] of split.guards.entries()) {
      const target = node(split.parts[i + 1], line)
      if (!target) return null
      edges.push({ id: 'edge_' + edges.length, source, target, guard })
      source = target
    }
  }
  return groups ? null : edges
}

export function parseMermaidActivity(code: string, report?: ReportIssue): ActivityState | null {
  const nodes: ActivityState['nodes'] = []
  const byName = new Map<string, ActivityState['nodes'][number]>()
  const parseNodeRef = (ref: string, line: number) => {
    const match = ref.trim().match(/^([\p{L}\p{N}_-]+)(?:\(\[(.+?)\]\)|\[(.+?)\]|\{(.+?)\}|\(\((.+?)\)\)|\((.+?)\))?$/u)
    if (!match) return null
    const [, name, capsule, action, decision, circle, rounded] = match
    let node = byName.get(name)
    if (!node) {
      node = { id: 'node_' + nodes.length, label: name, nodeType: 'action' }
      byName.set(name, node)
      nodes.push(node)
    }
    // A bare reference may precede the declaration. Upgrade in place to preserve edge IDs.
    const label = capsule ?? action ?? decision ?? circle ?? rounded
    if (label !== undefined) {
      node.label = unwrapLabel(label)
      node.nodeType = capsule ? 'start' : decision ? 'decision' : 'action'
      if (circle || rounded) report?.(line, 'shape')
    }
    return node.id
  }

  const edges = readGraph(code, parseNodeRef, report)
  if (!edges) return null

  // Refine start/end：≥1 个 ([...]) 时首个为 start、末个为 end，
  // 中间的药丸节点一律降级为 action（原实现让中间节点都停留在 start，活动图会出现多个开始节点）
  const startEndNodes = nodes.filter((n) => n.nodeType === 'start')
  if (startEndNodes.length >= 1) {
    startEndNodes[0].nodeType = 'start'
    for (let k = 1; k < startEndNodes.length - 1; k++) startEndNodes[k].nodeType = 'action'
    if (startEndNodes.length >= 2) startEndNodes[startEndNodes.length - 1].nodeType = 'end'
  }

  // Only infer terminals at graph boundaries. A step like “开始审核” stays a process.
  const incoming = new Set(edges.map(edge => edge.target))
  const outgoing = new Set(edges.map(edge => edge.source))
  for (const node of nodes) {
    if (node.nodeType !== 'action') continue
    if (!incoming.has(node.id) && /^(开始|start)$/i.test(node.label.trim())) node.nodeType = 'start'
    if (!outgoing.has(node.id) && /^(结束|end)$/i.test(node.label.trim())) node.nodeType = 'end'
  }
  if (nodes.length === 0) return null
  return { nodes, edges }
}
