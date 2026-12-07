import type { Answer, Block, Cell, FileRef, PersonField, PlantedProblem, Project, Run, SampleCheck, SampleFile, SampleSet, Value } from '../model'
import { askJson, askText, pool } from '../lib/claude'
import { putFile } from '../lib/store'
import { markdownPdf } from '../lib/files'
import { writeXlsx } from '../lib/office'
import { clip, hash, slug } from '../lib/util'
import { scopeOrder } from '../engine/graph'
import { describeValue } from '../engine/values'
import { flowText } from './compile'

/**
 * Sample files to try the tool on before it meets real ones: one made-up but
 * consistent case, with problems planted where the tool should catch them. After a
 * sample run, Claude checks which planted problems the results caught.
 */

const dataBlocks = (p: Project) => p.blocks.filter((b) => b.kind === 'data')
const personBlocks = (p: Project) => p.blocks.filter((b) => b.kind === 'person')

/** Samples are remade when what the tool takes in changes */
export function samplesBasis(p: Project): string {
  return hash([p.procedure ? hash(p.procedure) : '', [...dataBlocks(p), ...personBlocks(p)].map((b) => [b.id, b.title, b.words.trim(), b.understanding?.basis ?? ''])])
}

export const samplesState = (p: Project): 'none' | 'stale' | 'current' => (!p.app?.samples ? 'none' : p.app.samples.basis === samplesBasis(p) ? 'current' : 'stale')

interface Plan {
  scenario?: string
  listings?: { block?: string; name?: string; about?: string; columns?: unknown[]; rows?: unknown[][] }[]
  documents?: { block?: string; name?: string; about?: string; brief?: string }[]
  answers?: Record<string, Record<string, unknown>>
  planted?: { problem?: string; where?: string; expect?: string }[]
}

const S = (v: unknown, d = '') => (typeof v === 'string' ? v : v == null ? d : String(v))

function fieldLine(f: PersonField): string {
  return `${f.key} (${f.type}${f.options?.length ? `: ${f.options.join(' / ')}` : ''}${f.from ? `, from ${f.from}` : ''}) — ${f.label}`
}

