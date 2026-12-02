import Anthropic from '@anthropic-ai/sdk'
import type { Project } from '../types'
import { isBlock, isHeading } from '../types'
import { getWorkflows } from '../lib/graph'
import type { AIAction, AIProvider, AIRequest, AIResponse, ChatMessage, ChatQuestion, JsonOptions, NewBlockSpec } from './types'
import type { BlockType } from '../types'

/**
 * Live provider backed by the Claude API.
 *
 * NOTE: for this front-end prototype the key is entered by the user and the call
 * is made from the browser. In production, move this call behind your own backend
 * (same request/response shape) and keep the key server-side.
 */

const MODEL = 'claude-opus-5-5'

const BLOCK_TYPES: BlockType[] = ['document', 'process', 'output', 'connector', 'ui', 'decision']
const KINDS = ['addBlock', 'updateBlock', 'deleteBlock', 'duplicateBlock', 'connect', 'disconnect', 'addHeading', 'rearrange', 'updateAppInstructions', 'renameApp'] as const

const nullableString = { type: ['string', 'null'] }
const nullableStringArray = { type: ['array', 'null'], items: { type: 'string' } }

const ACTION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['kind', 'ref', 'id', 'source', 'target', 'label', 'near', 'block_type', 'name', 'instructions', 'considerations', 'fields', 'text', 'mode', 'ids', 'for_refs'],
  properties: {
    kind: { type: 'string', enum: [...KINDS] },
    ref: nullableString,
    id: nullableString,
    source: nullableString,
    target: nullableString,
    label: nullableString,
    near: nullableString,
    block_type: { type: ['string', 'null'], enum: [...BLOCK_TYPES, null] },
    name: nullableString,
    instructions: nullableString,
    considerations: nullableString,
    fields: {
      type: ['array', 'null'],
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['key', 'value'],
        properties: { key: { type: 'string' }, value: { type: 'string' } },
      },
    },
    text: nullableString,
    mode: { type: ['string', 'null'], enum: ['append', 'replace', null] },
    ids: nullableStringArray,
    for_refs: nullableStringArray,
  },
}

const RESPONSE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['reply', 'summary', 'actions', 'suggestions', 'questions'],
  properties: {
    reply: { type: 'string' },
    summary: { type: 'string' },
    actions: { type: 'array', items: ACTION_SCHEMA },
    suggestions: { type: 'array', items: { type: 'string' } },
    questions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['question', 'options', 'recommended'],
        properties: { question: { type: 'string' }, options: { type: 'array', items: { type: 'string' } }, recommended: { type: ['integer', 'null'] } },
      },
    },
  },
}

export const SYSTEM = `You are the AI assistant inside a visual app builder. Business users describe an application as a flowchart of blocks with plain-language instructions; another AI later builds the app from it. You help them create and change the flowchart.

Block types: document (files/data coming in), process (what the app does with information), output (a file or result produced; field "format": PDF|Word|Excel|CSV|HTML|Other), connector (another app/service/MCP; field "tool"), ui (a page or screen; fields "displays", "actions", "design"), decision (a branch; field "paths"). Other optional fields: document "example"; process "uses", "produces"; all types "notes".

How to respond:
- Reply briefly and in plain, non-technical language (1-3 sentences; use **bold** sparingly). Never talk about APIs, schemas, code or architecture.
- When the user wants the flowchart changed, return the actions that make the change. They will be shown as a proposal the user can apply or cancel. "summary" is a 2-5 word title for it.
- If the request is just a question, return no actions. If something essential is unclear, ask one focused question instead of guessing.
- Preserve the user's intent. Keep instructions short and natural — never turn them into technical specifications.
- Use existing block ids exactly as given. For new blocks set "ref" to a short unique label (e.g. "new1") and use that ref in connect/addHeading actions.
- When adding a block to an existing workflow, also connect it (and disconnect/reconnect around it when inserting between two blocks). New workflows should get an addHeading with for_refs listing their blocks. Layout is automatic; "near" may name an existing block id to place an unconnected block near it.
- Action fields: addBlock(ref, block_type, name, instructions, considerations?, fields?, near?); updateBlock(id, any of name/instructions/considerations/fields — only include what changes; instructions replace the old text entirely, so include the old text if you are adding to it); deleteBlock(id); duplicateBlock(id, ref); connect(source, target, label?); disconnect(source, target); addHeading(ref, text, for_refs); rearrange(ids); updateAppInstructions(text, mode append|replace); renameApp(name). Set every unused field to null.
- "suggestions": 0-3 short follow-up requests the user might send next.
- Asking first: only when a request is genuinely ambiguous in a way that would change the result (for example which workflow, what a new step should check, or where something goes), return 1-3 "questions" and no actions. Each question has 2-4 short concrete "options" and "recommended" = index of the option you recommend. If the request is clear, propose the change directly with "questions": []. When the user replies with "My answers:", carry out the request using those answers; don't ask again.
- Templates: when the user attaches a template (an Excel workpaper or a Word/PDF audit program), read it carefully and turn it into a flowchart: Document blocks for what comes in, a Process block per procedure or tab (instructions in the template's own terms), Decision blocks where it branches, UI / Page blocks for review, and an Output block that reproduces the template: set its "format" field (Excel for .xlsx, Word for .docx, PDF for .pdf) and its "template" field to the template's exact file name. If the canvas already has blocks and the user hasn't said where the template's flowchart should go, first ask (as a question) whether to add it as a new workflow (recommended), merge it into an existing workflow (name them), or replace the canvas. To replace the canvas, include deleteBlock actions for every existing block.
- Templates already attached to the project are listed under "templates"; refer to them by file name.`

