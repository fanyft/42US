import type { Blueprint, Step } from './model'

export const NODE_W = 260
export const NODE_H = 118
const GAP_X = 60, GAP_Y = 70

/** Places the steps top to bottom by how they follow each other; side paths sit beside */
export function layout(bp: Blueprint): Blueprint {
  const ids = bp.steps.map((s) => s.id)
  const order = new Map(ids.map((id, i) => [id, i]))
  const out = new Map<string, string[]>(ids.map((id) => [id, []]))
  for (const l of bp.links) if (out.has(l.from) && out.has(l.to)) out.get(l.from)!.push(l.to)
  // Arrows that go back up (a retry, a repeat) don't push steps down
  const back = new Set<string>()
  const state = new Map<string, number>()
  const visit = (id: string) => {
    state.set(id, 1)
    for (const t of out.get(id)!) {
      if (state.get(t) === 1) back.add(id + '>' + t)
      else if (!state.get(t)) visit(t)
    }
    state.set(id, 2)
  }
  for (const id of ids) if (!state.get(id)) visit(id)
  const rank = new Map<string, number>(ids.map((id) => [id, 0]))
  for (let pass = 0; pass < ids.length; pass++) {
    let moved = false
    for (const l of bp.links) {
      if (back.has(l.from + '>' + l.to) || !rank.has(l.from) || !rank.has(l.to)) continue
      const r = rank.get(l.from)! + 1
      if (r > rank.get(l.to)!) { rank.set(l.to, r); moved = true }
    }
    if (!moved) break
  }
  // A step inside a loop sits at least one row below the loop
  for (const s of bp.steps) if (s.inside && rank.has(s.inside) && rank.get(s.id)! <= rank.get(s.inside)!) rank.set(s.id, rank.get(s.inside)! + 1)
  const rows = new Map<number, Step[]>()
  for (const s of bp.steps) { const r = rank.get(s.id)!; rows.set(r, [...(rows.get(r) ?? []), s]) }
  const placed = new Map<string, { x: number; y: number }>()
  const parents = (id: string) => bp.links.filter((l) => l.to === id && !back.has(l.from + '>' + l.to)).map((l) => l.from)
  for (const r of [...rows.keys()].sort((a, b) => a - b)) {
    const row = rows.get(r)!
    const want = (s: Step) => { const ps = parents(s.id).map((p) => placed.get(p)?.x).filter((x): x is number => x !== undefined); return ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : 0 }
    row.sort((a, b) => want(a) - want(b) || order.get(a.id)! - order.get(b.id)!)
    const width = row.length * NODE_W + (row.length - 1) * GAP_X
    let x = row.length === 1 ? want(row[0]) : Math.round((row.map(want).reduce((a, b) => a + b, 0) / row.length) - width / 2 + NODE_W / 2)
    for (const s of row) {
      placed.set(s.id, { x, y: r * (NODE_H + GAP_Y) })
      x += NODE_W + GAP_X
    }
  }
  // Keep steps in a row from overlapping after centring under their parents
  for (const row of rows.values()) {
    const sorted = [...row].sort((a, b) => placed.get(a.id)!.x - placed.get(b.id)!.x)
    for (let i = 1; i < sorted.length; i++) {
      const p = placed.get(sorted[i - 1].id)!, q = placed.get(sorted[i].id)!
      if (q.x < p.x + NODE_W + GAP_X) q.x = p.x + NODE_W + GAP_X
    }
  }
  return { ...bp, steps: bp.steps.map((s) => ({ ...s, ...placed.get(s.id)! })) }
}

/** The area a loop covers: the loop and every step inside it */
export function loopBox(bp: Blueprint, loop: Step): { x: number; y: number; w: number; h: number } | undefined {
  const inner = innerSteps(bp, loop.id)
  if (!inner.length) return undefined
  const all = [loop, ...inner]
  const x0 = Math.min(...all.map((s) => s.x)) - 24, y0 = loop.y - 36
  const x1 = Math.max(...all.map((s) => s.x + NODE_W)) + 24, y1 = Math.max(...all.map((s) => s.y + NODE_H)) + 24
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

export function innerSteps(bp: Blueprint, loopId: string): Step[] {
  const out: Step[] = []
  const add = (id: string) => { for (const s of bp.steps) if (s.inside === id && !out.includes(s)) { out.push(s); if (s.kind === 'loop') add(s.id) } }
  add(loopId)
  return out
}
