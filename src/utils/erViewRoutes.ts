import { routeRanker } from './erRouteRank'
import weights from '../models/routes.json'
import type { DiagramConfig, ERNotation } from '../types/diagram'
import { indexErDiamonds } from './erRelationNormalize'
import { routeRelations, type ERBoxInput, type ERRelationInput, type ERRoutedRelation } from './erRouting'
import { diamondHalfWidth, directBranches } from './erCompactLayout'
import { center, isPlaced, overlap } from './canvasGeometry'

const ranked = routeRanker(weights)
export function localRoutes() {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem('diagram-er-local-model') === 'false'
      ? undefined
      : ranked
  } catch {
    return undefined
  }
}

type Nodes = DiagramConfig['nodes']
export function manualErView(nodes: Nodes, mode: ERNotation) {
  if (!nodes.some(n => n.data.views?.[mode])) return
  return nodes.map(n => {
    const view = n.data.views?.[mode]
    const xy = isPlaced(view) && n.type === 'erEntity' ? view : undefined
    return { ...n, data: { ...n.data, x: xy?.x, y: xy?.y, nodeW: xy?.nodeW ?? n.data.nodeW, row: undefined, col: undefined } }
  })
}

/** Route each half through a user-placed diamond. Its four tips are the side
 * midpoints of the bounding box. All other routes see that box as an obstacle. */
export function viewRoutes(boxes: ERBoxInput[], relations: ERRelationInput[], nodes: Nodes, mode: ERNotation) {
  const diamonds = indexErDiamonds(nodes.filter(n => n.type === 'erDiamond'))
  const fixed = new Map<string, ERBoxInput>()
  const links = relations.map(r => {
    const d = diamonds.get(r.id)
    const view = d?.data.views?.[mode]
    if (mode === 'chen' && d && isPlaced(view)) {
      const box = { id: d.id, x: view.x, y: view.y, w: diamondHalfWidth(r.label) * 2, h: 32 }
      if (!boxes.some(b => overlap(b, box))) fixed.set(r.id, box)
    }
    return { ...r, sourceSide: view?.sourceSide, targetSide: view?.targetSide }
  })
  const obstacles = [...boxes, ...fixed.values()]
  const ordinary = links.filter(r => !fixed.has(r.id))
  const explicit = links.some(r => r.sourceSide || r.targetSide)
  if (mode === 'chen' && !explicit && !fixed.size && boxes.length >= 4 && boxes.length <= 28) {
    const entities = nodes.filter(n => n.type === 'erEntity')
    if (entities.every(n => n.data.views?.chen?.nodeW)) {
      const fit = directBranches(nodes, entities, links, diamonds, new Map(boxes.map(b => [b.id, b])))
      if (fit) {
        const positions = indexErDiamonds(fit.nodes.filter(n => n.type === 'erDiamond'))
        return links.map(({ id, label }, i): ERRoutedRelation => {
          const d = positions.get(id)!.data, data = fit.edges[i].data!
          return { id, label, points: data.line as number[][], diamond: { x: d.x!, y: d.y! },
            srcCardAt: data.sourceCardAt as { x: number; y: number }, tgtCardAt: data.targetCardAt as { x: number; y: number } }
        })
      }
    }
  }
  const routes = routeRelations(obstacles, ordinary, {
    rankRoutes: localRoutes(),
    separateOverlaps: true,
    spreadAnchors: mode !== 'chen' && !explicit,
    avoidDiamonds: mode === 'chen' || explicit,
  })
  const placed = new Map(routes.map(r => [r.id, r]))
  const avoid = routes.map(r => ({
    id: diamonds.get(r.id)?.id ?? r.id,
    x: r.diamond.x - diamondHalfWidth(r.label),
    y: r.diamond.y - 16,
    w: diamondHalfWidth(r.label) * 2,
    h: 32,
  }))
  const halves = links.flatMap(r => {
    const pin = fixed.get(r.id)
    return pin
      ? [
          { ...r, id: 'a' + r.id, tgtId: pin.id, targetSide: undefined },
          { ...r, id: 'b' + r.id, srcId: pin.id, sourceSide: undefined },
        ]
      : []
  })
  const parts = new Map(
    routeRelations([...obstacles, ...avoid], halves, {
      rankRoutes: localRoutes(),
      routeOnly: true,
      separateOverlaps: true,
    }).map(r => [r.id, r.points])
  )
  const result: ERRoutedRelation[] = []
  for (const link of links) {
    const pin = fixed.get(link.id)
    const a = parts.get('a' + link.id),
      b = parts.get('b' + link.id)
    if (pin && a && b) {
      const diamond = center(pin)
      result.push({
        id: link.id,
        label: link.label,
        diamond,
        points: [...a, [diamond.x, diamond.y], ...b],
        srcCardAt: null,
        tgtCardAt: null,
      })
    } else {
      // An impossible port request should never make the relationship disappear.
      const r =
        placed.get(link.id) ??
        routeRelations(boxes, [{ ...link, sourceSide: undefined, targetSide: undefined }], {
          avoidDiamonds: true,
        })[0]
      if (r) result.push(r)
    }
  }
  return result
}
