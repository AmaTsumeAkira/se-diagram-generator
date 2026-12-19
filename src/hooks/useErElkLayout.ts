import { runErWorker } from '../utils/browserErLayout'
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
    const controller = new AbortController()
    void runErWorker(source, useModel, controller.signal).then(({ config, error }) => {
      if (controller.signal.aborted) return
      if (config && !error) cache.set(source, config)
      setResult({ source, config: config ?? source, error, useModel })
    })
    return () => controller.abort()
  }, [source, run, cache, useModel])
  const current = run && result?.source === source && result.useModel === useModel ? result : null
  const cached = run ? cache.get(source) : undefined
  return { config: compact ?? cached ?? current?.config ?? source, pending: run && !cached && !current,
    error: current?.error, partial: !!current?.error && current.config !== source }
}
