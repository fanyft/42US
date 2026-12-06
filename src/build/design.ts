import type { AIAction, AIProvider } from '../ai/types'
import { serialize, toAction, type RawAction } from '../ai/live'
import { skillsPrompt, type SkillVersion } from '../lib/skills'
import type { Project, ProjectTemplate } from '../types'
import type { AppSpec, SpecBlock, SpecWorkflow } from './spec'
import { SECTION_CATALOG, figureKeys, type Section } from './sections'
import { decisionTally, decisionText, overrideOf, routedTo, wordsFor, type Column, type Item } from './sampleData'
import { cleanBlockSpec, specText, type BlockSpec, type PageAction, type ResultCategory, type ResultFigure, type SpecPart } from '../lib/blockSpec'
import { checkWorkflow, hasSpecs, pagesOf, structureOf } from './structure'
import { isBlock } from '../types'

/**
 * What Claude designs for one workflow: how it understood the workflow, what the
 * pages show, the shape of its results and realistic sample data. The preview
 * renders it with the same components for any subject.
 */
export interface WorkflowDesign {
  understanding: string[]
  questions: DesignQuestion[]
  itemNoun: string
  accept: string
  sampleFiles: string[]
  categories: string[]
  columns: Column[]
  items: DesignItem[]
  /** Claude's page plan for this workflow */
  pages: PlannedPage[]
  /** Sample values for the named figures the sections show */
  sampleFigures: Record<string, string>
  summary?: string
  /** Plural of itemNoun ("breaches") */
  itemNounPlural?: string
  /** What each category means for the reviewer: a problem, something to look at, a good outcome, or neutral */
  categoryTones?: Record<string, CategoryTone>
  /** Categories whose result already amounts to one of the reviewer's decisions ("Decline" → reject) */
  categoryVerdicts?: Record<string, 'approve' | 'reject'>
  /** The words the reviewer uses for the two decisions, from the UI blocks */
  actionLabels?: ActionLabels
  /** Things the flowchart asks for that the app can't do exactly, and what was done instead */
  limits?: string[]
  /** Decisions simple enough for the app to judge itself, without asking Claude */
  decisionRules?: DecisionRule[]
  /** How the design was made (older designs can be upgraded in place) */
  version?: number
  /** What each category means and whether a person decides it (from the Process blocks) */
  categorySpecs?: ResultCategory[]
  /** Single values the steps report for the whole run */
  figureSpecs?: ResultFigure[]
  /** Currency symbol for money fields */
  currency?: string
  /** Problems found checking the blocks' specs against each other */
  checks?: string[]
}

/** Bump when designs gain features an existing app can only get by being redesigned. */
export const DESIGN_VERSION = 4

/**
 * A Decision that depends only on how many results the earlier steps found, e.g.
 * "if any claim breaks a rule, review it". Only results in the listed categories count,
 * so "checked and allowed" notes can't trip it.
 */
export interface DecisionRule {
  block: string
  categories: string[]
  minSeverity?: 'low' | 'medium' | 'high'
  op: '>' | '>=' | '=' | '<' | '<='
  value: number
  then: string
  else: string
}

export interface ActionLabels {
  approve: string
  approved: string
  reject: string
  rejected: string
}

export interface DesignQuestion {
  question: string
  options: string[]
  /** index into options of Claude's recommended answer */
  recommended?: number
}

export interface PlannedPage {
  id: string
  name: string
  purpose: string
  intro: string
  fromBlocks: string[]
  sections: Section[]
}

export interface AppTheme {
  accent?: string
  nav?: 'sidebar' | 'top'
}

export interface DesignItem {
  title: string
  detail: string
  category: string
  severity: 'high' | 'medium' | 'low'
  location: string
  cols?: Record<string, string>
  /** Where traced fields were found in the documents, by field key */
  sources?: Record<string, ItemSource>
}

/** Where a value was found: the file, the page or cell, and the value exactly as printed. */
export interface ItemSource {
  file: string
  page?: number
  cell?: string
  text: string
  near?: string
}

export interface DecisionResult {
  id: string
  path: string
  reason: string
}

/** The categories and fields results use, as the workflow's Process blocks define them, for run prompts. */
export function resultShapeText(wf: SpecWorkflow, block?: SpecBlock): string {
  const d = wf.design
  const own = block?.spec?.produces
  const cats = own?.categories ?? d?.categorySpecs
  const catText = cats?.length
    ? cats.map((c) => `${c.name} (${c.meaning === 'info' ? 'for information' : c.meaning}${c.decide ? '' : ', no decision needed'})`).join('; ')
    : d?.categories.join(', ') || '(choose sensible ones)'
  const cols = own?.fields.length ? own.fields.map((f) => `${f.key} = ${f.label} (${f.type})`) : (d?.columns ?? []).map((c) => `${c.key} = ${c.label}${c.format ? ` (${c.format})` : ''}`)
  const cur = own?.currency ?? d?.currency
  const traced = own?.fields.filter((f) => f.traced) ?? (d?.columns ?? []).filter((c) => c.traced)
  return `Report results using exactly these categories: ${catText}.
Fields (keys for "cols"): ${cols.join(', ') || '(none)'}${cur ? `. Money is in ${cur}; give amounts as plain numbers like "1234.50"` : ''}.${
    traced.length
      ? `
Show where you found ${traced.map((f) => `"${f.key}"`).join(', ')}: for each, add to the result's "sources" {"<field key>": {"file": the file name exactly as given, "page": the page number (PDFs, from the "--- page N ---" markers), "cell"?: the cell reference such as "C7" (spreadsheets), "text": the value exactly as printed in the document, character for character (e.g. "$4,250.00" or "12/03/2026"), "near": the words printed right next to it (e.g. "Total due")}. Leave a field out of "sources" when you didn't find it in any document.`
      : ''
  }`
}

export const ITEM_SHAPE = `{"title": string, "detail": string (1-2 sentences, specific amounts/dates/references), "category": one of the categories, "severity": "high"|"medium"|"low", "location": string (file and page/row/section), "cols": {<column key>: string value, ...}, "sources"?: {<field key>: {"file": string, "page"?: number, "cell"?: string, "text": string, "near"?: string}}}`

function fieldsText(s: SpecBlock) {
  return Object.entries(s.fields)
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}: ${v}`)
    .join('; ')
}

/** The workflow as Claude sees it: every block with its instructions, and every connection. */
export function workflowBrief(w: SpecWorkflow): string {
  const byId = new Map(w.steps.map((s) => [s.id, s]))
  const blocks = w.steps
    .map((s) => {
      const f = fieldsText(s)
      const sp = specText(s.type, s.spec)
      return `- [${s.type}] id=${s.id} "${s.name}": ${s.instructions || '(no instructions)'}${s.considerations ? ` | Considerations: ${s.considerations}` : ''}${f ? ` | ${f}` : ''}${sp ? `\n    Defined on the block: ${sp}` : ''}`
    })
    .join('\n')
  const links = w.links
    .map((l) => `- "${byId.get(l.source)?.name ?? l.source}" → "${byId.get(l.target)?.name ?? l.target}"${l.label ? ` [${l.label}]` : ''}`)
    .join('\n')
  return `Blocks (in flow order):\n${blocks}\nConnections:\n${links || '- (none)'}`
}

/**
 * The skills attached to the workflows' blocks, in full: they are the user's rulebooks,
 * so every build pass reads them rather than the block's one-line summary of them.
 */
export function skillsBrief(workflows: SpecWorkflow[], skillsFor?: (blockId: string) => SkillVersion[], budget = 30_000): string {
  if (!skillsFor) return ''
  const uses: { block: SpecBlock; skill: SkillVersion }[] = []
  for (const w of workflows) for (const b of w.steps) for (const sk of skillsFor(b.id)) uses.push({ block: b, skill: sk })
  if (!uses.length) return ''
  const per = Math.floor(budget / uses.reduce((n, u) => n + 1 + u.skill.files.length, 0))
  return `Skills attached to blocks. They are the user's own rulebooks and are authoritative: the block applies every rule, limit, category and exception in its skill when the app runs. Design results, categories, columns, pages and sample data from the skill's content, not from the block's short description of it.
