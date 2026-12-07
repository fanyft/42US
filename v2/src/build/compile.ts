import type { Block, BlockKind, Edge, Field, PersonField, Project, Shape, Spec, Tickmark, ToolUse, Understanding } from '../model'
import { kindInfo } from '../blocks'
import { askJson } from '../lib/claude'
import { DECLARED } from '../lib/connectors'
import { hash, clip } from '../lib/util'
import { byId, enclosing, scopeOrder, upstream, valueNames } from '../engine/graph'
import { shapeText } from '../engine/values'
import { LIB_DOC } from '../engine/sandbox'

/**
 * Claude's understanding of each block: the person's words turned into the spec
 * the app follows, said back in plain language, with what it can't do.
 * A block is rebuilt only when its words, its kind, or what flows into it change.
 */

/** What a block's output will look like */
export function outShape(spec: Spec | undefined, project?: Project, blockId?: string): Shape {
  if (!spec) return { kind: 'record' }
  switch (spec.kind) {
    case 'data': return spec.accepts === 'table' ? { kind: 'table', fields: (spec.expect ?? []).map((c) => ({ key: c.toLowerCase().replace(/[^\w]+/g, '_'), label: c, type: 'text' })), dynamic: 'columns are those of the uploaded spreadsheet' } : { kind: 'files' }
    case 'person': return { kind: 'record', fields: spec.fields.map((f) => ({ key: f.key, label: f.label, type: f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : f.type === 'confirm' ? 'boolean' : 'text' })), dynamic: spec.fields.some((f) => f.type === 'pick-columns' || f.type === 'choose-many' || f.type === 'pick-rows') ? 'pick-columns, choose-many and pick-rows fields hold a list of strings (column keys, options or row _ids)' : undefined }
    case 'claude':
    case 'rule': return spec.out
    case 'branch': return { kind: 'record', fields: [{ key: 'path', label: 'Path', type: 'text' }, { key: 'reason', label: 'Reason', type: 'text' }] }
    case 'foreach': {
      const fields: Field[] = []
      if (project && blockId) for (const c of project.blocks.filter((b) => b.parent === blockId)) {
        const s = outShape(c.understanding?.spec, project, c.id)
        if (s.kind === 'record' || s.kind === 'table') for (const f of s.fields ?? []) if (!fields.some((x) => x.key === f.key)) fields.push(f)
      }
      return { kind: 'table', fields, dynamic: 'one row per item: the item’s own columns, then what each block inside the box produced (a block inside that returns a table gives one row per table row)' }
    }
    case 'send': return { kind: 'record', fields: [{ key: 'sent_at', label: 'Sent', type: 'date' }, ...(spec.reply ?? []).map((f) => ({ key: f.key, label: f.label, type: 'text' as const }))] }
    case 'review': return { kind: 'table', dynamic: 'the reviewed table with tickmark, tickmark_meaning, exception and note columns added' }
    case 'output': return { kind: 'doc' }
  }
}

export interface Available {
  name: string
  title: string
  kind: BlockKind
  shape: Shape
  /** Produced inside the same box, per item */
  inside: boolean
}

/** What a block can read: everything before it, and the item of each box it's in */
export function availableTo(project: Project, blockId: string): Available[] {
  const names = valueNames(project)
  const map = byId(project)
  const b = map.get(blockId)
  if (!b) return []
  const out: Available[] = upstream(project, blockId).map(({ block, inside }) => ({ name: names.get(block.id)!, title: block.title, kind: block.kind, shape: outShape(block.understanding?.spec, project, block.id), inside }))
  for (const box of enclosing(b, map)) {
    const spec = box.understanding?.spec
    const over = spec?.kind === 'foreach' ? spec.over : undefined
    const src = over ? out.find((a) => a.name === over) : undefined
    const itemShape: Shape = src?.shape.kind === 'files' ? { kind: 'files' } : { kind: 'record', fields: src?.shape.fields, dynamic: src?.shape.kind === 'table' ? 'one row of ' + over + ' (its columns, and its _id)' : undefined }
    const itemName = spec?.kind === 'foreach' && spec.item ? spec.item.toLowerCase().replace(/[^\w]+/g, '_') : 'item'
    out.unshift({ name: itemName, title: `the current ${spec?.kind === 'foreach' ? spec.item || 'item' : 'item'} of “${box.title}”`, kind: 'foreach', shape: itemShape, inside: true })
  }
  return out
}

