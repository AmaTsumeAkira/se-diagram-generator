import assert from 'node:assert/strict'
import { initialConfigs } from '../src/data/initialConfigs.ts'
import { buildDrawio } from '../src/utils/exportDiagram.ts'
import { canvasScene } from '../src/utils/canvasScene.ts'
import { autoPlace, linkShapes, pinSelection, relConfig, reposition, setPort } from '../src/utils/canvasActions.ts'
import { center, setViews } from '../src/utils/canvasGeometry.ts'
import { parseDiagram, serializeDiagram } from '../src/utils/configSerialize.ts'
import { checkDiagram } from '../src/utils/diagramChecks.ts'
import { configToERState } from '../src/utils/erEditor.ts'
import { erScene } from '../src/utils/erScene.ts'
import { initialPaper, layoutPaper } from '../src/utils/paper.ts'
import { applyInferredRelationships, inferRelationships } from '../src/utils/sqlInference.ts'
import { sqlWithReview } from '../src/utils/sqlLabelReview.ts'
import { parseSql } from '../src/utils/sqlParser.ts'
import { defaultOptions, prepareSqlUpdate } from '../src/utils/sqlUpdate.ts'

// Actor ports must stay on the hand even for manually positioned or shared cases.
const cases = initialConfigs.usecase
const actors = cases.nodes.filter(n => n.type === 'actor')
const targetId = cases.edges[0].target
const sharedCase = linkShapes('usecase', cases, targetId, actors[1].id, false)!.next
const placedCase = setViews(sharedCase, 'main', new Map([
  [actors[0].id, { x: 25, y: 145 }], [targetId, { x: -160, y: 175 }],
]))
for (const config of [cases, sharedCase, placedCase]) {
  const view = canvasScene('usecase', config)
  assert.equal(view.lines.length, config.edges.length)
  for (const { source, target, points } of view.lines) {
    const actor = view.boxes.find(b => b.id === source)!
    const ellipse = view.boxes.find(b => b.id === target)!
    assert.deepEqual(points[0], { x: actor.x + 55, y: actor.y + 40 })
    assert.deepEqual(points.at(-1), { x: ellipse.x, y: ellipse.y + ellipse.h / 2 })
    assert.ok(points.at(-2)!.x < ellipse.x)
    const [a, b] = points
    assert.ok(view.svg.includes(points.length === 2
      ? `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"`
      : `<polyline points="${points.map(p => p.x + ',' + p.y).join(' ')}"`))
  }
  const xml = buildDrawio('usecase', config.nodes, config.edges)
  const anchor = `exitX=1;exitY=${1 / 3};exitPerimeter=0;entryX=0;entryY=0.5;entryPerimeter=0;`
  assert.equal(xml.split(anchor).length - 1, config.edges.length)
}

// Keep the overview suitable for a portrait Word page, from square to
// moderately landscape, without imposing exact coordinates or excess margins.
const preset = initialConfigs.er
for (const mode of ['chen', 'entity', 'attribute', 'table'] as const) {
  const scene = erScene(preset, mode)
  assert.ok(scene.w >= scene.h && scene.w / scene.h <= 1.5, mode)
  assert.ok(scene.w <= (mode === 'chen' || mode === 'entity' ? 850 : 1250), mode)
  const canvas = canvasScene('er', preset, mode)
  const issues = checkDiagram('er', preset, canvas)
  assert.deepEqual(
    issues.filter(i => i.kind !== 'orphan'),
    []
  )
  if (mode !== 'attribute') {
    assert.ok(
      scene.paths.every(line => line.every((p, i) => i === 0 || p.x === line[i - 1].x || p.y === line[i - 1].y))
    )
    continue
  }
  const plan = layoutPaper(canvas, initialPaper(canvas))
  assert.ok(plan.pages <= 2 && plan.font >= 7.99)
  const fields = scene.boxes.filter(b => b.kind === 'ellipse')
  assert.equal(
    fields.length,
    preset.nodes.reduce((s, n) => s + (n.data.fields?.length ?? 0), 0)
  )
  assert.equal(fields.length, canvas.boxes.filter(b => b.kind === 'field').length)
  for (const e of preset.nodes.filter(n => n.data.fields?.length && n.data.fields.length >= 4)) {
    const group = canvas.boxes.filter(b => b.id === e.id)
    const sameTile = plan.tiles.some(tile => group.every(b => {
      const x = (b.x - scene.x) * plan.scale - tile.dx
      const y = (b.y - scene.y) * plan.scale - tile.dy
      return x >= 0 && y >= 0 && x + b.w * plan.scale <= tile.w && y + b.h * plan.scale <= tile.h
    }))
    assert.ok(sameTile, 'keep field ring with ' + e.id)
    const owner = center(scene.boxes.find(b => b.nodeId === e.id)!)
    const around = fields.filter(b => b.drag?.id === e.id).map(center)
    for (const axis of ['x', 'y'] as const) {
      assert.ok(
        around.some(p => p[axis] > owner[axis]) && around.some(p => p[axis] < owner[axis]),
        e.id + ' must surround the entity'
      )
    }
  }
  assert.match(canvas.svg, /员工编号/)
  const expanded = setViews(preset, 'attribute', new Map(preset.nodes.map(n => [n.id, { fieldStyle: 'type' }])))
  assert.match(canvasScene('er', expanded, 'attribute').svg, /emp_id: INT/)
}

