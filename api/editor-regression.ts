import assert from 'node:assert/strict'
import { TAB_KEYS, configsToJson, jsonToConfigs, parseConfigPatch, parseDiagram } from '../src/utils/configSerialize.ts'
import { parseMermaidActivity } from '../src/utils/mermaidActivity.ts'
import { needsErLayout } from '../src/utils/erPlacement.ts'
import { erSystemJson, flowchartSampleJson } from '../src/data/mockData.ts'
import { erDrawio } from '../src/utils/drawioExport.ts'
import { erScene } from '../src/utils/erScene.ts'

import { parseMermaidClass, parseMermaidSequence, parseMermaidDeployment } from '../src/utils/mermaidUml.ts'

assert.deepEqual(TAB_KEYS.slice(0, 3), ['usecase', 'structure', 'flowchart'])
const uml = parseMermaidClass(`classDiagram
Animal <|-- Dog
Dog ..|> Pet`)
assert.ok(uml)
const names = new Map(uml.classes.map(c => [c.id, c.label]))
assert.deepEqual(uml.relations.map(r => [names.get(r.source), names.get(r.target)]), [['Dog', 'Animal'], ['Dog', 'Pet']])
const seq = parseMermaidSequence(`sequenceDiagram
actor A as 用户
participant B as 系统
A->>+B: 请求
B->>B: 校验
B-->>-A: 返回`)
assert.ok(seq)
assert.deepEqual(seq.messages.map(m => m.label), ['请求', '校验', '返回'])
assert.equal(seq.messages[1].source, seq.messages[1].target)
assert.equal(seq.messages[2].messageType, 'return')
const deployment = parseMermaidDeployment(`graph TD
A[客户端] --> B
B[(数据库)] -- SQL --> C[服务]`)
assert.ok(deployment)
assert.equal(deployment.nodes.find(n => n.id === deployment.edges[0].target)?.nodeType, 'database')
assert.equal(deployment.edges[1].label, 'SQL')

const empty = { nodes: [], edges: [] }
for (const er of [null, false, 'oops', {}, [], { nodes: [] }, { edges: [] },
  { ...empty, nodes: [{ type: 'erEntity' }] },
  { ...empty, nodes: [{ id: 'a', type: 'erEntity', fields: [null] }] },
  { ...empty, nodes: Array(2).fill({ id: 'a', type: 'erEntity' }) },
  { ...empty, edges: [{ source: 'a', target: 'b' }] },
]) {
  assert.equal(jsonToConfigs(JSON.stringify({ er, class: empty })), null)
}
const original = { er: parseDiagram(erSystemJson), flowchart: parseDiagram(flowchartSampleJson) }
const patch = parseConfigPatch(JSON.stringify({ er: empty }))
assert.deepEqual(patch, { er: empty })
assert.equal({ ...original, ...patch }.flowchart, original.flowchart)
assert.deepEqual(parseConfigPatch(configsToJson(original)), original)
assert.equal(needsErLayout(original.er.nodes), false)
assert.equal(needsErLayout([{ type: 'erEntity', data: { row: 0, col: 0 } }]), false)
assert.equal(needsErLayout([{ type: 'erEntity', data: {} }]), true)
console.log('PASS invalid files, partial import, round trip and ER placement')

const flow = parseMermaidActivity('flowchart TD\nA --> B\nB{通过?} -->|是| C[完成]\nB --> A')
assert.ok(flow)
assert.equal(flow.nodes.length, 3)
assert.equal(flow.nodes[1].nodeType, 'decision')
assert.equal(flow.nodes[1].label, '通过?')
assert.equal(flow.edges[0].target, flow.edges[1].source)
assert.equal(flow.edges[1].guard, '是')
console.log('PASS forward declarations, conditions and node identity')

for (const notation of ['chen', 'entity', 'attribute', 'table'] as const) {
  const { boxes, paths } = erScene(original.er, notation)
  assert.ok(paths.length > 0 && paths.flat().every(p => Number.isFinite(p.x) && Number.isFinite(p.y)))
  assert.ok(boxes.every(b => [b.x, b.y, b.w, b.h].every(Number.isFinite)))
  const xml = erDrawio(original.er.nodes, original.er.edges, notation)
  assert.equal(xml.includes('notice_id'), notation === 'table' || notation === 'attribute')
  assert.equal(xml.includes('rhombus'), notation === 'chen' || notation === 'attribute')
  assert.equal(xml.includes('ellipse;'), notation === 'attribute')
  assert.ok(!xml.includes('NaN'))
}
console.log('PASS four editable ER export variants')
