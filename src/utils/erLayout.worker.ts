import weightsUrl from '../models/er-xy-v1.bin?url'
import ELK from 'elkjs/lib/elk-api.js'
import workerUrl from 'elkjs/lib/elk-worker.min.js?url'
import type { DiagramConfig } from '../types/diagram'
import { layoutErWithElk } from './erLayoutSearch'

async function loadCoordinates() {
  // Allow a cold 2 MB transfer while reserving most of the 30 s worker budget for layout.
  const response = await fetch(weightsUrl, { signal: AbortSignal.timeout(8000) })
  if (!response.ok) throw new Error('ER coordinate weights unavailable')
  return new Float32Array(await response.arrayBuffer())
}

self.onmessage = async ({ data }: MessageEvent<DiagramConfig & { useModel: boolean }>) => {
  const elk = new ELK({ workerUrl })
  try {
    const config = await layoutErWithElk(elk, data.nodes, data.edges, undefined, data.useModel,
      candidate => self.postMessage({ candidate }), loadCoordinates)
    self.postMessage({ config })
  } catch (error) {
    self.postMessage({ error: String(error) })
  } finally {
    elk.terminateWorker()
  }
}
