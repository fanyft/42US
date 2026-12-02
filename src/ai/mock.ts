import type { BlockNode, BlockType, Project } from '../types'
import { isBlock } from '../types'
import { BLOCKS } from '../lib/blocks'
import { getWorkflows, incoming, outgoing, type Workflow } from '../lib/graph'
import type { AIAction, AIProvider, AIRequest, AIResponse, NewBlockSpec, Proposal } from './types'
import { findTool, has, inferFormat, sentence, sig, stem, title, words } from './text'

/* ------------------------------------------------------------------ */
/*  Demo AI engine                                                     */
/*  A deterministic, rule-based stand-in for a live model. It returns  */
/*  the same shape (text + proposed actions) as the live provider so    */
/*  the UI does not care which one is connected.                       */
/* ------------------------------------------------------------------ */

interface Ctx {
  project: Project
  blocks: BlockNode[]
  selected?: BlockNode
  scope: AIRequest['scope']
  workflows: Workflow[]
  workflow?: Workflow
  msg: string
  low: string
}

let refCounter = 0
const ref = () => `ref${++refCounter}`

const TYPE_WORDS: Record<BlockType, RegExp> = {
  ui: /\b(page|screen|dashboard|view|modal|results?|ui)\b/,
  output: /\b(output|report|pdf|excel|workbook|export|csv|word|file)\b/,
  document: /\b(upload|document|documents|input|statements?|files?)\b/,
  process: /\b(process|step|analy[sz]e|analysis|check|extract|proof)\b/,
  decision: /\b(decision|branch|condition|route|routing)\b/,
  connector: /\b(connector|connection|outlook|sharepoint|email|integration|docusign|slack|teams)\b/,
}

function scoreBlock(text: string, b: BlockNode): number {
  const t = sig(text).map(stem)
  if (!t.length) return 0
  const nameTokens = sig(b.data.name).map(stem)
  const instTokens = sig(b.data.instructions).map(stem)
  let s = 0
  for (const w of t) {
    if (nameTokens.includes(w)) s += 3
    else if (instTokens.includes(w)) s += 0.5
  }
  if (TYPE_WORDS[b.data.type].test(text.toLowerCase())) s += 2.5
  if (text.toLowerCase().includes(b.data.name.toLowerCase())) s += 6
  return s
}

function findBlock(text: string, ctx: Ctx, exclude: string[] = []): BlockNode | undefined {
  const l = text.toLowerCase().trim()
  if (ctx.selected && /^(this|it|selected|the selected( block)?|this (block|step|page|process|output|document|decision|connector))$/.test(l))
    return ctx.selected
  const inScope = new Set(ctx.workflow && ctx.scope !== 'app' ? ctx.workflow.nodeIds : [])
  const ranked = ctx.blocks
    .filter((b) => !exclude.includes(b.id))
    .map((b) => ({ b, s: scoreBlock(text, b) + (inScope.has(b.id) ? 0.5 : 0) }))
    .sort((a, b) => b.s - a.s)
  if (ranked[0] && ranked[0].s >= 2.5) return ranked[0].b
  if (ctx.selected && /\b(this|it)\b/.test(l)) return ctx.selected
  return undefined
}

const listNames = (bs: BlockNode[]) => bs.map((b) => `“${b.data.name}”`).join(', ')

function targetWorkflow(ctx: Ctx): Workflow | undefined {
  if (ctx.workflow) return ctx.workflow
  if (!ctx.workflows.length) return undefined
  const t = sig(ctx.msg).map(stem)
  let best = ctx.workflows[0]
  let bestScore = 0
  for (const w of ctx.workflows) {
    const pool = [w.name, ...w.ordered.map((b) => b.data.name)].join(' ')
    const tokens = sig(pool).map(stem)
    const s = t.filter((x) => tokens.includes(x)).length
    if (s > bestScore) {
      best = w
      bestScore = s
    }
  }
  return best
}

/* ----------------------------- naming ----------------------------- */

const FILLER = new Set(
  'where which that who whom can could should will would users user people someone they them allow lets let us see able show display shows displays view list includes include containing contains with has have also both each all any the a an of to for and or in on by from step page screen process block output report connector decision new separate add create make'.split(
    ' ',
  ),
)

function clauseAfterType(msg: string): string {
  // "Add a page where users can review and dismiss exceptions" → "users can review and dismiss exceptions"
  const m = msg.match(
    /\b(?:page|screen|dashboard|view|step|process|output|report|block|document|upload|connector|decision|branch|check)\b\s*(?:that|which|where|to|for|showing|with|so)?\s*(.*)$/i,
  )
  const rest = (m?.[1] ?? msg).replace(/[.!?]+$/, '').trim()
  return rest || msg.replace(/^(please\s+)?(add|create|insert|include)\s+(a|an|the)?\s*/i, '').replace(/[.!?]+$/, '')
}

function deriveName(msg: string, type: BlockType): string {
  const l = msg.toLowerCase()
  if (type === 'connector') {
    const tool = findTool(msg) ?? 'External System'
    if (/\b(send|sends|sending|email|emails|push|pushes|post|share|deliver|delivers|notify)\b/.test(l)) {
      const obj = l.match(/\b(?:send|email|push|post|share|deliver)s?\s+(?:the\s+)?([a-z ]+?)\s+(?:through|via|by|to|into|using|with)\b/)
      return `Send ${obj ? title(obj[1].split(' ').slice(-2).join(' ')) : 'Results'} via ${tool}`
    }
    return `Pull from ${tool}`
  }
  if (type === 'output') {
    const fmt = inferFormat(msg)
    const toks = sig(clauseAfterType(msg)).filter((w) => !FILLER.has(w) && !/^(pdf|excel|word|csv|html|generate|produce|export|create|final)$/.test(w))
    const base = toks.slice(0, 2).map((w) => title(w)).join(' ') || 'Summary'
    return `${base} ${fmt === 'Excel' ? 'Workbook' : 'Report'}`.replace(/Report Report/, 'Report')
  }
  const clause = clauseAfterType(msg)
  const toks = words(clause).filter((w) => !FILLER.has(w) && w.length > 2)
  let name: string
  if (toks.length >= 2) name = `${title(toks[0])} ${title(toks[toks.length - 1])}`
  else if (toks.length === 1) name = title(toks[0])
  else name = BLOCKS[type].defaultName
  if (type === 'ui' && !/(page|dashboard|screen|view)$/i.test(name)) {
    name = /dashboard/.test(l) ? `${name} Dashboard` : `${name} Page`
  }
  if (type === 'document' && !/^upload/i.test(name)) name = `Upload ${name}`
  return name.replace(/\s+/g, ' ').trim()
}

function deriveInstructions(msg: string, type: BlockType): string {
  const clause = clauseAfterType(msg)
  const l = msg.toLowerCase()
  switch (type) {
    case 'ui':
      if (/^users?\b/i.test(clause)) return sentence(`Create a page where ${clause}`)
      return sentence(`Create a page that ${/^(show|display|list)/i.test(clause) ? clause.replace(/^(show|display|list)s?/i, (m) => m.toLowerCase() + (m.endsWith('s') ? '' : 's')) : `lets users ${clause}`}`)
    case 'output':
      return sentence(/^(generate|create|produce|export)/i.test(clause) ? clause : `Generate ${clause || 'the final output'}`)
    case 'connector': {
      const tool = findTool(msg) ?? 'the external system'
      if (/\b(send|sends|sending|email|emails|push|pushes|post|share|deliver|delivers|notify)\b/.test(l)) return sentence(`Send the final report through ${tool} to the people who need it`)
      return sentence(`Pull the relevant files from ${tool}`)
    }
    case 'document':
      return sentence(/^(allow|let|the user)/i.test(clause) ? clause : `Allow the user to upload ${clause || 'the documents'}`)
    default:
      return sentence(clause || msg)
  }
}

