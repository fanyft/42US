import type { Domain, SpecPage, SpecWorkflow } from './spec'
import type { CategoryTone, ItemSource } from './design'
import type { ActionTone, PageAction, ResultCategory } from '../lib/blockSpec'

/** open: waits for a person · approved / dismissed: decided (positive or neutral / negative) · info: reported for information */
export type ItemStatus = 'open' | 'approved' | 'dismissed' | 'info'

export interface Item {
  id: string
  title: string
  detail: string
  category: string
  severity: 'high' | 'medium' | 'low'
  location: string
  status: ItemStatus
  /** The action a person took on it (one of the page's actions) */
  decision?: { label: string; done: string; tone: ActionTone }
  note?: string
  /** for tabular domains */
  cols?: Record<string, string | number>
  /** for fs viewer highlights */
  anchor?: string
  /** Where traced fields were found in the documents, by field key */
  sources?: Record<string, ItemSource>
}

/** A results-table column. format says how its values read; total says whether adding them up means anything. */
export interface Column {
  key: string
  label: string
  align?: 'right'
  format?: 'money' | 'number' | 'percent' | 'text'
  total?: boolean
  /** Read from a document: clicking the value shows where it was found */
  traced?: boolean
}

export interface DomainMeta {
  fileNames: string[]
  accept: string
  itemNoun: string
  categories: string[]
  columns: Column[]
}

/** A workflow's result words: the noun in singular and plural, and the reviewer's two decisions. */
export interface Words {
  one: string
  many: string
  approve: string
  approved: string
  reject: string
  rejected: string
}

/** "breach" → "breaches", "policy" → "policies", "result" → "results" (last word only). */
export function plural(noun: string): string {
  return noun.replace(/(\w+)$/, (w) =>
    /(s|x|z|ch|sh)$/i.test(w) ? `${w}es` : /[^aeiou]y$/i.test(w) ? `${w.slice(0, -1)}ies` : `${w}s`,
  )
}

/** "1 breach", "7 breaches" */
export const countOf = (n: number, one: string, many = plural(one)) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

export function wordsFor(wf: SpecWorkflow): Words {
  const one = metaFor(wf).itemNoun
  const l = wf.design?.actionLabels
  return {
    one,
    many: wf.design?.itemNounPlural || plural(one),
    approve: l?.approve ?? 'Approve',
    approved: l?.approved ?? 'Approved',
    reject: l?.reject ?? 'Reject',
    rejected: l?.rejected ?? 'Rejected',
  }
}

export const DOMAIN_META: Record<Domain, DomainMeta> = {
  fs: {
    fileNames: ['Northwind_FY2026_Draft_FS.pdf'],
    accept: 'PDF',
    itemNoun: 'issue',
    categories: ['Mathematical error', 'Review comment', 'Consistency'],
    columns: [
      { key: 'location', label: 'Location' },
      { key: 'category', label: 'Type' },
      { key: 'title', label: 'Issue' },
    ],
  },
  tb: {
    fileNames: ['TB_FY2026_Q4.xlsx', 'TB_FY2025_Q4.xlsx'],
    accept: 'Excel or CSV',
    itemNoun: 'flagged account',
    categories: ['Above threshold', 'New account', 'Sign change'],
    columns: [
      { key: 'account', label: 'Account' },
      { key: 'current', label: 'FY2026', align: 'right' },
      { key: 'prior', label: 'FY2025', align: 'right' },
      { key: 'change', label: 'Change', align: 'right' },
      { key: 'pct', label: '%', align: 'right' },
    ],
  },
  invoice: {
    fileNames: ['INV-10421_Acme.pdf', 'INV-88213_Globex.pdf', 'INV-5530_Initech.pdf', 'INV-7781_Umbrella.pdf'],
    accept: 'PDF or image',
    itemNoun: 'invoice',
    categories: ['Ready', 'Missing PO', 'Low confidence'],
    columns: [
      { key: 'vendor', label: 'Vendor' },
      { key: 'number', label: 'Invoice #' },
      { key: 'date', label: 'Date' },
      { key: 'amount', label: 'Amount', align: 'right' },
      { key: 'po', label: 'PO #' },
    ],
  },
  contract: {
    fileNames: ['MSA_Contoso_2024.pdf', 'MSA_Contoso_2026_redline.docx'],
    accept: 'PDF or Word',
    itemNoun: 'difference',
    categories: ['Material', 'Minor', 'New clause'],
    columns: [
      { key: 'location', label: 'Clause' },
      { key: 'category', label: 'Type' },
      { key: 'title', label: 'Difference' },
    ],
  },
  bank: {
    fileNames: ['Chase_Operating_Nov2026.pdf', 'GL_Cash_1010_Nov2026.csv'],
    accept: 'PDF, Excel or CSV',
    itemNoun: 'reconciling item',
    categories: ['Unmatched bank', 'Unmatched ledger', 'Timing'],
    columns: [
      { key: 'date', label: 'Date' },
      { key: 'description', label: 'Description' },
      { key: 'amount', label: 'Amount', align: 'right' },
      { key: 'category', label: 'Type' },
    ],
  },
  generic: {
    fileNames: ['Input_File_01.pdf', 'Input_File_02.xlsx'],
    accept: 'common document formats',
    itemNoun: 'result',
    categories: ['Needs attention', 'Informational'],
    columns: [
      { key: 'title', label: 'Result' },
      { key: 'location', label: 'Source' },
      { key: 'category', label: 'Type' },
    ],
  },
}

