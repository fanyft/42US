import type { AIProvider } from '../ai/types'
import type { Project } from '../types'
import type { AppSpec, PageKind, SpecBlock, SpecWorkflow } from './spec'
import type { Item } from './sampleData'

/**
 * What Claude designs for one workflow: how it understood the workflow, what the
 * pages show, the shape of its results and realistic sample data. The preview
 * renders it with the same components for any subject.
 */
export interface WorkflowDesign {
  understanding: string[]
  questions: string[]
  itemNoun: string
  accept: string
  sampleFiles: string[]
  categories: string[]
  columns: { key: string; label: string; align?: 'right' }[]
  items: DesignItem[]
  pages: PageDesign[]
  summary?: string
}

export interface PageDesign {
  id: string
  kind: PageKind
  intro: string
  metrics: { label: string; value: string }[]
}

export interface DesignItem {
  title: string
  detail: string
  category: string
  severity: 'high' | 'medium' | 'low'
  location: string
  cols?: Record<string, string>
}

export interface DecisionResult {
  id: string
  path: string
  reason: string
}

const PAGE_KINDS: PageKind[] = ['upload', 'review', 'dashboard', 'table', 'generic']

const ITEM_SHAPE = `{"title": string, "detail": string (1-2 sentences, specific amounts/dates/references), "category": one of the categories, "severity": "high"|"medium"|"low", "location": string (file and page/row/section), "cols": {<column key>: string value, ...}}`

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
      return `- [${s.type}] id=${s.id} "${s.name}": ${s.instructions || '(no instructions)'}${s.considerations ? ` | Considerations: ${s.considerations}` : ''}${f ? ` | ${f}` : ''}`
    })
    .join('\n')
  const links = w.links
    .map((l) => `- "${byId.get(l.source)?.name ?? l.source}" → "${byId.get(l.target)?.name ?? l.target}"${l.label ? ` [${l.label}]` : ''}`)
    .join('\n')
  return `Blocks (in flow order):\n${blocks}\nConnections:\n${links || '- (none)'}`
}

export function designPrompt(project: Project, workflows: SpecWorkflow[], chatNotes: string[]): string {
  return `You are the developer building a working business application from a flowchart a business user drew. Read the whole flowchart carefully, then design each workflow below.

Application: ${project.appName}
Overall instructions from the user: ${project.appInstructions || '(none)'}
${chatNotes.length ? `\nThings the user said while designing (most recent last):\n${chatNotes.map((m) => `- ${m}`).join('\n')}\n` : ''}
${workflows
  .map(
    (w) => `=== Workflow id "${w.id}": "${w.name}" ===
${workflowBrief(w)}
Pages in this workflow (id → name): ${w.pages.map((p) => `${p.id} → "${p.name}"${p.synthesized ? ' (upload page added automatically)' : ''}`).join(', ')}`,
  )
  .join('\n\n')}

Design each workflow so the application does exactly what the blocks say:
- "understanding": 3 to 6 short bullet sentences in plain language explaining how you understood the workflow: what comes in, what each Process step will check or produce (in the user's terms), how each Decision is evaluated and where each path goes, and what each Output contains. Mention how you'll honour the overall instructions.
- "questions": 0 to 3 short questions about anything genuinely unclear or contradictory in the flowchart (empty if it is clear).
- Results ("items") must be exactly what the Process steps say to check, find, extract, compare or calculate, in the user's field's terminology. Do not drift to a different task.
- "pages": one entry per page id listed above. "kind" is how the page should work: "upload" (add files), "review" (document next to a list of results to approve/dismiss/edit), "dashboard" (summary figures plus a chart and table), "table" (a list/register of results), "generic" (other). "intro" is one or two sentences shown at the top of the page, written for the end user. "metrics": 0 to 4 headline figures for that page based on the sample results.
- Sample data must be realistic but clearly fictional, internally consistent (amounts, dates, references agree).
- 6 to 9 sample results per workflow with a mix of severities and categories.
- 3 to 6 table columns; short camelCase keys; amounts in their own column with "align": "right".
- "sampleFiles": 1 to 4 realistic file names the user would upload.

Reply with only one JSON object:
{"workflows": [{"id": string, "understanding": string[], "questions": string[], "itemNoun": string (singular), "accept": string (file types accepted), "sampleFiles": string[], "categories": string[], "columns": [{"key": string, "label": string, "align"?: "right"}], "summary": string, "pages": [{"id": string, "kind": "upload"|"review"|"dashboard"|"table"|"generic", "intro": string, "metrics": [{"label": string, "value": string}]}], "items": [${ITEM_SHAPE}]}]}`
}

