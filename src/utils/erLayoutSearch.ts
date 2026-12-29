import { refineHybrid } from './erHybrid'
import { compactRoutes } from './erHybrid/optimize'
import { erRows } from './erAspect'
import { diamondsByEdge, indexErDiamonds } from './erRelationNormalize'
import { measureErLayout, type ErLayoutQuality } from './erLayoutQuality'
import { diamondHalfWidth, gridChenLayout, hubChenLayout } from './erCompactLayout'
import { canArrangeChen } from './erPlacement'
import { routeRanker, type RouteRanker } from './erRouteRank'
import routeWeights from '../models/routes.json'
import { beatsBaseline, gridRanker } from './erGridRank'
import gridWeights from '../models/grid.json'
import type { ELK, ElkNode, ElkExtendedEdge } from 'elkjs/lib/elk-api'
import type { Node, Edge } from '@xyflow/react'
import type { DiagramNodeData } from '../types/diagram'
import { routeRelations, diamondOnPath, collectERRelations } from './erRouting'
import { chenEntityWidth, estimateEntityWidth } from './erLayout'


type Placement = { nodes: Node<DiagramNodeData>[]; edges: Edge[] }
type Direction = 'RIGHT' | 'DOWN'
type Mode = 'layered' | 'nearest' | 'balanced' | 'coherent'
type Layers = { depth: Map<string, number>; seed: number }

// Busy hubs cannot put every connection on the four side midpoints. Try
// layers radiating from the busiest vertices and from one peripheral vertex.
function* branchLayers(input: Placement): Generator<Layers> {
  const entities = input.nodes.filter(n => n.type === 'erEntity')
  if (entities.length < 3 || entities.some(n => n.data.group) || !canArrangeChen(input)) return
  const diamonds = input.nodes.filter(n => n.type === 'erDiamond')
  const { relations } = collectERRelations(diamonds.map(n => ({ id: n.id, label: n.data.label })), input.edges)
  if (diamonds.length !== relations.length || input.edges.length !== 2 * relations.length) return
  const adj = new Map(entities.map(n => [n.id, [] as string[]]))
  for (const { srcId, tgtId } of relations) {
    if (!adj.has(srcId) || !adj.has(tgtId)) return
    adj.get(srcId)!.push(tgtId)
    adj.get(tgtId)!.push(srcId)
  }
  const order = [...adj.keys()].sort((a, b) => adj.get(b)!.length - adj.get(a)!.length || (a === b ? 0 : a < b ? -1 : 1))
  if (adj.get(order[0])!.length <= 4) return
  const distances = (root: string) => {
    const depth = new Map([[root, 0]])
    const queue = [root]
    for (const id of queue) for (const child of adj.get(id)!) if (!depth.has(child)) {
      depth.set(child, depth.get(id)! + 1)
      queue.push(child)
    }
    return depth
  }
  const first = distances(order[0])
  const far = order.reduce((a, b) => (first.get(a) ?? -1) >= (first.get(b) ?? -1) ? a : b)
  for (const id of new Set([order[0], order[1], far])) {
    const depth = id === order[0] ? first : distances(id)
    for (const seed of [42, 43]) yield { depth, seed }
  }
}

/** Avoid routing identical geometry twice when snapping leaves all centers unchanged. */
function* variants(candidate: Placement) {
  yield candidate
  const aligned = alignCenters(candidate)
  if (aligned.nodes.some((node, i) => node.data.x !== candidate.nodes[i].data.x || node.data.y !== candidate.nodes[i].data.y)) {
    yield aligned
  }
}

