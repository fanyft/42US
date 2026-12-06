import { useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, Check, FileSearch, Plus, Sparkles, Trash2, X } from 'lucide-react'
import type { BlockNode, Project } from '../types'
import { isBlock } from '../types'
import { getWorkflows } from '../lib/graph'
import {
  FIELD_TYPES,
  MEANINGS,
  OPS,
  OP_WORDS,
  SECTION_NAMES,
  TONES,
  ruleSentence,
  type BlockSpec,
  type DecisionRuleSpec,
  type PageAction,
  type PageSpec,
  type Produces,
  type ResultCategory,
  type ResultField,
  type ResultFigure,
  type SpecPart,
} from '../lib/blockSpec'
import type { Section, SectionWidth, ValueRef } from '../build/sections'
import { Label } from './ui'

/**
 * The details a block defines about the app (see lib/blockSpec): what a step produces,
 * how a decision chooses, how a page looks and what people can do on it. The app is
 * built from exactly these; Claude only fills them in where a block leaves them out.
 */
export function SpecEditor({ node, project, set }: { node: BlockNode; project: Project; set: (spec: BlockSpec | undefined) => void }) {
  const d = node.data
  const spec = d.spec ?? {}
  const ctx = useWorkflowContext(project, node.id)
  /** Changing a part makes it the user's: it's no longer a proposal. */
  const put = (part: SpecPart, value: unknown) => {
    const proposed = (spec.proposed ?? []).filter((p) => p !== part)
    set({ ...spec, [part]: value, proposed: proposed.length ? proposed : undefined })
  }
  const confirm = (part: SpecPart) => put(part, spec[part])
  const clear = (part: SpecPart) => {
    const next: BlockSpec = { ...spec, [part]: undefined, proposed: (spec.proposed ?? []).filter((p) => p !== part) }
    if (!next.proposed?.length) delete next.proposed
    set(Object.values(next).some((v) => v !== undefined) ? next : undefined)
  }
  const banner = (part: SpecPart) =>
    spec.proposed?.includes(part) ? (
      <div className="mb-2 flex items-start gap-2 rounded-lg bg-violet-50 px-2.5 py-2 text-[11.5px] leading-snug text-violet-800 ring-1 ring-violet-200">
        <Sparkles size={13} className="mt-px shrink-0" />
        <span className="flex-1">Proposed by Claude from your instructions. The app is built exactly from this; change anything that isn’t right.</span>
        <button onClick={() => confirm(part)} className="flex shrink-0 items-center gap-1 rounded-md bg-white px-1.5 py-0.5 font-semibold text-violet-700 ring-1 ring-violet-200 hover:bg-violet-100">
          <Check size={12} /> Looks right
        </button>
      </div>
    ) : null

  if (d.type === 'process')
    return (
      <SpecBox title="What it produces" hint="Each result this step reports: the information it carries and what each kind of result means." onClear={spec.produces ? () => clear('produces') : undefined}>
        {banner('produces')}
        {spec.produces ? (
          <ProducesEditor value={spec.produces} actions={ctx.actions} onChange={(v) => put('produces', v)} />
        ) : (
          <Empty onStart={() => put('produces', { noun: 'result', fields: [], categories: [{ name: 'Needs attention', meaning: 'attention', decide: true }], figures: [] } satisfies Produces)}>
            Not defined yet: Claude proposes it at the next build, or define it yourself.
          </Empty>
        )}
      </SpecBox>
    )
  if (d.type === 'decision')
    return (
      <SpecBox title="Rule" hint="How the app chooses the path." onClear={spec.rule ? () => clear('rule') : undefined}>
        {banner('rule')}
        {spec.rule ? (
          <RuleEditor value={spec.rule} categories={ctx.categories} paths={ctx.outLabels} noun={ctx.noun} onChange={(v) => put('rule', v)} />
        ) : (
          <Empty onStart={() => put('rule', { mode: 'count', categories: [], op: '>', value: 0, then: ctx.outLabels[0] ?? 'Yes', else: ctx.outLabels[1] ?? 'No' } satisfies DecisionRuleSpec)}>
            Not defined yet: Claude proposes it at the next build, or define it yourself.
          </Empty>
        )}
      </SpecBox>
    )
  if (d.type === 'ui')
    return (
      <SpecBox title="Layout and actions" hint="What the page shows, how it’s arranged and what people can do to each result." onClear={spec.page ? () => clear('page') : undefined}>
        {banner('page')}
        {spec.page ? (
          <PageEditor value={spec.page} ctx={ctx} outLabels={ctx.outLabels} onChange={(v) => put('page', v)} />
        ) : (
          <Empty onStart={() => put('page', { layout: [{ type: 'table' }], actions: [{ label: 'Approve', done: 'Approved', tone: 'positive' }, { label: 'Reject', done: 'Rejected', tone: 'negative' }] } satisfies PageSpec)}>
            Not defined yet: Claude proposes it at the next build, or define it yourself.
          </Empty>
        )}
      </SpecBox>
    )
  if (d.type === 'document' || d.type === 'connector')
    return (
      <div>
        <Label>How often it comes in</Label>
        {banner('arrives')}
        <Segmented
          value={spec.arrives}
          options={[
            ['once', 'Once'],
            ['regularly', 'Regularly (keep each run)'],
          ]}
          onChange={(v) => (v ? put('arrives', v) : clear('arrives'))}
        />
      </div>
    )
  return null
}

