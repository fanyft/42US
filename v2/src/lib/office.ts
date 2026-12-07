import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'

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

/* ------------------------------ writer ------------------------------ */

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function colName(i: number) {
  let s = ''
  i++
  while (i > 0) {
    const m = (i - 1) % 26
    s = String.fromCharCode(65 + m) + s
    i = Math.floor((i - 1) / 26)
  }
  return s
}

export interface SheetData {
  name: string
  /** rows of cells; a row flagged bold renders in bold (headers, titles) */
  rows: { cells: (string | number)[]; bold?: boolean }[]
}

/** Writes a real .xlsx workbook (one worksheet per sheet). */
export function writeXlsx(sheets: SheetData[]): Uint8Array {
  const used = new Set<string>()
  const safe = sheets.map((s, i) => {
    let n = (s.name || `Sheet${i + 1}`).replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 31) || `Sheet${i + 1}`
    while (used.has(n.toLowerCase())) n = `${n.slice(0, 28)} ${i + 1}`
    used.add(n.toLowerCase())
    return { ...s, name: n }
  })
  const files: Record<string, Uint8Array> = {}
  files['[Content_Types].xml'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${safe
      .map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
      .join('')}</Types>`,
  )
  files['_rels/.rels'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  )
  files['xl/workbook.xml'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${safe
      .map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
      .join('')}</sheets></workbook>`,
  )
  files['xl/_rels/workbook.xml.rels'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${safe
      .map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
      .join('')}<Relationship Id="rId${safe.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
  )
  files['xl/styles.xml'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
  )
  safe.forEach((s, i) => {
    const widths: number[] = []
    const rows = s.rows
      .map((r, ri) => {
        const cells = r.cells
          .map((v, ci) => {
            const ref = `${colName(ci)}${ri + 1}`
            const str = String(v ?? '')
            widths[ci] = Math.min(60, Math.max(widths[ci] ?? 8, str.length + 2))
            if (str === '') return ''
            const num = typeof v === 'number' ? v : /^\(?-?\$?[\d,]+(\.\d+)?\)?$/.test(str.trim()) ? Number(str.replace(/[$,()]/g, '')) * (/^\(.*\)$/.test(str.trim()) ? -1 : 1) : NaN
            if (!Number.isNaN(num) && str.trim() !== '') return `<c r="${ref}" s="${r.bold ? 3 : 2}"><v>${num}</v></c>`
            return `<c r="${ref}" t="inlineStr"${r.bold ? ' s="1"' : ''}><is><t xml:space="preserve">${esc(str)}</t></is></c>`
          })
          .join('')
        return `<row r="${ri + 1}">${cells}</row>`
      })
      .join('')
    const cols = widths.length ? `<cols>${widths.map((w, ci) => `<col min="${ci + 1}" max="${ci + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : ''
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${cols}<sheetData>${rows}</sheetData></worksheet>`,
    )
  })
  return zipSync(files)
}

/** One piece of a Word document. */
export type DocxBlock =
  | { kind: 'title' | 'subtitle' | 'heading' | 'paragraph'; text: string }
  | { kind: 'table'; columns: string[]; rows: string[][] }

/** Writes a real .docx document: a title, headings, paragraphs and bordered tables with a bold header row. */
export function writeDocx(blocks: DocxBlock[]): Uint8Array {
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
  const run = (t: string, rPr = '') => t.split('\n').map((line, i) => `${i ? '<w:r><w:br/></w:r>' : ''}<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}<w:t xml:space="preserve">${esc(line)}</w:t></w:r>`).join('')
  const para = (t: string, style?: string, rPr = '') => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}${run(t, rPr)}</w:p>`
  const cell = (t: string, header: boolean, width: number) =>
    `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${header ? '<w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/>' : ''}</w:tcPr><w:p><w:pPr><w:spacing w:before="40" w:after="40"/></w:pPr>${run(t, `${header ? '<w:b/>' : ''}<w:sz w:val="18"/>`)}</w:p></w:tc>`
  const body = blocks
    .map((b) => {
      if (b.kind === 'title') return para(b.text, 'Title')
      if (b.kind === 'subtitle') return para(b.text, undefined, '<w:color w:val="6B7280"/><w:sz w:val="18"/>')
      if (b.kind === 'heading') return para(b.text, 'Heading1')
      if (b.kind !== 'table') return para(b.text)
      const n = Math.max(1, b.columns.length)
      const width = Math.floor(9360 / n)
      const border = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="D1D5DB"/>`).join('')
      return `<w:tbl><w:tblPr><w:tblW w:w="9360" w:type="dxa"/><w:tblBorders>${border}</w:tblBorders><w:tblCellMar><w:left w:w="80" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${b.columns.map(() => `<w:gridCol w:w="${width}"/>`).join('')}</w:tblGrid><w:tr><w:trPr><w:tblHeader/></w:trPr>${b.columns.map((c) => cell(c, true, width)).join('')}</w:tr>${b.rows
        .map((r) => `<w:tr>${b.columns.map((_, i) => cell(r[i] ?? '', false, width)).join('')}</w:tr>`)
        .join('')}</w:tbl><w:p/>`
    })
    .join('')
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`,
    ),
    '_rels/.rels': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    ),
    'word/_rels/document.xml.rels': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    ),
    'word/styles.xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="21"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:spacing w:after="60"/></w:pPr><w:rPr><w:b/><w:sz w:val="40"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="280" w:after="100"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:color w:val="1F2937"/><w:sz w:val="28"/></w:rPr></w:style></w:styles>`,
    ),
    'word/document.xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="${W}"><w:body>${body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    ),
  }
  return zipSync(files)
}
