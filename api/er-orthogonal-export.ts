import assert from 'node:assert/strict'
import JSZip from 'jszip'
import { erSystemJson } from '../src/data/mockData.ts'
import { parseConfigPatch, serializeDiagram, type SerializedDiagram } from '../src/utils/configSerialize.ts'
import type { ErBox, Point } from '../src/utils/erPrimitives.ts'
import { collectERRelations } from '../src/utils/erRouting.ts'
import { erScene } from '../src/utils/erScene.ts'
import { legacyPreset, staleEmployeeLayout } from './er-fixtures.ts'
import { render } from './engine.ts'

function svgPaths(xml: string): Point[][] {
  // Ignore the white underlay used for line crossings.
  return Array.from(xml.matchAll(/<path d="([^"]+)" stroke="#000"/g), ([, d]) =>
    d.trim().split(/\s*[ML]\s*/).filter(Boolean).map(pair => {
      const [x, y] = pair.split(/\s+/).map(Number)
      return { x, y }
    }))
}

function drawioPaths(xml: string): Point[][] {
  return Array.from(xml.matchAll(/<mxCell\b[^>]* edge="1"[^>]*>[\s\S]*?<\/mxCell>/g), ([edge]) => {
    assert.match(edge, /edgeStyle=none;/, 'draw.io must retain explicit waypoints')
    const points = Array.from(edge.matchAll(/<mxPoint x="([^"]+)" y="([^"]+)"(?: as="([^"]+)")?\/>/g),
      ([, x, y, role]) => ({ x: Number(x), y: Number(y), role }))
    return [points.find(p => p.role === 'sourcePoint')!, ...points.filter(p => !p.role),
      points.find(p => p.role === 'targetPoint')!]
  })
}

async function visioPaths(data: Buffer, boxes: ErBox[]): Promise<Point[][]> {
  const zip = await JSZip.loadAsync(data)
  const xml = await zip.file('visio/pages/page1.xml')!.async('string')
  const shapes = new Map(Array.from(xml.matchAll(/<Shape\b[^>]*NameU="([^"]*)"[^>]*>[\s\S]*?<\/Shape>/g),
    ([shape, name]) => [name, shape]))
  const cell = (s: string, key: string) => Number(s.match(new RegExp(`<Cell N="${key}" V="([^"]+)"`))?.[1])
  // Recover page coordinates relative to an entity, independent of page margins.
  const index = boxes.findIndex(b => b.kind === 'rectangle' && b.nodeId)
  const ref = shapes.get('Node' + index)!
  const { x, y, w, h } = boxes[index]
  const originX = x + w / 2 - 96 * cell(ref, 'PinX')
  const originY = y + h / 2 + 96 * cell(ref, 'PinY')
  const lines: Point[][] = []
  for (const [name, shape] of shapes) {
    if (!name.startsWith('Connector')) continue
    const left = cell(shape, 'PinX') - cell(shape, 'LocPinX')
    const bottom = cell(shape, 'PinY') - cell(shape, 'LocPinY')
    lines.push(Array.from(shape.matchAll(/<Row T="(?:MoveTo|LineTo)"[^>]*>.*?<\/Row>/g), ([row]) => ({
      x: originX + 96 * (left + cell(row, 'X')),
      y: originY - 96 * (bottom + cell(row, 'Y')),
    })))
  }
  return lines
}

function onBorder(p: Point, box: ErBox) {
  const dx = Math.abs(p.x - box.x - box.w / 2) - box.w / 2
  const dy = Math.abs(p.y - box.y - box.h / 2) - box.h / 2
  return Math.abs(Math.max(dx, dy)) < 0.025
}

async function check(name: string, input: object, count: number) {
  const output = await render({ ...input, format: 'json' })
  const config = parseConfigPatch(output.data.toString())!.er!
  const { boxes, paths } = erScene(config, 'chen')
  for (const { data } of config.edges) {
    if (!Array.isArray(data?.line)) continue
    const line = data.line
    for (let j = 1; j < line.length; j++) {
      const [x, y] = line[j], [px, py] = line[j - 1]
      assert.ok((x === px) !== (y === py), name + ' JSON should contain only orthogonal segments')
    }
  }
  const byId = new Map(boxes.filter(b => b.nodeId).map(b => [b.nodeId, b]))
  const diamonds = config.nodes.filter(n => n.type === 'erDiamond').map(n => ({ id: n.id, label: n.data.label }))
  const { relations } = collectERRelations(diamonds, config.edges)
  assert.equal(relations.length, count, name)
  const [svg, drawio, vsdx] = await Promise.all(['svg', 'drawio', 'vsdx'].map(format => render({ ...input, format })))
  const formats = {
    scene: paths,
    svg: svgPaths(svg.data.toString()),
    drawio: drawioPaths(drawio.data.toString()),
    visio: await visioPaths(vsdx.data, boxes),
  }
  for (const [format, lines] of Object.entries(formats)) {
    assert.equal(lines.length, count, name + ' ' + format)
    lines.forEach((line, i) => {
      const { id, srcId, tgtId } = relations[i]
      const key = `${name} ${format} ${id}`
      assert.ok(line.length >= 2, key)
      assert.equal(line.length, paths[i].length, key)
      assert.ok(onBorder(line[0], byId.get(srcId)!), key + ' source')
      assert.ok(onBorder(line.at(-1)!, byId.get(tgtId)!), key + ' target')
      line.forEach(({ x, y }, j) => {
        // Visio rounds each cell to 0.0001 in. One point uses four cells.
        const tolerance = format === 'visio' ? 0.025 : 1e-6
        assert.ok(Math.abs(x - paths[i][j].x) < tolerance && Math.abs(y - paths[i][j].y) < tolerance,
          `${key} point ${j} differs from scene`)
        if (!j) return
        const prev = line[j - 1]
        assert.ok((x === prev.x) !== (y === prev.y), `${key} invalid segment (${prev.x},${prev.y}) → (${x},${y})`)
      })
    })
  }
  console.log(`PASS ${name} (${count} ER paths) in SVG, draw.io and Visio`)
  return paths
}

