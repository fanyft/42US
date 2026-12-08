/**
 * A blueprint: what someone wants an AI to do, turned into a flowchart of the
 * steps to build, with the prompt written out for every step the AI does.
 */

export type Kind = 'input' | 'ai' | 'tool' | 'code' | 'branch' | 'human' | 'loop' | 'output'

export type Platform = 'unsure' | 'skill' | 'claude-app' | 'api' | 'agent' | 'nocode'

export interface Variable {
  name: string
  /** What goes in it, and where it comes from */
  about: string
  /** A short realistic example value */
  example?: string
}

export interface Prompt {
  /** The standing instructions: role, task, rules, edge cases (the system prompt) */
  system: string
  /** The message sent each time, with {{variables}} where the inputs go */
  user: string
  variables: Variable[]
  /** Exactly what the answer should look like */
  output: string
  /** A worked example, if it helps the model */
  example?: { input: string; output: string }
  /** Model, tools and settings to use */
  settings?: string
  /** Why the prompt is written this way, in a few short points */
  why: string[]
}

export interface PromptTest {
  id: string
  values: Record<string, string>
  output: string
  at: number
}

export interface Step {
  id: string
  kind: Kind
  title: string
  /** What this step does, in one or two plain sentences */
  does: string
  /** The loop this step repeats inside */
  inside?: string
  /** Data coming in and going out, by name */
  inputs?: string[]
  outputs?: string[]
  /** For steps that aren't the AI: the rule, the tool and how it's called, what the person checks, the format */
  detail?: string
  /** How to build this step on the chosen platform */
  build?: string
  /** For AI steps */
  prompt?: Prompt
  /** The prompt is being written */
  writing?: boolean
  /** Writing the prompt failed */
  error?: string
  tests?: PromptTest[]
  /** Changed by the assistant, until looked at */
  changed?: 'added' | 'changed'
  x: number
  y: number
}

export type FileRole = 'skill' | 'script' | 'reference' | 'prompt' | 'test' | 'config' | 'readme' | 'example' | 'yours'

/** One file of the package to build */
export interface PackageFile {
  id: string
  /** Where it sits in the package, e.g. scripts/extract_fields.py */
  path: string
  role: FileRole
  /** What it is for, specifically */
  about: string
  /** The step it implements or serves */
  step?: string
  content?: string
  writing?: boolean
  error?: string
  /** The person's own file (uploaded), kept as it is */
  yours?: boolean
  /** Edited by hand since it was written: not replaced when the package is updated */
  edited?: boolean
  /** Changed by the assistant, until looked at */
  changed?: boolean
}

export interface Link {
  id: string
  from: string
  to: string
  label?: string
}

export interface Question {
  q: string
  why?: string
  options?: string[]
  answer?: string
}

export interface PlanItem {
  text: string
  done?: boolean
}

export interface Change {
  op: 'add' | 'edit' | 'remove' | 'connect' | 'disconnect' | 'prompt' | 'file' | 'rename' | 'summary' | 'plan' | 'risks'
  /** For 'file': the file's path in the package */
  path?: string
  ref?: string
  step?: string
  kind?: Kind
  title?: string
  does?: string
  detail?: string
  build?: string
  inside?: string
  from?: string
  to?: string
  label?: string
  /** For 'prompt': what to change in the step's prompt */
  text?: string
  items?: string[]
  why?: string
}

export interface ChatMessage {
  id: string
  role: 'you' | 'claude'
  text: string
  changes?: Change[]
  status?: 'proposed' | 'applied' | 'discarded'
  outcome?: string[]
  at: number
}

export type Stage = 'brief' | 'questions' | 'designing' | 'ready'

export interface Blueprint {
  id: string
  name: string
  /** What the person wants the AI to do, in their words */
  brief: string
  platform: Platform
  stage: Stage
  questions?: Question[]
  summary?: string
  steps: Step[]
  links: Link[]
  plan?: PlanItem[]
  risks?: string[]
  chat?: ChatMessage[]
  /** The package: scripts, references, instructions, tests; plus the person's own files */
  files?: PackageFile[]
  /** What the package was written from, to tell when the design has moved on */
  packageBasis?: string
  /** Something went wrong while designing */
  error?: string
  createdAt: number
  updatedAt: number
}

export const PLATFORMS: { id: Platform; name: string; hint: string }[] = [
  { id: 'unsure', name: 'Not sure yet', hint: 'Claude picks what fits and says why' },
  { id: 'skill', name: 'A Claude skill', hint: 'SKILL.md with Python scripts and reference files' },
  { id: 'claude-app', name: 'Claude app (Projects, connectors)', hint: 'No code: project instructions, files, connectors' },
  { id: 'api', name: 'Claude API, in code', hint: 'A script or service calling the API' },
  { id: 'agent', name: 'An agent (Claude Code, Agent SDK)', hint: 'Claude with tools working through a task' },
  { id: 'nocode', name: 'Automation tool (Zapier, Make, n8n, Power Automate)', hint: 'Triggers and AI steps wired together' },
]
