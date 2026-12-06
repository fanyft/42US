import type { BlockData, BlockType, Project } from '../types'
import { isBlock } from '../types'
import { getWorkflows } from '../lib/graph'
import { findTool, sentence } from '../ai/text'
import type { ChatMessage } from '../ai/types'
import type { AppTheme, SampleKit, WorkflowDesign } from './design'
import type { Section } from './sections'
import type { BlockSpec, PageAction } from '../lib/blockSpec'

export type Domain = 'fs' | 'tb' | 'invoice' | 'contract' | 'bank' | 'generic'
export type PageKind = 'upload' | 'review' | 'dashboard' | 'table' | 'generic' | 'composed'

export interface SpecBlock {
  id: string
  type: BlockType
  name: string
  instructions: string
  considerations: string
  fields: Record<string, string>
  /** Results, rule, page layout and actions defined on the block */
  spec?: BlockSpec
}

export interface SpecPage {
  id: string
  name: string
  kind: PageKind
  description: string
  block?: SpecBlock
  synthesized: boolean
  workflowId: string
  /** Text shown at the top of the page, written by Claude for the end user */
  intro?: string
  /** Why Claude added this page */
  purpose?: string
  /** UI blocks this page fulfils */
  fromBlockIds?: string[]
  /** Sections Claude composed the page from (kind 'composed') */
  sections?: Section[]
  /** What people can do to each result here (from the UI block). Absent: the two default decisions; empty: read-only */
  actions?: PageAction[]
}

export interface SpecDecision {
  block: SpecBlock
  paths: { label: string; target: string; targetId?: string }[]
}

export interface SpecWorkflow {
  id: string
  name: string
  domain: Domain
  inputs: SpecBlock[]
  pullConnectors: SpecBlock[]
  processes: SpecBlock[]
  pages: SpecPage[]
  outputs: SpecBlock[]
  pushConnectors: SpecBlock[]
  decisions: SpecDecision[]
  steps: SpecBlock[]
  /** Connections between this workflow's blocks */
  links: { source: string; target: string; label?: string }[]
  /** Designed by Claude at build time (absent when built without AI) */
  design?: WorkflowDesign
  /** Sample input files Claude created for this workflow, with what a correct run should find */
  sampleKit?: SampleKit
}

export interface AppSpec {
  name: string
  purpose: string
  /** Full app instructions this version was built from */
  instructions?: string
  audience?: string
  accent: string
  accentSoft: string
  workflows: SpecWorkflow[]
  notes: string[]
  builtAt: number
  fingerprint: string
  /** Stays the same across incremental updates; a full rebuild starts a new one */
  buildId: string
  /** 1 for a fresh build, +1 for each update */
  version: number
  /** What the last update changed (absent for a fresh build) */
  changes?: SpecChange[]
  /** True when Claude designed the app's workflows */
  aiBuilt?: boolean
  /** Look chosen by Claude */
  theme?: AppTheme
  counts: { workflows: number; pages: number; blocks: number; connections: number; connectors: number }
}

const toSpec = (id: string, d: BlockData): SpecBlock => ({
  id,
  type: d.type,
  name: d.name,
  instructions: d.instructions,
  considerations: d.considerations ?? '',
  fields: d.fields,
  spec: d.spec,
})

export function detectDomain(text: string): Domain {
  const t = text.toLowerCase()
  if (/trial balance|accounts? analy|fluctuation/.test(t)) return 'tb'
  if (/financial statement|foot|proof|annual report|balance sheet/.test(t)) return 'fs'
  if (/invoice|vendor|purchase order|accounts payable/.test(t)) return 'invoice'
  if (/contract|agreement|clause|lease/.test(t)) return 'contract'
  if (/bank|reconcil/.test(t)) return 'bank'
  return 'generic'
}

export function pageKind(b: SpecBlock): PageKind {
  const t = `${b.name} ${b.instructions} ${b.fields.displays ?? ''} ${b.fields.actions ?? ''}`.toLowerCase()
  if (/\b(upload|select (the )?files|drop|import)\b/.test(t) && !/\b(result|issue|exception|finding)/.test(t)) return 'upload'
  if (/\b(dashboard|overview|metrics|kpi|chart|analytics|status of each)\b/.test(t)) return 'dashboard'
  if (/\b(issue|exception|finding|approve|dismiss|difference|review|side by side|next to)\b/.test(t)) return 'review'
  if (/\b(table|list|register|grid)\b/.test(t)) return 'table'
  return 'generic'
}

