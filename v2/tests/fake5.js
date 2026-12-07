window.__calls = []
const DRAFT = { name: 'Invoice vouching', blocks: [
  { ref: 'b1', kind: 'data', title: 'Selections', words: 'Upload the sample selections (Excel or CSV).' },
  { ref: 'b2', kind: 'data', title: 'Invoices', words: 'Upload the supporting invoices as PDFs.' },
  { ref: 'b3', kind: 'person', title: 'Choose what to vouch', words: 'Pick which columns of the selections to vouch.' },
  { ref: 'b4', kind: 'foreach', title: 'Each selection', words: 'For each selection.' },
  { ref: 'b5', kind: 'rule', title: 'Match invoice', words: 'Find the invoice whose file name has the invoice number.', inside: 'b4' },
  { ref: 'b6', kind: 'claude', title: 'Vouch to invoice', words: 'Find the total on the invoice and say whether it agrees.', inside: 'b4' },
  { ref: 'b7', kind: 'review', title: 'Review vouching', words: 'Tick each, sign off.' },
  { ref: 'b8', kind: 'output', title: 'Vouching workpaper', words: 'Excel export of the results.' },
], edges: [{ from: 'b1', to: 'b2' }, { from: 'b2', to: 'b3' }, { from: 'b3', to: 'b4' }, { from: 'b5', to: 'b6' }, { from: 'b4', to: 'b7' }, { from: 'b7', to: 'b8' }], notes: ['The procedure mentions confirming with the vendor; that needs a Send and wait block.'] }
const SPECS = {
  'Selections': { ask: 'Upload the selections.', accepts: 'table', multiple: false },
  'Invoices': { ask: 'Upload the invoices.', accepts: 'files', multiple: true },
  'Choose what to vouch': { prompt: 'Which columns should be vouched?', fields: [{ key: 'columns', label: 'Columns to vouch', type: 'pick-columns', from: 'selections' }] },
  'Each selection': { over: 'selections', item: 'selection' },
  'Match invoice': { explain: 'File name contains the invoice number.', reads: ['selection', 'invoices'], out: { kind: 'files' }, code: "const no = String(input.selection.invoice_no || ''); return input.invoices.filter((f) => f.name.includes(no)).map((f) => f.id)" },
  'Vouch to invoice': { instruction: 'Find the total due on the invoice and compare it to the selection amount.', reads: ['selection', 'match_invoice', 'choose_what_to_vouch'], out: { kind: 'record', fields: [{ key: 'invoice_total', label: 'Invoice total', type: 'money', traced: true }, { key: 'agrees', label: 'Agrees', type: 'boolean' }] } },
  'Review vouching': { of: 'each_selection', instructions: 'Tick each.', tickmarks: [{ mark: '✓', meaning: 'Agreed' }, { mark: 'X', meaning: 'Exception', exception: true }], notes: true, signoff: true },
  'Vouching workpaper': { title: 'Vouching workpaper', format: 'xlsx', reads: ['review_vouching'], by: 'table', template: '' },
}
const DESIGN = { name: 'Invoice Vouching', tagline: 'Vouch sample selections to the supporting invoices', intro: 'Upload the selections and invoices, choose what to vouch, then review each selection.', accent: 'emerald', notes: [],
  screens: [
    { title: 'Set up the test', nav: 'Set up', blocks: ['Selections', 'Invoices', 'Choose what to vouch'], sections: [{ type: 'text', width: 'third', text: '**Before you start**\n- Export the selections from the sampling workpaper\n- Collect one invoice per selection' }, { type: 'action', width: 'twoThirds' }] },
    { title: 'Vouch each selection', nav: 'Vouching', blocks: ['Each selection', 'Review vouching'], sections: [
      { type: 'figures', width: 'twoThirds', figures: [{ label: 'Selections', from: 'each_selection', agg: 'count' }, { label: 'Exceptions', from: 'each_selection', agg: 'count', where: { column: 'agrees', equals: false }, tone: 'bad' }, { label: 'Value vouched', from: 'each_selection', agg: 'sum', column: 'amount' }] },
      { type: 'chart', width: 'third', title: 'Agrees?', from: 'each_selection', chart: { kind: 'donut', by: 'agrees' } },
      { type: 'action', width: 'full' }] },
    { title: 'Workpaper', nav: 'Workpaper', blocks: ['Vouching workpaper'], sections: [{ type: 'table', title: 'Reviewed selections', from: 'review_vouching', columns: ['ref', 'vendor', 'amount', 'invoice_total', 'agrees', 'tickmark'], tones: [{ column: 'agrees', equals: false, tone: 'bad' }] }, { type: 'document', title: 'Workpaper', from: 'vouching_workpaper' }, { type: 'table', from: 'nonexistent' }] },
  ] }
