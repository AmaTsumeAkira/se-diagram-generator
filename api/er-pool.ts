import { Worker } from 'node:worker_threads'
import type { DiagramConfig } from '../src/types/diagram.ts'

export type LayoutResult = DiagramConfig & { layoutWarning?: string }
type Job = {
  config: DiagramConfig
  candidate?: DiagramConfig
  resolve: (result: LayoutResult) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}
export class LayoutBusy extends Error {}
export class LayoutTimeout extends Error {}

/** One search per worker. The deadline includes queue time, and late replies are discarded. */
export function createLayoutPool({ concurrency = 2, maxWaiting = 8, timeoutMs = 30_000,
  spawnWorker = () => new Worker(new URL('./er-worker.mjs', import.meta.url)) } = {}) {
  const workers = new Map<Worker, Job | null>()
  const waiting: Job[] = []
  let closed = false

  function interrupted(job: Job, error: Error) {
    if (closed || !job.candidate) return job.reject(error)
    const cause = error instanceof LayoutTimeout ? '超时' : '中断'
    job.resolve({ ...job.candidate, layoutWarning: `ER 布局搜索${cause}，已保留通过几何检查的最佳候选布局。` })
  }

  function discard(worker: Worker, reason: Error) {
    const job = workers.get(worker)
    if (job === undefined) return
    workers.delete(worker)
    if (job) {
      clearTimeout(job.timer)
      interrupted(job, reason)
    }
    void worker.terminate()
    dispatch()
  }

  function startWorker() {
    const worker = spawnWorker()
    workers.set(worker, null)
    worker.on('message', ({ result, error, candidate }) => {
      const job = workers.get(worker)
      if (!job) return
      if (candidate) {
        job.candidate = candidate
        return
      }
      clearTimeout(job.timer)
      workers.set(worker, null)
      if (error) interrupted(job, new Error(error))
      else job.resolve(result)
      dispatch()
    })
    worker.on('error', error => discard(worker, error))
    worker.on('exit', code => discard(worker, new Error(`Layout worker exited (${code})`)))
    return worker
  }

  function dispatch() {
    while (!closed && waiting.length) {
      let worker = [...workers].find(([, job]) => !job)?.[0]
      if (!worker && workers.size >= concurrency) return
      const job = waiting.shift()!
      try {
        worker ??= startWorker()
        workers.set(worker, job)
        worker.postMessage(job.config)
      } catch (error) {
        if (worker) workers.set(worker, null)
        clearTimeout(job.timer)
        job.reject(error as Error)
      }
    }
  }

  function layout(config: DiagramConfig) {
    return new Promise<LayoutResult>((resolve, reject) => {
      if (closed || (workers.size >= concurrency && waiting.length >= maxWaiting &&
          [...workers.values()].every(Boolean))) {
        reject(new LayoutBusy('ER 布局任务已满，请稍后重试'))
        return
      }
      const timer = setTimeout(() => {
        const timeout = new LayoutTimeout('ER 布局超时，请简化图表或选择其他表示法')
        const index = waiting.indexOf(job)
        if (index !== -1) {
          waiting.splice(index, 1)
          reject(timeout)
          return
        }
        for (const [worker, running] of workers) {
          if (running === job) return discard(worker, timeout)
        }
      }, timeoutMs)
      const job = { config, resolve, reject, timer }
      waiting.push(job)
      dispatch()
    })
  }

  function close() {
    closed = true
    const error = new Error('Layout pool closed')
    for (const job of waiting.splice(0)) {
      clearTimeout(job.timer)
      job.reject(error)
    }
    for (const worker of workers.keys()) discard(worker, error)
  }
  return { layout, close }
}
