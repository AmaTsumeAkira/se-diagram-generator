import assert from 'node:assert/strict'
import { once } from 'node:events'
import { parseDiagram, serializeDiagram } from '../src/utils/configSerialize.ts'
import { parseEditorDiagram, parseQuickFile, parseQuickFormat, parseQuickLines, quickExport } from '../src/utils/editorInput.ts'
import { isMermaidType, mermaidToJson, parseMermaidInput } from '../src/utils/mermaidInput.ts'
import { CATALOG } from './catalog.ts'
import { createApi } from './http.ts'

// Exercise the panel, Markdown file and API paths with the same labels.
const names = ['Property Manager', 'Publish "version 2"', 'C:\\data', '多行\n标签', '# 用例图', '  ', '', '中文', '👩‍💻']
const line = names.map(name => JSON.stringify(name)).join(' ')
assert.deepEqual(parseQuickLines(line), [names])
assert.deepEqual(parseQuickLines('业主   提交报修\t查看进度\r\n  \r\n管理员 派单'), [['业主', '提交报修', '查看进度'], ['管理员', '派单']])
for (const bad of ['', '   ', '"abc', '"a"suffix', 'foo "wrong\\q"', '业主 提交\n错误 "未闭合']) {
  assert.equal(parseQuickLines(bad), null)
}
for (const type of ['usecase', 'entity', 'structure'] as const) {
  const original = parseQuickFormat((type === 'structure' ? 'Repair Desk\n' : '') + line, type)!
  const result = quickExport(original, type)
  assert.equal(result.warning, undefined)
  assert.deepEqual(parseQuickFormat(result.text, type), original)
}
const markdown = '# Use Case\r\n' + line + '\r\n# 功能结构图\r\nRepair Center\r\n维修人员 处理\r\n# 类图\r\nA\n# E-R Diagram\n账户 名称'
const parsed = parseQuickFile(markdown, 'deployment')!
assert.equal(parsed.warnings.length, 1)
assert.deepEqual(parsed.configs.usecase!.nodes.map(n => n.data.label), names)
assert.equal(parsed.configs.structure!.nodes[0].data.label, 'Repair Center')
assert.equal(parsed.configs.entity!.nodes.length, 2)
assert.equal(parseQuickFile('# 用例图\nA B\n# Use Case\nC D', 'usecase'), null)
assert.equal(parseQuickFile('# 用例图\nA B\n# 实体属性图\n"broken', 'usecase'), null)
assert.equal(parseQuickFile('A B', 'er'), null)
assert.equal(parseQuickFile('# __proto__\nA B', 'usecase'), null)
const forest = parseQuickFormat('Root\nModule Leaf', 'structure')!
forest.nodes.push({ id: 'extra', type: 'rectangle', data: { label: 'Missing?' }, position: { x: 0, y: 0 } })
assert.ok(quickExport(forest, 'structure').warning)
forest.edges.push({ id: 'x', source: 'm0_f0', target: 'extra' }) // fourth level
assert.equal(quickExport(forest, 'structure').text, '')
const orphan = parseQuickFormat('业主 申请', 'usecase')!
orphan.edges = []
assert.ok(quickExport(orphan, 'usecase').warning)
console.log('PASS quoted quick text and Markdown, preserved labels, unsupported structures and invalid imports')

const branch = [
  '%% copied diagram', '', 'sequenceDiagram', 'actor U as 业主', 'participant S as 服务',
  'loop 每次提交', 'U->>S: 申请报修', 'alt 已受理', 'S-->>U: 工单号', 'else 重复提交',
  'S-->>U: 已登记', 'end', 'end', 'Note over S: 保存记录',
].join('\r\n')
const seq = parseMermaidInput('sequence', branch, 'en')!
assert.deepEqual(seq.issues.map(i => i.line), [6, 8, 10, 14])
assert.match(seq.warnings[0], /Line 6/)
assert.deepEqual(seq.state.messages.map(m => m.label), [
  '[loop 每次提交] 申请报修', '[loop 每次提交] [alt 已受理] 工单号', '[loop 每次提交] [else 重复提交] 已登记',
])
const subgraph = 'graph TD\nsubgraph 内网\n服务[API] -->|SQL| 库[(MySQL)]\nend\nclassDef private fill:#fff'
const dep = parseMermaidInput('deployment', subgraph)!
assert.deepEqual(dep.issues, [{ line: 2, code: 'group' }, { line: 5, code: 'presentation' }])
assert.deepEqual(dep.state.nodes.map(n => n.nodeType), ['server', 'database'])
assert.equal(dep.state.edges[0].label, 'SQL')
const inline = parseMermaidInput('class', 'classDiagram; class A["Admin User"] {+String name; +run()}; A "1" --> "*" T : owns')!
assert.deepEqual(inline.state.classes[0], {
  id: 'class_0', label: 'Admin User', attributes: ['+String name'], methods: ['+run()'],
})
assert.equal(inline.state.relations[0].targetMultiplicity, '*')
assert.equal(parseMermaidInput('activity', 'graph TD; A["A; B"] --> 结果[结束]')?.state.nodes[0].label, 'A; B')
assert.equal(parseMermaidInput('flowchart', 'graph TD\nA --> B\nunsupported syntax')?.issues[0].code, 'unsupported')
assert.equal(parseMermaidInput('sequence', 'sequenceDiagram\nA->>B: normal\nelse wrong'), null)
assert.equal(parseMermaidInput('sequence', 'sequenceDiagram\nloop retry\nA->>B: request'), null)
assert.equal(parseMermaidInput('deployment', 'graph TD\nsubgraph net\nA --> B'), null)
assert.equal(parseMermaidInput('class', 'classDiagram\nclass A {\n+name'), null)
console.log('PASS Mermaid conditions, source lines, unsupported directives, compact statements and malformed blocks')

