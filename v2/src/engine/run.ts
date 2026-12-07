import type { Block, Field, Pending, Project, Row, Run, Spec, Step, Value } from '../model'
import { saveRun } from '../lib/store'
import { hash, uid } from '../lib/util'
import { execute } from './exec'
import { scopeEdges, scopeOrder, stepKey, valueNames } from './graph'
import type { Env } from './values'

/**
 * Follows the flowchart. Every step's result is kept on the run, so running again
 * replays what's done and picks up where it stopped: after a person answers, after
 * a failure is fixed, or after a block is changed and its results cleared.
 */

export const specsOf = (p: Project): Map<string, Spec> => new Map(p.blocks.filter((b) => b.understanding).map((b) => [b.id, b.understanding!.spec]))

export const specsBasis = (p: Project) => hash(p.blocks.map((b) => [b.id, b.understanding?.basis ?? '']))

export function newRun(p: Project, name: string, test = false): Run {
  const now = Date.now()
  return { id: uid('run'), projectId: p.id, name, basis: specsBasis(p), status: 'running', steps: {}, answers: {}, test, createdAt: now, updatedAt: now }
}

interface Walk {
  project: Project
  specs: Map<string, Spec>
  names: Map<string, string>
  run: Run
  signal?: AbortSignal
  onChange: () => void
  pendings: Pending[]
  failed?: string
}

type Status = 'done' | 'paused' | 'failed'

const comparePath = (a: number[], b: number[]) => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? -1) - (b[i] ?? -1)
    if (d) return d
  }
  return 0
}

async function persist(w: Walk) {
  w.run.updatedAt = Date.now()
  await saveRun(w.run)
  w.onChange()
}

function setStep(w: Walk, step: Step) {
  w.run.steps[step.key] = step
}

/** Runs one scope: the top level, or one item of a For each box */
async function walkScope(w: Walk, scope: string | undefined, path: number[], env: Env): Promise<Status> {
  const order = scopeOrder(w.project, scope)
  const edges = scopeEdges(w.project, scope)
  for (const b of order) {
    if (w.signal?.aborted) return 'failed'
    const key = stepKey(b.id, path)
    const incoming = edges.filter((e) => e.t === b.id)
    const active = !incoming.length || incoming.some((e) => {
      const src = w.run.steps[stepKey(e.s, path)]
      if (!src || src.status !== 'done') return false
      if (src.chose === undefined || !e.label) return true
      return src.chose.trim().toLowerCase() === e.label.trim().toLowerCase()
    })
    if (!active) {
      if (w.run.steps[key]?.status !== 'skipped') setStep(w, { key, blockId: b.id, path, status: 'skipped', log: [], startedAt: Date.now(), endedAt: Date.now() })
      continue
    }
    const st = await runBlock(w, b, path, env)
    if (st !== 'done') return st
  }
  return 'done'
}

async function runBlock(w: Walk, b: Block, path: number[], env: Env): Promise<Status> {
  const key = stepKey(b.id, path)
  const name = w.names.get(b.id)!
  const prev = w.run.steps[key]
  if (prev?.status === 'done') {
    if (prev.value) env[name] = prev.value
    return 'done'
  }
  const spec = w.specs.get(b.id)
  const startedAt = Date.now()
  const log: Step['log'] = []
  const fail = async (error: string) => {
    setStep(w, { key, blockId: b.id, path, status: 'failed', error, log, startedAt, endedAt: Date.now() })
    w.failed ??= key
    await persist(w)
    return 'failed' as const
  }
  if (!spec) return fail('This block hasn’t been built yet. Build the tool first.')
  if (spec.kind === 'foreach') return runForeach(w, b, spec, path, env, key)
  // Show it as running
  delete w.run.steps[key]
  w.onChange()
  try {
    const r = await execute({
      project: w.project, block: b, spec, env, path, key, run: w.run, answer: w.run.answers[key], signal: w.signal,
      log: (text) => { log.push({ at: Date.now(), text }); w.onChange() },
      save: () => persist(w),
    })
    if ('wait' in r) {
      w.pendings.push({ key, blockId: b.id, path, kind: r.kind, label: r.wait })
      return 'paused'
    }
    setStep(w, { key, blockId: b.id, path, status: 'done', value: r.value, chose: r.chose, log, startedAt, endedAt: Date.now() })
    if (r.value) env[name] = r.value
    await persist(w)
    return 'done'
  } catch (e) {
    return fail((e as Error).message || String(e))
  }
}

function itemsOf(v: Value): Value[] {
  if (v.kind === 'table') return v.rows.map((r) => {
    const values: Record<string, string[] | string | number | boolean | null> = { _id: r._id }
    for (const c of v.columns) values[c.key] = (r[c.key] as string | number | boolean | null) ?? null
    return { kind: 'record' as const, fields: v.columns, values, sources: r._sources as Record<string, import('../model').Source> | undefined }
  })
  if (v.kind === 'files') return v.files.map((f) => ({ kind: 'files' as const, files: [f] }))
  if (v.kind === 'record') {
    // A record holding a list (e.g. columns a person picked): one item per entry
    const list = Object.values(v.values).find(Array.isArray) as string[] | undefined
    return (list ?? []).map((x, i) => ({ kind: 'record' as const, fields: [{ key: 'value', label: 'Value', type: 'text' as const }], values: { _id: `i${i + 1}`, value: x } }))
  }
  return [v]
}

