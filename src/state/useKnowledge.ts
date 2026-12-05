import { useCallback, useEffect, useRef, useState } from 'react'
import { loadKnowledge, saveKnowledge, type Knowledge } from '../lib/knowledge'

/** The project's saved brief and decision log (stored beside the project, outside undo history). */
export function useKnowledge(projectId: string) {
  const [k, setK] = useState<Knowledge>(() => loadKnowledge(projectId))
  const ref = useRef(k)
  useEffect(() => {
    const next = loadKnowledge(projectId)
    ref.current = next
    setK(next)
  }, [projectId])
  /** Updates synchronously (ref) so a build started right after sees the change. */
  const update = useCallback(
    (fn: (k: Knowledge) => Knowledge) => {
      const next = fn(ref.current)
      ref.current = next
      saveKnowledge(projectId, next)
      setK(next)
    },
    [projectId],
  )
  return { k, ref, update }
}
