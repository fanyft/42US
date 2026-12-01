import type { BlockData, BlockType, Project } from '../types'
import { isBlock } from '../types'
import { getWorkflows } from '../lib/graph'
import { findTool, sentence } from '../ai/text'
import type { ChatMessage } from '../ai/types'

export type Domain = 'fs' | 'tb' | 'invoice' | 'contract' | 'bank' | 'generic'
export type PageKind = 'upload' | 'review' | 'dashboard' | 'table' | 'generic'

export interface SpecBlock {
  id: string
  type: BlockType
  name: string
  instructions: string
  considerations: string
  fields: Record<string, string>
}

export interface SpecPage {
  id: string
  name: string
  kind: PageKind
  description: string
  block?: SpecBlock
  synthesized: boolean
  workflowId: string
}

export interface SpecDecision {
  block: SpecBlock
  paths: { label: string; target: string }[]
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
}

export interface AppSpec {
  name: string
  purpose: string
  audience?: string
  accent: string
  accentSoft: string
  workflows: SpecWorkflow[]
  notes: string[]
  builtAt: number
  fingerprint: string
  counts: { workflows: number; pages: number; blocks: number; connections: number; connectors: number }
}

const toSpec = (id: string, d: BlockData): SpecBlock => ({
  id,
  type: d.type,
  name: d.name,
  instructions: d.instructions,
  considerations: d.considerations ?? '',
  fields: d.fields,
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

export function fingerprint(p: Project): string {
  const blocks = p.nodes.filter(isBlock).map((n) => [n.id, n.data.name, n.data.instructions, n.data.considerations, n.data.fields])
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
        id: `${w.id}__start`,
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
        id: `${w.id}__results`,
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
          .map((e, i) => ({ label: (e.label as string) || (i === 0 ? 'Yes' : 'No'), target: steps.find((s) => s.id === e.target)?.name ?? '' })),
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
    purpose: instr ? sentence(instr.split(/(?<=\.)\s/)[0]) : `An application with ${workflows.length} workflow(s).`,
    audience: audienceMatch?.[2]?.trim(),
    accent,
    accentSoft,
    workflows,
    notes,
    builtAt: Date.now(),
    fingerprint: fingerprint(project),
    counts: {
      workflows: workflows.length,
      pages: workflows.reduce((n, w) => n + w.pages.length, 0),
      blocks: blocks.length,
      connections: project.edges.length,
      connectors: blocks.filter((b) => b.data.type === 'connector').length,
    },
  }
}