async function runForeach(w: Walk, b: Block, spec: Extract<Spec, { kind: 'foreach' }>, path: number[], env: Env, key: string): Promise<Status> {
  const startedAt = Date.now()
  const over = env[spec.over]
  if (!over) {
    setStep(w, { key, blockId: b.id, path, status: 'failed', error: `“${spec.over}” isn’t available here, so there is nothing to repeat over.`, log: [], startedAt, endedAt: Date.now() })
    w.failed ??= key
    await persist(w)
    return 'failed'
  }
  const items = itemsOf(over)
  const itemName = spec.item ? spec.item.toLowerCase().replace(/[^\w]+/g, '_') : 'item'
  const results: Status[] = new Array(items.length)
  // A few items at a time: steps are keyed by item, so items don't share results
  let next = 0
  await Promise.all(Array.from({ length: Math.min(3, items.length) }, async () => {
    while (next < items.length) {
      const i = next++
      const childEnv: Env = { ...env, item: items[i], [itemName]: items[i] }
      results[i] = await walkScope(w, b.id, [...path, i], childEnv)
      if (results[i] === 'failed' && w.failed) next = items.length
    }
  }))
  if (results.includes('failed')) return 'failed'
  if (results.includes('paused')) return 'paused'
  const value = collect(w, b, items, path)
  setStep(w, { key, blockId: b.id, path, status: 'done', value, log: [{ at: Date.now(), text: `Repeated for ${items.length} item${items.length === 1 ? '' : 's'}` }], startedAt, endedAt: Date.now() })
  env[w.names.get(b.id)!] = value
  await persist(w)
  return 'done'
}

/** One table for the whole box: a row per item, with what each block inside found. A block that returns a table gives a row per table row. */
function collect(w: Walk, box: Block, items: Value[], path: number[]): Value {
  const children = scopeOrder(w.project, box.id)
  const columns: Field[] = []
  const addCol = (f: Field) => { if (!columns.some((c) => c.key === f.key)) columns.push(f) }
  const rows: Row[] = []
  items.forEach((item, i) => {
    const base: Row = { _id: item.kind === 'record' ? String(item.values._id ?? `i${i + 1}`) : `i${i + 1}` }
    let sources: Record<string, import('../model').Source> = {}
    if (item.kind === 'record') {
      for (const f of item.fields) { addCol(f); base[f.key] = item.values[f.key] as never }
      sources = { ...(item.sources ?? {}) }
    } else if (item.kind === 'files') {
      addCol({ key: 'file', label: 'File', type: 'text' })
      base.file = item.files.map((f) => f.name).join(', ')
    }
    let stacked: Row[] | undefined
    for (const c of children) {
      const st = w.run.steps[stepKey(c.id, [...path, i])]
      const name = w.names.get(c.id)!
      if (!st || st.status !== 'done' || !st.value) continue
      const v = st.value
      if (c.kind === 'branch' && st.chose !== undefined) { addCol({ key: name, label: c.title, type: 'text' }); base[name] = st.chose; continue }
      if (v.kind === 'record') {
        for (const f of v.fields) { addCol(f); base[f.key] = v.values[f.key] as never }
        if (v.sources) sources = { ...sources, ...v.sources }
      } else if (v.kind === 'doc') { addCol({ key: name, label: c.title, type: 'text' }); base[name] = v.markdown }
      else if (v.kind === 'files') { addCol({ key: name, label: c.title, type: 'text' }); base[name] = v.files.map((f) => f.name).join(', ') }
      else if (v.kind === 'table') {
        for (const f of v.columns) addCol(f)
        stacked = v.rows
      }
    }
    if (Object.keys(sources).length) base._sources = sources
    if (stacked) stacked.forEach((r, j) => rows.push({ ...base, ...r, _id: `${base._id}.${r._id ?? j + 1}`, _sources: { ...sources, ...((r._sources as object) ?? {}) } }))
    else rows.push(base)
  })
  return { kind: 'table', columns: columns.filter((c) => c.key !== '_id'), rows }
}

/** Runs as far as it can: until it finishes, waits for a person, or a step fails */
export async function advance(project: Project, run: Run, onChange: () => void, signal?: AbortSignal): Promise<Run> {
  const w: Walk = { project, specs: specsOf(project), names: valueNames(project), run, signal, onChange, pendings: [] }
  run.status = 'running'
  run.pending = undefined
  for (const [k, s] of Object.entries(run.steps)) if (s.status === 'failed') delete run.steps[k]
  onChange()
  const st = await walkScope(w, undefined, [], {})
  if (signal?.aborted) {
    run.status = 'failed'
  } else if (st === 'failed' || w.failed) {
    run.status = 'failed'
  } else if (w.pendings.length) {
    run.status = 'waiting'
    run.pending = w.pendings.sort((a, b) => comparePath(a.path, b.path))[0]
  } else run.status = 'done'
  await persist(w)
  return run
}

/** Clears a block's results, and everything after it, so the next advance does them again */
export function clearFrom(project: Project, run: Run, ids: Set<string>, keepAnswers = true) {
  for (const [k, s] of Object.entries(run.steps)) if (ids.has(s.blockId)) delete run.steps[k]
  // A review was of the results it saw; when they're redone, it's done again
  const reviews = new Set(project.blocks.filter((b) => b.kind === 'review' && ids.has(b.id)).map((b) => b.id))
  for (const k of Object.keys(run.answers)) if (reviews.has(k.split('@')[0]) || (!keepAnswers && ids.has(k.split('@')[0]))) delete run.answers[k]
  if (run.drafts) for (const k of Object.keys(run.drafts)) if (ids.has(k.split('@')[0]) && !keepAnswers) delete run.drafts[k]
  run.basis = specsBasis(project)
}

/** Results of the whole run, top level, in flowchart order */
export function topSteps(project: Project, run: Run): Step[] {
  return scopeOrder(project, undefined).map((b) => run.steps[b.id]).filter((s): s is Step => !!s)
}