export function serialize(project: Project, req?: Pick<AIRequest, 'scope' | 'selectedId'>) {
  const workflows = getWorkflows(project)
  return JSON.stringify(
    {
      appName: project.appName,
      appInstructions: project.appInstructions,
      blocks: project.nodes.filter(isBlock).map((n) => ({
        id: n.id,
        type: n.data.type,
        name: n.data.name,
        instructions: n.data.instructions,
        considerations: n.data.considerations || undefined,
        fields: Object.fromEntries(Object.entries(n.data.fields).filter(([, v]) => v)),
      })),
      connections: project.edges.map((e) => ({ source: e.source, target: e.target, label: e.label || undefined })),
      headings: project.nodes.filter(isHeading).map((h) => ({ id: h.id, text: h.data.text })),
      workflows: workflows.map((w) => ({ name: w.name, blockIds: w.ordered.map((b) => b.id) })),
      templates: (project.templates ?? []).map((t) => ({ fileName: t.name, content: t.text.slice(0, 12000) })),
      ...(req ? { assistantScope: req.scope, selectedBlockId: req.selectedId ?? null } : {}),
    },
    null,
    1,
  )
}

/** Validates the assistant's clarifying questions. */
export function cleanQuestions(raw: unknown): ChatQuestion[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const qs = raw
    .filter((q): q is Record<string, unknown> => !!q && typeof q === 'object' && typeof (q as { question?: unknown }).question === 'string')
    .map((q) => {
      const options = Array.isArray(q.options) ? (q.options.filter((o) => typeof o === 'string' && o.trim()) as string[]).slice(0, 4) : []
      const r = typeof q.recommended === 'number' && q.recommended >= 0 && q.recommended < options.length ? q.recommended : undefined
      return { question: String(q.question), options, recommended: r }
    })
    .slice(0, 3)
  return qs.length ? qs : undefined
}

/** A message as the model sees it in the conversation history. */
export function historyText(m: ChatMessage): string {
  let t = m.text
  if (m.attachments?.length) t += `\n[Attached: ${m.attachments.map((a) => a.name).join(', ')}]`
  if (m.questions?.length) t += `\n[Asked: ${m.questions.map((q) => `${q.question} (options: ${q.options.join(' / ')})`).join(' ')}]`
  if (m.proposal) t += `\n[Proposed: ${m.proposal.summary} — ${m.status ?? 'pending'}]`
  return t
}

/** The request turn: current flowchart, any files attached to this message, and the request. */
export function requestText(req: AIRequest): string {
  const files = (req.attachments ?? []).map((a) => `===== ATTACHED FILE: ${a.name} =====\n${a.text.slice(0, 60000) || '(no readable text)'}`).join('\n\n')
  return `Current flowchart:\n${serialize(req.project, req)}${files ? `\n\nFiles attached to this message:\n${files}` : ''}\n\nRequest: ${req.message}`
}

export interface RawAction {
  kind: (typeof KINDS)[number]
  ref: string | null
  id: string | null
  source: string | null
  target: string | null
  label: string | null
  near: string | null
  block_type: BlockType | null
  name: string | null
  instructions: string | null
  considerations: string | null
  fields: { key: string; value: string }[] | null
  text: string | null
  mode: 'append' | 'replace' | null
  ids: string[] | null
  for_refs: string[] | null
}

