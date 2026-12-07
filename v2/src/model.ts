/**
 * Flowbuild's model.
 *
 * A project is a flowchart of blocks. Each block has a kind (one of nine) and the
 * person's own words, which are the source of truth. Claude turns the words into a
 * spec the app follows exactly, and writes back its understanding in plain language
 * so the person can check it. Runs follow the flowchart and keep every step's result.
 */

export type BlockKind = 'data' | 'person' | 'claude' | 'rule' | 'branch' | 'foreach' | 'send' | 'review' | 'output'

export interface Block {
  id: string
  kind: BlockKind
  title: string
  /** The person's description of what this block does: the source of truth */
  words: string
  x: number
  y: number
  /** Size, for a For each box */
  w?: number
  h?: number
  /** The For each box this block sits in */
  parent?: string
  /** Claude's reading of the words, and the spec the app follows */
  understanding?: Understanding
  /** What the person using the app sees on this block's screen, in the builder's words */
  view?: string
  /** Marked when the assistant last changed this block, with what it was before, until the person has seen it */
  changed?: Marked
}

export interface Marked {
  at: number
  added?: boolean
  title?: string
  words?: string
  view?: string
  /** Other things changed: arrows, moved into a box */
  also?: string[]
}

export interface Edge {
  id: string
  from: string
  to: string
  /** The path name, on edges leaving a Branch */
  label?: string
  /** Added by the assistant, until the person has seen it */
  changed?: number
}

export interface Understanding {
  /** Hash of everything the spec was built from: the words, the kind, and what flows in */
  basis: string
  /** What the block will do, in plain sentences, in the person's terms */
  summary: string[]
  /** What the words ask for that this block can't do, and what to do instead */
  cannot: string[]
  /** Choices Claude made where the words were open */
  assumptions: string[]
  spec: Spec
  /** The summary before the last rebuild, for showing what changed */
  previous?: string[]
  at: number
}

/* ---------- values that flow between blocks ---------- */

export type FieldType = 'text' | 'number' | 'money' | 'date' | 'boolean' | 'percent'

export interface Field {
  key: string
  label: string
  type: FieldType
  /** Found in a document: the app shows where */
  traced?: boolean
}

export type Cell = string | number | boolean | null

/** Where a value was found in a file */
export interface Source {
  file: string
  page?: number
  cell?: string
  /** The text as printed */
  text: string
  /** Nearby words, to pick the right occurrence */
  near?: string
}

export interface Row {
  _id: string
  [key: string]: Cell | string[] | Record<string, Source> | undefined
}

export interface FileRef {
  id: string
  name: string
  type: string
  size: number
}

export type Value =
  | { kind: 'table'; columns: Field[]; rows: Row[]; meta?: Record<string, string> }
  | { kind: 'record'; fields: Field[]; values: Record<string, Cell | string[]>; sources?: Record<string, Source>; attachments?: FileRef[] }
  | { kind: 'files'; files: FileRef[] }
  | { kind: 'doc'; title: string; markdown: string; file?: FileRef }

export type ValueKind = Value['kind']

/** What a block's output will look like, known before any run */
export interface Shape {
  kind: ValueKind
  /** Columns of a table, or fields of a record, when they are known ahead */
  fields?: Field[]
  /** Fields whose names come from the run, e.g. the columns a person picks */
  dynamic?: string
}

export const getSources = (r: Row): Record<string, Source> | undefined => r._sources as Record<string, Source> | undefined

/* ---------- specs: what the app follows ---------- */

export interface DataSpec {
  /** What the person is asked to provide */
  ask: string
  accepts: 'table' | 'files'
  multiple: boolean
  /** Columns the person should expect, if the words name them */
  expect?: string[]
}

export type PersonFieldType = 'text' | 'longtext' | 'number' | 'date' | 'choose-one' | 'choose-many' | 'confirm' | 'pick-columns' | 'pick-rows'

export interface PersonField {
  key: string
  label: string
  type: PersonFieldType
  options?: string[]
  /** For pick-columns and pick-rows: the table to pick from */
  from?: string
  required?: boolean
  help?: string
  default?: Cell
}

export interface PersonSpec {
  prompt: string
  fields: PersonField[]
}

