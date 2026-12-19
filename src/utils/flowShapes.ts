import type { DiagramConfig } from '../types/diagram'

export const flowSymbols = ['start', 'end', 'process', 'decision', 'inputOutput', 'subprocess', 'document', 'connector'] as const
export type FlowSymbol = typeof flowSymbols[number]
export type FlowNode = DiagramConfig['nodes'][number]
export const flowSides = ['top', 'right', 'bottom', 'left'] as const
export type FlowSide = typeof flowSides[number]
export type FlowPoint = [number, number]

/** Additional process symbols keep the original four semantic node types. */
export function flowSymbol(node: FlowNode): FlowSymbol {
  if (node.type === 'decision' || node.type === 'start' || node.type === 'end') return node.type
  const symbol = node.data.flowShape
  return symbol === 'inputOutput' || symbol === 'document' || symbol === 'connector' || symbol === 'subprocess'
    ? symbol : 'process'
}

export function flowType(symbol: FlowSymbol) {
  return symbol === 'start' || symbol === 'end' || symbol === 'decision' ? symbol : 'process'
}

export function flowSide(value: unknown) {
  return flowSides.find(side => side === value)
}

export function symbolOutline(shape: FlowSymbol, w: number, h: number): string {
  if (shape === 'inputOutput') return `M ${w * .14} 0 H ${w} L ${w * .86} ${h} H 0 Z`
  if (shape === 'document') return `M 0 0 H ${w} V ${h * .86} C ${w * .62} ${h * .38} ${w * .38} ${h * 1.34} 0 ${h * .86} Z`
  if (shape === 'subprocess') return `M 0 0 H ${w} V ${h} H 0 Z M ${w * .09} 0 V ${h} M ${w * .91} 0 V ${h}`
  if (shape === 'decision') return `M ${w / 2} 0 L ${w} ${h / 2} ${w / 2} ${h} 0 ${h / 2} Z`
  if (shape === 'process') return `M 0 0 H ${w} V ${h} H 0 Z`
  const r = Math.min(w, h) / 2
  return `M ${r} 0 H ${w - r} A ${r} ${r} 0 0 1 ${w - r} ${h} H ${r} A ${r} ${r} 0 0 1 ${r} 0 Z`
}