const PLAN = { scenario: 'Brightwater Ltd, FY2026 purchases. Three selections from the sampling workpaper.',
  listings: [{ block: 'Selections', name: 'Selections.xlsx', about: '3 selections', columns: ['Ref', 'Vendor', 'Invoice no.', 'Amount'], rows: [['S-01', 'Northwind Office Supply', 'NW-20931', 1284.5], ['S-02', 'Fabrikam Facilities', 'FB-1142', 6450], ['S-03', 'Contoso Freight', 'CF-7781', 932.1]] }],
  documents: [{ block: 'Invoices', name: 'Invoice_NW-20931.pdf', about: 'Northwind invoice', brief: 'Total due $1,284.50' }, { block: 'Invoices', name: 'Invoice_FB-1142.pdf', about: 'Fabrikam invoice', brief: 'Total due $6,045.00 (transposed)' }],
  answers: { 'Choose what to vouch': { columns: ['Amount'] } },
  planted: [{ problem: 'FB-1142 invoice total transposed', where: 'Invoice_FB-1142.pdf', expect: 'S-02 does not agree' }, { problem: 'No invoice for CF-7781', where: 'Selections row S-03', expect: 'S-03 flagged as missing support' }] }
const fake = async (input) => {
  const text = typeof input === 'string' ? input : input.map((t) => t.content).join('\n')
  if (text.includes('Write the full text of this document')) {
    window.__calls.push(text)
    const nw = text.includes('NW-20931')
    return { text: nw ? '# Northwind Office Supply\nInvoice NW-20931\nDate: March 4, 2026\n\n| Item | Amount |\n| --- | --- |\n| Office supplies | 1,180.00 |\n\nTotal due  $1,284.50' : '# Fabrikam Facilities\nInvoice FB-1142\nDate: March 9, 2026\n\nTotal due  $6,045.00' }
  }
  return { text: JSON.stringify(await fake.json(input)) }
}
fake.json = async (input) => {
  const text = typeof input === 'string' ? input : input.map((t) => t.content).join('\n')
  window.__calls.push(text)
  await new Promise((r) => setTimeout(r, 30))
  if (text.includes('You are the assistant in Flowbuild') && text.includes('Their feedback on it')) {
    window.__revisePrompt = text
    const vouch = (text.match(/\[(b\w+)\] Claude works “Vouch to invoice”/) || [])[1]
    return { reply: 'Dropped the new block; the fee check now sits in the vouching words.', changes: [
      { op: 'edit', block: vouch, words: 'Read the matched invoice. Find the invoice number, date, vendor and total due as printed, and any late fees. Agree the total to the cent.', why: 'Late fee missed' },
      { op: 'rename', text: 'Invoice vouching', why: 'Tidy name' },
    ] }
  }
  if (text.includes('You are the assistant in Flowbuild') && text.includes('fees under $50')) return { reply: 'Noted: fees under $50 are ignored.', changes: [] }
  if (text.includes('You are the assistant in Flowbuild')) {
    const vouch = (text.match(/\[(b\w+)\] Claude works “Vouch to invoice”/) || [])[1]
    const box = (text.match(/\[(b\w+)\] For each “Each selection”/) || [])[1]
    window.__assistantPrompt = text
    return { reply: '1. **Late fees**: the vouching step now separates fees from the goods total.\n2. Added a rule to flag fees so they stand out.', questions: ['Should fees under $50 be ignored?'],
      changes: [
        { op: 'edit', block: vouch, words: 'Read the matched invoice. Find the invoice number, date, vendor and total due as printed. Also find any fees or charges other than goods and tax (late fees, delivery). Agree the total to the selection amount to the cent.', why: 'Late fee missed' },
        { op: 'add', ref: 'n1', kind: 'rule', title: 'Flag fees', words: 'Flag the selection when the invoice shows fees other than goods and tax.', inside: box, after: vouch, why: 'Late fee missed' },
        { op: 'connect', from: vouch, to: 'n1', why: 'Late fee missed' },
        { op: 'connect', from: 'nope', to: 'n1', why: 'test a bad change' },
        { op: 'app', text: 'For staff auditors. Lead with the exceptions; show fees.', why: 'Show fees' },
      ] }
  }
  if (text.includes('Draft the flowchart')) return DRAFT
  if (text.includes('You design the app')) return DESIGN
  if (text.includes('You make sample files')) return PLAN
  if (text.includes('An audit tool was tried on sample files')) return { results: [{ problem: 'FB-1142 invoice total transposed', caught: true, how: 'S-02 shows Agrees: No (6,045.00 vs 6,450.00)' }, { problem: 'No invoice for CF-7781', caught: true, how: 'S-03 has no matched invoice and Agrees: No' }], other: [] }
  const m = text.match(/The block to build: (.+?) “(.+?)”/)
  if (m) return { summary: [`Does “${m[2]}”.`], assumptions: [], cannot: [], spec: SPECS[m[2]] ?? {} }
  if (text.includes('This step: “Vouch to invoice”')) {
    const file = (text.match(/--- file: (.+?) ---/) || [])[1]
    const total = (text.match(/Total due\s+\$([\d,.]+)/) || [])[1]
    const amt = Number((text.match(/"amount":\s*([\d.]+)/) || [])[1])
    const n = total ? Number(total.replace(/,/g, '')) : null
    return { values: { invoice_total: n, agrees: n === amt }, _sources: total ? { invoice_total: { file, page: 1, text: '$' + total, near: 'Total due' } } : {}, notes: file ? 'Read ' + file : 'No invoice' }
  }
  return {}
}
window.claude = { use: async (n) => (n === 'sample' ? fake : n === 'downloads' ? { save: async (r) => { window.__saved = r.filename; return {} } } : null) }
