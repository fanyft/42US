import type { BlockNode, Project } from '../types'
import { isBlock } from '../types'
import { getWorkflows, type Workflow } from './graph'
import { knowledgeKey, readJSON, writeJSON } from '../state/projects'
import { BLOCKS } from './blocks'
import { uid } from './id'
import type { SkillVersion } from './skills'

/**
 * What Claude knows about a project beyond the flowchart itself:
 *  - a saved brief per workflow (its understanding from the last build or refresh), and
 *  - a decision log (answers, rules, and the changes the user accepted or turned down).
 * Every AI feature reads it, so the big picture isn't re-derived (or lost) on each request.
 * Kept outside the project so undo/redo of flowchart edits doesn't rewind it.
 */

/** Claude's analysis of one workflow (same shape as the build's analysis). */
export interface AnalysisWorkflow {
  id: string
  goal: string
  inputs: string[]
  steps: { block: string; does: string; needs: string; produces: string }[]
  decisions: { block: string; condition: string; paths: string[] }[]
  outputs: { block: string; contents: string }[]
  gaps: string[]
  assumptions: string[]
}

export interface WorkflowBrief extends Omit<AnalysisWorkflow, 'id'> {
  name: string
  /** Blocks the workflow had when the brief was written */
  blockIds: string[]
  /** Each block's content signature when the brief was written (to tell what changed since) */
  sigs: Record<string, string>
  /** Each block's name when the brief was written */
  names: Record<string, string>
  /** Signature of the connections inside the workflow */
  links: string
  /** The user's corrections; they take precedence over the rest */
  corrections?: string
  writtenAt: number
}

export type DecisionKind = 'answer' | 'rule' | 'accepted' | 'rejected'

export interface DecisionEntry {
  id: string
  at: number
  kind: DecisionKind
  /** One line: "Materiality threshold? → $1,000", or a proposal's summary */
  text: string
  /** What the change did, block by block */
  detail?: string
  source?: 'build' | 'assistant' | 'improve' | 'user'
}

export interface Knowledge {
  briefs: WorkflowBrief[]
  decisions: DecisionEntry[]
}

export const emptyKnowledge = (): Knowledge => ({ briefs: [], decisions: [] })
export const loadKnowledge = (projectId: string): Knowledge => ({ ...emptyKnowledge(), ...(readJSON<Knowledge>(knowledgeKey(projectId)) ?? {}) })
export const saveKnowledge = (projectId: string, k: Knowledge) => writeJSON(knowledgeKey(projectId), k)

/** At most this many log entries are kept (the oldest accepted/rejected ones go first). */
const MAX_LOG = 120

/* ------------------------------ signatures ------------------------------ */

function hash(s: string): string {
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0
  return (h >>> 0).toString(36)
}
const blockSig = (n: BlockNode) => hash(JSON.stringify([n.data.type, n.data.name, n.data.instructions, n.data.considerations ?? '', n.data.fields]))
function linksSig(project: Pick<Project, 'edges'>, ids: string[]): string {
  const set = new Set(ids)
  return hash(
    JSON.stringify(
      project.edges
        .filter((e) => set.has(e.source) && set.has(e.target))
        .map((e) => [e.source, e.target, e.label ?? ''])
        .sort(),
    ),
  )
}
const blockIdsOf = (w: Workflow) => w.ordered.map((b) => b.id)

/* -------------------------------- briefs -------------------------------- */

/** The brief that belongs to a workflow (the one sharing most blocks with it). */
export function matchBrief(briefs: WorkflowBrief[], w: Workflow): WorkflowBrief | undefined {
  const ids = new Set(blockIdsOf(w))
  let best: WorkflowBrief | undefined
  let bestN = 0
  for (const b of briefs) {
    const n = b.blockIds.filter((id) => ids.has(id)).length
    if (n > bestN) {
      best = b
      bestN = n
    }
  }
  return best
}

function makeBrief(project: Project, w: Workflow, a: AnalysisWorkflow, prev?: WorkflowBrief): WorkflowBrief {
  const ids = blockIdsOf(w)
  return {
    name: w.name,
    goal: a.goal,
    inputs: a.inputs,
    steps: a.steps,
    decisions: a.decisions,
    outputs: a.outputs,
    gaps: a.gaps,
    assumptions: a.assumptions,
    blockIds: ids,
    sigs: Object.fromEntries(w.ordered.map((b) => [b.id, blockSig(b)])),
    names: Object.fromEntries(w.ordered.map((b) => [b.id, b.data.name])),
    links: linksSig(project, ids),
    corrections: prev?.corrections,
    writtenAt: Date.now(),
  }
}

/**
 * Saves Claude's analysis (from a build or a refresh) as the brief of each workflow it covers.
 * Workflows it didn't cover keep their brief; briefs of workflows that no longer exist are dropped.
 */
