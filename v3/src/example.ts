import type { Blueprint, Kind, Prompt, Step } from './model'
import { layout } from './layout'
import { uid } from './lib/util'

const READ: Prompt = {
  system: `You read supplier invoices for an audit team that is vouching expense transactions. For each selection, the team needs the facts printed on the invoice so a rule can compare them to the ledger. Your job is only to read and report; you do not decide whether anything agrees.

What to do:
1. Confirm the document is an invoice (not a quote, statement, credit note or remittance). If it isn’t, say what it is and stop.
2. Find these as printed: invoice number, invoice date, vendor name, the total amount due, the currency, and any amounts that aren’t goods or services (tax, freight, late fees, discounts).
3. For every value, copy the exact text you read it from (a short quote) and the page number.

Rules:
- Never guess or calculate a value that isn’t printed. If a field isn’t there or can’t be read, use null and say why in "problems".
- If there are two candidates (e.g. “Subtotal” and “Total due”, or a handwritten correction), report the one labelled as the amount due and list the other in "problems".
- Dates: report as printed and also as YYYY-MM-DD. If the format is ambiguous (03/04/2026), say so.
- Amounts: digits only, no symbols or thousands separators, two decimals.
- Don’t comment on whether the invoice looks right; a later step does that.`,
  user: `Selection {{selection_ref}}: the ledger says vendor “{{ledger_vendor}}”, invoice {{ledger_invoice_no}}.

<invoice>
{{invoice_text}}
</invoice>

Read the invoice and report what it says.`,
  variables: [
    { name: 'selection_ref', about: 'The selection’s reference from the selections list', example: 'S-04' },
    { name: 'ledger_vendor', about: 'Vendor name as recorded in the ledger', example: 'Litware Inc.' },
    { name: 'ledger_invoice_no', about: 'Invoice number as recorded in the ledger', example: 'LW-5520' },
    { name: 'invoice_text', about: 'The text of the matched invoice PDF (from Find the invoice)', example: 'LITWARE INC.\nInvoice LW-5520\nDate: 12 March 2026\n…\nServices 845.00\nLate payment fee 45.00\nTOTAL DUE USD 890.00' },
  ],
  output: `JSON:
{
  "is_invoice": true | false,
  "document_type": "invoice" | "credit note" | "statement" | "quote" | "other",
  "invoice_number": { "value": string | null, "quote": string, "page": number },
  "invoice_date": { "value": "YYYY-MM-DD" | null, "as_printed": string, "quote": string, "page": number },
  "vendor": { "value": string | null, "quote": string, "page": number },
  "total_due": { "value": number | null, "currency": string | null, "quote": string, "page": number },
  "other_charges": [ { "label": string, "amount": number, "quote": string } ],
  "problems": [ string ]
}`,
  example: {
    input: 'Selection S-04 … invoice text ending “Services 845.00 / Late payment fee 45.00 / TOTAL DUE USD 890.00”',
    output: '{ "is_invoice": true, "document_type": "invoice", "invoice_number": { "value": "LW-5520", "quote": "Invoice LW-5520", "page": 1 }, "invoice_date": { "value": "2026-03-12", "as_printed": "12 March 2026", "quote": "Date: 12 March 2026", "page": 1 }, "vendor": { "value": "Litware Inc.", "quote": "LITWARE INC.", "page": 1 }, "total_due": { "value": 890.00, "currency": "USD", "quote": "TOTAL DUE USD 890.00", "page": 1 }, "other_charges": [ { "label": "Late payment fee", "amount": 45.00, "quote": "Late payment fee 45.00" } ], "problems": [] }',
  },
  settings: 'A fast model is enough for reading (Haiku or Sonnet). Upload the PDFs to the project so Claude reads them directly; no tools needed.',
  why: [
    'It only reads: comparing is a rule, so the result is exact and explainable to a reviewer.',
    'Every value comes with the quote it was read from, so the reviewer can check it in seconds.',
    'null instead of a guess: a missing total must show up as missing, never as a plausible number.',
    'Other charges are listed separately because fees and freight are the usual reason amounts differ.',
  ],
}

