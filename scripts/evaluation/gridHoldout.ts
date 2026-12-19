/**
 * Out-of-size evaluation, kept outside scripts/train. All training graphs have
 * 5–14 vertices. These 15–28 vertex graphs use a different topology generator.
 * A structural signature discards candidate duplicates before assigning names.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { parseDiagram } from '../../src/utils/configSerialize.ts'
import { parseSql, sqlToERConfig } from '../../src/utils/sqlParser.ts'
import { gridChenLayout, type GridRefiner } from '../../src/utils/erCompactLayout.ts'
import { gridRanker, beatsBaseline } from '../../src/utils/erGridRank.ts'
import { measureErLayout } from '../../src/utils/erLayoutQuality.ts'
import type { DiagramConfig } from '../../src/types/diagram.ts'
import weights from '../../src/models/grid.json'

type Graph = Set<number>[]
const motifs = ['loop', 'ladder', 'clusters', 'tree', 'hubs', 'chain', 'mesh', 'dense'] as const
type Motif = typeof motifs[number]
export const gridDigest = 'd630fc2910e5c96ac1b3454526741c7fd7cfe08992f2cf465d9396257370af21'

function generator(seed: number) {
  let s = seed
  return (range: number) => {
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    return (s >>> 0) % range
  }
}

// Isomorphic graphs always collide here. False positives only reduce the pool.
function signature(graph: Graph) {
  let colors = graph.map(neighbors => neighbors.size)
  const history = []
  for (let i = 0; i < 5; i++) {
    const keys = graph.map((neighbors, a) => colors[a] + ':' + [...neighbors].map(b => colors[b]).sort().join(','))
    const dictionary = [...new Set(keys)].sort()
    colors = keys.map(key => dictionary.indexOf(key))
    history.push(keys.sort().join('|'))
  }
  return history.join('/')
}

function makeGraph(n: number, motif: Motif, random: (r: number) => number) {
  const graph: Graph = Array.from({ length: n }, () => new Set<number>())
  const connect = (a: number, b: number) => {
    if (a === b || graph[a].has(b)) return false
    graph[a].add(b)
    graph[b].add(a)
    return true
  }
  const chain = (length: number) => {
    for (let i = 1; i < length; i++) connect(i - 1, i)
  }
  if (motif === 'loop') {
    const core = Math.floor(n * .6) + random(4)
    chain(core)
    connect(core - 1, 0)
    for (let i = core; i < n; i++) connect(random(core), i)
  } else if (motif === 'ladder') {
    const rails = Math.floor(n / 2)
    chain(rails)
    connect(0, rails)
    for (let i = rails + 1; i < n; i++) {
      connect(i - 1, i)
      if (i < 2 * rails && random(3)) connect(i, i - rails)
    }
  } else if (motif === 'clusters') {
    for (let start = 0; start < n;) {
      const end = Math.min(n, start + 3 + random(4))
      if (start) connect(random(start), start)
      for (let i = start + 1; i < end; i++) connect(i - 1, i)
      if (end > start + 2) connect(start, end - 1)
      start = end
    }
  } else if (motif === 'tree') {
    for (let i = 1; i < n; i++) {
      let parent = random(i)
      while (graph[parent].size >= 3) parent = random(i)
      connect(parent, i)
    }
  } else if (motif === 'hubs') {
    const hubs = 3 + random(3)
    chain(hubs)
    for (let i = hubs; i < n; i++) connect(random(5) ? random(hubs) : random(i), i)
    connect(hubs + random(n - hubs), hubs + random(n - hubs))
  } else if (motif === 'chain') {
    chain(n)
    for (let i = 0; i < 3; i++) connect(random(n), random(n))
  } else if (motif === 'mesh') {
    const width = 3 + random(3)
    chain(width)
    for (let i = width; i < n; i++) {
      connect(i, i - width)
      if (i % width && random(2)) connect(i, i - 1)
    }
  } else {
    for (let i = 1; i < n; i++) connect(random(i), i)
    for (let i = 0; i < n; i++) connect(random(n), random(n))
  }
  return graph
}

export function* samples() {
  const seen = new Set<string>()
  for (const [index, motif] of motifs.entries()) {
    const random = generator(0x5fc32a1 ^ (index + 1) * 7901)
    for (let i = 0; i < 42; i++) {
      const n = 15 + i % 14
      let graph: Graph
      let key: string
      let attempts = 0
      do {
        assert.ok(++attempts <= 200, 'not enough unique graphs')
        graph = makeGraph(n, motif, random)
        key = signature(graph)
      } while (seen.has(key))
      seen.add(key)
      const names = graph.map((_, j) => ['a', 'station', 'verified_record', 'scheduled_machine_inspection'][random(4)] + '_' + j)
      const sql = graph.map((links, a) => 'CREATE TABLE ' + names[a] + '(id INT PRIMARY KEY' +
        [...links].filter(b => b < a).map(b => ', fk' + b + ' INT REFERENCES ' + names[b] + '(id)').join('') + ');').join('\n')
      yield { motif, sql, graph }
    }
  }
}

function counters() {
  return { total: 0, eligible: 0, improved: 0, wins: 0, losses: 0, shorter: 0, longer: 0,
    beforeCrossings: 0, afterCrossings: 0, beforeBends: 0, afterBends: 0, beforeLength: 0, afterLength: 0,
    beforeCost: 0, afterCost: 0, violations: 0 }
}

export function evaluateGrid(rank = gridRanker(weights), comparator: GridRefiner = gridRanker([0, 0, 0, 1, 0, 0])) {
  const all = counters()
  const groups = new Map(motifs.map(m => [m, counters()]))
  const hash = createHash('sha256')
  for (const { motif, sql, graph } of samples()) {
    const group = groups.get(motif)!
    all.total++
    group.total++
    hash.update(sql + '\n')
    const parsed = parseSql(sql)
    assert.deepEqual(parsed.errors, [])
    const config = parseDiagram(JSON.stringify(sqlToERConfig(parsed, { mergeManyToMany: false })))
    assert.equal(config.nodes.filter(n => n.type === 'erEntity').length, graph.length)
    assert.equal(config.edges.length, graph.reduce((sum, links) => sum + links.size, 0))
    let baseline: DiagramConfig | undefined, control: DiagramConfig | undefined, ranked: DiagramConfig | undefined
    const result = gridChenLayout(config, false, (base, first, candidates, place) => {
      const options = [...candidates]
      baseline = base
      control = comparator(base, first, options, place) ?? base
      ranked = rank(base, first, options, place) ?? base
      return ranked
    })
    if (!result) continue // Route through the ordinary fallback in the application.
    assert.ok(baseline && control && ranked && result === ranked)
    const semantics = (layout: DiagramConfig) => layout.edges.map(e => [e.id, e.source, e.target, e.data?.sourceCard, e.data?.targetCard])
    assert.deepEqual(semantics(result), semantics(baseline))
    const before = measureErLayout(baseline), after = measureErLayout(result), other = measureErLayout(control)
    if (ranked !== baseline) assert.ok(beatsBaseline(after, before))
    for (const stat of [all, group]) {
      stat.eligible++
      if (after.cost < before.cost) stat.improved++
      if (after.cost < other.cost) stat.wins++
      if (after.cost > other.cost) stat.losses++
      if (after.length < before.length) stat.shorter++
      if (after.length > before.length) stat.longer++
      stat.beforeBends += before.bends
      stat.afterBends += after.bends
      stat.beforeLength += before.length
      stat.afterLength += after.length
      stat.beforeCrossings += before.crossings
      stat.afterCrossings += after.crossings
      stat.beforeCost += before.cost
      stat.afterCost += after.cost
      stat.violations += after.violations
    }
  }
  const sha256 = hash.digest('hex')
  assert.equal(sha256, gridDigest)
  assert.equal(all.total, 336)
  assert.equal(all.violations, 0)
  return { sha256, all, groups: Object.fromEntries(groups) }
}
