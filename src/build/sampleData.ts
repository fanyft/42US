import type { Domain, SpecWorkflow } from './spec'
import type { CategoryTone } from './design'

export type ItemStatus = 'open' | 'approved' | 'dismissed'

export interface Item {
  id: string
  title: string
  detail: string
  category: string
  severity: 'high' | 'medium' | 'low'
  location: string
  status: ItemStatus
  note?: string
  /** for tabular domains */
  cols?: Record<string, string | number>
  /** for fs viewer highlights */
  anchor?: string
}

/** A results-table column. format says how its values read; total says whether adding them up means anything. */
export interface Column {
  key: string
  label: string
  align?: 'right'
  format?: 'money' | 'number' | 'percent' | 'text'
  total?: boolean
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

/**
 * The decision words the flowchart's review blocks use, for apps designed before Claude
 * chose them: "Approve, reject, add a comment" → Approve / Reject.
 */
function wordsFromBlocks(wf: SpecWorkflow): Pick<Words, 'approve' | 'approved' | 'reject' | 'rejected'> | undefined {
  const t = wf.steps
    .filter((s) => s.type === 'ui')
    .map((s) => `${s.fields.actions ?? ''} ${s.instructions}`)
    .join(' ')
    .toLowerCase()
  if (!t.trim()) return undefined
  const yes = /\baccept/.test(t) && !/\bapprov/.test(t) ? ['Accept', 'Accepted'] : ['Approve', 'Approved']
  const no = /\breject/.test(t) ? ['Reject', 'Rejected'] : /\bdismiss/.test(t) ? ['Dismiss', 'Dismissed'] : /\bdecline/.test(t) ? ['Decline', 'Declined'] : undefined
  return no ? { approve: yes[0], approved: yes[1], reject: no[0], rejected: no[1] } : undefined
}

export function wordsFor(wf: SpecWorkflow): Words {
  const one = metaFor(wf).itemNoun
  const l = wf.design?.actionLabels ?? wordsFromBlocks(wf)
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

/**
 * What a result's category means for the reviewer. Uses the design's tones; for designs
 * without them, reads the category name, then falls back to the result's severity.
 */
export function toneOf(wf: SpecWorkflow, it: Item): CategoryTone {
  const t = wf.design?.categoryTones?.[it.category]
  if (t) return t
  const c = it.category.toLowerCase()
  if (/\b(discuss|review|query|queries|check|borderline|maybe|hold|pending|clarif)/.test(c)) return 'attention'
  if (/\b(accept|pass|ok|ready|within|clean|match|approved|confirm|informational)/.test(c)) return 'good'
  return it.severity === 'high' ? 'problem' : it.severity === 'medium' ? 'attention' : 'neutral'
}

/**
 * The decision a result's category already amounts to ("Decline" → rejected), from the
 * design's categoryVerdicts, or, for designs without them, a category named after one of
 * the reviewer's decision words.
 */
export function verdictOf(wf: SpecWorkflow, it: Item): Item['status'] | undefined {
  const set = wf.design?.categoryVerdicts
  if (set) return set[it.category] === 'approve' ? 'approved' : set[it.category] === 'reject' ? 'dismissed' : undefined
  const w = wordsFor(wf)
  const c = it.category.trim().toLowerCase()
  const stem = (x: string) => x.toLowerCase().replace(/e?d$/, '').replace(/e$/, '')
  const named = (x: string) => new RegExp(`^${stem(x).replace(/[^a-z]/g, '')}(e|ed)?\\b`).test(c)
  if ([w.approve, w.approved].some(named)) return 'approved'
  if ([w.reject, w.rejected].some(named)) return 'dismissed'
  return undefined
}

/** The category a reviewer's decision overrides, when they decided against the step's own verdict. */
export function overrideOf(wf: SpecWorkflow, it: Item): string | undefined {
  const v = verdictOf(wf, it)
  return v && it.status !== 'open' && it.status !== v ? it.category : undefined
}
