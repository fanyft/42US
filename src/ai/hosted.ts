import type { Project } from '../types'
import { MockAIProvider } from './mock'
import { SYSTEM, cleanQuestions, historyText, requestText, serialize, toAction, type RawAction } from './live'
import type { AIAction, AIProvider, AIRequest, AIResponse, JsonOptions } from './types'

/**
 * Live provider for the hosted (claude.ai artifact) build. It asks Claude through
 * the host's `sample` capability, on the viewer's own Claude account — no API key.
 */

type Turn = { role: 'user' | 'assistant'; content: string }
type SampleFn = {
  json: <T>(input: string | Turn[], opts?: Record<string, unknown>) => Promise<T>
}
type SampleError = { code?: string; text?: string }

const FORMAT = `Reply with ONLY one JSON object, no other text:
{"reply": string, "summary": string, "actions": Action[], "suggestions": string[], "questions": [{"question": string, "options": string[], "recommended": number}]}
Each Action is an object with "kind" (one of addBlock, updateBlock, deleteBlock, duplicateBlock, connect, disconnect, addHeading, rearrange, updateAppInstructions, renameApp) plus only the fields that kind uses:
ref, id, source, target, label, near, block_type (document|process|output|connector|ui|decision), name, instructions, considerations, fields (array of {"key","value"}), text, mode (append|replace), ids (string[]), for_refs (string[]).
Example: {"reply":"I'll add a review page after the analysis.","summary":"Add review page","actions":[{"kind":"addBlock","ref":"new1","block_type":"ui","name":"Exception Review","instructions":"Show each exception and let the user approve or dismiss it.","fields":[{"key":"actions","value":"Approve, dismiss"}]},{"kind":"connect","source":"n_abc","target":"new1"}],"suggestions":["What am I missing?"]}
Use "actions": [] when nothing on the flowchart should change. Use "questions": [] unless you need to ask (see the rules above); when you ask, return no actions.`

const RULES = `${SYSTEM}\n\n${FORMAT}`

interface Parsed {
  reply?: string
  summary?: string
  actions?: Partial<RawAction>[]
  suggestions?: string[]
  questions?: unknown
}

const FATAL = new Set(['not_granted', 'sampling_disabled', 'not_declared', 'capability_disabled', 'capability_removed'])

function toResponse(p: Parsed): AIResponse {
  const actions = (Array.isArray(p.actions) ? p.actions : [])
    .map((a) => {
      try {
        return toAction({
          ref: null, id: null, source: null, target: null, label: null, near: null, block_type: null, name: null,
          instructions: null, considerations: null, fields: null, text: null, mode: null, ids: null, for_refs: null,
          ...a,
        } as RawAction)
      } catch {
        return null
      }
    })
    .filter((a): a is AIAction => !!a)
  return {
    text: typeof p.reply === 'string' && p.reply.trim() ? p.reply : 'Done.',
    proposal: actions.length ? { summary: p.summary || 'Proposed change', actions } : undefined,
    suggestions: Array.isArray(p.suggestions) ? p.suggestions.filter((s) => typeof s === 'string').slice(0, 3) : undefined,
    questions: cleanQuestions(p.questions),
  }
}

export class HostedClaudeProvider implements AIProvider {
  readonly live = true
  private fallback = new MockAIProvider()
  private off = false
  /** Why Claude was switched off for this session, if it was */
  offReason?: string
  private sample: SampleFn

  constructor(sample: SampleFn) {
    this.sample = sample
  }

  get name() {
    return this.off ? 'Demo AI' : 'Claude'
  }

  private async ask(turns: Turn[], cache: boolean, fallback: () => Promise<AIResponse>): Promise<AIResponse> {
    if (this.off) return fallback()
    try {
      const parsed = await this.sample.json<Parsed>(turns, { modelTier: 'default', cache })
      return toResponse(parsed ?? {})
    } catch (e) {
      const code = (e as SampleError)?.code ?? 'upstream_error'
      if (FATAL.has(code)) {
        this.offReason = code === 'not_granted' ? 'access to Claude wasn’t allowed for this page' : 'Claude isn’t enabled for this account'
        this.off = true
        const res = await fallback()
        return { ...res, text: `Claude isn’t available here (${code === 'not_granted' ? 'access wasn’t allowed' : 'not enabled for this account'}), so the demo assistant answered instead.\n\n${res.text}` }
      }
      const msg: Record<string, string> = {
        rate_limited: 'Claude is busy or you’ve reached a usage limit. Please try again in a little while.',
        invalid_json: 'Claude’s answer couldn’t be read. Please try again, or ask for a smaller change.',
        refused: 'Claude declined that request. Try rephrasing it.',
        prompt_too_large: 'The flowchart is too large to send in one request.',
        session_expired: 'Your claude.ai session expired. Please sign in again.',
        cancelled: 'Request cancelled.',
      }
      throw new Error(msg[code] ?? 'Claude couldn’t be reached. Please try again.')
    }
  }

  async json<T>(prompt: string, opts?: JsonOptions): Promise<T> {
    if (this.off) throw new Error('Claude isn’t available in this view.')
    try {
      // 'deep': the most capable model, thinking at high effort (the platform may substitute a nearby tier on some plans)
      return await this.sample.json<T>(prompt, opts?.depth === 'deep' ? { modelTier: 'complex', effort: 'high', cache: false } : { modelTier: 'default', effort: 'high', cache: false })
    } catch (e) {
      const code = (e as SampleError)?.code ?? 'upstream_error'
      if (FATAL.has(code)) {
        this.off = true
        this.offReason = code === 'not_granted' ? 'access to Claude wasn’t allowed for this page' : 'Claude isn’t enabled for this account'
      }
      const msg: Record<string, string> = {
        not_granted: 'Claude access wasn’t allowed for this page.',
        sampling_disabled: 'Claude isn’t enabled for this account.',
        rate_limited: 'Claude is busy or a usage limit was reached.',
        invalid_json: 'Claude’s answer couldn’t be read.',
        prompt_too_large: 'The files are too large to send in one request.',
        refused: 'Claude declined this request.',
      }
      throw new Error(msg[code] ?? 'Claude couldn’t be reached.')
    }
  }

  async chat(req: AIRequest): Promise<AIResponse> {
    const turns: Turn[] = [{ role: 'user', content: RULES }]
    for (const m of req.history.slice(-10)) {
      const content = historyText(m)
      if (content.trim()) turns.push({ role: m.role, content })
    }
    turns.push({ role: 'user', content: requestText(req) })
    return this.ask(turns, false, () => this.fallback.chat(req))
  }

  async improveBlock(req: { project: Project; blockId: string }): Promise<AIResponse> {
    const turns: Turn[] = [
      {
        role: 'user',
        content: `${RULES}\n\nCurrent flowchart:\n${serialize(req.project)}\n\nRequest: Improve the block with id "${req.blockId}" using a single updateBlock action. Rewrite unclear instructions, fill obvious missing details, and make it a bit more specific — but keep it short and in the user's own voice. Do not turn it into a technical specification. If one essential detail is genuinely unclear, ask one focused question in the reply.`,
      },
    ]
    return this.ask(turns, true, () => this.fallback.improveBlock(req))
  }
}
