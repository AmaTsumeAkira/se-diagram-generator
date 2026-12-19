import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { GridRefiner } from '../../src/utils/erCompactLayout.ts'
import { evaluateGrid } from './gridHoldout.ts'

// By default compare against the same search budget with length as its only score.
const flag = process.argv.indexOf('--baseline')
let compare: GridRefiner | undefined
if (flag >= 0) {
  const root = resolve(process.argv[flag + 1], 'src')
  const { gridRanker } = await import(pathToFileURL(resolve(root, 'utils/erGridRank.ts')).href)
  compare = gridRanker(JSON.parse(readFileSync(resolve(root, 'models/grid.json'), 'utf8')))
}
console.log(JSON.stringify(evaluateGrid(undefined, compare), null, 2))