/* ------------------------------ context ------------------------------ */

interface WfContext {
  fields: ResultField[]
  categories: string[]
  figures: ResultFigure[]
  actions: string[]
  outLabels: string[]
  noun: string
}

/** What the rest of the block's workflow defines, for the pickers. */
function useWorkflowContext(project: Project, blockId: string): WfContext {
  const wf = getWorkflows(project).find((w) => w.ordered.some((b) => b.id === blockId))
  const blocks = wf?.ordered ?? project.nodes.filter(isBlock)
  const fields: ResultField[] = []
  const categories: string[] = []
  const figures: ResultFigure[] = []
  let noun = 'result'
  for (const b of blocks) {
    const p = b.data.spec?.produces
    if (!p) continue
    noun = p.noun || noun
    p.fields.forEach((f) => !fields.some((x) => x.key === f.key) && fields.push(f))
    p.categories.forEach((c) => !categories.includes(c.name) && categories.push(c.name))
    p.figures.forEach((f) => !figures.some((x) => x.key === f.key) && figures.push(f))
  }
  const actions = [...new Set(blocks.flatMap((b) => b.data.spec?.page?.actions.map((a) => a.label) ?? []))]
  const outLabels = project.edges.filter((e) => e.source === blockId && typeof e.label === 'string' && e.label).map((e) => e.label as string)
  return { fields, categories, figures, actions, outLabels, noun }
}

/* ------------------------------ produces ------------------------------ */

