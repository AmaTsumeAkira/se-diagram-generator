import assert from 'node:assert/strict'
import { erSystemJson } from '../src/data/mockData.ts'
import { isPresetPlacement } from '../src/data/erPresetPlacement.ts'
import type { DiagramConfig } from '../src/types/diagram.ts'
import { render } from './engine.ts'
import { compactChenLayout } from '../src/utils/erCompactLayout.ts'
import { configToERState, erToJson, layoutErState } from '../src/utils/erEditor.ts'
import { parseConfigPatch, parseDiagram } from '../src/utils/configSerialize.ts'
import type { ErBox, Point } from '../src/utils/erPrimitives.ts'
import { erScene } from '../src/utils/erScene.ts'
import { legacyPreset, staleEmployeeLayout } from './er-fixtures.ts'

const near = (a: number, b: number) => Math.abs(a - b) < 0.01
const center = ({ x, y, w, h }: ErBox) => ({ x: x + w / 2, y: y + h / 2 })
function onBorder(point: Point, box: ErBox) {
  const { x, y } = center(box)
  const dx = Math.abs(point.x - x), dy = Math.abs(point.y - y)
  return (near(dx, box.w / 2) && dy <= box.h / 2 + 0.01) || (near(dy, box.h / 2) && dx <= box.w / 2 + 0.01)
}

function checkEmployeeLayout(config: DiagramConfig, count: number) {
  const before = structuredClone(config)
  const { boxes, paths } = erScene(config, 'chen')
  assert.deepEqual(config, before, 'Rendering must leave persisted data and history unchanged')
  assert.equal(paths.length, count)
  assert.equal(boxes.filter(b => b.kind === 'diamond').length, count)
  assert.equal(boxes.filter(b => b.label === '1').length, count)
  assert.equal(boxes.filter(b => b.label === 'N').length, count)
  assert.equal(boxes.filter(b => b.kind === 'rectangle' && b.nodeId).length, 12)
  assert.equal(boxes.some(b => b.label === '签发'), count === 9)
  const frames = boxes.filter(b => b.dashed && b.kind === 'rectangle')
  assert.equal(frames.length, 1)
  const [frame] = frames
  const inside = (b: ErBox) => b.x > frame.x && b.x + b.w < frame.x + frame.w &&
    b.y > frame.y && b.y + b.h < frame.y + frame.h
  const outside = (b: ErBox) => b.x > frame.x + frame.w || b.x + b.w < frame.x ||
    b.y > frame.y + frame.h || b.y + b.h < frame.y
  for (const box of boxes) {
    if (box.nodeId) {
      const member = box.nodeId === 'ent_sysconfig' || box.nodeId === 'ent_token'
      assert.ok(member ? inside(box) : outside(box), `${box.nodeId} is on the wrong side of the configuration frame`)
    } else if (box.label === '1' || box.label === 'N') {
      assert.ok(inside(box) || outside(box), 'Cardinalities must not overlap group borders')
    }
  }
  const byId = new Map(boxes.filter(b => b.nodeId).map(b => [b.nodeId!, b]))
  const at = (id: string) => center(byId.get(id)!)
  const admin = at('ent_admin'), employee = at('ent_employee')
  const top = at('ent_notice'), bottom = at('ent_meeting')
  assert.ok(top.y < admin.y && admin.y < bottom.y && near(top.x, admin.x) && near(bottom.x, admin.x),
    'Notice, admin and meeting must form one vertical column')
  const leaves = ['ent_dept', 'ent_position', 'ent_salary', 'ent_todo', 'ent_message', 'ent_favorite'].map(at)
  assert.ok(leaves.every(p => p.x > admin.x), 'The employee component belongs to the right of the admin')
  const rows = [-1, 0, 1].map(sign => leaves.filter(p =>
    (near(p.y, employee.y) ? 0 : Math.sign(p.y - employee.y)) === sign).sort((a, b) => a.x - b.x))
  for (const row of rows) {
    assert.equal(row.length, 2)
    assert.ok(near(row[0].y, row[1].y) && row[0].x < employee.x && row[1].x > employee.x)
  }
  assert.ok(rows[1][0].x < rows[0][0].x && rows[1][1].x > rows[0][1].x)
  assert.ok(rows[1][0].x < rows[2][0].x && rows[1][1].x > rows[2][1].x)

  const ports = new Set<string>()
  for (const diamond of boxes.filter(b => b.kind === 'diamond')) {
    const source = byId.get(config.edges.find(e => e.target === diamond.nodeId)!.source)!
    const target = byId.get(config.edges.find(e => e.source === diamond.nodeId)!.target)!
    const matches = paths.filter(path => onBorder(path[0], source) && onBorder(path.at(-1)!, target) ||
      onBorder(path[0], target) && onBorder(path.at(-1)!, source))
    assert.equal(matches.length, 1, `${diamond.nodeId}: one attachment at each entity boundary`)
    const points = matches[0], a = points[0], b = points.at(-1)!
    const dx = b.x - a.x, dy = b.y - a.y
    assert.equal(points.length, 2, `${diamond.nodeId}: no elbow on a straight relationship`)
    assert.ok((dx === 0) !== (dy === 0), 'One nonzero horizontal or vertical segment')
    if (source.nodeId === 'ent_employee') ports.add([a.x, a.y].join(','))
    if (target.nodeId === 'ent_employee') ports.add([b.x, b.y].join(','))
    const mid = center(diamond)
    assert.ok(near(mid.x, (a.x + b.x) / 2) && near(mid.y, (a.y + b.y) / 2),
      `${diamond.nodeId}: diamond should bisect the visible segment`)
  }
  assert.equal(ports.size, 6, 'Each employee relationship needs a separate port')
  console.log('PASS employee preset, vertical admin chain and six straight radial relationships', count)
}