export interface ToolUse {
  server: string
  tool: string
}

export interface ClaudeSpec {
  /** Exactly what Claude does in this step */
  instruction: string
  reads: string[]
  out: Shape
  /** Connector tools Claude may use, such as web search */
  tools?: ToolUse[]
  /** Skill text that applies */
  guidance?: string
}

export interface RuleSpec {
  /** Body of `function (input, lib)`; returns the output */
  code: string
  reads: string[]
  out: Shape
  /** The calculation in words */
  explain: string
}

export interface BranchSpec {
  reads: string[]
  by: 'rule' | 'claude'
  /** For 'rule': body of `function (input, lib)` returning a path name */
  code?: string
  /** For 'claude': how to decide */
  question?: string
  paths: string[]
}

export interface ForeachSpec {
  over: string
  /** What one item is called, e.g. "selection" */
  item: string
}

export interface SendSpec {
  via: 'person' | 'connector'
  tool?: ToolUse
  /** What is sent, to whom */
  message: string
  reads: string[]
  /** What comes back, if the run waits */
  waitFor?: string
  reply?: PersonField[]
}

export interface Tickmark {
  mark: string
  meaning: string
  exception?: boolean
}

export interface ReviewSpec {
  of: string
  instructions: string
  tickmarks: Tickmark[]
  notes: boolean
  signoff: boolean
}

export interface OutputSpec {
  title: string
  format: 'docx' | 'xlsx' | 'pdf' | 'md' | 'csv'
  reads: string[]
  /** 'claude' writes the text from the template; 'table' lays tables out as they are */
  by: 'claude' | 'table'
  template: string
}

export type Spec =
  | ({ kind: 'data' } & DataSpec)
  | ({ kind: 'person' } & PersonSpec)
  | ({ kind: 'claude' } & ClaudeSpec)
  | ({ kind: 'rule' } & RuleSpec)
  | ({ kind: 'branch' } & BranchSpec)
  | ({ kind: 'foreach' } & ForeachSpec)
  | ({ kind: 'send' } & SendSpec)
  | ({ kind: 'review' } & ReviewSpec)
  | ({ kind: 'output' } & OutputSpec)

/* ---------- projects ---------- */

export interface Project {
  id: string
  name: string
  /** The documented procedure the tool carries out, if one was given */
  procedure?: string
  blocks: Block[]
  edges: Edge[]
  /** The app people use: how it looks, in words, and the design Claude made from them */
  app?: AppSpec
  /** The conversation with the assistant about this tool */
  chat?: ChatMessage[]
  createdAt: number
  updatedAt: number
}

/* ---------- runs ---------- */

export interface StepLog {
  at: number
  text: string
}

export interface Step {
  key: string
  blockId: string
  /** Index path inside For each boxes */
  path: number[]
  status: 'done' | 'skipped' | 'failed'
  value?: Value
  /** The path a Branch took */
  chose?: string
  error?: string
  log: StepLog[]
  startedAt: number
  endedAt: number
}

export interface Pending {
  key: string
  blockId: string
  path: number[]
  kind: 'data' | 'person' | 'send' | 'review'
  /** A short line saying what the run is waiting for */
  label: string
}

export interface Run {
  id: string
  projectId: string
  name: string
  /** Hash of the flowchart's specs when the run started */
  basis: string
  status: 'running' | 'waiting' | 'done' | 'failed'
  steps: Record<string, Step>
  /** What people gave the run: uploads, answers, reviews */
  answers: Record<string, Answer>
  pending?: Pending
  /** What a step prepared before it waited, e.g. a message drafted for approval */
  drafts?: Record<string, unknown>
  /** Test run on sample files */
  test?: boolean
  createdAt: number
  updatedAt: number
}

export type Answer =
  | { kind: 'data'; files: FileRef[] }
  | { kind: 'person'; values: Record<string, Cell | string[]> }
  | { kind: 'send'; approved?: boolean; sentAt?: number; result?: string; received?: boolean; reply?: Record<string, Cell | string[]>; files?: FileRef[] }
  | { kind: 'review'; marks: Record<string, string>; notes: Record<string, string>; signedBy?: string; signedAt?: number }

