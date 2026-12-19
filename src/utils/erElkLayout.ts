// Node/API entry point. In the browser the search runs in erLayout.worker.
import ELK from 'elkjs/lib/elk.bundled.js'
import type { DiagramConfig } from '../types/diagram'
import { layoutErWithElk as search } from './erLayoutSearch'

const elk = new ELK()
export function layoutErWithElk(nodes: DiagramConfig['nodes'], edges: DiagramConfig['edges'], direction?: 'RIGHT' | 'DOWN',
  onBest?: (layout: DiagramConfig) => void) {
  return search(elk, nodes, edges, direction, true, onBest)
}