const api = createApi().listen(0, '127.0.0.1')
await once(api, 'listening')
try {
  const address = api.address()
  assert.ok(address && typeof address !== 'string')
  const url = 'http://127.0.0.1:' + address.port
  const inspect = '/api/v1/mermaid/inspect'
  const post = (input: object, path = '/api/v1/render') => fetch(url + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  })
  const catalog = (await (await fetch(url + '/api/v1/catalog')).json() as { types: typeof CATALOG[keyof typeof CATALOG][] }).types
  assert.equal(catalog.filter(t => t.quick).length, 3)
  assert.equal(catalog.filter(t => t.mermaid).length, 5)
  for (const { type, mermaid, quick } of catalog) {
    if (!mermaid && !quick) continue
    const input = { type, mermaid, quick }
    const rendered = await post({ ...input, format: 'json' })
    assert.equal(rendered.status, 200)
    assert.equal(rendered.headers.get('x-diagram-warning-count'), null)
    const actual = await rendered.json()
    if (mermaid && isMermaidType(type)) {
      const result = parseMermaidInput(type, mermaid)!
      const file = mermaidToJson(type, result.state)
      const web = parseEditorDiagram(type, file)
      assert.deepEqual(actual, { [type]: serializeDiagram(web) })
      const preview = await post(input, inspect)
      assert.equal(preview.status, 200)
      assert.deepEqual(await preview.json(), { type, config: actual, warnings: [], issues: [] })
    } else if (quick) {
      assert.deepEqual(actual, { [type]: serializeDiagram(parseQuickFormat(quick, type)!) })
    }
    const svg = await post({ ...input, format: 'svg' })
    assert.equal(svg.status, 200)
    assert.match(await svg.text(), /^<svg/)
  }
  const seqPreview = await (await post({ mermaid: branch }, inspect)).json() as {
    type: string; config: { sequence: object }; issues: unknown[]; warnings: string[]
  }
  assert.equal(seqPreview.type, 'sequence')
  assert.deepEqual(seqPreview.issues, seq.issues)
  assert.equal(parseDiagram(JSON.stringify(seqPreview.config.sequence)).edges.length, 3)
  const svg = await post({ mermaid: branch, format: 'svg' })
  assert.equal(svg.headers.get('x-diagram-warning-count'), '4')
  assert.equal(decodeURIComponent(svg.headers.get('x-diagram-warning')!), seqPreview.warnings[0])
  assert.match(await svg.text(), /else 重复提交/)
  const chosen = await post({ type: 'entity', quick: markdown, format: 'json' })
  assert.equal(chosen.headers.get('x-diagram-warning-count'), '2')
  assert.deepEqual(await chosen.json(), { entity: serializeDiagram(parsed.configs.entity!) })
  for (const input of [
    {}, { type: 'sequence', mermaid: subgraph }, { type: 'entity', mermaid: branch },
    { type: 'deployment', mermaid: 'graph TD\nA --> B\nB -->' }, { mermaid: branch, sql: 'CREATE TABLE t (id INT)' },
    { mermaid: branch, quick: 'A B' }, { mermaid: branch, nodes: [] }, { mermaid: false },
  ]) assert.equal((await post(input, inspect)).status, 400)
  for (const input of [{ type: 'class', quick: 'A B' }, { type: 'usecase', quick: '"bad' }, { type: 'class', mermaid: branch }]) {
    assert.equal((await post(input)).status, 400)
  }
  assert.equal((await fetch(url + inspect)).status, 405)
  console.log('PASS HTTP web/API parity for 5 Mermaid + 3 quick importers, warning previews and invalid input')
} finally {
  api.closeAllConnections()
  api.close()
}