/** Everything a block's spec is built from */
export function basisOf(project: Project, b: Block): string {
  const avail = availableTo(project, b.id).map((a) => [a.name, a.kind, a.shape])
  const outs = b.kind === 'branch' ? project.edges.filter((e) => e.from === b.id).map((e) => e.label ?? '') : []
  const kids = b.kind === 'foreach' ? project.blocks.filter((x) => x.parent === b.id).map((x) => x.title) : []
  return hash([b.kind, b.title.trim(), b.words.trim(), b.parent ?? '', avail, outs, kids, project.procedure ? hash(project.procedure) : ''])
}

export type BlockState = 'unbuilt' | 'stale' | 'built'

export function blockState(project: Project, b: Block): BlockState {
  if (!b.understanding) return 'unbuilt'
  return b.understanding.basis === basisOf(project, b) ? 'built' : 'stale'
}

/** Blocks in the order they're built: each after what flows into it, boxes before what's inside them */
export function buildOrder(project: Project): Block[] {
  const out: Block[] = []
  const visit = (scope: string | undefined) => {
    for (const b of scopeOrder(project, scope)) {
      out.push(b)
      if (b.kind === 'foreach') visit(b.id)
    }
  }
  visit(undefined)
  return out
}

const SPEC_SHAPES: Record<BlockKind, string> = {
  data: `{"ask": "<what the person is asked to provide, one sentence>", "accepts": "table" | "files", "multiple": <true if several files>, "expect": ["<column names the words mention, if any>"]}
"table" when it is one spreadsheet/CSV whose rows are the data (selections, a listing, a population); "files" for documents (PDFs, Word, scans, letters) or several spreadsheets to be read as documents.`,
  person: `{"prompt": "<what the person is asked, one or two sentences>", "fields": [{"key": "<snake_case>", "label": "<label>", "type": "text" | "longtext" | "number" | "date" | "choose-one" | "choose-many" | "confirm" | "pick-columns" | "pick-rows", "options": ["<for choose-one / choose-many>"], "from": "<for pick-columns / pick-rows: the name of an available table>", "required": <bool>, "help": "<optional hint>", "default": <optional>}]}
pick-columns lets the person tick columns of a table (the answer is the list of column keys); pick-rows lets them tick rows (the answer is the list of row _ids).`,
  claude: `{"instruction": "<the complete instruction Claude will follow at run time: precise, step by step, in the auditor's terms, naming the inputs and fields>", "reads": ["<names of the available values it needs>"], "out": {"kind": "record" | "table" | "doc" | "files", "fields": [{"key": "<snake_case>", "label": "<label>", "type": "text" | "number" | "money" | "date" | "boolean" | "percent", "traced": <true when the value is found in a document, so the app can show where>}], "dynamic": "<if the fields depend on the run, e.g. 'one row per column the person picked', say how; else omit>"}, "tools": [{"server": "...", "tool": "..."}]}
Inside a For each box, the step runs once per item: "record" gives one result per item; "table" gives several rows per item. Include "tools" only when the words need outside information (e.g. web research) and a listed tool provides it.`,
  rule: `{"explain": "<the calculation or logic in plain words, exact: formulas, thresholds, tie-breaks>", "reads": ["<names of the available values it needs>"], "out": {"kind": "record" | "table" | "files", "fields": [{"key","label","type"}], "dynamic": "<optional>"}, "code": "<the BODY of a JavaScript function (input, lib) that returns the output>"}
The code: \`input\` has one entry per name in "reads": a table is an array of row objects (keys are the column keys, plus "_id"); files are [{id, name, type, text}] (PDF text has "--- page N ---" markers); a record is a plain object; a document is {title, markdown}.
Return: for "table", an array of row objects (keep "_id" when a row comes from an input row); for "record", an object; for "files", an array of file ids. Plain modern JavaScript, no imports, no network, deterministic (use lib.rng(seed) for randomness). Treat values defensively (lib.num for amounts, lib.date for dates; empty cells are null).
Helpers:
${LIB_DOC}`,
  branch: `{"reads": ["<names>"], "by": "rule" | "claude", "code": "<for rule: BODY of function (input, lib) returning one of the paths, exactly>", "question": "<for claude: the judgement to make>", "paths": ["<path names, matching the labels on the arrows leaving this block where there are labels>"]}
Use "rule" when the condition is exact (a comparison, a threshold, a yes/no field); "claude" only when it needs judgement.`,
  foreach: `{"over": "<name of the available table, files, or a record holding a list (e.g. columns a person picked)>", "item": "<what one item is called, singular, e.g. selection, invoice, column>"}`,
  send: `{"via": "person" | "connector", "tool": {"server": "...", "tool": "..."}, "message": "<what is sent, to whom, and what it says or contains>", "reads": ["<names>"], "waitFor": "<what comes back, if the run waits for a reply; else empty>", "reply": [<fields recorded when the reply comes back, as for Person input>]}
"connector" only when a listed connector tool can send it; otherwise "person" (the person sends it and records that it was sent; the run waits).`,
  review: `{"of": "<name of the available table (or record) being reviewed>", "instructions": "<what the reviewer checks>", "tickmarks": [{"mark": "<symbol>", "meaning": "<meaning>", "exception": <true if it marks an exception>}], "notes": <bool>, "signoff": <bool>}
If the words don't give tickmarks, use ✓ agreed without exception, X exception, ? follow up.`,
  output: `{"title": "<document title>", "format": "docx" | "xlsx" | "pdf" | "md" | "csv", "reads": ["<names of the results it draws on>"], "by": "claude" | "table", "template": "<the document's headings and what goes under each, from the words; detailed enough to follow exactly>"}
"table" lays the read tables out as they are (an Excel export, a listing); "claude" writes the document from the results following the template (memos, workpapers with narrative, letters).`,
}

