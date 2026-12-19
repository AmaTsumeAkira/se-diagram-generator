import { symbolOutline, type FlowSymbol } from '../../../utils/flowShapes'

export default function SymbolIcon({ type }: { type: FlowSymbol }) {
  const w = type === 'connector' ? 28 : type === 'decision' ? 46 : 50
  const h = type === 'decision' ? 32 : type === 'start' || type === 'end' ? 22 : 28
  return <svg width="62" height="38" viewBox="-31 -19 62 38" fill="white" stroke="currentColor" strokeWidth="1.65" aria-hidden>
    <path transform={`translate(${-w / 2} ${-h / 2})`} d={symbolOutline(type, w, h)} />
  </svg>
}
