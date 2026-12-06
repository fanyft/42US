/**
 * The section library Claude composes pages from. Every section is a tested,
 * interactive component in the preview; Claude only chooses which ones a page
 * has, how they're configured and how they're arranged.
 */

export type SectionWidth = 'full' | 'half' | 'third' | 'twoThirds'

/** A value shown in a section: computed from the results, or a named figure Claude fills in on each run. */
export interface ValueRef {
  label: string
  /** count | open | approved | dismissed | files: counts. sum: total of a numeric column. figure: a named value Claude reports. */
  source: 'count' | 'open' | 'approved' | 'dismissed' | 'files' | 'sum' | 'figure'
  column?: string
  category?: string
  figure?: string
  /** plus/minus for reconciliation lines; total = a computed line */
  sign?: 'add' | 'less' | 'total'
  /** How a figure is shown: money (2 decimals), number (a count), percent, or text as reported */
  format?: 'money' | 'number' | 'percent' | 'text'
}

export type Section =
  | { type: 'upload'; title?: string; width?: SectionWidth }
  | { type: 'stats'; title?: string; values: ValueRef[]; width?: SectionWidth }
  | { type: 'reconciliation'; title: string; lines: ValueRef[]; expectZero?: boolean; width?: SectionWidth }
  | { type: 'findings'; title?: string; categories?: string[]; width?: SectionWidth }
  | { type: 'table'; title?: string; columns?: string[]; categories?: string[]; groupBy?: 'category' | 'severity' | 'status' | string; width?: SectionWidth }
  | { type: 'records'; title?: string; fields?: string[]; width?: SectionWidth }
  | { type: 'comparison'; title?: string; leftLabel: string; rightLabel: string; leftColumn: string; rightColumn: string; width?: SectionWidth }
  | { type: 'document'; title?: string; width?: SectionWidth }
  | { type: 'chart'; title: string; groupBy: 'category' | 'severity' | 'status'; measure?: { column: string }; width?: SectionWidth }
  | { type: 'checklist'; title: string; entries: { label: string; figure?: string }[]; width?: SectionWidth }
  | { type: 'decision'; title?: string; width?: SectionWidth }
  | { type: 'missing'; title?: string; width?: SectionWidth }
  | { type: 'outputs'; title?: string; width?: SectionWidth }
  | { type: 'signoff'; title?: string; roles: string[]; width?: SectionWidth }
  | { type: 'text'; title?: string; body: string; width?: SectionWidth }

export type SectionType = Section['type']

export const SECTION_CATALOG = `Section types (each item is a JSON object with "type" plus its fields; every section may also have "title" and "width": "full" | "twoThirds" | "half" | "third" — sections flow left to right in a 12-column grid and wrap):
- {"type":"upload"} — file drop zone, list of expected documents, and the Run button. Exactly one page in the workflow must contain it.
- {"type":"stats","values":[ValueRef]} — 2 to 4 headline figures. "sum" counts each source record once even when it produced several results.
- {"type":"reconciliation","title":string,"lines":[ValueRef with "sign":"add"|"less"|"total"],"expectZero"?:boolean} — a running calculation such as balance per bank, plus/minus reconciling items, adjusted balance, balance per books, difference. Lines without sign set a starting balance; "add"/"less" adjust the running total; "total" lines show the running total. Example: Balance per bank (figure) → Add: deposits in transit (sum of a column for that category, sign add) → Less: outstanding checks (sign less) → Adjusted bank balance (total) → Less: balance per books (figure, sign less) → Difference (total, with "expectZero": true).
- {"type":"findings","categories"?:string[]} — result cards (title, category, why it was flagged, reviewer note) with the two decision actions and a note; filters by category.
- {"type":"table","columns"?:string[] (column keys),"categories"?:string[],"groupBy"?:"category"|"severity"|"status"|<column key>} — results table; each row shows its category and why it was flagged under the first column, the two decision actions and a note (a note never decides). "groupBy" groups rows under headings with a count and subtotal (e.g. by rule).
- {"type":"records","fields"?:string[] (column keys)} — one editable form per result (for extracted data the user corrects and approves).
- {"type":"comparison","leftLabel":string,"rightLabel":string,"leftColumn":string,"rightColumn":string} — side-by-side view of two column values per result (e.g. contract A vs contract B clause, per bank vs per GL).
- {"type":"document"} — the source document beside the results: clicking a value read from a document (a field with "traced") shows the page it was found on with the value highlighted. Put it next to a table or records (e.g. table "twoThirds" + document "third"); without it, the document opens in a panel on the right when a value is clicked.
- {"type":"chart","title":string,"groupBy":"category"|"severity"|"status","measure"?:{"column":string}} — horizontal bar chart of result counts (or the sum of a numeric column) per group.
- {"type":"checklist","title":string,"entries":[{"label":string,"figure"?:string}]} — procedures/assertions; each entry's status comes from a figure Claude reports on each run ("pass", "fail", "n/a" or a short note).
- {"type":"decision"} — the outcome of the workflow's Decision blocks and why.
- {"type":"missing"} — expected documents that were not provided and what could not be checked.
- {"type":"outputs"} — generate and download the workflow's Output blocks; send through push connectors.
- {"type":"signoff","roles":string[]} — preparer / reviewer sign-off with name and date.
- {"type":"text","body":string} — your own explanatory content (plain text; **bold**, "- " bullet lines; {{figure:key}} inserts a figure, {{count}} {{open}} {{approved}} insert counts). Display only.
ValueRef = {"label":string,"source":"count"|"open"|"approved"|"dismissed" (rejected)|"files"|"sum"|"figure","column"?:string (for sum),"category"?:string (limit to one category),"figure"?:string (camelCase key, for source figure),"sign"?:"add"|"less"|"total","format"?:"money"|"number"|"percent"|"text" (how a figure is shown; "number" for counts such as claims checked)}
Use "figure" for any number that comes from the documents rather than from the list of results (e.g. bankBalance, glBalance); Claude reports every figure on each run.`

