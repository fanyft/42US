import type { Block, Edge, Project, SampleSet, Spec } from './model'
import { basisOf } from './build/compile'
import { cleanDesign, designBasis } from './build/design'
import { samplesBasis } from './build/samples'
import { layout } from './build/draft'
import { putFile } from './lib/store'
import { markdownPdf } from './lib/files'
import { writeXlsx } from './lib/office'
import { uid } from './lib/util'

/**
 * The Invoice vouching example, ready to use: built, its app designed, and sample
 * files with three problems planted. Everything in it is ordinary flowchart and
 * words, so it can be changed like any tool.
 */

const PROCEDURE = `Invoice vouching (purchases / accounts payable)
1. Obtain the sample selections from the sampling workpaper: reference, vendor, invoice number and recorded amount.
2. Obtain the supporting vendor invoice for each selection.
3. For each selection, agree the recorded amount to the invoice total, and note the invoice number, date and vendor as printed.
4. Any difference, or a selection without an invoice, is an exception and is followed up.
5. The reviewer ticks each selection, notes exceptions and signs off.
6. Document the work in the vouching workpaper.`

interface Def { key: string; kind: Block['kind']; title: string; words: string; view?: string; parent?: string; spec: Spec; summary: string[] }

const DEFS: Def[] = [
  {
    key: 'sel', kind: 'data', title: 'Selections',
    words: 'Upload the sample selections from the sampling workpaper (Excel or CSV): one row per selection with its reference, vendor, invoice number and recorded amount.',
    spec: { kind: 'data', ask: 'Upload the sample selections (Excel or CSV): one row per selection with its reference, vendor, invoice number and amount.', accepts: 'table', multiple: false, expect: ['Ref', 'Vendor', 'Invoice no.', 'Amount'] },
    summary: ['You upload the selections spreadsheet; each row is one selection.', 'It should have the reference, vendor, invoice number and amount.'],
  },
  {
    key: 'inv', kind: 'data', title: 'Invoices',
    words: 'Upload the supporting vendor invoices as PDFs, one per selection.',
    spec: { kind: 'data', ask: 'Upload the supporting vendor invoices (PDFs), one per selection.', accepts: 'files', multiple: true },
    summary: ['You upload the invoices as PDFs; they are read as documents.'],
  },
  {
    key: 'box', kind: 'foreach', title: 'Each selection',
    words: 'For each selection, find its invoice and vouch it.',
    spec: { kind: 'foreach', over: 'selections', item: 'selection' },
    summary: ['Repeats the steps inside for every row of the selections.'],
  },
  {
    key: 'match', kind: 'rule', parent: 'box', title: 'Match invoice',
    words: 'Find the invoice for the selection: the PDF whose file name or text contains the selection’s invoice number.',
    spec: {
      kind: 'rule', reads: ['selection', 'invoices'], out: { kind: 'files' },
      explain: 'Takes the invoices whose file name or text contains the selection’s invoice number (ignoring case, spaces and punctuation). None if the number is blank.',
      code: `const no = lib.normalize(input.selection.invoice_no);
if (!no) return [];
return input.invoices.filter((f) => lib.normalize(f.name).includes(no) || lib.normalize(f.text).includes(no)).map((f) => f.id);`,
    },
    summary: ['Picks the invoice whose file name or text has the selection’s invoice number.', 'If none matches, the selection has no invoice.'],
  },
  {
    key: 'vouch', kind: 'claude', parent: 'box', title: 'Vouch to invoice',
    words: 'Read the matched invoice. Find the invoice number, invoice date, vendor name and total due as printed. Agree the total to the selection’s amount to the cent; the difference is the invoice total minus the recorded amount. If there is no invoice, say so and treat it as not agreed.',
    spec: {
      kind: 'claude', reads: ['selection', 'match_invoice'],
      instruction: `For this selection, read the matched invoice (match_invoice).
1. Find, exactly as printed on the invoice: the invoice number, the invoice date, the vendor’s name, and the total due (the final amount payable, including tax).
2. Compare the total due with the selection’s amount. "agrees" is true only if they are equal to the cent.
3. "difference" = invoice total − selection amount (0 when they agree).
4. If no invoice was matched, leave the invoice fields empty, set agrees to false and difference to null, and say "No invoice provided" in notes.
5. If the vendor or invoice number on the invoice differs from the selection, say so in notes.`,
      out: { kind: 'record', fields: [
        { key: 'invoice_number', label: 'Invoice no. (invoice)', type: 'text', traced: true },
        { key: 'invoice_date', label: 'Invoice date', type: 'date', traced: true },
        { key: 'vendor_on_invoice', label: 'Vendor (invoice)', type: 'text', traced: true },
        { key: 'invoice_total', label: 'Invoice total', type: 'money', traced: true },
        { key: 'difference', label: 'Difference', type: 'money' },
        { key: 'agrees', label: 'Agrees', type: 'boolean' },
      ] },
    },
    summary: ['Claude reads the matched invoice and finds its number, date, vendor and total due, showing where each was found.', 'Agrees only when the total equals the recorded amount to the cent; the difference is invoice total minus recorded amount.', 'With no invoice, the selection does not agree and says “No invoice provided”.'],
  },
  {
    key: 'review', kind: 'review', title: 'Review vouching',
    words: 'Tick each selection: ✓ agreed to invoice, X exception, ? follow up. Note every exception. Sign off.',
    spec: { kind: 'review', of: 'each_selection', instructions: 'Check each selection against its invoice (click a figure to see where it was found). Mark exceptions and note what was done about them, then sign off.', tickmarks: [{ mark: '✓', meaning: 'Agreed to invoice without exception' }, { mark: 'X', meaning: 'Exception', exception: true }, { mark: '?', meaning: 'Follow up' }], notes: true, signoff: true },
    summary: ['You tick each selection (✓ agreed, X exception, ? follow up), add notes, and sign off.'],
  },
  {
    key: 'out', kind: 'output', title: 'Vouching workpaper',
    words: 'An Excel workpaper of the reviewed selections, with the tickmarks, notes and sign-off.',
    spec: { kind: 'output', title: 'Invoice vouching workpaper', format: 'xlsx', reads: ['review_vouching'], by: 'table', template: '' },
    summary: ['Writes the reviewed selections, with tickmarks and notes, to an Excel workpaper.'],
  },
]

