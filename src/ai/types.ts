import type { BlockType, Project } from '../types'
import type { BlockSpec } from '../lib/blockSpec'

export type Scope = 'block' | 'workflow' | 'app'

export interface NewBlockSpec {
  type: BlockType
  name: string
  instructions: string
  considerations?: string
  fields?: Record<string, string>
  /** Results, rule, page layout and actions (replaces the block's spec when updating) */
  spec?: BlockSpec
}

export type AIAction =
  | { kind: 'addBlock'; ref: string; block: NewBlockSpec; near?: string }
  | { kind: 'updateBlock'; id: string; changes: Partial<Omit<NewBlockSpec, 'type'>> }
  | { kind: 'deleteBlock'; id: string }
  | { kind: 'duplicateBlock'; id: string; ref: string }
  | { kind: 'connect'; source: string; target: string; label?: string }
  | { kind: 'disconnect'; source: string; target: string }
  | { kind: 'addHeading'; ref: string; text: string; forRefs: string[] }
  | { kind: 'rearrange'; ids: string[] }
  | { kind: 'updateAppInstructions'; text: string; mode: 'append' | 'replace' }
  | { kind: 'renameApp'; name: string }

export interface Proposal {
  summary: string
  actions: AIAction[]
}

export interface ChatQuestion {
  question: string
  options: string[]
  recommended?: number
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  scopeLabel?: string
  proposal?: Proposal
  status?: 'pending' | 'applied' | 'cancelled'
  suggestions?: string[]
  error?: boolean
  /** Clarifying questions the assistant asked instead of proposing a change */
  questions?: ChatQuestion[]
  /** Set once the user answered this message's questions */
  answered?: boolean
  /** Files the user attached to this message */
  attachments?: { name: string; chars: number; note?: string }[]
}

export interface AIRequest {
  message: string
  scope: Scope
  project: Project
  selectedId?: string
  history: ChatMessage[]
  /** Files attached to this message (text extracted) */
  attachments?: { name: string; text: string }[]
  /** The saved brief, decision log and the selected block's surroundings (see lib/knowledge) */
  context?: string
}

/** Asking for a better version of one block */
export interface ImproveRequest {
  project: Project
  blockId: string
  context?: string
}

export interface AIResponse {
  text: string
  proposal?: Proposal
  suggestions?: string[]
  questions?: ChatQuestion[]
}

/** How hard Claude should think: 'deep' uses the most capable model at high effort (build passes). */
export interface JsonOptions {
  depth?: 'standard' | 'deep'
}

export interface AIProvider {
  readonly name: string
  readonly live: boolean
  chat(req: AIRequest): Promise<AIResponse>
  improveBlock(req: ImproveRequest): Promise<AIResponse>
  /** Free-form JSON task (app design, analysing uploaded files). Absent when no live model is connected. */
  json?<T>(prompt: string, opts?: JsonOptions): Promise<T>
}