const noFields = legacyPreset()
for (const node of noFields.nodes) delete node.data.fields
assert.ok(isPresetPlacement(noFields), 'Early presets had no column metadata')
const movedCell = parseDiagram(erSystemJson)
movedCell.nodes.find(n => n.id === 'ent_admin')!.data.row = 4
assert.ok(!isPresetPlacement(movedCell))
const movedDiamond = parseDiagram(erSystemJson)
Object.assign(movedDiamond.nodes.find(n => n.id === 'dia_organize')!.data, { x: 0, y: 0 })
assert.ok(!isPresetPlacement(movedDiamond))
const rewired = legacyPreset()
rewired.edges.find(e => e.source === 'dia_belong')!.target = 'ent_admin'
assert.ok(!isPresetPlacement(rewired))

const current = parseDiagram(erSystemJson), legacy = legacyPreset()
assert.ok(isPresetPlacement(current))
assert.ok(isPresetPlacement(legacy))
checkEmployeeLayout(current, 9)
checkEmployeeLayout(legacy, 8)
checkEmployeeLayout(staleEmployeeLayout(), 8)

// Old center selection persisted only entity coordinates. Neither IDs, absolute
// positions nor which component was declared first should determine the repair.
const shifted = staleEmployeeLayout()
shifted.nodes.reverse()
for (const { type, data } of shifted.nodes) {
  if (type === 'erDiamond') {
    delete data.x
    delete data.y
  } else {
    data.x! += 320
    data.y! -= 110
    if (data.group) data.group = '独立模块'
  }
}
const renamed: DiagramConfig = JSON.parse(JSON.stringify(shifted).replaceAll('ent_', 'table_').replaceAll('dia_', 'link_'))
const restored = compactChenLayout(renamed)!
assert.ok(restored)
assert.ok(restored.edges.every(e => Array.isArray(e.data?.line) && e.data.line.length === 2))
const xOf = (id: string) => restored.nodes.find(n => n.id === id)!.data.x!
assert.ok(xOf('table_admin') < xOf('table_employee'))
assert.ok(Math.abs(xOf('table_token') - xOf('table_sysconfig')) < 200)
const pinnedCard = structuredClone(renamed)
pinnedCard.edges[0].data = { ...pinnedCard.edges[0].data, sourceCardAt: { x: 20, y: 40 } }
assert.equal(compactChenLayout(pinnedCard), undefined, 'Never override manual label anchors')

