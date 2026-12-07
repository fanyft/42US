import { Bot, Calculator, ClipboardCheck, FileOutput, FileUp, GitBranch, Repeat, Send, UserRound, type LucideIcon } from 'lucide-react'
import type { BlockKind } from './model'

export interface KindInfo {
  kind: BlockKind
  name: string
  icon: LucideIcon
  /** One line for the palette */
  line: string
  /** Shown in an empty words box */
  placeholder: string
  /** Does the run stop here for a person? */
  waits: boolean
  color: { bg: string; ring: string; text: string; dot: string }
}

export const KINDS: KindInfo[] = [
  {
    kind: 'data', name: 'Data in', icon: FileUp, waits: true,
    line: 'Files or a spreadsheet come into the run',
    placeholder: 'e.g. Upload the sample selections (Excel, one row per item), or: upload the invoices as PDFs.',
    color: { bg: 'bg-sky-50', ring: 'ring-sky-200', text: 'text-sky-700', dot: 'bg-sky-500' },
  },
  {
    kind: 'person', name: 'Person input', icon: UserRound, waits: true,
    line: 'Someone chooses, enters or confirms; the run waits',
    placeholder: 'e.g. Let me pick which columns of the selections to vouch, and enter the materiality threshold.',
    color: { bg: 'bg-violet-50', ring: 'ring-violet-200', text: 'text-violet-700', dot: 'bg-violet-500' },
  },
  {
    kind: 'claude', name: 'Claude works', icon: Bot, waits: false,
    line: 'Claude reads, extracts, judges or writes',
    placeholder: 'e.g. Read the invoice and find each chosen field. Say where it was found and whether it agrees.',
    color: { bg: 'bg-amber-50', ring: 'ring-amber-200', text: 'text-amber-800', dot: 'bg-amber-500' },
  },
  {
    kind: 'rule', name: 'Exact rule', icon: Calculator, waits: false,
    line: 'A calculation, match, filter or sample size, done exactly',
    placeholder: 'e.g. Difference = invoice amount − selection amount. Flag it when the difference is more than $1.',
    color: { bg: 'bg-emerald-50', ring: 'ring-emerald-200', text: 'text-emerald-700', dot: 'bg-emerald-500' },
  },
  {
    kind: 'branch', name: 'Branch', icon: GitBranch, waits: false,
    line: 'Goes one way or another',
    placeholder: 'e.g. If any field is flagged, go to "Exception"; otherwise "Clean".',
    color: { bg: 'bg-orange-50', ring: 'ring-orange-200', text: 'text-orange-700', dot: 'bg-orange-500' },
  },
  {
    kind: 'foreach', name: 'For each', icon: Repeat, waits: false,
    line: 'A box: the blocks inside repeat for every item',
    placeholder: 'e.g. For each selection (one row of the selections).',
    color: { bg: 'bg-slate-50', ring: 'ring-slate-300', text: 'text-slate-700', dot: 'bg-slate-500' },
  },
  {
    kind: 'send', name: 'Send and wait', icon: Send, waits: true,
    line: 'Something goes out; the run waits for the reply',
    placeholder: 'e.g. Send each confirmation letter to the customer and wait for the signed reply.',
    color: { bg: 'bg-cyan-50', ring: 'ring-cyan-200', text: 'text-cyan-700', dot: 'bg-cyan-500' },
  },
  {
    kind: 'review', name: 'Review', icon: ClipboardCheck, waits: true,
    line: 'Tickmarks, exceptions, notes and sign-off',
    placeholder: 'e.g. I review each result: ✓ agreed, X exception, ? follow up. I sign off at the end.',
    color: { bg: 'bg-rose-50', ring: 'ring-rose-200', text: 'text-rose-700', dot: 'bg-rose-500' },
  },
  {
    kind: 'output', name: 'Output', icon: FileOutput, waits: false,
    line: 'A workpaper, memo or letter, in your template',
    placeholder: 'e.g. A Word workpaper: purpose, procedure, the results table with tickmarks, and a conclusion.',
    color: { bg: 'bg-indigo-50', ring: 'ring-indigo-200', text: 'text-indigo-700', dot: 'bg-indigo-500' },
  },
]

export const kindInfo = (k: BlockKind): KindInfo => KINDS.find((i) => i.kind === k)!
