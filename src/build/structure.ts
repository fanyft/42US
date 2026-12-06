import type { SpecBlock, SpecPage, SpecWorkflow } from './spec'
import type { CategoryTone, DecisionRule, PlannedPage } from './design'
import type { Column } from './sampleData'
import type { Section } from './sections'
import { SECTION_NAMES, type PageAction, type ResultCategory, type ResultField, type ResultFigure } from '../lib/blockSpec'

/**
 * The app's structure, read straight from the specs on the flowchart's blocks: what each
 * result carries, what its categories mean, how decisions are made, which pages exist,
 * how they're laid out and what people can do on them. Nothing here is guessed: what a
 * block doesn't define falls back to a plain default and is reported by checkWorkflow.
 */
export interface Structure {
  itemNoun: string
  itemNounPlural?: string
  columns: Column[]
  categories: string[]
  categorySpecs: ResultCategory[]
  categoryTones: Record<string, CategoryTone>
  figureSpecs: ResultFigure[]
  currency?: string
  decisionRules: DecisionRule[]
  pages: PlannedPage[]
  /** What people can do on each page, by planned page id (absent: the page's block defines none) */
  pageActions: Record<string, PageAction[]>
}

const toneOfMeaning = (m: ResultCategory['meaning']): CategoryTone => (m === 'info' ? 'neutral' : m)

export function fieldColumn(f: ResultField): Column {
  const numeric = f.type === 'money' || f.type === 'number' || f.type === 'percent'
  return { key: f.key, label: f.label, align: numeric ? 'right' : undefined, format: f.type === 'date' ? 'text' : f.type, total: f.total === true, traced: f.traced === true || undefined }
}

/** Every Process block's results, merged (fields by key, categories by name). */
export function producesOf(w: SpecWorkflow) {
  const fields: ResultField[] = []
  const categories: ResultCategory[] = []
  const figures: ResultFigure[] = []
  let noun: string | undefined
  let nounPlural: string | undefined
  let currency: string | undefined
  for (const b of w.processes) {
    const p = b.spec?.produces
    if (!p) continue
    noun ??= p.noun
    nounPlural ??= p.nounPlural
    currency ??= p.currency
    for (const f of p.fields) if (!fields.some((x) => x.key === f.key)) fields.push(f)
    for (const c of p.categories) if (!categories.some((x) => x.name.toLowerCase() === c.name.toLowerCase())) categories.push(c)
    for (const f of p.figures) if (!figures.some((x) => x.key === f.key)) figures.push(f)
  }
  return { fields, categories, figures, noun, nounPlural, currency }
}

/** True when the workflow's blocks carry specs (built by the current Flowbuild). */
export const hasSpecs = (w: SpecWorkflow) => w.steps.some((b) => !!b.spec)

const isUpload = (s: Section) => s.type === 'upload'

export function structureOf(w: SpecWorkflow): Structure {
  const p = producesOf(w)
  const pages: PlannedPage[] = []
  const pageActions: Record<string, PageAction[]> = {}
  const uis = w.steps.filter((s) => s.type === 'ui')
  const anyUpload = uis.some((u) => u.spec?.page?.layout.some(isUpload))
  if (!anyUpload && (w.inputs.length || w.pullConnectors.length)) {
    const first = w.inputs[0] ?? w.pullConnectors[0]
    pages.push({ id: `${w.id}:start`, name: first.type === 'document' ? first.name : 'Add files', purpose: 'Where the files come in and the run starts.', intro: first.instructions, fromBlocks: [], sections: [{ type: 'upload' }] })
  }
  for (const u of uis) {
    const pg = u.spec?.page
    const id = `${w.id}:${u.id}`
    pages.push({ id, name: u.name, purpose: u.instructions, intro: pg?.intro ?? '', fromBlocks: [u.id], sections: pg?.layout.length ? pg.layout : [{ type: 'findings' }] })
    if (pg) pageActions[id] = pg.actions
  }
  const decisionRules: DecisionRule[] = w.decisions
    .map((d) => d.block.spec?.rule && d.block.spec.rule.mode === 'count' ? { block: d.block.id, categories: d.block.spec.rule.categories, op: d.block.spec.rule.op, value: d.block.spec.rule.value, then: d.block.spec.rule.then, else: d.block.spec.rule.else } : null)
    .filter((r): r is DecisionRule => !!r)
  return {
    itemNoun: p.noun ?? 'result',
    itemNounPlural: p.nounPlural,
    columns: p.fields.map(fieldColumn),
    categories: p.categories.map((c) => c.name),
    categorySpecs: p.categories,
    categoryTones: Object.fromEntries(p.categories.map((c) => [c.name, toneOfMeaning(c.meaning)])),
    figureSpecs: p.figures,
    currency: p.currency,
    decisionRules,
    pages,
    pageActions,
  }
}

/** Turns the planned pages into the workflow's pages, carrying each page's actions and intro. */
export function pagesOf(w: SpecWorkflow, s: Structure, intros: Record<string, string> = {}): SpecPage[] {
  return s.pages.map((p) => ({
    id: p.id,
    name: p.name,
    kind: 'composed' as const,
    description: p.intro || intros[p.id] || p.purpose,
    intro: p.intro || intros[p.id] || undefined,
    purpose: p.purpose,
    fromBlockIds: p.fromBlocks,
    sections: p.sections,
    synthesized: !p.fromBlocks.length,
    workflowId: w.id,
    actions: s.pageActions[p.id],
  }))
}

