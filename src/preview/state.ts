import type { GradeResult, StepTrace } from '../build/steps'
import type { OutputDoc, SampleKit } from '../build/design'
import { createContext, useContext } from 'react'
import type { AppSpec, SpecBlock, SpecPage, SpecWorkflow } from '../build/spec'
import type { Item, ItemStatus } from '../build/sampleData'

export interface WfState {
  files: string[]
  status: 'empty' | 'ready' | 'running' | 'done'
  items: Item[]
  generated: Record<string, number>
  sent: Record<string, number>
  decisionPath?: string
  runAt?: number
  /** Where the current results came from */
  source?: 'files' | 'sample'
  /** One-line summary of the results (from Claude) */
  summary?: string
  /** Text of the first uploaded file, for the document panel */
  docPreview?: { name: string; text: string }
  /** Why the run fell back to sample results, if it did */
  runNote?: string
  /** Expected documents Claude found missing */
  missing?: string[]
  /** Outputs written by Claude, by output block id */
  docs?: Record<string, OutputDoc>
  /** Named figures Claude reported on the last run (bank balance, test results…) */
  figures?: Record<string, string>
  /** Per-section state such as sign-offs */
  ui?: Record<string, unknown>
  /** Sample files Claude regenerated in the preview (override the build's) */
  sampleKit?: SampleKit
  /** What each step did on the last step-by-step run */
  trace?: StepTrace[]
  /** The last run on Claude's sample files, checked against their answer key */
  grade?: { status: 'checking' | 'done' | 'error'; result?: GradeResult; error?: string }
}

/** Built-in subject templates only apply when neither Claude's design nor real files drive the results. */
export const templateOf = (wf: { domain: string; design?: unknown }, s?: WfState) => (wf.design || s?.source === 'files' ? 'generic' : wf.domain)

export type Route = { kind: 'home' } | { kind: 'page'; pageId: string } | { kind: 'outputs'; wfId: string }

export interface AppCtx {
  spec: AppSpec
  state: Record<string, WfState>
  route: Route
  go: (r: Route) => void
  addFiles: (wfId: string, files: (string | File)[]) => void
  removeFile: (wfId: string, name: string) => void
  run: (wfId: string) => void
  finishRun: (target: Route) => void
  setUi: (wfId: string, key: string, value: unknown) => void
  setItemStatus: (wfId: string, itemId: string, status: ItemStatus) => void
  editItem: (wfId: string, itemId: string, patch: Partial<Item>) => void
  generate: (wf: SpecWorkflow, output: SpecBlock) => void
  downloadOutput: (wf: SpecWorkflow, output: SpecBlock) => void
  send: (wf: SpecWorkflow, connector: SpecBlock) => void
  markSent: (wfId: string, connectorId: string) => void
  browse: (wf: SpecWorkflow, connector: SpecBlock) => void
  toast: (msg: string) => void
  generating: Record<string, boolean>
  /** Claude's sample input files for a workflow */
  kitFor: (wf: SpecWorkflow) => SampleKit | undefined
  addKitFiles: (wf: SpecWorkflow) => void
  downloadSample: (wf: SpecWorkflow, name: string) => void
  regenerateSamples: (wf: SpecWorkflow) => void
  /** Progress of Claude writing sample files, by workflow id (absent when idle) */
  regenerating: Record<string, string | undefined>
  canGenerate: boolean
}

export const AppContext = createContext<AppCtx | null>(null)
export const useApp = () => useContext(AppContext)!

const isUploadPage = (p: SpecPage) => p.kind === 'upload' || (p.kind === 'composed' && !!p.sections?.some((s) => s.type === 'upload'))
export const firstResultPage = (wf: SpecWorkflow): SpecPage | undefined => wf.pages.find((p) => !isUploadPage(p))
export const uploadPage = (wf: SpecWorkflow): SpecPage | undefined => wf.pages.find(isUploadPage)
/** True when one of Claude's pages already hosts the outputs (so no separate Outputs page is needed). */
export const outputsOnPage = (wf: SpecWorkflow) => wf.pages.some((p) => p.sections?.some((s) => s.type === 'outputs'))
