import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Worker } from 'node:worker_threads'
import { layoutErWithElk } from '../src/utils/erElkLayout.ts'
import { measureErLayout } from '../src/utils/erLayoutQuality.ts'
import { collectERRelations } from '../src/utils/erRouting.ts'
import { createLayoutPool, LayoutBusy, LayoutTimeout } from './er-pool.ts'
import { render } from './engine.ts'
import { parseConfigPatch, parseDiagram, serializeDiagram } from '../src/utils/configSerialize.ts'
import { layoutTreeStructure } from '../src/utils/layout.ts'
import { parseMermaidClass } from '../src/utils/mermaidUml.ts'
import { classSvg, activitySvg, erSvg } from '../src/utils/svgExport.ts'
import { classDrawio, activityDrawio, erDrawio } from '../src/utils/drawioExport.ts'
import { erScene } from '../src/utils/erScene.ts'

const forest = parseDiagram(JSON.stringify({
  nodes: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'].map(id =>
    ({ id, type: 'rectangle', label: id.repeat(8) })),
  edges: ['AB', 'BC', 'BD', 'CE', 'CF', 'DG', 'DH', 'IJ', 'JK', 'KI'].map(([source, target]) => ({ source, target })),
}))
const placed = layoutTreeStructure(forest.nodes, forest.edges)
assert.equal(placed.nodes.length, 12)
assert.equal(placed.edges.length, 10)
for (const [i, node] of placed.nodes.entries()) {
  const { x, y } = node.position
  for (const other of placed.nodes.slice(0, i)) {
    if (other.position.y !== y) continue
    assert.ok(x + Number(node.data.nodeW) <= other.position.x ||
      other.position.x + Number(other.data.nodeW) <= x, `${node.id} overlaps ${other.id}`)
  }
}

const uml = parseMermaidClass(`classDiagram
class Item {
  - id: String
  + submit()
}
Item : # total()
Item "1..7" --* "3..*" Cart : owns`)!
assert.deepEqual(uml.classes[0].methods, ['+ submit()', '# total()'])
assert.equal(uml.relations[0].sourceMultiplicity, '3..*')
assert.equal(uml.relations[0].targetMultiplicity, '1..7')
assert.equal(uml.relations[0].source, uml.classes.find(c => c.label === 'Cart')!.id)
const config = parseConfigPatch(JSON.stringify({
  class: {
    nodes: uml.classes.map(n => ({ ...n, type: 'class' })),
    edges: [...uml.relations, { source: uml.classes[0].id, target: uml.classes[0].id, label: 'parent' }],
  },
}))!.class!
const svg = classSvg(config.nodes, config.edges)
assert.match(svg, /<path d="M [^"]+ H [^"]+ V [^"]+ H [^"]+"[^>]+marker-end/)
assert.match(svg, /marker-start="url\(#filled-diamond\)"/)
assert.ok(svg.includes('1..7') && svg.includes('3..*'))
const xml = classDrawio(config.nodes, config.edges)
assert.equal(xml.match(/style="edgeLabel;/g)?.length, 2)
assert.ok(xml.includes('+ submit()&#10;# total()'))
assert.equal(serializeDiagram(config).edges.length, 2)

const parallel = parseDiagram(JSON.stringify({
  nodes: ['start','fork','action','action','join','end'].map((type, id) => ({ id, type })),
  edges: [[0,1],[1,2],[1,3],[2,4],[3,4],[4,5]].map(([source,target]) => ({ source, target })),
}))
assert.equal(activitySvg(parallel.nodes, parallel.edges).match(/activity-(fork|join)"/g)?.length, 2)
assert.equal(activityDrawio(parallel.nodes, parallel.edges).match(/width="120" height="10"/g)?.length, 2)
console.log('PASS forest bounds, UML visibility, reversed multiplicities, self-loop and fork/join bars')

const input = { sql: 'CREATE TABLE employees(id INT PRIMARY KEY, manager_id INT REFERENCES employees(id))', format: 'json' }
const result = await render({ ...input, layout: false }, async () => assert.fail('data-only requests must skip layout'))
const data = parseConfigPatch(result.data.toString())!.er!
const pool = createLayoutPool({ concurrency: 1, maxWaiting: 1 })
try {
  const first = pool.layout(data)
  const second = pool.layout(data)
  await assert.rejects(pool.layout(data), LayoutBusy)
  const [a, b] = await Promise.all([first, second])
  assert.deepEqual(a, b)
  assert.ok(a.nodes.some(n => Number.isFinite(n.data.x)))
  for (const notation of ['chen', 'entity', 'attribute', 'table'] as const) {
    const { boxes, paths } = erScene(a, notation)
    assert.ok(paths.length)
    assert.ok(boxes.some(box => box.nodeId === a.nodes[0].id))
    const editable = erDrawio(a.nodes, a.edges, notation)
    if (notation === 'chen' || notation === 'attribute') {
      assert.match(editable, /value="[^"]+" style="rhombus;/)
    }
    for (const role of ['上级', '下属']) {
      assert.ok(boxes.some(box => box.label.includes(role)), notation)
      assert.ok(erSvg(a.nodes, a.edges, { notation }).includes(role), notation)
      assert.ok(editable.includes(role), notation)
    }
  }
} finally {
  pool.close()
}
const timeout = createLayoutPool({ timeoutMs: 1 })
try {
  await assert.rejects(timeout.layout(data), LayoutTimeout)
} finally {
  timeout.close()
}
console.log('PASS data-only JSON, ER worker queue, timeout and roles in all four notations')

// Pause after a real validated candidate. The timer must remain armed, forward
// the warning to render(), and release the worker slot for a different job.
const fixture = { sql: readFileSync('docs/fixtures/er-local-model.sql', 'utf8'), format: 'json' }
const raw = parseConfigPatch((await render({ ...fixture, layout: false })).data.toString())!.er!
function relations(config: typeof raw) {
  const diamonds = config.nodes.filter(n => n.type === 'erDiamond').map(n => ({ id: n.id, label: String(n.data.label) }))
  return collectERRelations(diamonds, config.edges).relations.sort((a, b) => a.id.localeCompare(b.id))
}
let cost = Infinity
const candidate = await layoutErWithElk(raw.nodes, raw.edges, undefined, current => {
  const quality = measureErLayout(current)
  assert.equal(quality.violations, 0)
  assert.ok(quality.cost < cost)
  cost = quality.cost
  assert.deepEqual(relations(current), relations(raw))
})
assert.equal(measureErLayout(candidate).cost, cost)
const pausedWorker = new URL('data:text/javascript,' + encodeURIComponent(`
  import { parentPort, workerData } from 'node:worker_threads'
  parentPort.on('message', config => {
    if (workerData) parentPort.postMessage({ candidate: workerData })
    else parentPort.postMessage({ result: config })
  })
`))
let starts = 0
const interrupted = createLayoutPool({ concurrency: 1, timeoutMs: 1200,
  spawnWorker: () => new Worker(pausedWorker, { workerData: ++starts === 1 ? candidate : null }) })
try {
  const early = await render(fixture, interrupted.layout)
  assert.ok(early.warnings.some(w => w.includes('布局搜索超时')))
  assert.deepEqual(JSON.parse(early.data.toString()).er, JSON.parse(JSON.stringify(serializeDiagram(candidate))))
  assert.deepEqual(await interrupted.layout(data), data)
  assert.equal(starts, 2)
} finally {
  interrupted.close()
}
console.log('PASS validated ER progress, timed-out layout warning and fresh worker recovery')
