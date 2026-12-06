import type { AIAction } from '../ai/types'
import type { AiMark, AppEdge, AppNode, BlockData, BlockNode, Project } from '../types'
import { isBlock } from '../types'
import { BLOCKS } from './blocks'
import { canvasBottom, canvasLeft, components, layoutComponent } from './graph'
import { uid } from './id'
import { COL_GAP, NODE_H, ROW_GAP, makeBlockData, makeEdge } from './sample'

export interface ApplyResult {
  project: Project
  newIds: string[]
  touchedIds: string[]
  deletedIds: string[]
}

function overlaps(nodes: AppNode[], pos: { x: number; y: number }, ignore: Set<string>) {
  return nodes.some(
    (n) => !ignore.has(n.id) && Math.abs(n.position.x - pos.x) < 200 && Math.abs(n.position.y - pos.y) < NODE_H,
  )
}

/**
 * Applies AI actions to a project. Pure: returns a new project.
 * `refs` used by actions (e.g. "new1") are mapped to real node ids.
 * With `mark`, affected items get an aiMark so the canvas can preview changes.
 */
export function applyActions(project: Project, actions: AIAction[], mark = false): ApplyResult {
  let nodes: AppNode[] = project.nodes.map((n) => ({ ...n, data: { ...n.data } }) as AppNode)
  let edges: AppEdge[] = project.edges.map((e) => ({ ...e }))
  let appInstructions = project.appInstructions
  let appName = project.appName
  const refMap = new Map<string, string>()
  const resolve = (r: string) => refMap.get(r) ?? r
  const newIds: string[] = []
  const touched = new Set<string>()
  const deleted: string[] = []
  const unplaced = new Set<string>()
  const nearHint = new Map<string, string>()
  const rearrange: string[][] = []
  const headingFor = new Map<string, string[]>()

  const setMark = (n: AppNode, m: AiMark) => {
    if (mark) (n.data as BlockData).aiMark = m
  }

  for (const a of actions) {
    switch (a.kind) {
      case 'addBlock': {
        const id = uid('n')
        refMap.set(a.ref, id)
        const node: BlockNode = {
          id,
          type: 'block',
          position: { x: 0, y: 0 },
          data: makeBlockData(a.block.type, {
            name: a.block.name || BLOCKS[a.block.type].defaultName,
            instructions: a.block.instructions,
            considerations: a.block.considerations,
            fields: a.block.fields,
            spec: a.block.spec,
          }),
          selected: false,
        }
        setMark(node, 'add')
        nodes.push(node)
        newIds.push(id)
        unplaced.add(id)
        if (a.near) nearHint.set(id, a.near)
        break
      }
      case 'duplicateBlock': {
        const src = nodes.find((n) => n.id === resolve(a.id))
        if (!src || !isBlock(src)) break
        const id = uid('n')
        refMap.set(a.ref, id)
        const node: BlockNode = {
          ...src,
          id,
          selected: false,
          position: { x: src.position.x + 40, y: src.position.y + ROW_GAP },
          data: { ...src.data, fields: { ...src.data.fields }, name: `${src.data.name} (copy)` },
        }
        setMark(node, 'add')
        nodes.push(node)
        newIds.push(id)
        break
      }
      case 'updateBlock': {
        const n = nodes.find((x) => x.id === resolve(a.id))
        if (!n || !isBlock(n)) break
        const { fields, ...rest } = a.changes
        n.data = {
          ...n.data,
          ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)),
          fields: { ...n.data.fields, ...(fields ?? {}) },
        }
        if (!newIds.includes(n.id)) {
          setMark(n, 'update')
          touched.add(n.id)
        }
        break
      }
      case 'deleteBlock': {
        const id = resolve(a.id)
        if (mark) {
          const n = nodes.find((x) => x.id === id)
          if (n) setMark(n, 'delete')
          edges = edges.map((e) => (e.source === id || e.target === id ? { ...e, data: { aiMark: 'delete' } } : e))
        } else {
          nodes = nodes.filter((x) => x.id !== id)
          edges = edges.filter((e) => e.source !== id && e.target !== id)
        }
        deleted.push(id)
        break
      }
      case 'connect': {
        const s = resolve(a.source)
        const t = resolve(a.target)
        if (s === t || !nodes.some((n) => n.id === s) || !nodes.some((n) => n.id === t)) break
        if (edges.some((e) => e.source === s && e.target === t && e.data?.aiMark !== 'delete')) break
        const srcNode = nodes.find((n) => n.id === s)
        const branch = srcNode && isBlock(srcNode) && srcNode.data.type === 'decision' && edges.some((x) => x.source === s && x.data?.aiMark !== 'delete')
        const e = makeEdge(s, t, a.label, branch ? 'b' : 'r')
        if (mark) e.data = { aiMark: 'add' }
        edges.push(e)
        break
      }
      case 'disconnect': {
        const s = resolve(a.source)
        const t = resolve(a.target)
        if (mark) edges = edges.map((e) => (e.source === s && e.target === t ? { ...e, data: { aiMark: 'delete' } } : e))
        else edges = edges.filter((e) => !(e.source === s && e.target === t))
        break
      }
      case 'addHeading': {
        const id = uid('h')
        refMap.set(a.ref, id)
        nodes.push({ id, type: 'heading', position: { x: 0, y: 0 }, data: { text: a.text, ...(mark ? { aiMark: 'add' as const } : {}) } })
        headingFor.set(id, a.forRefs)
        newIds.push(id)
        break
      }
      case 'rearrange':
        rearrange.push(a.ids.map(resolve))
        break
      case 'updateAppInstructions':
        appInstructions = a.mode === 'replace' ? a.text : [appInstructions.trim(), a.text.trim()].filter(Boolean).join('\n\n')
        break
      case 'renameApp':
        appName = a.name
        break
    }
  }

  // ---- placement of new nodes ----
  const byId = () => new Map(nodes.map((n) => [n.id, n]))
  const placedNow = new Set<string>()
  const liveEdges = edges.filter((e) => e.data?.aiMark !== 'delete')

  // Group of entirely-new blocks → place as a new workflow below everything
  const comps = components(nodes, liveEdges)
  const existingNodes = nodes.filter((n) => !unplaced.has(n.id) && !headingFor.has(n.id))
  let bottom = canvasBottom(existingNodes)
  const left = canvasLeft(existingNodes)
  for (const comp of comps) {
    const allNew = comp.every((id) => unplaced.has(id))
    if (!allNew) continue
    const isolatedWithHint = comp.length === 1 && nearHint.has(comp[0])
    if (isolatedWithHint) continue
    const originY = existingNodes.length ? bottom + 150 : 140
    const pos = layoutComponent(comp, nodes, liveEdges, { x: left, y: originY })
    const m = byId()
    pos.forEach((p, id) => {
      m.get(id)!.position = p
      unplaced.delete(id)
      placedNow.add(id)
    })
    const maxY = Math.max(...[...pos.values()].map((p) => p.y))
    // heading attached to this group?
    for (const [hid, refs] of headingFor) {
      if (refs.map(resolve).some((r) => comp.includes(r))) {
        m.get(hid)!.position = { x: left, y: originY - 74 }
        headingFor.delete(hid)
      }
    }
    bottom = maxY + NODE_H
  }

  // New nodes attached to existing ones
  let guard = 0
  while (unplaced.size && guard++ < 50) {
    const m = byId()
    for (const id of [...unplaced]) {
      const pred = liveEdges.find((e) => e.target === id && !unplaced.has(e.source))
      const succ = liveEdges.find((e) => e.source === id && !unplaced.has(e.target))
      const hint = nearHint.get(id)
      const node = m.get(id)!
      if (pred) {
        const p = m.get(pred.source)!
        const pos = { x: p.position.x + COL_GAP, y: p.position.y }
        // insertion between pred and succ → shift downstream nodes right
        if (succ && m.get(succ.target)!.position.x <= pos.x + 10) {
          shiftDownstream(succ.target, COL_GAP, nodes, liveEdges, new Set([id]))
        }
        while (overlaps(nodes, pos, new Set([id]))) pos.y += ROW_GAP
        node.position = pos
      } else if (succ) {
        const s = m.get(succ.target)!
        const pos = { x: s.position.x - COL_GAP, y: s.position.y + ROW_GAP }
        while (overlaps(nodes, pos, new Set([id]))) pos.y += ROW_GAP
        node.position = pos
      } else if (hint && m.get(resolve(hint))) {
        const h = m.get(resolve(hint))!
        const pos = { x: h.position.x, y: h.position.y + ROW_GAP }
        while (overlaps(nodes, pos, new Set([id]))) pos.y += ROW_GAP
        node.position = pos
      } else {
        // fully isolated, no hint: drop below everything
        const pos = { x: left, y: canvasBottom(nodes.filter((n) => !unplaced.has(n.id))) + 120 }
        node.position = pos
      }
      unplaced.delete(id)
    }
  }
  // leftover headings
  for (const [hid, refs] of headingFor) {
    const m = byId()
    const target = refs.map(resolve).map((r) => m.get(r)).find(Boolean)
    if (target) m.get(hid)!.position = { x: target.position.x, y: target.position.y - 74 }
  }

  // Rearrange requests
  for (const ids of rearrange) {
    const set = new Set(ids)
    const subset = nodes.filter((n) => set.has(n.id) && isBlock(n))
    if (!subset.length) continue
    const comps2 = components(subset, liveEdges)
    let y = Math.min(...subset.map((n) => n.position.y))
    const x = Math.min(...subset.map((n) => n.position.x))
    const m = byId()
    for (const comp of comps2) {
      const pos = layoutComponent(comp, nodes, liveEdges, { x, y })
      pos.forEach((p, id) => {
        const n = m.get(id)!
        if (Math.abs(n.position.x - p.x) > 1 || Math.abs(n.position.y - p.y) > 1) {
          n.position = p
          if (!newIds.includes(id) && mark && !(n.data as BlockData).aiMark) setMark(n, 'update')
          touched.add(id)
        }
      })
      y = Math.max(...[...pos.values()].map((p) => p.y)) + ROW_GAP + 60
    }
  }

  return {
    project: { ...project, appName, appInstructions, nodes, edges },
    newIds,
    touchedIds: [...touched],
    deletedIds: deleted,
  }
}

