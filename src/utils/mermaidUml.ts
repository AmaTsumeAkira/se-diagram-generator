import { readMermaidSource, unwrapLabel, type ReportIssue } from './mermaidSource'
import type { Edge } from '@xyflow/react'
import { readGraph } from './mermaidActivity'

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

export function parseMermaidSequence(code: string, report?: ReportIssue): SequenceState | null {
  const lines = readMermaidSource(code, 'sequence', report)
  if (!lines) return null

  const participants: SequenceState['participants'] = []
  const messages: SequenceState['messages'] = []
  const byName = new Map<string, SequenceState['participants'][number]>()
  const getOrCreate = (name: string) => {
    const existing = byName.get(name)
    if (existing) return existing
    const actor = { id: 'participant_' + participants.length, label: name, participantType: 'system' as const }
    byName.set(name, actor)
    participants.push(actor)
    return actor
  }

  // Frames are not native primitives in this editor. Preserve branch/loop semantics
  // visibly on each message and tell callers which lines needed this conversion.
  const frames: { kind: string; caption: string }[] = []
  const participant = /^(participant|actor)\s+([\p{L}\p{N}_-]+)(?:\s+as\s+(.+))?$/u
  const message = /^([\p{L}\p{N}_-]+?)\s*(--?>>|-->|->|--?\)|--?x)\s*([+-]?)\s*([\p{L}\p{N}_-]+)\s*:\s*(.+)$/u
  for (const { text, line } of lines) {
    const declaration = text.match(participant)
    if (declaration) {
      const [, kind, name, alias] = declaration
      const actor = getOrCreate(name)
      actor.label = unwrapLabel(alias?.trim() || name)
      actor.participantType = kind === 'actor' ? 'actor' : 'system'
      continue
    }
    const msg = text.match(message)
    if (msg) {
      const [, from, arrow, activation, to, body] = msg
      if (activation) report?.(line, 'activation')
      if (arrow.endsWith('x')) report?.(line, 'arrow')
      const messageType = arrow.includes(')') ? 'async' : arrow.startsWith('--') ? 'return' : 'sync'
      const prefix = frames.map(frame => frame.caption).join('')
      messages.push({ id: 'message_' + messages.length, source: getOrCreate(from).id, target: getOrCreate(to).id,
        label: prefix + body.trim(), messageType })
      continue
    }
    const frame = text.match(/^(loop|alt|opt|par|break|critical|rect|box)(?:\s|$)/)
    if (frame) {
      const styleOnly = frame[1] === 'rect' || frame[1] === 'box'
      frames.push({ kind: frame[1], caption: styleOnly ? '' : '[' + text + '] ' })
      report?.(line, styleOnly ? 'presentation' : 'fragment')
      continue
    }
    if (text === 'end') {
      if (!frames.pop()) return null
      continue
    }
    const branch = text.match(/^(else|and|option)(?:\s|$)/)
    if (branch) {
      const current = frames.at(-1)
      if (!current || current.kind !== (branch[1] === 'else' ? 'alt' : branch[1] === 'and' ? 'par' : 'critical')) return null
      current.caption = '[' + text + '] '
      report?.(line, 'fragment')
      continue
    }
    if (/^(?:Note|autonumber)\b/i.test(text)) report?.(line, 'note')
    else if (/^(?:activate|deactivate)\b/i.test(text)) report?.(line, 'activation')
    else report?.(line, 'unsupported')
  }

  if (!participants.length || frames.length) return null
  return { participants, messages }
}

export interface MermaidClassState {
  classes: {
    id: string
    label: string
    attributes: string[]
    methods: string[]
    isAbstract?: boolean
    stereotype?: string
    type?: 'class' | 'interface' | 'enum'
  }[]
  relations: {
    id: string
    source: string
    target: string
    relationType: string
    label?: string
    sourceMultiplicity?: string
    targetMultiplicity?: string
  }[]
}

// The domain model always points inheritance and implementation at the base
// class/interface. When reversing an arrow we must also swap its multiplicities.
const relationTypes: Record<string, [string, boolean]> = {
  '<|--': ['inheritance', true], '--|>': ['inheritance', false],
  '*--': ['composition', false], '--*': ['composition', true],
  'o--': ['aggregation', false], '--o': ['aggregation', true],
  '<|..': ['implementation', true], '..|>': ['implementation', false],
  '..>': ['dependency', false], '<..': ['dependency', true],
  '-->': ['association', false], '<--': ['association', true], '--': ['association', false],
}

