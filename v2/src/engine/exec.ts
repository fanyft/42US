import type { Answer, Block, Cell, Field, FileRef, Pending, Project, Run, Row, Spec, Value } from '../model'
import { askJson, type PageTool } from '../lib/claude'
import { callConnector, connectorTools } from '../lib/connectors'
import { fileToTable, isSheet, textOf, writeOutput, tableMarkdown, cellText } from '../lib/files'
import { runCode } from './sandbox'
import { describeValue, plainInputs, shapeText, toValue, type Env } from './values'
import { clip } from '../lib/util'

export interface ExecCtx {
  project: Project
  block: Block
  spec: Spec
  env: Env
  path: number[]
  key: string
  run: Run
  answer?: Answer
  log: (text: string) => void
  signal?: AbortSignal
  /** Saves the run now (after an action that can't be repeated) */
  save: () => Promise<void>
}

export type ExecResult = { value?: Value; chose?: string } | { wait: string; kind: Pending['kind'] }

const need = (env: Env, name: string, what: string): Value => {
  const v = env[name]
  if (!v) throw new Error(`${what} “${name}” isn’t available here. Check that it comes before this block on the flowchart.`)
  return v
}

function context(ctx: ExecCtx): string {
  const p = ctx.project
  return `Tool: ${p.name}\n${p.procedure ? `The documented procedure this tool carries out (excerpt):\n${clip(p.procedure, 6000)}\n` : ''}This step: “${ctx.block.title}”\nThe auditor’s own words for this step: ${ctx.block.words || '(none)'}`
}

async function inputsText(ctx: ExecCtx, reads: string[], budget = 120000): Promise<string> {
  const names = reads.filter((r) => ctx.env[r])
  if (!names.length) return '(no inputs)'
  const each = Math.floor(budget / names.length)
  return (await Promise.all(names.map((n) => describeValue(n, ctx.env[n], each)))).join('\n\n')
}

const NO_GUESS = `Work only from the inputs${''} and what your tools return. Never invent a figure, name, date or source. If something isn’t there, leave it null and say so in "notes".`

function formatFor(spec: Extract<Spec, { kind: 'claude' }>): string {
  const fields = spec.out.fields ?? []
  const traced = fields.filter((f) => f.traced)
  const fieldList = fields.map((f) => `"${f.key}": ${f.type}${f.traced ? ' (found in a document)' : ''} — ${f.label}`).join('\n')
  const src = traced.length || spec.out.dynamic
    ? `\nFor every value you took from a document, add it to "_sources": {"<field>": {"file": "<exact file name>", "page": <page number, from the --- page N --- markers>, "text": "<the value exactly as printed>", "near": "<a few words printed next to it>"}}.`
    : ''
  switch (spec.out.kind) {
    case 'record':
      return `Reply with ONLY a JSON object: {"values": {<fields>}, "_sources": {...}, "notes": "<anything the auditor should know>"}\nFields:\n${fieldList || '(choose clear snake_case field names)'}${spec.out.dynamic ? `\nAlso: ${spec.out.dynamic}` : ''}${src}`
    case 'table':
      return `Reply with ONLY a JSON object: {"rows": [{<columns>, "_sources": {...}}], "notes": "<anything the auditor should know>"}\nWhen a row is about a row of an input table, copy that row’s "_id" into the row.\nColumns:\n${fieldList || '(choose clear snake_case column names)'}${spec.out.dynamic ? `\nAlso: ${spec.out.dynamic}` : ''}${src}`
    case 'doc':
      return `Reply with ONLY a JSON object: {"title": "<title>", "markdown": "<the text, in Markdown>", "notes": "<anything the auditor should know>"}`
    case 'files':
      return `Reply with ONLY a JSON object: {"files": ["<exact file name>", ...], "notes": "<why>"}`
  }
}

