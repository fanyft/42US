import { useCallback, useEffect, useRef, useState } from 'react'
import type { Blueprint } from './model'
import { uid } from './lib/util'

const INDEX = 'fb3.index'
const KEY = (id: string) => 'fb3.bp.' + id

interface Index { ids: string[]; activeId?: string }

const read = <T,>(k: string): T | undefined => { try { const s = localStorage.getItem(k); return s ? (JSON.parse(s) as T) : undefined } catch { return undefined } }
const write = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* storage full or blocked: keep working in memory */ } }

export function newBlueprint(): Blueprint {
  const now = Date.now()
  return { id: uid('bp'), name: 'New blueprint', brief: '', platform: 'unsure', stage: 'brief', steps: [], links: [], createdAt: now, updatedAt: now }
}

export function listBlueprints(): Blueprint[] {
  const ix = read<Index>(INDEX) ?? { ids: [] }
  return ix.ids.map((id) => read<Blueprint>(KEY(id))).filter((b): b is Blueprint => !!b).sort((a, b) => b.updatedAt - a.updatedAt)
}

/** The open blueprint, saved as it changes; plus the list of all of them */
export function useBlueprints() {
  const [all, setAll] = useState<Blueprint[]>(() => listBlueprints())
  const [bp, setBp] = useState<Blueprint | undefined>(() => { const ix = read<Index>(INDEX); return ix?.activeId ? read<Blueprint>(KEY(ix.activeId)) : undefined })
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => {
    clearTimeout(timer.current)
    if (!bp) return
    timer.current = setTimeout(() => {
      const ix = read<Index>(INDEX) ?? { ids: [] }
      if (!ix.ids.includes(bp.id)) ix.ids.push(bp.id)
      ix.activeId = bp.id
      write(INDEX, ix)
      write(KEY(bp.id), bp)
      setAll(listBlueprints())
    }, 200)
    return () => clearTimeout(timer.current)
  }, [bp])
  const open = useCallback((id?: string) => {
    const ix = read<Index>(INDEX) ?? { ids: [] }
    ix.activeId = id
    write(INDEX, ix)
    setBp(id ? read<Blueprint>(KEY(id)) : undefined)
  }, [])
  const add = useCallback((b: Blueprint) => {
    const ix = read<Index>(INDEX) ?? { ids: [] }
    if (!ix.ids.includes(b.id)) ix.ids.push(b.id)
    ix.activeId = b.id
    write(INDEX, ix)
    write(KEY(b.id), b)
    setBp(b)
    setAll(listBlueprints())
  }, [])
  const remove = useCallback((id: string) => {
    const ix = read<Index>(INDEX) ?? { ids: [] }
    ix.ids = ix.ids.filter((x) => x !== id)
    if (ix.activeId === id) ix.activeId = undefined
    write(INDEX, ix)
    try { localStorage.removeItem(KEY(id)) } catch { /* ignore */ }
    setBp((b) => (b?.id === id ? undefined : b))
    setAll(listBlueprints())
  }, [])
  return { bp, setBp, all, open, add, remove }
}
