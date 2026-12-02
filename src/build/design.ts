import type { AIProvider } from '../ai/types'
import type { Project } from '../types'
import type { AppSpec, SpecWorkflow } from './spec'
import type { Item } from './sampleData'

/**
 * What Claude designs for one workflow: the shape of its results and realistic
 * sample data. The preview renders it with the same components for any subject.
 */
export interface WorkflowDesign {
  itemNoun: string
  accept: string
  sampleFiles: string[]
  categories: string[]
  columns: { key: string; label: string; align?: 'right' }[]
  items: DesignItem[]
  runSteps?: string[]
  summary?: string
}

export interface DesignItem {
  title: string
  detail: string
  category: string
  severity: 'high' | 'medium' | 'low'
  location: string
  cols?: Record<string, string>
}

const ITEM_SHAPE = `{"title": string, "detail": string (1-2 sentences, specific amounts/dates/references), "category": one of the categories, "severity": "high"|"medium"|"low", "location": string (file and page/row/section), "cols": {<column key>: string value, ...}}`

function workflowBrief(w: SpecWorkflow): string {
  return w.steps
    .map((s) => {
      const fields = Object.entries(s.fields)
        .filter(([, v]) => v)
        .map(([k, v]) => `${k}: ${v}`)
        .join('; ')
      return `- [${s.type}] ${s.name}: ${s.instructions || '(no instructions)'}${s.considerations ? ` Considerations: ${s.considerations}` : ''}${fields ? ` (${fields})` : ''}`
    })
    .join('\n')
}

export function designPrompt(project: Project, workflows: SpecWorkflow[]): string {
  return `You are designing a working business application from a flowchart a business user drew. For each workflow below, design what the application shows after it processes the user's files: the kind of results it produces, how they are categorised, the table columns, and realistic sample results.

Application: ${project.appName}
Overall instructions from the user: ${project.appInstructions || '(none)'}

${workflows
  .map(
    (w) => `Workflow id "${w.id}" — "${w.name}"
Steps in order:
${workflowBrief(w)}`,
  )
  .join('\n\n')}

Rules:
- Follow the user's instructions literally: the results must be exactly what the Process steps say to check, find, extract, compare or calculate, in the user's own field's terminology. Do not drift to a different task.
- Make the sample data realistic but clearly fictional (made-up company, bank and people names; plausible amounts, dates and references that agree with each other).
- 6 to 9 sample results per workflow, a mix of severities and categories, including a few that are fine or informational if the process implies it.
- 3 to 6 table columns with short labels; column keys are short camelCase. Put amounts in their own column with "align": "right".
- sampleFiles: 1 to 4 realistic file names the user would upload for this workflow.

Reply with only one JSON object:
{"workflows": [{"id": string (the workflow id given), "itemNoun": string (singular, e.g. "exception"), "accept": string (file types accepted, e.g. "PDF bank statements and CSV ledger exports"), "sampleFiles": string[], "categories": string[], "columns": [{"key": string, "label": string, "align"?: "right"}], "runSteps": string[] (3-5 short progress messages shown while processing), "summary": string (one sentence describing the results), "items": [${ITEM_SHAPE}]}]}`
}

function cleanDesign(raw: Partial<WorkflowDesign> | undefined): WorkflowDesign | undefined {
  if (!raw || !Array.isArray(raw.items) || !raw.items.length) return undefined
  const columns = (Array.isArray(raw.columns) ? raw.columns : [])
    .filter((c) => c && typeof c.key === 'string' && typeof c.label === 'string')
    .slice(0, 6)
    .map((c) => ({ key: c.key, label: c.label, align: c.align === 'right' ? ('right' as const) : undefined }))
  const categories = (Array.isArray(raw.categories) ? raw.categories : []).filter((c) => typeof c === 'string').slice(0, 8)
  return {
    itemNoun: typeof raw.itemNoun === 'string' && raw.itemNoun ? raw.itemNoun : 'result',
    accept: typeof raw.accept === 'string' && raw.accept ? raw.accept : 'common document formats',
    sampleFiles: (Array.isArray(raw.sampleFiles) ? raw.sampleFiles : []).filter((f) => typeof f === 'string').slice(0, 4),
    categories,
    columns: columns.length ? columns : [{ key: 'title', label: 'Result' }, { key: 'location', label: 'Source' }, { key: 'category', label: 'Type' }],
    items: cleanItems(raw.items, columns.map((c) => c.key)),
    runSteps: (Array.isArray(raw.runSteps) ? raw.runSteps : []).filter((s) => typeof s === 'string').slice(0, 5),
    summary: typeof raw.summary === 'string' ? raw.summary : undefined,
  }
}

