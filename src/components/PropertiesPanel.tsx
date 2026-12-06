import { useState } from 'react'
import { ArrowRight, ArrowUpCircle, Check, Copy, GraduationCap, Plus, FileText, Layers, Loader2, MessageCircleQuestion, Pencil, Spline, Trash2, Wand2, X } from 'lucide-react'
import type { AppEdge, BlockNode, HeadingNode, Project } from '../types'
import { isBlock } from '../types'
import { BLOCKS } from '../lib/blocks'
import type { AIProvider, AIResponse, Proposal } from '../ai/types'
import { AutoTextarea, Label, RichText } from './ui'
import { useSkills } from './skillsContext'
import { SKILL_BLOCKS, latest } from '../lib/skills'
import type { Workflow } from '../lib/graph'
import { SpecEditor } from './SpecEditor'

interface Props {
  project: Project
  selectedNode?: BlockNode | HeadingNode
  selectedEdge?: AppEdge
  workflows: Workflow[]
  provider: AIProvider
  onUpdateBlock: (id: string, patch: Partial<BlockNode['data']>, field: string) => void
  onUpdateHeading: (id: string, text: string) => void
  onUpdateEdge: (id: string, label: string) => void
  onDeleteEdge: (id: string) => void
  onDuplicate: (id: string) => void
  onDelete: (id: string) => void
  onApplyProposal: (p: Proposal) => void
  onSelect: (id: string) => void
  onOpenInstructions: () => void
  /** The saved brief, decision log and the block's surroundings, for "Improve with AI" */
  improveContext?: (blockId: string) => string | undefined
  /** Records an accepted or discarded suggestion in the decision log */
  onLogSuggestion?: (kind: 'accepted' | 'rejected', proposal: Proposal) => void
}

export default function PropertiesPanel(p: Props) {
  if (p.selectedEdge) return <EdgeProps {...p} edge={p.selectedEdge} />
  if (p.selectedNode && isBlock(p.selectedNode)) return <BlockProps key={p.selectedNode.id} {...p} node={p.selectedNode} />
  if (p.selectedNode) return <HeadingProps {...p} node={p.selectedNode as HeadingNode} />
  return <Overview {...p} />
}