const fmt = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 0 })

/** Result shape for a workflow: Claude's design when the app was built with AI, else the built-in domain template. */
export function metaFor(wf: SpecWorkflow): DomainMeta {
  const d = wf.design
  if (!d) return DOMAIN_META[wf.domain]
  return { fileNames: d.sampleFiles.length ? d.sampleFiles : DOMAIN_META[wf.domain].fileNames, accept: d.accept, itemNoun: d.itemNoun, categories: d.categories, columns: d.columns }
}

export function generateItems(wf: SpecWorkflow): Item[] {
  if (wf.design?.items.length) return wf.design.items.map((it, i) => ({ ...it, id: `${wf.id}_d${i}`, status: 'open' as const }))
  const procText = wf.processes.map((p) => `${p.instructions} ${p.considerations}`).join(' ').toLowerCase()
  const mk = (i: number, x: Omit<Item, 'id' | 'status'>): Item => ({ ...x, id: `${wf.id}_i${i}`, status: 'open' })
  let n = 0
  switch (wf.domain) {
    case 'fs': {
      const out: Item[] = [
        mk(n++, { title: 'Total current assets do not foot', detail: 'Components sum to $4,213,300; the statement shows $4,212,300 (difference $1,000).', category: 'Mathematical error', severity: 'high', location: 'Balance sheet · p. 3', anchor: 'tca' }),
        mk(n++, { title: 'Net income does not agree to cash flow statement', detail: 'Income statement net income is $1,284,500; cash flow statement starts from $1,248,500 (possible transposition).', category: 'Mathematical error', severity: 'high', location: 'Cash flows · p. 5', anchor: 'ni' }),
        mk(n++, { title: 'Debt in Note 7 does not agree to the face', detail: 'Note 7 total long-term debt is $12.4M; the balance sheet shows $12.6M.', category: 'Consistency', severity: 'high', location: 'Note 7 · p. 14', anchor: 'debt' }),
      ]
      if (/date/.test(procText) || !procText)
        out.push(mk(n++, { title: 'Inconsistent report date', detail: 'Subsequent events note refers to March 12, 2027; the auditor’s report is dated March 14, 2027.', category: 'Consistency', severity: 'medium', location: 'Note 18 · p. 22' }))
      if (/reference|note/.test(procText) || !procText)
        out.push(mk(n++, { title: 'Broken note reference', detail: 'Income statement refers to “Note 9 — Leases”; leases are disclosed in Note 10.', category: 'Review comment', severity: 'medium', location: 'Income statement · p. 4', anchor: 'note9' }))
      out.push(mk(n++, { title: 'Prior-year comparative label', detail: 'Column heading reads “2024” instead of “2025” in the statement of equity.', category: 'Review comment', severity: 'low', location: 'Statement of equity · p. 6' }))
      if (/related part/.test(procText))
        out.push(mk(n++, { title: 'Related party balance not disclosed', detail: 'Receivable from Northwind Holdings ($310,000) is not referenced in the related party note.', category: 'Review comment', severity: 'medium', location: 'Note 15 · p. 19' }))
      if (/rounding|round/.test(procText))
        out.push(mk(n++, { title: 'Rounding difference in segment note', detail: 'Segment totals differ from consolidated revenue by $1 thousand due to rounding.', category: 'Review comment', severity: 'low', location: 'Note 4 · p. 9' }))
      if (/spell|typo|grammar/.test(procText))
        out.push(mk(n++, { title: 'Spelling', detail: '“Recievables” should be “Receivables”.', category: 'Review comment', severity: 'low', location: 'Note 6 · p. 12' }))
      return out
    }
    case 'tb': {
      const rows: [string, number, number, string][] = [
        ['1010 Cash — Operating', 2_418_330, 3_902_115, 'Above threshold'],
        ['1200 Accounts Receivable', 6_120_400, 4_310_900, 'Above threshold'],
        ['1400 Inventory', 3_882_150, 3_701_440, ''],
        ['1550 Prepaid Expenses', 412_600, 189_300, 'Above threshold'],
        ['1700 Right-of-use Assets', 1_250_000, 0, 'New account'],
        ['2000 Accounts Payable', -2_944_100, -2_871_600, ''],
        ['2100 Accrued Liabilities', -1_120_750, -680_200, 'Above threshold'],
        ['2600 Long-term Debt', -12_600_000, -13_400_000, ''],
        ['4000 Revenue', -28_410_900, -25_118_300, 'Above threshold'],
        ['5000 Cost of Sales', 17_302_100, 15_880_400, ''],
        ['6100 Salaries & Wages', 5_204_300, 4_611_000, 'Above threshold'],
        ['6500 Professional Fees', 388_200, 702_900, 'Above threshold'],
        ['7900 FX Gain / Loss', 48_100, -36_400, 'Sign change'],
      ]
      return rows.map(([account, cur, pri, flag], i) => {
        const change = cur - pri
        const pct = pri === 0 ? 'new' : `${((change / Math.abs(pri)) * 100).toFixed(1)}%`
        return {
          id: `${wf.id}_i${i}`,
          title: account,
          detail: flag ? `${account} moved ${change >= 0 ? 'up' : 'down'} by $${fmt(Math.abs(change))} (${pct}). Explanation required.` : 'Within threshold.',
          category: flag || 'Within threshold',
          severity: flag ? (Math.abs(change) > 1_000_000 ? 'high' : 'medium') : 'low',
          location: 'Trial balance',
          status: flag ? 'open' : 'approved',
          cols: { account, current: fmt(cur), prior: fmt(pri), change: fmt(change), pct, _abs: Math.abs(change) },
        }
      })
    }
    case 'invoice': {
      const rows: [string, string, string, number, string, string][] = [
        ['Acme Supplies Ltd', 'INV-10421', '2026-11-03', 12_480.0, 'PO-55120', 'Ready'],
        ['Globex Corporation', 'INV-88213', '2026-11-07', 4_215.5, '', 'Missing PO'],
        ['Initech LLC', 'INV-5530', '2026-11-10', 980.0, 'PO-55188', 'Ready'],
        ['Umbrella Services', 'INV-7781', '2026-11-12', 31_900.0, 'PO-55201', 'Low confidence'],
      ]
      return rows.map(([vendor, number, date, amount, po, cat], i) => ({
        id: `${wf.id}_i${i}`,
        title: `${vendor} · ${number}`,
        detail: cat === 'Missing PO' ? 'No purchase order number found on the invoice.' : cat === 'Low confidence' ? 'Amount read with 71% confidence — please confirm.' : 'All fields extracted.',
        category: cat,
        severity: cat === 'Ready' ? 'low' : 'medium',
        location: `${number}.pdf`,
        status: 'open',
        cols: { vendor, number, date, amount: `$${amount.toLocaleString('en-US', { minimumFractionDigits: 2 })}`, po: po || '—' },
      }))
    }
    case 'contract':
      return [
        mk(n++, { title: 'Payment terms extended', detail: 'Net 30 in 2024 → Net 60 in 2026 redline.', category: 'Material', severity: 'high', location: '§4.2 Payment' }),
        mk(n++, { title: 'Liability cap reduced', detail: 'Cap changed from 2× annual fees to 1× annual fees.', category: 'Material', severity: 'high', location: '§11.1 Limitation of liability' }),
        mk(n++, { title: 'Termination for convenience added', detail: 'Either party may terminate on 90 days’ notice.', category: 'New clause', severity: 'medium', location: '§13.3 Termination' }),
        mk(n++, { title: 'Notice address updated', detail: 'Customer notice address changed to Seattle office.', category: 'Minor', severity: 'low', location: '§17 Notices' }),
      ]
    case 'bank':
      return [
        mk(n++, { title: 'Outstanding check #20418', detail: 'Recorded in ledger on Nov 28, not yet cleared.', category: 'Timing', severity: 'low', location: 'Ledger', cols: { date: '2026-11-28', description: 'Check #20418 — Hill Logistics', amount: '-$8,420.00' } }),
        mk(n++, { title: 'Bank fee not recorded', detail: 'Monthly service fee charged by bank, missing in ledger.', category: 'Unmatched bank', severity: 'medium', location: 'Bank statement', cols: { date: '2026-11-30', description: 'Account analysis fee', amount: '-$145.00' } }),
        mk(n++, { title: 'Deposit in transit', detail: 'Customer receipt recorded Nov 30; deposited Dec 1.', category: 'Timing', severity: 'low', location: 'Ledger', cols: { date: '2026-11-30', description: 'Deposit — Contoso', amount: '$22,000.00' } }),
        mk(n++, { title: 'Duplicate ledger entry', detail: 'Vendor payment posted twice in the ledger.', category: 'Unmatched ledger', severity: 'high', location: 'Ledger', cols: { date: '2026-11-14', description: 'ACH — Fabrikam', amount: '-$3,980.00' } }),
      ]
    default: {
      const proc = wf.processes[0]
      const base = proc?.name ?? 'Analysis'
      return [
        mk(n++, { title: `${base}: item requires attention`, detail: proc?.instructions ? `Flagged while applying: “${proc.instructions.slice(0, 110)}${proc.instructions.length > 110 ? '…' : ''}”` : 'Flagged during processing.', category: 'Needs attention', severity: 'high', location: 'Input_File_01.pdf · p. 2' }),
        mk(n++, { title: `${base}: inconsistent value`, detail: 'Two related values in the input do not match.', category: 'Needs attention', severity: 'medium', location: 'Input_File_02.xlsx · Sheet1' }),
        mk(n++, { title: `${base}: completed check`, detail: 'No issues found for this check.', category: 'Informational', severity: 'low', location: 'All inputs' }),
      ]
    }
  }
}