export async function makeSamples(p: Project, onStep?: (text: string) => void, signal?: AbortSignal): Promise<SampleSet> {
  const datas = dataBlocks(p)
  if (!datas.length) throw new Error('The flowchart has no Data in block, so there is nothing to make samples for.')
  const resolve = (s: string): Block | undefined => datas.find((b) => b.id === s) ?? datas.find((b) => b.title.trim().toLowerCase() === s.trim().toLowerCase())
  onStep?.('Planning a sample case')
  const plan = await askJson<Plan>(`You make sample files for trying out an audit tool before it is used on real files. They must look like the real thing an auditor would receive, so the tool can be seen working end to end.

The tool: ${p.name}
${p.procedure ? `The procedure it carries out (excerpt):\n${clip(p.procedure, 6000)}\n` : ''}
The flowchart (indented blocks repeat per item inside a For each box):
${flowText(p)}

Files the tool asks for (Data in blocks):
${datas.map((b) => { const s = b.understanding?.spec; return `- [${b.id}] “${b.title}”: ${s?.kind === 'data' ? `${s.ask} ${s.accepts === 'table' ? 'One spreadsheet whose rows are the data' : `Documents${s.multiple ? ' (several)' : ''}`}${s.expect?.length ? `; columns: ${s.expect.join(', ')}` : ''}` : b.words}` }).join('\n')}
${personBlocks(p).length ? `\nQuestions the tool asks a person (give the answers someone would give for this case):\n${personBlocks(p).map((b) => { const s = b.understanding?.spec; return `- [${b.id}] “${b.title}”: ${s?.kind === 'person' ? `${s.prompt}\n  fields: ${s.fields.map(fieldLine).join('; ')}` : b.words}` }).join('\n')}` : ''}

How to make them:
- One made-up but realistic case (invented company, vendors, people; no real ones), consistent across every file: every item a listing refers to has its document, names, numbers, dates and references agree — except where you plant a problem.
- Plant 2 to 4 problems of exactly the kind this tool is built to catch (read the blocks’ words), each in one place, and leave the rest clean so the tool’s results can be told apart. Examples, where they fit the tool: an amount that doesn’t agree, a transposed figure, a missing document, a date outside the period, a duplicate, an item over a threshold.
- Keep it small: a listing of 8 to 25 rows; at most 8 documents, each one page. For a table Data in, give the listing as columns and rows (numbers as numbers). For documents, give each document’s name and a brief stating every figure, date and reference printed on it.
- Answers to a person’s questions: for pick-columns give column names of the listing; for pick-rows give the values of the listing’s first column; for choose-one/choose-many use the options.

Reply with ONLY JSON:
{"scenario": "<two sentences: the case>", "listings": [{"block": "<Data in id>", "name": "<file name>.xlsx", "about": "<what it is>", "columns": ["<column name>"], "rows": [[<cells>]]}], "documents": [{"block": "<Data in id>", "name": "<file name>.pdf", "about": "<what it is, a few words>", "brief": "<everything printed on it>"}], "answers": {"<Person input id>": {"<field key>": <value>}}, "planted": [{"problem": "<the problem>", "where": "<file and row/document>", "expect": "<what the tool should show>"}]}`, { signal, tier: 'default' })

  const files: SampleFile[] = []
  for (const l of plan.listings ?? []) {
    const b = resolve(S(l.block)) ?? datas.find((x) => x.understanding?.spec.kind === 'data' && x.understanding.spec.accepts === 'table') ?? datas[0]
    const columns = (l.columns ?? []).map((c) => S(c))
    if (!columns.length) continue
    const rows = (l.rows ?? []).filter(Array.isArray).map((r) => columns.map((_, i) => { const v = r[i]; return typeof v === 'number' ? v : S(v) }))
    const name = /\.(xlsx|csv)$/i.test(S(l.name)) ? S(l.name).replace(/\.csv$/i, '.xlsx') : `${S(l.name, b.title).replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Listing'}.xlsx`
    const blob = new Blob([writeXlsx([{ name: 'Sheet1', rows: [{ cells: columns, bold: true }, ...rows.map((cells) => ({ cells }))] }]) as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
    files.push({ block: b.id, file: await putFile(blob, name), about: S(l.about, `${rows.length} rows`) })
  }
  const docs = (plan.documents ?? []).slice(0, 8)
  let done = 0
  const written = await pool(docs, 3, async (d) => {
    const b = resolve(S(d.block)) ?? datas.find((x) => x.understanding?.spec.kind === 'data' && x.understanding.spec.accepts === 'files') ?? datas[0]
    onStep?.(`Writing ${S(d.name, 'a document')} (${++done} of ${docs.length})`)
    const md = await askText(`Write the full text of this document exactly as it would be printed, for a sample case used to test an audit tool. It is made up; keep every figure, date and reference given in the brief exactly as stated, including anything that looks wrong (it is there on purpose). Lay it out like the real document: a heading with the issuer, then reference, dates and addressee lines, then any line items as a pipe table, then totals each on its own line ("Total due  $1,284.50"). One page.

The case: ${S(plan.scenario)}
The document: ${S(d.name)} — ${S(d.about)}
The brief: ${S(d.brief)}

Reply with only the document as markdown (# for the issuer’s name, plain lines, pipe tables). No commentary.`, { signal, tier: 'quick' })
    const name = /\.pdf$/i.test(S(d.name)) ? S(d.name) : `${S(d.name, 'Document').replace(/[\\/:*?"<>|]+/g, ' ').trim()}.pdf`
    return { block: b.id, file: await putFile(markdownPdf(md.replace(/^```\w*\n?|```$/g, '').trim()), name), about: S(d.about) }
  })
  files.push(...written)

  const answers: SampleSet['answers'] = {}
  for (const b of personBlocks(p)) {
    const a = plan.answers?.[b.id] ?? Object.entries(plan.answers ?? {}).find(([k]) => k.trim().toLowerCase() === b.title.trim().toLowerCase())?.[1]
    if (a) answers[b.id] = Object.fromEntries(Object.entries(a).map(([k, v]) => [k, Array.isArray(v) ? v.map((x) => S(x)) : (v === null || typeof v === 'number' || typeof v === 'boolean' ? v : S(v)) as Cell]))
  }
  const planted: PlantedProblem[] = (plan.planted ?? []).map((x) => ({ problem: S(x.problem), where: S(x.where), expect: S(x.expect) })).filter((x) => x.problem)
  return { basis: samplesBasis(p), scenario: S(plan.scenario), files, answers, planted, at: Date.now() }
}

/** The sample answer to what a sample run is waiting for, if there is one */
export function sampleAnswer(p: Project, samples: SampleSet, blockId: string, tables: (name: string) => Value | undefined): Answer | undefined {
  const b = p.blocks.find((x) => x.id === blockId)
  const spec = b?.understanding?.spec
  if (!b || !spec) return undefined
  if (spec.kind === 'data') {
    const files: FileRef[] = samples.files.filter((f) => f.block === b.id).map((f) => f.file)
    return files.length ? { kind: 'data', files } : undefined
  }
  if (spec.kind === 'person') {
    const given = samples.answers[b.id]
    if (!given) return undefined
    const values: Record<string, Cell | string[]> = {}
    for (const f of spec.fields) {
      let v = given[f.key] ?? given[f.label] ?? f.default ?? null
      if ((f.type === 'pick-columns' || f.type === 'pick-rows' || f.type === 'choose-many') && !Array.isArray(v)) v = v === null ? [] : [String(v)]
      const t = f.from ? tables(f.from) : undefined
      if (f.type === 'pick-columns' && Array.isArray(v) && t?.kind === 'table') {
        v = v.map((x) => t.columns.find((c) => c.key === x || c.label.toLowerCase() === x.toLowerCase() || c.key === slug(x))?.key).filter((x): x is string => !!x)
      }
      if (f.type === 'pick-rows' && Array.isArray(v) && t?.kind === 'table') {
        const first = t.columns[0]?.key
        v = v.map((x) => t.rows.find((r) => r._id === x || String(r[first] ?? '') === x)?._id).filter((x): x is string => !!x)
      }
      if (f.type === 'confirm' && v === null) v = true
      values[f.key] = v as Cell | string[]
    }
    return { kind: 'person', values }
  }
  return undefined
}

/** Which planted problems the results show */
export async function checkSamples(p: Project, samples: SampleSet, run: Run, signal?: AbortSignal): Promise<SampleCheck> {
  const parts: string[] = []
  for (const b of scopeOrder(p, undefined)) {
    const st = run.steps[b.id]
    if (st?.status !== 'done' || !st.value || b.kind === 'data') continue
    parts.push(`Step “${b.title}”:\n${st.chose ? `went to “${st.chose}”` : await describeValue(b.title, st.value, 14000)}`)
  }
  const r = await askJson<{ results?: { problem?: string; caught?: unknown; how?: string }[]; other?: unknown[] }>(`An audit tool was tried on sample files with problems planted on purpose. Check its results against them.

The case: ${samples.scenario}
Planted problems:
${samples.planted.map((x, i) => `${i + 1}. ${x.problem} (in ${x.where}). The tool should: ${x.expect}`).join('\n')}

The tool’s results so far:
${clip(parts.join('\n\n'), 60000)}

For each planted problem: is it caught — do the results clearly show it (flagged, an exception, a difference, left out of what’s agreed)? Say where in the results, in a few words. A problem is not caught if the results treat it as fine or don’t mention it. Then list anything else the results got wrong (an item flagged that is fine, a value misread), if any.

Reply with ONLY JSON: {"results": [{"problem": "<as given>", "caught": true | false, "how": "<where it shows, or why it was missed>"}], "other": ["..."]}`, { signal, tier: 'default' })
  const results = samples.planted.map((x, i) => {
    const hit = r.results?.[i] && S(r.results[i].problem).slice(0, 20) === x.problem.slice(0, 20) ? r.results[i] : r.results?.find((y) => S(y.problem).trim() === x.problem.trim()) ?? r.results?.[i]
    return { problem: x.problem, caught: hit?.caught === true, how: S(hit?.how) }
  })
  return { runId: run.id, results, other: (r.other ?? []).map((x) => S(x)).filter(Boolean), at: Date.now() }
}
