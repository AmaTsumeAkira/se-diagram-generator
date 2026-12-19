/** Warnings use the original line numbers, even after stripping copied Markdown. */
const messages = {
  fragment: ['时序分支或循环已转成消息前缀，不绘制独立区域框。', 'Sequence blocks become message prefixes without separate frames.'],
  group: ['subgraph 分组将省略，仅导入内部节点与连线。', 'The subgraph boundary is omitted. Nodes and connections are retained.'],
  presentation: ['自定义样式或布局指令不会应用。', 'Custom styling or layout instructions are not applied.'],
  direction: ['沿用编辑器自动布局，可能与原始方向不同。', 'The editor uses its own layout direction.'],
  activation: ['激活条不会显示，消息仍会保留。', 'Activation bars are not drawn. Messages are retained.'],
  note: ['注释或自动编号不会显示。', 'Notes or automatic numbering are omitted.'],
  unsupported: ['无法识别本行语法，将跳过。', 'Unsupported syntax on this line will be skipped.'],
  arrow: ['特殊箭头将转换为普通连线。', 'A special arrow is converted to a standard connector.'],
  shape: ['此节点形状将转换为普通步骤。', 'This node shape is converted to a regular step.'],
} as const

export interface MermaidIssue {
  line: number
  code: keyof typeof messages
}
export type ReportIssue = (line: number, code: MermaidIssue['code']) => void

export function describeIssue({ line, code }: MermaidIssue, language: string) {
  return language.startsWith('en') ? 'Line ' + line + ' · ' + messages[code][1] : '第 ' + line + ' 行 · ' + messages[code][0]
}

function sourceLines(code: string) {
  // Rich text copied from chat can encode indentation and Markdown hard breaks.
  return code.split(/\r\n?|\n/).map(line => line
    .replace(/^(?:\s|&#(?:x0*20|0*32|x0*a0|0*160);|&nbsp;)+/i, '')
    .trimEnd().replace(/\\$/, '').trimEnd().replace(/;$/, ''))
}

export function mermaidLines(code: string) {
  return sourceLines(code).filter(Boolean)
}

// A semicolon may separate statements on the same line, or be part of a
// quoted label, a shape, an HTML entity or a one-line class body.
function statements(line: string) {
  if (!line.includes(';')) return [line]
  const chunks: string[] = []
  let start = 0, depth = 0, quoted = false, entity = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (quoted && ch === '\\') { i++; continue }
    if (ch === '"') quoted = !quoted
    if (quoted) continue
    if ('[({'.includes(ch)) depth++
    else if ('])}'.includes(ch)) depth = Math.max(0, depth - 1)
    else if (ch === '&') entity = true
    else if (ch === ';') {
      if (!depth && !entity) {
        chunks.push(line.slice(start, i).trim())
        start = i + 1
      }
      entity = false
    } else if (!/[\w#]/.test(ch)) entity = false
  }
  chunks.push(line.slice(start).trim())
  return chunks
}

const headers = {
  sequence: /^sequenceDiagram$/i,
  class: /^classDiagram(?:-v2)?$/i,
  graph: /^(?:flowchart|graph)\s+(TD|TB|BT|LR|RL)$/i,
}

function headerKind(text: string) {
  if (headers.sequence.test(text)) return 'sequence'
  if (headers.class.test(text)) return 'class'
  if (headers.graph.test(text)) return 'graph'
}

export function inferMermaidType(code: string) {
  for (const line of mermaidLines(code)) {
    const kind = headerKind(line.split(';', 1)[0].trim())
    if (kind) return kind === 'graph' ? 'flowchart' : kind
  }
  return 'flowchart'
}

export function readMermaidSource(code: string, kind: keyof typeof headers, report?: ReportIssue) {
  const source = sourceLines(code)
  const rows: { line: number; text: string }[] = []
  let found = false
  for (let i = 0; i < source.length; i++) {
    const raw = source[i]
    if (!raw || raw.startsWith('%%') || /^(?:\x60{3}|~~~)(?:mermaid)?$/i.test(raw)) continue
    const line = i + 1
    for (const text of statements(raw)) {
      if (!text) continue
      if (text.startsWith('%%')) break
      const header = headerKind(text)
      if (header) {
        if (header !== kind || found) return null
        found = true
        if (kind === 'graph' && !/\sT[DB]$/i.test(text)) report?.(line, 'direction')
        continue
      }
      if (!found && kind !== 'sequence') {
        report?.(line, 'unsupported')
        continue
      }
      rows.push({ line, text })
    }
  }
  return found || kind === 'sequence' ? rows : null
}

export function unwrapLabel(text: string) {
  return text.length > 1 && text.startsWith('"') && text.endsWith('"') ? text.slice(1, -1) : text
}