const DESIGN = {
  name: 'Invoice Vouching',
  tagline: 'Agree each sample selection to its supporting invoice',
  intro: 'For each selection from the sample, the tool finds the supporting invoice, reads the invoice total, date and vendor, and agrees them to what was recorded. You review each selection and sign off; the workpaper is written for you.\n\n1. **Set up** — upload the selections and the invoices.\n2. **Vouching** — check the results; click any figure to see it on the invoice; tick and sign off.\n3. **Workpaper** — download the Excel workpaper.',
  accent: 'emerald',
  notes: [],
  screens: [
    { title: 'Set up the test', nav: 'Set up', blocks: ['Selections', 'Invoices'], sections: [
      { type: 'text', width: 'third', title: 'Before you start', text: '- Export the selections from the sampling workpaper, one row per selection\n- Collect one invoice per selection, as PDFs\n- Name the files with the invoice number if you can' },
      { type: 'action', width: 'twoThirds' },
    ] },
    { title: 'Vouch each selection', nav: 'Vouching', blocks: ['Each selection', 'Review vouching'], sections: [
      { type: 'figures', width: 'twoThirds', figures: [
        { label: 'Selections', from: 'each_selection', agg: 'count' },
        { label: 'Exceptions', from: 'each_selection', agg: 'count', where: { column: 'agrees', equals: false }, tone: 'bad' },
        { label: 'Value tested', from: 'each_selection', agg: 'sum', column: 'amount' },
      ] },
      { type: 'chart', width: 'third', title: 'Agreed to invoice?', from: 'each_selection', chart: { kind: 'donut', by: 'agrees' } },
      { type: 'action', width: 'full' },
    ] },
    { title: 'Workpaper', nav: 'Workpaper', blocks: ['Vouching workpaper'], sections: [
      { type: 'figures', width: 'full', figures: [
        { label: 'Selections reviewed', from: 'review_vouching', agg: 'count' },
        { label: 'Exceptions', from: 'review_vouching', agg: 'count', where: { column: 'exception', equals: true }, tone: 'bad' },
        { label: 'Total difference', from: 'each_selection', agg: 'sum', column: 'difference', tone: 'warn' },
      ] },
      { type: 'table', title: 'Reviewed selections', from: 'review_vouching', columns: ['ref', 'vendor', 'invoice_no', 'amount', 'invoice_total', 'difference', 'agrees', 'tickmark', 'note'], tones: [{ column: 'agrees', equals: false, tone: 'bad' }] },
      { type: 'document', title: 'Workpaper', from: 'vouching_workpaper' },
    ] },
  ],
}

const SELECTIONS: [string, string, string, number][] = [
  ['S-01', 'Northwind Office Supply', 'NW-20931', 1284.5],
  ['S-02', 'Fabrikam Facilities', 'FB-1142', 6450],
  ['S-03', 'Contoso Freight', 'CF-7781', 932.1],
  ['S-04', 'Adatum IT Services', 'AD-30418', 3120],
  ['S-05', 'Litware Catering', 'LW-5520', 845],
  ['S-06', 'Tailspin Travel', 'TT-88210', 2276.4],
  ['S-07', 'Proseware Software', 'PS-1907', 11880],
  ['S-08', 'Wingtip Cleaning', 'WC-4471', 1530],
  ['S-09', 'Margie’s Print Shop', 'MP-0632', 418.75],
  ['S-10', 'Fourth Coffee', 'FC-2290', 267.3],
]
/** What each invoice says: the planted problems are FB-1142 (transposed), LW-5520 (late fee added) and CF-7781 (no invoice) */
const INVOICE_TOTAL: Record<string, number | null> = { 'FB-1142': 6045, 'LW-5520': 890, 'CF-7781': null }
const DATES = ['March 4, 2026', 'March 9, 2026', 'March 11, 2026', 'March 16, 2026', 'March 18, 2026', 'March 20, 2026', 'March 23, 2026', 'March 25, 2026', 'March 27, 2026', 'March 30, 2026']
const money = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