function ProducesEditor({ value, actions, onChange }: { value: Produces; actions: string[]; onChange: (v: Produces) => void }) {
  const p = value
  const setField = (i: number, f: Partial<ResultField>) => onChange({ ...p, fields: p.fields.map((x, j) => (j === i ? { ...x, ...f } : x)) })
  const setCat = (i: number, c: Partial<ResultCategory>) => onChange({ ...p, categories: p.categories.map((x, j) => (j === i ? { ...x, ...c } : x)) })
  const setFig = (i: number, f: Partial<ResultFigure>) => onChange({ ...p, figures: p.figures.map((x, j) => (j === i ? { ...x, ...f } : x)) })
  const keyFor = (label: string, taken: string[]) => {
    const base = label.replace(/[^\w\s]/g, ' ').trim().split(/\s+/).map((w, i) => (i ? w[0]?.toUpperCase() + w.slice(1).toLowerCase() : w.toLowerCase())).join('') || 'field'
    let k = base
    for (let n = 2; taken.includes(k); n++) k = `${base}${n}`
    return k
  }
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-[1fr_1fr_64px] gap-1.5">
        <Mini label="One result is a">
          <Input value={p.noun} onChange={(v) => onChange({ ...p, noun: v })} placeholder="ticket" />
        </Mini>
        <Mini label="Several are">
          <Input value={p.nounPlural ?? ''} onChange={(v) => onChange({ ...p, nounPlural: v || undefined })} placeholder="tickets" />
        </Mini>
        <Mini label="Currency">
          <Input value={p.currency ?? ''} onChange={(v) => onChange({ ...p, currency: v.slice(0, 4) || undefined })} placeholder="$" />
        </Mini>
      </div>

      <Group title="Information each result carries" hint="Besides its title, explanation, category and source.">
        {p.fields.map((f, i) => (
          <Row key={i} onRemove={() => onChange({ ...p, fields: p.fields.filter((_, j) => j !== i) })}>
            <Input value={f.label} onChange={(v) => setField(i, { label: v })} placeholder="Label" grow />
            <Select value={f.type} onChange={(v) => setField(i, { type: v as ResultField['type'], total: v === 'money' || v === 'number' ? f.total : undefined })} options={FIELD_TYPES.map((t) => [t.id, t.label])} />
            {(f.type === 'money' || f.type === 'number') && (
              <label className="flex shrink-0 items-center gap-1 text-[11px] text-slate-500" title="Adding it up across results means something (amounts, hours); not for scores or years">
                <input type="checkbox" checked={!!f.total} onChange={(e) => setField(i, { total: e.target.checked || undefined })} /> Total
              </label>
            )}
            <button
              type="button"
              onClick={() => setField(i, { traced: f.traced ? undefined : true })}
              title={f.traced ? 'Read from a document: clicking the value shows the page with it highlighted. Click to turn off.' : 'Show where it was found: clicking the value opens the document with it highlighted'}
              className={`flex shrink-0 items-center rounded-md p-1 ring-1 transition ${f.traced ? 'bg-emerald-50 text-emerald-700 ring-emerald-300' : 'text-slate-400 ring-slate-200 hover:text-slate-600'}`}
            >
              <FileSearch size={13} />
            </button>
          </Row>
        ))}
        <AddButton onClick={() => onChange({ ...p, fields: [...p.fields, { key: keyFor(`field ${p.fields.length + 1}`, p.fields.map((f) => f.key)), label: '', type: 'text' }] })}>Add information</AddButton>
        {p.fields.some((f) => f.traced) && (
          <p className="text-[11px] leading-snug text-emerald-700">
            <FileSearch size={11} className="mr-0.5 inline" /> {p.fields.filter((f) => f.traced).map((f) => f.label).join(', ')}: read from the documents. In the app, click the value to see the page it was found on, highlighted.
          </p>
        )}
      </Group>

      <Group title="Kinds of result" hint="What each means, and whether a person decides it or it’s only reported.">
        {p.categories.map((c, i) => (
          <div key={i} className="rounded-lg border border-slate-200 p-1.5">
            <Row onRemove={() => onChange({ ...p, categories: p.categories.filter((_, j) => j !== i) })}>
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: MEANINGS.find((m) => m.id === c.meaning)?.color }} />
              <Input value={c.name} onChange={(v) => setCat(i, { name: v })} placeholder="Category" grow />
              <Select value={c.meaning} onChange={(v) => setCat(i, { meaning: v as ResultCategory['meaning'], decide: v === 'info' ? false : c.decide })} options={MEANINGS.map((m) => [m.id, m.label])} />
            </Row>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 pl-4 text-[11px] text-slate-500">
              <label className="flex items-center gap-1">
                <input type="checkbox" checked={c.decide} onChange={(e) => setCat(i, { decide: e.target.checked })} /> A person decides each one
              </label>
              {c.decide && (
                <label className="flex items-center gap-1">
                  Already means
                  <Select value={c.expect ?? ''} onChange={(v) => setCat(i, { expect: v || undefined })} options={[['', 'nothing yet'], ...[...new Set([...actions, ...(c.expect ? [c.expect] : [])])].map((a) => [a, a] as [string, string])]} />
                </label>
              )}
            </div>
          </div>
        ))}
        <AddButton onClick={() => onChange({ ...p, categories: [...p.categories, { name: '', meaning: 'attention', decide: true }] })}>Add a kind of result</AddButton>
      </Group>

      <Group title="Figures for the whole run" hint="Single values the step reports (a balance, a total, a test outcome).">
        {p.figures.map((f, i) => (
          <Row key={i} onRemove={() => onChange({ ...p, figures: p.figures.filter((_, j) => j !== i) })}>
            <Input value={f.label} onChange={(v) => setFig(i, { label: v })} placeholder="Label" grow />
            <Select value={f.type} onChange={(v) => setFig(i, { type: v as ResultFigure['type'] })} options={FIELD_TYPES.map((t) => [t.id, t.label])} />
          </Row>
        ))}
        <AddButton onClick={() => onChange({ ...p, figures: [...p.figures, { key: keyFor(`figure ${p.figures.length + 1}`, p.figures.map((f) => f.key)), label: '', type: 'money' }] })}>Add a figure</AddButton>
      </Group>
    </div>
  )
}

/* ------------------------------ rule ------------------------------ */