${uses
  .map(
    ({ block, skill }) => `=== Block "${block.name}" (id=${block.id}) follows skill "${skill.title}" v${skill.version} ===
${skill.description ? `When to use: ${skill.description}\n` : ''}${skill.instructions.slice(0, per)}
${skill.files.map((f) => `--- Reference: ${f.name} ---\n${f.text.slice(0, per)}`).join('\n')}`,
  )
  .join('\n\n')}
`
}

/** Shared rule: the flowchart is the spec, so never quietly do something else. */
const SPEC_RULE = `The flowchart is the specification. Where a block asks for something, do exactly that. If the sections or features available can't express a request exactly (for example a grouping, a column, an action or a layout they don't support), choose the closest option AND list it in "limits": what the block asked for, and what the app does instead. Never silently substitute.`

const appHeader = (project: Project, chatNotes: string[]) => `Application: ${project.appName}
Overall instructions from the user: ${project.appInstructions || '(none)'}
${chatNotes.length ? `\nThings the user said while designing (most recent last):\n${chatNotes.map((m) => `- ${m}`).join('\n')}\n` : ''}
${(project.templates ?? []).length ? `Templates the user attached (Output blocks whose "template" field names one must reproduce its structure; use them to understand the procedures too):\n${(project.templates ?? []).map((t) => `----- ${t.name} -----\n${t.text.slice(0, 8000)}`).join('\n')}\n\n` : ''}`

const analysisText = (analysis: FlowAnalysis | undefined, workflows: SpecWorkflow[], max = 40000) =>
  analysis ? `Your own analysis of this flowchart (it is authoritative about what each block must do):\n${JSON.stringify({ workflows: analysis.workflows.filter((a) => workflows.some((w) => w.id === a.id)) }, null, 1).slice(0, max)}\n\n` : ''

/* ------------------------- 2. draft the specs ------------------------- */

/** The spec parts a block still needs before the app can be built from it. */
export function missingParts(b: SpecBlock): SpecPart[] {
  const s = b.spec ?? {}
  if (b.type === 'process' && !s.produces) return ['produces']
  if (b.type === 'decision' && !s.rule) return ['rule']
  if (b.type === 'ui' && !s.page) return ['page']
  if ((b.type === 'document' || b.type === 'connector') && !s.arrives) return ['arrives']
  return []
}

export interface SpecDraft {
  /** Changes to put on the flowchart: specs on existing blocks, and any new pages */
  actions: AIAction[]
  /** One plain line per block Claude filled in */
  proposed: { blockId: string; name: string; parts: SpecPart[] }[]
}

const PART_WORDS: Record<SpecPart, string> = { produces: 'what it produces', rule: 'its rule', page: 'its layout and actions', arrives: 'how often it comes in' }

/**
 * Pass 2: Claude writes the details the app is built from onto the blocks that don't
 * define them yet: what each Process step produces, each Decision's rule, each page's
 * layout and actions, and how often documents arrive. Blocks that already define them
 * are kept exactly. The result is a set of flowchart changes the user can see and edit.
 */
export async function draftSpecs(ai: AIProvider, project: Project, spec: AppSpec, chatNotes: string[], onlyIds?: Set<string>, analysis?: FlowAnalysis, skills = ''): Promise<SpecDraft> {
  if (!ai.json) return { actions: [], proposed: [] }
  const targets = spec.workflows.filter((w) => !onlyIds || onlyIds.has(w.id))
  const missing = targets.flatMap((w) => w.steps.map((b) => ({ w, b, parts: missingParts(b) })).filter((x) => x.parts.length))
  const needsPage = targets.filter((w) => w.processes.length && !w.steps.some((s) => s.type === 'ui'))
  if (!missing.length && !needsPage.length) return { actions: [], proposed: [] }
  const prompt = `You are the developer turning a business user's flowchart into a working application. The flowchart is the specification: the app is built exactly from what its blocks define. Some blocks don't yet define the details the app needs. Write those details for them, so the user can see them on the flowchart and change them before or after the build. Keep everything already defined on a block exactly as it is.

${appHeader(project, chatNotes)}${targets.map((w) => `=== Workflow id "${w.id}": "${w.name}" ===\n${workflowBrief(w)}`).join('\n\n')}
${skills ? `\n${skills}` : ''}
${analysisText(analysis, targets, 30000)}Details to write (only these):
${missing.map(({ b, parts }) => `- [${b.type}] id=${b.id} "${b.name}": ${parts.map((x) => PART_WORDS[x]).join(', ')}`).join('\n') || '- (none)'}
${needsPage.length ? `\nThese workflows have Process steps but no UI / Page block, so their results have nowhere to be seen: ${needsPage.map((w) => `"${w.name}" (id ${w.id})`).join(', ')}. Add one page for each under "newPages".\n` : ''}
How to write each detail:

Process "produces" (what one run of the step gives the app):
- "noun" and "nounPlural": what one result is called, in the user's words ("breach"/"breaches", "ticket"/"tickets").
- "fields": 2 to 7 pieces of information each result carries in a table or form, beyond its title, explanation, category and source, which every result already has. Each: "key" (short camelCase), "label", "type" ("text" | "number" | "money" | "percent" | "date"), and "total": true only for money or number fields where adding them up across results means something (amounts, hours); never for scores, ratings, ranks, ages, years or ids. Add "traced": true to a field whose value is read from a document (an invoice amount, a date on a contract, a balance on a statement), so the app can show the page with the value highlighted when it's clicked; not for values the step calculates or that come from the list being checked.
- "categories": every kind of result the step can report, in the user's terms, covering every rule and exception in its skill. Each: "name"; "meaning" ("problem": an error, breach or rejection; "attention": needs a person to look, but isn't wrong; "good": passed or ready; "info": reported for information); "decide": true when a person decides each result in this category on a page, false when it is only reported (things that checked out, notes); and "expect": when the category already amounts to one of the page's actions (for example the category "Decline" and the action "Reject"), that action's label exactly; leave it out otherwise.
- "figures": single values the step reports for the whole run that a page, decision or output uses (a balance, a total from a document, a test outcome). Each: "key" (camelCase), "label", "type". Empty when there are none.
- "currency": the currency symbol when there are money fields or figures ("$" when the documents don't say).

Decision "rule" (how the app chooses the path):
- When the decision depends only on how many results fall in some categories ("if any claim breaks a rule, send it for review"): "mode": "count", "categories" (exact names from "produces"; never categories for things that checked out), "op" (">" | ">=" | "=" | "<" | "<="), "value" (a number), "then" (the label of the path taken when the count condition is true) and "else" (the other path's label), both exactly as the connections are labelled.
- Otherwise (judgment, comparing amounts, reading documents, a skill attached): "mode": "judge", with "then" and "else" still the two path labels; Claude decides when the app runs, from the block's instructions.

UI / Page "page" (what people see and do):
- "intro": one or two sentences shown at the top of the page for the people using the app.
- "actions": what a person can do to each result on this page, taken from the block's own words ("approve or reject" → Approve and Reject). Each: "label" (the button), "done" (what the result shows afterwards, e.g. "Escalated"), "tone" ("positive": lets it go ahead, "negative": stops it, "neutral": neither). An empty list when the page only shows results. Every label on a connection leaving this block must be one of its actions, exactly. A comment can always be added; don't make it an action.
- "layout": the sections, in order, laid out in a 12-column grid with widths. Use the field keys and category names from "produces". The app adds its own page where the documents are uploaded and the run starts; put "upload" in a layout only when this block is itself where files are added.

${SECTION_CATALOG}

Document / connector "arrives": "once" (a one-off set of documents) or "regularly" (new files every period, such as monthly statements or daily tickets; the app then keeps each run).

${SPEC_RULE.replace(' AND list it in "limits": what the block asked for, and what the app does instead', '')}

Reply with only one JSON object:
{"blocks": [{"id": string (block id), "produces"?: {"noun": string, "nounPlural": string, "currency"?: string, "fields": [{"key": string, "label": string, "type": string, "total"?: boolean, "traced"?: boolean}], "categories": [{"name": string, "meaning": string, "decide": boolean, "expect"?: string}], "figures": [{"key": string, "label": string, "type": string}]}, "rule"?: {"mode": "count"|"judge", "categories": string[], "op": string, "value": number, "then": string, "else": string}, "page"?: {"intro": string, "actions": [{"label": string, "done": string, "tone": string}], "layout": [Section]}, "arrives"?: "once"|"regularly"}], "newPages": [{"ref": string (e.g. "page1"), "workflow": string (workflow id), "name": string, "instructions": string (one sentence in the user's voice), "after": string (id of the block it follows), "page": {"intro": string, "actions": [...], "layout": [Section]}}]}`
  const res = await ai.json<{ blocks?: unknown; newPages?: unknown }>(prompt, { depth: 'deep' })
  const actions: AIAction[] = []
  const proposed: SpecDraft['proposed'] = []
  const byId = new Map(targets.flatMap((w) => w.steps.map((b) => [b.id, b] as const)))
  for (const raw of Array.isArray(res?.blocks) ? res.blocks : []) {
    if (!raw || typeof raw !== 'object') continue
    const b = byId.get(str((raw as { id?: unknown }).id))
    if (!b) continue
    const want = missingParts(b)
    if (!want.length) continue
    const draft = cleanBlockSpec(b.type, raw)
    const added = want.filter((p) => draft?.[p] !== undefined)
    if (!draft || !added.length) continue
    const next: BlockSpec = { ...(b.spec ?? {}), ...Object.fromEntries(added.map((p) => [p, draft[p]])), proposed: [...new Set([...(b.spec?.proposed ?? []), ...added])] }
    actions.push({ kind: 'updateBlock', id: b.id, changes: { spec: next } })
    proposed.push({ blockId: b.id, name: b.name, parts: added })
  }
  for (const raw of Array.isArray(res?.newPages) ? res.newPages : []) {
    if (!raw || typeof raw !== 'object') continue
    const o = raw as Record<string, unknown>
    const after = byId.get(str(o.after))
    const sp = cleanBlockSpec('ui', { page: o.page })
    if (!after || !sp?.page || !str(o.name)) continue
    const ref = `page_${actions.length}`
    actions.push({ kind: 'addBlock', ref, block: { type: 'ui', name: str(o.name).slice(0, 60), instructions: str(o.instructions), spec: { ...sp, proposed: ['page'] } }, near: after.id })
    actions.push({ kind: 'connect', source: after.id, target: ref })
    proposed.push({ blockId: ref, name: str(o.name), parts: ['page'] })
  }
  return { actions, proposed }
}

/**
 * Apps built before blocks carried specs: writes what Claude designed then onto the
 * blocks, so upgrading keeps it (and the user sees it) instead of starting again.
 */
export function specsFromDesign(w: SpecWorkflow): AIAction[] {
  const d = w.design
  if (!d || hasSpecs(w)) return []
  const actions: AIAction[] = []
  const words = wordsFor(w)
  const two: PageAction[] = [
    { label: words.approve, done: words.approved, tone: 'positive' },
    { label: words.reject, done: words.rejected, tone: 'negative' },
  ]
  const tones = d.categoryTones ?? {}
  const proc = w.processes[w.processes.length - 1]
  if (proc)
    actions.push({
      kind: 'updateBlock',
      id: proc.id,
      changes: {
        spec: {
          proposed: ['produces'],
          produces: {
            noun: d.itemNoun,
            nounPlural: d.itemNounPlural,
            fields: d.columns.filter((c) => !['title', 'location', 'category', 'detail'].includes(c.key)).map((c) => ({ key: c.key, label: c.label, type: c.format === 'money' || c.format === 'number' || c.format === 'percent' ? c.format : 'text', total: c.total || undefined })),
            categories: d.categories.map((c) => {
              const t = tones[c]
              const v = d.categoryVerdicts?.[c]
              return { name: c, meaning: t === 'neutral' ? 'info' : t ?? 'attention', decide: t !== 'neutral', expect: v === 'approve' ? words.approve : v === 'reject' ? words.reject : undefined }
            }),
            figures: [...figureLabelsOf(w)].map(([key, label]) => ({ key, label: label.replace(/^Checklist item "(.*)" — .*$/, '$1'), type: 'text' as const })),
          },
        },
      },
    })
  for (const r of d.decisionRules ?? []) actions.push({ kind: 'updateBlock', id: r.block, changes: { spec: { proposed: ['rule'], rule: { mode: 'count', categories: r.categories, op: r.op, value: r.value, then: r.then, else: r.else } } } })
  const uis = w.steps.filter((s) => s.type === 'ui')
  let last = uis[uis.length - 1] ?? proc
  for (const pg of d.pages) {
    const layout = pg.sections.filter((s) => s.type !== 'upload' || pg.fromBlocks.length)
    if (!layout.length) continue
    const host = uis.find((u) => pg.fromBlocks.includes(u.id) && !actions.some((a) => a.kind === 'updateBlock' && a.id === u.id))
    const page = { intro: pg.intro || undefined, layout, actions: layout.some((s) => s.type === 'findings' || s.type === 'table' || s.type === 'records') ? two : [] }
    if (host) actions.push({ kind: 'updateBlock', id: host.id, changes: { spec: { proposed: ['page'], page } } })
    else if (last) {
      const ref = `up_${actions.length}`
      actions.push({ kind: 'addBlock', ref, block: { type: 'ui', name: pg.name, instructions: pg.purpose || pg.intro, spec: { proposed: ['page'], page } }, near: last.id })
      actions.push({ kind: 'connect', source: last.id, target: ref })
      last = { ...last, id: ref }
    }
  }
  return actions
}

/* ------------------------- 3. design the content ------------------------- */

export function designPrompt(project: Project, workflows: SpecWorkflow[], chatNotes: string[], analysis?: FlowAnalysis, skills = ''): string {
  return `You are the developer building a working business application from a flowchart a business user drew. The structure of the app is already defined on the blocks ("Defined on the block": what each step produces, each decision's rule, each page's layout and actions). Don't change it. Write the content that goes with it.

${appHeader(project, chatNotes)}${workflows.map((w) => `=== Workflow id "${w.id}": "${w.name}" ===\n${workflowBrief(w)}\nPages (ids for "intros"): ${w.pages.map((p) => `${p.id.replace(`${w.id}:`, '')} = "${p.name}"${p.intro ? ' (has an intro)' : ''}`).join('; ')}`).join('\n\n')}
${skills ? `\n${skills}` : ''}
${analysisText(analysis, workflows)}Write for each workflow:
- "understanding": 3 to 6 short plain-language bullets: what comes in, what each Process step checks or produces (in the user's terms), how each Decision is evaluated and where its paths go, what each Output contains, and what people do on each page.
- "items": 6 to 9 realistic, clearly fictional, internally consistent sample results, exactly what the Process steps produce, in the user's terminology: a mix of categories (only the categories defined on the blocks) and severities, with "cols" holding a value for every field key defined on the blocks.
- "sampleFigures": a value for every figure defined on the blocks, consistent with the sample results.
- "intros": for each page without an intro, one or two sentences shown at the top of it for the people using the app (keyed by page id).
- "summary": one sentence summing up the sample results.
- "accept": the file types the documents come in; "sampleFiles": realistic file names.
- "limits": things the blocks ask for that the app as defined can't do exactly, and what it does instead (empty when everything is done exactly).
And "theme" for the whole app: "accent" (a hex colour that suits the subject and any design instructions) and "nav" ("sidebar" or "top").

Reply with only one JSON object:
{"theme": {"accent": string, "nav": "sidebar"|"top"}, "workflows": [{"id": string, "understanding": string[], "summary": string, "accept": string, "sampleFiles": string[], "limits": string[], "intros": {string: string}, "sampleFigures": {string: string}, "items": [${ITEM_SHAPE}]}]}`
}

export const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d)
export const strList = (v: unknown, max: number) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()).slice(0, max) : []) as string[]

/** The design of a workflow: its structure from the blocks' specs, and Claude's content. */
function cleanDesign(raw: Record<string, unknown> | undefined, w: SpecWorkflow): { design: WorkflowDesign; intros: Record<string, string> } | undefined {
  if (!raw || !Array.isArray(raw.items) || !raw.items.length) return undefined
  const st = structureOf(w)
  const columns: Column[] = st.columns.length ? st.columns : [{ key: 'location', label: 'Source' }]
  const sampleFigures: Record<string, string> = {}
  if (raw.sampleFigures && typeof raw.sampleFigures === 'object')
    for (const [k, v] of Object.entries(raw.sampleFigures as Record<string, unknown>)) if (v !== null && v !== undefined) sampleFigures[k] = String(v)
  const intros: Record<string, string> = {}
  if (raw.intros && typeof raw.intros === 'object')
    for (const [k, v] of Object.entries(raw.intros as Record<string, unknown>)) if (typeof v === 'string' && v.trim()) intros[k.startsWith(`${w.id}:`) ? k : `${w.id}:${k}`] = v.trim()
  const known = new Set(st.categories.map((c) => c.toLowerCase()))
  const items = cleanItems(raw.items, columns.map((c) => c.key)).filter((i) => !known.size || known.has(i.category.toLowerCase()))
  return {
    intros,
    design: {
      understanding: strList(raw.understanding, 8),
      questions: [],
      itemNoun: st.itemNoun,
      itemNounPlural: st.itemNounPlural,
      accept: str(raw.accept) || 'common document formats',
      sampleFiles: strList(raw.sampleFiles, 4),
      categories: st.categories,
      columns,
      items,
      pages: st.pages.map((p) => ({ ...p, intro: p.intro || intros[p.id] || '' })),
      sampleFigures,
      summary: str(raw.summary) || undefined,
      categoryTones: st.categoryTones,
      categorySpecs: st.categorySpecs,
      figureSpecs: st.figureSpecs,
      currency: st.currency,
      limits: strList(raw.limits, 8),
      decisionRules: st.decisionRules,
      checks: checkWorkflow(w),
      version: DESIGN_VERSION,
    },
  }
}

export type CategoryTone = 'problem' | 'attention' | 'good' | 'neutral'

export function cleanItems(raw: unknown, colKeys: string[]): DesignItem[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((i): i is Record<string, unknown> => !!i && typeof i === 'object' && typeof (i as { title?: unknown }).title === 'string')
    .slice(0, 60)
    .map((i) => {
      const cols: Record<string, string> = {}
      const rc = (i.cols && typeof i.cols === 'object' ? i.cols : {}) as Record<string, unknown>
      for (const k of colKeys) if (rc[k] !== undefined && rc[k] !== null) cols[k] = String(rc[k])
      const sev = String(i.severity)
      const sources: Record<string, ItemSource> = {}
      const rs = (i.sources && typeof i.sources === 'object' ? i.sources : {}) as Record<string, unknown>
      for (const [k, v] of Object.entries(rs)) {
        if (!v || typeof v !== 'object') continue
        const o = v as Record<string, unknown>
        const text = str(o.text).trim() || (typeof o.text === 'number' ? String(o.text) : '')
        if (!text || !str(o.file)) continue
        const page = Number(o.page)
        sources[k] = { file: str(o.file), text, page: Number.isFinite(page) && page > 0 ? Math.round(page) : undefined, cell: str(o.cell) || undefined, near: str(o.near) || undefined }
      }
      return {
        ...(Object.keys(sources).length ? { sources } : {}),
        title: String(i.title),
        detail: str(i.detail),
        category: str(i.category) || 'Result',
        severity: sev === 'high' || sev === 'low' ? sev : 'medium',
        location: str(i.location),
        cols,
      }
    })
}

/** The workflow's pages, straight from its UI blocks (plus the start page for its documents). */
export function withPages(w: SpecWorkflow, intros: Record<string, string> = {}): SpecWorkflow {
  return { ...w, pages: pagesOf(w, structureOf(w), intros) }
}

type DesignResponse = { workflows?: Record<string, unknown>[]; theme?: { accent?: unknown; nav?: unknown } }

/** Turns Claude's content JSON into the spec: structure from the blocks, content from Claude, and the theme. */
function applyDesignResponse(spec: AppSpec, res: DesignResponse, onlyIds?: Set<string>): AppSpec {
  const targets = spec.workflows.filter((w) => !onlyIds || onlyIds.has(w.id))
  const list = Array.isArray(res?.workflows) ? res.workflows : []
  let designed = 0
  const workflows = spec.workflows.map((w) => {
    if (onlyIds && !onlyIds.has(w.id)) return w
    const raw = list.find((d) => d?.id === w.id) ?? (targets.length === 1 ? list[0] : list[targets.indexOf(w)])
    const out = cleanDesign(raw, w)
    if (!out) return w
    designed++
    return { ...withPages(w, out.intros), design: out.design }
  })
  if (!designed) throw new Error('Claude’s design came back empty')
  const accent = typeof res?.theme?.accent === 'string' && /^#[0-9a-f]{6}$/i.test(res.theme.accent) ? res.theme.accent : undefined
  const theme: AppTheme = { accent: accent ?? spec.theme?.accent, nav: res?.theme?.nav === 'top' ? 'top' : res?.theme?.nav === 'sidebar' ? 'sidebar' : spec.theme?.nav }
  return { ...spec, workflows, aiBuilt: true, theme, counts: { ...spec.counts, pages: workflows.reduce((n, w) => n + w.pages.length, 0) }, ...(theme.accent ? { accent: theme.accent, accentSoft: `${theme.accent}14` } : {}) }
}

/**
 * Pass 3: with the structure defined on the blocks, Claude writes the content: its
 * understanding, sample results and figures, page intros and the theme.
 */
export async function designApp(ai: AIProvider, project: Project, spec: AppSpec, chatNotes: string[], onlyIds?: Set<string>, analysis?: FlowAnalysis, skills = ''): Promise<AppSpec> {
  if (!ai.json) return spec
  const targets = spec.workflows.filter((w) => !onlyIds || onlyIds.has(w.id)).map((w) => withPages(w))
  if (!targets.length) return spec
  const res = await ai.json<DesignResponse>(designPrompt(project, targets, chatNotes, analysis, skills), { depth: 'deep' })
  const staged = { ...spec, workflows: spec.workflows.map((w) => targets.find((t) => t.id === w.id) ?? w) }
  return applyDesignResponse(staged, res, onlyIds)
}

/** Blocks in the project that carry proposals Claude made and the user hasn't confirmed. */
export function proposedBlocks(project: Project) {
  return project.nodes.filter(isBlock).filter((n) => n.data.spec?.proposed?.length)
}

/* ---------------------------- 1. understand ---------------------------- */

export interface FlowAnalysis {
  workflows: {
    id: string
    goal: string
    inputs: string[]
    steps: { block: string; does: string; needs: string; produces: string }[]
    decisions: { block: string; condition: string; paths: string[] }[]
    outputs: { block: string; contents: string }[]
    gaps: string[]
    assumptions: string[]
  }[]
  questions: DesignQuestion[]
}

/** Pass 1: Claude studies the flowchart before designing anything, and raises questions. */
export async function analyzeFlow(ai: AIProvider, project: Project, spec: AppSpec, chatNotes: string[], onlyIds?: Set<string>, corrections?: string, skills = ''): Promise<FlowAnalysis> {
  if (!ai.json) throw new Error('No AI connected')
  const targets = spec.workflows.filter((w) => !onlyIds || onlyIds.has(w.id))
  const prompt = `You are a senior developer about to build a working business application from a flowchart a business user drew. Before designing anything, study the flowchart carefully and write down your understanding of what the application must do. Think it through step by step: what each block requires, what data flows between blocks, how decisions are evaluated, what each output must contain, and where the flowchart is incomplete or contradictory.

Application: ${project.appName}
Overall instructions from the user: ${project.appInstructions || '(none)'}
${chatNotes.length ? `\nThings the user said while designing (most recent last):\n${chatNotes.map((m) => `- ${m}`).join('\n')}\n` : ''}${(project.templates ?? []).length ? `\nTemplates the user attached:\n${(project.templates ?? []).map((t) => `----- ${t.name} -----\n${t.text.slice(0, 8000)}`).join('\n')}\n` : ''}
${corrections ? `\nThe user corrected your earlier understanding of these workflows (follow these):\n${corrections}\n` : ''}
${targets.map((w) => `=== Workflow id "${w.id}": "${w.name}" ===\n${workflowBrief(w)}`).join('\n\n')}
${skills ? `\n${skills}` : ''}
For each workflow report:
- "goal": one sentence: what the workflow achieves for the user.
- "inputs": the documents/data it needs and what must be extracted from each.
- "steps": for every Process block, what it must do in concrete terms (calculations, comparisons, matching rules, thresholds — taken from its skill when it has one), what data it needs and what it produces.
- "decisions": for every Decision block, how the condition is evaluated from the results and where each path leads.
- "outputs": for every Output block, what it must contain (and, if it names a template, how the template is filled).
- "gaps": anything missing, ambiguous or contradictory in the flowchart (empty if none).
- "assumptions": the sensible choices you will make for minor gaps (so the user can see them).

"questions": only for gaps that would materially change how the app works and that the instructions don't settle (0 to 4; usually 0 to 2). Each offers 2 to 4 short concrete answers and marks the one you recommend. Never ask about anything answered under "Decisions made before building" in the instructions; follow those answers.

Reply with only one JSON object:
{"workflows": [{"id": string, "goal": string, "inputs": string[], "steps": [{"block": string, "does": string, "needs": string, "produces": string}], "decisions": [{"block": string, "condition": string, "paths": string[]}], "outputs": [{"block": string, "contents": string}], "gaps": string[], "assumptions": string[]}], "questions": [{"question": string, "options": string[], "recommended": number}]}`
  const res = await ai.json<Record<string, unknown>>(prompt, { depth: 'deep' })
  const arr = <T,>(v: unknown, f: (x: Record<string, unknown>) => T): T[] => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object').map(f) : [])
  const workflows = arr(res?.workflows, (w) => ({
    id: str(w.id),
    goal: str(w.goal),
    inputs: strList(w.inputs, 12),
    steps: arr(w.steps, (x) => ({ block: str(x.block), does: str(x.does), needs: str(x.needs), produces: str(x.produces) })),
    decisions: arr(w.decisions, (x) => ({ block: str(x.block), condition: str(x.condition), paths: strList(x.paths, 6) })),
    outputs: arr(w.outputs, (x) => ({ block: str(x.block), contents: str(x.contents) })),
    gaps: strList(w.gaps, 10),
    assumptions: strList(w.assumptions, 10),
  }))
  // single-workflow answers may come back without the id
  if (targets.length === 1 && workflows.length === 1) workflows[0].id = targets[0].id
  if (!workflows.length) throw new Error('Claude’s analysis came back empty')
  return { workflows, questions: cleanQuestionList(res?.questions, []) }
}

/**
 * After the user answers Claude's pre-build questions: Claude edits the flowchart so
 * the blocks themselves carry the answers (not just the app instructions), and folds
 * the answers into its analysis, so the build can continue without studying again.
 */
export async function applyAnswers(
  ai: AIProvider,
  project: Project,
  analysis: FlowAnalysis,
  answers: { question: string; answer: string }[],
  round = 1,
  maxRounds = 3,
  skills = '',
): Promise<{ actions: AIAction[]; changes: string[]; analysis: FlowAnalysis; questions: DesignQuestion[] }> {
  if (!ai.json) throw new Error('No AI connected')
  const prompt = `You studied the flowchart below and asked the user some questions before building their application. They have answered. Now update the flowchart so it reflects every answer, and update your analysis.

Current flowchart (JSON, with each block's id):
${serialize(project)}

Your analysis:
${JSON.stringify({ workflows: analysis.workflows }, null, 1).slice(0, 30000)}

${skills ? `${skills}\nWhen a block follows a skill, don't copy the skill into the block; put only what the answers add.\n\n` : ''}Questions and the user's answers:
${answers.map((a, i) => `${i + 1}. ${a.question}\n   Answer: ${a.answer}`).join('\n')}

Edit the flowchart:
- Put each answer into the block(s) it affects, so someone reading the flowchart alone knows it: usually an updateBlock that rewrites that block's "instructions" (give the complete new text, keeping what was there and the user's own voice) or "considerations". A threshold goes in the Process or Decision block that applies it, a document goes in the Document block, a format in the Output block, and so on.
- Add a block (and connect it) only when an answer adds a step, input, page or output that isn't on the flowchart yet. Never delete blocks unless an answer says to.
- Use existing block ids exactly. New blocks get a "ref" such as "new1", used in connect actions.

Then revise the analysis: fold the answers into steps, decisions, inputs and outputs; remove the gaps they settle; keep the same workflow ids.

Follow-up questions (this was round ${round} of at most ${maxRounds}): ask only when an answer itself opens a new decision that would materially change how the app works and that you can't settle sensibly yourself (for example the user chose "flag items over a threshold" but gave no threshold). Never ask again anything already answered, here or under "Decisions made before building" in the app instructions, and never ask about minor details: make a sensible assumption and add it to "assumptions" instead.${round >= maxRounds ? ' This is the last round: return "questions": [] and assume.' : ' Usually return "questions": [].'} Each question offers 2 to 4 short concrete answers and marks the one you recommend.

Reply with only one JSON object:
{"questions": [{"question": string, "options": string[], "recommended": number}], "actions": [Action], "changes": string[] (one short plain-language line per change, e.g. "Reconcile Cash: items over $1,000 are now flagged"), "analysis": {"workflows": [{"id": string, "goal": string, "inputs": string[], "steps": [{"block": string, "does": string, "needs": string, "produces": string}], "decisions": [{"block": string, "condition": string, "paths": string[]}], "outputs": [{"block": string, "contents": string}], "gaps": string[], "assumptions": string[]}]}}
Each Action is an object with "kind" (addBlock, updateBlock or connect) plus only the fields that kind uses:
- updateBlock: "id", and any of "name", "instructions", "considerations", "fields" (array of {"key","value"})
- addBlock: "ref", "block_type" (document|process|output|connector|ui|decision), "name", "instructions", optional "considerations", "fields", "near" (an existing block id to place it next to)
- connect: "source", "target" (block ids or refs), optional "label" (e.g. "Yes"/"No" from a Decision)`
  const res = await ai.json<{ actions?: unknown; changes?: unknown; analysis?: { workflows?: unknown }; questions?: unknown }>(prompt, { depth: 'deep' })
  const nulls: RawAction = { kind: 'updateBlock', ref: null, id: null, source: null, target: null, label: null, near: null, block_type: null, name: null, instructions: null, considerations: null, fields: null, text: null, mode: null, ids: null, for_refs: null }
  const actions = (Array.isArray(res?.actions) ? res.actions : [])
    .filter((a): a is Record<string, unknown> => !!a && typeof a === 'object' && ['addBlock', 'updateBlock', 'connect'].includes(str((a as { kind?: unknown }).kind)))
    .map((a) => {
      try {
        return toAction({ ...nulls, ...a } as RawAction)
      } catch {
        return null
      }
    })
    .filter((a): a is AIAction => !!a)
  const arr = <T,>(v: unknown, f: (x: Record<string, unknown>) => T): T[] => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object').map(f) : [])
  const revised = arr(res?.analysis?.workflows, (w) => ({
    id: str(w.id),
    goal: str(w.goal),
    inputs: strList(w.inputs, 12),
    steps: arr(w.steps, (x) => ({ block: str(x.block), does: str(x.does), needs: str(x.needs), produces: str(x.produces) })),
    decisions: arr(w.decisions, (x) => ({ block: str(x.block), condition: str(x.condition), paths: strList(x.paths, 6) })),
    outputs: arr(w.outputs, (x) => ({ block: str(x.block), contents: str(x.contents) })),
    gaps: strList(w.gaps, 10),
    assumptions: strList(w.assumptions, 10),
  })).filter((w) => w.goal || w.steps.length)
  if (analysis.workflows.length === 1 && revised.length === 1) revised[0].id = analysis.workflows[0].id
  return {
    actions,
    changes: strList(res?.changes, 12),
    // the questions are settled: never carry them forward
    analysis: { workflows: revised.length ? revised : analysis.workflows, questions: [] },
    questions: round >= maxRounds ? [] : cleanQuestionList(res?.questions, answers),
  }
}

/** Validates questions, dropping any that repeat one just answered. */
function cleanQuestionList(raw: unknown, answered: { question: string }[]): DesignQuestion[] {
  const seen = new Set(answered.map((a) => a.question.trim().toLowerCase()))
  return (Array.isArray(raw) ? raw : [])
    .filter((q): q is Record<string, unknown> => !!q && typeof q === 'object' && !!str((q as { question?: unknown }).question).trim())
    .map((q) => {
      const options = strList(q.options, 4)
      const rec = typeof q.recommended === 'number' && q.recommended >= 0 && q.recommended < options.length ? q.recommended : undefined
      return { question: str(q.question).trim(), options, recommended: rec }
    })
    .filter((q) => !seen.has(q.question.toLowerCase()))
    .slice(0, 3)
}

/* ----------------------------- 4. check ----------------------------- */

/** Pass 4: checks every built workflow's specs against each other (no AI: the specs are exact). */
export function checkDesigns(spec: AppSpec, onlyIds?: Set<string>): string[] {
  return spec.workflows.filter((w) => !onlyIds || onlyIds.has(w.id)).flatMap((w) => w.design?.checks ?? checkWorkflow(w))
}

/** Named figures the app's pages display (balances, test outcomes…), with the labels they appear under. */
export function figureLabelsOf(wf: SpecWorkflow): Map<string, string> {
  const figureLabels = new Map<string, string>()
  for (const pg of wf.pages)
    for (const sec of pg.sections ?? []) {
      if (sec.type === 'stats') sec.values.forEach((v) => v.source === 'figure' && v.figure && figureLabels.set(v.figure, v.label))
      if (sec.type === 'reconciliation') sec.lines.forEach((v) => v.source === 'figure' && v.figure && figureLabels.set(v.figure, `${sec.title}: ${v.label}`))
      if (sec.type === 'checklist') sec.entries.forEach((e) => e.figure && figureLabels.set(e.figure, `Checklist item "${e.label}" — reply "pass", "fail", "n/a" or a short note`))
    }
  for (const f of wf.design?.figureSpecs ?? wf.processes.flatMap((p) => p.spec?.produces?.figures ?? [])) if (!figureLabels.has(f.key)) figureLabels.set(f.key, f.label)
  for (const k of figureKeys(wf.pages.flatMap((p) => p.sections ?? []))) if (!figureLabels.has(k)) figureLabels.set(k, k)
  return figureLabels
}

/** Runs a workflow on the user's actual files with Claude in one request ("Quick run"), including its decisions. */
export async function analyzeFiles(
  ai: AIProvider,
  app: { appName: string; appInstructions: string },
  wf: SpecWorkflow,
  files: { name: string; text: string; note?: string }[],
): Promise<{ items: Item[]; summary?: string; decisions: DecisionResult[]; missing: string[]; figures: Record<string, string> }> {
  if (!ai.json) throw new Error('No AI connected')
  const d = wf.design
  const readable = files.filter((f) => f.text.trim())
  const budget = Math.floor(150_000 / Math.max(readable.length, 1))
  const expected = wf.inputs.map((i) => `"${i.name}": ${i.instructions || '(no description)'}`)
  const figureLabels = figureLabelsOf(wf)
  const prompt = `You are the processing engine of a business application. Carry out this workflow on the user's uploaded files, exactly as the blocks describe, and report the results.

Application: ${app.appName}
Overall instructions from the user (follow them): ${app.appInstructions || '(none)'}

Workflow "${wf.name}":
${workflowBrief(wf)}
${expected.length ? `\nDocuments this workflow expects:\n${expected.map((e) => `- ${e}`).join('\n')}` : ''}

${d ? resultShapeText(wf) : 'Choose sensible categories and include a few key fields in "cols".'}

Uploaded files:
${files
  .map((f) => (f.text.trim() ? `===== FILE: ${f.name} =====\n${f.text.slice(0, budget)}` : `===== FILE: ${f.name} ===== (could not be read: ${f.note ?? 'unknown format'})`))
  .join('\n\n')}

Rules:
- Work only from the file contents above. Perform every Process step carefully (recalculate totals, compare figures between files, match transactions, and so on).
- Every result must cite where it came from in "location" (file name and page, row or date) and use the real amounts, dates and references from the files.
- Include an item for each genuine issue. If something checks out, you may include a short low-severity confirmation. Never invent data that is not in the files.
- If an expected document is missing or unreadable, list it in "missing" and continue with what is available, as the overall instructions say; add one item explaining what could not be checked because of it.
- Evaluate each Decision block using its condition and your results, and choose one of its outgoing paths by its label.
${figureLabels.size ? `- Report these figures from the documents (numbers as plain amounts like "91515.23"; use "" if a figure can't be determined):\n${[...figureLabels].map(([k, l]) => `  ${k}: ${l}`).join('\n')}` : ''}

Reply with only one JSON object:
{"summary": string (one sentence), "missing": string[] (names of expected documents not provided), "decisions": [{"id": string (decision block id), "path": string (label of the chosen path), "reason": string (short)}], "figures": {string: string}, "items": [${ITEM_SHAPE}]}`
  const res = await ai.json<{ summary?: unknown; items?: unknown; decisions?: unknown; missing?: unknown; figures?: unknown }>(prompt)
  const figures: Record<string, string> = {}
  if (res?.figures && typeof res.figures === 'object') for (const [k, v] of Object.entries(res.figures as Record<string, unknown>)) if (v !== null && v !== undefined) figures[k] = String(v)
  const items = cleanItems(res?.items, d?.columns.map((c) => c.key) ?? ['amount', 'date', 'reference'])
  if (!items.length) throw new Error('Claude returned no results')
  const decisions = (Array.isArray(res?.decisions) ? res.decisions : [])
    .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
    .map((x) => ({ id: str(x.id), path: str(x.path), reason: str(x.reason) }))
    .filter((x) => x.id && x.path)
  return {
    summary: str(res?.summary) || undefined,
    missing: strList(res?.missing, 10),
    decisions,
    figures,
    items: items.map((it, n) => ({ ...it, id: `${wf.id}_f${n}`, status: 'open' as const })),
  }
}

/* ------------------------------ outputs ------------------------------ */

export interface OutputDoc {
  title: string
  sections: { heading: string; paragraphs: string[]; table?: { columns: string[]; rows: string[][] } }[]
}

/** Has Claude write an output (report, workpaper, export) following the Output block's own instructions. */
export async function generateOutputDoc(
  ai: AIProvider,
  app: { appName: string; appInstructions: string; templates?: ProjectTemplate[] },
  wf: SpecWorkflow,
  output: SpecBlock,
  items: Item[],
  summary: string | undefined,
  skills: SkillVersion[] = [],
  stepSkills: { block: string; skill: SkillVersion }[] = [],
  figures: Record<string, string> = {},
): Promise<OutputDoc> {
  if (!ai.json) throw new Error('No AI connected')
  const per = stepSkills.length ? Math.floor(20_000 / stepSkills.reduce((n, u) => n + 1 + u.skill.files.length, 0)) : 0
  const earlier = stepSkills.length
    ? `Skills the earlier steps followed. They are the user's own rulebooks: where they set targets, limits, terms or rules that bear on this document (for example a balance or quota the result should be checked against, or what each category means), use them.
${stepSkills.map(({ block, skill }) => `=== Step "${block}" follows "${skill.title}" v${skill.version} ===\n${skill.instructions.slice(0, per)}${skill.files.map((f) => `\n--- Reference: ${f.name} ---\n${f.text.slice(0, per)}`).join('')}`).join('\n\n')}

`
    : ''
  const tname = (output.fields.template ?? '').trim().toLowerCase()
  const template = tname ? app.templates?.find((t) => t.name.toLowerCase() === tname) ?? app.templates?.find((t) => t.name.toLowerCase().includes(tname) || tname.includes(t.name.toLowerCase().replace(/\.[^.]+$/, ''))) : undefined
  const words = wordsFor(wf)
  const routed = routedTo(wf, output.id, items)
  items = routed.items
  const anyOverride = items.some((i) => overrideOf(wf, i))
  const counts = decisionTally(wf, items)
  const figureLabels = figureLabelsOf(wf)
  const figs = Object.entries(figures).filter(([, v]) => v !== '')
  const prompt = `Write the output document "${output.name}" for this business application.

Application: ${app.appName}
Overall instructions: ${app.appInstructions || '(none)'}
Workflow "${wf.name}":
${workflowBrief(wf)}

Output block to produce: "${output.name}" (format: ${output.fields.format || 'PDF'})
Its instructions: ${output.instructions || '(none)'}${output.considerations ? `\nConsiderations: ${output.considerations}` : ''}${output.fields.notes ? `\nNotes: ${output.fields.notes}` : ''}

${routed.via ? `This output receives only the ${words.many} a reviewer marked ${routed.via.map((v) => `"${v}"`).join(' or ')} (the connection into it is labelled that way): ${items.length} of them.\n` : ''}${figs.length ? `Figures the run reported (use them where the output needs them):\n${figs.map(([k, v]) => `- ${figureLabels.get(k) ?? k}: ${v}`).join('\n')}\n` : ''}
${routed.via ? 'The results it receives' : 'Every result of the run'}${summary ? ` (${summary})` : ''}, each with the reviewer's decision and comment (${counts || 'none'}):
${JSON.stringify(items.map((i) => ({ title: i.title, detail: i.detail, category: i.category, severity: i.severity, location: i.location, decision: decisionText(wf, i), overrides: overrideOf(wf, i), comment: i.note || undefined, ...i.cols, foundIn: i.sources ? Object.fromEntries(Object.entries(i.sources).map(([k, v]) => [k, `${v.file}${v.page ? `, page ${v.page}` : ''}${v.cell ? `, cell ${v.cell}` : ''}: "${v.text}"`])) : undefined })), null, 1).slice(0, 60000)}
${anyOverride ? `\nWhere a result has "overrides", the reviewer decided against the step's own verdict (its category). The decision is the outcome: list the result with the others that got that decision, and don't present the step's verdict or its reasons as the outcome. Say it was overridden, with the reviewer's comment.\n` : ''}
Which results the document includes, and how it shows the decisions, is set by the output's instructions above: follow them exactly. Where they don't say, include every result with its decision and comment, and make the decisions clear.

${template ? `This output must reproduce the user's template "${template.name}" exactly. Its content:
${template.text.slice(0, 30000)}

Reproduce its structure: ${/\.xls/i.test(template.name) ? 'one section per worksheet tab, in the same order, with "heading" set to the exact tab name; inside each, the same row labels and column headings (as a table), filled in with values from the results; keep its legends, procedure lists and sign-off lines.' : 'the same headings in the same order, the same tables with the same column headings, filled in from the results; keep its procedure lists and sign-off lines.'} Leave a cell blank rather than inventing data.
` : ''}${earlier}${skillsPrompt(skills, 30000)}Follow the output's instructions${skills.length ? ' and skills' : ''} for structure and content. For Excel or CSV formats, put the main content in tables (each section becomes a worksheet). Use only the data above.
Reply with only one JSON object: {"title": string, "sections": [{"heading": string, "paragraphs": string[], "table"?: {"columns": string[], "rows": string[][]}}]}`
  const res = await ai.json<{ title?: unknown; sections?: unknown }>(prompt)
  const sections = (Array.isArray(res?.sections) ? res.sections : [])
    .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
    .map((x) => {
      const t = x.table as { columns?: unknown; rows?: unknown } | undefined
      const columns = t && Array.isArray(t.columns) ? t.columns.map(String) : undefined
      const rows = t && Array.isArray(t.rows) ? t.rows.filter(Array.isArray).map((r) => (r as unknown[]).map((c) => String(c ?? ''))) : undefined
      return { heading: str(x.heading), paragraphs: strList(x.paragraphs, 20), table: columns && rows ? { columns, rows } : undefined }
    })
  if (!sections.length) throw new Error('Claude returned an empty document')
  return { title: str(res?.title) || output.name, sections }
}

/* --------------------------- 4. sample data --------------------------- */

export interface SampleInput {
  name: string
  /** what the file is, in a few words */
  about: string
  kind: 'table' | 'document'
  table?: { sheets: { name: string; columns: string[]; rows: string[][] }[] }
  document?: { title: string; sections: { heading: string; lines: string[]; table?: { columns: string[]; rows: string[][] } }[] }
}

export interface SampleKit {
  files: SampleInput[]
  /** What a correct run should find (the issues Claude planted) */
  expected: { title: string; detail: string }[]
  createdAt: number
  /** Documents Claude planned but couldn't write */
  missing?: string[]
}

const cellRows = (v: unknown) => (Array.isArray(v) ? v.filter(Array.isArray).slice(0, 250).map((r) => (r as unknown[]).map((c) => String(c ?? ''))) : [])
const TABLE_KINDS = new Set(['table', 'spreadsheet', 'sheet', 'excel', 'xlsx', 'csv', 'workbook'])

/** Reads one file from Claude's reply, tolerating the usual variations in shape. */
function cleanSampleFile(f: Record<string, unknown>): SampleInput | null {
  const name = str(f.name).trim().replace(/[\\/:*?"<>|]+/g, '_').slice(0, 90)
  if (!name) return null
  const about = str(f.about)
  const t = (f.table ?? (Array.isArray(f.sheets) ? { sheets: f.sheets } : undefined)) as Record<string, unknown> | undefined
  const isTable = TABLE_KINDS.has(str(f.kind).toLowerCase()) || (!!t && !f.document) || /\.(xlsx|xls|csv)$/i.test(name)
  if (isTable && t) {
    // {sheets:[...]} or a single sheet given directly as {columns, rows}
    const rawSheets = Array.isArray(t.sheets) ? t.sheets : [t]
    const sheets = rawSheets
      .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
      .map((x, i) => ({ name: (str(x.name) || `Sheet${i + 1}`).slice(0, 31), columns: (Array.isArray(x.columns) ? x.columns.map((c) => String(c ?? '')) : []).slice(0, 30), rows: cellRows(x.rows) }))
      .filter((x) => x.columns.length)
    if (sheets.length) return { name, about, kind: 'table', table: { sheets } }
  }
  const d = (f.document ?? f) as Record<string, unknown>
  let sections = (Array.isArray(d.sections) ? d.sections : [])
    .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
    .map((x) => {
      const tt = x.table as { columns?: unknown; rows?: unknown } | undefined
      const columns = tt && Array.isArray(tt.columns) ? tt.columns.map((c) => String(c ?? '')).slice(0, 14) : []
      const lines = Array.isArray(x.lines) ? strList(x.lines, 120) : str(x.text) ? str(x.text).split('\n').filter((l) => l.trim()) : []
      return { heading: str(x.heading), lines, table: columns.length ? { columns, rows: cellRows(tt!.rows) } : undefined }
    })
    .filter((x) => x.heading || x.lines.length || x.table)
  if (!sections.length && (Array.isArray(d.lines) || str(d.text))) {
    sections = [{ heading: '', lines: Array.isArray(d.lines) ? strList(d.lines, 150) : str(d.text).split('\n').filter((l) => l.trim()), table: undefined }]
  }
  return sections.length ? { name, about, kind: 'document', document: { title: str(d.title) || name.replace(/\.[^.]+$/, ''), sections } } : null
}

interface PlannedFile {
  name: string
  kind: string
  forBlock: string
  about: string
  contents: string
}
interface KitPlan {
  workflows?: { id?: unknown; scenario?: unknown; files?: unknown; expected?: unknown }[]
}

const cleanExpected = (v: unknown) =>
  (Array.isArray(v) ? v : [])
    .filter((e): e is Record<string, unknown> => !!e && typeof e === 'object')
    .map((e) => ({ title: str(e.title), detail: str(e.detail) }))
    .filter((e) => e.title)
    .slice(0, 15)

/** Runs tasks a few at a time. */
async function pool<T>(items: T[], limit: number, fn: (x: T, i: number) => Promise<void>) {
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++
        await fn(items[i], i)
      }
    }),
  )
}

/**
 * Pass 4: Claude creates realistic sample input files for everything the workflow
 * needs uploaded, with issues planted for the Process steps to catch, and an answer key.
 *
 * Step 1 (deep): Claude reads the whole workflow and plans every distinct document
 * a user would upload, the shared facts that keep them consistent, and the planted
 * issues. Step 2: each planned file is written in its own request (so no file is
 * dropped to fit one reply), a few at a time. Step 3: any file that failed is retried once.
 */
export async function generateSampleInputs(
  ai: AIProvider,
  app: { appName: string; appInstructions: string; templates?: ProjectTemplate[] },
  spec: AppSpec,
  analysis?: FlowAnalysis,
  onlyIds?: Set<string>,
  onProgress?: (msg: string) => void,
  skills = '',
): Promise<AppSpec> {
  if (!ai.json) return spec
  const json = ai.json.bind(ai)
  const targets = spec.workflows.filter((w) => (!onlyIds || onlyIds.has(w.id)) && (w.inputs.length || w.pullConnectors.length || w.processes.length))
  if (!targets.length) return spec

  onProgress?.('Working out every document the flowchart needs…')
  const planPrompt = `You are preparing realistic test data for the application below so the user can run it end to end. First, plan the complete set of input files a real user would have to upload for each workflow to run fully. Do not write the files yet.

Application: ${app.appName}
Overall instructions: ${app.appInstructions || '(none)'}
${(app.templates ?? []).length ? `\nTemplates the user attached (they show the procedures and what evidence is needed):\n${(app.templates ?? []).map((t) => `----- ${t.name} -----\n${t.text.slice(0, 6000)}`).join('\n')}\n` : ''}
${targets
  .map(
    (w) => `=== Workflow id "${w.id}": "${w.name}" ===
${workflowBrief(w)}
${w.design ? `Results the app reports: ${w.design.itemNoun}s in categories ${w.design.categories.join(', ')}; columns ${w.design.columns.map((c) => c.label).join(', ')}` : ''}`,
  )
  .join('\n\n')}
${analysis ? `\nAnalysis of what each step does:\n${JSON.stringify({ workflows: analysis.workflows.filter((a) => targets.some((w) => w.id === a.id)) }, null, 1).slice(0, 20000)}\n` : ''}${skills ? `\n${skills}\nPlant issues against the skills' actual rules and limits (and include allowed exceptions the skills describe), so the answer key tests what the app really applies.\n` : ''}
How to find every required document:
- Read every Document block's name, instructions, example and notes. A single Document block often describes SEVERAL documents (for example "bank statements, bank confirmations and the general ledger", or "statements for each account"). Each distinct document is its own file.
- Also read the Process, Decision and Output blocks: any document they compare against, tie out to, check for, or say may be missing (for example "agree to the bank confirmation", "compare to the prior-year workpaper", "check the reconciliation is signed") must be provided too. Pull connectors' data is a file as well.
- When several of the same kind are implied (several bank accounts, several months, several vendors), create one file for each, enough to exercise the steps (usually 2 or 3).
- Never merge different documents into one file. Plan exactly as many files as the workflow really takes: one is right when it takes a single export or document; several when it compares or ties out documents. At most 10.

For each file give: "name" (a realistic file name with extension: .pdf for statements, letters, contracts, confirmations and reports; .xlsx or .csv for ledgers, listings, exports and workpapers), "kind" ("document" or "table"), "forBlock" (the Document block id it satisfies), "about" (a few words), and "contents": a precise brief for whoever writes the file: the figures other files depend on (balances, references, key transactions with dates and amounts), and which planted issue(s) appear in it, so every file agrees with the others. Don't fix totals for a file that nothing else ties to; let them follow from realistic rows, and never ask for an implausible row just to reach a number.

Also give for each workflow:
- "scenario": the shared facts every file must use: a made-up company, banks or counterparties, account numbers (masked), the period, people, and the key balances.
- 3 to 6 planted issues for the Process steps to catch (amounts that don't agree between files, missing or duplicate items, calculation errors, items over a threshold, stale or unsigned documents), with enough clean data that most things check out. If the app must cope with missing documents, still plan every document.
- "expected": the answer key, one entry per planted issue: a short title and a detail naming the exact amounts, dates and files.
All names must be clearly fictional.

Reply with only one JSON object:
{"workflows": [{"id": string, "scenario": string, "files": [{"name": string, "kind": "document"|"table", "forBlock": string, "about": string, "contents": string}], "expected": [{"title": string, "detail": string}]}]}`
  const plan = await json<KitPlan>(planPrompt, { depth: 'deep' })
  const planned = (Array.isArray(plan?.workflows) ? plan.workflows : []).filter((x) => !!x && typeof x === 'object')

  type Job = { wf: SpecWorkflow; scenario: string; files: PlannedFile[]; file: PlannedFile }
  const jobs: Job[] = []
  const perWf = new Map<string, { scenario: string; files: PlannedFile[]; expected: { title: string; detail: string }[] }>()
  targets.forEach((w, i) => {
    const raw = planned.find((x) => x.id === w.id) ?? (targets.length === 1 ? planned[0] : planned[i])
    if (!raw) return
    const files: PlannedFile[] = (Array.isArray(raw.files) ? raw.files : [])
      .filter((f): f is Record<string, unknown> => !!f && typeof f === 'object' && !!str((f as { name?: unknown }).name))
      .slice(0, 10)
      .map((f) => ({ name: str(f.name), kind: TABLE_KINDS.has(str(f.kind).toLowerCase()) || /\.(xlsx|xls|csv)$/i.test(str(f.name)) ? 'table' : 'document', forBlock: str(f.forBlock), about: str(f.about), contents: str(f.contents) }))
    if (!files.length) return
    const scenario = str(raw.scenario)
    perWf.set(w.id, { scenario, files, expected: cleanExpected(raw.expected) })
    for (const file of files) jobs.push({ wf: w, scenario, files, file })
  })
  if (!jobs.length) throw new Error('Claude’s sample-file plan came back empty')

  const writePrompt = (j: Job) => `Write one realistic sample input file for testing the application "${app.appName}" (workflow "${j.wf.name}"). It will be uploaded into the app and read exactly like a real document.

Shared facts every file in this set uses:
${j.scenario || '(see the brief)'}

The full set of files (so references and figures match between them):
${j.files.map((f) => `- ${f.name} (${f.kind}): ${f.about}`).join('\n')}

Write this file: ${j.file.name}
Kind: ${j.file.kind === 'table' ? 'a spreadsheet / data export' : 'a document (rendered as PDF)'}
Brief: ${j.file.contents || j.file.about}

Rules:
- Include every figure, item and planted issue in the brief exactly as stated; fill in the rest with realistic, internally consistent detail (running balances and totals must add up, dates fall in the period). Every row must be plausible for what it is; where the brief states a total for this file alone, a total that follows from realistic rows is better than an odd row added to match it.
- Make it look like the real thing: headers, account details, column headings, totals, signatures or notes where a real one would have them. Clearly fictional names only.
- At most 80 rows per sheet and about 80 lines per document.

Reply with only one JSON object:
${j.file.kind === 'table'
  ? `{"name": "${j.file.name}", "about": string, "kind": "table", "table": {"sheets": [{"name": string, "columns": string[], "rows": string[][]}]}}`
  : `{"name": "${j.file.name}", "about": string, "kind": "document", "document": {"title": string, "sections": [{"heading": string, "lines": string[], "table"?: {"columns": string[], "rows": string[][]}}]}}`}`

  const written = new Map<Job, SampleInput>()
  let done = 0
  const total = jobs.length
  onProgress?.(`Writing ${total} file${total === 1 ? '' : 's'}: ${jobs.map((j) => j.file.name).join(', ')}`)
  const attempt = async (j: Job) => {
    try {
      const raw = await json<Record<string, unknown>>(writePrompt(j))
      const file = raw && typeof raw === 'object' ? cleanSampleFile({ ...raw, name: str(raw.name) || j.file.name, kind: raw.kind ?? j.file.kind, about: str(raw.about) || j.file.about }) : null
      if (file) {
        written.set(j, file)
        done++
        onProgress?.(`Written ${done} of ${total} files (latest: ${file.name})`)
      }
    } catch {
      /* retried below */
    }
  }
  await pool(jobs, 3, attempt)
  const failed = jobs.filter((j) => !written.has(j))
  if (failed.length) {
    onProgress?.(`Retrying ${failed.map((j) => j.file.name).join(', ')}…`)
    await pool(failed, 3, attempt)
  }

  let made = 0
  const workflows = spec.workflows.map((w) => {
    const p = perWf.get(w.id)
    if (!p) return w
    const mine = jobs.filter((j) => j.wf === w)
    const files = mine.map((j) => written.get(j)).filter((f): f is SampleInput => !!f)
    if (!files.length) return w
    // keep names unique
    const seen = new Set<string>()
    for (const f of files) {
      let n = f.name
      for (let k = 2; seen.has(n.toLowerCase()); k++) n = f.name.replace(/(\.[^.]+)?$/, ` (${k})$1`)
      f.name = n
      seen.add(n.toLowerCase())
    }
    const missing = mine.filter((j) => !written.has(j)).map((j) => j.file.name)
    made++
    return { ...w, sampleKit: { files, expected: p.expected, createdAt: Date.now(), missing: missing.length ? missing : undefined } }
  })
  if (!made) throw new Error('Claude couldn’t write the sample files')
  return { ...spec, workflows }
}