function newBlock(type: BlockType, msg: string, extra: Partial<NewBlockSpec> = {}): NewBlockSpec {
  const fields: Record<string, string> = {}
  if (type === 'output') fields.format = inferFormat(msg) ?? 'PDF'
  if (type === 'connector') fields.tool = findTool(msg) ?? ''
  if (type === 'ui') {
    const acts = ['approve', 'dismiss', 'edit', 'comment', 'filter', 'download', 'export', 'assign', 'reject', 'sign off'].filter((a) =>
      msg.toLowerCase().includes(a),
    )
    if (acts.length) fields.actions = sentence(acts.map((a, i) => (i === 0 ? title(a) : a)).join(', '))
  }
  return { type, name: deriveName(msg, type), instructions: deriveInstructions(msg, type), fields, ...extra }
}

/* --------------------------- placement ---------------------------- */

/** Actions to insert a new block into the most sensible place of a workflow. */
function placeNew(ctx: Ctx, type: BlockType, r: string): { actions: AIAction[]; where: string } {
  const { project } = ctx
  const edges = project.edges
  const anchor = ctx.scope !== 'app' ? ctx.selected : undefined
  const wf = targetWorkflow(ctx)
  const byId = new Map(ctx.blocks.map((b) => [b.id, b]))
  const insertAfter = (a: BlockNode): { actions: AIAction[]; where: string } => {
    const outs = outgoing(a.id, edges)
    if ((type === 'process' || type === 'ui' || type === 'decision') && outs.length === 1) {
      const next = byId.get(outs[0].target)
      if (next)
        return {
          actions: [
            { kind: 'disconnect', source: a.id, target: next.id },
            { kind: 'connect', source: a.id, target: r },
            { kind: 'connect', source: r, target: next.id },
          ],
          where: `between “${a.data.name}” and “${next.data.name}”`,
        }
    }
    return { actions: [{ kind: 'connect', source: a.id, target: r }], where: `after “${a.data.name}”` }
  }

  if (anchor) {
    if (type === 'document' || (type === 'connector' && !/\b(send|sends|sending|email|emails|push|pushes|post|share|deliver|delivers|notify)\b/.test(ctx.low))) {
      return { actions: [{ kind: 'connect', source: r, target: anchor.id }], where: `feeding into “${anchor.data.name}”` }
    }
    return insertAfter(anchor)
  }
  if (!wf) return { actions: [], where: 'on the canvas' }
  const ord = wf.ordered
  const outputs = ord.filter((b) => b.data.type === 'output')
  const sinks = ord.filter((b) => outgoing(b.id, edges).length === 0)
  const lastSink = sinks[sinks.length - 1] ?? ord[ord.length - 1]
  switch (type) {
    case 'ui':
    case 'process':
    case 'decision': {
      if (type === 'process') {
        const lastProcess = [...ord].reverse().find((b) => b.data.type === 'process')
        if (lastProcess) return insertAfter(lastProcess)
      }
      if (type === 'ui') {
        const lastUi = [...ord].reverse().find((b) => b.data.type === 'ui')
        if (lastUi) return insertAfter(lastUi)
      }
      if (outputs.length) {
        const pred = incoming(outputs[0].id, edges)[0]
        if (pred && byId.get(pred.source)) return insertAfter(byId.get(pred.source)!)
        return { actions: [{ kind: 'connect', source: r, target: outputs[0].id }], where: `before “${outputs[0].data.name}”` }
      }
      return insertAfter(lastSink)
    }
    case 'output': {
      const lastUi = [...ord].reverse().find((b) => b.data.type === 'ui')
      const a = lastUi ?? lastSink
      return { actions: [{ kind: 'connect', source: a.id, target: r }], where: `after “${a.data.name}”` }
    }
    case 'connector': {
      if (/\b(send|sends|sending|email|emails|push|pushes|post|share|deliver|delivers|notify)\b/.test(ctx.low)) {
        const a = outputs[outputs.length - 1] ?? lastSink
        return { actions: [{ kind: 'connect', source: a.id, target: r }], where: `after “${a.data.name}”` }
      }
      const first = ord.find((b) => b.data.type === 'process') ?? ord[0]
      return { actions: [{ kind: 'connect', source: r, target: first.id }], where: `feeding into “${first.data.name}”` }
    }
    case 'document': {
      const first = ord.find((b) => b.data.type === 'process') ?? ord[0]
      return { actions: [{ kind: 'connect', source: r, target: first.id }], where: `feeding into “${first.data.name}”` }
    }
  }
}

function addBlockResponse(ctx: Ctx, type: BlockType, spec?: NewBlockSpec): AIResponse {
  const r = ref()
  const block = spec ?? newBlock(type, ctx.msg)
  const { actions, where } = placeNew(ctx, type, r)
  const wf = targetWorkflow(ctx)
  const all: AIAction[] = [{ kind: 'addBlock', ref: r, block, near: ctx.selected?.id ?? wf?.ordered[wf.ordered.length - 1]?.id }, ...actions]
  return {
    text: `I'll add a **${BLOCKS[type].label}** block called “${block.name}” ${where}.`,
    proposal: { summary: `Add “${block.name}”`, actions: all },
  }
}

/* ---------------------------- intents ---------------------------- */

function updateIntent(ctx: Ctx, target: BlockNode): AIResponse {
  let clause = ctx.msg
    .replace(/^(please\s+)?(update|change|modify|edit|adjust|tweak|make|have|tell|set)\s+/i, '')
    .replace(/^(this|the|that)\s+/i, '')
  // drop the reference to the block itself
  const nameRe = new RegExp(`^${target.data.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*`, 'i')
  clause = clause.replace(nameRe, '').replace(/^(block|step|process|page|output|document|connector|decision)\s*/i, '')
  clause = clause.replace(/^(so that it|so it|so that|to also|to|that it|it should|should|and)\s+/i, '').trim()
  const replace = /\b(instead|replace|rewrite it|only)\b/i.test(ctx.msg)
  const isAlso = /^also\s+/i.test(clause) || /\balso\b/i.test(ctx.msg)
  clause = clause.replace(/^also\s+/i, '')
  if (!clause || clause.split(' ').length < 2) {
    return {
      text: `What would you like to change about “${target.data.name}”? For example: “Also flag amounts that changed more than 10% from last year.”`,
    }
  }
  const changes: Partial<NewBlockSpec> = {}
  if (target.data.type === 'ui' && /\b(look|design|layout|colou?r|style|modern|professional|left|right|side by side)\b/i.test(clause)) {
    const prev = target.data.fields.design?.trim()
    changes.fields = { design: [prev, sentence(clause)].filter(Boolean).join(' ') }
  } else if (target.data.type === 'output' && inferFormat(clause) && clause.split(' ').length <= 6) {
    changes.fields = { format: inferFormat(clause)! }
  } else {
    const line = sentence(isAlso ? `Also ${clause}` : clause)
    changes.instructions = replace ? sentence(clause) : `${target.data.instructions.trim()} ${line}`.trim()
  }
  return {
    text: replace
      ? `I'll rewrite the instructions for “${target.data.name}”.`
      : `I'll update “${target.data.name}” so it also covers this, keeping the rest of your instructions as they are.`,
    proposal: { summary: `Update “${target.data.name}”`, actions: [{ kind: 'updateBlock', id: target.id, changes }] },
  }
}

function splitPair(msg: string, verbs: RegExp, sep: RegExp): [string, string] | undefined {
  const m = msg.replace(verbs, '').replace(/[.!?]+$/, '')
  const parts = m.split(sep)
  if (parts.length < 2) return undefined
  return [parts[0].trim(), parts.slice(1).join(' ').trim()]
}

