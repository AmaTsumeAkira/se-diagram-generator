import assert from 'node:assert/strict'
import { parseDiagram } from '../src/utils/configSerialize.ts'
import { measureErLayout } from '../src/utils/erLayoutQuality.ts'
import { erScene } from '../src/utils/erScene.ts'
import { parseSql, sqlToERConfig } from '../src/utils/sqlParser.ts'
import { render } from './engine.ts'
import { orderCases, schema, sqlLayoutCases, type SqlLayoutCase } from './sql-layout-cases.ts'

const fixture = (id: string) => sqlLayoutCases.find(c => c.id === id)!

async function check({ sql, id, endpoints, tables }: SqlLayoutCase, crossings = 0) {
  const { data, warnings } = await render({ sql, format: 'json' })
  assert.deepEqual(warnings, [], id)
  const cfg = parseDiagram(JSON.stringify(JSON.parse(data.toString()).er))
  const entities = cfg.nodes.filter(n => n.type === 'erEntity')
  assert.deepEqual(entities.map(n => n.id).sort(), tables.map(t => 'ent_' + t).sort(), id)
  assert.deepEqual(cfg.edges.map(e =>
    [e.source + '>' + e.target, e.data?.sourceCard, e.data?.targetCard].join(':')).sort(), endpoints, id)
  const q = measureErLayout(cfg)
  assert.equal(q.violations, 0, id)
  assert.equal(q.portCongestion, 0, id)
  assert.equal(q.sharedLength, 0, id)
  assert.ok(q.crossings <= crossings, id)
  const scene = erScene(cfg, 'chen')
  assert.equal(scene.paths.length, endpoints.length, id)
  for (const path of scene.paths) {
    assert.ok(path.length >= 2, id)
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i]
      assert.ok(a.x === b.x || a.y === b.y, id)
    }
  }
  // Check the rendered dimensions of diamonds and cardinalities as well as nodes.
  const boxes = scene.boxes.filter(b => b.nodeId || b.kind === 'text' && !b.ownerId)
  assert.equal(boxes.filter(b => b.kind === 'diamond').length, endpoints.length, id)
  assert.equal(boxes.filter(b => b.kind === 'text').length, 2 * endpoints.length, id)
  for (let i = 0; i < boxes.length; i++) for (const b of boxes.slice(i + 1)) {
    const a = boxes[i]
    assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, id)
  }
  const geometry = {
    nodes: Object.fromEntries(cfg.nodes.map(n => [n.id, [n.data.x, n.data.y]])),
    routes: Object.fromEntries(cfg.edges.map(e => [e.id, [e.data?.line, e.data?.sourceCardAt, e.data?.targetCardAt]])),
  }
  return { q, scene, geometry }
}

for (const n of [6, 8, 12, 13, 20]) {
  const { q } = await check(fixture('star' + n))
  assert.ok(q.bends <= 2 * (n - 2))
}
// Two roles on one endpoint pair, second-tier leaves and a detached table.
const fan = schema('多路径', 'branches', '双端口与二级分支', 14, [
  [0, 1, 'from_id'], [0, 1, 'to_id'], [0, 2], [0, 3], [0, 4], [0, 5], [0, 6], [0, 7], [0, 8],
  [1, 9], [2, 10], [3, 11], [4, 12],
])
const branches = await check(fan)
assert.equal(branches.q.bends, 0)
assert.ok(branches.scene.w < branches.scene.h * 2)
// Solver edges can point away from the hub. Exports must still follow the
// declared foreign keys, including a unique link and a reversed pair.
const large = schema('规模', 'layered-hub', '跨层外键方向', 31, [
  [1, 0, 'owner_id', true], [0, 2], [0, 3], [0, 4], [0, 5], [0, 6], [2, 1],
  ...Array.from({ length: 24 }, (_, i): [number, number] => [i + 1, i + 7]),
])
await check(large)
for (const n of [25, 45, 46, 50, 100]) {
  const { q, scene } = await check(fixture('chain' + n))
  assert.equal(q.bends, 0)
  assert.ok(Math.max(scene.w, scene.h) <= 2 * Math.min(scene.w, scene.h))
  assert.ok(Math.max(scene.w, scene.h) * 2 <= 8192)
}
const { data } = await render({ sql: fixture('chain100').sql, format: 'png', scale: 2 })
assert.deepEqual([...data.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10])
assert.ok(data.readUInt32BE(16) <= 8192 && data.readUInt32BE(20) <= 8192)