const sql = `CREATE TABLE users(id INT PRIMARY KEY, name TEXT);
CREATE TABLE orders(id INT PRIMARY KEY, user_id INT REFERENCES users(id));`
const before = sqlWithReview(parseSql(sql)).config
const scene = canvasScene('er', before, 'chen')
const owner = scene.boxes.find(b => b.id === 'ent_users')!
const locked = pinSelection(before, 'chen', scene.boxes, [owner.id], true)
const after = canvasScene('er', autoPlace(locked, 'chen'), 'chen')
assert.deepEqual(center(after.boxes.find(b => b.id === owner.id)!), center(owner))
const relation = scene.lines[0]
const placed = setPort(locked, 'chen', scene.boxes, relation.id, 'sourceSide', owner, {
  x: owner.x - 90,
  y: owner.y + owner.h / 2,
})
const line = canvasScene('er', placed, 'chen').lines[0]
assert.equal(line.points[0].x, owner.x)
const dia = scene.boxes.find(b => b.kind === 'diamond')!
const moved = reposition(placed, 'chen', scene.boxes, new Map([[dia.id, { x: dia.x, y: dia.y + 106 }]]))
const movedScene = canvasScene('er', moved, 'chen')
assert.equal(movedScene.boxes.find(b => b.id === dia.id)?.y, dia.y + 106)
assert.ok(movedScene.lines.every(l => l.points.every((p, i, a) => !i || a[i - 1].x === p.x || a[i - 1].y === p.y)))
const current = configToERState(parseDiagram(JSON.stringify(serializeDiagram(locked))))
current.relationships[0].label = '订购'
const input = parseSql(
  sql.replace('name TEXT', 'email VARCHAR(99)') +
    'CREATE TABLE deliveries(id INT PRIMARY KEY, order_id INT REFERENCES orders(id));'
)
const { changes, next } = prepareSqlUpdate({ current, input, mode: 'chen' }, defaultOptions)
assert.deepEqual(changes.added, ['deliveries'])
assert.deepEqual(changes.fields, ['+ users.email', '− users.name'])
assert.equal(changes.links.length, 1)
assert.equal(next.relationships.find(r => r.id === current.relationships[0].id)?.label, '订购')
assert.deepEqual(
  center(canvasScene('er', relConfig(next), 'chen').boxes.find(b => b.id === owner.id)!),
  center(owner)
)
const originalRing = canvasScene('er', before, 'attribute')
const refresh = prepareSqlUpdate({ current, input, mode: 'attribute' }, defaultOptions)
const nextConfig = relConfig(refresh.next)
const ring = canvasScene('er', nextConfig, 'attribute')
assert.deepEqual(checkDiagram('er', nextConfig, ring), [])
for (const b of originalRing.boxes.filter(b => b.kind === 'rectangle')) {
  assert.deepEqual(center(ring.boxes.find(q => q.kind === 'rectangle' && q.id === b.id)!), center(b))
}
assert.ok(autoPlace(nextConfig, 'attribute').nodes.every(n => n.data.views?.attribute?.x == null))
const implicit = parseSql(sql.replace(' REFERENCES users(id)', ''))
const accepted = configToERState(
  sqlWithReview(
    applyInferredRelationships(
      implicit,
      inferRelationships(implicit).map(s => s.id)
    )
  ).config
)
assert.equal(prepareSqlUpdate({ current: accepted, input: implicit, mode: 'table' }, defaultOptions).kept, 1)
assert.equal(
  prepareSqlUpdate(
    { current: accepted, input: parseSql('CREATE TABLE users(id INT PRIMARY KEY);'), mode: 'table' },
    defaultOptions
  ).kept,
  0
)

const tree = initialConfigs.structure
assert.equal(linkShapes('structure', tree, tree.edges[0].target, tree.edges[0].source), undefined)
const uml = initialConfigs.class
const pair = uml.nodes.slice(0, 2)
const cycle = {
  nodes: pair,
  edges: pair.map((n, i) => ({
    id: 'e' + i,
    source: n.id,
    target: pair[1 - i].id,
    data: { relationType: 'inheritance' },
  })),
}
assert.equal(
  checkDiagram('class', cycle, canvasScene('class', cycle)).filter(i => i.kind === 'inheritance').length,
  2
)
console.log('PASS compact full orbits, page layout, orthogonal drag, ports, locks, DDL changes and cycle checks')