function connectIntent(ctx: Ctx): AIResponse {
  const pair = splitPair(ctx.msg, /^(please\s+)?(connect|link|wire|join|attach)\s+/i, /\s+(?:to|with|into|→|->)\s+/i)
  if (!pair) {
    if (ctx.selected)
      return { text: `What should “${ctx.selected.data.name}” connect to?`, suggestions: ctx.blocks.filter((b) => b.id !== ctx.selected!.id).slice(0, 4).map((b) => `Connect this to ${b.data.name}`) }
    return { text: 'Which two blocks should I connect? For example: “Connect the review page to the final PDF output.”' }
  }
  const a = findBlock(pair[0], ctx)
  const b = findBlock(pair[1], ctx, a ? [a.id] : [])
  if (!a || !b) {
    const missing = !a ? pair[0] : pair[1]
    return {
      text: `I couldn't tell which block you mean by “${missing}”. Which one is it?`,
      suggestions: ctx.blocks.slice(0, 5).map((x) => x.data.name),
    }
  }
  if (ctx.project.edges.some((e) => e.source === a.id && e.target === b.id))
    return { text: `“${a.data.name}” is already connected to “${b.data.name}”.` }
  return {
    text: `I'll connect “${a.data.name}” → “${b.data.name}”.`,
    proposal: { summary: `Connect ${a.data.name} → ${b.data.name}`, actions: [{ kind: 'connect', source: a.id, target: b.id }] },
  }
}

function disconnectIntent(ctx: Ctx): AIResponse {
  const pair = splitPair(ctx.msg, /^(please\s+)?(disconnect|unlink|detach|remove the (connection|link|arrow) (between|from))\s+/i, /\s+(?:from|and|to)\s+/i)
  let a: BlockNode | undefined
  let b: BlockNode | undefined
  if (pair) {
    a = findBlock(pair[0], ctx)
    b = findBlock(pair[1], ctx, a ? [a.id] : [])
  } else if (ctx.selected) {
    const edges = [...outgoing(ctx.selected.id, ctx.project.edges), ...incoming(ctx.selected.id, ctx.project.edges)]
    if (!edges.length) return { text: `“${ctx.selected.data.name}” has no connections.` }
    return {
      text: `I'll remove all ${edges.length} connection${edges.length > 1 ? 's' : ''} from “${ctx.selected.data.name}”.`,
      proposal: {
        summary: `Disconnect ${ctx.selected.data.name}`,
        actions: edges.map((e) => ({ kind: 'disconnect' as const, source: e.source, target: e.target })),
      },
    }
  }
  if (!a || !b) return { text: 'Which two blocks should I disconnect?' }
  const e = ctx.project.edges.find((x) => (x.source === a!.id && x.target === b!.id) || (x.source === b!.id && x.target === a!.id))
  if (!e) return { text: `“${a.data.name}” and “${b.data.name}” aren't connected.` }
  return {
    text: `I'll remove the connection between “${a.data.name}” and “${b.data.name}”.`,
    proposal: { summary: 'Remove connection', actions: [{ kind: 'disconnect', source: e.source, target: e.target }] },
  }
}

function deleteIntent(ctx: Ctx): AIResponse {
  const rest = ctx.msg.replace(/^(please\s+)?(delete|remove|drop|get rid of)\s+/i, '').replace(/[.!?]+$/, '')
  const target = findBlock(rest, ctx) ?? (ctx.selected && /\b(this|it|selected)\b/i.test(rest) ? ctx.selected : undefined)
  if (!target) return { text: `Which block should I remove?`, suggestions: ctx.blocks.slice(0, 5).map((b) => `Remove ${b.data.name}`) }
  const ins = incoming(target.id, ctx.project.edges)
  const outs = outgoing(target.id, ctx.project.edges)
  const actions: AIAction[] = [{ kind: 'deleteBlock', id: target.id }]
  let bridge = ''
  if (ins.length === 1 && outs.length === 1) {
    actions.push({ kind: 'connect', source: ins[0].source, target: outs[0].target })
    const p = ctx.blocks.find((b) => b.id === ins[0].source)
    const n = ctx.blocks.find((b) => b.id === outs[0].target)
    bridge = ` and reconnect “${p?.data.name}” directly to “${n?.data.name}” so the workflow stays intact`
  }
  return { text: `I'll remove “${target.data.name}”${bridge}.`, proposal: { summary: `Remove “${target.data.name}”`, actions } }
}

function renameIntent(ctx: Ctx): AIResponse {
  const m = ctx.msg.match(/^(?:please\s+)?(?:rename|call|name)\s+(.*?)\s+(?:to|as)\s+["“]?(.+?)["”]?[.!]?$/i)
  if (!m) return { text: 'What should the new name be? For example: “Rename this to Exception Review”.' }
  const [, what, name] = m
  if (/\b(app|application)\b/i.test(what))
    return { text: `I'll rename the application to “${name}”.`, proposal: { summary: 'Rename app', actions: [{ kind: 'renameApp', name }] } }
  const target = findBlock(what, ctx) ?? ctx.selected
  if (!target) return { text: `Which block should I rename to “${name}”?` }
  return {
    text: `I'll rename “${target.data.name}” to “${name}”.`,
    proposal: { summary: `Rename to “${name}”`, actions: [{ kind: 'updateBlock', id: target.id, changes: { name } }] },
  }
}

function duplicateIntent(ctx: Ctx): AIResponse {
  const rest = ctx.msg.replace(/^(please\s+)?(duplicate|copy|clone)\s+/i, '')
  const target = findBlock(rest, ctx) ?? ctx.selected
  if (!target) return { text: 'Which block should I duplicate?' }
  return {
    text: `I'll make a copy of “${target.data.name}” just below it.`,
    proposal: { summary: `Duplicate “${target.data.name}”`, actions: [{ kind: 'duplicateBlock', id: target.id, ref: ref() }] },
  }
}

function rearrangeIntent(ctx: Ctx): AIResponse {
  const wf = ctx.scope === 'app' ? undefined : ctx.workflow
  const ids = wf ? wf.nodeIds : ctx.blocks.map((b) => b.id)
  if (!ids.length) return { text: 'There is nothing on the canvas to arrange yet.' }
  return {
    text: wf ? `I'll tidy up “${wf.name}” into a clean left-to-right flow.` : `I'll tidy up all ${ctx.workflows.length} workflow(s) into clean left-to-right rows.`,
    proposal: { summary: 'Rearrange blocks', actions: [{ kind: 'rearrange', ids }] },
  }
}

const DESIGN_TEXT =
  'Design: Use a clean, professional look — a neutral palette with a single navy accent, generous white space, consistent typography and clear page headings. Reserve color for status (red for errors, amber for review comments, green for approved). Keep tables easy to scan and make the primary action on each page obvious.'

function designIntent(ctx: Ctx): AIResponse {
  if (ctx.scope === 'block' && ctx.selected?.data.type === 'ui') {
    const s = ctx.selected
    return {
      text: `I'll add design guidance to “${s.data.name}”.`,
      proposal: {
        summary: `Refine design of “${s.data.name}”`,
        actions: [
          {
            kind: 'updateBlock',
            id: s.id,
            changes: { fields: { design: 'Professional and uncluttered: clear page title, summary counts at the top, a well-spaced table, and status shown with subtle colored badges.' } },
          },
        ],
      },
    }
  }
  if (ctx.project.appInstructions.includes('Design: Use a clean, professional look'))
    return { text: 'Your application instructions already include professional design guidance. Want me to adjust a specific page instead?' }
  return {
    text: 'I’ll add design guidance to the overall application instructions so every generated page follows a consistent, professional style.',
    proposal: { summary: 'Add design guidance', actions: [{ kind: 'updateAppInstructions', mode: 'append', text: DESIGN_TEXT }] },
  }
}

