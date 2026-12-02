import { useCallback, useEffect, useRef, useState } from 'react'
import type { Project } from '../types'
import { blankProject } from '../lib/sample'
import { loadProject, saveProject } from './projects'

const MAX_HISTORY = 100

/** Removes transient UI state before saving / snapshotting */
function clean(p: Project): Project {
  return {
    ...p,
    nodes: p.nodes.map(({ selected: _s, dragging: _d, measured: _m, ...n }) => {
      void _s
      void _d
      void _m
      return n as Project['nodes'][number]
    }),
    edges: p.edges.map(({ selected: _s, ...e }) => {
      void _s
      return e
    }),
  }
}

export interface ProjectStore {
  project: Project
  /** Update with an undo checkpoint. `coalesce` merges rapid edits with the same key (e.g. typing). */
  update: (fn: (p: Project) => Project, coalesce?: string) => void
  /** Update without creating an undo checkpoint (selection, dimensions, drag frames). */
  updateSilent: (fn: (p: Project) => Project) => void
  checkpoint: () => void
  undo: () => void
  redo: () => void
  canUndo: boolean
  canRedo: boolean
  replace: (p: Project) => void
  savedAt: number | null
}

export function useProject(projectId: string, onSaved?: (p: Project) => void): ProjectStore {
  const [project, setProject] = useState<Project>(() => loadProject(projectId) ?? blankProject())
  const onSavedRef = useRef(onSaved)
  onSavedRef.current = onSaved
  const firstSave = useRef(true)
  const past = useRef<Project[]>([])
  const future = useRef<Project[]>([])
  const [, setHistoryVersion] = useState(0)
  const bump = () => setHistoryVersion((v) => v + 1)
  const [savedAt, setSavedAt] = useState<number | null>(null)
  const last = useRef<{ key?: string; t: number }>({ t: 0 })
  const projectRef = useRef(project)
  projectRef.current = project

  const pushPast = useCallback((snap: Project) => {
    past.current = [...past.current.slice(-MAX_HISTORY + 1), clean(snap)]
    future.current = []
    bump()
  }, [])

  const update = useCallback(
    (fn: (p: Project) => Project, coalesce?: string) => {
      const now = Date.now()
      const merge = coalesce && last.current.key === coalesce && now - last.current.t < 1200
      if (!merge) pushPast(projectRef.current)
      last.current = { key: coalesce, t: now }
      setProject((p) => fn(p))
    },
    [pushPast],
  )

  const updateSilent = useCallback((fn: (p: Project) => Project) => setProject((p) => fn(p)), [])

  const checkpoint = useCallback(() => {
    last.current = { t: 0 }
    pushPast(projectRef.current)
  }, [pushPast])

  const undo = useCallback(() => {
    if (!past.current.length) return
    const prev = past.current[past.current.length - 1]
    past.current = past.current.slice(0, -1)
    future.current = [clean(projectRef.current), ...future.current]
    last.current = { t: 0 }
    setProject(prev)
    bump()
  }, [])

  const redo = useCallback(() => {
    if (!future.current.length) return
    const next = future.current[0]
    future.current = future.current.slice(1)
    past.current = [...past.current, clean(projectRef.current)]
    last.current = { t: 0 }
    setProject(next)
    bump()
  }, [])

  const replace = useCallback(
    (p: Project) => {
      pushPast(projectRef.current)
      setProject(p)
    },
    [pushPast],
  )

  // Flush on unmount (e.g. switching projects before the debounce fires)
  useEffect(() => () => saveProject(projectId, clean(projectRef.current)), [projectId])

  // Autosave (debounced)
  useEffect(() => {
    const t = setTimeout(() => {
      const cleaned = clean(project)
      saveProject(projectId, cleaned)
      setSavedAt(Date.now())
      // Don't bump "last edited" just for opening a project
      if (firstSave.current) firstSave.current = false
      else onSavedRef.current?.(cleaned)
    }, 400)
    return () => clearTimeout(t)
  }, [project, projectId])

  return {
    project,
    update,
    updateSilent,
    checkpoint,
    undo,
    redo,
    canUndo: past.current.length > 0,
    canRedo: future.current.length > 0,
    replace,
    savedAt,
  }
}