for (const input of [staleEmployeeLayout(), current]) {
  const draft = configToERState(input)
  draft.entities[0].fieldsText = 'draft_id INT PK\n\n'
  const expected = erScene(input, 'chen')
  for (const center of ['ent_employee', 'ent_admin']) {
    const pinned = layoutErState(draft, center)
    assert.equal(pinned.entities[0].fieldsText, draft.entities[0].fieldsText)
    assert.ok(pinned.relationships.every(r => r.line?.length === 2), 'Center selection must pin separate ports')
    const applied = parseDiagram(erToJson(pinned))
    assert.deepEqual(erScene(applied, 'chen').paths, expected.paths)
    const auto = layoutErState(configToERState(applied), 'auto')
    assert.ok(auto.relationships.every(r => !r.line && !r.sourceCardAt && !r.targetCardAt))
    assert.deepEqual(erScene(parseDiagram(erToJson(auto)), 'chen').paths, expected.paths)
  }
}
console.log('PASS split groups with renamed tables and manual center selection through Apply and reload')

// Department is a leaf. The free-placement search must keep its chosen center
// and the two configuration tables together, without relying on display repair.
const peripheral = parseDiagram(erToJson(layoutErState(configToERState(current), 'ent_dept')))
assert.equal(compactChenLayout(peripheral), undefined, 'Do not override a selected peripheral center')
const freeScene = erScene(peripheral, 'chen')
const moduleBox = freeScene.boxes.find(b => b.dashed)!
const surrounded = freeScene.boxes.filter(b => b.nodeId && b.x < moduleBox.x + moduleBox.w &&
  b.x + b.w > moduleBox.x && b.y < moduleBox.y + moduleBox.h && b.y + b.h > moduleBox.y)
assert.deepEqual(surrounded.map(b => b.nodeId).sort(), ['ent_sysconfig', 'ent_token'])
assert.ok(freeScene.paths.every(path => path.every((p, i) =>
  i === 0 || near(p.x, path[i - 1].x) || near(p.y, path[i - 1].y))))

const moved = legacyPreset()
moved.nodes.find(n => n.id === 'ent_admin')!.data.x = 127
assert.ok(!isPresetPlacement(moved))
const manualScene = erScene(moved, 'chen')
for (const { id, data } of moved.nodes.filter(n => n.type === 'erEntity')) {
  const box = manualScene.boxes.find(b => b.nodeId === id)!
  assert.deepEqual([box.x, box.y], [data.x, data.y], 'A manual coordinate change must preserve the entire custom placement')
}

const routed = legacyPreset()
const points = [[161, 200], [161, 145], [140, 145], [140, 84]]
routed.edges = routed.edges.filter(e => e.source !== 'dia_publish_notice' && e.target !== 'dia_publish_notice')
routed.edges.push({ id: 'e_publish_notice', source: 'ent_admin', target: 'ent_notice', data: { line: points } })
assert.ok(!isPresetPlacement(routed))
assert.ok(erScene(routed, 'chen').paths.some(path => JSON.stringify(path.map(p => [p.x, p.y])) === JSON.stringify(points)),
  'Preserve a user-supplied route even if every entity retains its original position')
console.log('PASS custom coordinates and manual routes remain authoritative')

function graph(edges: [number, number][]) {
  const nodes = [...new Set(edges.flat())].reverse().map(i => ({
    id: 'tbl_' + i, type: 'erEntity', label: i % 3 === 0 ? '业务名称比较长的实体' + i : 'Data' + i,
  }))
  return parseConfigPatch(JSON.stringify({ er: {
    nodes, edges: edges.map(([a, b], i) => ({
      source: 'tbl_' + a, target: 'tbl_' + b, id: 'fk_' + i, label: '拥有',
    })).reverse(),
  } }))!.er!
}

