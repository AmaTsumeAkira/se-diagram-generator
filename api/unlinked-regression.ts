import assert from 'node:assert/strict'
import JSZip from 'jszip'
import { parseConfigPatch } from '../src/utils/configSerialize.ts'
import { buildSvg } from '../src/utils/exportDiagram.ts'
import { buildExportGroups } from '../src/utils/exportGroups.ts'
import { render } from './engine.ts'

for (const [type, parent, child] of [['usecase', 'actor', 'usecase'], ['entity', 'rectangle', 'ellipse']] as const) {
  const attached = [
    { id: 'p', type: parent, label: 'Parent' },
    { id: 'c', type: child, label: 'Attached' },
  ]
  const loose = ['Detached', 'Separate'].map((label, index) => ({ id: `loose${index}`, type: child, label }))
  const edges = [{ source: 'p', target: 'c' }]
  for (const mixed of [true, false]) {
    const spec = { type, nodes: mixed ? [...attached, ...loose] : loose, edges: mixed ? edges : [] }
    const config = parseConfigPatch(JSON.stringify({ [type]: spec }))?.[type]
    assert.ok(config)
    const groups = buildExportGroups(type, config.nodes, config.edges)
    assert.equal(groups.length, mixed ? 2 : 1)
    const unlinked = groups.at(-1)!
    assert.ok(!unlinked.owner)
    assert.deepEqual(unlinked.edges, [])
    assert.deepEqual(unlinked.nodes.map(n => n.id), loose.map(n => n.id))
    const split = buildSvg(type, unlinked.nodes, unlinked.edges)
    assert.doesNotMatch(split, /Parent|Attached|<line\b/)
    assert.equal(split.match(/<ellipse\b/g)?.length, loose.length)

    const svg = (await render({ ...spec, format: 'svg' })).data.toString()
    const drawio = (await render({ ...spec, format: 'drawio' })).data.toString()
    const vsdx = await JSZip.loadAsync((await render({ ...spec, format: 'vsdx' })).data)
    const page = await vsdx.file('visio/pages/page1.xml')!.async('string')
    for (const output of [svg, drawio, page]) {
      for (const { label } of spec.nodes) assert.equal(output.split(label).length - 1, 1, `${type}: ${label}`)
      assert.doesNotMatch(output, /NaN|undefined/)
    }
    assert.equal(drawio.match(/edge="1"/g)?.length ?? 0, spec.edges.length)
    const viewBox = svg.match(/viewBox="([^"]+)"/)![1].split(' ').map(Number)
    const [x, y, w, h] = viewBox
    const ellipses = [...svg.matchAll(/<ellipse cx="([^"]+)" cy="([^"]+)" rx="([^"]+)" ry="([^"]+)"/g)]
    assert.equal(ellipses.length, mixed ? 3 : 2)
    for (const ellipse of ellipses) {
      const [cx, cy, rx, ry] = ellipse.slice(1).map(Number)
      assert.ok(cx - rx >= x && cx + rx <= x + w && cy - ry >= y && cy + ry <= y + h)
    }
    const png = (await render({ ...spec, format: 'png', scale: 1 })).data
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [Math.ceil(w), Math.ceil(h)])
  }
  console.log('PASS full + split exports preserve unlinked items without inventing edges', type)
}
