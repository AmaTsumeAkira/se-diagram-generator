import type { DiagramConfig, DeploymentNodeType } from '../types/diagram'
import type { FlowState } from './flowSteps'
import type { ActivityState } from './mermaidActivity'
import type { DeploymentState, SequenceState, parseMermaidClass } from './mermaidUml'

export type ClassState = NonNullable<ReturnType<typeof parseMermaidClass>>
export const DEPLOYMENT_TYPES: DeploymentNodeType[] = ['server', 'database', 'component', 'artifact', 'node', 'browser', 'mobile']

export function configToSequenceState(cfg: DiagramConfig): SequenceState {
  const participants = cfg.nodes.filter((n) => n.type === 'participant').map((p) => ({
    id: p.id,
    label: (p.data.label as string) || '',
    participantType: (p.data.participantType || 'system') as 'actor' | 'system' | 'database',
  }))
  // 编辑器不建模的节点（例如 activation）与它们相关的边：原样带着走，避免「应用修改」时被吞
  const extraNodes = cfg.nodes
    .filter((n) => n.type !== 'participant')
    .map((n) => ({ id: n.id, type: String(n.type), data: { ...(n.data as Record<string, unknown>) } }))
  const participantIds = new Set(participants.map((p) => p.id))
  const extraNodeIds = new Set(extraNodes.map((n) => n.id))
  const messages = cfg.edges
    .filter((e) => participantIds.has(String(e.source)) && participantIds.has(String(e.target)))
    .map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      label: (e.label as string) || (e.data?.label as string) || '',
      messageType: ((e.data?.messageType || 'sync') as 'sync' | 'async' | 'return'),
    }))
  const extraEdges = cfg.edges.filter(
    (e) => extraNodeIds.has(String(e.source)) || extraNodeIds.has(String(e.target)),
  )
  return {
    participants,
    messages,
    extraNodes,
    extraEdges,
  }
}

export function sequenceToJson(state: SequenceState): string {
  const nodes: Record<string, unknown>[] = []
  state.participants.forEach((p) => {
    nodes.push({ id: p.id, type: 'participant', label: p.label, participantType: p.participantType })
  })
  // participant 之外的节点（activation 等）原样补回，否则「应用一次就少一批」
  ;(state.extraNodes || []).forEach((n) => nodes.push({ id: n.id, type: n.type, ...(n.data || {}) }))
  const edges: Record<string, unknown>[] = (state.messages || []).map((m) => ({
    id: m.id,
    source: m.source,
    target: m.target,
    label: m.label,
    data: { messageType: m.messageType || 'sync' },
  }))
  const knownNodes = new Set(nodes.map((n) => n.id))
  const knownEdges = new Set(edges.map((e) => e.id))
  ;(state.extraEdges || []).forEach((e) => {
    if (knownEdges.has(e.id)) return
    knownEdges.add(e.id)
    // 原样补回（只补节点仍在的边，避免产生悬空边）
    if (!knownNodes.has(String(e.source)) || !knownNodes.has(String(e.target))) return
    edges.push({ id: e.id, source: e.source, target: e.target, ...(e.data && { data: e.data }), ...(e.label && { label: e.label }) })
  })
  return JSON.stringify({ nodes, edges }, null, 2)
}

const CLASS_NODE_TYPES = ['class', 'interface', 'enum'] as const

export function configToClassState(cfg: DiagramConfig): ClassState {
  // 旧实现只认 type==='class'：默认示例里的 «interface» Notifiable（type:'interface'）在编辑器里根本不可见，
  // 点一次「应用修改」就被永久删除，还留下 2 条悬空关系。现在保留 class/interface/enum 并带出 type。
  const classes = cfg.nodes
    .filter((n) => (CLASS_NODE_TYPES as readonly string[]).includes(String(n.type)))
    .map((n) => ({
      id: n.id,
      label: (n.data.label as string) || '',
      attributes: (n.data.attributes as string[]) || [],
      methods: (n.data.methods as string[]) || [],
      isAbstract: n.data.isAbstract as boolean | undefined,
      stereotype: n.data.stereotype as string | undefined,
      type: String(n.type) as 'class' | 'interface' | 'enum',
    }))
  const classIds = new Set(classes.map((c) => c.id))
  // 端点已不存在的边（悬空关系）不再带进编辑器，避免越积越多
  const relations = cfg.edges
    .filter((e) => classIds.has(String(e.source)) && classIds.has(String(e.target)))
    .map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      relationType: (e.data?.relationType as string) || 'association',
      sourceMultiplicity: e.data?.sourceMultiplicity as string | undefined,
      targetMultiplicity: e.data?.targetMultiplicity as string | undefined,
      label: (e.data?.label as string) || (e.label as string) || undefined,
    }))
  return { classes, relations }
}