/** Bounded search over complete layouts; no table-specific post-placement moves. */
export async function layoutErWithElk(elk: ELK, nodes: Placement['nodes'], edges: Edge[], preferredDirection?: Direction,
  useModel = true, onBest?: (layout: Placement) => void, loadCoordinates?: () => Promise<Float32Array>): Promise<Placement> {
  if (!nodes.some((node) => node.type === 'erEntity')) return { nodes, edges }
  const directions: Direction[] = preferredDirection ? [preferredDirection] : ['RIGHT', 'DOWN']
  const input = { nodes, edges }
  const small = nodes.filter(n => n.type === 'erEntity').length <= 28
  let best: Placement | undefined
  let bestCost = Infinity
  let separatePorts = false
  function consider(candidate: Placement, alreadyPacked = false) {
    const packed = alreadyPacked ? candidate : packComponents(candidate)
    const quality = measureErLayout(packed)
    // A cheaper drawing can hide multiple links behind one port. Once a
    // complete drawing with distinct exits exists, keep that property.
    if (separatePorts && (quality.portCongestion || quality.sharedLength)) return
    if (!quality.violations && quality.cost < bestCost) {
      best = packed
      bestCost = quality.cost
      separatePorts = !quality.portCongestion && !quality.sharedLength
      onBest?.(packed)
      return quality
    }
  }
  async function spreadPorts(base?: ErLayoutQuality) {
    for (const layers of branchLayers(input)) {
      const prepared = await prepareLayered(elk, nodes, edges, 'DOWN', layers)
      const routed = await layeredPlacement(elk, prepared, 'layered')
      const candidate = packComponents(small ? compactRoutes(routed) : routed)
      if (base) {
        const q = measureErLayout(candidate)
        if (q.crossings > base.crossings || q.bends > base.bends || q.portCongestion || q.sharedLength ||
            q.crowdedLength > base.crowdedLength || q.shortSegments > base.shortSegments) continue
      }
      const next = consider(candidate, true)
      if (next && separatePorts && !next.crossings) break
    }
  }
  if (!preferredDirection) {
    const grid = gridChenLayout(input, false, useModel ? gridRanker(gridWeights) : undefined)
    // Keep a validated candidate available even if the worker stops during loading.
    let quality = grid && consider(grid)
    if (useModel && loadCoordinates) {
      const refined = await refineHybrid(input, grid, loadCoordinates).catch(() => grid)
      if (refined && refined !== grid) quality = consider(refined) ?? quality
    }
    if (!quality || quality.bends || quality.crossings || quality.portCongestion) {
      const straight = hubChenLayout(input)
      if (straight) quality = consider(straight, true) ?? quality
    }
    if (quality && best) {
      if (!quality.crossings) return best
      // ELK is constrained to four side midpoints. With higher degree it
      // cannot improve the crossing count without reusing those ports.
      const degree = new Map<string, number>()
      for (const edge of best.edges) for (const id of [edge.source, edge.target])
        degree.set(id, (degree.get(id) ?? 0) + 1)
      if (separatePorts && [...degree.values()].some(d => d > 4)) return best
    }
    if (!small) await spreadPorts()
    if (!quality && best && separatePorts) return best
  }
  for (const direction of directions) {
    const prepared = await prepareLayered(elk, nodes, edges, direction)
    for (const mode of ['layered', 'nearest', 'balanced', 'coherent'] as const) {
      const candidate = await layeredPlacement(elk, prepared, mode)
      let selected = candidate
      let quality = measureErLayout(candidate)
      // 两实体单关系已直连时保留首选方向，不再因竖排占地略小而翻转。
      if (nodes.length === 3 && candidate.edges.length === 1 && candidate.edges[0].source !== candidate.edges[0].target &&
          !quality.violations && !quality.bends) return candidate
      for (const variant of variants(candidate)) {
        const routed = rerouteWholeGraph(variant)
        const next = measureErLayout(routed)
        if (!next.violations && (quality.violations || next.cost < quality.cost)) {
          selected = routed
          quality = next
        }
      }
      consider(selected)
    }
  }
  for (const seed of [42, 43, 44, 45]) {
    const candidate = await layoutStressCandidate(elk, nodes, edges, 100, seed)
    for (const variant of variants(candidate)) consider(rerouteWholeGraph(variant))
  }
  // A dense or disconnected schema may not admit a grid candidate even
  // when small. Keep the midpoint result as the reference for this pass.
  if (!preferredDirection && small && !separatePorts) {
    const base = best && measureErLayout(best)
    if (!base || base.crossings || base.indirectRelations) await spreadPorts(base)
  }
  if (!best) throw new Error('No valid ER layout satisfying midpoint and collision constraints')
  if (useModel && best.edges.length <= 15) {
    const rank = routeRanker(routeWeights)
    if (rank) {
      const ranked = rerouteWholeGraph(best, rank)
      const next=measureErLayout(ranked), base=measureErLayout(best)
      if (next.length<=base.length && beatsBaseline(next,base)) return ranked
    }
  }
  return best
}

export async function layoutCandidate(elk: ELK, nodes: Placement['nodes'], edges: Edge[], direction: Direction, mode: Mode) {
  if (!nodes.some((node) => node.type === 'erEntity')) return { nodes, edges }
  return layeredPlacement(elk, await prepareLayered(elk, nodes, edges, direction), mode)
}

