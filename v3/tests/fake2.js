// On top of fake.js: a document → SQLite skill, with its package
window.__order = []
const use0 = window.claude.use
const D2 = { name: 'Documents to SQLite', summary: 'A skill that reads business documents, extracts the fields for each document type, and stores them in SQLite.',
  steps: [
    { ref: 'a', kind: 'input', title: 'Documents', does: 'PDFs or Word files the person gives Claude.', outputs: ['documents'] },
    { ref: 'b', kind: 'code', title: 'Extract text', does: 'Turns each file into text with page markers.', inputs: ['documents'], outputs: ['text'], detail: 'pdfplumber for PDF, python-docx for Word.' },
    { ref: 'c', kind: 'ai', title: 'Classify document', does: 'Decides the document type.', inputs: ['text'], outputs: ['doc_type'], detail: 'Types from references/invoice-fields.md' },
    { ref: 'd', kind: 'ai', title: 'Extract fields', does: 'Extracts the fields for that type.', inputs: ['text', 'doc_type'], outputs: ['record'], detail: 'Reads the field list for the type.' },
    { ref: 'e', kind: 'tool', title: 'Look up vendor', does: 'Checks the vendor exists in the vendor master.', inputs: ['record'] },
    { ref: 'f', kind: 'code', title: 'Write to SQLite', does: 'Validates and inserts the record.', inputs: ['record'], outputs: ['row_id'] },
    { ref: 'g', kind: 'output', title: 'Database', does: 'documents.db with one table per type.' },
  ],
  links: [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'c', to: 'd' }, { from: 'd', to: 'e' }, { from: 'e', to: 'f' }, { from: 'f', to: 'g' }], plan: ['Write the field list', 'Build the scripts'], risks: ['Scans have no text'] }
const PLAN = { files: [
  { path: 'SKILL.md', role: 'skill', about: 'The procedure.' },
  { path: 'scripts/extract_text.py', role: 'script', about: 'PDF/DOCX to text JSON.', step: 'STEP_B' },
  { path: 'scripts/write_to_sqlite.py', role: 'script', about: 'Validate and insert.', step: 'STEP_F' },
  { path: 'references/fields-by-document-type.md', role: 'reference', about: 'Fields per type.' },
  { path: 'references/invoice-fields.csv', role: 'reference', about: 'should be skipped: theirs' },
  { path: 'references/schema.sql', role: 'reference', about: 'Tables.' },
  { path: 'tests/test_write_to_sqlite.py', role: 'test', about: 'Tests.' },
  { path: 'requirements.txt', role: 'config', about: 'pdfplumber, python-docx' },
  { path: 'README.md', role: 'readme', about: 'How to install.' },
] }
window.claude.use = async (n) => {
  const s = await use0(n)
  if (n !== 'sample' || !s) return s
  const f = async (input, o) => {
    const text = typeof input === 'string' ? input : input.map((t) => t.content).join('\n')
    const m = text.match(/The file to write: (\S+)/)
    if (m) {
      window.__order.push(m[1]); window.__filePrompts = window.__filePrompts || {}; window.__filePrompts[m[1]] = text
      await new Promise((r) => setTimeout(r, 40))
      const note = (text.match(/What to change: (.+)/) || [])[1]
      if (m[1] === 'SKILL.md') return { text: '---\nname: documents-to-sqlite\ndescription: Extract fields from documents into SQLite. Use when asked to load invoices into a database.\n---\n# Documents to SQLite\nRun `python scripts/extract_text.py`.' }
      if (m[1].endsWith('.py')) return { text: '```python\n"""' + m[1] + '"""\nimport argparse, json, sqlite3\n' + (note ? '# ' + note + '\n' : '') + 'def main() -> None:\n    pass\n```' }
      return { text: '# ' + m[1] + '\n| field | type |\n| --- | --- |\n| invoice_number | text |' }
    }
    return s(input, o)
  }
  f.json = async (input, o) => {
    const text = typeof input === 'string' ? input : input.map((t) => t.content).join('\n')
    if (text.includes('You help people design an AI workflow before they build it')) return { name: 'Documents to SQLite', questions: [] }
    if (text.includes('You design AI workflows.')) { window.__designPrompt = text; return D2 }
    if (text.includes('You plan the files someone needs')) {
      window.__planPrompt = text
      const b = (text.match(/\[(\w+)\] Rule \/ code “Extract text”/) || [])[1], fstep = (text.match(/\[(\w+)\] Rule \/ code “Write to SQLite”/) || [])[1]
      return { files: PLAN.files.map((x) => ({ ...x, step: x.step === 'STEP_B' ? b : x.step === 'STEP_F' ? fstep : null })) }
    }
    if (text.includes('You are the assistant in Flowbuild')) return { reply: 'Added credit notes to the field list.', changes: [{ op: 'file', path: 'references/fields-by-document-type.md', text: 'Add credit notes', why: 'asked' }, { op: 'file', path: 'references/vendors.md', text: 'How to normalise vendor names', why: 'new' }] }
    return s.json(input, o)
  }
  return f
}