const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d)
const strList = (v: unknown, max: number) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()).slice(0, max) : []) as string[]

function cleanDesign(raw: Record<string, unknown> | undefined, w: SpecWorkflow): WorkflowDesign | undefined {
  if (!raw || !Array.isArray(raw.items) || !raw.items.length) return undefined
  const columns = (Array.isArray(raw.columns) ? raw.columns : [])
    .filter((c): c is { key: string; label: string; align?: string } => !!c && typeof c.key === 'string' && typeof c.label === 'string')
    .slice(0, 6)
    .map((c) => ({ key: c.key, label: c.label, align: c.align === 'right' ? ('right' as const) : undefined }))
  const pageIds = new Set(w.pages.map((p) => p.id))
  const pages: PageDesign[] = (Array.isArray(raw.pages) ? raw.pages : [])
    .filter((p): p is Record<string, unknown> => !!p && typeof p === 'object' && pageIds.has(str((p as { id?: unknown }).id)))
    .map((p) => ({
      id: str(p.id),
      kind: PAGE_KINDS.includes(p.kind as PageKind) ? (p.kind as PageKind) : 'generic',
      intro: str(p.intro),
      metrics: (Array.isArray(p.metrics) ? p.metrics : [])
        .filter((m): m is { label: unknown; value: unknown } => !!m && typeof m === 'object')
        .map((m) => ({ label: String(m.label ?? ''), value: String(m.value ?? '') }))
        .filter((m) => m.label)
        .slice(0, 4),
    }))
  return {
    understanding: strList(raw.understanding, 8),
    questions: strList(raw.questions, 3),
    itemNoun: str(raw.itemNoun) || 'result',
    accept: str(raw.accept) || 'common document formats',
    sampleFiles: strList(raw.sampleFiles, 4),
    categories: strList(raw.categories, 8),
    columns: columns.length ? columns : [{ key: 'title', label: 'Result' }, { key: 'location', label: 'Source' }, { key: 'category', label: 'Type' }],
    items: cleanItems(raw.items, columns.map((c) => c.key)),
    pages,
    summary: str(raw.summary) || undefined,
  }
}

function cleanItems(raw: unknown, colKeys: string[]): DesignItem[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((i): i is Record<string, unknown> => !!i && typeof i === 'object' && typeof (i as { title?: unknown }).title === 'string')
    .slice(0, 60)
    .map((i) => {
      const cols: Record<string, string> = {}
      const rc = (i.cols && typeof i.cols === 'object' ? i.cols : {}) as Record<string, unknown>
      for (const k of colKeys) if (rc[k] !== undefined && rc[k] !== null) cols[k] = String(rc[k])
      const sev = String(i.severity)
      return {
        title: String(i.title),
        detail: str(i.detail),
        category: str(i.category) || 'Result',
        severity: sev === 'high' || sev === 'low' ? sev : 'medium',
        location: str(i.location),
        cols,
      }
    })
}

/** Applies Claude's page decisions (layout kind and intro) to the spec's pages. */
function applyPages(w: SpecWorkflow, d: WorkflowDesign): SpecWorkflow {
  return {
    ...w,
    design: d,
    pages: w.pages.map((p) => {
      const pd = d.pages.find((x) => x.id === p.id)
      if (!pd) return p
      // keep the upload page an upload page so the workflow can always start
      const kind = p.kind === 'upload' && p.synthesized ? 'upload' : pd.kind
      return { ...p, kind, intro: pd.intro || undefined }
    }),
  }
}

/**
 * Asks Claude to design the given workflows (all of them, or only `onlyIds` on an
 * incremental update) and returns the spec with designs attached.
 */