export function mergeBriefs(project: Project, briefs: WorkflowBrief[], analysis: AnalysisWorkflow[]): WorkflowBrief[] {
  const wfs = getWorkflows(project)
  const out: WorkflowBrief[] = []
  for (const w of wfs) {
    const prev = matchBrief(briefs, w)
    // a workflow's id is one of its block ids, so an analysis made before blocks were added still finds its workflow
    const a = analysis.find((x) => x.id === w.id) ?? analysis.find((x) => w.nodeIds.includes(x.id)) ?? (analysis.length === 1 && wfs.length === 1 ? analysis[0] : undefined)
    if (a && (a.goal || a.steps.length)) out.push(makeBrief(project, w, a, prev))
    else if (prev && !out.includes(prev)) out.push(prev)
  }
  return out
}

export interface BriefStatus {
  workflow: Workflow
  brief?: WorkflowBrief
  state: 'missing' | 'current' | 'stale'
  /** Block names changed, added or removed since the brief was written */
  changed: string[]
  added: string[]
  removed: string[]
  linksChanged: boolean
}

export function briefStatus(project: Project, w: Workflow, briefs: WorkflowBrief[]): BriefStatus {
  const brief = matchBrief(briefs, w)
  if (!brief) return { workflow: w, state: 'missing', changed: [], added: [], removed: [], linksChanged: false }
  const now = new Map(w.ordered.map((b) => [b.id, b]))
  const changed = w.ordered.filter((b) => brief.sigs[b.id] && brief.sigs[b.id] !== blockSig(b)).map((b) => b.data.name)
  const added = w.ordered.filter((b) => !brief.sigs[b.id]).map((b) => b.data.name)
  const removed = brief.blockIds.filter((id) => !now.has(id)).map((id) => brief.names?.[id] ?? 'a block')
  const linksChanged = brief.links !== linksSig(project, blockIdsOf(w))
  const stale = changed.length + added.length + removed.length > 0 || linksChanged
  return { workflow: w, brief, state: stale ? 'stale' : 'current', changed, added, removed, linksChanged }
}

export const allBriefStatus = (project: Project, briefs: WorkflowBrief[]) => getWorkflows(project).map((w) => briefStatus(project, w, briefs))

/** The user's corrections to the briefs of the given workflows, for Claude to respect when it re-analyses. */
export function correctionsText(project: Project, briefs: WorkflowBrief[], workflowIds?: Set<string>): string {
  const lines = getWorkflows(project)
    .filter((w) => !workflowIds || workflowIds.has(w.id))
    .map((w) => [w, matchBrief(briefs, w)?.corrections?.trim()] as const)
    .filter(([, c]) => !!c)
    .map(([w, c]) => `- Workflow "${w.name}": ${c}`)
  return lines.join('\n')
}

/* ----------------------------- decision log ----------------------------- */

export function addDecisions(k: Knowledge, entries: Omit<DecisionEntry, 'id' | 'at'>[]): Knowledge {
  if (!entries.length) return k
  const now = Date.now()
  let decisions = [...k.decisions, ...entries.map((e, i) => ({ ...e, id: uid('dl'), at: now + i }))]
  // an answer to the same question replaces the earlier one
  const seen = new Map<string, number>()
  decisions.forEach((d, i) => d.kind === 'answer' && seen.set(questionOf(d.text), i))
  decisions = decisions.filter((d, i) => d.kind !== 'answer' || seen.get(questionOf(d.text)) === i)
  while (decisions.length > MAX_LOG) {
    const drop = decisions.findIndex((d) => d.kind === 'accepted' || d.kind === 'rejected')
    decisions.splice(drop >= 0 ? drop : 0, 1)
  }
  return { ...k, decisions }
}
const questionOf = (text: string) => text.split(' → ')[0].trim().toLowerCase()

/** Answers and rules are part of what the app must do, so builds and runs follow them. */
export function withDecisions(project: Project, decisions: DecisionEntry[]): Project {
  const binding = decisions.filter((d) => d.kind === 'answer' || d.kind === 'rule')
  if (!binding.length) return project
  const head = 'Decisions made before building:'
  const lines = binding.map((d) => `- ${d.text}`).join('\n')
  const cur = project.appInstructions.trim()
  return { ...project, appInstructions: cur.includes(head) ? `${cur}\n${lines}` : `${cur}${cur ? '\n\n' : ''}${head}\n${lines}` }
}

