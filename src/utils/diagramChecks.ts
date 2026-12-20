import type { DiagramConfig, DiagramType } from '../types/diagram'
import { configToERState } from './erEditor'
import { removeShapes } from './canvasActions'
import { fontSize, textWidth } from './diagramGeometry'
import { hitsEllipse } from './erFieldRouting'
import { center, overlap, type CanvasBox, type Point, type Rect } from './canvasGeometry'
import type { CanvasScene } from './canvasScene'

export interface DiagramIssue {
  id?: string
  kind: string
  text: string
  fix?: 'members' | 'relation' | 'label'
}
function walk(starts: string[], graph: Map<string, string[]>) {
  const reached = new Set(starts)
  for (const id of reached) for (const other of graph.get(id) ?? []) reached.add(other)
  return reached
}

// Field labels are drawn inside an oval. Its empty corners are safe for a
// nearby caption or wire and should not trigger an overlap warning.
function captionHit(b: CanvasBox, label: Rect) {
  if (!overlap(b, label, -2)) return false
  if (b.kind !== 'field') return true
  const point = center(b)
  const dx = Math.max(0, label.x - point.x, point.x - label.x - label.w)
  const dy = Math.max(0, label.y - point.y, point.y - label.y - label.h)
  return Math.hypot(dx / (b.w / 2 - 2), dy / (b.h / 2 - 2)) < 1
}
function touches(a: Point, b: Point, box: CanvasBox) {
  if (box.kind === 'field')
    return hitsEllipse(
      [
        [a.x, a.y],
        [b.x, b.y],
      ],
      { ...center(box), hw: box.w / 2, hh: box.h / 2 },
      -2
    )
  const w = box.w / 2 - 2,
    h = box.h / 2 - 2
  const dx = b.x - a.x,
    dy = b.y - a.y,
    x = box.x + box.w / 2 - a.x,
    y = box.y + box.h / 2 - a.y
  if (w <= 0 || h <= 0) return false
  if (Math.abs(x * 2 - dx) > 2 * w + Math.abs(dx) || Math.abs(y * 2 - dy) > 2 * h + Math.abs(dy)) return false
  return Math.abs(x * dy - y * dx) < w * Math.abs(dy) + h * Math.abs(dx)
}

