import { compactChenLayout } from '../utils/erCompactLayout'
import { useEffect, useMemo, useState } from 'react'
import type { DiagramConfig } from '../types/diagram'
import { needsErLayout } from '../utils/erPlacement'

const basic = new WeakMap<DiagramConfig, DiagramConfig>()
const ranked = new WeakMap<DiagramConfig, DiagramConfig>()
type Result = { source: DiagramConfig; config: DiagramConfig; error?: string; useModel: boolean }

export function useErElkLayout(source: DiagramConfig, enabled: boolean, useModel = true) {
  const cache = useModel ? ranked : basic
  const [result, setResult] = useState<Result | null>(null)
  const compact = useMemo(() => enabled ? compactChenLayout(source) : undefined, [enabled, source])
  const run = enabled && !compact && needsErLayout(source.nodes)
  useEffect(() => {
    if (!run || cache.has(source)) return
    let worker: Worker | undefined
    let stopped = false
    const timer = window.setTimeout(() => finish({ error: 'Layout timed out' }), 30000)
    function stop() {
      stopped = true
      window.clearTimeout(timer)
      worker?.terminate()
    }
    function finish({ config, error }: { config?: DiagramConfig; error?: string }) {
      if (stopped) return
      stop()
      if (config) cache.set(source, config)
      setResult({ source, config: config ?? source, error, useModel })
    }
    try {
      worker = new Worker(new URL('../utils/erLayout.worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = event => finish(event.data)
      worker.onerror = event => finish({ error: event.message || 'Layout failed' })
      worker.postMessage({ nodes: source.nodes, edges: source.edges, useModel })
    } catch (error) {
      queueMicrotask(() => finish({ error: String(error) }))
    }
    return stop
  }, [source, run, cache, useModel])
  const current = run && result?.source === source && result.useModel === useModel ? result : null
  const cached = run ? cache.get(source) : undefined
  return { config: compact ?? cached ?? current?.config ?? source, pending: run && !cached && !current, error: current?.error }
}