/* ------------------------- workflow templates ------------------------ */

interface Template {
  heading: string
  blocks: NewBlockSpec[]
  decision?: { after: number; yes: number; no: number; condition: string }
}

function templateFor(topic: string): Template {
  const t = topic.toLowerCase()
  if (/trial balance|\btb\b|accounts? analy/.test(t))
    return {
      heading: 'Trial balance analytics',
      blocks: [
        { type: 'document', name: 'Upload Trial Balance', instructions: 'Allow the user to upload the current and prior-year trial balance in Excel or CSV format.', fields: {} },
        { type: 'process', name: 'Analyze Accounts', instructions: 'Compare each account to the prior year, calculate changes and key ratios, and flag accounts whose change is larger than the materiality threshold.', fields: { produces: 'Account-level variances and a list of flagged fluctuations.' } },
        { type: 'ui', name: 'Results Dashboard', instructions: 'Show summary metrics, a chart of the largest movements, and a table of flagged accounts. Let the user add an explanation for each flagged account.', fields: { actions: 'Filter, add explanations, mark as reviewed' } },
        { type: 'output', name: 'Excel Report', instructions: 'Generate an Excel workbook with the analytics, flagged accounts and the user’s explanations.', fields: { format: 'Excel' } },
      ],
    }
  if (/invoice|accounts payable|\bap\b|vendor/.test(t))
    return {
      heading: 'Invoice processing',
      blocks: [
        { type: 'document', name: 'Upload Invoices', instructions: 'Allow the user to upload vendor invoices as PDFs or images.', fields: {} },
        { type: 'process', name: 'Extract Invoice Details', instructions: 'Extract the vendor, invoice number, invoice date, amount and purchase order number from each invoice.', fields: {} },
        { type: 'ui', name: 'Invoice Review', instructions: 'Show the extracted details in a table next to the invoice. Let the user correct any field and approve each invoice.', fields: { actions: 'Edit fields, approve' } },
        { type: 'output', name: 'Invoice Register', instructions: 'Generate an Excel workbook with all approved invoices.', fields: { format: 'Excel' } },
      ],
    }
  if (/contract|agreement|lease/.test(t))
    return {
      heading: 'Contract comparison',
      blocks: [
        { type: 'document', name: 'Upload Contracts', instructions: 'Allow the user to upload two or more contracts in PDF or Word format.', fields: {} },
        { type: 'process', name: 'Compare Contracts', instructions: 'Compare the contracts clause by clause and identify differences in key terms such as payment, termination and liability.', fields: {} },
        { type: 'ui', name: 'Differences Page', instructions: 'Show each difference side by side with the relevant clause text and a short explanation.', fields: { actions: 'Mark as acceptable, add a note' } },
        { type: 'output', name: 'Comparison Report', instructions: 'Create a Word report summarizing the differences and notes.', fields: { format: 'Word' } },
      ],
    }
  if (/bank|reconcil/.test(t))
    return {
      heading: 'Bank reconciliation',
      blocks: [
        { type: 'document', name: 'Upload Bank Statement', instructions: 'Allow the user to upload the bank statement and the cash ledger export.', fields: {} },
        { type: 'process', name: 'Match Transactions', instructions: 'Match bank transactions to ledger entries by amount, date and reference, and list anything unmatched.', fields: {} },
        { type: 'ui', name: 'Reconciliation Page', instructions: 'Show matched and unmatched items with the reconciling difference. Let the user manually match or explain items.', fields: {} },
        { type: 'output', name: 'Reconciliation Workbook', instructions: 'Generate an Excel reconciliation with all matched and reconciling items.', fields: { format: 'Excel' } },
      ],
    }
  const topicTitle = title(sig(topic).slice(0, 3).join(' ') || 'New Workflow')
  return {
    heading: topicTitle,
    blocks: [
      { type: 'document', name: `Upload ${topicTitle} Files`, instructions: `Allow the user to upload the files needed for ${topic.trim()}.`, fields: {} },
      { type: 'process', name: `Analyze ${topicTitle}`, instructions: sentence(`Perform the ${topic.trim()} and identify anything that needs attention`), fields: {} },
      { type: 'ui', name: `${topicTitle} Results`, instructions: 'Show the results in a clear table with a short summary at the top. Let the user review each item.', fields: {} },
      { type: 'output', name: `${topicTitle} Report`, instructions: 'Generate a report summarizing the results.', fields: { format: 'PDF' } },
    ],
  }
}

function workflowFromTemplate(tpl: Template, intro: string): AIResponse {
  const refs = tpl.blocks.map(() => ref())
  const h = ref()
  const actions: AIAction[] = [
    ...tpl.blocks.map((b, i) => ({ kind: 'addBlock' as const, ref: refs[i], block: b })),
    ...refs.slice(1).map((r, i) => ({ kind: 'connect' as const, source: refs[i], target: r })),
    { kind: 'addHeading', ref: h, text: tpl.heading, forRefs: refs },
  ]
  return {
    text: `${intro}\n\n${tpl.blocks.map((b, i) => `${i + 1}. **${b.name}** — ${BLOCKS[b.type].label}`).join('\n')}`,
    proposal: { summary: `New workflow: ${tpl.heading}`, actions },
  }
}

function newWorkflowIntent(ctx: Ctx): AIResponse {
  const m = ctx.msg.match(/workflow\s+(?:for|to|that|which|about|handling|covering)?\s*(.*)$/i)
  const topic = (m?.[1] ?? '').replace(/[.!?]+$/, '').trim() || ctx.msg
  const tpl = templateFor(topic)
  return workflowFromTemplate(tpl, `I'll add a separate **${tpl.heading}** workflow below your existing one. It runs independently in the same app:`)
}