for (const [id, limit] of [['shop', 2], ['warehouse', 4]] as const) {
  const baseline = await check(fixture(id))
  assert.ok(baseline.q.bends <= limit)
  const variants = [fixture(id + '-reverse'), ...(id === 'warehouse' ? orderCases : [])]
  for (const input of variants) assert.deepEqual((await check(input)).geometry, baseline.geometry, input.id)
}
for (const n of [3, 4, 5]) assert.equal((await check(fixture('grid' + n))).q.bends, 0)
await check(fixture('double'))
for (const id of ['staff', 'multi-role']) {
  const { q, scene } = await check(fixture(id))
  assert.ok(q.bends <= 8, id)
  for (const role of ['1 上级', 'N 下属']) assert.ok(scene.boxes.some(b => b.label === role), id)
}
// Complete bipartite graphs cannot avoid all crossings. Shared ports remain forbidden.
await check(fixture('k33'), 2)
await check(fixture('k44'), 8)
console.log('ER adaptive layout passed for stars, chains, permutations, grids and dense graphs')

// Keep the input unplaced. Each notation must compute its own final box sizes.
function physicalScene(id: string, notation: 'entity' | 'table' | 'attribute') {
  const { sql, endpoints } = fixture(id)
  const raw = sqlToERConfig(parseSql(sql), { mergeManyToMany: false })
  const scene = erScene(parseDiagram(JSON.stringify(raw)), notation)
  const boxes = scene.boxes.filter(b => b.nodeId && b.kind === 'rectangle')
  const paths = scene.paths.slice(-endpoints.length)
  if (id === 'star13' || id === 'star20' || id === 'library') {
    assert.ok(scene.w >= scene.h && scene.w <= 1.65 * scene.h, id + ' / ' + notation)
  }
  const label = id + ' / ' + notation
  const ports = paths.flatMap(path => [path[0], path.at(-1)!])
  assert.equal(new Set(ports.map(p => [p.x, p.y].join(','))).size, 2 * endpoints.length, label)
  for (const p of ports) {
    assert.ok(boxes.some(box => {
      const dx = Math.abs(p.x - box.x - box.w / 2) - box.w / 2
      const dy = Math.abs(p.y - box.y - box.h / 2) - box.h / 2
      return Math.abs(Math.max(dx, dy)) < 0.001
    }), label + ': endpoint off entity border')
  }
  return paths
}
for (const notation of ['entity', 'table', 'attribute'] as const) {
  const original = physicalScene('warehouse', notation)
  assert.deepEqual(physicalScene('warehouse-reverse', notation), original)
  assert.ok(original.reduce((n, path) => n + path.length - 2, 0) <= 4)
  for (const id of ['long', 'library', 'star13', 'star20']) physicalScene(id, notation)
}
for (const id of ['tree15', 'tree31', 'tree63']) {
  const raw = parseDiagram(JSON.stringify(sqlToERConfig(parseSql(fixture(id).sql))))
  for (const mode of ['chen', 'entity', 'attribute', 'table'] as const) {
    const scene = erScene(raw, mode)
    assert.ok(scene.w >= scene.h && scene.w <= 1.6 * scene.h, id + ' / ' + mode)
  }
}
console.log('PASS compact tree layouts, exact ER ports and stable warehouse routes')

// Reproducible stress cases with unequal label widths and varying fan-out.
let seed = 321123
function random(n: number) {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed % n
}
for (const shape of ['star', 'chain', 'net']) {
  for (let j = 0; j < 30; j++) {
    const count = shape === 'net' ? 5 + random(7) : 4 + random(35)
    const names = Array.from({ length: count }, (_, i) => 'unit_' + i + '_extra' + 'x'.repeat(random(28)))
    let links = 0
    const sql = names.map((name, i) => {
      const parents = new Set(i ? [shape === 'star' ? 0 : i - 1] : [])
      if (shape === 'net' && i > 1) parents.add(random(i))
      links += parents.size
      const keys = [...parents].map(k => ', key' + k + ' INT REFERENCES ' + names[k] + '(id)').join('')
      return 'CREATE TABLE ' + name + '(id INT PRIMARY KEY' + keys + ');'
    }).join('\n')
    const { data } = await render({ sql, format: 'json' })
    const cfg = parseDiagram(JSON.stringify(JSON.parse(data.toString()).er))
    const q = measureErLayout(cfg)
    const id = shape + ' ' + j
    assert.equal(cfg.edges.length, links, id)
    assert.equal(q.violations + q.portCongestion + q.sharedLength, 0, id)
    if (shape !== 'net') assert.equal(q.crossings, 0, id)
  }
}
console.log('PASS 90 seeded long-name ER layouts')
