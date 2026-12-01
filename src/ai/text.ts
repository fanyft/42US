// Small natural-language helpers used by the demo AI engine.
export const STOP = new Set(
  'a an the this that these those to of for and or in on at by with from into onto it its is are be should would could can will please me my our we i you your user users so also then than as which who where when what how up out new add create make let allow allows able step block separate another workflow some any all each every one more just only there their them do does'.split(
    ' ',
  ),
)

export const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9%\s-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)

export const stem = (w: string) => w.replace(/(ies)$/, 'y').replace(/(ing|ed|es|s)$/, '')

export const sig = (s: string) => words(s).filter((w) => !STOP.has(w) && w.length > 1)

export const title = (s: string) =>
  s
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (w.length <= 3 && /^(pdf|csv|ai|ui|kpi|po|tb)$/i.test(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)))
    .join(' ')

export const sentence = (s: string) => {
  const t = s.trim().replace(/\s+/g, ' ')
  if (!t) return t
  const c = t[0].toUpperCase() + t.slice(1)
  return /[.!?]$/.test(c) ? c : c + '.'
}

export const has = (s: string, re: RegExp) => re.test(s.toLowerCase())

export const KNOWN_TOOLS = [
  'SharePoint',
  'Outlook',
  'DocuSign',
  'Slack',
  'Teams',
  'Salesforce',
  'NetSuite',
  'QuickBooks',
  'Xero',
  'SAP',
  'Workday',
  'Google Drive',
  'OneDrive',
  'Dropbox',
  'Box',
  'Gmail',
  'Jira',
  'Snowflake',
  'Excel Online',
  'email',
]

export const findTool = (s: string) => {
  const low = s.toLowerCase()
  const t = KNOWN_TOOLS.find((k) => low.includes(k.toLowerCase()))
  if (t === 'email') return 'Email'
  if (t) return t
  if (/accounting system|general ledger|erp/.test(low)) return 'Accounting system'
  return undefined
}

export const inferFormat = (s: string): string | undefined => {
  const l = s.toLowerCase()
  if (/excel|xlsx|workbook|spreadsheet/.test(l)) return 'Excel'
  if (/\bword\b|docx|memo/.test(l)) return 'Word'
  if (/\bpdf\b/.test(l)) return 'PDF'
  if (/\bcsv\b/.test(l)) return 'CSV'
  if (/html|web page/.test(l)) return 'HTML'
  return undefined
}
