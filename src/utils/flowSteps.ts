export interface FlowState {
  nodes: { id: string; label: string; nodeType: 'start' | 'end' | 'process' | 'decision'; data?: Record<string, unknown> }[]
  edges: { id: string; source: string; target: string; label?: string; data?: Record<string, unknown> }[]
}


type Step = FlowState['nodes'][number]
export function insertFlowStep(state: FlowState, source: string | null, step: Step, edgeId: string, routeId?: string): FlowState {
  // Only an explicit route means insertion. An empty slot always adds a branch.
  const route = routeId == null ? undefined : state.edges.find((edge) => edge.source === source && edge.id === routeId)
  const nodes = [...state.nodes]
  const index = nodes.findIndex((node) => node.id === source)
  nodes.splice(index < 0 ? nodes.length : index + 1, 0, step)
  const edges = state.edges.map((edge) => edge === route ? { ...edge, target: step.id } : edge)
  if (source && !route) edges.push({ id: edgeId, source, target: step.id })
  if (route) edges.push({ id: edgeId, source: step.id, target: route.target })
  return { nodes, edges }
}

export function removeFlowStep(state: FlowState, id: string): FlowState {
  const outgoing = state.edges.filter((edge) => edge.source === id && edge.target !== id)
  const next = outgoing.length === 1 ? outgoing[0].target : null
  return {
    nodes: state.nodes.filter((node) => node.id !== id),
    edges: state.edges.filter((edge) => edge.source !== id && (edge.target !== id || (next !== null && edge.source !== next)))
      .map((edge) => edge.target === id && next ? { ...edge, target: next } : edge),
  }
}
