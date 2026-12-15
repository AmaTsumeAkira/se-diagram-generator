import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import JSZip from 'jszip'
import { createApi } from './http.ts'
import { CATALOG } from './catalog.ts'
import { parseConfigPatch } from '../src/utils/configSerialize.ts'

const server = createApi().listen(0, '127.0.0.1')
await once(server, 'listening')
try {
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const url = `http://127.0.0.1:${address.port}`
  const post = (data: unknown) => fetch(url + '/api/v1/render', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data),
  })
  assert.equal((await fetch(url + '/health')).status, 200)
  const catalog = await (await fetch(url + '/api/v1/catalog')).json() as { types: unknown[] }
  assert.equal(catalog.types.length, 9)
  for (const { type, example } of Object.values(CATALOG)) {
    const png = await fetch(url + '/api/v1/examples/' + type + '.png')
    assert.equal(png.status, 200, type)
    assert.equal(png.headers.get('content-type'), 'image/png')
    const bytes = Buffer.from(await png.arrayBuffer())
    assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
    assert.ok(bytes.readUInt32BE(16) > 0 && bytes.readUInt32BE(20) > 0)
    const drawio = await post({ ...example, format: 'drawio' })
    assert.match(await drawio.text(), /<mxfile/)
    console.log('PASS HTTP PNG + draw.io', type)
  }
  const sample = async (name: string) => JSON.parse(await readFile(new URL('./examples/' + name + '.json', import.meta.url), 'utf8'))
  const login = await sample('login')
  const orders = await sample('orders')
  assert.match(await (await post({ ...login, format: 'svg' })).text(), /验证通过/)
  const json = await (await post({ ...orders, format: 'json' })).text()
  assert.ok(parseConfigPatch(json)?.er?.nodes.some(n => n.data.fields?.some(f => f.name === 'user_id' && f.fk)))
  await Promise.all([[login, '进入首页'], [orders, 'user_id']].map(async ([body, label]) => {
    const file = await post({ ...body, format: 'vsdx' })
    const zip = await JSZip.loadAsync(await file.arrayBuffer())
    assert.ok((await zip.file('visio/pages/page1.xml')!.async('string')).includes(label))
  }))
  for (const input of [{}, { ...login, scale: 100 }, { ...orders, format: 'pdf' }, { ...orders, ...login },
    { ...CATALOG.flowchart.example, edges: [{ source: 's', target: 'missing' }] }]) {
    assert.equal((await post(input)).status, 400)
  }
  console.log('PASS Mermaid, SQL, JSON import, concurrent Visio exports and invalid requests')
} finally {
  server.close()
}
