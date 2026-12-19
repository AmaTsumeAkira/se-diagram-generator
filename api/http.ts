import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createLayoutPool, LayoutBusy, LayoutTimeout } from './er-pool.ts'
import { CATALOG, NOTATION_DOC } from './catalog.ts'
import { InputError, inspectMermaid, inspectSql, MIME, render, renderSqlDocx } from './engine.ts'

const sqlDocxPath = '/api/v1/sql/docx'
const mermaidInspectPath = '/api/v1/mermaid/inspect'

// Supply an ASCII fallback for clients that cannot decode UTF-8 download names.
function docxDownloadName(filename: string) {
  const encoded = encodeURIComponent(filename).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())
  return `filename="schema.docx"; filename*=UTF-8''${encoded}`
}

function json(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(value, null, 2))
}

async function readBody(req: IncomingMessage) {
  const chunks: Buffer[] = []
  let length = 0
  for await (const chunk of req) {
    length += chunk.length
    if (length > 2 * 1024 * 1024) throw new InputError('请求体超过 2 MiB')
    chunks.push(chunk)
  }
  try { return JSON.parse(Buffer.concat(chunks).toString()) as unknown }
  catch { throw new InputError('请求体不是有效的 JSON') }
}

async function handle(req: IncomingMessage, res: ServerResponse, pool: ReturnType<typeof createLayoutPool>) {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  const { pathname, searchParams } = new URL(req.url || '/', 'http://127.0.0.1')
  if (req.method === 'GET' && pathname === '/health') return json(res, 200, { ok: true, service: 'se-diagram-api' })
  if (req.method === 'GET' && pathname === '/') return json(res, 200, {
    catalog: 'GET /api/v1/catalog', render: 'POST /api/v1/render', sample: '/api/v1/examples/flowchart.png',
    inspectMermaid: 'POST ' + mermaidInspectPath, inspectSql: 'POST /api/v1/er/inspect', sqlDocx: `POST ${sqlDocxPath}`,
    formats: Object.keys(MIME), example: CATALOG.flowchart.example,
  })
  if (req.method === 'GET' && pathname === '/api/v1/catalog') {
    return json(res, 200, { types: Object.values(CATALOG), erNotations: NOTATION_DOC, formats: Object.keys(MIME) })
  }
  let input: unknown
  const example = pathname.match(/^\/api\/v1\/examples\/(\w+)\.(\w+)$/)
  if (req.method === 'GET' && example && Object.hasOwn(CATALOG, example[1])) {
    input = { ...CATALOG[example[1] as keyof typeof CATALOG].example, format: example[2], notation: searchParams.get('notation') ?? 'chen' }
  } else if (pathname === '/api/v1/render' || pathname === '/api/v1/er/inspect' || pathname === mermaidInspectPath || pathname === sqlDocxPath) {
    if (req.method !== 'POST') return json(res, 405, { error: '请使用 POST' })
    if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json')
      return json(res, 415, { error: '需要 Content-Type: application/json' })
    input = await readBody(req)
    if (pathname === mermaidInspectPath) return json(res, 200, inspectMermaid(input))
    if (pathname === '/api/v1/er/inspect') return json(res, 200, inspectSql(input))
  } else return json(res, 404, { error: '接口不存在' })
  const start = performance.now()
  const file = pathname === sqlDocxPath ? await renderSqlDocx(input) : await render(input, pool.layout)
  const { data, mime, filename, warnings } = file
  if ('pngScale' in file && file.pngScale !== undefined) res.setHeader('X-Diagram-PNG-Scale', String(file.pngScale))
  res.setHeader('Server-Timing', `render;dur=${(performance.now() - start).toFixed(1)}`)
  if (warnings.length) {
    // Keep file responses importable and limit the headers even for large scripts.
    res.setHeader('X-Diagram-Warning-Count', warnings.length)
    const first = [...warnings[0]].slice(0, 256).join('')
    res.setHeader('X-Diagram-Warning', encodeURIComponent(Buffer.from(first).toString()))
  }
  const disposition = mime.startsWith('image/') ? 'inline' : 'attachment'
  const name = pathname === sqlDocxPath ? docxDownloadName(filename) : `filename="${filename}"`
  res.writeHead(200, {
    'Content-Type': mime, 'Content-Length': data.length,
    'Content-Disposition': `${disposition}; ${name}`,
  })
  res.end(data)
}

export function createApi() {
  const pool = createLayoutPool()
  const server = createServer((req, res) => {
    handle(req, res, pool).catch(error => {
      if (error instanceof LayoutBusy) return json(res, 503, { error: error.message })
      if (error instanceof LayoutTimeout) return json(res, 504, { error: error.message })
      if (error instanceof InputError) return json(res, 400, { error: error.message })
      console.error(error)
      json(res, 500, { error: '生成图表失败，请检查服务日志' })
    })
  })
  server.once('close', pool.close)
  return server
}