async function claudeWorks(ctx: ExecCtx, spec: Extract<Spec, { kind: 'claude' }>): Promise<ExecResult> {
  let tools: PageTool[] = []
  if (spec.tools?.length) {
    tools = await connectorTools(spec.tools, (u, input) => ctx.log(`${u.server} · ${u.tool}: ${clip(JSON.stringify(input), 140)}`))
    if (!tools.length) throw new Error(`This step uses ${[...new Set(spec.tools.map((t) => t.server))].join(', ')}, which isn’t available in this view.`)
  }
  const prompt = `You are carrying out one step of an audit tool the auditor designed as a flowchart in Flowbuild.
${context(ctx)}

What to do:
${spec.instruction}
${spec.guidance ? `\nGuidance to follow:\n${spec.guidance}\n` : ''}
Inputs:
${await inputsText(ctx, spec.reads)}

${NO_GUESS}${tools.length ? ' Use your tools to look things up; cite the web pages you relied on (title and URL) in the output.' : ''}
Output: ${shapeText(spec.out)}.
${formatFor(spec)}`
  const raw = await askJson<Record<string, unknown>>(prompt, { tools, signal: ctx.signal })
  if (raw && typeof raw.notes === 'string' && raw.notes.trim()) ctx.log(raw.notes.trim())
  return { value: toValue(spec.out.kind === 'files' ? raw.files : raw, spec.out, ctx.env) }
}

async function rule(ctx: ExecCtx, spec: Extract<Spec, { kind: 'rule' }>): Promise<ExecResult> {
  const input = await plainInputs(ctx.env, spec.reads)
  const raw = await runCode(spec.code, input)
  return { value: toValue(raw, spec.out, ctx.env) }
}

async function branch(ctx: ExecCtx, spec: Extract<Spec, { kind: 'branch' }>): Promise<ExecResult> {
  const pick = (s: unknown) => {
    const t = String(s ?? '').trim().toLowerCase()
    return spec.paths.find((p) => p.toLowerCase() === t) ?? spec.paths.find((p) => t && (p.toLowerCase().includes(t) || t.includes(p.toLowerCase())))
  }
  let chose: string | undefined, reason = ''
  if (spec.by === 'rule' && spec.code) {
    const out = await runCode(spec.code, await plainInputs(ctx.env, spec.reads))
    chose = pick(typeof out === 'object' && out ? (out as { path?: unknown }).path : out)
    if (!chose) throw new Error(`The rule answered “${String(out)}”, which isn’t one of the paths (${spec.paths.join(', ')}).`)
  } else {
    const r = await askJson<{ path?: string; reason?: string }>(`You are deciding which way an audit tool goes at one point of its flowchart.
${context(ctx)}

Question: ${spec.question ?? ctx.block.words}
Paths: ${spec.paths.map((p) => `"${p}"`).join(', ')}

Inputs:
${await inputsText(ctx, spec.reads, 60000)}

${NO_GUESS}
Reply with ONLY JSON: {"path": "<one of the paths, exactly>", "reason": "<one sentence>"}`, { signal: ctx.signal })
    chose = pick(r.path)
    reason = r.reason ?? ''
    if (!chose) throw new Error(`Claude answered “${r.path}”, which isn’t one of the paths.`)
  }
  ctx.log(`Went to “${chose}”${reason ? `: ${reason}` : ''}`)
  return { chose, value: { kind: 'record', fields: [{ key: 'path', label: 'Path', type: 'text' }, { key: 'reason', label: 'Reason', type: 'text' }], values: { path: chose, reason } } }
}

async function dataIn(ctx: ExecCtx, spec: Extract<Spec, { kind: 'data' }>): Promise<ExecResult> {
  const a = ctx.answer
  if (!a || a.kind !== 'data' || !a.files.length) return { wait: spec.ask || ctx.block.title, kind: 'data' }
  if (spec.accepts === 'table') {
    const sheets = a.files.filter(isSheet)
    if (!sheets.length) throw new Error('This step needs a spreadsheet (.xlsx or .csv).')
    const tables = await Promise.all(sheets.map(fileToTable))
    if (tables.length === 1) {
      ctx.log(`Read ${tables[0].rows.length} rows from ${sheets[0].name}`)
      return { value: tables[0] }
    }
    // Several sheets: stack them, noting which file each row came from
    const columns: Field[] = [{ key: 'file', label: 'File', type: 'text' }]
    for (const t of tables) for (const c of t.columns) if (!columns.some((x) => x.key === c.key)) columns.push(c)
    const rows: Row[] = tables.flatMap((t, i) => t.rows.map((r) => ({ ...r, _id: `${i + 1}_${r._id}`, file: sheets[i].name })))
    ctx.log(`Read ${rows.length} rows from ${sheets.length} files`)
    return { value: { kind: 'table', columns, rows } }
  }
  // Read each file's text now so later steps don't wait for it
  for (const f of a.files) await textOf(f)
  ctx.log(`${a.files.length} file${a.files.length === 1 ? '' : 's'} received`)
  return { value: { kind: 'files', files: a.files } }
}

