import assert from 'node:assert/strict'
import JSZip from 'jszip'
import { CATALOG } from './catalog.ts'
import { renderVsdx, type DiagramSpec, type ERNotation } from './engine.ts'

function cell(xml: string, name: string) {
  return xml.match(new RegExp(`<Cell N="${name}" V="([^"]+)"`))?.[1]
}

function near(actual: number, expected: number) {
  // ShapeSheet 坐标是英寸，序列化到小数点后四位。
  assert.ok(Math.abs(actual - expected) <= 0.0002, `${actual} ≠ ${expected}`)
}

async function page(spec: DiagramSpec, notation?: ERNotation) {
  const { buffer } = await renderVsdx(spec, notation)
  const zip = await JSZip.loadAsync(buffer)
  const xml = await zip.file('visio/pages/page1.xml')!.async('string')
  const shapes = new Map(Array.from(xml.matchAll(/<Shape\b[^>]*NameU="([^"]*)"[^>]*>[\s\S]*?<\/Shape>/g),
    match => [match[1], match[0]]))
  assert.ok(shapes.size)
  for (const shape of shapes.values()) {
    near(Number(cell(shape, 'LocPinX')), Number(cell(shape, 'Width')) / 2)
    near(Number(cell(shape, 'LocPinY')), Number(cell(shape, 'Height')) / 2)
  }
  function get(name: string) {
    const shape = shapes.get(name)
    assert.ok(shape, `${spec.type} 缺少 ${name}`)
    return shape
  }
  return {
    get, all: [...shapes.values()],
    x: (name: string) => Number(cell(get(name), 'PinX')),
    y: (name: string) => Number(cell(get(name), 'PinY')),
  }
}

for (const [relationType, arrow, pattern] of [
  ['association', '3', '1'], ['dependency', '3', '2'],
  ['inheritance', '16', '1'], ['implementation', '16', '2'],
  ['composition', undefined, '1'], ['aggregation', undefined, '1'],
] as const) {
  const p = await page({
    ...CATALOG.class.example,
    edges: [{
      source: 'dog', target: 'animal', label: '关系',
      data: { relationType, sourceMultiplicity: '1..7', targetMultiplicity: '3..*' },
    }],
  })
  const line = p.get('Connectore0')
  assert.equal(cell(line, 'EndArrow'), arrow)
  assert.equal(cell(line, 'LinePattern'), pattern)
  // 连接线必须止于边框，否则箭头会被节点盖住。
  const halfHeight = (name: string) => Number(cell(p.get(name), 'Height')) / 2
  const top = p.y('Nodeanimal') - halfHeight('Nodeanimal')
  const bottom = p.y('Nodedog') + halfHeight('Nodedog')
  near(p.y('Connectore0') + halfHeight('Connectore0'), top)
  near(p.y('Connectore0') - halfHeight('Connectore0'), bottom)
  if (!arrow) {
    const diamond = p.get('Nodee0-diamond')
    assert.equal(cell(diamond, 'FillForegnd'), relationType === 'composition' ? '#000000' : '#FFFFFF')
    near(p.y('Nodee0-diamond') - Number(cell(diamond, 'Width')) / 2, bottom)
  }
  assert.match(p.get('Nodee0-source'), /<Text>1\.\.7<\/Text>/)
  assert.match(p.get('Nodee0-target'), /<Text>3\.\.\*<\/Text>/)
  assert.ok(bottom < p.y('Nodee0-source') && p.y('Nodee0-source') < p.y('Connectore0'))
  assert.ok(top > p.y('Nodee0-target') && p.y('Nodee0-target') > p.y('Connectore0'))
  assert.ok(p.get('Nodee0-label').includes('关系'))
}

