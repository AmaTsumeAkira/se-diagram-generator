import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createApi } from './http.ts'
import { fitPngScale } from '../src/utils/pngScale.ts'
import { parseDiagram } from '../src/utils/configSerialize.ts'
import { erScene } from '../src/utils/erScene.ts'
import { sqlLayoutCases } from './sql-layout-cases.ts'

for (const [w, h] of [[1, 1], [100, 80000], [2175, 8221], [8000.1, 10404.99], [6400, 5000]]) {
  const scale = fitPngScale(w, h)
  const width = Math.ceil(w * scale), height = Math.ceil(h * scale)
  assert.ok(scale > 0 && scale <= 2 && Math.max(width, height) <= 16384 && width * height <= 32_000_000)
}
assert.equal(fitPngScale(320, 240), 2)
assert.equal(fitPngScale(Infinity, 200), 0)

const server = createApi().listen(0, '127.0.0.1')
await once(server, 'listening')
try {
  const addr = server.address()
  assert.ok(addr && typeof addr === 'object')
  const post = (data: unknown, route = 'render') => fetch(`http://127.0.0.1:${addr.port}/api/v1/${route}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  })
  const sql = `CREATE TABLE users(id INTEGER PRIMARY KEY);
    CREATE TABLE orders(id INTEGER PRIMARY KEY, user_id INTEGER);
    CREATE TABLE products(id INTEGER PRIMARY KEY);
    CREATE TABLE order_items(id INTEGER PRIMARY KEY, order_id INTEGER, product_id INTEGER, qty INTEGER);`
  const inspect = await post({ sql }, 'er/inspect')
  assert.equal(inspect.status, 200)
  const preview = await inspect.json()
  assert.equal(preview.suggestions.length, 3)
  assert.deepEqual(preview.suggestions.map((s: { label: string }) => s.label), ['下单', '包含', '列入'])
  assert.deepEqual(preview.relationships, [])
  const ids = preview.suggestions.map((s: { id: string }) => s.id)
  const raw = { sql, format: 'json', layout: false }
  const unconfirmed = await (await post(raw)).json()
  assert.equal(unconfirmed.er.edges.length, 0)
  const partial = await (await post({ ...raw, acceptedRelationships: [ids[0], ids[0]] })).json()
  assert.equal(partial.er.edges.length, 2, 'deduplicate approved links')
  const result = await post({ sql, format: 'svg', acceptedRelationships: ids })
  assert.equal(result.status, 200)
  const svg = await result.text()
  assert.equal(svg.match(/<polygon /g)?.length, 3)
  for (const { label } of preview.suggestions) assert.ok(svg.includes(label), label)
  assert.equal((await post({ ...raw, sql: sql.replace('user_id', 'other_id'), acceptedRelationships: ids })).status, 400)
  assert.equal((await post({ ...raw, acceptedRelationships: true })).status, 400)
  assert.equal((await post({ sql: '' }, 'er/inspect')).status, 400)
  const bad = sql + 'ALTER TABLE orders ADD FOREIGN KEY(user_id) REFERENCES users(missing);'
  const rejected = await (await post({ sql: bad }, 'er/inspect')).json()
  assert.ok(rejected.warnings.some((s: string) => s.includes('missing')))
  assert.equal(rejected.relationships.length, 0)
  assert.ok(rejected.suggestions.every((s: { column: string }) => s.column !== 'user_id'))
  const original = await post({ ...raw, sql: bad })
  assert.equal(original.headers.get('X-Diagram-Warning-Count'), '1')
  assert.deepEqual((await original.json()).er.edges, [])
  console.log('PASS inspect, confirm a subset, reject stale suggestions and surface invalid FK warnings')

  const long = sqlLayoutCases.find(x => x.id === 'long')!
  const response = await post({ sql: long.sql, format: 'json' })
  const config = parseDiagram(JSON.stringify((await response.json()).er))
  const scene = erScene(config, 'chen')
  const frames = scene.boxes.filter(box => box.nodeId && box.kind === 'rectangle')
  assert.equal(frames.length, 3)
  for (const box of frames) {
    const label = scene.boxes.find(t => t.ownerId === box.nodeId)!
    assert.ok(label.x >= box.x + 8 && label.x + label.w <= box.x + box.w - 8)
  }
  // Independent of auto-layout, an existing manual diagram may exceed raster limits.
  const wide = await post({ type: 'er', format: 'png', nodes: [
    { id: 'a', type: 'erEntity', label: 'One', x: 0, y: 0 },
    { id: 'b', type: 'erEntity', label: 'Two', x: 18000, y: 0 },
  ], edges: [] })
  assert.equal(wide.status, 200)
  assert.equal(wide.headers.get('X-Diagram-Warning-Count'), '1')
  const scale = Number(wide.headers.get('X-Diagram-PNG-Scale'))
  assert.ok(scale > 0 && scale < 1)
  const bytes = Buffer.from(await wide.arrayBuffer())
  assert.equal(bytes.toString('ascii', 1, 4), 'PNG')
  assert.ok(bytes.readUInt32BE(16) <= 16384 && bytes.readUInt32BE(16) > 16000)
  console.log('PASS long entity labels and automatic PNG scaling with explicit response headers')
} finally {
  server.close()
}
