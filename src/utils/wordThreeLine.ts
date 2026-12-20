import JSZip from 'jszip'

export interface WordTable {
  title: string
  rows: string[][]
}

export interface WordColumn {
  title: string
  width: number
  centered?: boolean
}

const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const packageRel = 'http://schemas.openxmlformats.org/package/2006/relationships'
const mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml'

// Only data in w:t comes from SQL. Keep it literal, including Word field-like text.
export function run(text: string) {
  const value = text.replace(/[\p{Cc}\p{Cs}\uFFFE\uFFFF]/gu, c => /[\t\n\r]/.test(c) ? c : '�')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replace(/\r\n?|\n/g, '</w:t><w:br/><w:t xml:space="preserve">')
  return `<w:r><w:t xml:space="preserve">${value}</w:t></w:r>`
}

const styles = `${xml}<w:styles xmlns:w="${word}">
<w:style w:type="paragraph" w:default="1" w:styleId="Normal">
  <w:name w:val="Normal"/>
  <w:pPr><w:wordWrap w:val="0"/><w:spacing w:before="60" w:after="60" w:line="264" w:lineRule="auto"/></w:pPr>
  <w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="宋体"/>
    <w:color w:val="000000"/><w:sz w:val="21"/><w:lang w:val="en-US" w:eastAsia="zh-CN"/></w:rPr>
</w:style>
<w:style w:type="paragraph" w:styleId="Caption">
  <w:name w:val="caption"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/>
  <w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="300" w:after="120"/><w:jc w:val="center"/></w:pPr>
  <w:rPr><w:b/><w:sz w:val="24"/></w:rPr>
</w:style>
<w:style w:type="paragraph" w:styleId="TableHeader">
  <w:name w:val="Table Header"/><w:basedOn w:val="Normal"/>
  <w:pPr><w:keepNext/></w:pPr><w:rPr><w:b/></w:rPr>
</w:style>
</w:styles>`

// Border weights are in eighths of a point. Only the header cells have a bottom rule.
const borders = `<w:tblBorders>
  <w:top w:val="single" w:sz="12" w:color="000000"/><w:left w:val="nil"/>
  <w:bottom w:val="single" w:sz="12" w:color="000000"/><w:right w:val="nil"/>
  <w:insideH w:val="nil"/><w:insideV w:val="nil"/>
</w:tblBorders>`
const headerRule = '<w:tcBorders><w:bottom w:val="single" w:sz="6" w:color="000000"/></w:tcBorders>'

function row(columns: WordColumn[], values?: string[]) {
  const cells = columns.map(({ title, width, centered }, i) => {
    const content = values ? values[i] : title
    return `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${values ? '' : headerRule}<w:vAlign w:val="center"/></w:tcPr>
<w:p><w:pPr>${values ? '' : '<w:pStyle w:val="TableHeader"/>'}<w:jc w:val="${centered ? 'center' : 'left'}"/></w:pPr>${run(content)}</w:p></w:tc>`
  })
  return `<w:tr><w:trPr><w:cantSplit/>${values ? '' : '<w:tblHeader/>'}</w:trPr>${cells.join('')}</w:tr>`
}

export function wordTables(columns: WordColumn[], tables: WordTable[], prefix: string, start = 1) {
  const width = columns.reduce((sum, col) => sum + col.width, 0)
  const grid = columns.map(col => `<w:gridCol w:w="${col.width}"/>`).join('')
  const header = row(columns)
  return tables.map(({ title, rows }, index) => {
    const seq = `<w:fldSimple w:instr="SEQ Table">${run(String(start + index))}</w:fldSimple>`
    return `<w:p><w:pPr><w:pStyle w:val="Caption"/></w:pPr>${run(prefix + ' ')}${seq}${run('　' + title)}</w:p>
<w:tbl><w:tblPr><w:tblW w:w="${width}" w:type="dxa"/><w:jc w:val="center"/>${borders}
<w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="72" w:type="dxa"/><w:right w:w="72" w:type="dxa"/></w:tblCellMar></w:tblPr>
<w:tblGrid>${grid}</w:tblGrid>${header}${rows.map(values => row(columns, values)).join('')}</w:tbl>`
  }).join('')

}

export async function threeLineDocx(columns: WordColumn[], tables: WordTable[], prefix: string) {
  return packageWord(wordTables(columns,tables,prefix))
}

export type DocumentOptions = {
  margin: number
  font: '宋体'|'微软雅黑'|'仿宋'
  images: { svg: string; pngBase64: string }[]
}

/** A single DrawingML picture with an Office SVG extension. Older
 * readers use the ordinary PNG reference at the same physical size. */
export function wordImageFill(id: number) {
  return `<pic:blipFill><a:blip r:embed="rPic${id}">
<a:extLst><a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}">
<asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="rSvg${id}"/>
</a:ext></a:extLst></a:blip><a:stretch><a:fillRect/></a:stretch></pic:blipFill>`
}

const headings = [1,2,3].map((level,i)=>`<w:style w:type="paragraph" w:styleId="Heading${level}">
<w:name w:val="heading ${level}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>
<w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="240" w:after="140"/><w:outlineLvl w:val="${i}"/></w:pPr>
<w:rPr><w:rFonts w:eastAsia="黑体"/><w:b/><w:sz w:val="${[36,30,26][i]}"/></w:rPr></w:style>`).join('')

export async function packageWord(body: string, options?:DocumentOptions) {
  const zip = new JSZip()
  const images = options?.images ?? []
  const margin = options?.margin ?? 1440
  const imageLinks = images.map(({ svg, pngBase64 }, i) => {
    const id = i + 1
    const stem = `media/figure${id}`
    zip.file(`word/${stem}.png`, pngBase64, { base64: true, compression: 'STORE' })
    zip.file(`word/${stem}.svg`, svg)
    return `<Relationship Id="rPic${id}" Type="${rel}/image" Target="${stem}.png"/>
<Relationship Id="rSvg${id}" Type="${rel}/image" Target="${stem}.svg"/>`
  }).join('')
  const font=options && ['宋体','微软雅黑','仿宋'].includes(options.font)?options.font:'宋体'
  zip.file('[Content_Types].xml', `${xml}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>${images.length ? `
<Default Extension="png" ContentType="image/png"/>
<Default Extension="svg" ContentType="image/svg+xml"/>` : ''}
<Override PartName="/word/document.xml" ContentType="${mime}.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="${mime}.styles+xml"/></Types>`)
  zip.file('_rels/.rels', `${xml}<Relationships xmlns="${packageRel}">
<Relationship Id="rId1" Type="${rel}/officeDocument" Target="word/document.xml"/></Relationships>`)
  zip.file('word/_rels/document.xml.rels', `${xml}<Relationships xmlns="${packageRel}">
<Relationship Id="rId1" Type="${rel}/styles" Target="styles.xml"/>${imageLinks}</Relationships>`)
  zip.file('word/styles.xml', options?styles.replace('宋体',font).replace('</w:styles>',headings+'</w:styles>'):styles)
  zip.file('word/document.xml', `${xml}<w:document xmlns:w="${word}" xmlns:r="${rel}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${body}
<w:sectPr><w:pgSz w:w="${options?11906:12240}" w:h="${options?16838:15840}"/><w:pgMar w:top="${margin}" w:right="${margin}" w:bottom="${margin}" w:left="${margin}" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>
</w:body></w:document>`)
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
}
