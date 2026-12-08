import { strFromU8, unzipSync } from 'fflate'

/**
 * Minimal readers for Excel (.xlsx) and Word (.docx) templates, and a minimal
 * .xlsx writer for generated workpapers. Built on fflate (unzip) and the
 * browser's XML parser, so no spreadsheet library is needed.
 */

const parse = (xml: string) => new DOMParser().parseFromString(xml, 'application/xml')
const byTag = (el: Document | Element, tag: string) => Array.from(el.getElementsByTagName(tag))

/** Reads every sheet of an .xlsx: cell values and formulas, laid out row by row with cell references. */
export function readXlsx(bytes: Uint8Array): string {
  const files = unzipSync(bytes)
  const text = (p: string) => (files[p] ? strFromU8(files[p]) : '')
  const shared = byTag(parse(text('xl/sharedStrings.xml') || '<sst/>'), 'si').map((si) => byTag(si, 't').map((t) => t.textContent ?? '').join(''))
  const wb = parse(text('xl/workbook.xml'))
  const rels = new Map(byTag(parse(text('xl/_rels/workbook.xml.rels') || '<Relationships/>'), 'Relationship').map((r) => [r.getAttribute('Id'), r.getAttribute('Target') ?? '']))
  const out: string[] = []
  for (const sh of byTag(wb, 'sheet')) {
    const name = sh.getAttribute('name') ?? 'Sheet'
    const rid = sh.getAttribute('r:id') ?? sh.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id')
    let target = rels.get(rid) ?? ''
    target = target.replace(/^\//, '')
    const path = target.startsWith('xl/') ? target : `xl/${target}`
    const xml = text(path)
    if (!xml) continue
    out.push(`=== Sheet: ${name} ===`)
    for (const row of byTag(parse(xml), 'row')) {
      const cells: string[] = []
      for (const c of byTag(row, 'c')) {
        const ref = c.getAttribute('r') ?? ''
        const t = c.getAttribute('t')
        const v = byTag(c, 'v')[0]?.textContent ?? ''
        const f = byTag(c, 'f')[0]?.textContent ?? ''
        let val = ''
        if (t === 's') val = shared[Number(v)] ?? ''
        else if (t === 'inlineStr') val = byTag(c, 't').map((x) => x.textContent ?? '').join('')
        else if (t === 'b') val = v === '1' ? 'TRUE' : 'FALSE'
        else val = v
        if (!val && !f) continue
        cells.push(`${ref}=${JSON.stringify(val)}${f ? ` [formula =${f}]` : ''}`)
      }
      if (cells.length) out.push(`Row ${row.getAttribute('r') ?? ''}: ${cells.join(' | ')}`)
    }
  }
  return out.join('\n')
}

/** Reads a .docx: paragraphs (headings marked) and tables as pipe-separated rows. */
export function readDocx(bytes: Uint8Array): string {
  const files = unzipSync(bytes)
  const xml = files['word/document.xml'] ? strFromU8(files['word/document.xml']) : ''
  if (!xml) return ''
  const doc = parse(xml)
  const body = byTag(doc, 'w:body')[0]
  if (!body) return ''
  const out: string[] = []
  const paraText = (p: Element) => byTag(p, 'w:t').map((t) => t.textContent ?? '').join('')
  for (const node of Array.from(body.children)) {
    if (node.tagName === 'w:p') {
      const t = paraText(node).trim()
      if (!t) continue
      const style = byTag(node, 'w:pStyle')[0]?.getAttribute('w:val') ?? ''
      const isList = byTag(node, 'w:numPr').length > 0 || /list/i.test(style)
      out.push(/heading|title/i.test(style) ? `## ${t}` : isList ? `- ${t}` : t)
    } else if (node.tagName === 'w:tbl') {
      out.push('[table]')
      for (const tr of byTag(node, 'w:tr')) out.push(byTag(tr, 'w:tc').map((tc) => byTag(tc, 'w:p').map(paraText).join(' ').trim()).join(' | '))
      out.push('[/table]')
    }
  }
  return out.join('\n')
}