const STR = (v: unknown, d = ''): string => (typeof v === 'string' ? v : v == null ? d : String(v))
const LIST = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => STR(x)).filter(Boolean) : [])
const FT = new Set(['text', 'number', 'money', 'date', 'boolean', 'percent'])

function fields(v: unknown): Field[] {
  if (!Array.isArray(v)) return []
  return v.filter((f) => f && typeof f === 'object' && STR((f as Field).key)).map((f) => {
    const x = f as Field
    return { key: STR(x.key).replace(/[^\w]+/g, '_'), label: STR(x.label, STR(x.key)), type: (FT.has(x.type) ? x.type : 'text') as Field['type'], ...(x.traced ? { traced: true } : {}) }
  })
}

function shape(v: unknown, kinds: Shape['kind'][]): Shape {
  const o = (v ?? {}) as Shape
  const kind = kinds.includes(o.kind) ? o.kind : kinds[0]
  return { kind, fields: fields(o.fields), ...(o.dynamic ? { dynamic: STR(o.dynamic) } : {}) }
}

function personFields(v: unknown): PersonField[] {
  const types = new Set(['text', 'longtext', 'number', 'date', 'choose-one', 'choose-many', 'confirm', 'pick-columns', 'pick-rows'])
  if (!Array.isArray(v)) return []
  return v.filter((f) => f && typeof f === 'object' && STR((f as PersonField).key)).map((f) => {
    const x = f as PersonField
    return { key: STR(x.key).replace(/[^\w]+/g, '_'), label: STR(x.label, x.key), type: types.has(x.type) ? x.type : 'text', ...(x.options ? { options: LIST(x.options) } : {}), ...(x.from ? { from: STR(x.from) } : {}), required: x.required !== false, ...(x.help ? { help: STR(x.help) } : {}), ...(x.default !== undefined && x.default !== null ? { default: x.default } : {}) }
  })
}

