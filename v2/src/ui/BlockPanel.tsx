import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, ArrowRight, CheckCircle2, ChevronDown, ChevronRight, CircleDashed, Lightbulb, Loader2, Sparkles, Trash2, Wand2 } from 'lucide-react'
import type { Block, BlockKind, Edge, Project, Spec } from '../model'
import { KINDS, kindInfo } from '../blocks'
import { availableTo, blockState } from '../build/compile'
import { valueNames } from '../engine/graph'
import { shapeText } from '../engine/values'
import { diffLines } from '../lib/util'
import { DECLARED } from '../lib/connectors'

const label = 'mb-1 block text-[11.5px] font-semibold uppercase tracking-[.06em] text-slate-500'

function SpecDetails({ spec }: { spec: Spec }) {
  const row = (k: string, v: React.ReactNode) => (
    <div className="grid grid-cols-[96px_1fr] gap-2 py-1 text-[12px]"><span className="text-slate-500">{k}</span><span className="min-w-0 break-words text-slate-800">{v}</span></div>
  )
  const reads = (r: string[]) => (r.length ? r.map((x) => <code key={x} className="mr-1 rounded bg-slate-100 px-1 text-[11.5px]">{x}</code>) : <span className="text-slate-400">nothing</span>)
  switch (spec.kind) {
    case 'data': return <>{row('Asks for', spec.ask)}{row('Accepts', spec.accepts === 'table' ? 'a spreadsheet (its rows become a table)' : `${spec.multiple ? 'files' : 'a file'} (read as documents)`)}{spec.expect?.length ? row('Columns', spec.expect.join(', ')) : null}</>
    case 'person': return <>{row('Asks', spec.prompt)}{spec.fields.map((f) => row(f.label, `${f.type}${f.options?.length ? `: ${f.options.join(' / ')}` : ''}${f.from ? ` from ${f.from}` : ''}${f.required === false ? ' (optional)' : ''}`))}</>
    case 'claude': return <>{row('Instruction', <span className="whitespace-pre-wrap">{spec.instruction}</span>)}{row('Reads', reads(spec.reads))}{row('Produces', shapeText(spec.out))}{spec.tools?.length ? row('Uses', spec.tools.map((t) => `${t.server} (${t.tool})`).join(', ')) : null}</>
    case 'rule': return <>{row('Logic', <span className="whitespace-pre-wrap">{spec.explain}</span>)}{row('Reads', reads(spec.reads))}{row('Produces', shapeText(spec.out))}{row('Code', <pre className="max-h-72 overflow-auto rounded-lg bg-slate-900 p-2 text-[11px] leading-relaxed text-slate-100">{spec.code}</pre>)}</>
    case 'branch': return <>{row('Paths', spec.paths.join(' / '))}{row('Decided by', spec.by === 'rule' ? 'an exact rule' : 'Claude’s judgement')}{spec.question ? row('Question', spec.question) : null}{row('Reads', reads(spec.reads))}{spec.code ? row('Code', <pre className="max-h-60 overflow-auto rounded-lg bg-slate-900 p-2 text-[11px] text-slate-100">{spec.code}</pre>) : null}</>
    case 'foreach': return <>{row('Repeats over', <code className="rounded bg-slate-100 px-1">{spec.over}</code>)}{row('One item is', `a ${spec.item}`)}</>
    case 'send': return <>{row('Sends', spec.message)}{row('How', spec.via === 'connector' && spec.tool ? `through ${spec.tool.server}, after you approve` : 'you send it and mark it sent')}{spec.waitFor ? row('Waits for', spec.waitFor) : null}</>
    case 'review': return <>{row('Reviews', <code className="rounded bg-slate-100 px-1">{spec.of}</code>)}{row('Tickmarks', spec.tickmarks.map((t) => `${t.mark} ${t.meaning}`).join(' · '))}{row('Sign-off', spec.signoff ? 'Yes' : 'No')}</>
    case 'output': return <>{row('Writes', `${spec.title} (.${spec.format})`)}{row('From', reads(spec.reads))}{row('Written by', spec.by === 'claude' ? 'Claude, following the template' : 'laying the tables out as they are')}{spec.template ? row('Template', <span className="whitespace-pre-wrap">{spec.template}</span>) : null}</>
  }
}

