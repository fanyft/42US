import { cleanSection, type Section } from '../build/sections'
import type { BlockType } from '../types'

/**
 * What a block defines about the app, beyond its plain-language instructions. This is
 * the spec the app is built from: Claude may draft it, but it lives on the flowchart
 * where the user can see and change it, and the build follows it exactly.
 */

export type FieldType = 'text' | 'number' | 'money' | 'percent' | 'date'

/** One piece of information each result carries (a column in tables, a field in forms). */
export interface ResultField {
  key: string
  label: string
  type: FieldType
  /** Adding it up across results means something (amounts, hours spent) */
  total?: boolean
  /** Read from a document: the app shows where it was found (click the value to open the page, highlighted) */
  traced?: boolean
}

/** problem: an error or breach · attention: needs a person to look · good: passed · info: for information */
export type CategoryMeaning = 'problem' | 'attention' | 'good' | 'info'

export interface ResultCategory {
  name: string
  meaning: CategoryMeaning
  /** A person decides each result in this category (otherwise it's for information) */
  decide: boolean
  /** The action this category already amounts to (deciding otherwise shows as an override) */
  expect?: string
}

/** A single value the step reports for the whole run (a balance, a count, a test outcome). */
export interface ResultFigure {
  key: string
  label: string
  type: FieldType
}

/** What a Process block produces. */
export interface Produces {
  /** What one result is called ("breach", "talk") */
  noun: string
  nounPlural?: string
  fields: ResultField[]
  categories: ResultCategory[]
  figures: ResultFigure[]
  /** Currency symbol for money fields ("$", "€") */
  currency?: string
}

/** How a Decision block chooses its path. */
export interface DecisionRuleSpec {
  /** count: the app counts results in the categories; judge: Claude reads the instructions and results */
  mode: 'count' | 'judge'
  categories: string[]
  op: '>' | '>=' | '=' | '<' | '<='
  value: number
  then: string
  else: string
}

export type ActionTone = 'positive' | 'negative' | 'neutral'

/** Something a person can do to a result on a page. */
export interface PageAction {
  /** Button text ("Escalate") */
  label: string
  /** What a result shows once done ("Escalated") */
  done: string
  tone: ActionTone
}

/** How a UI / Page block looks and what people can do on it. */
export interface PageSpec {
  /** Shown at the top of the page, for the people using the app */
  intro?: string
  layout: Section[]
  /** Empty: results on this page are read-only */
  actions: PageAction[]
}

export interface BlockSpec {
  produces?: Produces
  rule?: DecisionRuleSpec
  page?: PageSpec
  /** Document / connector: comes in once, or regularly (each run is kept) */
  arrives?: 'once' | 'regularly'
  /** Parts Claude proposed that the user hasn't confirmed yet */
  proposed?: SpecPart[]
}

export type SpecPart = 'produces' | 'rule' | 'page' | 'arrives'

export const SPEC_PARTS: Record<BlockType, SpecPart[]> = {
  document: ['arrives'],
  connector: ['arrives'],
  process: ['produces'],
  decision: ['rule'],
  ui: ['page'],
  output: [],
}

export const FIELD_TYPES: { id: FieldType; label: string }[] = [
  { id: 'text', label: 'Text' },
  { id: 'number', label: 'Number' },
  { id: 'money', label: 'Money' },
  { id: 'percent', label: 'Percent' },
  { id: 'date', label: 'Date' },
]

export const MEANINGS: { id: CategoryMeaning; label: string; color: string }[] = [
  { id: 'problem', label: 'A problem', color: '#dc2626' },
  { id: 'attention', label: 'Needs a look', color: '#d97706' },
  { id: 'good', label: 'Fine', color: '#16a34a' },
  { id: 'info', label: 'For information', color: '#64748b' },
]

export const TONES: { id: ActionTone; label: string }[] = [
  { id: 'positive', label: 'Goes ahead' },
  { id: 'negative', label: 'Stops it' },
  { id: 'neutral', label: 'Neither' },
]

export const OPS: DecisionRuleSpec['op'][] = ['>', '>=', '=', '<', '<=']
export const OP_WORDS: Record<DecisionRuleSpec['op'], string> = { '>': 'more than', '>=': 'at least', '=': 'exactly', '<': 'fewer than', '<=': 'at most' }

/* ------------------------------ validation ------------------------------ */

