import type { Block, Edge, Project } from '../model'
import { slug } from '../lib/util'

/** The name each block's output goes by, unique in the project */
export function valueNames(p: Pick<Project, 'blocks'>): Map<string, string> {
  const out = new Map<string, string>()
  const used = new Set<string>(['item'])
  for (const b of p.blocks) {
    let n = slug(b.title || b.kind)
    if (used.has(n)) { let i = 2; while (used.has(`${n}_${i}`)) i++; n = `${n}_${i}` }
    used.add(n)
    out.set(b.id, n)
  }
  return out
}

export const byId = (p: Pick<Project, 'blocks'>) => new Map(p.blocks.map((b) => [b.id, b]))

/** The For each boxes a block sits in, innermost first */
export function enclosing(b: Block, map: Map<string, Block>): Block[] {
  const out: Block[] = []
  let cur = b.parent ? map.get(b.parent) : undefined
  while (cur) { out.push(cur); cur = cur.parent ? map.get(cur.parent) : undefined }
  return out
}

/** A block as seen from a scope: itself if it's in the scope, else the box in the scope that holds it */
function lift(id: string, scope: string | undefined, map: Map<string, Block>): string | undefined {
  let cur = map.get(id)
  while (cur) {
    if (cur.parent === scope) return cur.id
    cur = cur.parent ? map.get(cur.parent) : undefined
  }
  return undefined
}

export interface ScopeEdge extends Edge {
  /** Endpoints as seen from the scope */
  s: string
  t: string
}

/** Edges between the blocks of one scope (top level, or inside one box) */
export function scopeEdges(p: Pick<Project, 'blocks' | 'edges'>, scope: string | undefined): ScopeEdge[] {
  const map = byId(p)
  const out: ScopeEdge[] = []
  for (const e of p.edges) {
    const s = lift(e.from, scope, map), t = lift(e.to, scope, map)
    if (s && t && s !== t) out.push({ ...e, s, t })
  }
  return out
}

/** Blocks of a scope in an order where each comes after what flows into it */
export function scopeOrder(p: Pick<Project, 'blocks' | 'edges'>, scope: string | undefined): Block[] {
  const blocks = p.blocks.filter((b) => b.parent === scope)
  const edges = scopeEdges(p, scope)
  const indeg = new Map(blocks.map((b) => [b.id, 0]))
  for (const e of edges) indeg.set(e.t, (indeg.get(e.t) ?? 0) + 1)
  // Ties go top-to-bottom, then left-to-right, the way people read a flowchart
  const pos = (b: Block) => b.y * 10000 + b.x
  const ready = blocks.filter((b) => !indeg.get(b.id)).sort((a, b) => pos(a) - pos(b))
  const out: Block[] = []
  const seen = new Set<string>()
  while (ready.length) {
    const b = ready.shift()!
    if (seen.has(b.id)) continue
    seen.add(b.id)
    out.push(b)
    for (const e of edges.filter((e) => e.s === b.id)) {
      indeg.set(e.t, (indeg.get(e.t) ?? 1) - 1)
      if (!indeg.get(e.t)) {
        const nb = blocks.find((x) => x.id === e.t)
        if (nb) { ready.push(nb); ready.sort((a, b) => pos(a) - pos(b)) }
      }
    }
  }
  // Blocks caught in a loop go last, in reading order
  for (const b of blocks.filter((b) => !seen.has(b.id)).sort((a, b) => pos(a) - pos(b))) out.push(b)
  return out
}

/** Every block whose output this block can read: what comes before it, and the items of the boxes it's in */
export function upstream(p: Pick<Project, 'blocks' | 'edges'>, blockId: string): { block: Block; inside: boolean }[] {
  const map = byId(p)
  const b = map.get(blockId)
  if (!b) return []
  const boxes = enclosing(b, map)
  const boxIds = new Set(boxes.map((x) => x.id))
  const seen = new Set<string>()
  const out: { block: Block; inside: boolean }[] = []
  const queue = [b.id, ...boxes.map((x) => x.id)]
  while (queue.length) {
    const id = queue.shift()!
    for (const e of p.edges.filter((e) => e.to === id)) {
      // What flows in, as seen from where this block sits
      let src = map.get(e.from)
      while (src && src.parent && !boxIds.has(src.parent) && src.parent !== b.parent) src = map.get(src.parent)
      if (!src || seen.has(src.id) || src.id === b.id || boxIds.has(src.id)) continue
      seen.add(src.id)
      out.push({ block: src, inside: !!src.parent && (boxIds.has(src.parent) || src.parent === b.parent) })
      queue.push(src.id)
    }
  }
  return out
}

/** Blocks that come after this one, at any depth (for clearing results downstream) */
export function downstream(p: Pick<Project, 'blocks' | 'edges'>, blockId: string): Set<string> {
  const map = byId(p)
  const out = new Set<string>([blockId])
  const add = (id: string) => {
    for (const c of p.blocks.filter((x) => x.parent === id)) if (!out.has(c.id)) { out.add(c.id); add(c.id); next(c.id) }
  }
  const next = (id: string) => {
    for (const e of p.edges.filter((e) => e.from === id)) {
      if (out.has(e.to)) continue
      out.add(e.to)
      add(e.to)
      next(e.to)
    }
    const blk = map.get(id)
    // A box's result is made from what's inside it, and whatever follows the box follows that
    if (blk?.parent && !out.has(blk.parent)) { out.add(blk.parent); next(blk.parent) }
  }
  add(blockId)
  next(blockId)
  return out
}

export const stepKey = (blockId: string, path: number[]) => (path.length ? `${blockId}@${path.join('.')}` : blockId)