const WIDTHS: SectionWidth[] = ['full', 'half', 'third', 'twoThirds']
const str = (v: unknown) => (typeof v === 'string' ? v : undefined)
const strs = (v: unknown, max = 12) => (Array.isArray(v) ? (v.filter((x) => typeof x === 'string') as string[]).slice(0, max) : undefined)

function valueRef(v: unknown): ValueRef | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  const sources = ['count', 'open', 'approved', 'dismissed', 'files', 'sum', 'figure']
  const source = sources.includes(String(o.source)) ? (o.source as ValueRef['source']) : o.figure ? 'figure' : null
  if (!source || !str(o.label)) return null
  const sign = ['add', 'less', 'total'].includes(String(o.sign)) ? (o.sign as ValueRef['sign']) : undefined
  const format = ['money', 'number', 'percent', 'text'].includes(String(o.format)) ? (o.format as ValueRef['format']) : undefined
  return { label: str(o.label)!, source, column: str(o.column), category: str(o.category), figure: str(o.figure), sign, format }
}

/** Validates one section from Claude; returns null for anything malformed or unknown. */
export function cleanSection(v: unknown): Section | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  const width = WIDTHS.includes(o.width as SectionWidth) ? (o.width as SectionWidth) : undefined
  const title = str(o.title)
  switch (o.type) {
    case 'upload':
    case 'findings':
    case 'document':
    case 'decision':
    case 'missing':
    case 'outputs':
      return { type: o.type, title, width, ...(o.type === 'findings' ? { categories: strs(o.categories) } : {}) } as Section
    case 'stats': {
      const values = (Array.isArray(o.values) ? o.values : []).map(valueRef).filter((x): x is ValueRef => !!x).slice(0, 6)
      return values.length ? { type: 'stats', title, values, width } : null
    }
    case 'reconciliation': {
      const lines = (Array.isArray(o.lines) ? o.lines : []).map(valueRef).filter((x): x is ValueRef => !!x).slice(0, 14)
      return lines.length ? { type: 'reconciliation', title: title ?? 'Reconciliation', lines, expectZero: o.expectZero === true, width } : null
    }
    case 'table':
      return { type: 'table', title, columns: strs(o.columns), categories: strs(o.categories), groupBy: str(o.groupBy) || undefined, width }
    case 'records':
      return { type: 'records', title, fields: strs(o.fields), width }
    case 'comparison':
      return str(o.leftColumn) && str(o.rightColumn)
        ? { type: 'comparison', title, leftLabel: str(o.leftLabel) ?? 'Left', rightLabel: str(o.rightLabel) ?? 'Right', leftColumn: str(o.leftColumn)!, rightColumn: str(o.rightColumn)!, width }
        : null
    case 'chart': {
      const groupBy = ['category', 'severity', 'status'].includes(String(o.groupBy)) ? (o.groupBy as 'category') : 'category'
      const m = o.measure as { column?: unknown } | undefined
      return { type: 'chart', title: title ?? 'Results', groupBy, measure: m && str(m.column) ? { column: str(m.column)! } : undefined, width }
    }
    case 'checklist': {
      const entries = (Array.isArray(o.entries) ? o.entries : [])
        .filter((e): e is Record<string, unknown> => !!e && typeof e === 'object' && !!str((e as { label?: unknown }).label))
        .map((e) => ({ label: str(e.label)!, figure: str(e.figure) }))
        .slice(0, 20)
      return entries.length ? { type: 'checklist', title: title ?? 'Checklist', entries, width } : null
    }
    case 'signoff':
      return { type: 'signoff', title, roles: strs(o.roles, 4)?.length ? strs(o.roles, 4)! : ['Prepared by', 'Reviewed by'], width }
    case 'text':
      return str(o.body) ? { type: 'text', title, body: str(o.body)!.slice(0, 4000), width } : null
    default:
      return null
  }
}

/** Every named figure the sections of a workflow display (Claude reports these on each run). */
export function figureKeys(sections: Section[]): string[] {
  const keys = new Set<string>()
  for (const s of sections) {
    if (s.type === 'reconciliation') s.lines.forEach((v) => v.source === 'figure' && v.figure && keys.add(v.figure))
    if (s.type === 'stats') s.values.forEach((v) => v.source === 'figure' && v.figure && keys.add(v.figure))
    if (s.type === 'checklist') s.entries.forEach((e) => e.figure && keys.add(e.figure))
    if (s.type === 'text') for (const m of s.body.matchAll(/\{\{figure:([\w.-]+)\}\}/g)) keys.add(m[1])
  }
  return [...keys]
}
