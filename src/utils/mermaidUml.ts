import type { Edge } from '@xyflow/react'
import { uid } from './uid'
import { mermaidLines, splitMermaidEdgeLine } from './mermaidActivity'

export interface SequenceState {
  participants: {
    id: string
    label: string
    participantType: 'actor' | 'system' | 'database'
  }[]
  messages: {
    id: string
    source: string
    target: string
    label: string
    messageType: 'sync' | 'async' | 'return'
  }[]
  /**
   * participant 之外的节点（典型是 Mermaid 的 activation 激活条），由 App 注入。
   * 编辑器不认识这些节点，但应用时必须原样补回，否则会被吞掉。
   */
  extraNodes?: { id: string; type: string; data: Record<string, unknown> }[]
  /** 与 extraNodes 相关、或两端不全是 participant 的边，同样原样补回 */
  extraEdges?: Edge[]
}

export interface DeploymentState {
  nodes: {
    id: string
    label: string
    nodeType: 'server' | 'database' | 'component' | 'artifact' | 'node' | 'mobile' | 'browser'
    technology?: string
  }[]
  edges: {
    id: string
    source: string
    target: string
    label?: string
  }[]
}

// ====== Mermaid Parser ======

// Name pattern: supports Chinese, Japanese, Korean + ASCII word chars
const NAME_RE = '[\\u4e00-\\u9fff\\u3040-\\u309f\\u30a0-\\u30ff\\uac00-\\ud7af\\w]+'

export function parseMermaidSequence(code: string): SequenceState | null {
  const lines = mermaidLines(code)
  if (lines.length === 0) return null

  // Find sequenceDiagram block
  let startIdx = lines.findIndex((l) => l.startsWith('sequenceDiagram'))
  if (startIdx === -1) {
    startIdx = 0
  } else {
    startIdx += 1
  }

  const participants: { id: string; label: string; participantType: 'actor' | 'system' | 'database' }[] = []
  const messages: { id: string; source: string; target: string; label: string; messageType: 'sync' | 'async' | 'return' }[] = []
  const nameToId = new Map<string, string>()

  const getOrCreateParticipant = (name: string): string => {
    if (nameToId.has(name)) return nameToId.get(name)!
    const id = uid()
    nameToId.set(name, id)
    participants.push({ id, label: name, participantType: 'system' })
    return id
  }

  for (let i = startIdx; i < lines.length; i++) {
    const line = lines[i]

    // Skip block keywords (with optional labels like "alt 验证成功")
    if (/^(loop|alt|opt|par|else|end|break|critical|rect|box)\b/.test(line)) continue

    // participant / actor declaration: "participant 客户端" or "participant Alice as A"
    const partRe = new RegExp(`^(participant|actor)\\s+(${NAME_RE})(?:\\s+as\\s+(.+))?$`)
    const partMatch = line.match(partRe)
    if (partMatch) {
      const name = partMatch[2]
      const alias = partMatch[3]?.trim() || name
      const id = getOrCreateParticipant(name)
      const participant = participants.find(item => item.id === id)!
      participant.label = alias
      participant.participantType = partMatch[1] === 'actor' ? 'actor' : 'system'
      continue
    }

    // Note line: skip
    if (/^Note\b/i.test(line)) continue

    // autonumber: skip
    if (/^autonumber\b/i.test(line)) continue

    // activate/deactivate: skip
    if (/^(activate|deactivate)\b/i.test(line)) continue

    // Message line: "客户端->>服务器: 发送登录请求" / "数据库-->>服务器: 返回数据" / "A-)B: 异步"
    // 箭头取最长优先，避免 --> 被 -> 抢先匹配
    const msgRe = new RegExp(`^(${NAME_RE})\\s*(--?>>|-->|->>|->|--\\)|-\\)|--x|-x)\\s*[+-]?\\s*(${NAME_RE})\\s*:\\s*(.+)$`)
    const msgMatch = line.match(msgRe)
    if (msgMatch) {
      const src = msgMatch[1]
      const arrow = msgMatch[2]
      const tgt = msgMatch[3]
      const label = msgMatch[4].trim()

      let messageType: 'sync' | 'async' | 'return' = 'sync'
      if (arrow.includes(')')) messageType = 'async'
      else if (arrow.startsWith('--')) messageType = 'return'

      const srcId = getOrCreateParticipant(src)
      const tgtId = getOrCreateParticipant(tgt)
      messages.push({ id: uid(), source: srcId, target: tgtId, label, messageType })
    }
  }

  if (participants.length === 0) return null
  return { participants, messages }
}