/** Each direction shares one initial layout. Port selection only changes the second pass. */
async function prepareLayered(elk: ELK, nodes: Placement['nodes'], edges: Edge[], direction: Direction, layers?: Layers) {
  const entities = nodes.filter((node) => node.type === 'erEntity')
  const diamonds = nodes.filter((node) => node.type === 'erDiamond')
  const { relations } = collectERRelations(diamonds.map((node) => ({ id: node.id, label: String(node.data.label || '') })), edges)
  const diamondById = indexErDiamonds(diamonds)
  const selfDiamondIds = new Set(relations.filter((relation) => relation.srcId === relation.tgtId).map((relation) => diamondById.get(relation.id)?.id))
  const vertical = direction === 'DOWN'
  const children: ElkNode[] = [...entities, ...diamonds.filter((node) => !selfDiamondIds.has(node.id))].map((node) => {
    const width = node.type === 'erEntity' ? chenEntityWidth(node.data) : layers ? diamondHalfWidth(node.data.label) * 2 : 56
    const height = node.type === 'erEntity' ? 44 : 32
    return { id: node.id, width, height,
      layoutOptions: { 'elk.portConstraints': 'FIXED_POS' },
      ports: [
        { id: `${node.id}:out`, x: vertical ? width / 2 : width, y: vertical ? height : height / 2, width: 0, height: 0, layoutOptions: { 'elk.port.side': vertical ? 'SOUTH' : 'EAST' } },
        { id: `${node.id}:in`, x: vertical ? width / 2 : 0, y: vertical ? 0 : height / 2, width: 0, height: 0, layoutOptions: { 'elk.port.side': vertical ? 'NORTH' : 'WEST' } },
      ] }
  })
  const elkEdges: ElkExtendedEdge[] = []
  const reversed = new Set<string>()
  for (const relation of relations) {
    const diamond = diamondById.get(relation.id)
    if (!diamond) continue
    if (relation.srcId === relation.tgtId) {
      elkEdges.push({ id: `${relation.id}:loop`, sources: [`${relation.srcId}:out`], targets: [`${relation.tgtId}:in`],
        labels: [{ id: diamond.id, text: relation.label, width: 56, height: 32,
          layoutOptions: { 'elk.edgeLabels.placement': 'CENTER', 'elk.edgeLabels.inline': 'true' } }] })
      continue
    }
    // Only orient the temporary solver graph. Restore the original FK direction
    // before attaching the endpoint cardinalities and roles.
    const flip = layers && (layers.depth.get(relation.srcId) ?? 0) > (layers.depth.get(relation.tgtId) ?? 0)
    if (flip) reversed.add(relation.id)
    elkEdges.push({ id: `${relation.id}:a`, sources: [`${flip ? relation.tgtId : relation.srcId}:out`], targets: [`${diamond.id}:in`] })
    elkEdges.push({ id: `${relation.id}:b`, sources: [`${diamond.id}:out`], targets: [`${flip ? relation.srcId : relation.tgtId}:in`] })
  }
  // Distinct ports may share the exact midpoint coordinate. Giving every
  // relationship its own port prevents ELK from treating them as a hyperedge.
  for (const child of children) {
    const [outPort, inPort] = child.ports!
    const ports = []
    for (const edge of elkEdges) {
      if (edge.sources[0] === `${child.id}:out`) {
        const id = `${child.id}:${edge.id}:out`
        ports.push({ ...outPort, id }); edge.sources = [id]
      }
      if (edge.targets[0] === `${child.id}:in`) {
        const id = `${child.id}:${edge.id}:in`
        ports.push({ ...inPort, id }); edge.targets = [id]
      }
    }
    child.ports = ports
  }
  const input: ElkNode = { id: 'er', children, edges: elkEdges, layoutOptions: {
    'elk.algorithm': 'layered', 'elk.randomSeed': '42', 'elk.direction': direction, 'elk.edgeRouting': 'ORTHOGONAL',
    'elk.spacing.nodeNode': '64', 'elk.layered.spacing.nodeNodeBetweenLayers': '64',
    'elk.spacing.edgeLabel': '28', 'elk.spacing.labelNode': '32', 'elk.spacing.nodeSelfLoop': '80', 'elk.edgeLabels.inline': 'true',
    'elk.spacing.edgeEdge': '28', 'elk.spacing.edgeNode': '32',
    'elk.layered.spacing.edgeNodeBetweenLayers': '32',
    'elk.layered.nodePlacement.favorStraightEdges': 'true',
    'elk.layered.spacing.edgeEdgeBetweenLayers': '22', 'elk.layered.mergeEdges': 'false',
    'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
    'elk.separateConnectedComponents': 'true', 'elk.spacing.componentComponent': '70',
    'elk.padding': '[top=36,left=36,bottom=36,right=36]',
  } }
  const entityIds = new Set(entities.map((node) => node.id))
  if (layers) {
    const byId = (a: { id: string }, b: { id: string }) => a.id === b.id ? 0 : a.id < b.id ? -1 : 1
    children.sort(byId)
    elkEdges.sort(byId)
    for (const child of children) {
      child.ports!.sort(byId)
      if (!entityIds.has(child.id)) continue
      child.layoutOptions = { 'elk.portConstraints': 'FIXED_SIDE' }
      child.width = Math.max(child.width!, (child.ports!.length + 1) * 28)
      for (const port of child.ports!) { delete port.x; delete port.y }
    }
    Object.assign(input.layoutOptions!, {
      'elk.randomSeed': String(layers.seed), 'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
      'elk.layered.thoroughness': '18', 'elk.spacing.portPort': '28',
    })
  }
  const initial = await elk.layout(structuredClone(input))
  return { initial, input, nodes, direction, relations, diamondById, entityIds, reversed, layers }
}

type Prepared = Awaited<ReturnType<typeof prepareLayered>>