const isPush = (b: SpecBlock) => /\b(send|email|push|post|share|deliver|notify|upload to|save to)\b/i.test(`${b.name} ${b.instructions}`)

/** A block's spec without the "proposed" marks (confirming a proposal doesn't change the app). */
const settledSpec = (s?: BlockSpec) => (s ? { ...s, proposed: undefined } : null)

export function fingerprint(p: Project): string {
  const blocks = p.nodes.filter(isBlock).map((n) => [n.id, n.data.name, n.data.instructions, n.data.considerations, n.data.fields, settledSpec(n.data.spec)])
  return JSON.stringify([p.appName, p.appInstructions, blocks, p.edges.map((e) => [e.source, e.target, e.label]), p.nodes.filter((n) => !isBlock(n)).map((n) => n.data)])
}

/**
 * Compiles the flowchart into an application spec. In a production system this
 * is where the full flowchart + instructions would be handed to the
 * app-generating model; here it is assembled deterministically for the preview.
 */
export function compileApp(project: Project, chat: ChatMessage[] = []): AppSpec {
  const wfs = getWorkflows(project)
  const instr = project.appInstructions.trim()
  const lowInstr = instr.toLowerCase()

  const workflows: SpecWorkflow[] = wfs.map((w) => {
    const steps = w.ordered.map((b) => toSpec(b.id, b.data))
    const text = [w.name, ...steps.map((s) => `${s.name} ${s.instructions}`)].join(' ')
    const domain = detectDomain(text) !== 'generic' ? detectDomain(text) : detectDomain(`${project.appName} ${instr}`)
    const connectors = steps.filter((s) => s.type === 'connector')
    const pages: SpecPage[] = steps
      .filter((s) => s.type === 'ui')
      .map((s) => ({ id: s.id, name: s.name, kind: pageKind(s), description: s.instructions, block: s, synthesized: false, workflowId: w.id }))
    const inputs = steps.filter((s) => s.type === 'document')
    const pullConnectors = connectors.filter((c) => !isPush(c))
    // Every workflow needs a way to start: synthesize an upload page if none exists
    if ((inputs.length || pullConnectors.length) && !pages.some((p) => p.kind === 'upload')) {
      const first = inputs[0] ?? pullConnectors[0]
      pages.unshift({
        id: `${first.id}__start`,
        name: first.type === 'document' ? first.name : 'Select Files',
        kind: 'upload',
        description: first.instructions,
        synthesized: true,
        workflowId: w.id,
      })
    }
    // Workflows without any page still get a results view
    if (!pages.some((p) => p.kind !== 'upload') && steps.some((s) => s.type === 'process' || s.type === 'output')) {
      pages.push({
        id: `${(steps.find((x) => x.type === 'process') ?? steps[0]).id}__results`,
        name: 'Results',
        kind: domain === 'tb' ? 'dashboard' : 'review',
        description: 'Results of the workflow.',
        synthesized: true,
        workflowId: w.id,
      })
    }
    const edges = project.edges
    const decisions: SpecDecision[] = steps
      .filter((s) => s.type === 'decision')
      .map((d) => ({
        block: d,
        paths: edges
          .filter((e) => e.source === d.id)
          .map((e, i) => ({ label: (e.label as string) || (i === 0 ? 'Yes' : 'No'), target: steps.find((s) => s.id === e.target)?.name ?? '', targetId: e.target })),
      }))
    return {
      id: w.id,
      name: w.name,
      domain,
      inputs,
      pullConnectors,
      processes: steps.filter((s) => s.type === 'process'),
      pages,
      outputs: steps.filter((s) => s.type === 'output'),
      pushConnectors: connectors.filter(isPush),
      decisions,
      steps,
      links: edges
        .filter((e) => steps.some((x) => x.id === e.source) && steps.some((x) => x.id === e.target))
        .map((e) => ({ source: e.source, target: e.target, label: typeof e.label === 'string' && e.label ? e.label : undefined })),
    }
  })

  // Style from instructions
  let accent = '#4f46e5'
  let accentSoft = '#eef2ff'
  if (/navy|professional|corporate|audit|bank|financ/.test(lowInstr)) {
    accent = '#1e3a8a'
    accentSoft = '#eff4ff'
  }
  if (/green|sustainab|eco/.test(lowInstr)) {
    accent = '#047857'
    accentSoft = '#ecfdf5'
  }
  if (/playful|vibrant|colorful|purple/.test(lowInstr)) {
    accent = '#7c3aed'
    accentSoft = '#f5f3ff'
  }

  const audienceMatch = instr.match(/(?:used by|for)\s+(an?\s+)?([a-z ]{3,40}?)(?:\s+to\b|[.,])/i)
  const notes: string[] = []
  const blocks = project.nodes.filter(isBlock)
  blocks
    .filter((b) => b.data.type === 'connector')
    .forEach((b) => {
      const tool = b.data.fields.tool || findTool(`${b.data.name} ${b.data.instructions}`) || 'the service'
      notes.push(`${tool} will ask for sign-in the first time it is used.`)
    })
  blocks
    .filter((b) => b.data.type === 'decision')
    .forEach((b) => notes.push(`“${b.data.name}” is evaluated automatically after processing.`))
  const unconnected = blocks.filter((b) => !project.edges.some((e) => e.source === b.id || e.target === b.id))
  if (unconnected.length && blocks.length > 1) notes.push(`${unconnected.length} unconnected block(s) were treated as separate capabilities.`)
  const userNotes = chat.filter((m) => m.role === 'user').length
  if (userNotes) notes.push(`Considered ${userNotes} message(s) from your AI assistant conversation.`)

  return {
    name: project.appName || 'Untitled App',
    instructions: instr,
    purpose: instr ? sentence(instr.split(/(?<=\.)\s/)[0]) : `An application with ${workflows.length} workflow(s).`,
    audience: audienceMatch?.[2]?.trim(),
    accent,
    accentSoft,
    workflows,
    notes,
    builtAt: Date.now(),
    fingerprint: fingerprint(project),
    buildId: `b${Date.now().toString(36)}`,
    version: 1,
    counts: {
      workflows: workflows.length,
      pages: workflows.reduce((n, w) => n + w.pages.length, 0),
      blocks: blocks.length,
      connections: project.edges.length,
      connectors: blocks.filter((b) => b.data.type === 'connector').length,
    },
  }
}

