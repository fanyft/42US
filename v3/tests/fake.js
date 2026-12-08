window.__calls = []
const DESIGN = { name: 'Support triage', summary: 'Reads each support email, sorts it, drafts a reply from the help centre, and sends risky ones to a person.',
  steps: [
    { ref: 's1', kind: 'input', title: 'New support email', does: 'A customer email arrives in the support inbox.', outputs: ['email'], detail: 'Trigger: new email in support@.', build: 'Gmail trigger: New email in label Support.' },
    { ref: 's2', kind: 'ai', title: 'Understand the email', does: 'Works out what the customer needs and how urgent it is.', inputs: ['email'], outputs: ['triage'], detail: 'Category, urgency, refund amount if any, legal threat yes/no.', build: 'AI by Zapier / Anthropic action.' },
    { ref: 's3', kind: 'branch', title: 'Needs a person?', does: 'Refunds over $200 or legal threats go to a person.', inputs: ['triage'], detail: 'refund_amount > 200 or legal_threat', build: 'Paths by Zapier.' },
    { ref: 's4', kind: 'tool', title: 'Find help articles', does: 'Searches the help centre for articles on the issue.', inputs: ['triage'], outputs: ['articles'], detail: 'Zendesk Guide search with the category and key phrases.', build: 'Zendesk: Find articles.' },
    { ref: 's5', kind: 'ai', title: 'Draft the reply', does: 'Writes a reply using the articles.', inputs: ['email', 'triage', 'articles'], outputs: ['draft'], detail: 'Friendly, cites articles, never promises refunds.', build: 'Anthropic action.' },
    { ref: 's6', kind: 'human', title: 'Agent approves', does: 'A support agent checks the draft or handles the escalation.', inputs: ['draft'], detail: 'Approve, edit or take over.', build: 'Slack approval step.' },
    { ref: 's7', kind: 'output', title: 'Log it', does: 'Adds a row to the triage log.', inputs: ['triage'], detail: 'Google Sheets row.', build: 'Google Sheets: Create row.' },
  ],
  links: [{ from: 's1', to: 's2' }, { from: 's2', to: 's3' }, { from: 's3', to: 's4', label: 'No' }, { from: 's3', to: 's6', label: 'Yes' }, { from: 's4', to: 's5' }, { from: 's5', to: 's6' }, { from: 's6', to: 's7' }],
  plan: ['Set up the Gmail trigger', 'Build the triage step and test on 20 old emails', 'Add the reply draft', 'Add approvals', 'Go live on 10% of email'],
  risks: ['Refund amounts in other currencies: convert before comparing.', 'Customers may include personal data: keep the log minimal.'] }
const prompt = (title, extra = '') => ({ system: `You handle the “${title}” step for a support team.${extra}\nRules:\n- Never promise refunds.`, user: `<email>\n{{email}}\n</email>\n\nDo the step.`, variables: [{ name: 'email', about: 'The customer email', example: 'Hi, I was charged twice…' }], output: '{"category": string, "urgency": "low"|"high"}', example: null, settings: 'Sonnet.', why: ['Keeps the job narrow', 'JSON so the paths can read it'] })
const fake = async (input) => {
  const text = typeof input === 'string' ? input : input.map((t) => t.content).join('\n')
  window.__calls.push(text)
  if (text.includes('You handle the')) { window.__tried = text; return { text: '{"category": "billing", "urgency": "high"}' } }
  return { text: JSON.stringify(await fake.json(input)) }
}
fake.json = async (input) => {
  const text = typeof input === 'string' ? input : input.map((t) => t.content).join('\n')
  window.__calls.push(text)
  await new Promise((r) => setTimeout(r, 60))
  if (text.includes('You help people design an AI workflow before they build it')) return { name: 'Support triage', questions: [{ q: 'Which help desk do you use?', why: 'Decides the tool step', options: ['Zendesk', 'Freshdesk', 'Just Gmail'] }, { q: 'Should replies go out without a person?', why: 'Decides the approval step', options: ['Never', 'Simple ones only'] }] }
  if (text.includes('You design AI workflows.')) { window.__designPrompt = text; await new Promise((r) => setTimeout(r, 300)); return DESIGN }
  if (text.includes('Improve one step’s prompt')) { window.__improvePrompt = text; return { ...prompt('Understand the email', '\nIf the email mentions a chargeback, mark urgency high.'), changed: ['Chargebacks are now high urgency'] } }
  if (text.includes('Write the prompt for one step')) {
    const t = (text.match(/The step to write the prompt for: \[\w+\] “(.+?)”/) || [])[1]
    const note = (text.match(/What to change: (.+)/) || [])[1]
    await new Promise((r) => setTimeout(r, 200))
    return prompt(t, note ? `\nAlso: ${note}` : '')
  }
  if (text.includes('Make a realistic test input')) return { values: { email: 'Subject: charged twice\n\nI was charged $240 twice for order 1182. I will dispute it with my bank.' }, note: 'Mentions a chargeback without saying refund.' }
  if (text.includes('You are the assistant in Flowbuild')) {
    window.__assistantPrompt = text
    const draft = (text.match(/\[(\w+)\] AI step “Draft the reply”/) || [])[1]
    const tool = (text.match(/\[(\w+)\] Tool \/ connector “Find help articles”/) || [])[1]
    return { reply: 'Added a tone check before the agent sees the draft, and made the draft cite article links.', changes: [
      { op: 'add', ref: 'n1', kind: 'ai', title: 'Check the tone', does: 'Checks the draft is polite and on-brand.', why: 'Tone' },
      { op: 'disconnect', from: draft, to: (text.match(/\[(\w+)\] Person checks “Agent approves”/) || [])[1], why: 'Insert the check' },
      { op: 'connect', from: draft, to: 'n1', why: 'Insert the check' },
      { op: 'connect', from: 'n1', to: (text.match(/\[(\w+)\] Person checks “Agent approves”/) || [])[1], why: 'Insert the check' },
      { op: 'prompt', step: draft, text: 'Cite the article links at the end.', why: 'Links' },
      { op: 'edit', step: tool, detail: 'Search with the category only.', why: 'Simpler' },
    ] }
  }
  return {}
}
window.claude = { use: async (n) => (n === 'sample' ? fake : n === 'downloads' ? { save: async (r) => { window.__saved = r.filename; window.__savedText = r.filename.endsWith('.zip') ? new TextDecoder('latin1').decode(await r.data.arrayBuffer()) : await r.data.text(); return {} } } : null) }