/** A short description of what a proposal does, block by block (for the log). */
export function describeActions(project: Project, actions: { kind: string; [k: string]: unknown }[]): string {
  const name = (id: unknown) => {
    const n = project.nodes.find((x) => x.id === id)
    return n && isBlock(n) ? `“${n.data.name}”` : String(id)
  }
  return actions
    .map((a) => {
      switch (a.kind) {
        case 'addBlock':
          return `added ${(a.block as { type?: string; name?: string })?.type ?? ''} “${(a.block as { name?: string })?.name ?? ''}”`
        case 'updateBlock': {
          const ch = a.changes as Record<string, unknown>
          return `changed ${name(a.id)} (${Object.keys(ch).filter((k) => ch[k] !== undefined).join(', ')})`
        }
        case 'deleteBlock':
          return `removed ${name(a.id)}`
        case 'connect':
          return `connected ${name(a.source)} → ${name(a.target)}${a.label ? ` [${a.label}]` : ''}`
        case 'disconnect':
          return `disconnected ${name(a.source)} → ${name(a.target)}`
        case 'updateAppInstructions':
          return 'updated the app instructions'
        case 'renameApp':
          return `renamed the app to “${a.name}”`
        default:
          return ''
      }
    })
    .filter(Boolean)
    .join('; ')
    .slice(0, 600)
}

/* ---------------------------- context for AI ---------------------------- */

function briefText(s: BriefStatus, full: boolean): string {
  const b = s.brief!
  const lines = [`Workflow "${s.workflow.name}" — goal: ${b.goal || '(not stated)'}`]
  if (b.corrections?.trim()) lines.push(`  The user corrected this brief (this takes precedence): ${b.corrections.trim()}`)
  if (s.state === 'stale') {
    const parts = [s.changed.length && `changed: ${s.changed.join(', ')}`, s.added.length && `added: ${s.added.join(', ')}`, s.removed.length && `removed: ${s.removed.join(', ')}`, s.linksChanged && 'connections changed'].filter(Boolean)
    lines.push(`  Written before these flowchart edits (the flowchart is newer; trust it for these blocks): ${parts.join('; ')}`)
  }
  if (full) {
    if (b.inputs.length) lines.push(`  Inputs: ${b.inputs.join('; ')}`)
    for (const x of b.steps) lines.push(`  Step “${x.block}”: ${x.does}${x.needs ? ` | needs: ${x.needs}` : ''}${x.produces ? ` | produces: ${x.produces}` : ''}`)
    for (const x of b.decisions) lines.push(`  Decision “${x.block}”: ${x.condition}${x.paths.length ? ` | paths: ${x.paths.join('; ')}` : ''}`)
    for (const x of b.outputs) lines.push(`  Output “${x.block}”: ${x.contents}`)
    if (b.gaps.length) lines.push(`  Known gaps: ${b.gaps.join('; ')}`)
    if (b.assumptions.length) lines.push(`  Assumptions: ${b.assumptions.join('; ')}`)
  }
  return lines.join('\n')
}

const short = (s: string, n = 240) => (s.length > n ? `${s.slice(0, n).trimEnd()}…` : s)

