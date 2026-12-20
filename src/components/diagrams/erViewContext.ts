import { createContext } from 'react'
import type { DiagramConfig, ERNotation } from '../../types/diagram'

export const ErViewContext = createContext<{ mode: ERNotation; rendered?: DiagramConfig }>({ mode: 'chen' })