export function parseMermaidClass(code: string, report?: ReportIssue): MermaidClassState | null {
  const lines = readMermaidSource(code, 'class', report)
  if (!lines) return null
  type ClassNode = MermaidClassState['classes'][number]
  const classes: ClassNode[] = []
  const relations: MermaidClassState['relations'] = []
  const byName = new Map<string, ClassNode>()
  const getOrCreate = (name: string) => {
    const existing = byName.get(name)
    if (existing) return existing
    const cls: ClassNode = { id: 'class_' + classes.length, label: name, attributes: [], methods: [] }
    byName.set(name, cls)
    classes.push(cls)
    return cls
  }
  const stereotype = (cls: ClassNode, kind: string) => {
    const k = kind.toLowerCase()
    if (k === 'interface') cls.type = cls.stereotype = 'interface'
    else if (k === 'abstract') { cls.isAbstract = true; cls.stereotype = 'abstract' }
    else if (k === 'enum' || k === 'enumeration') cls.type = cls.stereotype = 'enum'
    else cls.stereotype = kind
  }
  const member = (cls: ClassNode, value: string) => {
    const item = value.trim()
    if (!item) return
    const mark = item.match(/^<<\s*([^<>]+?)\s*>>$/)
    if (mark) stereotype(cls, mark[1])
    else if (/\([^)]*\)/.test(item)) cls.methods.push(item)
    else cls.attributes.push(item)
  }
  let current: ClassNode | undefined
  for (const { text, line } of lines) {
    const decl = text.match(/^class\s+([\p{L}\p{N}_]+)(?:\["([^"]+)"\])?\s*(?:\{(.*))?$/u)
    if (decl) {
      if (current) return null
      const cls = getOrCreate(decl[1])
      if (decl[2]) cls.label = decl[2]
      if (decl[3] !== undefined) current = cls
      else continue
    }
    if (current) {
      const body = (decl?.[3] ?? text).trim()
      const closed = body.endsWith('}')
      for (const item of (closed ? body.slice(0, -1) : body).split(';')) member(current, item)
      if (closed) current = undefined
      continue
    }
    const mark = text.match(/^<<\s*([^<>]+?)\s*>>\s*([\p{L}\p{N}_]+)$/u)
    if (mark) {
      stereotype(getOrCreate(mark[2]), mark[1])
      continue
    }
    if (/^(direction|note|style|classDef|cssClass|click|linkStyle)\s/i.test(text)) {
      report?.(line, /^note\b/i.test(text) ? 'note' : 'presentation')
      continue
    }
    const single = text.match(/^([\p{L}\p{N}_]+)(?:\s*:\s*(.+))?$/u)
    if (single) {
      const cls = getOrCreate(single[1])
      if (single[2]) member(cls, single[2])
      continue
    }
    const edge = text.match(/^([\p{L}\p{N}_]+)(?:\s+"([^"]+)")?\s*(<\|--|--\|>|\*--|--\*|o--|--o|<\|\.\.|\.\.\|>|\.\.>|<\.\.|-->|<--|--)\s*(?:"([^"]+)"\s+)?([\p{L}\p{N}_]+)(?:\s*:\s*(.+))?$/u)
    if (!edge) {
      report?.(line, 'unsupported')
      continue
    }
    const [, left, leftCount, arrow, rightCount, right, caption] = edge
    const [relationType, swap] = relationTypes[arrow]
    const [source, target] = swap ? [right, left] : [left, right]
    relations.push({
      id: 'relation_' + relations.length, relationType, label: caption?.trim(),
      source: getOrCreate(source).id, target: getOrCreate(target).id,
      sourceMultiplicity: swap ? rightCount : leftCount, targetMultiplicity: swap ? leftCount : rightCount,
    })
  }
  return classes.length && !current ? { classes, relations } : null
}

export function parseMermaidDeployment(code: string, report?: ReportIssue): DeploymentState | null {
  const nodes: DeploymentState['nodes'] = []
  const byName = new Map<string, DeploymentState['nodes'][number]>()
  const parseNodeRef = (ref: string) => {
    const match = ref.match(/^([\p{L}\p{N}_-]+)(?:\[\((.+?)\)\]|\[(.+?)\]|\(\((.+?)\)\)|\((.+?)\)|\{(.+?)\})?$/u)
    if (!match) return null
    const [, name, database, server, component, rounded, artifact] = match
    let node = byName.get(name)
    if (!node) {
      node = { id: 'node_' + nodes.length, label: name, nodeType: 'server' }
      byName.set(name, node)
      nodes.push(node)
    }
    const raw = database ?? server ?? component ?? rounded ?? artifact
    if (raw !== undefined) {
      const [label, ...technology] = unwrapLabel(raw).split(':::')
      node.label = label
      node.technology = technology.length ? technology.join(':::') : undefined
      node.nodeType = database ? 'database' : component ? 'component' : rounded ? 'node' : artifact ? 'artifact' : 'server'
    }
    return node.id
  }
  const parsed = readGraph(code, parseNodeRef, report)
  if (!parsed || !nodes.length) return null
  const edges = parsed.map(({ guard, ...edge }) => ({ ...edge, ...(guard ? { label: guard } : {}) }))
  return { nodes, edges }
}