/* ---------- the app people use ---------- */

export interface AppSpec {
  /** The builder's words about the app as a whole: its name, look, home screen */
  words: string
  design?: AppDesign
  samples?: SampleSet
}

export type SectionWidth = 'full' | 'twoThirds' | 'half' | 'third'
export type SectionType = 'text' | 'figures' | 'table' | 'record' | 'files' | 'document' | 'chart' | 'action'
export type Tone = 'good' | 'bad' | 'warn' | 'neutral'

export interface Figure {
  label: string
  /** The value it is worked out from */
  from: string
  agg: 'count' | 'sum' | 'average' | 'min' | 'max' | 'value'
  /** The column (table) or field (record) */
  column?: string
  /** Count or add only rows where this column equals this value */
  where?: { column: string; equals: Cell }
  tone?: Tone
}

export interface Section {
  id: string
  type: SectionType
  title?: string
  width: SectionWidth
  /** text: markdown written for the screen */
  text?: string
  /** table, record, files, document, chart: the value shown */
  from?: string
  /** table: the columns shown, in order (all when empty) */
  columns?: string[]
  /** table: rows coloured by a column's value */
  tones?: { column: string; equals: Cell; tone: Tone }[]
  /** table: only rows where a column equals a value */
  filter?: { column: string; equals: Cell }
  figures?: Figure[]
  chart?: { kind: 'bar' | 'donut'; by: string; sum?: string }
  /** action: the blocks whose form shows here (the screen's own blocks when empty) */
  blocks?: string[]
}

export interface Screen {
  id: string
  title: string
  /** Short name in the app's menu */
  nav: string
  /** The blocks this screen is where people do their part: upload, answer, review, send. Results of later steps can show too. */
  blocks: string[]
  sections: Section[]
}

export interface AppDesign {
  /** Hash of what it was designed from */
  basis: string
  name: string
  tagline: string
  /** Markdown for the home screen: what the tool does, in a few lines */
  intro: string
  accent: 'indigo' | 'emerald' | 'sky' | 'violet' | 'rose' | 'amber' | 'slate'
  screens: Screen[]
  /** What Claude couldn't do from the words, or chose */
  notes: string[]
  /** The builder moved, resized or removed sections by hand since the design */
  adjusted?: boolean
  at: number
}

export interface PlantedProblem {
  problem: string
  where: string
  /** What the tool should do about it */
  expect: string
}

export interface SampleFile {
  block: string
  file: FileRef
  /** What the file is, in a few words */
  about: string
}

export interface SampleCheck {
  runId: string
  results: { problem: string; caught: boolean; how: string }[]
  /** Anything else the results got wrong */
  other: string[]
  at: number
}

export interface SampleSet {
  /** Hash of the data blocks and checks the samples were made for */
  basis: string
  scenario: string
  files: SampleFile[]
  /** Answers to Person input blocks, by block id */
  answers: Record<string, Record<string, Cell | string[]>>
  planted: PlantedProblem[]
  check?: SampleCheck
  at: number
}

/* ---------- the assistant ---------- */

/** One change the assistant proposes to the flowchart; ids are block ids, or a ref for a block it adds */
export interface Change {
  op: 'add' | 'edit' | 'remove' | 'connect' | 'disconnect' | 'move' | 'app' | 'rename'
  /** add: what the new block is called in later changes */
  ref?: string
  /** edit, remove, move: the block */
  block?: string
  kind?: BlockKind
  title?: string
  words?: string
  view?: string
  /** add, move: the For each box it goes in; empty for the top level */
  inside?: string
  /** add: put it just below this block */
  after?: string
  from?: string
  to?: string
  label?: string
  /** app: the words about the app as a whole; rename: the tool's name */
  text?: string
  /** Which issue it addresses */
  why?: string
}

export interface ChatMessage {
  id: string
  role: 'you' | 'claude'
  text: string
  changes?: Change[]
  questions?: string[]
  status?: 'proposed' | 'applied' | 'discarded' | 'revised'
  /** What happened when the changes were applied */
  outcome?: string[]
  /** What the person was looking at in the app when they wrote it */
  about?: string
  at: number
}