const sentences = (s: string) => s.replace(/\s+/g, ' ').trim().split(/(?<=[.!?;:])\s+/).filter(Boolean)

/** What the assistant changed in this block, against what it was */
function ChangedNote({ block, onSeen }: { block: Block; onSeen: () => void }) {
  const c = block.changed!
  const words = !c.added && c.words !== undefined && c.words !== block.words ? diffLines(sentences(c.words), sentences(block.words)) : undefined
  const view = !c.added && (c.view ?? '') !== (block.view ?? '') ? diffLines(sentences(c.view ?? ''), sentences(block.view ?? '')) : undefined
  const line = (d: { kind: string; text: string }, i: number) => <div key={i} className={d.kind === 'add' ? 'text-emerald-700' : d.kind === 'del' ? 'text-rose-600 line-through' : 'text-slate-500'}>{d.kind === 'add' ? '+ ' : d.kind === 'del' ? '− ' : ''}{d.text}</div>
  return (
    <div className="rounded-xl bg-violet-50 p-3 text-[12.5px] ring-1 ring-violet-200" data-testid="changed-note">
      <div className="mb-1 flex items-center gap-1.5 font-semibold text-violet-900"><Sparkles size={13} /> {c.added ? 'The assistant added this block' : 'The assistant changed this block'}</div>
      {!c.added && c.title !== undefined && c.title !== block.title && <div className="text-slate-700">Renamed from “{c.title}”</div>}
      {words && <div className="mt-1"><div className="text-[11px] font-semibold uppercase tracking-wide text-violet-700">Your words</div><div className="leading-relaxed">{words.map(line)}</div></div>}
      {view && <div className="mt-1"><div className="text-[11px] font-semibold uppercase tracking-wide text-violet-700">What people see</div><div className="leading-relaxed">{view.map(line)}</div></div>}
      {c.also?.map((a, i) => <div key={i} className="text-slate-700">{a}</div>)}
      <div className="mt-2 flex gap-2">
        <button onClick={onSeen} className="rounded-lg bg-white px-2.5 py-1 text-[12px] font-semibold text-violet-800 ring-1 ring-violet-200 hover:bg-violet-100" data-testid="seen">Got it</button>
        {!c.added && (c.words !== undefined && c.words !== block.words) && <span className="self-center text-[11.5px] text-violet-700">Edit the words below if it’s not right.</span>}
      </div>
    </div>
  )
}

