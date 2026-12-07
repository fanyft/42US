import type { FileRef, Project, Run } from '../model'
import { uid } from './util'

/**
 * Where Flowbuild keeps things, in this browser: projects in localStorage, and
 * uploaded files, their text and runs in IndexedDB.
 */

const INDEX = 'fb2.projects'
const P = (id: string) => `fb2.p.${id}`

export interface ProjectIndex {
  list: { id: string; name: string; updatedAt: number }[]
  activeId?: string
}

function read<T>(key: string): T | undefined {
  try {
    const s = localStorage.getItem(key)
    return s ? (JSON.parse(s) as T) : undefined
  } catch {
    return undefined
  }
}

function write(key: string, v: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(v))
    return true
  } catch {
    return false
  }
}

export const loadIndex = (): ProjectIndex => read<ProjectIndex>(INDEX) ?? { list: [] }
export const saveIndex = (ix: ProjectIndex) => write(INDEX, ix)
export const loadProject = (id: string) => read<Project>(P(id))

export function saveProject(p: Project): boolean {
  const ok = write(P(p.id), p)
  const ix = loadIndex()
  const meta = { id: p.id, name: p.name, updatedAt: p.updatedAt }
  const i = ix.list.findIndex((m) => m.id === p.id)
  if (i >= 0) ix.list[i] = meta
  else ix.list.unshift(meta)
  saveIndex(ix)
  return ok
}

export function deleteProject(id: string) {
  try { localStorage.removeItem(P(id)) } catch { /* ignore */ }
  const ix = loadIndex()
  ix.list = ix.list.filter((m) => m.id !== id)
  if (ix.activeId === id) ix.activeId = ix.list[0]?.id
  saveIndex(ix)
  void runsOf(id).then((runs) => runs.forEach((r) => void deleteRun(r.id)))
}

export function newProject(name = 'Untitled tool'): Project {
  const now = Date.now()
  return { id: uid('p'), name, blocks: [], edges: [], createdAt: now, updatedAt: now }
}

/* ---------- IndexedDB ---------- */

let dbp: Promise<IDBDatabase | null> | undefined
function db(): Promise<IDBDatabase | null> {
  dbp ??= new Promise((resolve) => {
    try {
      const req = indexedDB.open('flowbuild2', 1)
      req.onupgradeneeded = () => {
        const d = req.result
        d.createObjectStore('files')
        d.createObjectStore('text')
        d.createObjectStore('runs').createIndex('project', 'projectId')
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return dbp
}

async function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  const d = await db()
  if (!d) return undefined
  return new Promise((resolve) => {
    try {
      const r = fn(d.transaction(store, mode).objectStore(store))
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => resolve(undefined)
    } catch {
      resolve(undefined)
    }
  })
}

/** Files that couldn't be stored stay in memory for this session */
const memFiles = new Map<string, Blob>()
const memText = new Map<string, string>()

export async function putFile(file: File | Blob, name?: string): Promise<FileRef> {
  const ref: FileRef = { id: uid('f'), name: name ?? (file as File).name ?? 'file', type: file.type || guessType(name ?? (file as File).name ?? ''), size: file.size }
  memFiles.set(ref.id, file)
  await tx('files', 'readwrite', (s) => s.put(file, ref.id))
  return ref
}

export async function getFile(ref: FileRef): Promise<File | undefined> {
  const b = memFiles.get(ref.id) ?? (await tx<Blob>('files', 'readonly', (s) => s.get(ref.id)))
  if (!b) return undefined
  memFiles.set(ref.id, b)
  return b instanceof File && b.name === ref.name ? b : new File([b], ref.name, { type: ref.type })
}

export async function getText(id: string): Promise<string | undefined> {
  return memText.get(id) ?? (await tx<string>('text', 'readonly', (s) => s.get(id)))
}

export async function putText(id: string, text: string) {
  memText.set(id, text)
  await tx('text', 'readwrite', (s) => s.put(text, id))
}

export async function saveRun(r: Run) {
  await tx('runs', 'readwrite', (s) => s.put(r, r.id))
  memRuns.set(r.id, r)
}

const memRuns = new Map<string, Run>()

export async function runsOf(projectId: string): Promise<Run[]> {
  const d = await db()
  let list: Run[] = []
  if (d) {
    list = (await new Promise<Run[]>((resolve) => {
      try {
        const r = d.transaction('runs').objectStore('runs').index('project').getAll(projectId)
        r.onsuccess = () => resolve(r.result as Run[])
        r.onerror = () => resolve([])
      } catch {
        resolve([])
      }
    }))
  }
  for (const r of memRuns.values()) if (r.projectId === projectId && !list.some((x) => x.id === r.id)) list.push(r)
  return list.sort((a, b) => b.createdAt - a.createdAt)
}

export async function deleteRun(id: string) {
  memRuns.delete(id)
  await tx('runs', 'readwrite', (s) => s.delete(id))
}

export function guessType(name: string): string {
  const ext = name.toLowerCase().split('.').pop() ?? ''
  return ({
    pdf: 'application/pdf', csv: 'text/csv', tsv: 'text/tab-separated-values', txt: 'text/plain', md: 'text/markdown',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    json: 'application/json', html: 'text/html', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  } as Record<string, string>)[ext] ?? 'application/octet-stream'
}