/** Where a block sits: what feeds it, what relies on it, where its results end up, and its skills. */
export function blockNeighbourhood(project: Project, blockId: string, opts: { skills?: SkillVersion[]; brief?: WorkflowBrief } = {}): string {
  const byId = new Map(project.nodes.filter(isBlock).map((n) => [n.id, n]))
  const node = byId.get(blockId)
  if (!node) return ''
  const w = getWorkflows(project).find((x) => x.nodeIds.includes(blockId))
  const desc = (n: BlockNode) => {
    const f = Object.entries(n.data.fields)
      .filter(([, v]) => v?.trim())
      .map(([k, v]) => `${BLOCKS[n.data.type].fields.find((x) => x.key === k)?.label ?? k}: ${short(v, 120)}`)
    return `“${n.data.name}” (${BLOCKS[n.data.type].label}): ${short(n.data.instructions || '(no instructions)')}${f.length ? ` [${f.join('; ')}]` : ''}`
  }
  const ins = project.edges.filter((e) => e.target === blockId && byId.has(e.source))
  const outs = project.edges.filter((e) => e.source === blockId && byId.has(e.target))
  // everything downstream, nearest first
  const later: BlockNode[] = []
  const seen = new Set([blockId, ...outs.map((e) => e.target)])
  const queue = outs.map((e) => e.target)
  while (queue.length) {
    const id = queue.shift()!
    for (const e of project.edges.filter((x) => x.source === id && byId.has(x.target) && !seen.has(x.target))) {
      seen.add(e.target)
      later.push(byId.get(e.target)!)
      queue.push(e.target)
    }
  }
  const pos = w ? w.ordered.findIndex((b) => b.id === blockId) : -1
  const lines = [`FOCUS BLOCK id=${blockId} ${desc(node)}${w ? ` — block ${pos + 1} of ${w.ordered.length} in workflow “${w.name}”` : ''}`]
  if (node.data.considerations?.trim()) lines.push(`Its considerations: ${short(node.data.considerations, 400)}`)
  lines.push(ins.length ? `It receives from:\n${ins.map((e) => `- ${desc(byId.get(e.source)!)}${e.label ? ` (via path “${e.label}”)` : ''}`).join('\n')}` : 'It receives from: nothing (no incoming connections).')
  lines.push(outs.length ? `Its results go straight to:\n${outs.map((e) => `- ${desc(byId.get(e.target)!)}${e.label ? ` (path “${e.label}”)` : ''}`).join('\n')}` : 'Its results go to: nothing (no outgoing connections).')
  if (later.length) lines.push(`Further on, they reach:\n${later.slice(0, 8).map((n) => `- ${desc(n)}`).join('\n')}`)
  const b = opts.brief
  if (b) {
    const step = b.steps.find((s) => s.block === node.data.name)
    const dec = b.decisions.find((s) => s.block === node.data.name)
    const out = b.outputs.find((s) => s.block === node.data.name)
    if (step) lines.push(`The brief says this step: ${step.does}${step.needs ? ` | needs: ${step.needs}` : ''}${step.produces ? ` | produces: ${step.produces}` : ''}`)
    if (dec) lines.push(`The brief says this decision: ${dec.condition}${dec.paths.length ? ` | paths: ${dec.paths.join('; ')}` : ''}`)
    if (out) lines.push(`The brief says this output contains: ${out.contents}`)
    // what later blocks need, according to the brief
    const needs = b.steps.filter((s) => later.concat(outs.map((e) => byId.get(e.target)!)).some((n) => n.data.name === s.block) && s.needs).map((s) => `“${s.block}” needs ${s.needs}`)
    if (needs.length) lines.push(`Later steps rely on: ${needs.join('; ')}`)
  }
  if (opts.skills?.length)
    lines.push(
      `Skills attached to this block (it follows them when the app runs; don't copy their content into the block, and don't contradict them):\n${opts.skills
        .map((s) => `- “${s.title}” v${s.version}: ${s.description}\n${s.instructions.slice(0, 8000)}${s.files.map((f) => `\n  --- Reference: ${f.name} ---\n${f.text.slice(0, Math.floor(8000 / s.files.length))}`).join('')}`)
        .join('\n')}`,
    )
  return lines.join('\n')
}

/**
 * The context every AI request gets besides the flowchart: the saved brief, the decision log and,
 * when a block is in focus, where it sits in its workflow. Full detail for the workflow in focus,
 * a one-line goal for the others.
 */
export function aiContext(
  project: Project,
  k: Knowledge,
  opts: { scope?: 'block' | 'workflow' | 'app'; selectedId?: string; skillsFor?: (blockId: string) => SkillVersion[] } = {},
): string {
  const statuses = allBriefStatus(project, k.briefs)
  const focusWf = opts.selectedId ? statuses.find((s) => s.workflow.nodeIds.includes(opts.selectedId!)) : undefined
  const parts: string[] = []
  const written = statuses.filter((s) => s.brief)
  if (written.length) {
    const full = (s: BriefStatus) => opts.scope === 'app' || !focusWf || s === focusWf || statuses.length <= 2
    parts.push(
      `CLAUDE'S SAVED BRIEF (your understanding of the whole application from earlier analysis; use it to see the big picture, but where it disagrees with the current flowchart, the flowchart wins unless the user corrected the brief):\n${written.map((s) => briefText(s, full(s))).join('\n\n')}`,
    )
    const missing = statuses.filter((s) => !s.brief)
    if (missing.length) parts.push(`Workflows without a brief yet (read them from the flowchart): ${missing.map((s) => `“${s.workflow.name}”`).join(', ')}`)
  }
  if (k.decisions.length) {
    const label: Record<DecisionKind, string> = { answer: 'Answered', rule: 'Rule', accepted: 'Accepted', rejected: 'Turned down' }
    parts.push(
      `DECISION LOG (oldest first). Answers and rules are settled: follow them and never ask them again. Don't propose again a change the user turned down unless they ask for it. Accepted changes are already on the flowchart.\n${k.decisions
        .slice(-60)
        .map((d) => `- [${label[d.kind]}] ${d.text}${d.detail ? ` (${d.detail})` : ''}`)
        .join('\n')}`,
    )
  }
  if (opts.selectedId && (opts.scope === 'block' || opts.scope === undefined)) {
    const nb = blockNeighbourhood(project, opts.selectedId, { skills: opts.skillsFor?.(opts.selectedId), brief: focusWf?.brief })
    if (nb) parts.push(`WHERE THE SELECTED BLOCK SITS:\n${nb}`)
  }
  return parts.join('\n\n')
}