const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const list = (v: unknown) => (Array.isArray(v) ? v : [])
const keyOf = (label: string) =>
  label
    .replace(/[^\w\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .map((w, i) => (i ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w.toLowerCase()))
    .join('')
    .slice(0, 32) || 'field'
const fieldType = (v: unknown): FieldType => (FIELD_TYPES.some((t) => t.id === v) ? (v as FieldType) : 'text')

/** Unique camelCase keys, made from the label when missing. */
function uniqueKeys<T extends { key: string; label: string }>(xs: T[]): T[] {
  const seen = new Set<string>()
  return xs.map((x) => {
    let k = x.key || keyOf(x.label)
    for (let n = 2; seen.has(k); n++) k = `${x.key || keyOf(x.label)}${n}`
    seen.add(k)
    return { ...x, key: k }
  })
}

export function cleanProduces(v: unknown): Produces | undefined {
  if (!v || typeof v !== 'object') return undefined
  const o = v as Record<string, unknown>
  const fields = uniqueKeys(
    list(o.fields)
      .filter((f): f is Record<string, unknown> => !!f && typeof f === 'object' && !!s((f as { label?: unknown }).label))
      .slice(0, 12)
      .map((f) => {
        const type = fieldType(f.type)
        return { key: s(f.key).replace(/[^\w]/g, ''), label: s(f.label), type, total: (type === 'money' || type === 'number') && f.total === true ? true : undefined, traced: f.traced === true ? true : undefined }
      }),
  )
  const seenCat = new Set<string>()
  const categories = list(o.categories)
    .filter((c): c is Record<string, unknown> => !!c && typeof c === 'object' && !!s((c as { name?: unknown }).name))
    .filter((c) => !seenCat.has(s(c.name).toLowerCase()) && !!seenCat.add(s(c.name).toLowerCase()))
    .slice(0, 12)
    .map((c) => {
      const meaning = MEANINGS.some((m) => m.id === c.meaning) ? (c.meaning as CategoryMeaning) : 'attention'
      return { name: s(c.name), meaning, decide: typeof c.decide === 'boolean' ? c.decide : meaning !== 'info', expect: s(c.expect) || undefined }
    })
  const figures = uniqueKeys(
    list(o.figures)
      .filter((f): f is Record<string, unknown> => !!f && typeof f === 'object' && !!s((f as { label?: unknown }).label))
      .slice(0, 12)
      .map((f) => ({ key: s(f.key).replace(/[^\w]/g, ''), label: s(f.label), type: fieldType(f.type) })),
  )
  if (!fields.length && !categories.length && !figures.length) return undefined
  return { noun: s(o.noun) || 'result', nounPlural: s(o.nounPlural) || undefined, fields, categories, figures, currency: s(o.currency).slice(0, 4) || undefined }
}

export function cleanRule(v: unknown): DecisionRuleSpec | undefined {
  if (!v || typeof v !== 'object') return undefined
  const o = v as Record<string, unknown>
  const mode = o.mode === 'judge' ? 'judge' : 'count'
  const op = OPS.includes(o.op as DecisionRuleSpec['op']) ? (o.op as DecisionRuleSpec['op']) : '>'
  const value = Number.isFinite(Number(o.value)) ? Number(o.value) : 0
  return { mode, categories: list(o.categories).map(s).filter(Boolean).slice(0, 20), op, value, then: s(o.then), else: s(o.else) }
}

export function cleanActions(v: unknown): PageAction[] {
  const past = (x: string) => (/e$/i.test(x) ? `${x}d` : `${x}ed`)
  return list(v)
    .filter((a): a is Record<string, unknown> => !!a && typeof a === 'object' && !!s((a as { label?: unknown }).label))
    .slice(0, 6)
    .map((a) => ({ label: s(a.label).slice(0, 30), done: s(a.done).slice(0, 30) || past(s(a.label).slice(0, 28)), tone: TONES.some((t) => t.id === a.tone) ? (a.tone as ActionTone) : 'neutral' }))
}

export function cleanPage(v: unknown): PageSpec | undefined {
  if (!v || typeof v !== 'object') return undefined
  const o = v as Record<string, unknown>
  const layout = list(o.layout).map(cleanSection).filter((x): x is Section => !!x).slice(0, 12)
  return { intro: s(o.intro).slice(0, 600) || undefined, layout, actions: cleanActions(o.actions) }
}

/** Validates a block spec (from Claude, an import or old storage), keeping only the parts the block type uses. */
export function cleanBlockSpec(type: BlockType, v: unknown): BlockSpec | undefined {
  if (!v || typeof v !== 'object') return undefined
  const o = v as Record<string, unknown>
  const out: BlockSpec = {}
  if (type === 'process') out.produces = cleanProduces(o.produces)
  if (type === 'decision') out.rule = cleanRule(o.rule)
  if (type === 'ui') out.page = cleanPage(o.page)
  if ((type === 'document' || type === 'connector') && (o.arrives === 'once' || o.arrives === 'regularly')) out.arrives = o.arrives
  const parts = SPEC_PARTS[type].filter((p) => out[p] !== undefined)
  const proposed = list(o.proposed).filter((p): p is SpecPart => parts.includes(p as SpecPart))
  if (proposed.length) out.proposed = proposed
  return parts.length ? out : undefined
}

/* ------------------------------ in words ------------------------------ */

const typeWord: Record<FieldType, string> = { text: 'text', number: 'number', money: 'money', percent: 'percent', date: 'date' }

export function ruleSentence(r: DecisionRuleSpec, noun = 'result', nounPlural?: string): string {
  if (r.mode === 'judge') return 'Claude decides from the instructions and the results.'
  const many = nounPlural || `${noun}s`
  return `${r.then || 'The first path'} when there ${r.value === 1 && r.op === '=' ? 'is' : 'are'} ${OP_WORDS[r.op]} ${r.value} ${r.value === 1 ? noun : many} in ${r.categories.length ? r.categories.join(', ') : '(no categories chosen)'}; otherwise ${r.else || 'the other path'}.`
}

/** The block's spec in plain text, for every AI request that reads the flowchart. */
export function specText(type: BlockType, spec?: BlockSpec): string {
  if (!spec) return ''
  const parts: string[] = []
  const p = spec.produces
  if (type === 'process' && p) {
    parts.push(`Produces: one ${p.noun} per result${p.currency ? ` (money in ${p.currency})` : ''}.`)
    if (p.fields.length) parts.push(`Fields: ${p.fields.map((f) => `${f.label} [key ${f.key}, ${typeWord[f.type]}${f.total ? ', adds up' : ''}${f.traced ? ', found in a document: show where' : ''}]`).join('; ')}.`)
    if (p.categories.length)
      parts.push(`Categories: ${p.categories.map((c) => `${c.name} (${MEANINGS.find((m) => m.id === c.meaning)?.label.toLowerCase()}; ${c.decide ? 'a person decides' : 'for information, no decision'}${c.expect ? `; already means "${c.expect}"` : ''})`).join('; ')}.`)
    if (p.figures.length) parts.push(`Figures it reports for the whole run: ${p.figures.map((f) => `${f.label} [key ${f.key}, ${typeWord[f.type]}]`).join('; ')}.`)
  }
  if (type === 'decision' && spec.rule) parts.push(`Rule: ${ruleSentence(spec.rule)}`)
  if (type === 'ui' && spec.page) {
    const pg = spec.page
    parts.push(`Actions on each result: ${pg.actions.length ? pg.actions.map((a) => `"${a.label}" (shows "${a.done}")`).join(', ') : 'none (read-only)'}; a comment can always be added.`)
    if (pg.layout.length) parts.push(`Page layout: ${pg.layout.map(sectionWords).join(' | ')}.`)
  }
  if ((type === 'document' || type === 'connector') && spec.arrives) parts.push(spec.arrives === 'regularly' ? 'Comes in regularly: each run is kept.' : 'Comes in once.')
  return parts.join(' ')
}

export const SECTION_NAMES: Record<Section['type'], string> = {
  upload: 'File upload',
  stats: 'Headline figures',
  reconciliation: 'Reconciliation',
  findings: 'Result cards',
  table: 'Results table',
  records: 'Editable records',
  comparison: 'Side by side',
  document: 'Document viewer',
  chart: 'Chart',
  checklist: 'Checklist',
  decision: 'Decision outcome',
  missing: 'Missing documents',
  outputs: 'Outputs',
  signoff: 'Sign-off',
  text: 'Text',
}

export function sectionWords(x: Section): string {
  const name = `${SECTION_NAMES[x.type]}${x.title ? ` "${x.title}"` : ''}`
  const w = x.width && x.width !== 'full' ? ` (${x.width})` : ''
  switch (x.type) {
    case 'table':
      return `${name}${x.columns?.length ? ` showing ${x.columns.join(', ')}` : ''}${x.categories?.length ? ` for ${x.categories.join(', ')}` : ''}${x.groupBy ? `, grouped by ${x.groupBy}` : ''}${w}`
    case 'findings':
      return `${name}${x.categories?.length ? ` for ${x.categories.join(', ')}` : ''}${w}`
    case 'stats':
      return `${name}: ${x.values.map((v) => v.label).join(', ')}${w}`
    case 'chart':
      return `${name} by ${x.groupBy}${x.measure ? ` (sum of ${x.measure.column})` : ''}${w}`
    default:
      return `${name}${w}`
  }
}