/* ------------------------------------------------------------------ */
/*  Incremental updates                                               */
/* ------------------------------------------------------------------ */

export type ChangeKind = 'workflow' | 'page' | 'step' | 'output' | 'connector' | 'decision' | 'input' | 'app'

export interface SpecChange {
  type: 'added' | 'changed' | 'removed'
  kind: ChangeKind
  id: string
  name: string
  workflowId?: string
}

const blockSig = (b: SpecBlock) => JSON.stringify([b.name, b.instructions, b.considerations, b.fields, settledSpec(b.spec)])

/** Gives each new workflow the id of the previous workflow it shares the most blocks with, so its state carries over. */
function alignWorkflows(prev: AppSpec, next: AppSpec) {
  const taken = new Set<string>()
  for (const w of next.workflows) {
    const ids = new Set(w.steps.map((s) => s.id))
    let best: SpecWorkflow | undefined
    let bestN = 0
    for (const pw of prev.workflows) {
      if (taken.has(pw.id)) continue
      const n = pw.steps.filter((s) => ids.has(s.id)).length
      if (n > bestN) {
        best = pw
        bestN = n
      }
    }
    if (best) {
      taken.add(best.id)
      w.id = best.id
      w.pages.forEach((pg) => (pg.workflowId = best!.id))
    }
  }
}

function kindOf(b: SpecBlock, wf: SpecWorkflow): ChangeKind {
  if (b.type === 'process') return 'step'
  if (b.type === 'output') return 'output'
  if (b.type === 'connector') return wf.pushConnectors.some((c) => c.id === b.id) ? 'connector' : 'input'
  if (b.type === 'decision') return 'decision'
  if (b.type === 'document') return 'input'
  return 'page'
}

