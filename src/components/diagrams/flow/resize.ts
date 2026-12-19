import { createContext } from 'react'
import type { ResizeParams } from '@xyflow/react'

type Resize = (id: string, bounds: ResizeParams, done: boolean) => void
export const ResizeContext = createContext<Resize | null>(null)
