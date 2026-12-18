import { readFileSync, writeFileSync } from 'node:fs'
import { parseDiagram } from '../src/utils/configSerialize.ts'
import { measureErLayout } from '../src/utils/erLayoutQuality.ts'
import { erScene } from '../src/utils/erScene.ts'
import { runSqlProbes } from './sql-compat-probe.ts'
import { orderCases, sqlLayoutCases, type SqlLayoutCase } from './sql-layout-cases.ts'
import { render, InputError } from './engine.ts'

const dir = '.tmp-sql-audit'
const read = (id: string) => JSON.parse(readFileSync(`${dir}/${id}.json`, 'utf8'))
const same = (a: string[], b: string[]) => JSON.stringify(a) === JSON.stringify(b)

// Measure visible black strokes, excluding white halos and diamond outlines.
// Collinear vertices at a diamond are not turns. Count only pairs of distinct paths.
function strokes(svg: string) {
  type Segment = { link: number; horizontal: boolean; fixed: number; start: number; end: number }
  const segments: Segment[] = []
  let diagonal = 0, bends = 0, crossings = 0, overlap = 0
  const paths = [...svg.matchAll(/<path d="([^"]+)" stroke="#000"/g)]
  paths.forEach(([, d], link) => {
    const numbers = d.replace(/[ML]/g, ' ').trim().split(/\s+/).map(Number)
    if (numbers.length < 4 || numbers.length % 2 || !numbers.every(Number.isFinite)) throw new Error('Invalid SVG path')
    for (let i = 2; i < numbers.length; i += 2) {
      const [x, y, tx, ty] = numbers.slice(i - 2, i + 2)
      if (x === tx && y === ty) continue
      if (x !== tx && y !== ty) { diagonal++; continue }
      const horizontal = y === ty
      const previous = segments.at(-1)
      if (previous?.link === link) {
        if (previous.horizontal === horizontal) {
          previous.end = horizontal ? tx : ty
          continue
        }
        bends++
      }
      segments.push({ link, horizontal, fixed: horizontal ? y : x, start: horizontal ? x : y, end: horizontal ? tx : ty })
    }
  })
  for (const s of segments) if (s.start > s.end) [s.start, s.end] = [s.end, s.start]
  for (let i = 0; i < segments.length; i++) {
    const a = segments[i]
    for (const b of segments.slice(i + 1)) {
      if (a.link === b.link) continue
      if (a.horizontal === b.horizontal) {
        if (a.fixed === b.fixed && Math.min(a.end, b.end) - Math.max(a.start, b.start) > 1) overlap++
      } else if (a.start < b.fixed && b.fixed < a.end && b.start < a.fixed && a.fixed < b.end) crossings++
    }
  }
  return { paths: paths.length, diagonal, bends, crossings, overlap }
}

function inspect(input: SqlLayoutCase) {
  const { body, status, ms, warnings, svg, png, sql, pngScale } = read(input.id)
  if (input.sql !== sql) throw new Error('Outdated benchmark for ' + input.id)
  const common = { ...input, status, ms, warnings, png, pngScale, svg }
  if (status !== 200 || !svg) return { ...common, pass: false, error: body.error ?? 'SVG 未生成' }
  const config = parseDiagram(JSON.stringify(body.er))
  const tables = config.nodes.filter(n => n.type === 'erEntity').map(n => n.id).sort()
  const endpoints = config.edges.map(e => [e.source + '>' + e.target, e.data?.sourceCard, e.data?.targetCard].join(':')).sort()
  const content = same(input.tables.map(t => 'ent_' + t).sort(), tables) && same(input.endpoints, endpoints)
  const scene = erScene(config, 'chen')
  const metrics = strokes(svg)
  const { violations } = measureErLayout(config)
  const diamonds = svg.match(/<polygon /g)?.length ?? 0
  const rectangles = svg.match(/<rect [^>]*stroke="#000"/g)?.length ?? 0
  const pass = content && !warnings && !violations && !metrics.diagonal &&
    metrics.paths === endpoints.length && diamonds === endpoints.length && rectangles === tables.length
  // Estimated text boxes identify candidates for visual review, not exact font outlines.
  const entities = scene.boxes.filter(b => b.kind === 'rectangle' && b.nodeId)
  const wide = scene.boxes.filter(t => t.ownerId && entities.some(e => t.ownerId === e.nodeId && t.w > e.w)).map(t => t.label)
  return { ...common, pass, content, violations, wide, width: scene.w, height: scene.h, ...metrics,
    actualTables: tables, actualEndpoints: endpoints, generic: config.nodes.filter(n => n.type === 'erDiamond' && n.data.label === '关联').length }
}

const probes = await Promise.all(runSqlProbes().map(async p => {
  try {
    const result = await render({ sql: p.sql, format: 'json', layout: false })
    return { ...p, accepted: true, warnings: result.warnings }
  } catch (error) {
    if (!(error instanceof InputError)) throw error
    return { ...p, accepted: false, warnings: [error.message] }
  }
}))
const sqlite = read('sqlite')
const layouts = sqlLayoutCases.map(inspect)
const orders = orderCases.map(inspect)
const tally = (cases: { pass: boolean }[]) => cases.filter(c => c.pass).length + '/' + cases.length
for (const group of ['core', 'edge', 'negative', 'extra']) console.log(group, tally(probes.filter(p => p.scope === group)))
console.log('SQLite', sqlite.stats)
console.log('ER structure & orthogonality', tally(layouts))
for (const c of [...layouts, ...orders]) {
  if ('error' in c) console.log(c.id, c.error)
  else if (!c.pass || c.overlap || c.crossings || c.wide.length || c.png[2] === 400)
    console.log(c.id, { pass: c.pass, bends: c.bends, crossings: c.crossings, overlap: c.overlap, wide: c.wide.length, png: c.png })
}
const results = { probes, sqlite, layouts, orders }
const json = JSON.stringify(results)
writeFileSync(dir + '/results.json', json)
const template = readFileSync(new URL('../docs/sql-audit-template.html', import.meta.url), 'utf8')
writeFileSync(dir + '/report.html', template.replace('__SQL_AUDIT_DATA__', () => json.replaceAll('<', '\\u003c')))
console.log('SQL audit report:', dir + '/report.html')