const EXPLAIN: Prompt = {
  system: `You help an audit team understand why a selected transaction doesn’t agree to its invoice. A rule has already compared the ledger to what was read from the invoice and found a difference. Your job is to give the most likely reason, from the evidence only, so the reviewer can decide quickly whether it’s an exception.

What to do:
1. State the difference in one line (which field, ledger value vs invoice value, amount of the difference).
2. Look for an explanation in the evidence: a charge listed separately (tax, freight, late fee), digits transposed (e.g. 6,450 vs 6,045), a partial payment or credit, a different invoice for the same vendor, a currency difference, a date just outside the period.
3. Say how confident you are and what would confirm it.

Rules:
- Use only the evidence given. If nothing explains it, say “no explanation in the evidence” — don’t invent one.
- Don’t decide whether it’s an exception or misstatement; that’s the reviewer’s call. Do say if the difference looks like an error in the ledger rather than on the invoice.
- Keep it short: a reviewer reads dozens of these.`,
  user: `<selection>
{{selection}}
</selection>

<what_the_invoice_says>
{{invoice_facts}}
</what_the_invoice_says>

<differences_found>
{{differences}}
</differences_found>

Explain the most likely reason for the difference.`,
  variables: [
    { name: 'selection', about: 'The selection row from the ledger (ref, vendor, invoice no., date, amount)' },
    { name: 'invoice_facts', about: 'The JSON from Read the invoice' },
    { name: 'differences', about: 'What Compare to the ledger found (field, ledger value, invoice value, difference)' },
  ],
  output: `JSON:
{
  "difference": "one line, e.g. Amount: ledger 845.00, invoice 890.00, difference 45.00",
  "likely_reason": "late fee" | "tax" | "freight" | "transposition" | "partial / credit" | "different invoice" | "currency" | "cut-off" | "unexplained",
  "explanation": "one or two sentences citing the evidence",
  "confidence": "high" | "medium" | "low",
  "to_confirm": "what the reviewer could check to confirm it",
  "ledger_looks_wrong": true | false
}`,
  settings: 'Use the most capable model (Sonnet or Opus): this is judgement. Extended thinking helps on unusual differences.',
  why: [
    'It only runs on differences, so the expensive judgement is spent where it matters.',
    'A fixed list of reasons makes the results sortable and easy to summarise in the workpaper.',
    'It suggests what would confirm the reason but leaves the exception decision to the reviewer.',
  ],
}

const CONCLUDE: Prompt = {
  system: `You write the conclusion section of an audit workpaper for a test of details: vouching a sample of expense transactions to supporting invoices. The reviewer has already marked every selection; you summarise what they decided, in the style of an audit workpaper.

What to write:
1. Objective and procedure, in two sentences (what was tested and how).
2. Results: how many selections, how many agreed without exception, the exceptions with their amounts, and the total value tested.
3. For each exception: the reference, the difference, the reason the reviewer accepted, and its disposition (corrected, passed as immaterial, extended testing).
4. Conclusion: one sentence on whether the objective was met, using exactly the reviewer’s conclusion.

Rules:
- Use only the reviewer’s marks and notes. Don’t change a disposition, add a judgement, or soften an exception.
- Amounts with two decimals and the currency; references as given.
- Plain, factual, past tense. No adjectives like “minor” unless the reviewer used them.`,
  user: `<engagement>
{{engagement}}
</engagement>

<reviewed_selections>
{{reviewed_selections}}
</reviewed_selections>

<reviewer_conclusion>
{{reviewer_conclusion}}
</reviewer_conclusion>

Write the conclusion section.`,
  variables: [
    { name: 'engagement', about: 'Client, period, account and materiality, from the person starting the run' },
    { name: 'reviewed_selections', about: 'Every selection with its tickmark, difference, reason and the reviewer’s note' },
    { name: 'reviewer_conclusion', about: 'The reviewer’s overall conclusion, as they wrote it' },
  ],
  output: 'Markdown with headings: Objective and procedure · Results (a small table: Selections, Agreed, Exceptions, Value tested) · Exceptions (one bullet each) · Conclusion.',
  settings: 'Sonnet is enough. Give it the reviewer’s marks as a table rather than prose.',
  why: [
    'It writes after the review, from the reviewer’s decisions, so the workpaper never says more than the person concluded.',
    'A fixed structure makes every workpaper from the tool look the same and easy to review.',
  ],
}