function RuleEditor({ value, categories, paths, noun, onChange }: { value: DecisionRuleSpec; categories: string[]; paths: string[]; noun: string; onChange: (v: DecisionRuleSpec) => void }) {
  const r = value
  const pathOpts = [...new Set([...paths, r.then, r.else].filter(Boolean))].map((x) => [x, x] as [string, string])
  return (
    <div className="space-y-2.5">
      <Segmented
        value={r.mode}
        options={[
          ['count', 'Count results'],
          ['judge', 'Claude judges'],
        ]}
        onChange={(v) => v && onChange({ ...r, mode: v as DecisionRuleSpec['mode'] })}
      />
      {r.mode === 'count' ? (
        <>
          <Mini label="Counts results in">
            <Chips all={categories} value={r.categories} onChange={(v) => onChange({ ...r, categories: v })} empty="Define what the Process step produces first." />
          </Mini>
          <div className="flex items-center gap-1.5 text-[12px] text-slate-600">
            When there are
            <Select value={r.op} onChange={(v) => onChange({ ...r, op: v as DecisionRuleSpec['op'] })} options={OPS.map((o) => [o, OP_WORDS[o]])} />
            <input type="number" value={r.value} onChange={(e) => onChange({ ...r, value: Number(e.target.value) || 0 })} className="w-14 rounded-md border border-slate-200 px-1.5 py-1 text-[12px]" />
          </div>
        </>
      ) : (
        <p className="text-[11.5px] leading-relaxed text-slate-500">Claude reads the instructions above and the results, and chooses the path, each time the app runs.</p>
      )}
      <div className="grid grid-cols-2 gap-1.5">
        <Mini label={r.mode === 'count' ? 'Then go to' : 'Path when it holds'}>
          <Select value={r.then} onChange={(v) => onChange({ ...r, then: v })} options={pathOpts.length ? pathOpts : [['', 'label a connection']]} full />
        </Mini>
        <Mini label="Otherwise">
          <Select value={r.else} onChange={(v) => onChange({ ...r, else: v })} options={pathOpts.length ? pathOpts : [['', 'label a connection']]} full />
        </Mini>
      </div>
      <div className="rounded-lg bg-cyan-50 px-2.5 py-2 text-[12px] leading-snug text-cyan-900">{ruleSentence(r, noun)}</div>
    </div>
  )
}

/* ------------------------------ page ------------------------------ */

const WIDTHS: [SectionWidth, string][] = [
  ['full', 'Full'],
  ['twoThirds', '2/3'],
  ['half', '1/2'],
  ['third', '1/3'],
]
const SPAN: Record<SectionWidth, number> = { full: 12, twoThirds: 8, half: 6, third: 4 }
const ADDABLE: Section['type'][] = ['table', 'findings', 'stats', 'chart', 'records', 'comparison', 'reconciliation', 'checklist', 'document', 'decision', 'missing', 'outputs', 'signoff', 'text', 'upload']

function blankSection(type: Section['type'], ctx: WfContext): Section {
  switch (type) {
    case 'stats':
      return { type, values: [{ label: 'Results', source: 'count' }, { label: 'Waiting', source: 'open' }] }
    case 'reconciliation':
      return { type, title: 'Reconciliation', lines: [] }
    case 'comparison':
      return { type, leftLabel: 'Left', rightLabel: 'Right', leftColumn: ctx.fields[0]?.key ?? '', rightColumn: ctx.fields[1]?.key ?? '' }
    case 'chart':
      return { type, title: 'By category', groupBy: 'category' }
    case 'checklist':
      return { type, title: 'Checklist', entries: [{ label: 'First check' }] }
    case 'signoff':
      return { type, roles: ['Prepared by', 'Reviewed by'] }
    case 'text':
      return { type, body: 'Write here.' }
    default:
      return { type } as Section
  }
}

