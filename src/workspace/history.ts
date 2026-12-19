import type { DiagramConfig } from '../types/diagram'
import type { ContentPatch, Drawing } from './documents'

interface Timeline { past: DiagramConfig[]; future: DiagramConfig[] }
export type Histories = Map<string, Timeline>
export type Step = 'past' | 'future'

export function recordHistory(histories: Histories, drawings: Drawing[], changes: ContentPatch) {
  const next = new Map(histories)
  for (const drawing of drawings) if (changes.has(drawing.id)) {
    const past = histories.get(drawing.id)?.past ?? []
    next.set(drawing.id, { past: [...past.slice(-99), drawing.config], future: [] })
  }
  return next
}

export function stepHistory(histories: Histories, drawing: Drawing, direction: Step) {
  const history = histories.get(drawing.id)
  const value = history?.[direction].at(-1)
  if (!history || !value) return
  const opposite = direction === 'past' ? 'future' : 'past'
  const next = new Map(histories)
  next.set(drawing.id, {
    ...history,
    [direction]: history[direction].slice(0, -1),
    [opposite]: [...history[opposite], drawing.config],
  })
  return { histories: next, changes: new Map([[drawing.id, value]]) }
}