/** What the workflow's Process blocks say about a category (meaning, whether a person decides it, what it already amounts to). */
export function categoryOf(wf: SpecWorkflow, name: string): ResultCategory | undefined {
  const n = name.trim().toLowerCase()
  const specs = wf.design?.categorySpecs ?? wf.processes.flatMap((p) => p.spec?.produces?.categories ?? [])
  return specs.find((c) => c.name.toLowerCase() === n)
}

/** What a result's category means for the reviewer, as the Process block defines it (else from its severity). */
export function toneOf(wf: SpecWorkflow, it: Item): CategoryTone {
  const c = categoryOf(wf, it.category)
  if (c) return c.meaning === 'info' ? 'neutral' : c.meaning
  const t = wf.design?.categoryTones?.[it.category]
  if (t) return t
  return it.severity === 'high' ? 'problem' : it.severity === 'medium' ? 'attention' : 'neutral'
}

/** The two decisions apps built before pages defined their own actions offer. */
export function defaultActions(wf: SpecWorkflow): PageAction[] {
  const w = wordsFor(wf)
  return [
    { label: w.approve, done: w.approved, tone: 'positive' },
    { label: w.reject, done: w.rejected, tone: 'negative' },
  ]
}

/** What a person can do to a result on a page: the page's own actions (empty: read-only). */
export function actionsFor(wf: SpecWorkflow, page?: SpecPage): PageAction[] {
  if (page?.actions) return page.actions
  // a result list on a page without its own actions (the Outputs page, older apps): the first page that defines some
  const defined = wf.pages.find((p) => p.actions?.length)?.actions
  return defined ?? defaultActions(wf)
}