/** Turns a free-text description into a full workflow. */
function generateIntent(ctx: Ctx): AIResponse {
  const colon = ctx.msg.indexOf(':')
  let desc = colon > -1 && ctx.msg.length - colon > 40 ? ctx.msg.slice(colon + 1) : ''
  if (!desc && ctx.msg.split(' ').length > 25) desc = ctx.msg
  if (!desc) desc = ctx.project.appInstructions
  if (!desc.trim())
    return {
      text: 'Tell me what the application should do — for example: “Users upload invoices, we extract the key fields, they review them on a page, and we export an Excel register.” You can also write it in the App instructions.',
    }
  const VERB = /^(upload|import|attach|submit|provide|drop|pull|retrieve|fetch|extract|review|analy[sz]e|check|compare|validate|reconcile|calculate|summari[sz]e|classify|identify|match|run|process|inspect|view|see|show|display|approve|dismiss|generate|export|download|produce|create|send|email|notify|share|push|post|if|when|route|flag)\b/i
  const raw = desc
    .split(/(?:[.;!?]\s+|\s+then\s+|\s+and then\s+)/i)
    .flatMap((sent) => sent.split(/,\s*(?:and\s+|then\s+)?|\s+and\s+/i))
    .map((c) => c.trim().replace(/^(and|then)\s+/i, '').replace(/^(users?|the users?|they|we|the team)\s+((should|can|will|must|need to)\s+)?/i, '').replace(/[.!?]+$/, '').trim())
    .filter(Boolean)
  // merge list fragments ("vendor, invoice date, amount") back onto the clause that started them
  const clauses: string[] = []
  for (const c of raw) {
    if (clauses.length && !VERB.test(c)) clauses[clauses.length - 1] += `, ${c}`
    else clauses.push(c)
  }
  const objectOf = (c: string) =>
    words(c.replace(VERB, ''))
      .filter((w) => !FILLER.has(w) && !/^(ai|assisted|it|them|this|on|as|into|via|through|pdfs?|excel|word|csv|html|format|files?)$/.test(w))
  const steps: NewBlockSpec[] = []
  let docNoun = ''
  for (const c of clauses) {
    const l = c.toLowerCase()
    if (/\b(application|app|tool|platform|system) (for|to|that|used)\b/.test(l) || /^(create|build) (a|an) /.test(l)) continue
    const obj = objectOf(c)
    const listLike = /,| and /.test(c.replace(VERB, ''))
    if (findTool(c) && /\b(pull|retrieve|fetch|import from|from)\b/.test(l)) steps.push(newBlock('connector', c))
    else if (/\b(upload|import|attach|submit|provide|drop)\b/.test(l)) {
      docNoun = obj.slice(0, 2).join(' ') || 'documents'
      steps.push({ type: 'document', name: `Upload ${title(docNoun)}`, instructions: sentence(`Allow the user to ${c}`), fields: {} })
    } else if (/^(if|when|route)\b|\b(whether|confidence|otherwise)\b/.test(l)) steps.push({ type: 'decision', name: 'Check Result', instructions: sentence(c), fields: {} })
    else if (/\b(send|sends|email|notify|share|push|post)\b/.test(l)) {
      const tool = findTool(c)
      steps.push({ type: 'connector', name: tool ? `Send via ${tool}` : 'Send Results', instructions: sentence(c), fields: { tool: tool ?? '' } })
    } else if (/\b(generate|export|download|produce|create (a|an)?\s*(report|pdf|workbook|file))\b/.test(l)) {
      const fmt = inferFormat(c) ?? 'PDF'
      const noun = obj.slice(-2).join(' ') || 'report'
      steps.push({ type: 'output', name: title(`${fmt === 'PDF' || /report/.test(noun) ? '' : fmt + ' '}${noun}`), instructions: sentence(c), fields: { format: fmt } })
    } else if (/\b(inspect|view|see|show|display|dashboard|page|screen|approve|dismiss)\b/.test(l)) {
      const prev = steps[steps.length - 1]
      if (prev?.type === 'ui') {
        prev.instructions = sentence(`${prev.instructions.replace(/\.$/, '')} and ${c}`)
        continue
      }
      const noun = obj.filter((w) => !/^(extracted|identified|review|approve|dismiss|results?)$/.test(w)).slice(-1)[0] ?? 'results'
      steps.push({ type: 'ui', name: /dashboard/.test(l) ? `${title(noun)} Dashboard` : `${title(noun.replace(/s$/, ''))} Review`, instructions: sentence(c), fields: {} })
    } else if (VERB.test(c)) {
      const verb = c.match(VERB)![0]
      const name = listLike && obj.length > 2 ? `${title(verb)} ${title(obj[0])} Details` : `${title(verb)} ${title(obj.slice(0, 2).join(' '))}`
      steps.push({ type: 'process', name: name.trim(), instructions: sentence(c), fields: {} })
    }
  }
  if (!steps.length) return { text: 'I couldn’t find clear steps in that description. Try describing it as a sequence: what comes in, what should happen, what people see, and what comes out.' }
  // Ensure a sensible minimal shape
  if (!steps.some((s) => s.type === 'document' || s.type === 'connector'))
    steps.unshift({ type: 'document', name: 'Upload Documents', instructions: 'Allow the user to upload the documents to work on.', fields: {} })
  if (!steps.some((s) => s.type === 'process'))
    steps.splice(1, 0, { type: 'process', name: 'Analyze Documents', instructions: sentence(`Analyze the documents: ${desc.split('.')[0]}`), fields: {} })
  if (!steps.some((s) => s.type === 'ui')) {
    const outIdx = steps.findIndex((s) => s.type === 'output')
    steps.splice(outIdx === -1 ? steps.length : outIdx, 0, { type: 'ui', name: 'Results Page', instructions: 'Show the results in a clear, reviewable layout.', fields: {} })
  }
  const untitled = !ctx.project.appName || ctx.project.appName === 'Untitled App'
  const heading = docNoun ? `${title(docNoun)} workflow` : untitled ? 'Main workflow' : ctx.project.appName
  const existing = ctx.blocks.length > 0
  const res = workflowFromTemplate(
    { heading, blocks: steps },
    existing
      ? 'Here’s a complete flowchart based on your description. I’ll place it as a new workflow below what you already have (you can delete the old one afterwards):'
      : 'Here’s a complete flowchart based on your description:',
  )
  if (untitled && docNoun && res.proposal) res.proposal.actions.push({ kind: 'renameApp', name: `${title(docNoun)} Assistant` })
  return res
}

/* ------------------------- decision intent ------------------------- */

function decisionIntent(ctx: Ctx): AIResponse {
  const cond = ctx.msg
    .replace(/^(please\s+)?(add|insert|create)\s+(a|an)?\s*(decision|branch|condition|check)?\s*(step|block)?\s*(that|which|where|to|:)?\s*/i, '')
    .replace(/[.!?]+$/, '')
  const r = ref()
  const wf = targetWorkflow(ctx)
  const anchor =
    (ctx.scope !== 'app' && ctx.selected) || (wf ? [...wf.ordered].reverse().find((b) => b.data.type === 'process') ?? wf.ordered[0] : undefined)
  const block: NewBlockSpec = {
    type: 'decision',
    name: /confidence/i.test(cond) ? 'Confidence Check' : /exception|issue|error|finding/i.test(cond) ? 'Any Exceptions?' : 'Decision',
    instructions: sentence(/^if\b/i.test(cond) ? cond : `If ${cond}`),
    fields: {},
  }
  if (!anchor) return addBlockResponse(ctx, 'decision', block)
  const actions: AIAction[] = [{ kind: 'addBlock', ref: r, block, near: anchor.id }]
  const outs = outgoing(anchor.id, ctx.project.edges)
  const byId = new Map(ctx.blocks.map((b) => [b.id, b]))
  let paths = ''
  if (outs.length) {
    const next = byId.get(outs[0].target)!
    actions.push({ kind: 'disconnect', source: anchor.id, target: next.id })
    actions.push({ kind: 'connect', source: anchor.id, target: r })
    const out = wf?.ordered.find((b) => b.data.type === 'output' && b.id !== next.id)
    const [yes, no] = ['Yes', 'No']
    actions.push({ kind: 'connect', source: r, target: next.id, label: yes })
    if (out) {
      actions.push({ kind: 'connect', source: r, target: out.id, label: no })
      paths = ` “${yes}” continues to “${next.data.name}”; “${no}” goes straight to “${out.data.name}”.`
      block.fields = { paths: `${yes} → ${next.data.name}\n${no} → ${out.data.name}` }
    } else {
      paths = ` “Yes” continues to “${next.data.name}”.`
      block.fields = { paths: `Yes → ${next.data.name}` }
    }
  } else actions.push({ kind: 'connect', source: anchor.id, target: r })
  return {
    text: `I'll add a decision after “${anchor.data.name}”.${paths}`,
    proposal: { summary: `Add decision “${block.name}”`, actions },
  }
}

/* --------------------------- analysis --------------------------- */

