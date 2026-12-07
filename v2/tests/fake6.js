// On top of fake4: answers feedback sent from the running app
const use0 = window.claude.use
window.claude.use = async (n) => {
  const s = await use0(n)
  if (n !== 'sample' || !s) return s
  const f = async (i, o) => s(i, o)
  f.json = async (input, o) => {
    const text = typeof input === 'string' ? input : input.map((t) => t.content).join('\n')
    if (text.includes('You are the assistant in Flowbuild') && text.includes('has been trying the app')) {
      window.__seenPrompt = text
      const vouch = (text.match(/\[(b\w+)\] Claude works “Vouch to invoice”/) || [])[1]
      return { reply: 'LW-5520 came out as agreeing because the late fee was folded into the total. The vouching words now split fees out.', changes: [{ op: 'edit', block: vouch, words: 'Read the matched invoice. Find the invoice number, date, vendor and total due as printed, and list any late fees separately. Agree the goods total to the selection amount to the cent.', why: 'LW-5520 late fee' }] }
    }
    return s.json(input, o)
  }
  return f
}