const messages = await page({
  ...CATALOG.sequence.example,
  edges: ['sync', 'async', 'return', 'return'].map((messageType, i) => ({
    source: i < 2 ? 'p_user' : 'p_sys', target: i === 2 ? 'p_user' : 'p_sys',
    label: messageType, data: { messageType },
  })),
})
for (const [i, arrow, pattern] of [[0, '4', '1'], [1, '3', '1'], [2, '3', '2'], [3, '3', '2']] as const) {
  const line = messages.get(`Connectorm${i}`)
  assert.equal(cell(line, 'LinePattern'), pattern)
  assert.equal(cell(line, 'EndArrow'), arrow)
  assert.equal(line.match(/T="LineTo"/g)?.length, i === 3 ? 3 : 1)
  assert.ok(messages.y(`Nodemsg${i}`) > messages.y(`Connectorm${i}`))
}
for (const id of ['p_user', 'p_sys']) near(messages.x('Node' + id), messages.x('Connectorlife-' + id))
near(messages.x('Connectorm0'), (messages.x('Nodep_user') + messages.x('Nodep_sys')) / 2)

const activity = await page({
  type: 'activity',
  nodes: ['start', 'fork', 'action', 'action', 'join', 'decision', 'end'].map((type, i) => ({ id: 'n' + i, type, label: type })),
  edges: [[0, 1], [1, 2], [1, 3], [2, 4], [3, 4], [4, 5], [5, 6], [5, 1]].map(([s, t]) => ({
    source: 'n' + s, target: 'n' + t, data: s === 5 ? { guard: t === 6 ? '通过 & 记录' : '重试' } : {},
  })),
})
assert.ok(activity.get('Nodee6-label').includes('[通过 &amp; 记录]'))
assert.ok(activity.get('Nodee7-label').includes('[重试]'))
assert.equal(activity.all.filter(shape => cell(shape, 'EndArrow') === '4').length, 8)
assert.match(activity.get('Noden5'), /T="RelMoveTo"[^>]*><Cell N="X" V="0.5"/)
for (const name of ['Noden1', 'Noden4']) {
  const bar = activity.get(name)
  assert.equal(cell(bar, 'FillForegnd'), '#000000')
  assert.ok(Number(cell(bar, 'Width')) > 10 * Number(cell(bar, 'Height')))
}
assert.equal(cell(activity.get('Noden0'), 'FillForegnd'), '#000000')
near(activity.x('Noden6'), activity.x('Noden6-dot'))
near(activity.y('Noden6'), activity.y('Noden6-dot'))

const manualFlow = await page({
  type: 'flowchart',
  nodes: [
    { id: 'doc', type: 'process', flowShape: 'document', label: '回执', x: -140, y: 100 },
    { id: 'sub', type: 'process', flowShape: 'subprocess', label: '归档', x: 140, y: 100 },
  ],
  edges: [{ source: 'doc', target: 'sub', data: { sourceSide: 'right', targetSide: 'left' } }],
})
near(manualFlow.y('Nodedoc'), manualFlow.y('Nodesub'))
assert.ok(manualFlow.x('Nodedoc') < manualFlow.x('Nodesub'))
assert.ok((manualFlow.get('Nodedoc').match(/T="RelLineTo"/g)?.length ?? 0) > 10)
assert.equal(manualFlow.get('Nodesub').match(/T="RelMoveTo"/g)?.length, 3)

const flow = await page({
  type: 'flowchart',
  nodes: [
    { id: 'start', type: 'start' }, { id: 'input', type: 'process', label: '输入账号密码' },
    { id: 'check', type: 'decision', label: '格式校验通过？' }, { id: 'end', type: 'end' },
  ],
  edges: [
    { source: 'start', target: 'input' }, { source: 'input', target: 'check' },
    { source: 'check', target: 'input', label: '否' }, { source: 'check', target: 'end', label: '是' },
  ],
})
const back = flow.get('Connectore2')
assert.equal(back.match(/T="LineTo"/g)?.length, 3)
assert.equal(cell(back, 'EndArrow'), '4')
assert.ok(flow.get('Nodebranch2').includes('否'))
const turns = Array.from(back.matchAll(/<Row T="(?:MoveTo|LineTo)"[^>]*>.*?<\/Row>/g), match => ({
  x: flow.x('Connectore2') - Number(cell(back, 'LocPinX')) + Number(cell(match[0], 'X')),
  y: flow.y('Connectore2') - Number(cell(back, 'LocPinY')) + Number(cell(match[0], 'Y')),
}))
near(turns[0].x, flow.x('Nodecheck') + Number(cell(flow.get('Nodecheck'), 'Width')) / 2)
near(turns[3].x, flow.x('Nodeinput') + Number(cell(flow.get('Nodeinput'), 'Width')) / 2)
near(turns[0].y, flow.y('Nodecheck'))
near(turns[3].y, flow.y('Nodeinput'))
assert.ok(turns[1].x > turns[0].x && turns[2].x > turns[3].x)