function missingIntent(ctx: Ctx): AIResponse {
  const wfs = ctx.scope === 'app' || !ctx.workflow ? ctx.workflows : [ctx.workflow]
  const findings: string[] = []
  const actions: AIAction[] = []
  if (!ctx.blocks.length) return { text: 'The canvas is empty. Describe what your application should do and I can draft the whole flowchart for you.', suggestions: ['Turn my description into a complete flowchart'] }
  for (const wf of wfs) {
    const types = new Set(wf.ordered.map((b) => b.data.type))
    const label = wfs.length > 1 ? `In “${wf.name}”: ` : ''
    const last = wf.ordered[wf.ordered.length - 1]
    if (!types.has('document') && !types.has('connector')) findings.push(`${label}nothing brings data **in** — add a Document or Connector block.`)
    if (!types.has('ui') && wf.ordered.length > 1) {
      findings.push(`${label}there's no page for people to **review results** before anything is produced.`)
      const proc = [...wf.ordered].reverse().find((b) => b.data.type === 'process')
      if (proc && actions.length < 4) {
        const r = ref()
        const outs = outgoing(proc.id, ctx.project.edges)
        actions.push({ kind: 'addBlock', ref: r, block: { type: 'ui', name: 'Review Results', instructions: 'Show the results so the user can check them before the output is generated.', fields: {} }, near: proc.id })
        if (outs[0]) actions.push({ kind: 'disconnect', source: proc.id, target: outs[0].target }, { kind: 'connect', source: r, target: outs[0].target })
        actions.push({ kind: 'connect', source: proc.id, target: r })
      }
    }
    if (!types.has('output') && last) {
      findings.push(`${label}there's no **output** — what should people walk away with?`)
      if (actions.length < 4) {
        const r = ref()
        actions.push({ kind: 'addBlock', ref: r, block: { type: 'output', name: 'Summary Report', instructions: 'Generate a PDF report summarizing the results.', fields: { format: 'PDF' } }, near: last.id })
        actions.push({ kind: 'connect', source: last.id, target: r })
      }
    }
    for (const d of wf.ordered.filter((b) => b.data.type === 'decision')) {
      if (outgoing(d.id, ctx.project.edges).length < 2) findings.push(`${label}the decision “${d.data.name}” has only one path — what happens otherwise?`)
    }
    const hasReview = wf.ordered.some((b) => b.data.type === 'ui' && /approve|dismiss|review|edit/i.test(b.data.instructions))
    if (hasReview && !types.has('decision') && wf.ordered.some((b) => b.data.type === 'process'))
      findings.push(`${label}consider what happens when **no issues are found** — a Decision could skip the review page.`)
  }
  const thin = ctx.blocks.filter((b) => (wfs.some((w) => w.nodeIds.includes(b.id)) ? b.data.instructions.trim().split(/\s+/).filter(Boolean).length < 5 : false))
  if (thin.length) findings.push(`${listNames(thin)} ${thin.length > 1 ? 'have' : 'has'} very short instructions. Select ${thin.length > 1 ? 'one' : 'it'} and use **Improve with AI**.`)
  if (ctx.scope === 'app') {
    const ai = ctx.project.appInstructions.toLowerCase()
    if (!/\b(who|users?|team|used by)\b/.test(ai)) findings.push('The app instructions don’t say **who will use it**.')
    if (!/\b(secur|privacy|confidential|access|permission|sensitive)\b/.test(ai)) {
      findings.push('Nothing covers **security or privacy** — financial documents are usually confidential.')
      actions.push({
        kind: 'updateAppInstructions',
        mode: 'append',
        text: 'Security: Documents are confidential. Only signed-in team members should see them, uploaded files should be deleted after 30 days, and every approval or dismissal should be logged with the user and time.',
      })
    }
  }
  if (!findings.length) return { text: 'This looks complete to me: data comes in, gets processed, people review it, and an output is produced. You could try **Build App** now.' }
  const text = `Here’s what I noticed:\n\n${findings.map((f) => `• ${f}`).join('\n')}${actions.length ? '\n\nI can fix the clearest gaps for you:' : ''}`
  return { text, proposal: actions.length ? { summary: 'Fill the gaps', actions } : undefined }
}

function simplifyIntent(ctx: Ctx): AIResponse {
  const wf = ctx.workflow ?? targetWorkflow(ctx)
  if (!wf) return { text: 'There is nothing to simplify yet.' }
  const edges = ctx.project.edges
  const actions: AIAction[] = []
  const notes: string[] = []
  const removed = new Set<string>()
  // merge consecutive process blocks
  for (const b of wf.ordered) {
    if (b.data.type !== 'process' || removed.has(b.id)) continue
    const outs = outgoing(b.id, edges)
    if (outs.length !== 1) continue
    const next = wf.ordered.find((x) => x.id === outs[0].target)
    if (!next || next.data.type !== 'process' || incoming(next.id, edges).length !== 1) continue
    removed.add(next.id)
    actions.push({
      kind: 'updateBlock',
      id: b.id,
      changes: { name: `${b.data.name} & ${next.data.name}`.slice(0, 48), instructions: `${b.data.instructions.trim()} ${next.data.instructions.trim()}`.trim() },
    })
    actions.push({ kind: 'deleteBlock', id: next.id })
    outgoing(next.id, edges).forEach((e) => actions.push({ kind: 'connect', source: b.id, target: e.target, label: typeof e.label === 'string' ? e.label : undefined }))
    notes.push(`merge “${b.data.name}” and “${next.data.name}” into one step`)
  }
  // remove empty placeholder blocks
  for (const b of wf.ordered) {
    if (removed.has(b.id)) continue
    if (!b.data.instructions.trim() && b.data.name === BLOCKS[b.data.type].defaultName) {
      actions.push({ kind: 'deleteBlock', id: b.id })
      const ins = incoming(b.id, edges)
      const outs = outgoing(b.id, edges)
      if (ins.length === 1 && outs.length === 1) actions.push({ kind: 'connect', source: ins[0].source, target: outs[0].target })
      notes.push(`remove the empty “${b.data.name}” block`)
    }
  }
  actions.push({ kind: 'rearrange', ids: wf.nodeIds })
  if (notes.length === 0)
    return {
      text: `“${wf.name}” is already lean — ${wf.ordered.length} steps, each doing one thing. I can tidy the layout though.`,
      proposal: { summary: 'Tidy layout', actions },
    }
  return { text: `To simplify “${wf.name}”, I’ll ${notes.join(', ')}, then tidy the layout.`, proposal: { summary: 'Simplify workflow', actions } }
}

function explainIntent(ctx: Ctx): AIResponse {
  if (ctx.scope === 'block' && ctx.selected) {
    const b = ctx.selected
    const ins = incoming(b.id, ctx.project.edges).map((e) => ctx.blocks.find((x) => x.id === e.source)?.data.name).filter(Boolean)
    const outs = outgoing(b.id, ctx.project.edges).map((e) => ctx.blocks.find((x) => x.id === e.target)?.data.name).filter(Boolean)
    return {
      text: `**${b.data.name}** (${BLOCKS[b.data.type].label}): ${b.data.instructions || 'no instructions yet.'}${ins.length ? `\n\nIt receives from ${ins.map((n) => `“${n}”`).join(', ')}.` : ''}${outs.length ? `\nIt leads to ${outs.map((n) => `“${n}”`).join(', ')}.` : ''}`,
    }
  }
  const wfs = ctx.scope === 'workflow' && ctx.workflow ? [ctx.workflow] : ctx.workflows
  return {
    text: wfs.length
      ? wfs.map((w) => `**${w.name}**: ${w.ordered.map((b) => b.data.name).join(' → ')}`).join('\n\n')
      : 'The canvas is empty so far.',
  }
}

/* ------------------------- improve block ------------------------- */

