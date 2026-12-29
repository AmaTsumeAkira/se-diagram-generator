// Node/API entry point. In the browser the search runs in erLayout.worker.
import { readFile } from 'node:fs/promises'
import ELK from 'elkjs/lib/elk.bundled.js'
import type { DiagramConfig } from '../types/diagram'
import { layoutErWithElk as search } from './erLayoutSearch'

const elk = new ELK()
let weights: Float32Array | undefined
async function loadCoordinates() {
  if (!weights) {
    const data = await readFile(new URL('../models/er-xy-v1.bin', import.meta.url))
    weights = new Float32Array(data.buffer, data.byteOffset, data.byteLength / 4)
  }
  return weights
}

export function layoutErWithElk(nodes: DiagramConfig['nodes'], edges: DiagramConfig['edges'], direction?: 'RIGHT' | 'DOWN',
  onBest?: (layout: DiagramConfig) => void) {
  return search(elk, nodes, edges, direction, true, onBest, loadCoordinates)
}
