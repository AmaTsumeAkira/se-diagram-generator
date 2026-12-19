import assert from 'node:assert/strict'
import { measureErLayout } from '../src/utils/erLayoutQuality.ts'
import { estimateEntityWidth } from '../src/utils/erLayout.ts'
import { hasCenteredAnchors, diamondOnPath, routeRelations } from '../src/utils/erRouting.ts'

const boxes = [
  { id: 'hub', x: 300, y: 0, w: 180, h: 80 },
  { id: 'a', x: 0, y: 280, w: 120, h: 44 },
  { id: 'b', x: 280, y: 280, w: 120, h: 44 },
  { id: 'c', x: 560, y: 280, w: 120, h: 44 },
]
// All relations terminate at the hub, exercising target-side port spreading.
const relations = ['a', 'b', 'c'].map((id) => ({ id, label: id, srcId: id, tgtId: 'hub', srcCard: 'N', tgtCard: '1' }))
const routes = routeRelations(boxes, relations, { spreadAnchors: true, separateOverlaps: true, avoidDiamonds: true })
assert.equal(routes.length, 3)
assert.equal(new Set(routes.map((route) => route.points.at(-1)?.join(','))).size, 3)
for (const route of routes) {
  assert.deepEqual(diamondOnPath(route.points, route.diamond), route.diamond)
  for (let i = 1; i < route.points.length; i++) {
    assert.ok(route.points[i][0] === route.points[i - 1][0] || route.points[i][1] === route.points[i - 1][1])
  }
}
const elbow = [[0, 0], [100, 0], [100, 200]]
assert.deepEqual(diamondOnPath(elbow, { x: 50, y: 80 }), { x: 100, y: 80 })
assert.deepEqual(diamondOnPath(elbow), { x: 100, y: 100 })
console.log('PASS target ports, orthogonal paths, attached diamonds and imported elbow coordinates')

const centered = routeRelations(boxes, relations, { separateOverlaps: true, avoidDiamonds: true })
assert.equal(centered.length, relations.length)
for (const route of centered) {
  const relation = relations.find((item) => item.id === route.id)!
  assert.ok(hasCenteredAnchors(route.points, boxes.find((box) => box.id === relation.srcId)!, boxes[0]))
}
console.log('PASS midpoint ports with perpendicular exits')

// The south/south pair follows 15 discarded port pairs. Their original
// indices break a near tie between the preferred fan and the shorter detour.
function fixedPortRoute(y: number) {
  const pair = [
    { id: 'a', x: 0, y: 0, w: 112, h: 44 },
    { id: 'b', x: 315, y: 0, w: 112, h: 44 },
  ]
  const fan = [[56, 44], [56, y], [371, y], [371, 44]]
  return routeRelations(pair, [{
    id: 'ab', srcId: 'a', tgtId: 'b', label: '', srcCard: '', tgtCard: '', sourceSide: 'SOUTH', targetSide: 'SOUTH',
  }], { routeOnly: true, separateOverlaps: true, skipCards: true, fanLines: new Map([['ab', fan]]) })[0].points
}
assert.deepEqual(fixedPortRoute(402), [[56, 44], [56, 402], [371, 402], [371, 44]])
assert.deepEqual(fixedPortRoute(403), [[56, 44], [56, 68], [371, 68], [371, 44]])
console.log('PASS fixed ports preserve candidate order and fan preference')

// Crossings near a foreign endpoint must not disappear when common stubs are ignored.
const w = estimateEntityWidth('A')
const nearEndpoint = {
  nodes: [['A', 0, 100], ['B', 300, 100], ['C', 280 - w / 2, 0], ['D', 280 - w / 2, 200]].map(([id, x, y]) => ({
    id: String(id), type: 'erEntity', position: { x: 0, y: 0 }, data: { label: String(id), x: Number(x), y: Number(y) },
  })),
  edges: [
    { id: 'ab', source: 'A', target: 'B', data: { line: [[w, 122], [300, 122]] } },
    { id: 'cd', source: 'C', target: 'D', data: { line: [[280, 44], [280, 200]] } },
  ],
}
assert.equal(measureErLayout(nearEndpoint).crossings, 1)
for (const route of [...routes, ...centered]) for (let i = 2; i < route.points.length; i++) {
  const [a, b, c] = route.points.slice(i - 2, i + 1)
  assert.ok((b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]) >= 0, 'No backtracking spurs')
}
console.log('PASS endpoint crossings remain visible to scoring; no backtracking spurs')