export function improveBlockMock(project: Project, blockId: string): AIResponse {
  const b = project.nodes.find((n) => n.id === blockId)
  if (!b || !isBlock(b)) return { text: 'Select a block first.' }
  const d = b.data
  const inst = d.instructions.trim()
  const l = inst.toLowerCase()
  const changes: Partial<NewBlockSpec> = { fields: {} }
  const notes: string[] = []
  let question: string | undefined
  let newInst = inst ? sentence(inst.replace(/\s+/g, ' ')) : ''

  switch (d.type) {
    case 'document': {
      if (!newInst) newInst = `Allow the user to upload the ${d.name.replace(/^upload\s+/i, '').toLowerCase()}.`
      if (!/\b(pdf|excel|word|csv|image|format)\b/.test(l)) {
        question = 'Which file formats should be accepted — PDF only, or Word and Excel too?'
      }
      if (!/\b(multiple|one or more|several|batch)\b/.test(l)) {
        newInst += ' Allow more than one file at a time.'
        notes.push('allow multiple files')
      }
      if (!d.fields.example) {
        changes.fields!.example = `A typical ${d.name.replace(/^upload\s+/i, '').toLowerCase()} file the team works with.`
        notes.push('add an example')
      }
      break
    }
    case 'process': {
      if (!newInst) newInst = `${d.name}.`
      if (!d.fields.produces) {
        changes.fields!.produces = 'A list of findings, each with where it was found, a short explanation and how important it is.'
        notes.push('describe what it produces')
      }
      if (!/\b(explain|reason|why)\b/.test(l)) {
        newInst += ' For each finding, explain briefly why it was flagged.'
        notes.push('ask for a short explanation per finding')
      }
      if (/review|check|proof|foot/.test(l) && !/\b(categor|classif|severity|distinguish)\b/.test(l)) {
        newInst += ' Label each finding as a mathematical error or a review comment.'
        notes.push('separate errors from review comments')
      }
      break
    }
    case 'ui': {
      if (!newInst) newInst = `Show the ${d.name.toLowerCase()}.`
      if (!d.fields.actions) {
        changes.fields!.actions = /approve|dismiss/.test(l) ? 'Approve, dismiss, edit, filter by type' : 'Filter, sort, open details'
        notes.push('list what users can do')
      }
      if (!/\b(summary|count|total|status)\b/.test(l)) {
        newInst += ' Show a short summary with counts at the top.'
        notes.push('add a summary at the top')
      }
      if (!d.fields.design) {
        changes.fields!.design = 'Clean and easy to scan; keep the most important action visible.'
      }
      break
    }
    case 'output': {
      if (!newInst) newInst = `Generate the ${d.name.toLowerCase()}.`
      const fmt = inferFormat(inst + ' ' + d.name)
      if (fmt && fmt !== d.fields.format) {
        changes.fields!.format = fmt
        notes.push(`set the format to ${fmt}`)
      } else if (!d.fields.format) {
        question = 'What format should this be — PDF, Word or Excel?'
      }
      if (!/\b(only|approved|include|contain)\b/.test(l)) {
        newInst += ' Include only items the user has approved.'
        notes.push('include only approved items')
      }
      break
    }
    case 'connector': {
      const tool = findTool(inst + ' ' + d.name)
      if (tool && !d.fields.tool) {
        changes.fields!.tool = tool
        notes.push(`set the tool to ${tool}`)
      }
      if (!tool && !d.fields.tool) question = 'Which application should this connect to (for example SharePoint or Outlook)?'
      if (!newInst) newInst = `Connect to ${d.fields.tool || tool || 'the external system'}.`
      if (!d.fields.details) {
        changes.fields!.details = /send|email/.test(l) ? 'The final report as an attachment and a two-line summary.' : 'The files the workflow needs.'
        notes.push('describe what is exchanged')
      }
      break
    }
    case 'decision': {
      if (!newInst) newInst = `If ${d.name.toLowerCase().replace(/\?$/, '')}, continue; otherwise stop.`
      if (!/otherwise|else|if not/.test(l)) {
        newInst += ' Otherwise, continue to the next step.'
        notes.push('describe the “otherwise” path')
      }
      if (!d.fields.paths) {
        const outs = outgoing(b.id, project.edges)
          .map((e) => ({ label: typeof e.label === 'string' ? e.label : '', name: project.nodes.find((n) => n.id === e.target && isBlock(n)) as BlockNode | undefined }))
          .filter((x) => x.name)
        changes.fields!.paths = outs.length ? outs.map((o, i) => `${o.label || (i === 0 ? 'Yes' : 'No')} → ${o.name!.data.name}`).join('\n') : 'Yes → next step\nNo → final output'
        notes.push('spell out each path')
      }
      break
    }
  }
  if (newInst !== inst) changes.instructions = newInst
  if (!Object.keys(changes.fields!).length) delete changes.fields
  const hasChanges = !!changes.instructions || !!changes.fields
  if (!hasChanges)
    return { text: question ?? `“${d.name}” already reads clearly. I wouldn’t add more detail — the builder will fill in sensible defaults.` }
  const proposal: Proposal = { summary: `Improve “${d.name}”`, actions: [{ kind: 'updateBlock', id: b.id, changes }] }
  return {
    text: `I tightened “${d.name}” while keeping your intent${notes.length ? `: ${notes.join(', ')}` : ''}.${question ? `\n\nOne question: ${question}` : ''}`,
    proposal,
  }
}

/* ------------------------- router ------------------------- */

function respond(req: AIRequest): AIResponse {
  const blocks = req.project.nodes.filter(isBlock)
  const selected = blocks.find((b) => b.id === req.selectedId)
  const workflows = getWorkflows(req.project)
  const workflow = selected && req.scope !== 'app' ? workflows.find((w) => w.nodeIds.includes(selected.id)) : undefined
  const msg = req.message.trim()
  const low = msg.toLowerCase()
  const ctx: Ctx = { project: req.project, blocks, selected: req.scope === 'app' ? undefined : selected, scope: req.scope, workflows, workflow, msg, low }

  if (has(low, /\b(what am i missing|missing|gaps?|anything else|what else|is (this|it) complete|review my|sanity check|feedback)\b/)) return missingIntent(ctx)
  if (has(low, /\bsimplif/)) return simplifyIntent(ctx)
  if (has(low, /\b(turn|convert)\b.*\b(flowchart|diagram|workflow)\b|\b(build|draft|generate|create) (me )?(a |the )?(complete |full |whole )?(flowchart|diagram)\b|from my description/))
    return generateIntent(ctx)
  if (msg.split(/\s+/).length > 28 && /\b(upload|users?|generate|review|report)\b/.test(low)) return generateIntent(ctx)
  if (has(low, /\b(separate|new|another|second|additional|parallel) workflow\b/)) return newWorkflowIntent(ctx)
  if (has(low, /^(please )?(rearrange|tidy|organi[sz]e|clean up|auto.?layout|arrange|line up|align)\b/)) return rearrangeIntent(ctx)
  if (has(low, /^(please )?rename\b|^(please )?call (this|it|the)\b/)) return renameIntent(ctx)
  if (has(low, /^(please )?(disconnect|unlink|detach)\b|remove the (connection|link|arrow)/)) return disconnectIntent(ctx)
  if (has(low, /^(please )?(connect|link|wire|join)\b/)) return connectIntent(ctx)
  if (has(low, /^(please )?(delete|remove|drop|get rid of)\b/)) return deleteIntent(ctx)
  if (has(low, /^(please )?(duplicate|copy|clone)\b/)) return duplicateIntent(ctx)
  if (has(low, /^(please )?(improve|rewrite|clarify|polish|tighten)\b/) && selected) {
    return improveBlockMock(req.project, selected.id)
  }
  if (has(low, /\b(professional|modern|polished|look|looks|style|branding|design|colou?rs?|prettier|nicer)\b/) && !/^(please )?add\b/.test(low))
    return designIntent(ctx)
  if (has(low, /^(what|how|explain|describe|summari[sz]e|tell me)\b/)) return explainIntent(ctx)

  const isAdd = /\b(add|insert|include|create|need|want)\b/.test(low) || /^(a|an) (step|page)/.test(low)
  if (isAdd) {
    if (/\b(if|decision|branch|condition|route|routing|otherwise)\b/.test(low)) return decisionIntent(ctx)
    if (/\b(send|email|outlook|sharepoint|docusign|slack|teams|push .* (into|to)|pull .* from|retrieve .* from|salesforce|netsuite|quickbooks)\b/.test(low))
      return addBlockResponse(ctx, 'connector')
    if (/\b(page|screen|dashboard|view|modal|ui)\b/.test(low)) return addBlockResponse(ctx, 'ui')
    if (/\b(report|output|export|pdf|excel|workbook|csv|word document|download)\b/.test(low)) return addBlockResponse(ctx, 'output')
    if (/\b(upload|document|input file|import)\b/.test(low)) return addBlockResponse(ctx, 'document')
    if (/\b(step|process|check|analy|review|extract|compare|validate|calculate|reconcile|summari|classif|match)\w*/.test(low))
      return addBlockResponse(ctx, 'process')
  }
  if (/^(if|when)\b/.test(low)) return decisionIntent(ctx)

  // Updates to a specific block
  const target = (ctx.scope === 'block' && selected) || findBlock(msg, ctx)
  if (target && /\b(update|change|modify|edit|adjust|make|also|should|include|instead|flag|ignore|exclude|only|use)\b/.test(low)) return updateIntent(ctx, target)
  if (ctx.scope === 'block' && selected && msg.split(/\s+/).length >= 4) return updateIntent(ctx, selected)

  return {
    text: `I can change the flowchart for you. Try asking me to add, update, connect, remove or rearrange blocks — or describe what the app should do and I'll draft the flowchart.`,
    suggestions: suggestionsFor(req.scope, selected),
  }
}

