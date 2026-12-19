import ELK from 'elkjs/lib/elk-api.js'
import workerUrl from 'elkjs/lib/elk-worker.min.js?url'
import type { DiagramConfig } from '../types/diagram'
import { layoutErWithElk } from './erLayoutSearch'

self.onmessage = async ({ data }: MessageEvent<DiagramConfig & { useModel: boolean }>) => {
  const elk = new ELK({ workerUrl })
  try {
    const config = await layoutErWithElk(elk, data.nodes, data.edges, undefined, data.useModel,
      candidate => self.postMessage({ candidate }))
    self.postMessage({ config })
  } catch (error) {
    self.postMessage({ error: String(error) })
  } finally {
    elk.terminateWorker()
  }
}