function checkOrthogonal(paths: Point[][]) {
  for (const line of paths) {
    assert.ok(line.length >= 2 && line.length <= 4, 'At most two bends per branch')
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i]
      assert.ok((a.x === b.x) !== (a.y === b.y), 'Each segment must be horizontal or vertical')
    }
  }
}

function expectCompact(input: DiagramConfig) {
  const layout = compactChenLayout(input)
  assert.ok(layout)
  const scene = erScene(layout, 'chen')
  assert.equal(scene.paths.length, input.edges.length / 2)
  checkOrthogonal(scene.paths)
  const obstacles = scene.boxes.filter(b => b.nodeId || ['1', 'N'].includes(b.label))
  for (const [i, a] of obstacles.entries()) {
    for (const b of obstacles.slice(0, i)) {
      assert.ok(a.x >= b.x + b.w || b.x >= a.x + a.w || a.y >= b.y + b.h || b.y >= a.y + a.h,
        'Entities, diamonds and cardinalities must not overlap')
    }
  }
  const applied = parseDiagram(erToJson(configToERState(layout)))
  assert.deepEqual(erScene(applied, 'chen').paths, scene.paths)
  assert.deepEqual(erScene(applied, 'chen').boxes, scene.boxes)
  return scene
}

for (let n = 3; n <= 12; n++) {
  const star = graph(Array.from({ length: n }, (_, i) => i % 2 ? [0, i + 1] : [i + 1, 0]))
  const scene = expectCompact(star)
  if (n <= 6) assert.ok(scene.paths.every(path => path.length === 2), 'Small stars need no bends')
  const ports = scene.paths.flatMap(path => [path[0], path.at(-1)!])
  assert.equal(new Set(ports.map(p => [p.x, p.y].join(','))).size, 2 * n, 'All branches use distinct ports')
  const entities = scene.boxes.filter(box => box.kind === 'rectangle')
  const hub = center(entities.find(box => box.nodeId === 'tbl_0')!)
  const leaves = entities.filter(box => box.nodeId !== 'tbl_0').map(center)
  assert.ok(leaves.some(p => p.y < hub.y) && leaves.some(p => p.y > hub.y))
  if (n >= 4) assert.ok(leaves.some(p => p.x < hub.x) && leaves.some(p => p.x > hub.x))
}
const chain = expectCompact(graph([[1, 0], [2, 1], [2, 3], [3, 4]]))
assert.ok(chain.w >= chain.h && chain.w <= chain.h * 1.5, 'Wrap a long single column to fit a Word page')
assert.ok(chain.paths.every(path => path.length === 2), 'A chain can wrap without adding elbows')
assert.ok(chain.paths.some(([a, b]) => near(a.y, b.y)) && chain.paths.some(([a, b]) => near(a.x, b.x)))
expectCompact(graph([[0,1],[1,2],[1,3],[3,4],[3,5],[4,6]]))
for (const edges of [[[0,1],[1,2],[2,0]], [[1,1],[1,0],[1,2]], [[1,0],[1,0],[1,2]]] as [number, number][][]) {
  assert.equal(compactChenLayout(graph(edges)), undefined, 'Use the obstacle router for cycles, self-links and parallel edges')
}
console.log('PASS renamed and reordered stars (3–12 spokes), chains, multi-level trees, fallback and editor round-trip')

const sql = 'CREATE TABLE station(id INT PRIMARY KEY);' +
  Array.from({ length: 7 }, (_, i) => `CREATE TABLE trip${i}(id INT PRIMARY KEY, station_id INT REFERENCES station(id));`).join('\n')
const output = await render({ sql, format: 'json' }, async () => assert.fail('The radial candidate should fit'))
const imported = parseConfigPatch(output.data.toString())!.er!
const scene = erScene(imported, 'chen')
assert.equal(scene.paths.length, 7)
checkOrthogonal(scene.paths)
assert.ok((await render({ sql, format: 'drawio' })).data.toString().includes('rhombus;'))
assert.equal((await render({ sql, format: 'svg' })).data.toString().match(/<polygon /g)?.length, 7)
console.log('PASS seven-branch SQL to JSON, direct rendering and editable diagram')
