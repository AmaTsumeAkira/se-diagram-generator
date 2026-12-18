import { once } from 'node:events'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createApi } from './http.ts'
import { orderCases, sqlLayoutCases } from './sql-layout-cases.ts'

// Exercise real validation, worker search, timeout and serialization. Avoid competing
// with the development server or sending any SQL outside the local machine.
const base = '.tmp-sql-audit'
mkdirSync(base, { recursive: true })
const api = createApi().listen(0, '127.0.0.1')
await once(api, 'listening')
try {
  const address = api.address()
  if (!address || typeof address === 'string') throw new Error('Local test server unavailable')
  const post = (body: object) => fetch(`http://127.0.0.1:${address.port}/api/v1/render`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(40_000),
  })
  for (const { id, sql } of [...sqlLayoutCases, ...orderCases]) {
    const start = performance.now()
    const response = await post({ sql, format: 'json', notation: 'chen' })
    const body = await response.json()
    const ms = Math.round(performance.now() - start)
    const status = response.status
    const warnings = Number(response.headers.get('X-Diagram-Warning-Count'))
    let svg = ''
    if (response.ok) {
      // Re-import exactly the layout being measured to avoid timing a second search.
      const file = await post({ type: 'er', ...body.er, format: 'svg' })
      if (file.ok) svg = await file.text()
      else body.error = await file.text()
    }
    const png: Record<string, number> = {}
    let pngScale: number | undefined
    if (/^chain\d+$/.test(id)) {
      for (const scale of [2, 1, 0.5]) {
        const raster = await post({ sql, format: 'png', scale })
        const bytes = Buffer.from(await raster.arrayBuffer())
        if (raster.ok && bytes.toString('ascii', 1, 4) !== 'PNG') throw new Error('Unexpected PNG response')
        png[scale] = raster.status
        if (raster.ok) {
          pngScale = Number(raster.headers.get('X-Diagram-PNG-Scale'))
          break
        }
      }
    }
    writeFileSync(`${base}/${id}.json`, JSON.stringify({ sql, status, ms, warnings, body, svg, png, pngScale }))
    console.log(id, status, ms + 'ms', body.error ?? '', Object.keys(png).length ? png : '')
  }
} finally {
  api.close()
}
