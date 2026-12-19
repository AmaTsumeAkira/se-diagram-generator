import type { DiagramConfig } from '../types/diagram'

/** Identical worker, time budget, and fallback for canvas and batch export. */
export function runErWorker(source: DiagramConfig, useModel: boolean, signal: AbortSignal) {
  type Result = { config?: DiagramConfig; error?: string }
  return new Promise<Result>(resolve => {
    if (signal.aborted) return resolve({})
    let worker: Worker | undefined
    let best: DiagramConfig | undefined
    const timer = window.setTimeout(() => finish({ error: 'Layout timed out' }), 30000)
    const abort = () => finish({})
    function finish(result: Result) {
      signal.removeEventListener('abort', abort)
      window.clearTimeout(timer)
      worker?.terminate()
      // Cancellation always discards this job, including its intermediate layouts.
      resolve(result.error && best ? { ...result, config: best } : result)
    }
    signal.addEventListener('abort', abort, { once: true })
    try {
      worker = new Worker(new URL('./erLayout.worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = ({ data }: MessageEvent<Result | { candidate: DiagramConfig }>) => {
        if ('candidate' in data) best = data.candidate
        else finish(data)
      }
      worker.onerror = event => finish({ error: event.message || 'Layout failed' })
      worker.postMessage({ nodes: source.nodes, edges: source.edges, useModel })
    } catch (error) {
      finish({ error: String(error) })
    }
  })
}
