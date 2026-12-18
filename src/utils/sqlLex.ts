/**
 * text 保留字面量、标识符原文，syntax 只保留引号边界。注释在两者中都替换为空白。
 * 两个视图与输入的 UTF-16 下标一致，可按语法定位，按原文取值。
 */
export interface SqlView {
  text: string
  syntax: string
}

export function scanSql(input: string, errors: string[]): SqlView {
  const text: string[] = []
  const syntax: string[] = []
  let start = 0
  const append = (from: number, to: number, replacement?: string) => {
    const plain = input.slice(start, from)
    const clean = replacement === undefined ? ' '.repeat(to - from) : input.slice(from, to)
    text.push(plain, clean)
    syntax.push(plain, replacement ?? clean)
    start = to
  }

  const dollarQuote = /\$(?:[a-zA-Z_]\w*)?\$/y
  for (let i = 0; i < input.length;) {
    const ch = input[i]
    if (input.startsWith('--', i) || (ch === '#' && (i === 0 || /\s/.test(input[i - 1])))) {
      const end = input.indexOf('\n', i)
      append(i, end < 0 ? input.length : end)
    } else if (input.startsWith('/*', i)) {
      let depth = 1, end = i + 2
      while (end < input.length && depth > 0) {
        if (input.startsWith('/*', end)) { depth++; end += 2 }
        else if (input.startsWith('*/', end)) { depth--; end += 2 }
        else end++
      }
      if (depth) errors.push('SQL 块注释未闭合')
      append(i, end)
    } else if (ch === "'" || ch === '"' || ch === '`' || ch === '[') {
      const close = ch === '[' ? ']' : ch
      let end = i + 1
      while (end < input.length) {
        if (input[end] === '\\' && (ch === "'" || ch === '"')) { end += 2; continue }
        if (input[end] !== close) { end++; continue }
        if (input[end + 1] !== close) break
        end += 2
      }
      if (end >= input.length) {
        errors.push('SQL 字符串或标识符未闭合')
        append(i, input.length)
      } else {
        append(i, end + 1, ch + 'x'.repeat(end - i - 1) + close)
      }
    } else if (ch === '$' && (i === 0 || !/[\w$]/.test(input[i - 1]))) {
      dollarQuote.lastIndex = i
      const tag = dollarQuote.exec(input)?.[0]
      if (!tag) { i++; continue }
      const end = input.indexOf(tag, i + tag.length)
      if (end < 0) {
        errors.push('SQL 美元引号未闭合')
        append(i, input.length)
      } else {
        // PostgreSQL 的美元引号也可以是 DEFAULT 字面量，仅在语法视图中遮蔽。
        append(i, end + tag.length, 'x'.repeat(end + tag.length - i))
      }
    } else {
      i++
      continue
    }
    i = start
  }
  const tail = input.slice(start)
  return { text: text.join('') + tail, syntax: syntax.join('') + tail }
}

/** 用带 d 标志的正则在 syntax 中定位，从 text 中取回带引号的名字、注释等。 */
export function capture(text: string, match: RegExpExecArray, group: number): string {
  const [start, end] = match.indices![group]!
  return text.slice(start, end)
}

export function matchParen(syntax: string, openIdx: number): number {
  let depth = 0
  for (let i = openIdx; i < syntax.length; i++) {
    if (syntax[i] === '(') depth++
    if (syntax[i] === ')' && --depth === 0) return i
  }
  return -1
}

export function* splitTopLevel({ text, syntax }: SqlView): Generator<SqlView> {
  let depth = 0, start = 0
  for (let i = 0; i <= syntax.length; i++) {
    if (syntax[i] === '(') depth++
    if (syntax[i] === ')') depth--
    if (i === syntax.length || (syntax[i] === ',' && depth === 0)) {
      const part = syntax.slice(start, i).trim()
      if (part) yield { syntax: part, text: text.slice(start, i).trim() }
      start = i + 1
    }
  }
}