await check('employee', { type: 'er', ...JSON.parse(erSystemJson) }, 9)
await check('legacy employee', { type: 'er', ...serializeDiagram(legacyPreset()) }, 8)
// Read JSON before re-import, so a later layout pass cannot mask stale exported coordinates.
const fixture = staleEmployeeLayout()
const stale = { type: 'er', ...serializeDiagram(fixture) }
const result = await render({ ...stale, format: 'json' })
const repaired: SerializedDiagram = JSON.parse(result.data.toString()).er
const expected = erScene(fixture, 'chen')
assert.equal(repaired.nodes.length, 20)
assert.ok(repaired.nodes.some(n => {
  const before = stale.nodes.find(b => b.id === n.id)!
  return n.x !== before.x || n.y !== before.y
}), 'Automatic JSON layout must replace the stale employee coordinates')
for (const { id, type, x, y } of repaired.nodes) {
  const box = expected.boxes.find(b => b.nodeId === id)!
  const center = type === 'erDiamond'
  assert.deepEqual([x, y], center ? [box.x + box.w / 2, box.y + box.h / 2] : [box.x, box.y],
    `${id}: exported JSON must use the repaired coordinates`)
}
const raw = await render({ ...stale, format: 'json', layout: false })
assert.deepEqual(JSON.parse(raw.data.toString()).er.nodes, stale.nodes, 'Data-only export must not overwrite saved coordinates')
const repairedPaths = await check('employee with stale coordinates', stale, 8)
assert.deepEqual(repairedPaths, expected.paths)
assert.ok(repairedPaths.every(line => line.length === 2), 'Employee relationships must be direct after reflow')

for (const n of [4, 7, 10]) {
  const sql = 'CREATE TABLE hub(id INT PRIMARY KEY);\n' + Array.from({ length: n }, (_, i) =>
    `CREATE TABLE branch_${i}(id INT PRIMARY KEY, hub_id INT REFERENCES hub(id));`).join('\n')
  await check('SQL star ' + n, { sql }, n)
}

// Old layouts could store oblique boundary-to-boundary rays, or a diagonal
// between two valid, centered terminal segments. Preserve valid custom bends.
function savedRoute(line: number[][]) {
  return {
    type: 'er',
    nodes: [
      { id: 'a', type: 'erEntity', label: 'A', x: 0, y: 0 },
      { id: 'b', type: 'erEntity', label: 'B', x: 400, y: 200 },
      { id: 'dia_owns', type: 'erDiamond', label: '拥有', x: 260, y: 122 },
    ],
    edges: [{ id: 'e_owns', source: 'a', target: 'b', data: { line } }],
  }
}
await check('saved diagonal', savedRoute([[104, 44], [416, 200]]), 1)
await check('diagonal middle', savedRoute([[120, 22], [205, 22], [315, 222], [400, 222]]), 1)
const fractional = savedRoute([[120, 22], [180, 22], [180.25, 222], [400, 222]])
await check('subpixel diagonal', fractional, 1)
const unchanged = await render({ ...fractional, format: 'json', layout: false })
assert.deepEqual(JSON.parse(unchanged.data.toString()).er.edges[0].data.line, fractional.edges[0].data.line)
const bends = [[120, 22], [180, 22], [180, 222], [400, 222]]
const [line] = await check('manual bends', savedRoute(bends), 1)
assert.deepEqual(line.map(p => [p.x, p.y]), bends)

// Only the attribute view permits diagonal segments. Editable formats must
// preserve both the unrounded spoke endpoints and the manually moved apex.
const moved = {
  type: 'er', notation: 'attribute',
  nodes: [
    { id: 'a', type: 'erEntity', label: '用户', attributeOffset: { x: -22.75, y: 43.5 }, fields: [
      { name: 'id', pk: true, attributeOffset: { x: -24.25, y: -10 } }, { name: 'email' }, { name: 'name' },
    ] },
    { id: 'b', type: 'erEntity', label: '订单', fields: [{ name: 'user_id', fk: true }] },
    { id: 'dia_order', type: 'erDiamond', label: '下单', attributeOffset: { x: 5, y: 104.25 } },
  ],
  edges: [{ id: 'e1', source: 'a', target: 'dia_order' }, { id: 'e2', source: 'dia_order', target: 'b' }],
}
const data = await render({ ...moved, format: 'json' })
const document = parseConfigPatch(data.data.toString())!.er!
assert.deepEqual(serializeDiagram(document).nodes, moved.nodes)
const radial = erScene(document, 'attribute')
const [drawio, vsdx] = await Promise.all(['drawio', 'vsdx'].map(format => render({ ...moved, format })))
for (const paths of [drawioPaths(drawio.data.toString()), await visioPaths(vsdx.data, radial.boxes)]) {
  assert.equal(paths.length, 5)
  for (const [i, path] of paths.entries()) {
    assert.equal(path.length, i === 4 ? 3 : 2)
    for (const [j, pt] of path.entries()) {
      const expected = radial.paths[i][j]
      assert.ok(Math.hypot(pt.x - expected.x, pt.y - expected.y) < 0.03)
    }
  }
}
console.log('PASS manual attribute geometry across JSON, draw.io and Visio')