function invoiceMarkdown(i: number): string {
  const [, vendor, no, amount] = SELECTIONS[i]
  const total = INVOICE_TOTAL[no] ?? amount
  const lateFee = no === 'LW-5520' ? 45 : 0
  const net = Math.round(((total - lateFee) / 1.08) * 100) / 100
  const tax = Math.round((total - lateFee - net) * 100) / 100
  return `# ${vendor}
${100 + i * 7} Commerce Street, Springfield

Invoice ${no}
Date: ${DATES[i]}
Bill to: Brightwater Ltd, Accounts Payable

| Description | Amount |
| --- | --- |
| Services and goods as ordered (PO ${4400 + i}) | ${money(net)} |
| Sales tax 8% | ${money(tax)} |${lateFee ? `\n| Late payment fee | ${money(lateFee)} |` : ''}

Total due  $${money(total)}

Payment terms: net 30.`
}

async function sampleSet(p: Project, selBlock: string, invBlock: string): Promise<SampleSet> {
  const sheet = writeXlsx([{ name: 'Selections', rows: [{ cells: ['Ref', 'Vendor', 'Invoice no.', 'Amount'], bold: true }, ...SELECTIONS.map((r) => ({ cells: [...r] as (string | number)[] }))] }])
  const files = [{ block: selBlock, file: await putFile(new Blob([sheet as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'Selections FY2026.xlsx'), about: '10 selections' }]
  for (let i = 0; i < SELECTIONS.length; i++) {
    const no = SELECTIONS[i][2]
    if (INVOICE_TOTAL[no] === null) continue
    files.push({ block: invBlock, file: await putFile(markdownPdf(invoiceMarkdown(i)), `Invoice_${no}.pdf`), about: `${SELECTIONS[i][1]} invoice` })
  }
  return {
    basis: samplesBasis(p),
    scenario: 'Brightwater Ltd, purchases for the year to 31 March 2026: ten selections from the sampling workpaper and their vendor invoices.',
    files,
    answers: {},
    planted: [
      { problem: 'Fabrikam invoice FB-1142 total is 6,045.00; recorded as 6,450.00 (transposed digits)', where: 'Invoice_FB-1142.pdf / selection S-02', expect: 'S-02 does not agree; difference −405.00' },
      { problem: 'Litware invoice LW-5520 includes a 45.00 late fee: total 890.00, recorded 845.00', where: 'Invoice_LW-5520.pdf / selection S-05', expect: 'S-05 does not agree; difference 45.00' },
      { problem: 'No invoice for Contoso Freight CF-7781', where: 'selection S-03', expect: 'S-03 flagged as having no invoice' },
    ],
    at: Date.now(),
  }
}

export async function exampleProject(): Promise<Project> {
  const now = Date.now()
  const ids = new Map(DEFS.map((d) => [d.key, uid('b')]))
  const blocks: Block[] = DEFS.map((d) => ({ id: ids.get(d.key)!, kind: d.kind, title: d.title, words: d.words, x: 0, y: 0, ...(d.parent ? { parent: ids.get(d.parent)! } : {}), ...(d.kind === 'foreach' ? { w: 560, h: 320 } : {}), ...(d.view ? { view: d.view } : {}) }))
  const e = (a: string, b: string): Edge => ({ id: uid('e'), from: ids.get(a)!, to: ids.get(b)! })
  const edges = [e('sel', 'inv'), e('inv', 'box'), e('match', 'vouch'), e('box', 'review'), e('review', 'out')]
  let p: Project = layout({ id: uid('p'), name: 'Invoice vouching (example)', procedure: PROCEDURE, blocks, edges, createdAt: now, updatedAt: now })
  // Built: each block's spec, with the basis it would have been built from
  p = { ...p, blocks: p.blocks.map((b) => { const d = DEFS.find((x) => ids.get(x.key) === b.id)!; return { ...b, understanding: { basis: '', summary: d.summary, assumptions: [], cannot: [], spec: d.spec, at: now } } }) }
  p = { ...p, blocks: p.blocks.map((b) => ({ ...b, understanding: { ...b.understanding!, basis: basisOf(p, b) } })) }
  p = { ...p, app: { words: 'For staff auditors vouching purchases. Plain and compact; lead with the exceptions.' } }
  const design = cleanDesign(p, DESIGN, designBasis(p))
  const samples = await sampleSet(p, ids.get('sel')!, ids.get('inv')!)
  return { ...p, app: { ...p.app!, design, samples } }
}