/* ------------------------------ checks ------------------------------ */

/**
 * Checks the specs against each other, the way a careful developer would before
 * building: every column, category and figure a page or rule names exists, every
 * decision path and action-labelled connection matches, every page can be reached.
 * Returns plain-language problems, each naming the block to fix.
 */
export function checkWorkflow(w: SpecWorkflow): string[] {
  const out: string[] = []
  const p = producesOf(w)
  const keys = new Set(p.fields.map((f) => f.key))
  const builtIn = new Set(['title', 'detail', 'category', 'severity', 'location', 'status'])
  const cats = new Set(p.categories.map((c) => c.name.toLowerCase()))
  const figs = new Set(p.figures.map((f) => f.key))
  const name = (b: SpecBlock) => `“${b.name}”`

  for (const b of w.processes) if (!b.spec?.produces) out.push(`${name(b)} doesn’t say what it produces yet: open the block and fill in “What it produces”.`)

  for (const d of w.decisions) {
    const r = d.block.spec?.rule
    const labels = d.paths.map((x) => x.label.toLowerCase())
    if (!r) continue
    if (r.mode === 'count') {
      const unknown = r.categories.filter((c) => !cats.has(c.toLowerCase()))
      if (!r.categories.length) out.push(`${name(d.block)}’s rule doesn’t name any category to count.`)
      if (unknown.length) out.push(`${name(d.block)} counts ${unknown.map((c) => `“${c}”`).join(', ')}, which no step produces.`)
    }
    for (const [which, label] of [['first', r.then], ['otherwise', r.else]] as const)
      if (label && !labels.includes(label.toLowerCase())) out.push(`${name(d.block)}’s rule goes to “${label}” (${which}), but no connection from it is labelled that way.`)
  }

  const actionsAll = new Set<string>()
  for (const u of w.steps.filter((s) => s.type === 'ui')) {
    const pg = u.spec?.page
    if (!pg) {
      out.push(`${name(u)} has no layout yet, so it shows the results as cards.`)
      continue
    }
    pg.actions.forEach((a) => actionsAll.add(a.label.toLowerCase()))
    const labels = new Set(pg.actions.map((a) => a.label.toLowerCase()))
    for (const l of w.links.filter((x) => x.source === u.id && x.label))
      if (!labels.has(l.label!.toLowerCase())) out.push(`The connection from ${name(u)} is labelled “${l.label}”, which isn’t one of its actions (${pg.actions.map((a) => a.label).join(', ') || 'none'}).`)
    for (const sec of pg.layout) {
      const where = `${name(u)} (${SECTION_NAMES[sec.type]})`
      const needKey = (k: string | undefined, what: string) => {
        if (k && !keys.has(k) && !builtIn.has(k)) out.push(`${where} shows ${what} “${k}”, which no step produces.`)
      }
      const needCats = (list?: string[]) => {
        const unknown = (list ?? []).filter((c) => !cats.has(c.toLowerCase()))
        if (unknown.length) out.push(`${where} filters on ${unknown.map((c) => `“${c}”`).join(', ')}, which no step produces.`)
      }
      const needFig = (f?: string) => {
        if (f && !figs.has(f)) out.push(`${where} shows the figure “${f}”, which no step reports.`)
      }
      switch (sec.type) {
        case 'table':
          sec.columns?.forEach((k) => needKey(k, 'the column'))
          if (sec.groupBy && !['category', 'severity', 'status'].includes(sec.groupBy)) needKey(sec.groupBy, 'groups by')
          needCats(sec.categories)
          break
        case 'findings':
          needCats(sec.categories)
          break
        case 'records':
          sec.fields?.forEach((k) => needKey(k, 'the field'))
          break
        case 'comparison':
          needKey(sec.leftColumn, 'the column')
          needKey(sec.rightColumn, 'the column')
          break
        case 'chart':
          needKey(sec.measure?.column, 'the sum of')
          break
        case 'stats':
        case 'reconciliation': {
          const vals = sec.type === 'stats' ? sec.values : sec.lines
          for (const v of vals) {
            if (v.source === 'figure') needFig(v.figure)
            if (v.source === 'sum') needKey(v.column, 'the total of')
            if (v.category && !cats.has(v.category.toLowerCase())) out.push(`${where} counts “${v.category}”, which no step produces.`)
          }
          break
        }
        case 'checklist':
          sec.entries.forEach((e) => needFig(e.figure))
          break
      }
    }
  }
  for (const c of p.categories)
    if (c.expect && !actionsAll.has(c.expect.toLowerCase()))
      out.push(`The category “${c.name}” already means “${c.expect}”, but no page offers an action called that.`)
  const uploads = w.steps.filter((s) => s.type === 'ui' && s.spec?.page?.layout.some(isUpload)).length
  if (uploads > 1) out.push(`${uploads} pages have a file upload; the app uses the first.`)
  return [...new Set(out)]
}