function BlockProps({ node, project, provider, onUpdateBlock, onDuplicate, onDelete, onApplyProposal, onSelect, improveContext, onLogSuggestion }: Props & { node: BlockNode }) {
  const def = BLOCKS[node.data.type]
  const Icon = def.icon
  const [improving, setImproving] = useState(false)
  const [result, setResult] = useState<AIResponse | null>(null)
  const d = node.data
  const set = (patch: Partial<BlockNode['data']>, field: string) => onUpdateBlock(node.id, patch, field)
  const setField = (k: string, v: string) => set({ fields: { ...d.fields, [k]: v } }, `f.${k}`)

  const improve = async () => {
    setImproving(true)
    setResult(null)
    try {
      setResult(await provider.improveBlock({ project, blockId: node.id, context: improveContext?.(node.id) }))
    } catch (e) {
      setResult({ text: `The AI could not respond: ${(e as Error).message}` })
    } finally {
      setImproving(false)
    }
  }

  const byId = new Map(project.nodes.filter(isBlock).map((n) => [n.id, n]))
  const ins = project.edges.filter((e) => e.target === node.id && byId.has(e.source))
  const outs = project.edges.filter((e) => e.source === node.id && byId.has(e.target))
  const change = result?.proposal?.actions.find((a) => a.kind === 'updateBlock' && a.id === node.id) ?? result?.proposal?.actions.find((a) => a.kind === 'updateBlock')
  // follow-on changes Claude proposes to other blocks so the workflow stays consistent
  const others = (result?.proposal?.actions ?? []).filter((a): a is Extract<typeof a, { kind: 'updateBlock' }> => a.kind === 'updateBlock' && a !== change)

  return (
    <div className="animate-fade-in space-y-5 p-4">
      <div className="flex items-center gap-2.5">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl" style={{ background: def.tint, color: def.color }}>
          <Icon size={18} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[11px] font-semibold uppercase tracking-[.08em]" style={{ color: def.color }}>
            {def.label}
          </div>
          <div className="truncate text-[12px] text-slate-500">{def.short}</div>
        </div>
        <button title="Duplicate" onClick={() => onDuplicate(node.id)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100">
          <Copy size={15} />
        </button>
        <button title="Delete" onClick={() => onDelete(node.id)} className="rounded-lg p-2 text-slate-500 hover:bg-red-50 hover:text-red-600">
          <Trash2 size={15} />
        </button>
      </div>

      <div>
        <Label>{node.data.type === 'ui' ? 'Page name' : node.data.type === 'decision' ? 'Decision name' : 'Name'}</Label>
        <input
          value={d.name}
          onChange={(e) => set({ name: e.target.value }, 'name')}
          className="w-full rounded-xl border border-slate-200 px-3 py-2 text-[14px] font-semibold text-slate-900 transition focus:border-indigo-400 focus:outline-none focus:ring-4 focus:ring-indigo-100"
        />
      </div>

      <div>
        <Label>{def.instructionsLabel}</Label>
        <AutoTextarea minRows={4} value={d.instructions} placeholder={def.instructionsPlaceholder} onChange={(e) => set({ instructions: e.target.value }, 'instructions')} />
        <button
          onClick={improve}
          disabled={improving}
          className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl border border-indigo-200 bg-gradient-to-r from-indigo-50 to-violet-50 px-3 py-2 text-[12.5px] font-semibold text-indigo-700 transition hover:from-indigo-100 hover:to-violet-100 disabled:opacity-70"
        >
          {improving ? <Loader2 size={15} className="animate-spin" /> : <Wand2 size={15} />}
          {improving ? 'Thinking…' : 'Improve with AI'}
        </button>
        {result && (
          <div className="mt-2 animate-fade-in rounded-xl border border-indigo-100 bg-white p-3 shadow-card">
            <div className="text-[12.5px] leading-relaxed text-slate-600">
              <RichText text={result.text} />
            </div>
            {change && change.kind === 'updateBlock' && (
              <div className="mt-2.5 space-y-2">
                {change.changes.instructions !== undefined && <Diff label="Instructions" before={d.instructions} after={change.changes.instructions} />}
                {change.changes.fields &&
                  Object.entries(change.changes.fields).map(([k, v]) => (
                    <Diff key={k} label={def.fields.find((f) => f.key === k)?.label ?? k} before={d.fields[k] ?? ''} after={v} />
                  ))}
                {others.map((o) => {
                  const other = byId.get(o.id)
                  if (!other) return null
                  return (
                    <div key={o.id} className="rounded-lg border border-amber-200 bg-amber-50/50 p-2">
                      <div className="mb-1 text-[11px] font-semibold text-amber-800">Also changes “{other.data.name}” so the workflow stays consistent</div>
                      {o.changes.instructions !== undefined && <Diff label="Instructions" before={other.data.instructions} after={o.changes.instructions} />}
                      {o.changes.considerations !== undefined && <Diff label="Considerations" before={other.data.considerations ?? ''} after={o.changes.considerations} />}
                      {o.changes.fields && Object.entries(o.changes.fields).map(([k, v]) => <Diff key={k} label={BLOCKS[other.data.type].fields.find((f) => f.key === k)?.label ?? k} before={other.data.fields[k] ?? ''} after={v} />)}
                    </div>
                  )
                })}
                <div className="flex gap-2 pt-1">
                  <button
                    onClick={() => {
                      onApplyProposal(result.proposal!)
                      onLogSuggestion?.('accepted', result.proposal!)
                      setResult(null)
                    }}
                    className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-indigo-700"
                  >
                    <Check size={14} /> Apply
                  </button>
                  <button
                    onClick={() => {
                      onLogSuggestion?.('rejected', result.proposal!)
                      setResult(null)
                    }}
                    className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-medium text-slate-600 hover:bg-slate-100"
                  >
                    <X size={14} /> Discard
                  </button>
                </div>
              </div>
            )}
            {!change && (
              <button onClick={() => setResult(null)} className="mt-2 text-[12px] font-medium text-slate-500 hover:text-slate-700">
                Dismiss
              </button>
            )}
          </div>
        )}
      </div>

      <SpecEditor node={node} project={project} set={(spec) => set({ spec }, 'spec')} />

      {def.fields.map((f) =>
        f.options ? (
          <div key={f.key}>
            <Label>{f.label}</Label>
            <div className="flex flex-wrap gap-1.5">
              {f.options.map((o) => (
                <button
                  key={o}
                  onClick={() => setField(f.key, d.fields[f.key] === o ? '' : o)}
                  className={`rounded-lg border px-2.5 py-1 text-[12px] font-medium transition ${d.fields[f.key] === o ? 'border-emerald-300 bg-emerald-50 text-emerald-700' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}
                >
                  {o}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div key={f.key}>
            <Label hint="optional">{f.label}</Label>
            <AutoTextarea minRows={f.rows ?? 1} value={d.fields[f.key] ?? ''} placeholder={f.placeholder} onChange={(e) => setField(f.key, e.target.value)} />
          </div>
        ),
      )}

      <div>
        <Label hint="optional">Additional considerations</Label>
        <AutoTextarea minRows={2} value={d.considerations ?? ''} placeholder="Edge cases, rules, things the AI should keep in mind…" onChange={(e) => set({ considerations: e.target.value }, 'considerations')} />
      </div>

      {SKILL_BLOCKS.includes(d.type) && <BlockSkills node={node} />}

      {(ins.length > 0 || outs.length > 0) && (
        <div>
          <Label>Connections</Label>
          <div className="space-y-1">
            {ins.map((e) => (
              <ConnRow key={e.id} dir="from" node={byId.get(e.source)!} label={e.label as string | undefined} onClick={() => onSelect(e.source)} />
            ))}
            {outs.map((e) => (
              <ConnRow key={e.id} dir="to" node={byId.get(e.target)!} label={e.label as string | undefined} onClick={() => onSelect(e.target)} />
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

/** The skills a block uses: pinned versions, updates, add / remove, save the block as a skill. */
function BlockSkills({ node }: { node: BlockNode }) {
  const api = useSkills()
  const [picking, setPicking] = useState(false)
  if (!api) return null
  const refs = node.data.skills ?? []
  const byId = new Map(api.library.map((k) => [k.id, k]))
  const available = api.library.filter((k) => !refs.some((r) => r.skillId === k.id))
  return (
    <div>
      <Label hint="optional">Skills</Label>
      {refs.length === 0 && <p className="mb-2 text-[12px] leading-relaxed text-slate-500">Reusable expertise this step follows: a procedure, rules and reference files. Drag one from the library onto the block, or add it here.</p>}
      <div className="space-y-1.5">
        {refs.map((r) => {
          const lib = byId.get(r.skillId)
          const newer = lib && latest(lib).version > r.version ? latest(lib) : undefined
          return (
            <div key={r.skillId} className="rounded-xl border border-violet-200 bg-violet-50/50 px-2.5 py-2">
              <div className="flex items-center gap-2">
                <GraduationCap size={15} className="shrink-0 text-violet-600" />
                <button onClick={() => lib && api.open(r.skillId)} disabled={!lib} className="min-w-0 flex-1 truncate text-left text-[12.5px] font-medium text-slate-800 hover:underline disabled:no-underline" title={lib ? 'Open the skill' : 'This skill is no longer in your library; the block keeps its copy'}>
                  {r.name}
                </button>
                <span className="shrink-0 rounded bg-white px-1.5 text-[10.5px] font-medium text-violet-700" title="The block uses exactly this version until you update it">
                  v{r.version}
                </span>
                <button onClick={() => api.detach(node.id, r.skillId)} title="Remove from this block" className="rounded p-0.5 text-slate-400 hover:bg-white hover:text-red-600">
                  <X size={13} />
                </button>
              </div>
              {newer && (
                <button onClick={() => api.updatePin(node.id, r.skillId)} className="mt-1.5 flex items-center gap-1 text-[11.5px] font-medium text-violet-700 hover:underline">
                  <ArrowUpCircle size={13} /> Update to v{newer.version}
                  {newer.note ? ` (${newer.note})` : ''}
                </button>
              )}
            </div>
          )
        })}
      </div>
      <div className="relative mt-2 flex flex-wrap gap-1.5">
        <button onClick={() => setPicking((x) => !x)} disabled={!available.length} title={available.length ? 'Use a skill from your library' : 'No other skills in your library yet'} className="flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[12px] font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50">
          <Plus size={13} /> Add skill
        </button>
        <button onClick={() => api.saveBlockAsSkill(node.id)} title="Turn this block's instructions into a reusable skill" className="flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[12px] font-medium text-slate-600 hover:bg-slate-50">
          <GraduationCap size={13} /> Save as skill
        </button>
        {picking && (
          <>
            <div className="fixed inset-0 z-30" onClick={() => setPicking(false)} />
            <div className="absolute left-0 top-8 z-40 max-h-64 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white p-1 shadow-pop">
              {available.map((k) => {
                const v = latest(k)
                return (
                  <button
                    key={k.id}
                    onClick={() => {
                      setPicking(false)
                      api.attach(node.id, k.id)
                    }}
                    className="block w-full rounded-lg px-2.5 py-1.5 text-left hover:bg-violet-50"
                  >
                    <span className="block text-[12.5px] font-medium text-slate-800">
                      {v.title} <span className="text-[10.5px] font-normal text-slate-400">v{v.version}</span>
                    </span>
                    {v.description && <span className="line-clamp-2 block text-[11px] text-slate-500">{v.description}</span>}
                  </button>
                )
              })}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function ConnRow({ dir, node, label, onClick }: { dir: 'from' | 'to'; node: BlockNode; label?: string; onClick: () => void }) {
  const def = BLOCKS[node.data.type]
  return (
    <button onClick={onClick} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12.5px] hover:bg-slate-50">
      <span className="w-9 text-[11px] text-slate-400">{dir}</span>
      <span className="h-2 w-2 rounded-full" style={{ background: def.color }} />
      <span className="flex-1 truncate font-medium text-slate-700">{node.data.name}</span>
      {label && <span className="rounded bg-slate-100 px-1.5 text-[11px] text-slate-500">{label}</span>}
      <ArrowRight size={13} className="text-slate-300" />
    </button>
  )
}

function Diff({ label, before, after }: { label: string; before: string; after: string }) {
  return (
    <div className="rounded-lg bg-slate-50 p-2">
      <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-wide text-slate-400">{label}</div>
      {before && <div className="mb-1 text-[12px] leading-snug text-slate-400 line-through decoration-slate-300">{before}</div>}
      <div className="text-[12px] leading-snug text-slate-800">
        <span className="rounded bg-green-100/70 px-0.5">{after}</span>
      </div>
    </div>
  )
}

function HeadingProps({ node, onUpdateHeading, onDelete, workflows }: Props & { node: HeadingNode }) {
  const wf = workflows.find((w) => w.heading?.id === node.id)
  return (
    <div className="animate-fade-in space-y-4 p-4">
      <div className="flex items-center gap-2.5">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
          <Layers size={18} />
        </span>
        <div className="flex-1">
          <div className="text-[11px] font-semibold uppercase tracking-[.08em] text-indigo-600">Workflow label</div>
          <div className="text-[12px] text-slate-500">{wf ? `Labels ${wf.ordered.length} blocks below it` : 'Place it just above a workflow'}</div>
        </div>
        <button title="Delete" onClick={() => onDelete(node.id)} className="rounded-lg p-2 text-slate-500 hover:bg-red-50 hover:text-red-600">
          <Trash2 size={15} />
        </button>
      </div>
      <div>
        <Label>Label</Label>
        <input
          value={node.data.text}
          onChange={(e) => onUpdateHeading(node.id, e.target.value)}
          className="w-full rounded-xl border border-slate-200 px-3 py-2 text-[14px] font-semibold focus:border-indigo-400 focus:outline-none focus:ring-4 focus:ring-indigo-100"
        />
      </div>
    </div>
  )
}

function EdgeProps({ edge, project, onUpdateEdge, onDeleteEdge }: Props & { edge: AppEdge }) {
  const s = project.nodes.find((n) => n.id === edge.source) as BlockNode | undefined
  const t = project.nodes.find((n) => n.id === edge.target) as BlockNode | undefined
  // labels that mean something to the app: the page's actions, or the decision rule's paths
  const choices = s?.data.type === 'ui' ? (s.data.spec?.page?.actions.map((a) => a.label) ?? []) : s?.data.type === 'decision' ? [s.data.spec?.rule?.then, s.data.spec?.rule?.else].filter((x): x is string => !!x) : []
  return (
    <div className="animate-fade-in space-y-4 p-4">
      <div className="flex items-center gap-2.5">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-100 text-slate-600">
          <Spline size={18} />
        </span>
        <div className="flex-1 text-[13px] font-semibold text-slate-800">Connection</div>
        <button title="Delete" onClick={() => onDeleteEdge(edge.id)} className="rounded-lg p-2 text-slate-500 hover:bg-red-50 hover:text-red-600">
          <Trash2 size={15} />
        </button>
      </div>
      <div className="flex items-center gap-2 rounded-xl bg-slate-50 p-3 text-[12.5px] font-medium text-slate-700">
        <span className="truncate">{s?.data.name}</span>
        <ArrowRight size={14} className="shrink-0 text-slate-400" />
        <span className="truncate">{t?.data.name}</span>
      </div>
      <div>
        <Label hint="optional">Label</Label>
        <input
          value={(edge.label as string) ?? ''}
          placeholder="e.g. Yes, No, Approved"
          onChange={(e) => onUpdateEdge(edge.id, e.target.value)}
          className="w-full rounded-xl border border-slate-200 px-3 py-2 text-[13px] focus:border-indigo-400 focus:outline-none focus:ring-4 focus:ring-indigo-100"
        />
        {choices.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {choices.map((c) => (
              <button key={c} onClick={() => onUpdateEdge(edge.id, edge.label === c ? '' : c)} className={`rounded-lg border px-2 py-0.5 text-[12px] ${edge.label === c ? 'border-indigo-300 bg-indigo-50 text-indigo-700' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
                {c}
              </button>
            ))}
          </div>
        )}
        <p className="mt-1.5 text-[11.5px] leading-snug text-slate-400">
          {s?.data.type === 'ui'
            ? 'Label it with one of the page’s actions to send only the results that got that action along this connection; leave it empty to send all of them.'
            : s?.data.type === 'decision'
              ? 'The decision’s rule names the path it takes by this label.'
              : 'Labels help describe the flow.'}
        </p>
      </div>
    </div>
  )
}

function Overview({ project, workflows, onOpenInstructions }: Props) {
  const blocks = project.nodes.filter(isBlock)
  return (
    <div className="animate-fade-in space-y-5 p-4">
      <div>
        <div className="text-[11px] font-semibold uppercase tracking-[.08em] text-slate-400">Application</div>
        <div className="mt-1 text-[16px] font-semibold text-slate-900">{project.appName}</div>
      </div>
      <div className="grid grid-cols-3 gap-2">
        {[
          ['Workflows', workflows.length],
          ['Blocks', blocks.length],
          ['Pages', blocks.filter((b) => b.data.type === 'ui').length],
        ].map(([k, v]) => (
          <div key={k} className="rounded-xl border border-slate-200 bg-slate-50/60 px-3 py-2.5">
            <div className="text-[18px] font-semibold text-slate-900">{v}</div>
            <div className="text-[11.5px] text-slate-500">{k}</div>
          </div>
        ))}
      </div>
      <button onClick={onOpenInstructions} className="group block w-full rounded-xl border border-slate-200 p-3 text-left transition hover:border-indigo-300 hover:bg-indigo-50/30">
        <div className="flex items-center gap-2 text-[12px] font-semibold text-slate-700">
          <FileText size={14} className="text-indigo-500" /> App instructions
          <Pencil size={12} className="ml-auto text-slate-400 group-hover:text-indigo-500" />
        </div>
        <p className="mt-1.5 line-clamp-4 text-[12.5px] leading-relaxed text-slate-500">
          {project.appInstructions || 'Describe what the application is for, who uses it and any design or security preferences.'}
        </p>
      </button>
      <div className="rounded-xl bg-slate-50 p-3 text-[12px] leading-relaxed text-slate-500">
        <div className="mb-1 flex items-center gap-1.5 font-semibold text-slate-600">
          <MessageCircleQuestion size={14} /> Tips
        </div>
        Select a block to edit it. Drag from a block’s right or bottom dot to connect it. Use the AI tab to change the flowchart by describing what you want.
      </div>
    </div>
  )
}