function selectPorts({ initial, input, direction, relations, entityIds }: Prepared, mode: Mode): ElkNode {
  const graph = structuredClone(input)
  const children = graph.children!
  const nodesById = new Map(children.map((node) => [node.id, node]))
  const relationById = new Map(relations.map((relation) => [relation.id, relation]))
  const initialPositions = new Map((initial.children || []).map((node) => [node.id, node]))
  // First find the relative node positions, then choose the nearest of all
  // four side midpoints for each endpoint. Graph direction is not port direction.
  const owner = new Map(children.flatMap((node) => (node.ports || []).map((port) => [port.id, node.id] as const)))
  const portUse = new Map<string, number>()
  for (const edge of graph.edges!) {
    const relation = relationById.get(edge.id.slice(0, edge.id.lastIndexOf(':')))!
    const sourceId = owner.get(edge.sources[0])!, targetId = owner.get(edge.targets[0])!
    for (const [nodeId, otherId, portId] of [[sourceId, targetId, edge.sources[0]], [targetId, sourceId, edge.targets[0]]]) {
      const node = nodesById.get(nodeId)!
      const position = initialPositions.get(nodeId)!, other = initialPositions.get(otherId)!
      const dx = (other.x || 0) + (other.width || 0) / 2 - (position.x || 0) - (position.width || 0) / 2
      const dy = (other.y || 0) + (other.height || 0) / 2 - (position.y || 0) - (position.height || 0) / 2
      let side = Math.abs(dy) > Math.abs(dx) ? (dy > 0 ? 'SOUTH' : 'NORTH') : (dx > 0 ? 'EAST' : 'WEST')
      if (mode === 'balanced' && entityIds.has(nodeId)) {
        const options = [
          { side: 'NORTH', vx: 0, vy: -1 }, { side: 'EAST', vx: 1, vy: 0 },
          { side: 'SOUTH', vx: 0, vy: 1 }, { side: 'WEST', vx: -1, vy: 0 },
        ].map((option) => ({ ...option, score: Math.abs(dx - option.vx * node.width! / 2) + Math.abs(dy - option.vy * node.height! / 2) +
          (portUse.get(`${nodeId}:${option.side}`) || 0) * 160 + (dx * option.vx + dy * option.vy < 0 ? 160 : 0) }))
        options.sort((a, b) => a.score - b.score)
        side = options[0].side
      }
      if (mode === 'coherent') {
        const source = initialPositions.get(relation.srcId)!, target = initialPositions.get(relation.tgtId)!
        const relationDx = (target.x || 0) + (target.width || 0) / 2 - (source.x || 0) - (source.width || 0) / 2
        const relationDy = (target.y || 0) + (target.height || 0) / 2 - (source.y || 0) - (source.height || 0) / 2
        const axisVertical = Math.abs(relationDy) > 64 && Math.abs(relationDy) > Math.abs(relationDx) * 0.5
        const outgoing = nodeId === sourceId
        side = axisVertical ? ((relationDy >= 0) === outgoing ? 'SOUTH' : 'NORTH') : ((relationDx >= 0) === outgoing ? 'EAST' : 'WEST')
      }
      if (relation.srcId === relation.tgtId) {
        // A self-reference occupies distinct sides of its entity and a clear
        // corner, rather than folding both halves back into one short stub.
        const firstHalf = edge.id === `${relation.id}:a` || portId.endsWith(':out')
        const atEntity = nodeId === relation.srcId
        const clockwise = mode === 'balanced' || direction === 'DOWN'
        side = atEntity
          ? firstHalf ? 'NORTH' : clockwise ? 'EAST' : 'WEST'
          : firstHalf ? 'SOUTH' : clockwise ? 'WEST' : 'EAST'
      }
      portUse.set(`${nodeId}:${side}`, (portUse.get(`${nodeId}:${side}`) || 0) + 1)
      const port = node.ports!.find((item) => item.id === portId)!
      port.x = side === 'EAST' ? node.width! : side === 'WEST' ? 0 : node.width! / 2
      port.y = side === 'SOUTH' ? node.height! : side === 'NORTH' ? 0 : node.height! / 2
      port.layoutOptions = { 'elk.port.side': side }
    }
  }
  return graph
}

