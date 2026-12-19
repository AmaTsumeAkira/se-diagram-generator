import { parseDiagram } from '../../src/utils/configSerialize.ts'
import { parseSql, sqlToERConfig } from '../../src/utils/sqlParser.ts'

/** Seeded, connected FK graphs. Vary width, hubs, cycles and density independently of names. */
export function gridSample(seed: number) {
  let state = seed
  const random = (max: number) => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0
    return Math.floor(state / 4294967296 * max)
  }
  const count = 5 + random(10)
  const names = Array.from({ length: count }, (_, i) =>
    ['dept', 'department', 'sales', 'external_participant', 'item', 'region', 'shipment'][random(7)] + '_' + i)
  const links = names.map(() => new Set<number>())
  for (let i = 1; i < count; i++) links[i].add(seed % 3 === 0 ? i - 1 : random(i))
  const more = 1 + random(Math.ceil(count / 2))
  for (let n = 0, trials = 0; n < more && trials < 80; trials++) {
    const a = random(count), b = random(count)
    if (a === b || links[a].has(b) || links[b].has(a)) continue
    links[b].add(a)
    n++
  }
  const sql = names.map((name, i) => 'CREATE TABLE ' + name + '(id INT PRIMARY KEY' +
    [...links[i]].map(j => ', p' + j + '_id INT REFERENCES ' + names[j] + '(id)').join('') + ');').join('\n')
  return parseDiagram(JSON.stringify(sqlToERConfig(parseSql(sql), { mergeManyToMany: false })))
}
