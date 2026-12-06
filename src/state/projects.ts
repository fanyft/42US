import type { Project } from '../types'
import { blankProject, sampleProject } from '../lib/sample'
import { uid } from '../lib/id'
import { EXAMPLES } from '../lib/examples'

/**
 * Multi-project storage (browser localStorage).
 *   flowbuild.projects.v1   → { activeId, list: ProjectMeta[] }
 *   flowbuild.p.<id>        → Project (flowchart + app instructions)
 *   flowbuild.chat.<id>     → assistant conversation
 *   flowbuild.build.<id>    → last built app spec
 * Every access is wrapped: storage can be unavailable (private mode, sandbox).
 */

export interface ProjectMeta {
  id: string
  name: string
  createdAt: number
  updatedAt: number
}

interface Index {
  activeId: string
  list: ProjectMeta[]
}

const INDEX_KEY = 'flowbuild.projects.v1'
const LEGACY_PROJECT = 'flowbuild.project.v1'
const LEGACY_CHAT = 'flowbuild.chat.v1'

export const projectKey = (id: string) => `flowbuild.p.${id}`
export const chatKey = (id: string) => `flowbuild.chat.${id}`
export const buildKey = (id: string) => `flowbuild.build.${id}`
export const appStateKey = (id: string) => `flowbuild.appstate.${id}`
/** Claude's saved brief and the decision log (lib/knowledge) */
export const knowledgeKey = (id: string) => `flowbuild.knowledge.${id}`

export function readJSON<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : null
  } catch {
    return null
  }
}

export function writeJSON(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

export function removeKey(key: string) {
  try {
    localStorage.removeItem(key)
  } catch {
    /* ignore */
  }
}

/** In-memory fallback so the app still works when storage is unavailable. */
const memory = new Map<string, Project>()

export function loadProject(id: string): Project | null {
  const p = readJSON<Project>(projectKey(id)) ?? memory.get(id) ?? null
  return p && Array.isArray(p.nodes) && Array.isArray(p.edges) ? p : null
}

export function saveProject(id: string, p: Project) {
  memory.set(id, p)
  writeJSON(projectKey(id), p)
}

function saveIndex(ix: Index) {
  writeJSON(INDEX_KEY, ix)
}

/** Loads the project index, migrating the single-project storage of earlier versions. */
export function loadIndex(): Index {
  return addExamples(loadOrCreateIndex())
}

const EXAMPLES_KEY = 'flowbuild.examples.v1'

/** Adds each example project once (a deleted example doesn't come back); the newest one opens. */
function addExamples(ix: Index): Index {
  const done = readJSON<string[]>(EXAMPLES_KEY) ?? []
  const todo = EXAMPLES.filter((e) => !done.includes(e.key))
  if (!todo.length) return ix
  let next = ix
  for (const e of todo) {
    const project = structuredClone(e.project)
    const id = uid('p')
    saveProject(id, project)
    if (e.build) writeJSON(buildKey(id), e.build)
    if (e.knowledge) writeJSON(knowledgeKey(id), e.knowledge)
    if (e.appState) writeJSON(appStateKey(id), e.appState)
    const now = Date.now()
    next = { activeId: id, list: [{ id, name: project.appName, createdAt: now, updatedAt: now }, ...next.list] }
  }
  saveIndex(next)
  writeJSON(EXAMPLES_KEY, [...done, ...todo.map((e) => e.key)])
  return next
}

function loadOrCreateIndex(): Index {
  const ix = readJSON<Index>(INDEX_KEY)
  if (ix && Array.isArray(ix.list) && ix.list.length) {
    if (!ix.list.some((m) => m.id === ix.activeId)) ix.activeId = ix.list[0].id
    return ix
  }
  // First run (or upgrade): one project from the legacy slot, else the sample
  const legacy = readJSON<Project>(LEGACY_PROJECT)
  const project = legacy && Array.isArray(legacy.nodes) ? legacy : sampleProject()
  const id = uid('p')
  saveProject(id, project)
  const chat = readJSON<unknown[]>(LEGACY_CHAT)
  if (chat) writeJSON(chatKey(id), chat)
  const now = Date.now()
  const fresh: Index = { activeId: id, list: [{ id, name: project.appName || 'Untitled App', createdAt: now, updatedAt: now }] }
  saveIndex(fresh)
  return fresh
}

export type NewProjectKind = 'blank' | 'sample' | 'describe'

export function createProject(ix: Index, kind: NewProjectKind, name?: string): Index {
  const base = kind === 'sample' ? sampleProject() : blankProject()
  const project: Project = { ...base, appName: name?.trim() || (kind === 'sample' ? base.appName : 'Untitled App') }
  const id = uid('p')
  saveProject(id, project)
  const now = Date.now()
  const next: Index = { activeId: id, list: [{ id, name: project.appName, createdAt: now, updatedAt: now }, ...ix.list] }
  saveIndex(next)
  return next
}

export function duplicateProject(ix: Index, id: string): Index {
  const src = loadProject(id)
  if (!src) return ix
  const nid = uid('p')
  const name = `${src.appName} (copy)`
  saveProject(nid, { ...src, appName: name })
  const chat = readJSON<unknown[]>(chatKey(id))
  if (chat) writeJSON(chatKey(nid), chat)
  const know = readJSON<unknown>(knowledgeKey(id))
  if (know) writeJSON(knowledgeKey(nid), know)
  const now = Date.now()
  const next: Index = { activeId: nid, list: [{ id: nid, name, createdAt: now, updatedAt: now }, ...ix.list] }
  saveIndex(next)
  return next
}

export function deleteProject(ix: Index, id: string): Index {
  removeKey(projectKey(id))
  removeKey(chatKey(id))
  removeKey(buildKey(id))
  removeKey(appStateKey(id))
  removeKey(knowledgeKey(id))
  memory.delete(id)
  const list = ix.list.filter((m) => m.id !== id)
  if (!list.length) return createProject({ activeId: '', list: [] }, 'blank')
  const activeId = ix.activeId === id ? [...list].sort((a, b) => b.updatedAt - a.updatedAt)[0].id : ix.activeId
  const next = { activeId, list }
  saveIndex(next)
  return next
}

export function switchProject(ix: Index, id: string): Index {
  const next = { ...ix, activeId: id }
  saveIndex(next)
  return next
}

/** Called after each autosave of the active project. */
export function touchProject(ix: Index, id: string, name: string): Index {
  const list = ix.list.map((m) => (m.id === id ? { ...m, name: name || 'Untitled App', updatedAt: Date.now() } : m))
  const next = { ...ix, list }
  saveIndex(next)
  return next
}

export type { Index as ProjectIndex }