/** The action a result got, as a label ("Escalate"), including results decided before pages had their own actions. */
export function decisionLabel(wf: SpecWorkflow, it: Item): string | undefined {
  if (it.decision) return it.decision.label
  if (it.status === 'approved' || it.status === 'dismissed') {
    const w = wordsFor(wf)
    return it.status === 'approved' ? w.approve : w.reject
  }
  return undefined
}

/** What a result shows about its decision: "Escalated", "For information", "Not yet decided". */
export function decisionText(wf: SpecWorkflow, it: Item): string {
  if (it.decision) return it.decision.done
  const w = wordsFor(wf)
  return it.status === 'approved' ? w.approved : it.status === 'dismissed' ? w.rejected : it.status === 'info' ? 'For information' : 'Not yet decided'
}

/** "1 escalated, 2 closed, 1 not yet decided": decided first (in the page's action order), then for information, then still open. */
export function decisionTally(wf: SpecWorkflow, items: Item[], textOf: (it: Item) => string = (it) => decisionText(wf, it)): string {
  const tally = new Map<string, { n: number; rank: number }>()
  const order = actionsFor(wf).map((a) => a.done.toLowerCase())
  for (const it of items) {
    const t = textOf(it)
    const at = order.indexOf(decisionText(wf, it).toLowerCase())
    const rank = it.status === 'open' ? 1000 : it.status === 'info' ? 999 : at < 0 ? 998 : at
    const cur = tally.get(t)
    tally.set(t, { n: (cur?.n ?? 0) + 1, rank })
  }
  return [...tally].sort((a, b) => a[1].rank - b[1].rank).map(([k, v]) => `${v.n} ${k.toLowerCase()}`).join(', ')
}

