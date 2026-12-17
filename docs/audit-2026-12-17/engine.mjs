// Run from the repository root with node --import tsx docs/audit-2026-12-17/engine.mjs.
// Check content and geometry, independently of the running HTTP service.
import assert from 'node:assert/strict'
import JSZip from 'jszip'
import { CATALOG } from '../../api/catalog.ts'
import { render } from '../../api/engine.ts'
import { parseSql, buildErModel, sqlToERConfig } from '../../src/utils/sqlParser.ts'
import { parseConfigPatch, parseDiagram } from '../../src/utils/configSerialize.ts'
import { layoutTreeStructure } from '../../src/utils/layout.ts'
import { parseMermaidClass } from '../../src/utils/mermaidUml.ts'

let total = 0, failed = 0
async function check(name, run) {
  total++
  try {
    await run()
    console.log('PASS', name)
  } catch (error) {
    failed++
    console.log('FAIL', name, error.message.slice(0, 180))
  }
}
async function exportText(spec, format) {
  const { data } = await render({ ...spec, format })
  if (format !== 'vsdx') return data.toString()
  const zip = await JSZip.loadAsync(data)
  return zip.file('visio/pages/page1.xml').async('string')
}

const a = 'CREATE TABLE a(id INT PRIMARY KEY);'
const b = 'CREATE TABLE b(id INT PRIMARY KEY);'
const ab = 'CREATE TABLE ab(a_id INT REFERENCES a(id), b_id INT REFERENCES b(id), PRIMARY KEY(a_id,b_id));'
await check('S1 missing parent must not create dangling edges', () => {
  const er = sqlToERConfig(parseSql(a + ab))
  assert.ok(parseConfigPatch(JSON.stringify({ er })), 'generated ER cannot be loaded')
})
await check('S1 preserve references to a junction', () => {
  const events = 'CREATE TABLE events(id INT PRIMARY KEY,a INT,b INT,FOREIGN KEY(a,b) REFERENCES ab(a_id,b_id));'
  const model = buildErModel(parseSql(a + b + ab + events).tables)
  assert.ok(model.relationships.some(r => r.sourceTable === 'ab' && r.targetTable === 'events'),
    JSON.stringify(model.relationships.map(r => [r.sourceTable, r.targetTable])))
})
await check('S2 ignore commented DDL', () => {
  assert.deepEqual(parseSql('-- ' + a + '\n' + b).tables.map(t => t.name), ['b'])
})
await check('S2 ignore commented ALTER', () => {
  const sql = a + 'CREATE TABLE items(a_id INT); /* ALTER TABLE items ADD FOREIGN KEY(a_id) REFERENCES a(id); */'
  assert.equal(buildErModel(parseSql(sql).tables).relationships.length, 0)
})
await check('S2 comment is not a constraint', () => {
  const sql = a + "CREATE TABLE items(a_id INT COMMENT 'not unique', FOREIGN KEY(a_id) REFERENCES a(id));"
  assert.equal(buildErModel(parseSql(sql).tables).relationships[0].targetCardinality, 'N')
})
await check('S3 schema mismatch cannot create a relationship', () => {
  const sql = 'CREATE TABLE shop.users(id INT PRIMARY KEY); CREATE TABLE audit.events(user_id INT REFERENCES auth.users(id));'
  assert.equal(buildErModel(parseSql(sql).tables).relationships.length, 0)
})
const diamond = id => ({
  type: 'er',
  nodes: [{id:'user', type:'erEntity'}, {id, type:'erDiamond', label:'owns'}, {id:'order', type:'erEntity'}],
  edges: [{source:'user', target:id}, {source:id, target:'order'}]
})
for (const id of ['dia_owns', 'owns']) {
  await check('R1 Chen diamond ' + id, async () => {
    assert.ok((await exportText(diamond(id), 'svg')).includes('owns'))
  })
}
for (const format of ['svg', 'drawio', 'vsdx']) {
  await check('R2 PK and FK indicators ' + format, async () => {
    const spec = {...structuredClone(CATALOG.er.example), notation:'attribute'}
    const marked = await exportText(spec, format)
    for (const node of spec.nodes) for (const field of node.fields) {
      delete field.pk
      delete field.fk
    }
    const plain = await exportText(spec, format)
    assert.ok(marked !== plain, 'identical with and without all PK and FK flags')
  })
}
for (const [kind, field, first, second] of [
  ['activity', 'guard', 'Approved', 'Rejected'],
  ['class', 'relationType', 'inheritance', 'composition'],
  ['sequence', 'messageType', 'sync', 'return'],
]) {
  for (const format of ['svg','drawio','vsdx']) {
    await check('X1 ' + kind + ' ' + field + ' ' + format, async () => {
      const spec = structuredClone(CATALOG[kind].example)
      const output = value => {
        spec.edges.at(-1).data[field] = value
        return exportText(spec, format)
      }
      const before = await output(first), after = await output(second)
      assert.ok(before !== after, 'identical diagram content')
      if (field === 'guard') assert.ok(before.includes(first) && after.includes(second))
    })
  }
}
for (const format of ['svg','drawio','vsdx']) {
  await check('X2 multiplicity ' + format, async () => {
    const spec = structuredClone(CATALOG.class.example)
    spec.edges[0].data = {relationType:'association', sourceMultiplicity:'1..7', targetMultiplicity:'3..*'}
    const xml = await exportText(spec, format)
    assert.ok(xml.includes('1..7') && xml.includes('3..*'), 'multiplicities not present')
  })
}
await check('G1 nested structure positions', () => {
  const children = {root:['branch'],branch:['a','b'],a:['aa','ab'],b:['ba','bb']}
  const edges = Object.entries(children).flatMap(([source,ids]) => ids.map(target => ({source,target})))
  const nodes = ['root', ...edges.map(e => e.target)].map(id => ({id,type:'rectangle',label:id}))
  const cfg = parseDiagram(JSON.stringify({nodes,edges}))
  const seen = new Map()
  for (const node of layoutTreeStructure(cfg.nodes, cfg.edges).nodes) {
    const key = JSON.stringify(node.position)
    assert.ok(!seen.has(key), seen.get(key) + ' overlaps ' + node.id + ' at ' + key)
    seen.set(key,node.id)
  }
})
await check('G2 class self-association', async () => {
  const cfg = {type:'class',nodes:[{id:'u',type:'class',label:'User'}],edges:[{source:'u',target:'u'}]}
  const svg = await exportText(cfg,'svg')
  const match = svg.match(/<line x1="([^"]+)" y1="([^"]+)" x2="\1" y2="\2"[^>]+marker-end/)
  assert.ok(!match, 'zero-length edge: ' + match?.[0])
})
await check('G3 activity fork must differ from an ordinary action', async () => {
  const spec = {
    type: 'activity',
    nodes: ['start','fork','action','action','join','end'].map((type,i) => ({id: String(i),type,label: 'n'+i})),
    edges: [[0,1],[1,2],[1,3],[2,4],[3,4],[4,5]].map(([a,b]) => ({source:String(a),target:String(b)}))
  }
  const action = await exportText(spec, 'svg')
  spec.nodes[1].type = 'action'
  assert.ok(await exportText(spec,'svg') !== action, 'identical SVG')
})
await check('G4 Mermaid class visibility', () => {
  const result = parseMermaidClass('classDiagram\nclass User {\n- name: String\n+ login()\n}')
  assert.ok(result.classes[0].attributes[0].startsWith('-') && result.classes[0].methods[0].startsWith('+'),
    JSON.stringify(result.classes[0]))
})
console.log({total, failed})
process.exitCode = failed ? 1 : 0