export function exampleBlueprint(): Blueprint {
  const ids: Record<string, string> = {}
  const id = (r: string) => (ids[r] ??= uid('s'))
  const S = (ref: string, kind: Kind, title: string, does: string, extra: Partial<Step> = {}): Step => ({ id: id(ref), kind, title, does, x: 0, y: 0, ...extra })
  const steps: Step[] = [
    S('sel', 'input', 'Selections', 'The sample of transactions to vouch, exported from the sampling workpaper.', { outputs: ['selections'], detail: 'Excel or CSV with one row per selection: reference, vendor, invoice number, invoice date, amount.', build: 'The person attaches the selections spreadsheet when they start a chat in the project.' }),
    S('inv', 'input', 'Invoice PDFs', 'The supporting invoices, one PDF per selection where available.', { outputs: ['invoices'], detail: 'PDFs named or containing the invoice number. Scans are fine if legible.', build: 'Attached to the same message, or read from the shared drive through the Google Drive or SharePoint connector.' }),
    S('each', 'loop', 'Each selection', 'Repeats the vouching steps for every row of the selections.', { inputs: ['selections'], detail: 'One pass per selection row, in order of reference.', build: 'In a Claude Project, Claude works through the rows itself; ask it to keep a running table. In code, loop over the rows.' }),
    S('find', 'code', 'Find the invoice', 'Picks the invoice PDF that belongs to this selection.', { inside: id('each'), inputs: ['selection', 'invoices'], outputs: ['invoice_text'], detail: 'Match when the file name or the first page contains the selection’s invoice number (ignoring spaces, dashes and case). No match → “no support” and skip to the review.', build: 'Claude can do this match with code execution; say in the project instructions to match by invoice number only.' }),
    S('read', 'ai', 'Read the invoice', 'Reads the invoice and reports what it says, with the quote behind each value.', { inside: id('each'), inputs: ['selection', 'invoice_text'], outputs: ['invoice_facts'], detail: 'Must report what is printed, never calculate or guess; quote the evidence; list fees and tax separately.', build: 'Project instructions hold the prompt; Claude reads the attached PDFs directly.', prompt: READ }),
    S('cmp', 'code', 'Compare to the ledger', 'Compares the invoice’s vendor, date and total to the selection, exactly.', { inside: id('each'), inputs: ['selection', 'invoice_facts'], outputs: ['differences'], detail: 'Amount: must agree to the cent. Vendor: agree after removing punctuation and legal suffixes (Inc, Ltd). Date: within the audit period. Each failed check is a difference with both values.', build: 'Code execution in the conversation, or a small script in a skill so the rule is the same every time.' }),
    S('agree', 'branch', 'Agrees?', 'Sends selections that agree straight to review, and the rest for an explanation.', { inside: id('each'), inputs: ['differences'], detail: 'No differences → Agrees. Any difference or no support → Doesn’t agree.', build: 'Part of the same rule: an “agrees” column.' }),
    S('why', 'ai', 'Explain the difference', 'Gives the most likely reason for a difference, from the evidence only.', { inside: id('each'), inputs: ['selection', 'invoice_facts', 'differences'], outputs: ['explanation'], detail: 'Picks from a fixed list of reasons; never decides whether it is an exception.', build: 'A second section of the project instructions, used only for rows that don’t agree.', prompt: EXPLAIN }),
    S('review', 'human', 'Review exceptions', 'The auditor marks each selection, decides on every exception and signs off.', { inputs: ['selections', 'differences', 'explanation'], outputs: ['reviewed_selections', 'reviewer_conclusion'], detail: 'Tickmarks: ✓ agreed, X exception, ? follow up. Every X needs a disposition note. The reviewer opens the quoted evidence for anything they doubt.', build: 'Claude shows the results as a table; the reviewer replies with their marks and notes, or edits the exported sheet.' }),
    S('conc', 'ai', 'Write the conclusion', 'Writes the workpaper’s results and conclusion from the reviewer’s marks.', { inputs: ['reviewed_selections', 'reviewer_conclusion'], outputs: ['conclusion'], detail: 'Summarises only what the reviewer decided.', build: 'Asked at the end of the chat, after sign-off.', prompt: CONCLUDE }),
    S('wp', 'output', 'Vouching workpaper', 'The filed workpaper: the reviewed table, the evidence quotes and the conclusion.', { inputs: ['reviewed_selections', 'conclusion'], detail: 'Excel: one row per selection with ledger values, invoice values, quotes, difference, reason, tickmark, note; a conclusion tab.', build: 'Claude creates the Excel file in the chat; save it to the engagement folder.' }),
  ]
  const L = (a: string, b: string, label?: string) => ({ id: uid('l'), from: id(a), to: id(b), ...(label ? { label } : {}) })
  const now = Date.now()
  return layout({
    id: uid('bp'),
    name: 'Invoice vouching (example)',
    brief: 'I want the AI to vouch a sample of expense transactions to their supporting invoices. I give it the list of selections (Excel) and a folder of invoice PDFs. For each selection it finds the invoice, checks the vendor, date and amount agree, and flags differences. I review the exceptions and get a workpaper I can file.',
    platform: 'claude-app',
    stage: 'ready',
    summary: 'Vouches each selected transaction to its invoice: a rule finds the invoice, the AI reads it with quoted evidence, a rule compares it to the ledger exactly, and the AI suggests a reason for each difference. The auditor decides every exception, then the AI writes the conclusion from their marks.',
    steps,
    links: [L('sel', 'each'), L('inv', 'each'), L('each', 'find'), L('find', 'read'), L('read', 'cmp'), L('cmp', 'agree'), L('agree', 'review', 'Agrees'), L('agree', 'why', 'Doesn’t agree'), L('why', 'review'), L('review', 'conc'), L('conc', 'wp')],
    plan: [
      { text: 'Create a Claude Project and paste in the “Read the invoice” instructions.' },
      { text: 'Try it on 5 real invoices, including a scan and one with a fee; fix the prompt until every value and quote is right.' },
      { text: 'Add the matching and comparison rules (code execution) and check them against selections you already vouched by hand.' },
      { text: 'Add “Explain the difference” and check its reasons against your own on past exceptions.' },
      { text: 'Agree the review format (tickmarks, notes) with your manager.' },
      { text: 'Add “Write the conclusion” and the Excel workpaper layout.' },
      { text: 'Run a full sample side by side with manual vouching before relying on it.' },
    ],
    risks: [
      'A misread amount that happens to agree would hide a difference: the reviewer should spot-check quotes, and the read step must never calculate totals.',
      'Invoices in other currencies or with tax shown separately will look like differences: decide whether the ledger records gross or net, and write it into the comparison rule.',
      'Poor scans: the read step returns null with a problem rather than guessing; those go to the reviewer as “no support”.',
      'Confidential client data: check your firm allows these documents in the Claude workspace you use.',
    ],
    createdAt: now,
    updatedAt: now,
  })
}
