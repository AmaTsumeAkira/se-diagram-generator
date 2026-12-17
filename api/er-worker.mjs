// Node 20 does not load TypeScript worker entry points directly.
import { parentPort } from 'node:worker_threads'
import { tsImport } from 'tsx/esm/api'

const { layoutErWithElk } = await tsImport('../src/utils/erElkLayout.ts', import.meta.url)
parentPort.on('message', async ({ nodes, edges }) => {
  try {
    parentPort.postMessage({ result: await layoutErWithElk(nodes, edges) })
  } catch (error) {
    parentPort.postMessage({ error: String(error) })
  }
})