export function suggestionsFor(scope: AIRequest['scope'], selected?: BlockNode): string[] {
  if (scope === 'block' && selected) {
    const t = selected.data.type
    const base: Record<BlockType, string[]> = {
      document: ['Also accept Word and Excel files', 'Improve this block', 'Add a step that pulls these from SharePoint'],
      process: ['Update this process to also compare the notes to the face of the financial statements', 'Improve this block', 'Add a decision: if exceptions are found, send to review'],
      ui: ['Make this page look more professional', 'Also let users export the list to Excel', 'Improve this block'],
      output: ['Add a step that sends the report through Outlook', 'Change the format to Word', 'Improve this block'],
      connector: ['Improve this block', 'What am I missing?'],
      decision: ['Improve this block', 'What am I missing?'],
    }
    return base[t]
  }
  if (scope === 'workflow') return ['Simplify this workflow', 'Add a page where users can review and dismiss exceptions', 'Add a step that sends the report through Outlook', 'Rearrange this workflow']
  return ['What am I missing?', 'Add a separate workflow for trial balance analytics', 'Make the application look more professional', 'Connect the review page to the final PDF output', 'Turn my description into a complete flowchart']
}

/* ------------------------- uploaded templates ------------------------- */

/** Rough reading of a template (sheets/headings/numbered procedures) into a workflow. */
function templateToFlow(name: string, text: string): Template {
  const base = name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').replace(/\btemplate\b/i, '').trim()
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  const format = /xlsx|xlsm|xls|csv/.test(ext) ? 'Excel' : /docx|doc/.test(ext) ? 'Word' : 'PDF'
  const blocks: NewBlockSpec[] = [
    { type: 'document', name: 'Upload Source Documents', instructions: 'Allow the user to upload the documents this template needs.', fields: {} },
  ]
  const sheets = [...text.matchAll(/=== Sheet: (.+?) ===/g)].map((m) => m[1])
  if (sheets.length) {
    for (const sh of sheets.filter((x) => !/lead|conclusion|summary|cover|sign/i.test(x))) {
      const chunk = text.split(`=== Sheet: ${sh} ===`)[1]?.split('=== Sheet:')[0] ?? ''
      const labels = [...chunk.matchAll(/"([^"]{4,80})"/g)].map((m) => m[1]).slice(0, 6)
      blocks.push({ type: 'process', name: `Prepare ${sh}`, instructions: sentence(`Complete the "${sh}" tab of the template${labels.length ? `: ${labels.join('; ')}` : ''}`), fields: {} })
    }
  } else {
    const procs = text.split('\n').filter((l) => /^(-|\d+[.)])\s+/.test(l.trim())).map((l) => l.replace(/^(-|\d+[.)])\s+/, '').trim())
    if (procs.length) blocks.push({ type: 'process', name: 'Perform Procedures', instructions: procs.join(' '), fields: {} })
    const branch = procs.find((l) => /^if\b/i.test(l))
    if (branch) blocks.push({ type: 'decision', name: 'Exceptions Found?', instructions: sentence(branch), fields: {} })
  }
  if (blocks.length === 1) blocks.push({ type: 'process', name: 'Perform Procedures', instructions: `Carry out the procedures described in ${name}.`, fields: {} })
  blocks.push({ type: 'ui', name: 'Review Results', instructions: 'Show the results so the reviewer can approve, dismiss or comment on each one.', fields: {} })
  blocks.push({ type: 'output', name: title(base) || 'Completed Template', instructions: `Produce the completed ${name}, following its structure.`, fields: { format, template: name } })
  return { heading: title(base) || 'Template workflow', blocks }
}

export class MockAIProvider implements AIProvider {
  readonly name = 'Demo AI'
  readonly live = false
  private pending?: { name: string; flow: Template }

  async chat(req: AIRequest): Promise<AIResponse> {
    await new Promise((r) => setTimeout(r, 550 + Math.random() * 500))
    const att = req.attachments?.find((a) => a.text.trim())
    if (att) {
      const flow = templateToFlow(att.name, att.text)
      const blocks = req.project.nodes.filter(isBlock)
      if (blocks.length) {
        this.pending = { name: att.name, flow }
        const wfs = getWorkflows(req.project).slice(0, 2)
        return {
          text: `I read **${att.name}** and found ${flow.blocks.length} steps. The demo assistant reads templates only roughly; connect Claude for a careful reading.`,
          questions: [
            {
              question: `Where should the steps from ${att.name} go?`,
              options: ['Add as a new workflow', ...wfs.map((w) => `Merge into “${w.name}”`), 'Replace the canvas'],
              recommended: 0,
            },
          ],
        }
      }
      return workflowFromTemplate(flow, `I read **${att.name}** and turned it into a workflow. The output follows the template:`)
    }
    if (this.pending && /^my answers:/i.test(req.message.trim())) {
      const { name, flow } = this.pending
      this.pending = undefined
      const low = req.message.toLowerCase()
      const res = workflowFromTemplate(flow, `Here are the steps from **${name}**:`)
      if (low.includes('replace the canvas') && res.proposal) {
        const dels = req.project.nodes.filter(isBlock).map((b) => ({ kind: 'deleteBlock' as const, id: b.id }))
        res.proposal = { summary: `Replace canvas with ${flow.heading}`, actions: [...dels, ...res.proposal.actions] }
        res.text = `I’ll replace the canvas with the steps from **${name}** (you can undo this).`
      } else if (low.includes('merge into') && res.proposal) {
        const wf = getWorkflows(req.project).find((w) => low.includes(w.name.toLowerCase()))
        const lastProc = wf && [...wf.ordered].reverse().find((b) => b.data.type === 'process')
        const firstNew = res.proposal.actions.find((a) => a.kind === 'addBlock' && a.block.type === 'process')
        const actions = res.proposal.actions.filter((a) => a.kind !== 'addHeading')
        if (lastProc && firstNew && firstNew.kind === 'addBlock') actions.push({ kind: 'connect', source: lastProc.id, target: firstNew.ref })
        res.proposal = { summary: `Merge ${flow.heading} into ${wf?.name ?? 'workflow'}`, actions }
        res.text = `I’ll merge the steps from **${name}** into “${wf?.name}”.`
      }
      return res
    }
    return respond(req)
  }
  async improveBlock(req: { project: Project; blockId: string }): Promise<AIResponse> {
    await new Promise((r) => setTimeout(r, 650))
    return improveBlockMock(req.project, req.blockId)
  }
}
