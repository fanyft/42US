import type { AppEdge, AppNode, BlockNode, HeadingNode, Project } from '../types'
import { isBlock, isHeading } from '../types'
import { COL_GAP, NODE_H, NODE_W, ROW_GAP } from './sample'

export interface Workflow {
  id: string
  name: string
  heading?: HeadingNode
  nodeIds: string[]
  /** blocks in topological order */
  ordered: BlockNode[]
  bbox: { x: number; y: number; w: number; h: number }
}

export function blockNodes(nodes: AppNode[]): BlockNode[] {
  return nodes.filter(isBlock)
}

/** Connected components of block nodes (edges treated as undirected). */
export function components(nodes: AppNode[], edges: AppEdge[]): string[][] {
  const blocks = blockNodes(nodes)
  const adj = new Map<string, Set<string>>()
  blocks.forEach((b) => adj.set(b.id, new Set()))
  edges.forEach((e) => {
    if (adj.has(e.source) && adj.has(e.target)) {
      adj.get(e.source)!.add(e.target)
      adj.get(e.target)!.add(e.source)
    }
  })
  const seen = new Set<string>()
  const out: string[][] = []
  for (const b of blocks) {
    if (seen.has(b.id)) continue
    const stack = [b.id]
    const comp: string[] = []
    seen.add(b.id)
    while (stack.length) {
      const cur = stack.pop()!
      comp.push(cur)
      adj.get(cur)!.forEach((n) => {
        if (!seen.has(n)) {
          seen.add(n)
          stack.push(n)
        }
      })
    }
    out.push(comp)
  }
  return out
}

export function topoOrder(ids: string[], nodes: AppNode[], edges: AppEdge[]): BlockNode[] {
  const set = new Set(ids)
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const indeg = new Map<string, number>()
  ids.forEach((id) => indeg.set(id, 0))
  const es = edges.filter((e) => set.has(e.source) && set.has(e.target))
  es.forEach((e) => indeg.set(e.target, (indeg.get(e.target) ?? 0) + 1))
  const sortByPos = (a: string, b: string) => {
    const pa = byId.get(a)!.position
    const pb = byId.get(b)!.position
    return pa.x - pb.x || pa.y - pb.y
  }
  const queue = ids.filter((id) => indeg.get(id) === 0).sort(sortByPos)
  const result: string[] = []
  const done = new Set<string>()
  while (queue.length) {
    const id = queue.shift()!
    if (done.has(id)) continue
    done.add(id)
    result.push(id)
    const next = es.filter((e) => e.source === id).map((e) => e.target)
    next.forEach((t) => {
      indeg.set(t, (indeg.get(t) ?? 1) - 1)
      if (indeg.get(t)! <= 0) queue.push(t)
    })
    queue.sort(sortByPos)
  }
  // cycles: append remaining by position
  ids.filter((id) => !done.has(id)).sort(sortByPos).forEach((id) => result.push(id))
  return result.map((id) => byId.get(id) as BlockNode)
}

function bboxOf(nodes: AppNode[]) {
  const xs = nodes.map((n) => n.position.x)
  const ys = nodes.map((n) => n.position.y)
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  const w = Math.max(...nodes.map((n) => n.position.x + (n.measured?.width ?? NODE_W))) - x
  const h = Math.max(...nodes.map((n) => n.position.y + (n.measured?.height ?? NODE_H))) - y
  return { x, y, w, h }
}

export function getWorkflows(project: Pick<Project, 'nodes' | 'edges'>): Workflow[] {
  const { nodes, edges } = project
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const headings = nodes.filter(isHeading)
  const usedHeadings = new Set<string>()
  const comps = components(nodes, edges)
    .map((ids) => ({ ids, bbox: bboxOf(ids.map((id) => byId.get(id)!)) }))
    .sort((a, b) => a.bbox.y - b.bbox.y || a.bbox.x - b.bbox.x)

  return comps.map((c, i) => {
    const ordered = topoOrder(c.ids, nodes, edges)
    // closest heading above & overlapping horizontally
    let best: HeadingNode | undefined
    let bestDist = Infinity
    for (const h of headings) {
      if (usedHeadings.has(h.id)) continue
      const dy = c.bbox.y - h.position.y
      const withinX = h.position.x >= c.bbox.x - 160 && h.position.x <= c.bbox.x + c.bbox.w
      if (dy > -30 && dy < 260 && withinX && dy < bestDist) {
        best = h
        bestDist = dy
      }
    }
    if (best) usedHeadings.add(best.id)
    const fallback =
      ordered.find((b) => b.data.type === 'process')?.data.name ?? ordered[0]?.data.name ?? `Workflow ${i + 1}`
    return {
      id: c.ids.slice().sort()[0],
      name: best?.data.text?.trim() || fallback,
      heading: best,
      nodeIds: c.ids,
      ordered,
      bbox: c.bbox,
    }
  })
}

export function workflowOf(nodeId: string | undefined, project: Pick<Project, 'nodes' | 'edges'>): Workflow | undefined {
  if (!nodeId) return undefined
  return getWorkflows(project).find((w) => w.nodeIds.includes(nodeId) || w.heading?.id === nodeId)
}

/** Longest-path ranks for a left-to-right layout. */
export function layoutComponent(ids: string[], nodes: AppNode[], edges: AppEdge[], origin: { x: number; y: number }) {
  const ordered = topoOrder(ids, nodes, edges).map((n) => n.id)
  const set = new Set(ids)
  const es = edges.filter((e) => set.has(e.source) && set.has(e.target))
  const rank = new Map<string, number>()
  ordered.forEach((id) => {
    const preds = es.filter((e) => e.target === id).map((e) => rank.get(e.source))
    const r = preds.filter((p): p is number => p !== undefined)
    rank.set(id, r.length ? Math.max(...r) + 1 : 0)
  })
  const rows = new Map<number, number>()
  const pos = new Map<string, { x: number; y: number }>()
  ordered.forEach((id) => {
    const r = rank.get(id)!
    const row = rows.get(r) ?? 0
    rows.set(r, row + 1)
    pos.set(id, { x: origin.x + r * COL_GAP, y: origin.y + row * ROW_GAP })
  })
  return pos
}

export function canvasBottom(nodes: AppNode[]): number {
  if (!nodes.length) return 0
  return Math.max(...nodes.map((n) => n.position.y + (n.type === 'heading' ? 40 : (n.measured?.height ?? NODE_H))))
}

export function canvasLeft(nodes: AppNode[]): number {
  const blocks = nodes.filter((n) => n.type === 'block')
  if (!blocks.length) return 40
  return Math.min(...blocks.map((n) => n.position.x))
}

export const outgoing = (id: string, edges: AppEdge[]) => edges.filter((e) => e.source === id)
export const incoming = (id: string, edges: AppEdge[]) => edges.filter((e) => e.target === id)