/** The item after a person takes an action on it (null undoes the decision). */
export function decide(wf: SpecWorkflow, it: Item, action: PageAction | null): Item {
  if (!action) return { ...it, decision: undefined, status: needsDecision(wf, it) ? 'open' : 'info' }
  return { ...it, decision: { label: action.label, done: action.done, tone: action.tone }, status: action.tone === 'negative' ? 'dismissed' : 'approved' }
}

/** False for results in a category the Process block reports only for information. */
export function needsDecision(wf: SpecWorkflow, it: Pick<Item, 'category'>): boolean {
  return categoryOf(wf, it.category)?.decide !== false
}

/** New results: those reported for information don't wait for anyone. */
export function settle(wf: SpecWorkflow, items: Item[]): Item[] {
  return items.map((i) => (i.status === 'open' && !needsDecision(wf, i) ? { ...i, status: 'info' as const } : i))
}

/** The action a result's category already amounts to (from the Process block), for showing overrides. */
export function expectedOf(wf: SpecWorkflow, it: Item): string | undefined {
  const c = categoryOf(wf, it.category)
  if (c) return c.expect
  const v = wf.design?.categoryVerdicts?.[it.category]
  const w = wordsFor(wf)
  return v === 'approve' ? w.approve : v === 'reject' ? w.reject : undefined
}

/** The category a reviewer's decision overrides, when they decided against what it already amounted to. */
export function overrideOf(wf: SpecWorkflow, it: Item): string | undefined {
  const want = expectedOf(wf, it)
  const got = decisionLabel(wf, it)
  return want && got && got.toLowerCase() !== want.toLowerCase() ? it.category : undefined
}

/**
 * The results an Output (or push connector) receives. A connection into it from a page,
 * labelled with one of that page's actions ("Escalate"), sends it only the results that
 * got that action; otherwise it receives every result.
 */
export function routedTo(wf: SpecWorkflow, targetId: string, items: Item[]): { items: Item[]; via?: string[] } {
  const uiIds = new Set(wf.steps.filter((s) => s.type === 'ui').map((s) => s.id))
  const labels = wf.links.filter((l) => l.target === targetId && l.label && uiIds.has(l.source)).map((l) => l.label!.toLowerCase())
  if (!labels.length) return { items }
  return { items: items.filter((i) => labels.includes((decisionLabel(wf, i) ?? '').toLowerCase())), via: [...new Set(wf.links.filter((l) => l.target === targetId && l.label && uiIds.has(l.source)).map((l) => l.label!))] }
}
