import { Bot, Database, FileOutput, GitBranch, Repeat, Terminal, UserCheck, Wrench, type LucideIcon } from 'lucide-react'
import type { Kind } from './model'

export interface KindInfo {
  kind: Kind
  name: string
  about: string
  icon: LucideIcon
  color: { bg: string; text: string; ring: string; solid: string }
}

export const KINDS: KindInfo[] = [
  { kind: 'input', name: 'Input', about: 'What comes in: files, a form, a message, a trigger', icon: Database, color: { bg: 'bg-sky-50', text: 'text-sky-700', ring: 'ring-sky-200', solid: '#0284c7' } },
  { kind: 'ai', name: 'AI step', about: 'Claude reads, judges, extracts or writes, from a prompt', icon: Bot, color: { bg: 'bg-violet-50', text: 'text-violet-700', ring: 'ring-violet-200', solid: '#7c3aed' } },
  { kind: 'tool', name: 'Tool / connector', about: 'Search the web, read a system, send an email, call an API', icon: Wrench, color: { bg: 'bg-amber-50', text: 'text-amber-700', ring: 'ring-amber-200', solid: '#d97706' } },
  { kind: 'code', name: 'Rule / code', about: 'Exact logic: match, calculate, filter, no judgement', icon: Terminal, color: { bg: 'bg-emerald-50', text: 'text-emerald-700', ring: 'ring-emerald-200', solid: '#059669' } },
  { kind: 'branch', name: 'Decision', about: 'Goes one way or another', icon: GitBranch, color: { bg: 'bg-orange-50', text: 'text-orange-700', ring: 'ring-orange-200', solid: '#ea580c' } },
  { kind: 'loop', name: 'For each', about: 'Repeats the steps inside it for every item', icon: Repeat, color: { bg: 'bg-slate-100', text: 'text-slate-700', ring: 'ring-slate-300', solid: '#475569' } },
  { kind: 'human', name: 'Person checks', about: 'Someone reviews, decides or approves', icon: UserCheck, color: { bg: 'bg-rose-50', text: 'text-rose-700', ring: 'ring-rose-200', solid: '#e11d48' } },
  { kind: 'output', name: 'Output', about: 'What comes out: a document, a table, a message', icon: FileOutput, color: { bg: 'bg-indigo-50', text: 'text-indigo-700', ring: 'ring-indigo-200', solid: '#4f46e5' } },
]

export const kindInfo = (k: Kind): KindInfo => KINDS.find((x) => x.kind === k) ?? KINDS[1]