function tools(v: unknown): ToolUse[] {
  return (Array.isArray(v) ? v : []).filter((t) => DECLARED.some((d) => d.server === (t as ToolUse)?.server && d.tool === (t as ToolUse)?.tool)).map((t) => ({ server: (t as ToolUse).server, tool: (t as ToolUse).tool }))
}

/** Makes Claude's spec safe to follow, and notes what had to change */
export function cleanSpec(kind: BlockKind, raw: Record<string, unknown>, avail: Available[], problems: string[]): Spec {
  const names = new Set(avail.map((a) => a.name))
  const reads = (v: unknown) => {
    const list = LIST(v)
    for (const r of list) if (!names.has(r)) problems.push(`It refers to “${r}”, which doesn’t come before this block.`)
    return list.filter((r) => names.has(r))
  }
  const one = (v: unknown, what: string) => {
    const s = STR(v)
    if (s && !names.has(s)) problems.push(`${what} “${s}” doesn’t come before this block.`)
    return s
  }
  switch (kind) {
    case 'data': return { kind, ask: STR(raw.ask), accepts: raw.accepts === 'table' ? 'table' : 'files', multiple: !!raw.multiple, expect: LIST(raw.expect) }
    case 'person': {
      const fs = personFields(raw.fields)
      for (const f of fs) if ((f.type === 'pick-columns' || f.type === 'pick-rows') && f.from) one(f.from, 'The table to pick from,')
      return { kind, prompt: STR(raw.prompt), fields: fs }
    }
    case 'claude': return { kind, instruction: STR(raw.instruction), reads: reads(raw.reads), out: shape(raw.out, ['record', 'table', 'doc', 'files']), tools: tools(raw.tools), ...(raw.guidance ? { guidance: STR(raw.guidance) } : {}) }
    case 'rule': {
      const code = STR(raw.code)
      try { new Function('input', 'lib', code) } catch (e) { problems.push(`The code Claude wrote doesn’t run: ${(e as Error).message}`) }
      return { kind, code, reads: reads(raw.reads), out: shape(raw.out, ['table', 'record', 'files']), explain: STR(raw.explain) }
    }
    case 'branch': {
      const by = raw.by === 'claude' ? 'claude' : 'rule'
      const code = STR(raw.code)
      if (by === 'rule') try { new Function('input', 'lib', code) } catch (e) { problems.push(`The code Claude wrote doesn’t run: ${(e as Error).message}`) }
      return { kind, reads: reads(raw.reads), by, ...(by === 'rule' ? { code } : { question: STR(raw.question) }), paths: LIST(raw.paths) }
    }
    case 'foreach': return { kind, over: one(raw.over, 'The list to repeat over,'), item: STR(raw.item, 'item') }
    case 'send': {
      const t = tools([raw.tool])[0]
      return { kind, via: raw.via === 'connector' && t ? 'connector' : 'person', ...(t ? { tool: t } : {}), message: STR(raw.message), reads: reads(raw.reads), waitFor: STR(raw.waitFor), reply: personFields(raw.reply) }
    }
    case 'review': {
      const ticks: Tickmark[] = (Array.isArray(raw.tickmarks) ? raw.tickmarks : []).filter((t) => t && STR((t as Tickmark).mark)).map((t) => ({ mark: STR((t as Tickmark).mark), meaning: STR((t as Tickmark).meaning), exception: !!(t as Tickmark).exception }))
      return { kind, of: one(raw.of, 'The results to review,'), instructions: STR(raw.instructions), tickmarks: ticks.length ? ticks : [{ mark: '✓', meaning: 'Agreed without exception' }, { mark: 'X', meaning: 'Exception', exception: true }, { mark: '?', meaning: 'Follow up' }], notes: raw.notes !== false, signoff: raw.signoff !== false }
    }
    case 'output': {
      const f = STR(raw.format).toLowerCase()
      return { kind, title: STR(raw.title), format: (['docx', 'xlsx', 'pdf', 'md', 'csv'].includes(f) ? f : 'docx') as 'docx', reads: reads(raw.reads), by: raw.by === 'table' ? 'table' : 'claude', template: STR(raw.template) }
    }
  }
}

