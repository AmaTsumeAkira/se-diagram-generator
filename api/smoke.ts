import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import JSZip from 'jszip'
import { createApi } from './http.ts'
import { CATALOG } from './catalog.ts'
import { parseConfigPatch } from '../src/utils/configSerialize.ts'

async function readDocx(response: Response) {
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
  assert.match(response.headers.get('content-disposition') ?? '', /^attachment; filename="schema\.docx"; filename\*=UTF-8''.+\.docx$/)
  const bytes = await response.arrayBuffer()
  assert.equal(bytes.byteLength, Number(response.headers.get('content-length')))
  const zip = await JSZip.loadAsync(bytes)
  return zip.file('word/document.xml')!.async('string')
}

const server = createApi().listen(0, '127.0.0.1')
await once(server, 'listening')
try {
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const url = `http://127.0.0.1:${address.port}`
  const post = (data: unknown, path = '/api/v1/render') => fetch(url + path, {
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

  const docxPath = '/api/v1/sql/docx'
  const docx = await post({ sql: orders.sql }, docxPath)
  assert.equal(docx.headers.has('x-diagram-warning-count'), false)
  const xml = await readDocx(docx)
  assert.equal(xml.match(/<w:tbl\b/g)?.length, 2)
  for (const label of ['字段名', '数据类型', '用户', '订单', 'user_id', 'amount']) assert.ok(xml.includes(label), label)
  const warning = await post({ sql: 'CREATE TABLE items(owner_id INT REFERENCES users(id));', language: 'en' }, docxPath)
  assert.equal(warning.headers.get('x-diagram-warning-count'), '1')
  assert.match(decodeURIComponent(warning.headers.get('x-diagram-warning') ?? ''), /owner_id/)
  assert.match(await readDocx(warning), /Data type/)
  for (const input of [
    {}, { sql: 1 }, { sql: 'SELECT 1' }, { sql: orders.sql, language: 'fr' },
    { sql: orders.sql + ' '.repeat(2 * 1024 * 1024) },
  ]) {
    const invalid = await post(input, docxPath)
    assert.equal(invalid.status, 400)
    assert.ok((await invalid.json() as { error: string }).error)
  }
  assert.equal((await fetch(url + docxPath)).status, 405)
  assert.equal((await fetch(url + docxPath, { method: 'POST', body: orders.sql })).status, 415)
  console.log('PASS SQL to Word, multilingual headers, warnings and invalid requests')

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
