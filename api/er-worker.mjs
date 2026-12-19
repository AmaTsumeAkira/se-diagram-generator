// Node 20 does not load TypeScript worker entry points directly.
import { parentPort } from 'node:worker_threads'
import { tsImport } from 'tsx/esm/api'

const { layoutErWithElk } = await tsImport('../src/utils/erElkLayout.ts', import.meta.url)
parentPort.on('message', async ({ nodes, edges }) => {
  try {
    const result = await layoutErWithElk(nodes, edges, undefined,
      candidate => parentPort.postMessage({ candidate }))
    parentPort.postMessage({ result })
  } catch (error) {
    parentPort.postMessage({ error: String(error) })
  }
})
