import { createContext, useContext } from 'react'

export interface CanvasActions {
  duplicate: (id: string) => void
  remove: (id: string) => void
  askAI: (id: string) => void
  renameHeading: (id: string, text: string) => void
  previewing: boolean
}

export const CanvasActionsContext = createContext<CanvasActions>({
  duplicate: () => {},
  remove: () => {},
  askAI: () => {},
  renameHeading: () => {},
  previewing: false,
})

export const useCanvasActions = () => useContext(CanvasActionsContext)
