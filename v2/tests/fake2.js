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
const fake = async (input) => ({ text: JSON.stringify(await fake.json(input)) })
fake.json = async (input) => {
  const text = typeof input === 'string' ? input : input.map((t) => t.content).join('\n')
  window.__calls.push(text)
  await new Promise((r) => setTimeout(r, 30))
  if (text.includes('Draft the flowchart')) return DRAFT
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