export function BlockPanel({ project, block, building, onChange, onDelete, onBuild }: { project: Project; block: Block; building: boolean; onChange: (b: Block) => void; onDelete: () => void; onBuild: () => void }) {
  const k = kindInfo(block.kind)
  const Icon = k.icon
  const state = blockState(project, block)
  const u = block.understanding
  const [details, setDetails] = useState(false)
  const [words, setWords] = useState(block.words)
  const [title, setTitle] = useState(block.title)
  const titleRef = useRef<HTMLInputElement>(null)
  const [view, setView] = useState(block.view ?? '')
  useEffect(() => { setWords(block.words); setTitle(block.title); setView(block.view ?? '') }, [block.id]) // eslint-disable-line react-hooks/exhaustive-deps
  // Changed from elsewhere (the assistant): show it, so typing doesn't put the old words back
  useEffect(() => { setWords(block.words) }, [block.words])
  useEffect(() => { setTitle(block.title) }, [block.title])
  useEffect(() => { setView(block.view ?? '') }, [block.view])
  // Save as the person types, without rebuilding anything
  useEffect(() => { const t = setTimeout(() => { if (words !== block.words || title !== block.title || view !== (block.view ?? '')) onChange({ ...block, words, title, view: view || undefined }) }, 350); return () => clearTimeout(t) }, [words, title, view]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!block.title || block.title === k.name) titleRef.current?.select() }, [block.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const name = valueNames(project).get(block.id)
  const avail = availableTo(project, block.id)
  const diff = u?.previous && u.previous.join('\n') !== u.summary.join('\n') ? diffLines(u.previous, u.summary) : undefined
  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-slate-200 px-4 py-3">
        <div className="flex items-center gap-2">
          <span className={`flex h-7 w-7 items-center justify-center rounded-lg ${k.color.bg} ${k.color.text} ring-1 ${k.color.ring}`}><Icon size={14} /></span>
          <select value={block.kind} onChange={(e) => onChange({ ...block, kind: e.target.value as BlockKind })} className="rounded-md bg-transparent text-[12px] font-semibold uppercase tracking-[.06em] text-slate-600 outline-none hover:bg-slate-50" title="Change the kind of block">
            {KINDS.filter((x) => (block.kind === 'foreach') === (x.kind === 'foreach')).map((x) => <option key={x.kind} value={x.kind}>{x.name}</option>)}
          </select>
          <button onClick={onDelete} className="ml-auto rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600" title="Delete this block"><Trash2 size={15} /></button>
        </div>
        <input ref={titleRef} value={title} onChange={(e) => setTitle(e.target.value)} className="mt-2 w-full rounded-lg px-1 text-[16px] font-semibold text-slate-900 outline-none hover:bg-slate-50 focus:bg-slate-50" placeholder="Name this step" />
      </div>
      <div className="min-h-0 flex-1 space-y-5 overflow-auto px-4 py-4">
        {block.changed && <ChangedNote block={block} onSeen={() => { const { changed: _, ...b } = block; onChange(b) }} />}
        <div>
          <span className={label}>In your words</span>
          <textarea value={words} onChange={(e) => setWords(e.target.value)} placeholder={k.placeholder} className="min-h-[130px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-[13px] leading-relaxed outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100" data-testid="words" />
          <p className="mt-1 text-[11.5px] text-slate-400">{block.kind === 'foreach' ? 'Drag the blocks that repeat into this box. ' : ''}Your words are what the tool follows. Claude reads them when you build.</p>
          {!block.parent && (
            <div className="mt-3">
              <span className={label}>What people see in the app</span>
              <textarea value={view} onChange={(e) => setView(e.target.value)} placeholder={'Optional: what the screen for this step shows, e.g. “the exceptions first, in red, with the invoice beside them; totals at the top”.'} className="min-h-[64px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-[12.5px] leading-relaxed outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100" data-testid="view-words" />
            </div>
          )}
        </div>

        <div>
          <div className="mb-1 flex items-center gap-2">
            <span className={`${label} mb-0`}>Claude’s understanding</span>
            <span className="ml-auto inline-flex items-center gap-1 text-[11.5px]">
              {building ? <><Loader2 size={12} className="animate-spin text-indigo-500" /> <span className="text-indigo-600">Reading…</span></>
                : state === 'built' ? <><CheckCircle2 size={12} className="text-emerald-500" /> <span className="text-emerald-700">Up to date</span></>
                  : state === 'stale' ? <><CircleDashed size={12} className="text-amber-500" /> <span className="text-amber-700">Changed since built</span></>
                    : <><CircleDashed size={12} className="text-slate-400" /> <span className="text-slate-500">Not built</span></>}
            </span>
          </div>
          {state !== 'built' && !building && (
            <button onClick={onBuild} className="mb-2 inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[12.5px] font-semibold text-white hover:bg-indigo-700" data-testid="build-block"><Wand2 size={13} /> {u ? 'Rebuild from your words' : 'Build this block'}</button>
          )}
          {u ? (
            <div className={`space-y-3 ${state === 'stale' ? 'opacity-60' : ''}`}>
              <ul className="space-y-1.5 text-[13px] leading-relaxed text-slate-800" data-testid="summary">{u.summary.map((s, i) => <li key={i} className="flex gap-2"><ArrowRight size={13} className="mt-1 shrink-0 text-indigo-400" />{s}</li>)}</ul>
              {diff && (
                <div className="rounded-xl bg-slate-50 p-3 ring-1 ring-slate-200" data-testid="diff">
                  <div className="mb-1 text-[11.5px] font-semibold text-slate-600">What changed in the last rebuild</div>
                  {diff.filter((d) => d.kind !== 'same').map((d, i) => <div key={i} className={`text-[12px] leading-relaxed ${d.kind === 'add' ? 'text-emerald-800' : 'text-rose-700 line-through decoration-rose-300'}`}>{d.kind === 'add' ? '+ ' : '− '}{d.text}</div>)}
                </div>
              )}
              {u.cannot.length > 0 && (
                <div className="rounded-xl bg-amber-50 p-3 ring-1 ring-amber-200" data-testid="cannot">
                  <div className="mb-1 flex items-center gap-1.5 text-[12px] font-semibold text-amber-900"><AlertTriangle size={13} /> What this block can’t do</div>
                  <ul className="space-y-1 text-[12.5px] leading-relaxed text-amber-900">{u.cannot.map((s, i) => <li key={i}>{s}</li>)}</ul>
                </div>
              )}
              {u.assumptions.length > 0 && (
                <div className="rounded-xl bg-sky-50/70 p-3 ring-1 ring-sky-100">
                  <div className="mb-1 flex items-center gap-1.5 text-[12px] font-semibold text-sky-900"><Lightbulb size={13} /> Choices Claude made where your words were open</div>
                  <ul className="space-y-1 text-[12.5px] leading-relaxed text-sky-900">{u.assumptions.map((s, i) => <li key={i}>{s}</li>)}</ul>
                  <p className="mt-1.5 text-[11.5px] text-sky-700">To change one, say what you want in your words above and rebuild.</p>
                </div>
              )}
              <div>
                <button onClick={() => setDetails(!details)} className="inline-flex items-center gap-1 text-[12px] font-medium text-slate-500 hover:text-slate-700">{details ? <ChevronDown size={13} /> : <ChevronRight size={13} />} Exactly what the app follows</button>
                {details && <div className="mt-1 divide-y divide-slate-100 rounded-xl bg-white px-3 py-1 ring-1 ring-slate-200">{<SpecDetails spec={u.spec} />}</div>}
              </div>
            </div>
          ) : !building && <p className="text-[12.5px] text-slate-500">Not built yet. When you build, Claude writes back what this block will do, so you can check it understood you.</p>}
        </div>

        <div className="text-[12px] text-slate-500">
          <span className={label}>Connections</span>
          <p>Later blocks refer to this block’s result as <code className="rounded bg-slate-100 px-1 text-slate-700">{name}</code>.</p>
          {avail.length > 0 ? (
            <p className="mt-1">It can use: {avail.map((a) => <code key={a.name} className="mr-1 rounded bg-slate-100 px-1 text-slate-700" title={`${a.title}: ${shapeText(a.shape)}`}>{a.name}</code>)}</p>
          ) : <p className="mt-1">Nothing comes before it. Draw an arrow into it to give it something to work with.</p>}
        </div>
      </div>
    </div>
  )
}

