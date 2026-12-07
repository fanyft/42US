// A stand-in for Claude: canned answers keyed by the block being built or run
window.__calls = []
const SPECS = {
  'Population': { summary: ['You upload the invoice listing as a spreadsheet; each row is one invoice.'], spec: { ask: 'Upload the invoice listing (Excel or CSV).', accepts: 'table', multiple: false, expect: ['Invoice no.', 'Vendor', 'Amount'] } },
  'Sampling parameters': { summary: ['You enter the sample size and seed, and pick the columns to show.'], spec: { prompt: 'Set up the sample.', fields: [{ key: 'sample_size', label: 'Sample size', type: 'number', required: true }, { key: 'seed', label: 'Seed', type: 'number', default: 7 }, { key: 'show', label: 'Columns to show', type: 'pick-columns', from: 'population' }] } },
  'Select sample': { summary: ['Picks the sample at random from the population, using your seed so it can be repeated.'], spec: { explain: 'Simple random selection without replacement.', reads: ['population', 'sampling_parameters'], out: { kind: 'table' }, code: 'return lib.randomSample(input.population, input.sampling_parameters.sample_size, input.sampling_parameters.seed)' } },
  'Each selection': { summary: ['Repeats the steps inside for each selected invoice.'], spec: { over: 'select_sample', item: 'selection' } },
  'Check description': { summary: ['Claude reads the description and rates the risk.'], spec: { instruction: 'Rate the risk of the item from its description.', reads: ['selection'], out: { kind: 'record', fields: [{ key: 'risk', label: 'Risk', type: 'text' }, { key: 'reason', label: 'Reason', type: 'text' }] } } },
  'High value?': { summary: ['Goes to High when the amount is over 5,000.'], spec: { reads: ['selection'], by: 'rule', code: "return lib.num(input.selection.amount) > 5000 ? 'High' : 'Normal'", paths: ['High', 'Normal'] }, edgeLabels: [{ to: 'Flag for testing', label: 'High' }] },
  'Flag for testing': { summary: ['Marks the item for detailed testing.'], spec: { explain: 'Always flag.', reads: ['selection'], out: { kind: 'record', fields: [{ key: 'flag', label: 'Flag', type: 'boolean' }] }, code: 'return { flag: true }' } },
  'Review sample': { summary: ['You tick each selection and sign off.'], spec: { of: 'each_selection', instructions: 'Tick each selection.', tickmarks: [{ mark: '✓', meaning: 'Agreed' }, { mark: 'X', meaning: 'Exception', exception: true }], notes: true, signoff: true } },
  'Sampling workpaper': { summary: ['Writes the sampling workpaper in Word.'], spec: { title: 'Sampling workpaper', format: 'docx', reads: ['review_sample'], by: 'claude', template: 'Purpose; Population; Sample; Results; Conclusion' } },
}
let rebuilds = 0
const fake = async (input) => ({ text: JSON.stringify(await fake.json(input)) })
fake.json = async (input) => {
  const text = typeof input === 'string' ? input : input.map((t) => t.content).join('\n')
  window.__calls.push(text)
  await new Promise((r) => setTimeout(r, 30))
  const m = text.match(/The block to build: (.+?) “(.+?)”/)
  if (m) {
    const s = SPECS[m[2]]
    if (!s) return { summary: [`Does what “${m[2]}” says.`], assumptions: [], cannot: ['Say what this block should do.'], spec: m[1] === 'Data in' ? { ask: 'Upload it', accepts: 'files' } : {} }
    if (m[2] === 'Select sample' && /stratif/i.test(text)) { rebuilds++; return { summary: ['Picks the sample at random from the population, using your seed so it can be repeated.', 'Selects every invoice over 10,000 first, then samples the rest.'], assumptions: ['Seed 7 if none is given.'], cannot: [], spec: s.spec } }
    return { summary: s.summary, assumptions: [], cannot: [], spec: s.spec, edgeLabels: s.edgeLabels }
  }
  if (text.includes('This step: “Check description”')) {
    const amt = Number((text.match(/"amount":\s*([\d.]+)/) || [])[1] || 0)
    return { values: { risk: amt > 8000 ? 'High' : 'Low', reason: 'Based on the description.' }, notes: 'Checked.' }
  }
  if (text.includes('You are writing an audit document')) {
    window.__output = text
    return { title: 'Sampling workpaper', markdown: '# Sampling workpaper\n\n## Results\n\n| Invoice | Tick |\n|---|---|\n| INV-1 | ✓ |\n\n## Conclusion\n\nNo exceptions.' }
  }
  return {}
}
window.claude = { use: async (n) => (n === 'sample' ? fake : n === 'downloads' ? { save: async (r) => { window.__saved = r.filename; return {} } } : null) }