async function layeredPlacement(elk: ELK, prepared: Prepared, mode: Mode): Promise<Placement> {
  const { nodes, initial, relations, diamondById, reversed, layers } = prepared
  const graph = mode === 'layered' ? initial : await elk.layout(selectPorts(prepared, mode))
  const positions = new Map((graph.children || []).map((node) => [node.id, node]))
  const routed = new Map((graph.edges || []).map((edge) => [edge.id, edge]))
  // Equally spaced ports can be fractional. Eliminate machine precision
  // differences between a bend and the adjacent port on the same axis.
  const snap = (n: number) => layers ? Math.round(n * 100) / 100 : n
  const pointsOf = (id: string) => {
    const section = routed.get(id)?.sections?.[0]
    if (!section) throw new Error(`Missing ELK route: ${id}`)
    return [section.startPoint, ...(section.bendPoints || []), section.endPoint].map((point) => [snap(point.x), snap(point.y)])
  }
  const loopCenters = new Map<string, { x: number; y: number }>()
  for (const relation of relations.filter((item) => item.srcId === item.tgtId)) {
    const diamond = diamondById.get(relation.id)!
    const label = routed.get(`${relation.id}:loop`)?.labels?.[0]
    const center = diamondOnPath(pointsOf(`${relation.id}:loop`), label ? { x: (label.x || 0) + 28, y: (label.y || 0) + 16 } : undefined)
    loopCenters.set(diamond.id, center)
  }
  const nextNodes = nodes.map((node) => {
    const position = positions.get(node.id)
    if (!position) {
      const center = loopCenters.get(node.id)
      return center ? { ...node, data: { ...node.data, x: center.x, y: center.y, row: undefined, col: undefined } } : node
    }
    const isDiamond = node.type === 'erDiamond'
    return { ...node, data: { ...node.data, row: undefined, col: undefined,
      ...(layers && !isDiamond && position.width! > chenEntityWidth(node.data) && { nodeW: position.width }),
      x: snap((position.x || 0) + (isDiamond ? (position.width || 56) / 2 : 0)),
      y: snap((position.y || 0) + (isDiamond ? (position.height || 32) / 2 : 0)) } }
  })
  const nextEdges: Edge[] = []
  for (const relation of relations) {
    const diamond = diamondById.get(relation.id)
    if (!diamond) continue
    if (relation.srcId === relation.tgtId) {
      const line = pointsOf(`${relation.id}:loop`)
      const center = loopCenters.get(diamond.id)!
      const horizontal = line.slice(1).some((point, i) => point[1] === line[i][1] && Math.abs(point[1] - center.y) < 0.5 && center.x >= Math.min(point[0], line[i][0]) && center.x <= Math.max(point[0], line[i][0]))
      nextEdges.push({ id: `e_${relation.id}`, source: relation.srcId, target: relation.tgtId, data: {
        line, sourceCard: relation.srcCard, targetCard: relation.tgtCard, sourceRole: relation.sourceRole, targetRole: relation.targetRole,
        sourceCardAt: { x: center.x + (horizontal ? -42 : 12), y: center.y + (horizontal ? -12 : -30) },
        targetCardAt: { x: center.x + (horizontal ? 42 : 12), y: center.y + (horizontal ? -12 : 30) },
      } })
      continue
    }
    const position = positions.get(diamond.id)!
    const flip = reversed.has(relation.id)
    const a = flip ? pointsOf(`${relation.id}:b`).reverse() : pointsOf(`${relation.id}:a`)
    const b = flip ? pointsOf(`${relation.id}:a`).reverse() : pointsOf(`${relation.id}:b`)
    const line = [...a, [snap((position.x || 0) + (position.width || 56) / 2), snap((position.y || 0) + 16)], ...b]
    nextEdges.push({ id: `e_${relation.id}`, source: relation.srcId, target: relation.tgtId,
      data: { line, sourceCard: relation.srcCard, targetCard: relation.tgtCard, sourceRole: relation.sourceRole, targetRole: relation.targetRole, sourceCardAt: cardNearDiamond(a, true, relation.sourceRole), targetCardAt: cardNearDiamond(b, false, relation.targetRole) } })
  }
  return { nodes: nextNodes, edges: nextEdges }
}

function cardNearDiamond(points: number[][], atEnd: boolean, role?: string) {
  const ordered = atEnd ? [...points].reverse() : points
  const first = ordered[0]
  const next = ordered.find((point) => point[0] !== first[0] || point[1] !== first[1]) || first
  const dx = next[0] - first[0], dy = next[1] - first[1]
  const length = Math.abs(dx) + Math.abs(dy) || 1
  const distance = Math.min(20, length / 2)
  return { x: first[0] + dx / length * distance + (dy ? (role ? 38 : 12) : 0), y: first[1] + dy / length * distance - (dx ? 12 : 0) }
}