export function EdgePanel({ project, edge, onChange, onDelete }: { project: Project; edge: Edge; onChange: (e: Edge) => void; onDelete: () => void }) {
  const from = project.blocks.find((b) => b.id === edge.from)
  const to = project.blocks.find((b) => b.id === edge.to)
  const paths = from?.understanding?.spec.kind === 'branch' ? from.understanding.spec.paths : []
  const [lab, setLab] = useState(edge.label ?? '')
  useEffect(() => setLab(edge.label ?? ''), [edge.id]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="space-y-4 p-4">
      <div className="text-[13px] text-slate-700"><b>{from?.title}</b> → <b>{to?.title}</b></div>
      {from?.kind === 'branch' ? (
        <div>
          <span className={label}>Path name</span>
          <input value={lab} onChange={(e) => setLab(e.target.value)} onBlur={() => onChange({ ...edge, label: lab.trim() || undefined })} list="paths" className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-[13px] outline-none focus:border-indigo-400" placeholder="e.g. Exception" />
          <datalist id="paths">{paths.map((p) => <option key={p} value={p} />)}</datalist>
          <p className="mt-1 text-[11.5px] text-slate-400">The run follows this arrow when the branch goes this way.</p>
        </div>
      ) : <p className="text-[12.5px] text-slate-500">What “{from?.title}” produces flows to “{to?.title}”.</p>}
      <button onClick={onDelete} className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium text-rose-600 hover:bg-rose-50"><Trash2 size={13} /> Remove arrow</button>
    </div>
  )
}

export function ConnectorsNote() {
  const servers = [...new Set(DECLARED.map((d) => d.server))]
  return <p className="text-[11.5px] text-slate-400">Connected apps Flowbuild can use: {servers.join(', ')}. Others can be added.</p>
}