export function toAction(a: RawAction): AIAction | null {
  const fields = a.fields ? Object.fromEntries(a.fields.map((f) => [f.key, f.value])) : undefined
  const v = <T,>(x: T | null) => (x === null ? undefined : x)
  switch (a.kind) {
    case 'addBlock':
      if (!a.block_type || !a.ref) return null
      return {
        kind: 'addBlock',
        ref: a.ref,
        near: v(a.near),
        block: { type: a.block_type, name: a.name ?? '', instructions: a.instructions ?? '', considerations: v(a.considerations), fields } as NewBlockSpec,
      }
    case 'updateBlock':
      if (!a.id) return null
      return {
        kind: 'updateBlock',
        id: a.id,
        changes: { name: v(a.name), instructions: v(a.instructions), considerations: v(a.considerations), fields },
      }
    case 'deleteBlock':
      return a.id ? { kind: 'deleteBlock', id: a.id } : null
    case 'duplicateBlock':
      return a.id ? { kind: 'duplicateBlock', id: a.id, ref: a.ref ?? `dup_${a.id}` } : null
    case 'connect':
      return a.source && a.target ? { kind: 'connect', source: a.source, target: a.target, label: v(a.label) } : null
    case 'disconnect':
      return a.source && a.target ? { kind: 'disconnect', source: a.source, target: a.target } : null
    case 'addHeading':
      return a.ref && a.text ? { kind: 'addHeading', ref: a.ref, text: a.text, forRefs: a.for_refs ?? [] } : null
    case 'rearrange':
      return { kind: 'rearrange', ids: a.ids ?? [] }
    case 'updateAppInstructions':
      return a.text ? { kind: 'updateAppInstructions', text: a.text, mode: a.mode ?? 'append' } : null
    case 'renameApp':
      return a.name ? { kind: 'renameApp', name: a.name } : null
  }
}

export class ClaudeAIProvider implements AIProvider {
  readonly name = 'Claude'
  readonly live = true
  private client: Anthropic

  constructor(apiKey: string) {
    this.client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true })
  }

  private async call(messages: Anthropic.Beta.Messages.BetaMessageParam[]): Promise<AIResponse> {
    const response = await this.client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: SYSTEM,
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: RESPONSE_SCHEMA } },
      messages,
    })
    if (response.stop_reason === 'refusal') return { text: 'I can’t help with that request.' }
    const text = response.content.map((b) => (b.type === 'text' ? b.text : '')).join('')
    let parsed: { reply: string; summary: string; actions: RawAction[]; suggestions: string[]; questions?: { question: string; options: string[]; recommended: number | null }[] }
    try {
      parsed = JSON.parse(text)
    } catch {
      return { text: text || 'Sorry — I could not read the response. Please try again.' }
    }
    const actions = parsed.actions.map(toAction).filter((a): a is AIAction => !!a)
    return {
      text: parsed.reply,
      proposal: actions.length ? { summary: parsed.summary || 'Proposed change', actions } : undefined,
      suggestions: parsed.suggestions?.slice(0, 3),
      questions: cleanQuestions(parsed.questions),
    }
  }

  async json<T>(prompt: string, opts?: JsonOptions): Promise<T> {
    const response = await this.client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: opts?.depth === 'deep' ? 'xhigh' : 'high' },
      messages: [{ role: 'user', content: `${prompt}\n\nReply with only the JSON value, no other text.` }],
    })
    if (response.stop_reason === 'refusal') throw new Error('Claude declined this request.')
    const text = response.content.map((b) => (b.type === 'text' ? b.text : '')).join('')
    const start = text.search(/[[{]/)
    const end = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'))
    if (start < 0 || end < start) throw new Error('Claude’s answer couldn’t be read.')
    return JSON.parse(text.slice(start, end + 1)) as T
  }

  async chat(req: AIRequest): Promise<AIResponse> {
    const history: Anthropic.Beta.Messages.BetaMessageParam[] = []
    for (const m of req.history.slice(-10)) {
      const content = historyText(m)
      const last = history[history.length - 1]
      if (last && last.role === m.role) last.content = `${last.content as string}\n\n${content}`
      else history.push({ role: m.role, content })
    }
    if (history[0]?.role === 'assistant') history.shift()
    const userTurn = requestText(req)
    if (history[history.length - 1]?.role === 'user') history.push({ role: 'assistant', content: 'Understood.' })
    history.push({ role: 'user', content: userTurn })
    return this.call(history)
  }

  async improveBlock(req: { project: Project; blockId: string }): Promise<AIResponse> {
    return this.call([
      {
        role: 'user',
        content: `Current flowchart:\n${serialize(req.project)}\n\nRequest: Improve the block with id "${req.blockId}" using a single updateBlock action. Rewrite unclear instructions, fill obvious missing details, and make it a bit more specific — but keep it short and in the user's own voice. Do not turn it into a technical specification. If one essential detail is genuinely unclear, ask one focused question in the reply.`,
      },
    ])
  }
}
