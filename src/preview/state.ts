import type { OutputDoc } from '../build/design'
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
  setItemStatus: (wfId: string, itemId: string, status: ItemStatus) => void
  editItem: (wfId: string, itemId: string, patch: Partial<Item>) => void
  generate: (wf: SpecWorkflow, output: SpecBlock) => void
  downloadOutput: (wf: SpecWorkflow, output: SpecBlock) => void
  send: (wf: SpecWorkflow, connector: SpecBlock) => void
  markSent: (wfId: string, connectorId: string) => void
  browse: (wf: SpecWorkflow, connector: SpecBlock) => void
  toast: (msg: string) => void
  generating: Record<string, boolean>
}

export const AppContext = createContext<AppCtx | null>(null)
export const useApp = () => useContext(AppContext)!

export const firstResultPage = (wf: SpecWorkflow): SpecPage | undefined => wf.pages.find((p) => p.kind !== 'upload')
export const uploadPage = (wf: SpecWorkflow): SpecPage | undefined => wf.pages.find((p) => p.kind === 'upload')