export async function designApp(ai: AIProvider, project: Project, spec: AppSpec, chatNotes: string[], onlyIds?: Set<string>): Promise<AppSpec> {
  if (!ai.json) return spec
  const targets = spec.workflows.filter((w) => !onlyIds || onlyIds.has(w.id))
  if (!targets.length) return spec
  const res = await ai.json<{ workflows?: Record<string, unknown>[] }>(designPrompt(project, targets, chatNotes))
  const list = Array.isArray(res?.workflows) ? res.workflows : []
  let designed = 0
  const workflows = spec.workflows.map((w) => {
    if (onlyIds && !onlyIds.has(w.id)) return w
    const raw = list.find((d) => d?.id === w.id) ?? (targets.length === 1 ? list[0] : list[targets.indexOf(w)])
    const design = cleanDesign(raw, w)
    if (!design) return w
    designed++
    return applyPages(w, design)
  })
  if (!designed) throw new Error('Claude’s design came back empty')
  return { ...spec, workflows, aiBuilt: true }
}

/** Runs a workflow on the user's actual files with Claude, including its decisions. */
export async function analyzeFiles(
  ai: AIProvider,
  app: { appName: string; appInstructions: string },
  wf: SpecWorkflow,
  files: { name: string; text: string; note?: string }[],
): Promise<{ items: Item[]; summary?: string; decisions: DecisionResult[]; missing: string[] }> {
  if (!ai.json) throw new Error('No AI connected')
  const d = wf.design
  const readable = files.filter((f) => f.text.trim())
  const budget = Math.floor(150_000 / Math.max(readable.length, 1))
  const expected = wf.inputs.map((i) => `"${i.name}": ${i.instructions || '(no description)'}`)
  const prompt = `You are the processing engine of a business application. Carry out this workflow on the user's uploaded files, exactly as the blocks describe, and report the results.

Application: ${app.appName}
Overall instructions from the user (follow them): ${app.appInstructions || '(none)'}

Workflow "${wf.name}":
${workflowBrief(wf)}
${expected.length ? `\nDocuments this workflow expects:\n${expected.map((e) => `- ${e}`).join('\n')}` : ''}

${d ? `Report results using these categories: ${d.categories.join(', ') || '(choose sensible ones)'}
Table columns (keys for "cols"): ${d.columns.map((c) => `${c.key} = ${c.label}`).join(', ')}` : 'Choose sensible categories and include a few key fields in "cols".'}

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

Reply with only one JSON object:
{"summary": string (one sentence), "missing": string[] (names of expected documents not provided), "decisions": [{"id": string (decision block id), "path": string (label of the chosen path), "reason": string (short)}], "items": [${ITEM_SHAPE}]}`
  const res = await ai.json<{ summary?: unknown; items?: unknown; decisions?: unknown; missing?: unknown }>(prompt)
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
  app: { appName: string; appInstructions: string },
  wf: SpecWorkflow,
  output: SpecBlock,
  items: Item[],
  summary: string | undefined,
): Promise<OutputDoc> {
  if (!ai.json) throw new Error('No AI connected')
  const approved = items.filter((i) => i.status === 'approved')
  const pool = approved.length ? approved : items.filter((i) => i.status !== 'dismissed')
  const prompt = `Write the output document "${output.name}" for this business application.

Application: ${app.appName}
Overall instructions: ${app.appInstructions || '(none)'}
Workflow "${wf.name}":
${workflowBrief(wf)}

Output block to produce: "${output.name}" (format: ${output.fields.format || 'PDF'})
Its instructions: ${output.instructions || '(none)'}${output.considerations ? `\nConsiderations: ${output.considerations}` : ''}${output.fields.notes ? `\nNotes: ${output.fields.notes}` : ''}

Results of the run${summary ? ` (${summary})` : ''}, with the reviewer's decisions (${approved.length ? 'only approved results are listed' : 'nothing was approved yet; dismissed results are excluded'}):
${JSON.stringify(pool.map((i) => ({ title: i.title, detail: i.detail, category: i.category, severity: i.severity, location: i.location, status: i.status, note: i.note, ...i.cols })), null, 1).slice(0, 60000)}

Follow the output's instructions for structure and content. For Excel or CSV formats, put the main content in tables (each table becomes a sheet section). Use only the data above.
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