export function classToJson(state: ClassState): string {
  const nodes: Record<string, unknown>[] = []
  state.classes.forEach((cls) => {
    nodes.push({
      id: cls.id,
      // 接口 / 枚举不能被降级成 class，否则应用一次类型就丢了
      type: cls.type ?? 'class',
      label: cls.label,
      attributes: cls.attributes,
      methods: cls.methods,
      isAbstract: cls.isAbstract,
      stereotype: cls.stereotype,
    })
  })
  const edges: Record<string, unknown>[] = (state.relations || []).map((r) => ({
    id: r.id,
    source: r.source,
    target: r.target,
    data: {
      relationType: r.relationType, label: r.label || '',
      sourceMultiplicity: r.sourceMultiplicity, targetMultiplicity: r.targetMultiplicity,
    },
  }))
  return JSON.stringify({ nodes, edges }, null, 2)
}

export function configToActivityState(cfg: DiagramConfig): ActivityState {
  const nodes = cfg.nodes.map((n) => ({
    id: n.id,
    label: (n.data.label as string) || '',
    nodeType: (n.type as ActivityState['nodes'][number]['nodeType']) || 'action',
  }))
  const edges = cfg.edges.map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    // 渲染层（drawio/SVG）同时认 data.guard、data.label、顶层 label；
    // 读入侧只认 data.guard 会导致「图上看得到、应用一次就没了」
    guard: (e.data?.guard as string) || (e.data?.label as string) || (e.label as string) || undefined,
  }))
  return { nodes, edges }
}

export function activityToJson(state: ActivityState): string {
  const nodes: Record<string, unknown>[] = []
  state.nodes.forEach((n) => {
    nodes.push({ id: n.id, type: n.nodeType, label: n.label })
  })
  const edges: Record<string, unknown>[] = (state.edges || []).map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    ...(e.guard && { data: { guard: e.guard } }),
  }))
  return JSON.stringify({ nodes, edges }, null, 2)
}

export function configToDeploymentState(cfg: DiagramConfig): DeploymentState {
  // 白名单必须与 types/diagram.ts 的 DeploymentNodeType 对齐（曾漏 browser/mobile → 被悄悄改成 server）
  const DEPLOY_TYPES: readonly string[] = DEPLOYMENT_TYPES
  const nodes = cfg.nodes.map((n) => ({
    id: n.id,
    label: (n.data.label as string) || '',
    nodeType: (DEPLOY_TYPES.includes(String(n.type))
      ? n.type
      : 'server') as DeploymentState['nodes'][number]['nodeType'],
    technology: (n.data.technology as string) || undefined,
  }))
  const edges = cfg.edges.map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    label: (e.data?.label as string) || (e.label as string) || undefined,
  }))
  return { nodes, edges }
}

export function deploymentToJson(state: DeploymentState): string {
  const nodes: Record<string, unknown>[] = []
  state.nodes.forEach((n) => {
    nodes.push({ id: n.id, type: n.nodeType, label: n.label, technology: n.technology })
  })
  const edges: Record<string, unknown>[] = (state.edges || []).map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    ...(e.label && { label: e.label }),
  }))
  return JSON.stringify({ nodes, edges }, null, 2)
}

export function configToFlowState(cfg: DiagramConfig): FlowState {
  const nodes = cfg.nodes.map((n) => ({
    id: n.id,
    data: n.data,
    label: (n.data.label as string) || '',
    nodeType: (['start', 'end', 'process', 'decision'].includes(String(n.type))
      ? n.type
      : 'process') as FlowState['nodes'][number]['nodeType'],
  }))
  const ids = new Set(nodes.map((n) => n.id))
  const edges = cfg.edges
    .filter((e) => ids.has(String(e.source)) && ids.has(String(e.target)))
    .map((e) => {
      const data = { ...e.data }
      const label = (data.label as string) || (e.label as string) || undefined
      delete data.label
      return { id: e.id, source: e.source, target: e.target, label, data }
    })
  return { nodes, edges }
}

/**
 * 程序流程图序列化：`type` 直接取 nodeType（start/end/process/decision）；
 * 边的条件文字（是/否…）写**顶层 label**，渲染器按 `e.data?.label || e.label` 读取。
 */
export function flowchartToJson(state: FlowState): string {
  const nodes = (state.nodes || []).map((n) => ({ ...n.data, id: n.id, type: n.nodeType, label: n.label }))
  const edges = (state.edges || []).map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    data: e.data,
    label: e.label || '',
  }))
  return JSON.stringify({ nodes, edges }, null, 2)
}
