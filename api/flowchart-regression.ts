import { parseMermaidActivity, splitMermaidEdgeLine } from '../src/utils/mermaidActivity.ts'
import assert from 'node:assert/strict'
import { render, renderSvg } from './engine.ts'
import { flowchartSampleJson } from '../src/data/mockData.ts'

// The longer rejection path must not steal the affirmative branch's main axis.
const svg = await renderSvg({
  type: 'flowchart',
  nodes: [
    { id: 'd', type: 'decision', label: '是否通过' },
    { id: 'yes', type: 'process', label: '通过' },
    { id: 'no', type: 'process', label: '拒绝' },
    { id: 'retry', type: 'process', label: '重新填写' },
  ],
  edges: [
    { source: 'd', target: 'no', label: '否' },
    { source: 'no', target: 'retry' },
    { source: 'd', target: 'yes', label: '是' },
    { source: 'retry', target: 'd' },
  ],
})
const center = (id: string) => {
  const match = svg.match(new RegExp(`class="flow-node-label" data-node-id="${id}" x="([^"]+)"`))
  assert.ok(match, `Missing label: ${id}`)
  return Number(match[1])
}
assert.equal(center('d'), center('yes'))
assert.notEqual(center('d'), center('no'))
assert.match(svg, /class="flow-edge flow-edge-back" data-from="retry" data-to="d"/)

const sample = JSON.parse(flowchartSampleJson)
assert.equal(sample.edges.find((edge: { id: string }) => edge.id === 'login_e5').target, 'login_input')
const sampleSvg = await renderSvg({ ...sample, type: 'flowchart' })
assert.match(sampleSvg, /class="flow-edge flow-edge-back" data-from="login_error" data-to="login_input"/)
const labelPosition = (id: string) => {
  const match = sampleSvg.match(new RegExp(`class="flow-node-label" data-node-id="${id}" x="([^"]+)" y="([^"]+)"`))
  assert.ok(match, `Missing label: ${id}`)
  return { x: Number(match[1]), y: Number(match[2]) }
}
assert.equal(labelPosition('login_check').y, labelPosition('login_error').y)
assert.equal(labelPosition('login_check').x, labelPosition('login_home').x)
const branchPath = sampleSvg.match(/data-from="login_check" data-to="login_error" d="([^"]+)"/)
assert.ok(branchPath)
assert.equal((branchPath[1].match(/ L /g) || []).length, 1, 'Error branch must be a straight line')
const returnPath = sampleSvg.match(/data-from="login_error" data-to="login_input" d="([^"]+)"/)
assert.ok(returnPath)
assert.equal((returnPath[1].match(/ L /g) || []).length, 2, 'Retry must have only one bend')
console.log('PASS affirmative main axis, retry loop, horizontal error branch, and compact return path')

const login = `flowchart TD
    A[开始] --> B[输入账号密码]
    B --> C{格式校验通过?}
    C -- 否 --> B
    C -- 是 --> D{账号密码正确?}
    D -- 是 --> E[登录成功]
    D -- 否 --> F[提示登录失败]
    E --> G[结束]
    F --> G`
const pasted = login.replaceAll('\n ', '\\\n&#x20;')
for (const text of [login, pasted, pasted.replaceAll('\n', '\r\n'), login.replace(/-- (是|否) -->/g, '-->|$1|')]) {
  const flow = parseMermaidActivity(text)
  assert.ok(flow)
  assert.deepEqual(flow.nodes.map(n => n.nodeType), ['start', 'action', 'decision', 'decision', 'action', 'action', 'end'])
  const index = (id: string) => flow.nodes.findIndex(n => n.id === id)
  assert.deepEqual(flow.edges.map(e => [index(e.source), index(e.target), e.guard ?? '']), [
    [0, 1, ''], [1, 2, ''], [2, 1, '否'], [2, 3, '是'], [3, 4, '是'], [3, 5, '否'], [4, 6, ''], [5, 6, ''],
  ])
}
assert.deepEqual(splitMermaidEdgeLine('A[显示 --> 符号] -- 校验失败 --> B -->|通过| C'), {
  parts: ['A[显示 --> 符号]', 'B', 'C'], guards: ['校验失败', '通过'],
})
assert.equal(parseMermaidActivity('flowchart TD\nA --> B\nB -- 否 -->'), null)
assert.equal(parseMermaidActivity('flowchart TD\nA[开始审核] --> B[结束] --> C')?.nodes[1].nodeType, 'action')
const imported = (await render({ mermaid: pasted, format: 'svg' })).data.toString()
assert.match(imported, /flow-shape flow-start/)
assert.match(imported, /flow-shape flow-end/)
assert.equal(imported.match(/<path class="flow-edge/g)?.length, 8)
const retry = imported.match(/flow-edge-back"[^>]* d="M ([\d.-]+) [\d.-]+ L ([\d.-]+)/)
assert.ok(retry && Math.abs(Number(retry[1]) - Number(retry[2])) <= 40)
const merge = imported.match(/flow-edge-merge"[^>]* d="([^"]+)"/)
assert.ok(merge && merge[1].split(' L ').length === 3)
console.log('PASS copied Mermaid, both condition styles, terminal shapes, local retry and separate end ports')
