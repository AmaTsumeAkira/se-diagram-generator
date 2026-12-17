import type { Edge } from '@xyflow/react'
import type { DiagramConfig, DiagramNodeData } from '../types/diagram'
import { uid } from './uid'

interface Item {
  id: string
  label: string
  data?: DiagramNodeData
}

export interface UseCaseState {
  fontFamily?: string
  fontSize?: number
  actors: (Item & { useCases: (Item & { edge?: Edge })[] })[]
  unlinkedUseCases?: Item[]
  extraEdges?: Edge[]
}

/** Normalized diagrams have one actor per linked use case. Follow edge order, not node order. */
export function configToUseCaseState(cfg: DiagramConfig): UseCaseState {
  const actors: UseCaseState['actors'] = []
  const items = new Map<string, Item>()
  for (const { id, type, data } of cfg.nodes) {
    const item = { id, label: data.label, data }
    if (type === 'actor') actors.push({ ...item, useCases: [] })
    if (type === 'usecase') items.set(id, item)
  }
  const byActor = new Map(actors.map(actor => [actor.id, actor]))
  const extraEdges = []
  for (const edge of cfg.edges) {
    const actor = byActor.get(edge.source)
    const item = items.get(edge.target)
    if (actor && item) {
      actor.useCases.push({ ...item, edge })
      items.delete(edge.target)
    } else {
      extraEdges.push(edge)
    }
  }
  const style = cfg.nodes[0]?.data
  return {
    fontFamily: style?.fontFamily || 'SimSun',
    fontSize: style?.fontSize || 14,
    actors,
    unlinkedUseCases: [...items.values()],
    extraEdges,
  }
}

export function serializeUseCase(state: UseCaseState): string {
  const nodes: Record<string, unknown>[] = []
  const edges: Edge[] = []
  const { fontFamily, fontSize } = state
  for (const actor of state.actors) {
    nodes.push({ ...actor.data, id: actor.id, type: 'actor', label: actor.label, fontFamily, fontSize })
    for (const uc of actor.useCases) {
      nodes.push({ rx: 60, ry: 15, ...uc.data, id: uc.id, type: 'usecase', label: uc.label, fontFamily, fontSize })
      edges.push(uc.edge ?? { id: uid(), source: actor.id, target: uc.id })
    }
  }
  for (const item of state.unlinkedUseCases ?? []) {
    nodes.push({ ...item.data, id: item.id, type: 'usecase', label: item.label })
  }
  const present = new Set(nodes.map(n => n.id))
  for (const edge of state.extraEdges ?? []) {
    if (present.has(edge.source) && present.has(edge.target)) edges.push(edge)
  }
  return JSON.stringify({ nodes, edges })
}