function cleanItems(raw: unknown, colKeys: string[]): DesignItem[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((i): i is Record<string, unknown> => !!i && typeof i === 'object' && typeof (i as { title?: unknown }).title === 'string')
    .slice(0, 40)
    .map((i) => {
      const cols: Record<string, string> = {}
      const rc = (i.cols && typeof i.cols === 'object' ? i.cols : {}) as Record<string, unknown>
      for (const k of colKeys) if (rc[k] !== undefined && rc[k] !== null) cols[k] = String(rc[k])
      const sev = String(i.severity)
      return {
        title: String(i.title),
        detail: typeof i.detail === 'string' ? i.detail : '',
        category: typeof i.category === 'string' ? i.category : 'Result',
        severity: sev === 'high' || sev === 'low' ? sev : 'medium',
        location: typeof i.location === 'string' ? i.location : '',
        cols,
      }
    })
}

/**
 * Asks Claude to design the given workflows (all of them, or only `onlyIds` on an
 * incremental update) and returns the spec with designs attached.
 */
export async function designApp(ai: AIProvider, project: Project, spec: AppSpec, onlyIds?: Set<string>): Promise<AppSpec> {
  if (!ai.json) return spec
  const targets = spec.workflows.filter((w) => !onlyIds || onlyIds.has(w.id))
  if (!targets.length) return spec
  const res = await ai.json<{ workflows?: (Partial<WorkflowDesign> & { id?: string })[] }>(designPrompt(project, targets))
  const list = Array.isArray(res?.workflows) ? res.workflows : []
  const workflows = spec.workflows.map((w, i) => {
    if (onlyIds && !onlyIds.has(w.id)) return w
    const raw = list.find((d) => d?.id === w.id) ?? (list.length === targets.length ? list[targets.indexOf(w)] : undefined) ?? (targets.length === 1 ? list[0] : undefined)
    void i
    const design = cleanDesign(raw)
    return design ? { ...w, design } : w
  })
  const designed = workflows.filter((w) => w.design).length
  if (!designed) throw new Error('Claude’s design came back empty.')
  return { ...spec, workflows, aiBuilt: true }
}

/** Runs a workflow on the user's actual files with Claude. */
export async function analyzeFiles(
  ai: AIProvider,
  project: Project | { appName: string; appInstructions: string },
  wf: SpecWorkflow,
  files: { name: string; text: string; note?: string }[],
): Promise<{ items: Item[]; summary?: string }> {
  if (!ai.json) throw new Error('No AI connected.')
  const d = wf.design
  const readable = files.filter((f) => f.text.trim())
  const budget = Math.floor(150_000 / Math.max(readable.length, 1))
  const prompt = `You are the processing engine of a business application. Carry out this workflow on the user's uploaded files and report the results.

Application: ${project.appName}
Overall instructions: ${project.appInstructions || '(none)'}

Workflow "${wf.name}" steps:
${workflowBrief(wf)}

${d ? `Report results using these categories: ${d.categories.join(', ') || '(choose sensible ones)'}
Table columns (keys for "cols"): ${d.columns.map((c) => `${c.key} = ${c.label}`).join(', ')}` : 'Choose sensible categories and include a few key fields in "cols".'}

Uploaded files:
${files
  .map((f) => (f.text.trim() ? `===== FILE: ${f.name} =====\n${f.text.slice(0, budget)}` : `===== FILE: ${f.name} ===== (not readable: ${f.note ?? 'unknown format'})`))
  .join('\n\n')}

Rules:
- Work only from the file contents above. Do the checks the Process steps describe, carefully (recalculate totals, compare figures between files, match transactions, etc.).
- Every result must cite where it came from in "location" (file name and page, row or date). Use the real amounts, dates and references from the files.
- Include an item for each genuine issue found; if something checks out, you may include a short low-severity confirmation. Never invent data that is not in the files.
- If the files don't contain what the workflow needs, return a single high-severity item explaining what is missing.

Reply with only one JSON object: {"summary": string (one sentence), "items": [${ITEM_SHAPE}]}`
  const res = await ai.json<{ summary?: string; items?: unknown }>(prompt)
  const items = cleanItems(res?.items, d?.columns.map((c) => c.key) ?? ['amount', 'date', 'reference'])
  if (!items.length) throw new Error('Claude returned no results.')
  return {
    summary: typeof res?.summary === 'string' ? res.summary : undefined,
    items: items.map((it, n) => ({ ...it, id: `${wf.id}_f${n}`, status: 'open' as const })),
  }
}