function shiftDownstream(start: string, dx: number, nodes: AppNode[], edges: AppEdge[], skip: Set<string>) {
  const seen = new Set<string>()
  const stack = [start]
  while (stack.length) {
    const id = stack.pop()!
    if (seen.has(id) || skip.has(id)) continue
    seen.add(id)
    edges.filter((e) => e.source === id).forEach((e) => stack.push(e.target))
  }
  nodes.forEach((n) => {
    if (seen.has(n.id)) n.position = { x: n.position.x + dx, y: n.position.y }
  })
}

export function stripMarks(project: Project): Project {
  return {
    ...project,
    nodes: project.nodes.map((n) => {
      if (!n.data.aiMark) return n
      const { aiMark: _drop, ...rest } = n.data
      void _drop
      return { ...n, data: rest } as AppNode
    }),
    edges: project.edges.map((e) => (e.data?.aiMark ? { ...e, data: {} } : e)),
  }
}

/**
 * Brings what a build wrote on its copy of the flowchart (block specs, new pages and their
 * connections) onto the live project, leaving everything else the user has as it is.
 */
export function adoptSpecs(live: Project, drafted: Project): Project {
  const byId = new Map(drafted.nodes.map((n) => [n.id, n]))
  const nodes = live.nodes.map((n) => {
    const d = byId.get(n.id)
    return d && isBlock(d) && isBlock(n) && d.data.spec !== n.data.spec ? ({ ...n, data: { ...n.data, spec: d.data.spec } } as AppNode) : n
  })
  const liveIds = new Set(live.nodes.map((n) => n.id))
  const added = drafted.nodes.filter((n) => !liveIds.has(n.id))
  const ids = new Set([...liveIds, ...added.map((n) => n.id)])
  const edges = [
    ...live.edges,
    ...drafted.edges.filter((e) => ids.has(e.source) && ids.has(e.target) && !live.edges.some((x) => x.source === e.source && x.target === e.target)),
  ]
  return { ...live, nodes: [...nodes, ...added], edges }
}
