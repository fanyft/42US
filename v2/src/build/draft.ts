import type { Block, BlockKind, Edge, Project } from '../model'
import { KINDS } from '../blocks'
import { askJson } from '../lib/claude'
import { clip, uid } from '../lib/util'
import { scopeOrder, scopeEdges } from '../engine/graph'

/**
 * Claude drafts a flowchart from a documented procedure: the blocks, in the
 * procedure's own words, for the person to correct before building.
 */

const NODE_W = 240, NODE_H = 96, GAP_X = 50, GAP_Y = 64, PAD = 30, PAD_TOP = 64

/** Lays the flowchart out top to bottom; boxes grow to fit what's inside them */
export function layout(p: Project): Project {
  const blocks = new Map(p.blocks.map((b) => [b.id, { ...b }]))
  const size = new Map<string, { w: number; h: number }>()
  const place = (scope: string | undefined) => {
    const order = scopeOrder(p, scope)
    for (const b of order) if (b.kind === 'foreach') place(b.id)
    const edges = scopeEdges(p, scope)
    const level = new Map<string, number>()
    for (const b of order) {
      const ins = edges.filter((e) => e.t === b.id).map((e) => (level.get(e.s) ?? -1) + 1)
      level.set(b.id, ins.length ? Math.max(...ins) : 0)
    }
    const rows: string[][] = []
    for (const b of order) (rows[level.get(b.id)!] ??= []).push(b.id)
    const dim = (id: string) => size.get(id) ?? { w: NODE_W, h: NODE_H }
    let y = scope ? PAD_TOP : 0
    let maxW = 0
    const rowWidths = rows.map((r) => r.reduce((t, id) => t + dim(id).w, 0) + GAP_X * (r.length - 1))
    const widest = Math.max(NODE_W, ...rowWidths)
    rows.forEach((r, i) => {
      let x = (scope ? PAD : 0) + (widest - rowWidths[i]) / 2
      const h = Math.max(...r.map((id) => dim(id).h))
      for (const id of r) {
        const b = blocks.get(id)!
        b.x = Math.round(x)
        b.y = Math.round(y)
        x += dim(id).w + GAP_X
      }
      maxW = Math.max(maxW, x - GAP_X)
      y += h + GAP_Y
    })
    if (scope) {
      const box = blocks.get(scope)!
      const w = Math.max(360, widest + PAD * 2)
      const h = Math.max(200, y - GAP_Y + PAD)
      box.w = w
      box.h = h
      size.set(scope, { w, h })
    }
  }
  place(undefined)
  return { ...p, blocks: p.blocks.map((b) => blocks.get(b.id)!) }
}

interface Drafted {
  name?: string
  blocks?: { ref?: string; kind?: string; title?: string; words?: string; inside?: string }[]
  edges?: { from?: string; to?: string; label?: string }[]
  notes?: string[]
}

export async function draftFromProcedure(project: Project, procedure: string, signal?: AbortSignal): Promise<{ project: Project; notes: string[] }> {
  const kinds = KINDS.map((k) => `- ${k.kind} (${k.name}): ${k.line}`).join('\n')
  const r = await askJson<Drafted>(`You are Flowbuild’s builder. An auditor wants a tool that carries out a documented procedure. Draft the flowchart: the steps of the procedure as blocks, connected by arrows, in the procedure’s own words.

The blocks (use each kind as often as needed, or not at all, in whatever order the procedure needs):
${kinds}

How to draft:
- One block per step a person or the tool actually does. Name each block with a short title, and write its "words": what happens in that step, in the auditor’s language, specific enough to build from (what comes in, what is checked or calculated, thresholds, what comes out). Take details from the procedure; don’t invent requirements it doesn’t state.
- Data in for each file or listing the procedure starts from. Person input wherever someone must choose, enter or confirm something before the work continues (e.g. parameters, which columns to test).
- Exact rule for anything calculated or matched exactly (sample sizes, selections, differences, thresholds); Claude works for reading documents, extracting, judging or writing.
- When steps repeat per item (per selection, per invoice, per account), put them inside a For each block: give those blocks "inside": "<ref of the For each>".
- Branch where the procedure goes different ways; label each arrow leaving it with the path name.
- End with Review (tickmarks and sign-off) and Output (the workpaper or memo) if the procedure calls for them.
- Arrows go from each step to the next. An arrow into a For each box means the box starts after that step.

The procedure:
${clip(procedure, 40000)}

Reply with ONLY JSON:
{"name": "<short name for the tool>", "blocks": [{"ref": "b1", "kind": "<kind>", "title": "<title>", "words": "<what happens>", "inside": "<ref of a For each, if inside one>"}], "edges": [{"from": "b1", "to": "b2", "label": "<only for arrows leaving a Branch>"}], "notes": ["<anything in the procedure the tool can’t do, or that you weren’t sure about>"]}`, { signal, tier: 'default' })
  const kindSet = new Set(KINDS.map((k) => k.kind))
  const refs = new Map<string, string>()
  const blocks: Block[] = []
  for (const d of r.blocks ?? []) {
    const kind = (kindSet.has(d.kind as BlockKind) ? d.kind : 'claude') as BlockKind
    const id = uid('b')
    if (d.ref) refs.set(d.ref, id)
    blocks.push({ id, kind, title: String(d.title ?? kind).slice(0, 80), words: String(d.words ?? ''), x: 0, y: 0, ...(kind === 'foreach' ? { w: 560, h: 320 } : {}) })
  }
  ;(r.blocks ?? []).forEach((d, i) => {
    const parent = d.inside ? refs.get(d.inside) : undefined
    if (parent && blocks.find((b) => b.id === parent)?.kind === 'foreach' && parent !== blocks[i].id) blocks[i].parent = parent
  })
  const edges: Edge[] = []
  for (const e of r.edges ?? []) {
    const from = e.from ? refs.get(e.from) : undefined
    const to = e.to ? refs.get(e.to) : undefined
    if (from && to && from !== to && !edges.some((x) => x.from === from && x.to === to)) edges.push({ id: uid('e'), from, to, ...(e.label ? { label: String(e.label) } : {}) })
  }
  if (!blocks.length) throw new Error('Claude couldn’t find steps in that document.')
  const next: Project = layout({ ...project, name: project.blocks.length || project.name !== 'Untitled tool' ? project.name : (r.name || project.name), procedure, blocks, edges, updatedAt: Date.now() })
  return { project: next, notes: (r.notes ?? []).map(String) }
}
