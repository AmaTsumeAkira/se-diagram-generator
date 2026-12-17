import { uid } from './uid'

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
export function splitMermaidEdgeLine(line: string): { parts: string[]; guards: (string | undefined)[] } | null {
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
    parts.push(line.slice(start, i).trim())
    guards.push((match[1] ?? match[2])?.trim())
    start = arrow.lastIndex
    i = start - 1
  }
  if (!parts.length) return null
  parts.push(line.slice(start).trim())
  return { parts, guards }
}

export function mermaidLines(code: string) {
  // Rich text copied from chat can encode indentation and Markdown hard breaks.
  return code.split(/\r?\n/).map(line => line
    .replace(/^(?:\s|&#(?:x0*20|0*32|x0*a0|0*160);|&nbsp;)+/i, '')
    .trimEnd().replace(/\\$/, '').trimEnd().replace(/;$/, '')).filter(Boolean)
}

export function parseMermaidActivity(code: string): ActivityState | null {
  const lines = mermaidLines(code)
  if (lines.length === 0) return null

  let startIdx = lines.findIndex((l) => /^(flowchart|graph)\s+(TD|TB|BT|LR|RL)/i.test(l))
  if (startIdx === -1) return null
  startIdx += 1

  const nodes: ActivityState['nodes'] = []
  const edges: ActivityState['edges'] = []
  const byName = new Map<string, ActivityState['nodes'][number]>()
  const parseNodeRef = (ref: string) => {
    const match = ref.trim().match(/^(\w+)(?:\(\[(.+?)\]\)|\[(.+?)\]|\{(.+?)\}|\(\((.+?)\)\))?$/)
    if (!match) return null
    const [, name, capsule, action, decision, circle] = match
    let node = byName.get(name)
    if (!node) {
      node = { id: uid(), label: name, nodeType: 'action' }
      byName.set(name, node)
      nodes.push(node)
    }
    // A bare reference may precede the declaration. Upgrade in place to preserve edge IDs.
    const label = capsule ?? action ?? decision ?? circle
    if (label !== undefined) {
      node.label = label
      node.nodeType = capsule ? 'start' : decision ? 'decision' : 'action'
    }
    return node.id
  }

  for (let i = startIdx; i < lines.length; i++) {
    const line = lines[i]

    // 非节点关键字行
    if (/^(?:%%|end$|(?:subgraph|direction|style|classDef|class|cssClass|click|linkStyle)\s)/i.test(line)) continue

    const split = splitMermaidEdgeLine(line)
    if (!split) {
      // 只声明、不连线的节点也要保留
      parseNodeRef(line)
      continue
    }

    const { parts, guards } = split
    for (let p = 0; p < parts.length - 1; p++) {
      const srcId = parseNodeRef(parts[p])
      const tgtId = parseNodeRef(parts[p + 1])
      // A partial graph would silently replace the current diagram on import.
      if (!srcId || !tgtId) return null
      edges.push({ id: uid(), source: srcId, target: tgtId, guard: guards[p] })
    }
  }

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