export function diffSpecs(prev: AppSpec, next: AppSpec): SpecChange[] {
  const out: SpecChange[] = []
  if (prev.name !== next.name || (prev.instructions ?? prev.purpose) !== (next.instructions ?? next.purpose))
    out.push({ type: 'changed', kind: 'app', id: 'app', name: 'App name or instructions' })
  const prevWf = new Map(prev.workflows.map((w) => [w.id, w]))
  const nextWf = new Map(next.workflows.map((w) => [w.id, w]))
  for (const w of next.workflows) if (!prevWf.has(w.id)) out.push({ type: 'added', kind: 'workflow', id: w.id, name: w.name, workflowId: w.id })
  for (const w of prev.workflows) if (!nextWf.has(w.id)) out.push({ type: 'removed', kind: 'workflow', id: w.id, name: w.name, workflowId: w.id })

  for (const w of next.workflows) {
    const pw = prevWf.get(w.id)
    if (!pw) continue
    if (pw.name !== w.name) out.push({ type: 'changed', kind: 'workflow', id: w.id, name: w.name, workflowId: w.id })
    // UI / Page blocks (compared as blocks: Claude's page plan is derived from them)
    const pu = new Map(pw.steps.filter((b) => b.type === 'ui').map((b) => [b.id, b]))
    const nu = new Map(w.steps.filter((b) => b.type === 'ui').map((b) => [b.id, b]))
    for (const b of nu.values()) {
      const old = pu.get(b.id)
      if (!old) out.push({ type: 'added', kind: 'page', id: b.id, name: b.name, workflowId: w.id })
      else if (blockSig(old) !== blockSig(b)) out.push({ type: 'changed', kind: 'page', id: b.id, name: b.name, workflowId: w.id })
    }
    for (const b of pu.values()) if (!nu.has(b.id)) out.push({ type: 'removed', kind: 'page', id: b.id, name: b.name, workflowId: w.id })
    // non-page blocks
    const ps = new Map(pw.steps.filter((b) => b.type !== 'ui').map((b) => [b.id, b]))
    const ns = new Map(w.steps.filter((b) => b.type !== 'ui').map((b) => [b.id, b]))
    for (const b of ns.values()) {
      const old = ps.get(b.id)
      if (!old) out.push({ type: 'added', kind: kindOf(b, w), id: b.id, name: b.name, workflowId: w.id })
      else if (blockSig(old) !== blockSig(b)) out.push({ type: 'changed', kind: kindOf(b, w), id: b.id, name: b.name, workflowId: w.id })
    }
    for (const b of ps.values()) if (!ns.has(b.id)) out.push({ type: 'removed', kind: kindOf(b, pw), id: b.id, name: b.name, workflowId: w.id })
    // decision routing
    for (const d of w.decisions) {
      const od = pw.decisions.find((x) => x.block.id === d.block.id)
      if (od && JSON.stringify(od.paths) !== JSON.stringify(d.paths) && !out.some((c) => c.id === d.block.id))
        out.push({ type: 'changed', kind: 'decision', id: d.block.id, name: d.block.name, workflowId: w.id })
    }
  }
  return out
}

/** Builds the next version of an app from the previous one, keeping identities stable. */
export function updateApp(prev: AppSpec, project: Project, chat: ChatMessage[] = [], forceRedesign = false): AppSpec {
  const next = compileApp(project, chat)
  alignWorkflows(prev, next)
  const changes = diffSpecs(prev, next)
  // "Redesign with Claude": every workflow goes back to Claude, files and results are kept
  if (forceRedesign) {
    const all = changes.length ? changes : [{ type: 'changed' as const, kind: 'app' as const, id: 'app', name: 'Redesigned with Claude' }]
    return { ...next, aiBuilt: prev.aiBuilt, buildId: prev.buildId, version: prev.version + 1, changes: all }
  }
  // Keep Claude's design for workflows the update didn't touch
  // (a change to the app's name or instructions affects every workflow's design)
  const appChanged = changes.some((c) => c.kind === 'app')
  const touched = new Set(changes.map((c) => c.workflowId).filter(Boolean))
  const prevById = new Map(prev.workflows.map((w) => [w.id, w]))
  next.workflows = next.workflows.map((w) => {
    const pw = prevById.get(w.id)
    if (appChanged || touched.has(w.id) || !pw?.design) return w
    // untouched: keep Claude's page plan as it was
    return { ...w, design: pw.design, pages: pw.pages, sampleKit: pw.sampleKit }
  })
  return { ...next, aiBuilt: prev.aiBuilt, theme: prev.theme, ...(prev.theme?.accent ? { accent: prev.accent, accentSoft: prev.accentSoft } : {}), buildId: prev.buildId, version: changes.length ? prev.version + 1 : prev.version, changes }
}

const KIND_LABEL: Record<ChangeKind, string> = {
  workflow: 'workflow',
  page: 'page',
  step: 'step',
  output: 'output',
  connector: 'connector',
  decision: 'decision',
  input: 'input',
  app: 'app',
}

export function describeChange(c: SpecChange): string {
  if (c.kind === 'app') return c.name === 'Redesigned with Claude' ? 'Redesigned every workflow with Claude' : 'Updated the app name or instructions (every workflow is redesigned)'
  const verb = c.type === 'added' ? 'Added' : c.type === 'removed' ? 'Removed' : 'Updated'
  return `${verb} ${KIND_LABEL[c.kind]} “${c.name}”`
}