export function flowText(project: Project, focus?: string): string {
  const names = valueNames(project)
  const map = byId(project)
  return buildOrder(project).map((b) => {
    const depth = enclosing(b, map).length
    const outs = project.edges.filter((e) => e.from === b.id).map((e) => `${map.get(e.to)?.title ?? '?'}${e.label ? ` [${e.label}]` : ''}`)
    return `${'  '.repeat(depth)}${b.id === focus ? '>> ' : '- '}${kindInfo(b.kind).name} “${b.title}” (output: ${names.get(b.id)})${b.words.trim() ? `: ${clip(b.words.trim().replace(/\s+/g, ' '), b.id === focus ? 2000 : 300)}` : ''}${outs.length ? ` → ${outs.join(', ')}` : ''}`
  }).join('\n')
}

export interface CompileResult {
  understanding: Understanding
  /** Labels to put on the arrows leaving a Branch */
  edgeLabels?: { id: string; label: string }[]
}

export async function compileBlock(project: Project, b: Block, signal?: AbortSignal): Promise<CompileResult> {
  const avail = availableTo(project, b.id)
  const info = kindInfo(b.kind)
  const outEdges = project.edges.filter((e) => e.from === b.id)
  const map = byId(project)
  const toolsText = DECLARED.map((d) => `${d.server} / ${d.tool}: ${d.purpose}`).join('\n')
  const prompt = `You are Flowbuild’s builder. An auditor designs an audit tool as a flowchart of blocks, and describes each block in their own words. Their words are the source of truth: you turn one block’s words into the exact spec the app will follow, and say back in plain language what will happen, so they can check you understood.

Rules:
- Do exactly what the words say. Don’t add work they didn’t ask for, and don’t drop anything they did.
- Where the words leave something open, choose the most conventional audit practice and list the choice under "assumptions".
- If the words ask for something this block can’t do (it belongs in another kind of block, it needs something that doesn’t come before this block, or it needs a connection Flowbuild doesn’t have), put it under "cannot" with what to do instead, e.g. “Add a Person input before this block to let you choose …”.
- "summary": short plain sentences, in the auditor’s terms, saying exactly what will happen: name the inputs, columns, fields, thresholds and choices. No jargon about specs or code.

The tool: ${project.name}
${project.procedure ? `The documented procedure the tool carries out (excerpt):\n${clip(project.procedure, 8000)}\n` : ''}
The whole flowchart (indented blocks are inside a For each box; >> marks the block you are building):
${flowText(project, b.id)}

The block to build: ${info.name} “${b.title}”${b.parent ? ` (inside the For each box “${map.get(b.parent)?.title}”)` : ''}
${info.name} blocks: ${info.line}.
The auditor’s words: ${b.words.trim() || '(none yet: build from the title and where it sits, and say in "cannot" what the auditor should describe)'}
${b.kind === 'branch' ? `Arrows leaving it: ${outEdges.length ? outEdges.map((e) => `to “${map.get(e.to)?.title}”${e.label ? ` labelled “${e.label}”` : ' (no label yet)'}`).join('; ') : 'none yet'}\n` : ''}
What this block can read (name: what it is):
${avail.length ? avail.map((a) => `- ${a.name}: ${a.title} (${kindInfo(a.kind).name}) — ${shapeText(a.shape)}${a.inside ? ' [per item]' : ''}`).join('\n') : '(nothing comes before it)'}

Connector tools Flowbuild can use (only these):
${toolsText}

Spec format for a ${info.name} block:
${SPEC_SHAPES[b.kind]}

Reply with ONLY a JSON object:
{"summary": ["..."], "assumptions": ["..."], "cannot": ["..."], "spec": <spec>${b.kind === 'branch' ? ', "edgeLabels": [{"to": "<title of the block the arrow goes to>", "label": "<path name>"}]' : ''}}`
  let raw = await askJson<{ summary?: unknown; assumptions?: unknown; cannot?: unknown; spec?: Record<string, unknown>; edgeLabels?: { to?: string; label?: string }[] }>(prompt, { signal })
  let problems: string[] = []
  let spec = cleanSpec(b.kind, raw.spec ?? {}, avail, problems)
  // Code that doesn't parse gets one more try, with the error
  if (problems.some((p) => p.startsWith('The code'))) {
    raw = await askJson(`${prompt}\n\nYour previous answer’s code failed: ${problems.join(' ')}\nPrevious answer:\n${clip(JSON.stringify(raw), 12000)}\nFix it and reply with the whole JSON object again.`, { signal })
    problems = []
    spec = cleanSpec(b.kind, raw.spec ?? {}, avail, problems)
  }
  const understanding: Understanding = {
    basis: basisOf(project, b),
    summary: LIST(raw.summary),
    assumptions: LIST(raw.assumptions),
    cannot: [...LIST(raw.cannot), ...problems],
    spec,
    previous: b.understanding?.summary,
    at: Date.now(),
  }
  let edgeLabels: CompileResult['edgeLabels']
  if (b.kind === 'branch' && spec.kind === 'branch') {
    edgeLabels = []
    for (const e of outEdges) {
      if (e.label) continue
      const hit = (raw.edgeLabels ?? []).find((x) => STR(x.to).trim().toLowerCase() === (map.get(e.to)?.title ?? '').trim().toLowerCase())
      if (hit?.label) edgeLabels.push({ id: e.id, label: STR(hit.label) })
    }
  }
  return { understanding, edgeLabels }
}

