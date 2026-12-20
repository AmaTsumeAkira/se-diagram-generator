import type { DiagramConfig, DiagramType, ERNotation } from '../types/diagram'
import { boundary, center, isPlaced, type CanvasBox, type Point, type Rect } from './canvasGeometry'
import { classLayout } from './classLayout'
import { configToERState } from './erEditor'
import { erScene, prepareAttributeScene } from './erScene'
import { erSceneSvg } from './erSvg'
import { flowScene } from './flowSvg'
import { groupBox, groupLayout, getUseCasePath } from './groupLayout'
import { deploymentLayout, layoutTreeStructure } from './layout'
import { orthogonalLinks } from './flowRouting'
import { structureBox, textWidth } from './diagramGeometry'
import * as render from './svgExport'

export interface CanvasLine {
  id: string
  source: string
  target: string
  points: Point[]
}
export interface CanvasScene {
  svg: string
  boxes: CanvasBox[]
  lines: CanvasLine[]
  captions: (Rect & { ownerId?: string })[]
}
type AttributeRenderer = ReturnType<typeof prepareAttributeScene>
export function canvasScene(
  type: DiagramType,
  config: DiagramConfig,
  notation: ERNotation = 'chen',
  attribute?: AttributeRenderer
): CanvasScene {
  const { nodes, edges } = config
  const mode = type === 'er' ? notation : 'main'
  const locks = new Set(nodes.filter(n => n.data.views?.[mode]?.locked).map(n => n.id))
  const boxes: CanvasBox[] = [],
    lines: CanvasLine[] = [],
    captions: CanvasScene['captions'] = []
  let svg: string
  if (type === 'er') {
    const scene = attribute ? attribute(nodes) : erScene(config, notation)
    svg = erSceneSvg(scene, !!attribute)
    const rels = new Map(configToERState(config).relationships.map(r => [r.diamondId, r]))
    for (const item of scene.items) {
      if (item.kind === 'path') {
        const r = rels.get(item.relationship)
        if (r && item.relationship)
          lines.push({ id: item.relationship, source: r.source, target: r.target, points: item.points })
      } else if (item.nodeId) boxes.push({ ...item, id: item.nodeId })
      else if (item.kind === 'text' && item.halo) captions.push(item)
      else if (item.kind === 'ellipse' && item.drag?.field !== undefined)
        boxes.push({ ...item, id: item.drag.id, kind: 'field', row: item.drag.field })
    }
  } else {
    svg = {
      usecase: render.useCaseSvg,
      entity: render.entitySvg,
      structure: render.structureSvg,
      class: render.classSvg,
      sequence: render.sequenceSvg,
      deployment: render.deploymentSvg,
      activity: render.activitySvg,
      flowchart: render.flowchartSvg,
    }[type](nodes, edges)
    if (type === 'usecase' || type === 'entity') {
      const graph = groupLayout(type, config)
      boxes.push(...graph.nodes.map(n => ({ ...groupBox(n), kind: n.type })))
      const byId = new Map(boxes.map(b => [b.id, b]))
      for (const edge of graph.edges) {
        const a = byId.get(edge.source)!, b = byId.get(edge.target)!
        const points = type === 'usecase'
          ? getUseCasePath(a, b)
          : [boundary(a, center(b)), boundary(b, center(a), true)]
        lines.push({ ...edge, points })
      }
    } else if (type === 'class') {
      boxes.push(...classLayout(nodes, edges))
      const byId = new Map(boxes.map(b => [b.id, b]))
      for (const edge of edges) {
        const a = byId.get(edge.source),
          b = byId.get(edge.target)
        if (!a || !b) continue
        const x = a.x + a.w,
          y = a.y + a.h / 4
        const points =
          a !== b
            ? [boundary(a, center(b)), boundary(b, center(a))]
            : [
                { x, y },
                { x: x + 48, y },
                { x: x + 48, y: y + a.h / 2 },
                { x, y: y + a.h / 2 },
              ]
        lines.push({ ...edge, points })
      }
    } else if (type === 'structure') {
      boxes.push(
        ...layoutTreeStructure(nodes, edges).nodes.map(n => ({ id: n.id, ...n.position, ...structureBox(n) }))
      )
      const byId = new Map(boxes.map(b => [b.id, b]))
      const manual = nodes.some(n => isPlaced(n.data.views?.main)) ? orthogonalLinks(boxes, edges) : undefined
      for (const edge of edges) {
        const a = byId.get(edge.source),
          b = byId.get(edge.target)
        if (!a || !b) continue
        const from = { x: center(a).x, y: a.y + a.h },
          to = { x: center(b).x, y: b.y }
        const y = (from.y + to.y) / 2
        lines.push({
          ...edge,
          points: manual?.get(edge.id)?.points ?? [from, { x: from.x, y }, { x: to.x, y }, to],
        })
      }
    } else if (type === 'deployment') {
      const scene = deploymentLayout(nodes, edges)
      boxes.push(...scene.nodes)
      lines.push(...scene.links.map(l => ({ ...l.edge, points: l.points })))
    } else if (type === 'sequence') {
      const participants = nodes.filter(n => n.type === 'participant')
      const xs = new Map(participants.map((n, i) => [n.id, 160 + i * 200]))
      participants.forEach((n, row) =>
        boxes.push({ id: n.id, kind: 'participant', x: xs.get(n.id)! - 60, y: 50, w: 120, h: 80, row })
      )
      edges.forEach((e, row) => {
        const a = xs.get(e.source),
          b = xs.get(e.target)
        if (a === undefined || b === undefined) return
        const w = Math.max(textWidth(String(e.label || e.data?.label || ''), 11) + 12, Math.abs(b - a), 54)
        boxes.push({
          id: e.id,
          kind: 'message',
          x: (a + b) / 2 + (a === b ? 27 : 0) - w / 2,
          y: 136 + row * 60,
          w,
          h: a === b ? 54 : 36,
          row,
        })
      })
    } else {
      const scene = flowScene(nodes, edges, type === 'activity')
      for (const b of scene.placed.values()) boxes.push({ ...b, id: b.node.id, kind: b.kind })
      for (const p of scene.paths) {
        lines.push({ ...p.edge, points: p.points.map(([x, y]) => ({ x, y })) })
        if (p.caption) {
          const { x, y, anchor, text } = p.caption,
            w = textWidth(text, 10)
          captions.push({
            x: x - (anchor === 'middle' ? w / 2 : anchor === 'end' ? w : 0),
            y: y - 10,
            w,
            h: 13,
            ownerId: p.edge.id,
          })
        }
      }
    }
  }
  return { svg, boxes: boxes.map(b => ({ ...b, locked: locks.has(b.id) })), lines, captions }
}