/** Refine all relationship halves together against every entity and diamond. */
export function rerouteWholeGraph(config: Placement, rankRoutes?:RouteRanker) {
  const boxes = config.nodes.map((node) => {
    const diamond = node.type === 'erDiamond'
    const w = diamond ? 56 : estimateEntityWidth(String(node.data.label || ''), Number(node.data.fontSize) || 14), h = diamond ? 32 : 44
    return { id: node.id, x: Number(node.data.x) - (diamond ? w / 2 : 0), y: Number(node.data.y) - (diamond ? h / 2 : 0), w, h }
  })
  const byId = new Map(boxes.map((box) => [box.id, box]))
  const byEdge = diamondsByEdge(config.nodes)
  const halves = config.edges.flatMap((edge) => {
    const diamond = byEdge.get(edge.id)?.id
    if (!diamond) return []
    const entity = byId.get(edge.source)!
    const relation = byId.get(diamond)!
    const self = edge.source === edge.target
    const targetEntity = byId.get(edge.target)!
    const directions = [
      { side: 'NORTH' as const, x: 0, y: -1 }, { side: 'EAST' as const, x: 1, y: 0 },
      { side: 'SOUTH' as const, x: 0, y: 1 }, { side: 'WEST' as const, x: -1, y: 0 },
    ]
    const towards = (box: typeof entity, side: typeof directions[number]) => {
      const dx = box.x + box.w / 2 - relation.x - relation.w / 2, dy = box.y + box.h / 2 - relation.y - relation.h / 2
      return (dx * side.x + dy * side.y) / (Math.hypot(dx, dy) || 1)
    }
    const ports = directions.flatMap((a) => directions.filter((b) => a.side !== b.side).map((b) => ({
      a: a.side, b: b.side, score: towards(entity, a) + towards(targetEntity, b),
    }))).sort((a, b) => b.score - a.score)[0]
    const pair = config.edges.filter((other) => other.source === edge.source && other.target === edge.target || other.source === edge.target && other.target === edge.source)
    const aligned = entity.x + entity.w / 2 === targetEntity.x + targetEntity.w / 2 || entity.y + entity.h / 2 === targetEntity.y + targetEntity.h / 2
    const straight = !self && pair.length === 1 && aligned
    const opposite = (side: typeof ports.a): typeof ports.a => ({ NORTH: 'SOUTH', SOUTH: 'NORTH', EAST: 'WEST', WEST: 'EAST' } as const)[side]
    const sourceSide = self ? relation.y + relation.h / 2 < entity.y + entity.h / 2 ? 'NORTH' as const : 'SOUTH' as const : opposite(ports.a)
    const targetSide = self ? relation.x + relation.w / 2 < entity.x + entity.w / 2 ? 'WEST' as const : 'EAST' as const : opposite(ports.b)
    return [{ id: `${edge.id}:a`, srcId: edge.source, tgtId: diamond, label: '', srcCard: '', tgtCard: '', straight, sourceSide, targetSide: self ? targetSide === 'WEST' ? 'EAST' as const : 'WEST' as const : ports.a },
      { id: `${edge.id}:b`, srcId: diamond, tgtId: edge.target, label: '', srcCard: '', tgtCard: '', straight, targetSide, sourceSide: self ? sourceSide === 'NORTH' ? 'SOUTH' as const : 'NORTH' as const : ports.b }]
  })
  const distance = (half: typeof halves[number]) => {
    const a = byId.get(half.srcId)!, b = byId.get(half.tgtId)!
    return Math.abs(a.x + a.w / 2 - b.x - b.w / 2) + Math.abs(a.y + a.h / 2 - b.y - b.h / 2)
  }
  halves.sort((a, b) => Number(b.straight) - Number(a.straight) || distance(a) - distance(b))
  const routed = new Map(routeRelations(boxes, halves, { rankRoutes, routeOnly: true, separateOverlaps: true, skipCards: true }).map((route) => [route.id, route.points]))
  return { nodes: config.nodes, edges: config.edges.map((edge) => {
    const a = routed.get(`${edge.id}:a`), b = routed.get(`${edge.id}:b`)
    const diamond = byEdge.get(edge.id)
    if (!a || !b || !diamond) return edge
    return { ...edge, data: { ...edge.data, line: [...a, [Number(diamond.data.x), Number(diamond.data.y)], ...b],
      sourceCardAt: cardNearDiamond(a, true, edge.data?.sourceRole as string), targetCardAt: cardNearDiamond(b, false, edge.data?.targetRole as string) } }
  }) }
}

/** Pack whole disconnected components; never move a table independently of its relations. */
function packComponents(config: Placement) {
  const byEdge = diamondsByEdge(config.nodes)
  const parent = new Map(config.nodes.map((node) => [node.id, node.id]))
  const root = (id: string): string => {
    const next = parent.get(id)
    if (!next || next === id) return id
    const result = root(next); parent.set(id, result); return result
  }
  const join = (a: string, b: string) => parent.set(root(a), root(b))
  for (const edge of config.edges) {
    join(edge.source, edge.target)
    const diamond = byEdge.get(edge.id)
    if (diamond) join(edge.source, diamond.id)
  }
  const groups = new Map<string, string>()
  for (const node of config.nodes) if (node.data.group) {
    const group = String(node.data.group), first = groups.get(group)
    if (first) join(first, node.id)
    else groups.set(group, node.id)
  }
  const components = new Map<string, typeof config.nodes>()
  for (const node of config.nodes) {
    const key = root(node.id), members = components.get(key) || []
    members.push(node); components.set(key, members)
  }
  if (components.size < 2) return config
  const boxes = [...components.values()].map((members) => {
    const bounds = members.map((node) => {
      const diamond = node.type === 'erDiamond'
      const w = diamond ? diamondHalfWidth(node.data.label) * 2 : chenEntityWidth(node.data), h = diamond ? 32 : 44
      return { x: Number(node.data.x) - (diamond ? w / 2 : 0), y: Number(node.data.y) - (diamond ? h / 2 : 0), w, h }
    })
    const ids = new Set(members.map((node) => node.id))
    for (const edge of config.edges) if (ids.has(edge.source)) {
      for (const [x, y] of (edge.data?.line as number[][] | undefined) || []) bounds.push({ x, y, w: 0, h: 0 })
    }
    const minX = Math.min(...bounds.map((box) => box.x)), minY = Math.min(...bounds.map((box) => box.y))
    return { members, minX, minY, w: Math.max(...bounds.map((box) => box.x + box.w)) - minX, h: Math.max(...bounds.map((box) => box.y + box.h)) - minY }
  }).sort((a, b) => b.members.length - a.members.length || b.w * b.h - a.w * a.h)
  const { offsets } = erRows(boxes, 44)
  const shifts = new Map<string, { x: number; y: number }>()
  for (const [i, box] of boxes.entries()) {
    const { x, y } = offsets[i]
    for (const node of box.members) shifts.set(node.id, { x: x - box.minX, y: y - box.minY })
  }
  return {
    nodes: config.nodes.map((node) => { const shift = shifts.get(node.id)!; return { ...node, data: { ...node.data, x: Number(node.data.x) + shift.x, y: Number(node.data.y) + shift.y } } }),
    edges: config.edges.map((edge) => {
      const shift = shifts.get(edge.source)!
      const move = (point: { x: number; y: number } | undefined) => point && ({ x: point.x + shift.x, y: point.y + shift.y })
      return { ...edge, data: { ...edge.data, line: (edge.data!.line as number[][]).map(([px, py]) => [px + shift.x, py + shift.y]),
        sourceCardAt: move(edge.data?.sourceCardAt as { x: number; y: number }), targetCardAt: move(edge.data?.targetCardAt as { x: number; y: number }) } }
    }),
  }
}