const clean = (values: string[]) => [...new Set(values.map(s => s.trim()))]
const validCard = /^(?:1|0|N|M|\*|[1-9]\d*|\d+(?:\.\.|,)(?:\d+|\*|N|M)|[（(]\d+[,，](?:\d+|N|M|\*)[)）])$/i
export function checkDiagram(type: DiagramType, config: DiagramConfig, scene: CanvasScene, en = false) {
  const issues: DiagramIssue[] = []
  const { nodes, edges } = config
  const byId = new Map(nodes.map(n => [n.id, n]))
  const add = (kind: string, id: string | undefined, zh: string, english: string, fix?: DiagramIssue['fix']) => {
    const name = id && (byId.get(id)?.data.label || edges.find(e => e.id === id)?.label)
    issues.push({ id, kind, fix, text: (name ? '「' + String(name) + '」 ' : '') + (en ? english : zh) })
  }
  const out = new Map(nodes.map(n => [n.id, [] as string[]]))
  const into = new Map(nodes.map(n => [n.id, [] as string[]]))
  for (const e of edges) {
    if (!byId.has(e.source) || !byId.has(e.target)) {
      add('dangling', byId.has(e.source) ? e.source : e.target, '连线端点不存在', 'Connection endpoint is missing')
      continue
    }
    out.get(e.source)!.push(e.target)
    into.get(e.target)!.push(e.source)
  }
  if (type === 'flowchart' || type === 'activity') {
    const starts = nodes.filter(n => n.type === 'start').map(n => n.id)
    const ends = nodes.filter(n => n.type === 'end').map(n => n.id)
    if (!starts.length) add('start', undefined, '缺少开始节点', 'Missing a start')
    if (!ends.length) add('end', undefined, '缺少结束节点', 'Missing an end')
    const seen = walk(starts, out),
      canExit = walk(ends, into)
    for (const n of nodes) {
      const next = out.get(n.id)!
      if (starts.length && !seen.has(n.id))
        add('unreachable', n.id, '从开始节点无法到达', 'Not reachable from a start')
      if (n.type !== 'end' && !next.length) add('deadend', n.id, '流程在此中断', 'Dead end')
      if (n.type === 'end' && next.length)
        add('after-end', n.id, '结束节点仍有出线', 'End has outgoing connections')
      if (next.length && !canExit.has(n.id) && walk(next, out).has(n.id))
        add('loop', n.id, '所在循环没有可达的出口', 'Loop has no path to an end')
      if (n.type !== 'decision') continue
      if (next.length < 2) add('branches', n.id, '判断缺少分支', 'Decision needs at least two branches')
      const links = edges.filter(e => e.source === n.id)
      const labels = links.map(e => String(e.data?.guard || e.data?.label || e.label || '').trim())
      if (labels.some(s => !s)) add('branch-label', n.id, '分支条件未标注', 'Missing branch condition')
      const nonempty = labels.filter(Boolean)
      if (new Set(nonempty).size !== nonempty.length)
        add('branch-repeat', n.id, '分支条件重复', 'Repeated branch condition')
    }
  }
  if (type === 'er') {
    const state = configToERState(config)
    const used = new Set<string>(),
      known = new Set<string>()
    for (const r of state.relationships) {
      used.add(r.source)
      used.add(r.target)
      const id = r.diamondId
      const key = JSON.stringify([
        r.source,
        r.target,
        r.label,
        r.sourceCard,
        r.targetCard,
        r.sourceRole,
        r.targetRole,
        r.sqlOrigin,
      ])
      if (known.has(key))
        add(
          'duplicate',
          id,
          '相同端点、名称与基数的重复关系',
          'Duplicate relationship with matching ends and roles',
          'relation'
        )
      known.add(key)
      if (![r.sourceCard, r.targetCard].every(card => validCard.test(card?.trim().replace(/\s/g, '') ?? '')))
        add('cardinality', id, '关系基数缺失或格式异常', 'Missing or invalid cardinality')
      if (!r.label.trim()) add('blank', id, '缺少关系名称', 'Missing relationship name')
    }
    for (const e of state.entities)
      if (state.entities.length > 1 && !used.has(e.id))
        add('orphan', e.id, '孤立实体，请确认是否需要关联', 'Isolated entity. Check if intentional')
  }
  if (type === 'class') {
    const graph = new Map(nodes.map(n => [n.id, [] as string[]]))
    for (const e of edges) if (e.data?.relationType === 'inheritance') graph.get(e.source)?.push(e.target)
    for (const n of nodes) {
      if (walk(graph.get(n.id)!, graph).has(n.id)) add('inheritance', n.id, '存在循环继承', 'Inheritance cycle')
      if ([n.data.attributes, n.data.methods].some(v => Array.isArray(v) && clean(v).length !== v.length))
        add('members', n.id, '存在完全相同的属性或方法', 'Duplicate attributes or methods', 'members')
    }
  }
  const boxes = scene.boxes
  const collisions = new Set<string>()
  const sorted = boxes.slice().sort((a, b) => a.x - b.x)
  for (const [i, b] of sorted.entries()) {
    const n = byId.get(b.id)
    if (n && b.kind !== 'field') {
      const label = n.data.label
      if (label.trim() && label.trim() !== label)
        add('whitespace', b.id, '名称首尾存在多余空格', 'Leading or trailing spaces', 'label')
      if (
        !n.data.vertical &&
        !['flowchart', 'activity'].includes(type) &&
        n.type !== 'actor' &&
        textWidth(label, ['class', 'deployment', 'sequence'].includes(type) ? 12 : fontSize(n.data)) > b.w + 2
      )
        add('overflow', b.id, '文字可能超出图形', 'Text may overflow the shape')
    }
    for (let j = i + 1; j < sorted.length && sorted[j].x < b.x + b.w; j++) {
      const other = sorted[j]
      if (!overlap(b, other, -1)) continue
      const key = [b.id, other.id].sort().join('|')
      if (collisions.has(key)) continue
      collisions.add(key)
      if (b.id === other.id) add('overlap', b.id, '实体或字段相互重叠', 'Entity and field shapes overlap')
      else
        add(
          'overlap',
          b.id,
          '与 ' + (byId.get(other.id)?.data.label ?? other.id) + ' 的图形重叠',
          'Overlaps ' + (byId.get(other.id)?.data.label ?? other.id)
        )
    }
  }
  for (const line of scene.lines) {
    const hit = boxes.find(
      b =>
        b.id !== line.id &&
        (b.kind === 'field' || (b.id !== line.source && b.id !== line.target)) &&
        line.points.some((p, i) => i > 0 && touches(line.points[i - 1], p, b))
    )
    if (hit) {
      const label = byId.get(hit.id)?.data.label ?? hit.id
      add('wire', line.id, '连线穿过 ' + label + ' 的图形', 'Connection crosses ' + label)
    }
  }
  for (const c of scene.captions) {
    if ((c.ownerId && byId.has(c.ownerId)) || ('drag' in c && c.drag)) continue
    const box = boxes.find(b => captionHit(b, c) && b.id !== c.ownerId)
    if (box) add('caption', box.id, '连线文字压住图形', 'A caption overlaps the shape')
  }
  return issues
}

export function repairDiagram(type: DiagramType, config: DiagramConfig, issues: DiagramIssue[]) {
  const labels = new Set(issues.filter(i => i.fix === 'label').map(i => i.id))
  const members = new Set(issues.filter(i => i.fix === 'members').map(i => i.id))
  const erase = issues.flatMap(i => (i.fix === 'relation' && i.id ? [i.id] : []))
  const current = erase.length ? removeShapes(type, config, erase) : config
  return {
    ...current,
    nodes: current.nodes.map(n => {
      if (!labels.has(n.id) && !members.has(n.id)) return n
      const data = { ...n.data }
      if (labels.has(n.id)) data.label = data.label.trim()
      if (members.has(n.id))
        for (const key of ['attributes', 'methods']) {
          const values = data[key]
          if (Array.isArray(values)) data[key] = clean(values)
        }
      return { ...n, data }
    }),
  }
}
