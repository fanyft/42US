import type { Cell, Field, FieldType, FileRef, Row, Shape, Source, Value } from '../model'
import { cellText, tableMarkdown, textOf, toNumber } from '../lib/files'
import { clip, slug } from '../lib/util'

export type Env = Record<string, Value>

const label = (key: string) => key.replace(/^_+/, '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())

/** A value as plain data for code: tables as row objects, files with their text */
export async function toPlain(v: Value): Promise<unknown> {
  switch (v.kind) {
    case 'table':
      return v.rows.map((r) => { const o: Record<string, unknown> = {}; for (const [k, x] of Object.entries(r)) if (k !== '_sources') o[k] = x; return o })
    case 'record':
      return { ...v.values }
    case 'files':
      return Promise.all(v.files.map(async (f) => ({ id: f.id, name: f.name, type: f.type, text: await textOf(f) })))
    case 'doc':
      return { title: v.title, markdown: v.markdown }
  }
}

export async function plainInputs(env: Env, reads: string[]): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {}
  for (const r of reads) if (env[r]) out[r] = await toPlain(env[r])
  return out
}

function inferType(values: unknown[]): FieldType {
  const vs = values.filter((v) => v !== null && v !== undefined && v !== '')
  if (!vs.length) return 'text'
  if (vs.every((v) => typeof v === 'boolean')) return 'boolean'
  if (vs.every((v) => typeof v === 'number')) return 'number'
  if (vs.every((v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v))) return 'date'
  return 'text'
}

function toCell(v: unknown, type?: FieldType): Cell | string[] {
  if (v === undefined || v === null) return null
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'object' ? JSON.stringify(x) : String(x)))
  if (typeof v === 'object') return JSON.stringify(v)
  if ((type === 'number' || type === 'money' || type === 'percent') && typeof v === 'string') return toNumber(v) ?? v
  if (type === 'boolean' && typeof v === 'string') return /^(true|yes|y|1)$/i.test(v) ? true : /^(false|no|n|0)$/i.test(v) ? false : v
  return v as Cell
}

/** Columns: those the spec names, then any others the rows have */
function columnsFor(rows: Record<string, unknown>[], declared: Field[] = []): Field[] {
  const cols = [...declared]
  const known = new Set(cols.map((c) => c.key))
  for (const r of rows.slice(0, 200)) for (const k of Object.keys(r)) {
    if (k === '_id' || k === '_sources' || known.has(k)) continue
    known.add(k)
    cols.push({ key: k, label: label(k), type: inferType(rows.map((x) => x[k])) })
  }
  return cols
}

function cleanSources(s: unknown): Record<string, Source> | undefined {
  if (!s || typeof s !== 'object') return undefined
  const out: Record<string, Source> = {}
  for (const [k, v] of Object.entries(s as Record<string, unknown>)) {
    const o = v as Partial<Source> | null
    if (!o || typeof o !== 'object' || typeof o.file !== 'string' || o.text === undefined || o.text === null) continue
    out[k] = { file: o.file, text: String(o.text), ...(Number(o.page) > 0 ? { page: Number(o.page) } : {}), ...(typeof o.cell === 'string' ? { cell: o.cell } : {}), ...(o.near ? { near: String(o.near) } : {}) }
  }
  return Object.keys(out).length ? out : undefined
}