// A use case connector must touch the drawn hand, including when saved positions override layout.
for (const moved of [false, true]) {
  const example = structuredClone(CATALOG.usecase.example)
  if (moved) example.nodes[1].views = { main: { x: 320, y: 187 } }
  const diagram = await page(example)
  const line = diagram.get('Connectore1')
  const arm = diagram.get('Nodea1').match(/<Row T="RelLineTo"[^>]*><Cell N="X" V="1"\/><Cell N="Y" V="([^"]+)"/)
  assert.ok(arm)
  const ends = Array.from(line.matchAll(/<Row T="(?:MoveTo|LineTo)"[^>]*>.*?<\/Row>/g), ([r]) => ({
    x: diagram.x('Connectore1') - Number(cell(line, 'LocPinX')) + Number(cell(r, 'X')),
    y: diagram.y('Connectore1') - Number(cell(line, 'LocPinY')) + Number(cell(r, 'Y')),
  }))
  assert.equal(cell(line, 'EndArrow'), '4')
  near(ends[0].x, diagram.x('Nodea1') + Number(cell(diagram.get('Nodea1'), 'Width')) / 2)
  near(ends[0].y, diagram.y('Nodea1') + (Number(arm[1]) - .5) * Number(cell(diagram.get('Nodea1'), 'Height')))
  near(ends.at(-1)!.x, diagram.x('Nodeu1') - Number(cell(diagram.get('Nodeu1'), 'Width')) / 2)
  near(ends.at(-1)!.y, diagram.y('Nodeu1'))
}

const compact = await page(CATALOG.er.example, 'attribute')
assert.equal(compact.all.filter(s => cell(s, 'Style') === '4' && s.includes('<Text>id</Text>')).length, 2)
const typed = structuredClone(CATALOG.er.example)
for (const n of typed.nodes) n.views = { attribute: { fieldStyle: 'type' } }
const er = await page(typed, 'attribute')
const underlined = er.all.filter(shape => cell(shape, 'Style') === '4')
const dashed = er.all.filter(shape => cell(shape, 'LinePattern') === '2')
assert.equal(underlined.length, 2)
assert.ok(underlined.every(shape => shape.includes('<Text>id: INT</Text>')))
assert.equal(dashed.length, 1)
const foreign = er.all.find(shape => shape.includes('<Text>user_id: INT</Text>'))!
near(Number(cell(dashed[0], 'PinX')), Number(cell(foreign, 'PinX')))
const both = await page({
  type: 'er', nodes: [{ id: 't', type: 'erEntity', label: '关联表', fields: [{ name: 'key', pk: true, fk: true }] }], edges: [],
}, 'attribute')
assert.equal(both.all.filter(s => cell(s, 'Style') === '4').length, 1)
assert.equal(both.all.filter(s => cell(s, 'LinePattern') === '2').length, 1)

for (const type of ['usecase', 'entity'] as const) {
  const spec = structuredClone(CATALOG[type].example)
  spec.nodes.push({ id: 'orphan', type: type === 'entity' ? 'ellipse' : 'usecase', label: '未连接节点' })
  assert.ok((await page(spec)).get('Nodeorphan').includes('未连接节点'))
}
console.log('PASS Visio 页面定位、类图关系与多重性、时序消息、活动节点与守卫、流程图回边、ER 主外键')