export function parseMermaidClass(code: string): {
  classes: { id: string; label: string; attributes: string[]; methods: string[]; isAbstract?: boolean; stereotype?: string; type?: 'class' | 'interface' | 'enum' }[]
  relations: { id: string; source: string; target: string; relationType: string; label?: string; sourceMultiplicity?: string; targetMultiplicity?: string }[]
} | null {
  const lines = mermaidLines(code)
  if (lines.length === 0) return null

  let startIdx = lines.findIndex((l) => l.startsWith('classDiagram'))
  if (startIdx === -1) return null
  startIdx += 1

  const classes: { id: string; label: string; attributes: string[]; methods: string[]; isAbstract?: boolean; stereotype?: string; type?: 'class' | 'interface' | 'enum' }[] = []
  const relations: { id: string; source: string; target: string; relationType: string; label?: string; sourceMultiplicity?: string; targetMultiplicity?: string }[] = []
  const nameToId = new Map<string, string>()

  const getOrCreateClass = (name: string): string => {
    if (nameToId.has(name)) return nameToId.get(name)!
    const id = uid()
    nameToId.set(name, id)
    classes.push({ id, label: name, attributes: [], methods: [] })
    return id
  }

  const applyStereotype = (clsId: string, kind: string) => {
    const cls = classes.find((c) => c.id === clsId)
    if (!cls) return
    const k = kind.toLowerCase()
    if (k === 'interface') { cls.type = 'interface'; cls.stereotype = 'interface' }
    else if (k === 'abstract') { cls.isAbstract = true; cls.stereotype = 'abstract' }
    else if (k === 'enum' || k === 'enumeration') { cls.type = 'enum'; cls.stereotype = 'enum' }
  }

  let currentClassId: string | null = null

  // 关系模式：第三个元素表示是否需要交换 source/target（继承和实现的箭头指向父类或接口）
  const relationPatterns: [RegExp, string, boolean][] = [
    [/\s*<\|--\s*/, 'inheritance', true],
    [/\s*--\|>\s*/, 'inheritance', false],
    [/\s*\*--\s*/, 'composition', false],
    [/\s*--\*\s*/, 'composition', true],
    [/\s*o--\s*/, 'aggregation', false],
    [/\s*--o\s*/, 'aggregation', true],
    [/\s*<\|\.\.\s*/, 'implementation', true],
    [/\s*\.\.\|>\s*/, 'implementation', false],
    [/\s*\.\.>\s*/, 'dependency', false],
    [/\s*<\.\.\s*/, 'dependency', true],
    [/\s*-->\s*/, 'association', false],
    [/\s*<--\s*/, 'association', true],
    [/\s*--\s*/, 'association', false],
  ]

  const nameOnlyRe = new RegExp(`^(${NAME_RE})$`)

  for (let i = startIdx; i < lines.length; i++) {
    const line = lines[i]

    // "class Animal" / "class Animal {"
    const classStartMatch = line.match(new RegExp(`^class\\s+(${NAME_RE})\\s*(\\{)?\\s*$`))
    if (classStartMatch) {
      const cid = getOrCreateClass(classStartMatch[1])
      // 只有带 { 才进入成员块；`class X` 只是声明
      currentClassId = classStartMatch[2] ? cid : null
      continue
    }

    // 类块结束
    if (line === '}' || line.startsWith('}')) {
      currentClassId = null
      continue
    }

    // <<interface>> X / <<abstract>> X / 块内 <<interface>>
    const stereoLine = line.match(/^<<\s*(interface|abstract|enum|enumeration)\s*>>\s*(.*)$/i)
    if (stereoLine) {
      const target = stereoLine[2].trim()
      let cid: string | null
      if (target) {
        const t = target.match(nameOnlyRe)
        cid = t ? getOrCreateClass(t[1]) : getOrCreateClass(target)
      } else {
        cid = currentClassId
      }
      if (cid) applyStereotype(cid, stereoLine[1])
      continue
    }

    // 块内成员
    if (currentClassId) {
      const cls = classes.find((c) => c.id === currentClassId)
      if (cls) {
        // 方法：带括号（方法名允许中文）
        if (/^[+#-]?\s*[^()]+\([^)]*\)\s*.*$/.test(line)) {
          cls.methods.push(line.trim())
          continue
        }
        cls.attributes.push(line.trim())
        continue
      }
    }

    // 独立声明行（不连线）：直接登记，避免关系行里同名节点重复
    // 这些是 Mermaid 的非类声明关键字，不能当类名登记
    if (/^(direction|note|style|classDef|cssClass|click|linkStyle)\b/i.test(line)) continue
    const bare = line.match(nameOnlyRe)
    if (bare) { getOrCreateClass(bare[1]); continue }

    // "ClassName : member"（成员单独成行，Mermaid 另一种常见写法）
    const memberLine = line.match(new RegExp(`^(${NAME_RE})\\s*:\\s*(.+)$`))
    if (memberLine) {
      const cid = getOrCreateClass(memberLine[1])
      const cls = classes.find((c) => c.id === cid)
      const member = memberLine[2].trim()
      if (cls) {
        if (/\([^)]*\)/.test(member)) cls.methods.push(member)
        else cls.attributes.push(member)
      }
      continue
    }

    // 关系行：两侧都必须是类名（支持中文）
    let foundRelation = false
    for (const [pattern, relType, swap] of relationPatterns) {
      const relRe = new RegExp(String.raw`^(${NAME_RE})(?:\s+"([^"]+)")?${pattern.source}(?:"([^"]+)"\s+)?(${NAME_RE})(?:\s*:\s*(.+))?$`)
      const relMatch = line.match(relRe)
      if (relMatch) {
        const [, left, leftCount, rightCount, right, caption] = relMatch
        const [srcName, tgtName] = swap ? [right, left] : [left, right]
        const [sourceMultiplicity, targetMultiplicity] = swap ? [rightCount, leftCount] : [leftCount, rightCount]
        const relLabel = caption?.trim() || undefined
        const srcId = getOrCreateClass(srcName)
        const tgtId = getOrCreateClass(tgtName)
        relations.push({ id: uid(), source: srcId, target: tgtId, relationType: relType, label: relLabel, sourceMultiplicity, targetMultiplicity })
        foundRelation = true
        break
      }
    }
    if (foundRelation) continue
  }

  if (classes.length === 0) return null
  return { classes, relations }
}