function PageEditor({ value, ctx, outLabels, onChange }: { value: PageSpec; ctx: WfContext; outLabels: string[]; onChange: (v: PageSpec) => void }) {
  const pg = value
  const [open, setOpen] = useState<number | null>(null)
  const [adding, setAdding] = useState(false)
  const setAction = (i: number, a: Partial<PageAction>) => onChange({ ...pg, actions: pg.actions.map((x, j) => (j === i ? { ...x, ...a } : x)) })
  const setSec = (i: number, sec: Section) => onChange({ ...pg, layout: pg.layout.map((x, j) => (j === i ? sec : x)) })
  const move = (i: number, by: number) => {
    const l = [...pg.layout]
    const [x] = l.splice(i, 1)
    l.splice(i + by, 0, x)
    onChange({ ...pg, layout: l })
    setOpen(i + by)
  }
  const unmatched = outLabels.filter((l) => !pg.actions.some((a) => a.label.toLowerCase() === l.toLowerCase()))
  return (
    <div className="space-y-3">
      <Mini label="Introduction (shown at the top)">
        <textarea value={pg.intro ?? ''} rows={2} onChange={(e) => onChange({ ...pg, intro: e.target.value || undefined })} className="w-full resize-none rounded-md border border-slate-200 px-2 py-1.5 text-[12px] focus:border-indigo-400 focus:outline-none" />
      </Mini>

      <Group title="What people can do to each result" hint="A comment can always be added. No actions: the page only shows results.">
        {pg.actions.map((a, i) => (
          <Row key={i} onRemove={() => onChange({ ...pg, actions: pg.actions.filter((_, j) => j !== i) })}>
            <Input value={a.label} onChange={(v) => setAction(i, { label: v })} placeholder="Button" grow />
            <Input value={a.done} onChange={(v) => setAction(i, { done: v })} placeholder="Shows" grow />
            <Select value={a.tone} onChange={(v) => setAction(i, { tone: v as PageAction['tone'] })} options={TONES.map((t) => [t.id, t.label])} />
          </Row>
        ))}
        <AddButton onClick={() => onChange({ ...pg, actions: [...pg.actions, { label: '', done: '', tone: 'neutral' }] })}>Add an action</AddButton>
        {!!unmatched.length && <p className="text-[11px] text-amber-700">Connections from this page are labelled {unmatched.map((l) => `“${l}”`).join(', ')}, which isn’t an action here: results with that action go along that connection.</p>}
      </Group>

      <Group title="Layout" hint="Sections flow left to right on a 12-column grid and wrap.">
        <div className="grid grid-cols-12 gap-1 rounded-lg bg-slate-100 p-1.5">
          {pg.layout.map((sec, i) => (
            <button
              key={i}
              onClick={() => setOpen(open === i ? null : i)}
              className={`truncate rounded px-1.5 py-2 text-left text-[10.5px] font-medium ${open === i ? 'bg-indigo-600 text-white' : 'bg-white text-slate-600 hover:bg-indigo-50'}`}
              style={{ gridColumn: `span ${SPAN[sec.width ?? 'full']} / span ${SPAN[sec.width ?? 'full']}` }}
              title={SECTION_NAMES[sec.type]}
            >
              {sec.title || SECTION_NAMES[sec.type]}
            </button>
          ))}
          {!pg.layout.length && <div className="col-span-12 py-2 text-center text-[11px] text-slate-400">Empty page</div>}
        </div>
        {open !== null && pg.layout[open] && (
          <div className="rounded-lg border border-indigo-200 bg-indigo-50/30 p-2">
            <div className="mb-1.5 flex items-center gap-1">
              <span className="flex-1 text-[11.5px] font-semibold text-slate-700">{SECTION_NAMES[pg.layout[open].type]}</span>
              <IconBtn title="Move earlier" disabled={open === 0} onClick={() => move(open, -1)}>
                <ArrowUp size={12} />
              </IconBtn>
              <IconBtn title="Move later" disabled={open === pg.layout.length - 1} onClick={() => move(open, 1)}>
                <ArrowDown size={12} />
              </IconBtn>
              <IconBtn
                title="Remove"
                onClick={() => {
                  onChange({ ...pg, layout: pg.layout.filter((_, j) => j !== open) })
                  setOpen(null)
                }}
              >
                <Trash2 size={12} />
              </IconBtn>
            </div>
            <SectionConfig sec={pg.layout[open]} ctx={ctx} onChange={(s) => setSec(open, s)} />
          </div>
        )}
        <div className="relative">
          <AddButton onClick={() => setAdding((x) => !x)}>Add a section</AddButton>
          {adding && (
            <>
              <div className="fixed inset-0 z-30" onClick={() => setAdding(false)} />
              <div className="absolute left-0 top-7 z-40 grid w-full grid-cols-2 gap-0.5 rounded-xl border border-slate-200 bg-white p-1 shadow-pop">
                {ADDABLE.map((t) => (
                  <button
                    key={t}
                    onClick={() => {
                      onChange({ ...pg, layout: [...pg.layout, blankSection(t, ctx)] })
                      setOpen(pg.layout.length)
                      setAdding(false)
                    }}
                    className="rounded-lg px-2 py-1.5 text-left text-[12px] text-slate-700 hover:bg-indigo-50"
                  >
                    {SECTION_NAMES[t]}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </Group>
    </div>
  )
}

function SectionConfig({ sec, ctx, onChange }: { sec: Section; ctx: WfContext; onChange: (s: Section) => void }) {
  const keys = ctx.fields.map((f) => f.key)
  const label = (k: string) => ctx.fields.find((f) => f.key === k)?.label ?? k
  const common = (
    <div className="grid grid-cols-[1fr_auto] gap-1.5">
      <Input value={sec.title ?? ''} onChange={(v) => onChange({ ...sec, title: v || undefined } as Section)} placeholder="Title (optional)" />
      <Select value={sec.width ?? 'full'} onChange={(v) => onChange({ ...sec, width: v as SectionWidth })} options={WIDTHS} />
    </div>
  )
  const body = (() => {
    switch (sec.type) {
      case 'table':
        return (
          <>
            <Mini label="Columns">
              <Chips all={keys} value={sec.columns ?? []} onChange={(v) => onChange({ ...sec, columns: v.length ? v : undefined })} labelOf={label} empty="The Process step defines no information yet." />
            </Mini>
            <Mini label="Only these kinds (none = all)">
              <Chips all={ctx.categories} value={sec.categories ?? []} onChange={(v) => onChange({ ...sec, categories: v.length ? v : undefined })} />
            </Mini>
            <Mini label="Group rows by">
              <Select value={sec.groupBy ?? ''} onChange={(v) => onChange({ ...sec, groupBy: v || undefined })} options={[['', 'No grouping'], ['category', 'Kind of result'], ['severity', 'Priority'], ['status', 'Decision'], ...keys.map((k) => [k, label(k)] as [string, string])]} full />
            </Mini>
          </>
        )
      case 'findings':
        return (
          <Mini label="Only these kinds (none = all)">
            <Chips all={ctx.categories} value={sec.categories ?? []} onChange={(v) => onChange({ ...sec, categories: v.length ? v : undefined })} />
          </Mini>
        )
      case 'records':
        return (
          <Mini label="Fields people can correct">
            <Chips all={keys} value={sec.fields ?? []} onChange={(v) => onChange({ ...sec, fields: v.length ? v : undefined })} labelOf={label} />
          </Mini>
        )
      case 'comparison':
        return (
          <div className="grid grid-cols-2 gap-1.5">
            <Input value={sec.leftLabel} onChange={(v) => onChange({ ...sec, leftLabel: v })} placeholder="Left heading" />
            <Input value={sec.rightLabel} onChange={(v) => onChange({ ...sec, rightLabel: v })} placeholder="Right heading" />
            <Select value={sec.leftColumn} onChange={(v) => onChange({ ...sec, leftColumn: v })} options={keys.map((k) => [k, label(k)])} full />
            <Select value={sec.rightColumn} onChange={(v) => onChange({ ...sec, rightColumn: v })} options={keys.map((k) => [k, label(k)])} full />
          </div>
        )
      case 'chart':
        return (
          <div className="grid grid-cols-2 gap-1.5">
            <Mini label="Bars per">
              <Select value={sec.groupBy} onChange={(v) => onChange({ ...sec, groupBy: v as 'category' })} options={[['category', 'Kind of result'], ['severity', 'Priority'], ['status', 'Decision']]} full />
            </Mini>
            <Mini label="Measure">
              <Select value={sec.measure?.column ?? ''} onChange={(v) => onChange({ ...sec, measure: v ? { column: v } : undefined })} options={[['', 'Count'], ...ctx.fields.filter((f) => f.type === 'money' || f.type === 'number').map((f) => [f.key, `Sum of ${f.label}`] as [string, string])]} full />
            </Mini>
          </div>
        )
      case 'stats':
      case 'reconciliation':
        return <ValuesEditor values={sec.type === 'stats' ? sec.values : sec.lines} signed={sec.type === 'reconciliation'} ctx={ctx} onChange={(v) => onChange(sec.type === 'stats' ? { ...sec, values: v } : { ...sec, lines: v })} />
      case 'checklist':
        return (
          <Group title="Checks" hint="Each one’s status is a figure the step reports.">
            {sec.entries.map((e, i) => (
              <Row key={i} onRemove={() => onChange({ ...sec, entries: sec.entries.filter((_, j) => j !== i) })}>
                <Input value={e.label} onChange={(v) => onChange({ ...sec, entries: sec.entries.map((x, j) => (j === i ? { ...x, label: v } : x)) })} grow />
                <Select value={e.figure ?? ''} onChange={(v) => onChange({ ...sec, entries: sec.entries.map((x, j) => (j === i ? { ...x, figure: v || undefined } : x)) })} options={[['', 'figure…'], ...ctx.figures.map((f) => [f.key, f.label] as [string, string])]} />
              </Row>
            ))}
            <AddButton onClick={() => onChange({ ...sec, entries: [...sec.entries, { label: '' }] })}>Add a check</AddButton>
          </Group>
        )
      case 'signoff':
        return <Input value={sec.roles.join(', ')} onChange={(v) => onChange({ ...sec, roles: v.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 4) })} placeholder="Prepared by, Reviewed by" />
      case 'text':
        return <textarea value={sec.body} rows={4} onChange={(e) => onChange({ ...sec, body: e.target.value })} className="w-full rounded-md border border-slate-200 px-2 py-1.5 text-[12px] focus:outline-none" />
      default:
        return null
    }
  })()
  return (
    <div className="space-y-1.5">
      {common}
      {body}
    </div>
  )
}

const SOURCES: [ValueRef['source'], string][] = [
  ['count', 'Number of results'],
  ['open', 'Waiting for a decision'],
  ['approved', 'Decided: go ahead'],
  ['dismissed', 'Decided: stopped'],
  ['files', 'Files'],
  ['sum', 'Total of'],
  ['figure', 'Figure'],
]

function ValuesEditor({ values, signed, ctx, onChange }: { values: ValueRef[]; signed: boolean; ctx: WfContext; onChange: (v: ValueRef[]) => void }) {
  const set = (i: number, v: Partial<ValueRef>) => onChange(values.map((x, j) => (j === i ? { ...x, ...v } : x)))
  return (
    <Group title={signed ? 'Lines' : 'Figures shown'}>
      {values.map((v, i) => (
        <div key={i} className="space-y-1 rounded-lg border border-slate-200 bg-white p-1.5">
          <Row onRemove={() => onChange(values.filter((_, j) => j !== i))}>
            {signed && <Select value={v.sign ?? ''} onChange={(x) => set(i, { sign: (x || undefined) as ValueRef['sign'] })} options={[['', 'Start'], ['add', 'Add'], ['less', 'Less'], ['total', '= Total']]} />}
            <Input value={v.label} onChange={(x) => set(i, { label: x })} placeholder="Label" grow />
          </Row>
          {v.sign !== 'total' && (
            <div className="flex flex-wrap gap-1">
              <Select value={v.source} onChange={(x) => set(i, { source: x as ValueRef['source'] })} options={SOURCES} />
              {v.source === 'sum' && <Select value={v.column ?? ''} onChange={(x) => set(i, { column: x })} options={[['', 'field…'], ...ctx.fields.filter((f) => f.type === 'money' || f.type === 'number').map((f) => [f.key, f.label] as [string, string])]} />}
              {v.source === 'figure' && <Select value={v.figure ?? ''} onChange={(x) => set(i, { figure: x, format: ctx.figures.find((f) => f.key === x)?.type === 'money' ? 'money' : v.format })} options={[['', 'figure…'], ...ctx.figures.map((f) => [f.key, f.label] as [string, string])]} />}
              {['count', 'open', 'approved', 'dismissed', 'sum'].includes(v.source) && <Select value={v.category ?? ''} onChange={(x) => set(i, { category: x || undefined })} options={[['', 'any kind'], ...ctx.categories.map((c) => [c, c] as [string, string])]} />}
            </div>
          )}
        </div>
      ))}
      <AddButton onClick={() => onChange([...values, { label: '', source: 'count' }])}>Add</AddButton>
    </Group>
  )
}

/* ------------------------------ bits ------------------------------ */

function SpecBox({ title, hint, children, onClear }: { title: string; hint: string; children: ReactNode; onClear?: () => void }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-slate-50/50 p-3">
      <div className="mb-0.5 flex items-center gap-2">
        <span className="flex-1 text-[12.5px] font-semibold text-slate-800">{title}</span>
        {onClear && (
          <button onClick={onClear} title="Clear it: Claude proposes it again at the next build" className="text-[11px] text-slate-400 hover:text-slate-600">
            Let Claude redo
          </button>
        )}
      </div>
      <p className="mb-2 text-[11.5px] leading-snug text-slate-500">{hint}</p>
      {children}
    </div>
  )
}

function Empty({ children, onStart }: { children: ReactNode; onStart: () => void }) {
  return (
    <div className="rounded-lg border border-dashed border-slate-300 px-2.5 py-2 text-[11.5px] text-slate-500">
      {children}{' '}
      <button onClick={onStart} className="font-semibold text-indigo-600 hover:underline">
        Define it now
      </button>
    </div>
  )
}

function Group({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <div>
        <div className="text-[11.5px] font-semibold text-slate-700">{title}</div>
        {hint && <div className="text-[11px] leading-snug text-slate-400">{hint}</div>}
      </div>
      {children}
    </div>
  )
}

function Mini({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <div className="mb-0.5 text-[10.5px] font-medium uppercase tracking-wide text-slate-400">{label}</div>
      {children}
    </div>
  )
}

function Row({ children, onRemove }: { children: ReactNode; onRemove: () => void }) {
  return (
    <div className="flex items-center gap-1">
      {children}
      <button onClick={onRemove} title="Remove" className="shrink-0 rounded p-0.5 text-slate-300 hover:bg-white hover:text-red-600">
        <X size={13} />
      </button>
    </div>
  )
}

function Input({ value, onChange, placeholder, grow }: { value: string; onChange: (v: string) => void; placeholder?: string; grow?: boolean }) {
  return <input value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} className={`${grow ? 'min-w-0 flex-1' : 'w-full'} rounded-md border border-slate-200 bg-white px-2 py-1 text-[12px] focus:border-indigo-400 focus:outline-none`} />
}

function Select({ value, onChange, options, full }: { value: string; onChange: (v: string) => void; options: [string, string][]; full?: boolean }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className={`${full ? 'w-full' : 'shrink-0'} rounded-md border border-slate-200 bg-white px-1 py-1 text-[11.5px] text-slate-700 focus:border-indigo-400 focus:outline-none`}>
      {!options.some(([v]) => v === value) && <option value={value}>{value || '—'}</option>}
      {options.map(([v, l]) => (
        <option key={v} value={v}>
          {l}
        </option>
      ))}
    </select>
  )
}

function Segmented({ value, options, onChange }: { value?: string; options: [string, string][]; onChange: (v: string | undefined) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map(([v, l]) => (
        <button key={v} onClick={() => onChange(value === v ? undefined : v)} className={`rounded-lg border px-2.5 py-1 text-[12px] font-medium transition ${value === v ? 'border-indigo-300 bg-indigo-50 text-indigo-700' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}>
          {l}
        </button>
      ))}
    </div>
  )
}

function Chips({ all, value, onChange, labelOf = (x) => x, empty }: { all: string[]; value: string[]; onChange: (v: string[]) => void; labelOf?: (k: string) => string; empty?: string }) {
  const list = [...new Set([...all, ...value])]
  if (!list.length) return <div className="text-[11px] text-slate-400">{empty ?? 'Nothing to choose from yet.'}</div>
  return (
    <div className="flex flex-wrap gap-1">
      {list.map((k) => {
        const on = value.includes(k)
        const missing = !all.includes(k)
        return (
          <button
            key={k}
            onClick={() => onChange(on ? value.filter((x) => x !== k) : [...value, k])}
            title={missing ? 'No step produces this any more' : undefined}
            className={`rounded-md border px-1.5 py-0.5 text-[11px] ${on ? (missing ? 'border-amber-300 bg-amber-50 text-amber-800' : 'border-indigo-300 bg-indigo-50 text-indigo-700') : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50'}`}
          >
            {labelOf(k)}
          </button>
        )
      })}
    </div>
  )
}

function AddButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex items-center gap-1 text-[11.5px] font-medium text-indigo-600 hover:underline">
      <Plus size={12} /> {children}
    </button>
  )
}

function IconBtn({ children, onClick, title, disabled }: { children: ReactNode; onClick: () => void; title: string; disabled?: boolean }) {
  return (
    <button onClick={onClick} title={title} disabled={disabled} className="rounded p-1 text-slate-500 hover:bg-white disabled:opacity-30">
      {children}
    </button>
  )
}