/** Builds every block that needs it, in order. Calls back after each so the screen can follow along. */
export async function buildProject(project: Project, onBlock: (p: Project, b: Block, phase: 'start' | 'done' | 'failed', error?: string) => void, signal?: AbortSignal, only?: Set<string>): Promise<Project> {
  let p = project
  for (const b0 of buildOrder(p)) {
    if (signal?.aborted) break
    const b = p.blocks.find((x) => x.id === b0.id)!
    if (only && !only.has(b.id)) continue
    if (blockState(p, b) === 'built') continue
    onBlock(p, b, 'start')
    try {
      const r = await compileBlock(p, b, signal)
      let edges: Edge[] = p.edges
      if (r.edgeLabels?.length) edges = edges.map((e) => ({ ...e, label: r.edgeLabels!.find((x) => x.id === e.id)?.label ?? e.label }))
      p = { ...p, edges, blocks: p.blocks.map((x) => (x.id === b.id ? { ...x, understanding: r.understanding } : x)), updatedAt: Date.now() }
      // Labels just added are part of what the branch was built from
      if (r.edgeLabels?.length) p = { ...p, blocks: p.blocks.map((x) => (x.id === b.id ? { ...x, understanding: { ...x.understanding!, basis: basisOf(p, x) } } : x)) }
      onBlock(p, p.blocks.find((x) => x.id === b.id)!, 'done')
    } catch (e) {
      onBlock(p, b, 'failed', (e as Error).message)
      throw e
    }
  }
  return p
}
