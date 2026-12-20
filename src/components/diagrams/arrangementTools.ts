import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  BetweenHorizontalStart,
  BetweenVerticalStart,
  type LucideIcon,
} from 'lucide-react'
import type { Arrangement } from '../../utils/canvasGeometry'
export type Tool = { label: string; Icon: LucideIcon; run: () => void; disabled?: boolean; active?: boolean }

export function arrangementTools(en: boolean, count: number): (Omit<Tool, 'run'> & { action: Arrangement })[] {
  return [
    { label: en ? 'Align centers vertically' : '垂直居中对齐', Icon: AlignCenterVertical, action: 'centerX' },
    { label: en ? 'Align centers horizontally' : '水平居中对齐', Icon: AlignCenterHorizontal, action: 'centerY' },
    {
      label: en ? 'Distribute horizontally' : '水平等距',
      Icon: BetweenVerticalStart,
      action: 'spaceX',
      disabled: count < 3,
    },
    {
      label: en ? 'Distribute vertically' : '垂直等距',
      Icon: BetweenHorizontalStart,
      action: 'spaceY',
      disabled: count < 3,
    },
  ]
}