export function alignCenters(config: Placement) {
  const centers = config.nodes.map((node) => ({ node,
    x: Number(node.data.x) + (node.type === 'erEntity' ? estimateEntityWidth(String(node.data.label || ''), Number(node.data.fontSize) || 14) / 2 : 0),
    y: Number(node.data.y) + (node.type === 'erEntity' ? 22 : 0) }))
  for (const axis of ['x', 'y'] as const) {
    const sorted = [...centers].sort((a, b) => a[axis] - b[axis])
    for (let i = 0; i < sorted.length;) {
      let j = i + 1
      while (j < sorted.length && sorted[j][axis] - sorted[i][axis] <= 24) j++
      const cluster = sorted.slice(i, j)
      const mean = cluster.reduce((sum, item) => sum + item[axis], 0) / cluster.length
      cluster.forEach((item) => { item[axis] = mean })
      i = j
    }
  }
  return { edges: config.edges, nodes: centers.map(({ node, x, y }) => ({ ...node, data: { ...node.data,
    x: x - (node.type === 'erEntity' ? estimateEntityWidth(String(node.data.label || ''), Number(node.data.fontSize) || 14) / 2 : 0),
    y: y - (node.type === 'erEntity' ? 22 : 0) } })) }
}

/** Undirected placement gives hub neighbours room on all four sides. */
export async function layoutStressCandidate(elk: ELK, nodes: Node<DiagramNodeData>[], edges: Edge[], edgeLength: number, seed = 42) {
  const entities = nodes.filter((node) => node.type === 'erEntity')
  const diamonds = nodes.filter((node) => node.type === 'erDiamond')
  const { relations } = collectERRelations(diamonds.map((node) => ({ id: node.id, label: String(node.data.label || '') })), edges)
  const children = entities.map((node) => ({ id: node.id,
    width: estimateEntityWidth(String(node.data.label || ''), Number(node.data.fontSize) || 14), height: 44 }))
  const seen = new Set<string>()
  const graphEdges = relations.filter((relation) => {
    if (relation.srcId === relation.tgtId) return false
    const key = [relation.srcId, relation.tgtId].sort().join('|')
    if (seen.has(key)) return false
    seen.add(key); return true
  }).map((relation) => ({ id: relation.id, sources: [relation.srcId], targets: [relation.tgtId] }))
  const graph = await elk.layout({ id: 'er-stress', children, edges: graphEdges, layoutOptions: {
    'elk.algorithm': 'stress', 'elk.randomSeed': String(seed),
    'elk.stress.desiredEdgeLength': String(edgeLength * 2), 'elk.stress.iterationLimit': '200',
    'elk.spacing.componentComponent': '64',
  } })
  const positions = new Map(graph.children?.map((node) => [node.id, node]))
  // Equal clear space between an entity boundary and a diamond boundary:
  // horizontal: entity width + diamond width + 2 gaps; vertical likewise.
  const relationGap = 52
  const gridX = Math.max(...children.map((node) => node.width)) + 56 + relationGap * 2
  const gridY = 44 + 32 + relationGap * 2
  const used = new Set<string>()
  const centers = new Map<string, { x: number; y: number }>()
  // Snap the entire entity layout to an orthogonal grid, with collision-free
  // cell assignment. Degree only controls which nodes claim their cells first.
  const degree = new Map<string, number>()
  for (const { srcId, tgtId } of relations) {
    for (const id of [srcId, tgtId]) degree.set(id, (degree.get(id) ?? 0) + 1)
  }
  const ordered = [...entities].sort((a, b) => (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0))
  for (const node of ordered) {
    const position = positions.get(node.id)!
    const x = (position.x || 0) + position.width! / 2, y = (position.y || 0) + 22
    const gx = Math.round(x / gridX), gy = Math.round(y / gridY)
    const cells = []
    for (let radius = 0; radius <= entities.length; radius++) {
      for (let dx = -radius; dx <= radius; dx++) for (let dy = -radius; dy <= radius; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius || used.has(`${gx + dx}:${gy + dy}`)) continue
        cells.push({ gx: gx + dx, gy: gy + dy, cost: Math.hypot((gx + dx) * gridX - x, (gy + dy) * gridY - y) })
      }
      if (cells.length) break
    }
    cells.sort((a, b) => a.cost - b.cost)
    const cell = cells[0]; used.add(`${cell.gx}:${cell.gy}`)
    centers.set(node.id, { x: cell.gx * gridX, y: cell.gy * gridY })
  }
  // Optimize all entities together. Ordinary single relationships between table pairs get the
  // four straight axes first; self/parallel relations use the remaining space.
  // Swapping occupied cells avoids trapping a plain relationship diagonally
  // merely because a parallel pair claimed a cardinal position first.
  const pairCount = new Map<string, number>()
  const pairKey = (a: string, b: string) => [a, b].sort().join('|')
  for (const relation of relations) {
    const key = pairKey(relation.srcId, relation.tgtId)
    pairCount.set(key, (pairCount.get(key) || 0) + 1)
  }
  // Trial swaps change positions, never the edge order or its multiplicity.
  const links = graphEdges.map(({ sources: [source], targets: [target] }) => ({
    source, target, ordinary: pairCount.get(pairKey(source, target)) === 1,
  }))
  const energy = () => {
    const points = [...centers.values()]
    let sum = 0
    for (const { source, target, ordinary } of links) {
      const a = centers.get(source)!, b = centers.get(target)!
      const dx = Math.abs(a.x - b.x), dy = Math.abs(a.y - b.y)
      const blocked = (!dx || !dy) && points.some((point) => point !== a && point !== b && (
        !dx && point.x === a.x && point.y > Math.min(a.y, b.y) && point.y < Math.max(a.y, b.y) ||
        !dy && point.y === a.y && point.x > Math.min(a.x, b.x) && point.x < Math.max(a.x, b.x)))
      sum = sum + dx + dy + (ordinary && dx && dy ? 2000 : 0) + (blocked ? 10000 : 0)
    }
    return sum
  }
  for (let pass = 0; pass < (entities.length <= 40 ? 4 : 0); pass++) {
    let changed = false
    for (const node of ordered) {
      if (!degree.has(node.id)) continue
      const current = centers.get(node.id)!
      let best = current, bestSwap: string | undefined, bestCost = energy()
      const candidates = [[0, -1], [1, 0], [0, 1], [-1, 0], [1, 1], [-1, 1], [1, -1], [-1, -1]]
        .map(([dx, dy]) => ({ x: current.x + dx * gridX, y: current.y + dy * gridY }))
      const occupied = [...centers.entries()]
      for (const [, point] of occupied) if (point !== current) candidates.push(point)
      for (const next of candidates) {
        const occupant = occupied.find(([id, point]) => id !== node.id && point.x === next.x && point.y === next.y)
        centers.set(node.id, next)
        if (occupant) centers.set(occupant[0], current)
        const value = energy()
        centers.set(node.id, current)
        if (occupant) centers.set(occupant[0], occupant[1])
        if (value < bestCost) { best = next; bestSwap = occupant?.[0]; bestCost = value }
      }
      if (best !== current) {
        centers.set(node.id, best)
        if (bestSwap) centers.set(bestSwap, current)
        changed = true
      }
    }
    if (!changed) break
  }
  const diamondById = indexErDiamonds(diamonds)
  const diamondCenters = new Map<string, { x: number; y: number }>()
  for (const relation of [...relations].sort((a, b) => Number(a.srcId === a.tgtId) - Number(b.srcId === b.tgtId))) {
    const a = centers.get(relation.srcId)!, b = centers.get(relation.tgtId)!
    let x = (a.x + b.x) / 2, y = (a.y + b.y) / 2
    if (relation.srcId === relation.tgtId) {
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([dx, dy]) => {
        const entity = children.find((node) => node.id === relation.srcId)!
        const x = a.x + dx * (entity.width / 2 + 40), y = a.y + dy * 66
        const neighbours = relations.filter((item) => item.srcId !== item.tgtId && (item.srcId === relation.srcId || item.tgtId === relation.srcId))
          .flatMap((item) => [centers.get(item.srcId === relation.srcId ? item.tgtId : item.srcId)!, ...(diamondCenters.has(item.id) ? [diamondCenters.get(item.id)!] : [])])
        const clearance = -Math.max(-1, ...neighbours.map((point) => {
          const nx = point.x - a.x, ny = point.y - a.y
          return (nx * dx + ny * dy) / (Math.hypot(nx, ny) * Math.SQRT2 || 1)
        }))
        return { x, y, clearance }
      }).sort((a, b) => b.clearance - a.clearance)
      x = corners[0].x; y = corners[0].y
    } else {
      const parallel = relations.filter((item) => item.srcId !== item.tgtId &&
        [item.srcId, item.tgtId].sort().join('|') === [relation.srcId, relation.tgtId].sort().join('|'))
      const offset = (parallel.indexOf(relation) - (parallel.length - 1) / 2) * 120
      const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy) || 1
      x -= dy / length * offset; y += dx / length * offset
    }
    diamondCenters.set(relation.id, { x, y })
  }
  const centersByNode = new Map([...diamondById].map(([id, node]) => [node.id, diamondCenters.get(id)]))
  return { nodes: nodes.map((node) => {
    const diamond = node.type === 'erDiamond'
    const center = diamond ? centersByNode.get(node.id) : centers.get(node.id)
    if (!center) return node
    return { ...node, data: { ...node.data, row: undefined, col: undefined,
      x: center.x - (diamond ? 0 : estimateEntityWidth(String(node.data.label || ''), Number(node.data.fontSize) || 14) / 2),
      y: center.y - (diamond ? 0 : 22) } }
  }), edges: relations.map((relation): Edge => ({ id: `e_${relation.id}`, source: relation.srcId, target: relation.tgtId,
    data: { sourceCard: relation.srcCard, targetCard: relation.tgtCard, sourceRole: relation.sourceRole, targetRole: relation.targetRole } })) }
}