function person(ctx: ExecCtx, spec: Extract<Spec, { kind: 'person' }>): ExecResult {
  const a = ctx.answer
  if (!a || a.kind !== 'person') return { wait: spec.prompt || ctx.block.title, kind: 'person' }
  const fields: Field[] = spec.fields.map((f) => ({ key: f.key, label: f.label, type: f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : f.type === 'confirm' ? 'boolean' : 'text' }))
  const values: Record<string, Cell | string[]> = {}
  for (const f of spec.fields) values[f.key] = a.values[f.key] ?? null
  return { value: { kind: 'record', fields, values } }
}

async function send(ctx: ExecCtx, spec: Extract<Spec, { kind: 'send' }>): Promise<ExecResult> {
  const a = ctx.answer && ctx.answer.kind === 'send' ? ctx.answer : undefined
  ctx.run.drafts ??= {}
  if (spec.via === 'connector' && spec.tool) {
    // Draft what goes out, and wait for the person to approve it
    if (!ctx.run.drafts[ctx.key]) {
      const r = await askJson<{ input: unknown; summary: string }>(`You are preparing something an audit tool will send through ${spec.tool.server} (tool “${spec.tool.tool}”).
${context(ctx)}

What to send: ${spec.message}

Inputs:
${await inputsText(ctx, spec.reads, 60000)}

${NO_GUESS}
Reply with ONLY JSON: {"input": <the tool's arguments as a JSON object>, "summary": "<one or two sentences: what will be sent, to whom>"}`, { signal: ctx.signal })
      ctx.run.drafts[ctx.key] = r
      await ctx.save()
    }
    if (!a?.approved) return { wait: `Approve sending: ${(ctx.run.drafts[ctx.key] as { summary?: string }).summary ?? spec.message}`, kind: 'send' }
    if (!a.sentAt) {
      const result = await callConnector(spec.tool, (ctx.run.drafts[ctx.key] as { input: unknown }).input)
      a.sentAt = Date.now()
      a.result = clip(typeof result === 'string' ? result : JSON.stringify(result), 2000)
      ctx.log(`Sent through ${spec.tool.server}`)
      await ctx.save()
    }
  } else if (!a?.sentAt) {
    return { wait: `Send: ${spec.message}`, kind: 'send' }
  }
  if (spec.waitFor && !a?.received) return { wait: `Waiting for: ${spec.waitFor}`, kind: 'send' }
  const fields: Field[] = [{ key: 'sent_at', label: 'Sent', type: 'date' }, ...(spec.reply ?? []).map((f) => ({ key: f.key, label: f.label, type: (f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text') as Field['type'] }))]
  const values: Record<string, Cell | string[]> = { sent_at: new Date(a!.sentAt!).toISOString().slice(0, 10) }
  for (const f of spec.reply ?? []) values[f.key] = a?.reply?.[f.key] ?? null
  if (a?.result) { fields.push({ key: 'result', label: 'Result', type: 'text' }); values.result = a.result }
  return { value: { kind: 'record', fields, values, attachments: a?.files } }
}

function review(ctx: ExecCtx, spec: Extract<Spec, { kind: 'review' }>): ExecResult {
  const v = need(ctx.env, spec.of, 'The results to review')
  const a = ctx.answer
  if (!a || a.kind !== 'review' || (spec.signoff && !a.signedAt)) return { wait: spec.instructions || `Review ${spec.of}`, kind: 'review' }
  const exceptionMarks = new Set(spec.tickmarks.filter((t) => t.exception).map((t) => t.mark))
  const meaning = (m: string) => spec.tickmarks.find((t) => t.mark === m)?.meaning ?? ''
  const base: Extract<Value, { kind: 'table' }> = v.kind === 'table' ? v : { kind: 'table', columns: v.kind === 'record' ? v.fields : [], rows: v.kind === 'record' ? [{ _id: 'r1', ...v.values, ...(v.sources ? { _sources: v.sources } : {}) } as Row] : [] }
  const rows = base.rows.map((r) => ({ ...r, tickmark: a.marks[r._id] ?? null, tickmark_meaning: a.marks[r._id] ? meaning(a.marks[r._id]) : null, exception: a.marks[r._id] ? exceptionMarks.has(a.marks[r._id]) : null, note: a.notes[r._id] || null }))
  const columns: Field[] = [...base.columns.filter((c) => !['tickmark', 'tickmark_meaning', 'exception', 'note'].includes(c.key)), { key: 'tickmark', label: 'Tickmark', type: 'text' }, { key: 'tickmark_meaning', label: 'Meaning', type: 'text' }, { key: 'exception', label: 'Exception', type: 'boolean' }, { key: 'note', label: 'Note', type: 'text' }]
  const meta: Record<string, string> = {}
  if (a.signedBy) meta.signed_by = a.signedBy
  if (a.signedAt) meta.signed_at = new Date(a.signedAt).toISOString()
  meta.tickmarks = spec.tickmarks.map((t) => `${t.mark} = ${t.meaning}`).join('; ')
  return { value: { kind: 'table', columns, rows, meta } }
}

async function output(ctx: ExecCtx, spec: Extract<Spec, { kind: 'output' }>): Promise<ExecResult> {
  const tables = spec.reads.map((r) => ({ name: r, v: ctx.env[r] })).filter((x): x is { name: string; v: Extract<Value, { kind: 'table' }> } => x.v?.kind === 'table').map((x) => ({ name: x.name, table: x.v }))
  let title = spec.title || ctx.block.title
  let markdown: string
  if (spec.by === 'table') {
    markdown = `# ${title}\n\n${spec.reads.map((r) => {
      const v = ctx.env[r]
      if (!v) return ''
      if (v.kind === 'table') return `## ${r.replace(/_/g, ' ')}\n\n${tableMarkdown(v, 2000)}${v.meta?.signed_by ? `\n\nReviewed by ${v.meta.signed_by} on ${v.meta.signed_at?.slice(0, 10)}` : ''}`
      if (v.kind === 'record') return `## ${r.replace(/_/g, ' ')}\n\n${v.fields.map((f) => `- ${f.label}: ${Array.isArray(v.values[f.key]) ? (v.values[f.key] as string[]).join(', ') : cellText(v.values[f.key] as Cell, f.type)}`).join('\n')}`
      if (v.kind === 'doc') return v.markdown
      return `## ${r}\n\n${v.files.map((f) => `- ${f.name}`).join('\n')}`
    }).join('\n\n')}`
  } else {
    const r = await askJson<{ title?: string; markdown?: string }>(`You are writing an audit document from the results of an audit tool.
${context(ctx)}

Write: ${title}
Template and instructions:
${spec.template || '(none given: use a clear, conventional audit workpaper layout)'}

Results to draw on:
${await inputsText(ctx, spec.reads, 140000)}

Follow the template’s headings and order. Report the results exactly as given: every figure, tickmark, exception and sign-off must come from the inputs. Where a template part has no input, leave a clearly marked placeholder rather than inventing content. Use Markdown tables for tabular results.
Reply with ONLY JSON: {"title": "<title>", "markdown": "<the full document in Markdown>"}`, { signal: ctx.signal })
    title = r.title || title
    markdown = r.markdown || ''
    if (!markdown.trim()) throw new Error('Claude returned an empty document.')
  }
  const file: FileRef = await writeOutput(spec.format, title, markdown, tables)
  ctx.log(`Wrote ${file.name}`)
  return { value: { kind: 'doc', title, markdown, file } }
}

export async function execute(ctx: ExecCtx): Promise<ExecResult> {
  const s = ctx.spec
  switch (s.kind) {
    case 'data': return dataIn(ctx, s)
    case 'person': return person(ctx, s)
    case 'claude': return claudeWorks(ctx, s)
    case 'rule': return rule(ctx, s)
    case 'branch': return branch(ctx, s)
    case 'send': return send(ctx, s)
    case 'review': return review(ctx, s)
    case 'output': return output(ctx, s)
    case 'foreach': throw new Error('For each boxes are run by the runner')
  }
}