/** Shapes what code or Claude returned into the block's output */
export function toValue(raw: unknown, shape: Shape, env: Env): Value {
  const kind = shape.kind
  if (kind === 'table') {
    let rows: Record<string, unknown>[] = []
    let declared = shape.fields ?? []
    if (Array.isArray(raw)) rows = raw as Record<string, unknown>[]
    else if (raw && typeof raw === 'object' && Array.isArray((raw as { rows?: unknown }).rows)) {
      rows = (raw as { rows: Record<string, unknown>[] }).rows
      const cs = (raw as { columns?: unknown }).columns
      if (Array.isArray(cs) && cs.length && typeof cs[0] === 'object') declared = (cs as Field[]).map((c) => ({ key: String(c.key), label: String(c.label ?? label(String(c.key))), type: (c.type ?? 'text') as FieldType, ...(c.traced ? { traced: true } : {}) }))
    } else throw new Error('expected a list of rows')
    rows = rows.filter((r) => r && typeof r === 'object' && !Array.isArray(r))
    // Rows that came from an input table keep where their values were found
    const known = new Map<string, Row>()
    for (const v of Object.values(env)) if (v.kind === 'table') for (const r of v.rows) known.set(r._id, r)
    const columns = columnsFor(rows, declared)
    const out: Row[] = rows.map((r, i) => {
      const row: Row = { _id: typeof r._id === 'string' && r._id ? r._id : `r${i + 1}` }
      for (const c of columns) row[c.key] = toCell(r[c.key], c.type)
      const src = { ...((known.get(row._id)?._sources as Record<string, Source> | undefined) ?? {}), ...(cleanSources(r._sources) ?? {}) }
      if (Object.keys(src).length) row._sources = src
      return row
    })
    const ids = new Set<string>()
    for (const [i, r] of out.entries()) { if (ids.has(r._id)) r._id = `${r._id}_${i + 1}`; ids.add(r._id) }
    return { kind: 'table', columns, rows: out }
  }
  if (kind === 'record') {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('expected an object')
    const o = raw as Record<string, unknown>
    const values = (o.values && typeof o.values === 'object' && !Array.isArray(o.values) ? o.values : o) as Record<string, unknown>
    const fields = columnsFor([values], shape.fields)
    const out: Record<string, Cell | string[]> = {}
    for (const f of fields) out[f.key] = toCell(values[f.key], f.type)
    return { kind: 'record', fields, values: out, sources: cleanSources(o._sources ?? o.sources) }
  }
  if (kind === 'files') {
    const all: FileRef[] = Object.values(env).flatMap((v) => (v.kind === 'files' ? v.files : v.kind === 'record' ? v.attachments ?? [] : []))
    const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' && Array.isArray((raw as { files?: unknown }).files) ? (raw as { files: unknown[] }).files : [raw]
    const files: FileRef[] = []
    for (const x of list) {
      const id = typeof x === 'string' ? x : (x as { id?: string; name?: string })?.id
      const name = typeof x === 'string' ? x : (x as { name?: string })?.name
      const f = all.find((f) => f.id === id) ?? all.find((f) => f.name === name)
      if (f && !files.includes(f)) files.push(f)
    }
    return { kind: 'files', files }
  }
  if (typeof raw === 'string') return { kind: 'doc', title: '', markdown: raw }
  const o = (raw ?? {}) as { title?: unknown; markdown?: unknown; text?: unknown }
  return { kind: 'doc', title: String(o.title ?? ''), markdown: String(o.markdown ?? o.text ?? '') }
}

/** A value as text for Claude to read */
export async function describeValue(name: string, v: Value, budget = 60000): Promise<string> {
  switch (v.kind) {
    case 'table': {
      const types = v.columns.map((c) => `${c.key} (${c.label}, ${c.type})`).join('; ')
      const rows = v.rows.map((r) => { const o: Record<string, unknown> = { _id: r._id }; for (const c of v.columns) o[c.key] = r[c.key]; return JSON.stringify(o) })
      let body = ''
      let n = 0
      for (const line of rows) { if (body.length + line.length > budget) break; body += line + '\n'; n++ }
      const meta = v.meta ? Object.entries(v.meta).map(([k, x]) => `${k.replace(/_/g, ' ')}: ${x}`).join('\n') + '\n' : ''
      return `### ${name}: a table of ${v.rows.length} rows\n${meta}Columns: ${types}\n${body}${n < rows.length ? `(${rows.length - n} more rows not shown)\n` : ''}`
    }
    case 'record':
      return `### ${name}\n${JSON.stringify(v.values, null, 1)}`
    case 'doc':
      return `### ${name}: ${v.title}\n${clip(v.markdown, budget)}`
    case 'files': {
      const per = Math.max(4000, Math.floor(budget / Math.max(1, v.files.length)))
      const parts = await Promise.all(v.files.map(async (f) => `--- file: ${f.name} ---\n${clip(await textOf(f), per)}`))
      return `### ${name}: ${v.files.length} file(s)\n${parts.join('\n')}`
    }
  }
}

export function valueSummary(v: Value | undefined): string {
  if (!v) return ''
  switch (v.kind) {
    case 'table': return `${v.rows.length} row${v.rows.length === 1 ? '' : 's'}`
    case 'record': return Object.entries(v.values).slice(0, 3).map(([k, x]) => `${v.fields.find((f) => f.key === k)?.label ?? k}: ${Array.isArray(x) ? x.join(', ') : cellText(x)}`).join(' · ')
    case 'files': return v.files.length === 1 ? v.files[0].name : `${v.files.length} files`
    case 'doc': return v.title || clip(v.markdown.replace(/[#*|]/g, '').trim(), 80)
  }
}

export function shapeText(s: Shape): string {
  if (s.kind === 'table') return `a table${s.fields?.length ? ` with columns ${s.fields.map((f) => `${f.key} (${f.type}${f.traced ? ', found in a document' : ''})`).join(', ')}` : ''}${s.dynamic ? `; ${s.dynamic}` : ''}`
  if (s.kind === 'record') return `a record${s.fields?.length ? ` with fields ${s.fields.map((f) => `${f.key} (${f.type}${f.traced ? ', found in a document' : ''})`).join(', ')}` : ''}${s.dynamic ? `; ${s.dynamic}` : ''}`
  if (s.kind === 'files') return 'a set of files'
  return 'a document'
}

export { slug, tableMarkdown }