export function parseMermaidDeployment(code: string): DeploymentState | null {
  const lines = mermaidLines(code)
  if (lines.length === 0) return null

  let startIdx = lines.findIndex((l) => /^(flowchart|graph)\s+(TD|TB|BT|LR|RL)/i.test(l))
  if (startIdx === -1) return null
  startIdx += 1

  const nodes: DeploymentState['nodes'] = []
  const edges: DeploymentState['edges'] = []
  const nameToId = new Map<string, string>()

  // Parse a node reference like "server[Web服务器]", "db[(MySQL)]"
  const parseNodeRef = (ref: string): string | null => {
    ref = ref.trim()
    if (!ref) return null

    const push = (nodeId: string, nodeType: DeploymentState['nodes'][number]['nodeType'], rawLabel: string) => {
      const id = nameToId.get(nodeId) ?? uid()
      const [label, technology] = rawLabel.split(':::', 2)
      const existing = nodes.find(node => node.id === id)
      if (existing) Object.assign(existing, { label, nodeType, technology })
      else {
        nameToId.set(nodeId, id)
        nodes.push({ id, label, nodeType, technology })
      }
      return id
    }

    // [(text)] → database node
    let m = ref.match(/^(\w+)\[\((.+?)\)\]$/)
    if (m) return push(m[1], 'database', m[2])

    // [text] → server node
    m = ref.match(/^(\w+)\[(.+?)\]$/)
    if (m) return push(m[1], 'server', m[2])

    // ((text)) → component（圆形节点）
    m = ref.match(/^(\w+)\(\((.+?)\)\)$/)
    if (m) return push(m[1], 'component', m[2])

    // (text) → node（圆角节点）
    m = ref.match(/^(\w+)\((.+?)\)$/)
    if (m) return push(m[1], 'node', m[2])

    // {text} → artifact（菱形/六边形按制品处理）
    m = ref.match(/^(\w+)\{(.+?)\}$/)
    if (m) return push(m[1], 'artifact', m[2])

    // Bare ID → server node
    m = ref.match(/^(\w+)$/)
    if (m) return nameToId.get(m[1]) ?? push(m[1], 'server', m[1])

    return null
  }

  for (let i = startIdx; i < lines.length; i++) {
    const line = lines[i]
    if (/^(subgraph|end|direction|style|classDef|class|cssClass|click|linkStyle|%%)\b/i.test(line)) continue

    const split = splitMermaidEdgeLine(line)
    if (!split) {
      // 只声明不连线的节点
      parseNodeRef(line)
      continue
    }
    const { parts, guards } = split
    for (let p = 0; p < parts.length - 1; p++) {
      const srcId = parseNodeRef(parts[p])
      const tgtId = parseNodeRef(parts[p + 1])
      if (!srcId || !tgtId) return null
      const label = guards[p]
      edges.push({ id: uid(), source: srcId, target: tgtId, ...(label ? { label } : {}) })
    }
  }

  if (nodes.length === 0) return null
  return { nodes, edges }
}
