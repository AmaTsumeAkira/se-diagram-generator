import { capture, matchParen, scanSql, splitTopLevel, type SqlView } from './sqlLex'
import { fieldsFromTable } from './erFields'
// ====== SQL DDL Parser for ER Diagram Generation ======
//
// 不依赖 AI 的实体 / 关系识别。
//
// 历史问题：原实现用 `\(([\s\S]*?)\)` 非贪婪捕获建表体，遇到 `VARCHAR(50)` 这类
// 带括号的列类型就会提前截断 —— 该表之后的列、外键、表级主键全部丢失，
// 于是任何含 VARCHAR 的真实 schema 都推不出关系。
// 现在改为「引号与注释感知的括号配对扫描」，并在其上补：
//   · 列级 REFERENCES / 表级 FOREIGN KEY / ALTER TABLE ADD CONSTRAINT
//   · 表级 PRIMARY KEY / UNIQUE（用于判定 1:1）
//   · 注释（COMMENT、COMMENT ON、建表语句上方的 -- 行注释）→ 中文实体名与联系名
//   · 同表多个外键不再被折叠
// 表名与有方向的联系动词分别由 utils/sqlNaming.ts 推断。

import { createRelationNamer, resolveTableLabel, resolveSelfReferenceRoles } from './sqlNaming'
import type { RolePredictor } from './sqlRoleModel'
import type { JunctionRelation, SqlOrigin } from '../types/diagram'

export interface SqlColumn {
  name: string
  type: string
  isPrimaryKey: boolean
  isNotNull: boolean
  isUnique?: boolean
  /** 显式 DEFAULT 表达式，保留引号；'NULL' 与未声明默认值不同。 */
  defaultValue?: string
  comment?: string
  /** 列级外键：user_id INT REFERENCES users(id) */
  references?: { table: string; column: string }
}

export interface SqlForeignKey {
  /** 外键列（复合外键为逗号分隔的列名） */
  column: string
  refTable: string
  refColumn: string
  /** 引号内的列名本身可能包含逗号，字符串字段仅供兼容和显示。 */
  columns?: string[]
  refColumns?: string[]
  /** 显式引用未命中，不能用画图时生成的实体别名代替。 */
  unresolved?: boolean
  /** 该外键列被主键或唯一约束覆盖 → 1:1 而非 1:N */
  isUnique?: boolean
  /** Only set by explicit acceptance of a revalidated suggestion. */
  acceptedLabel?: string
  comment?: string
}

export interface SqlTable {
  name: string
  /** DDL 声明的物理表名，含 schema，不使用绘图时生成的别名。 */
  qualifiedName?: string
  /** 展示用名称：注释优先，其次内置词表，最后等于 name */
  label: string
  columns: SqlColumn[]
  primaryKeys: string[]
  foreignKeys: SqlForeignKey[]
  /** DDL 显式表注释（COMMENT '...' / COMMENT ON TABLE） */
  comment?: string
  /** 建表语句上方紧邻的 -- 行注释（仅作命名兜底） */
  lineComment?: string
  /** 表级唯一约束的列集合（含单列 UNIQUE 与主键），用于 1:1 判定 */
  uniqueSets?: string[][]
}

export interface SqlParseResult {
  tables: SqlTable[]
  errors: string[]
  warnings: string[]
}

// 旧调用方可只传列名字符串。解析期间始终保留有序数组，避免后续按逗号误拆列名。
interface ParsedForeignKey extends SqlForeignKey {
  columns: string[]
  refColumns: string[]
}

interface ParsedTable extends SqlTable {
  foreignKeys: ParsedForeignKey[]
  uniqueSets: string[][]
}

// ====== Relationship derivation ======

export interface ERRelationship {
  sqlOrigin?: SqlOrigin
  id: string
  label: string
  sourceTable: string
  targetTable: string
  sourceRole?: string
  targetRole?: string
  sourceCardinality: string  // '1' 或 'N'
  targetCardinality: string  // '1' 或 'N'
}

// ====== 低层扫描工具 ======

/** 只解码最外层引号，保留标识符里的句点、方括号和转义引号。 */
function cleanName(token: string): string {
  const name = token.trim()
  const close = name[0] === '[' ? ']' : name[0]
  if (!['[', '"', '`'].includes(name[0]) || !name.endsWith(close)) return name
  return name.slice(1, -1).replaceAll(close + close, close)
}

function nameParts(token: string): string[] {
  const parts: string[] = []
  const { syntax } = scanSql(token, [])
  let start = 0
  for (let i = 0; i <= syntax.length; i++) {
    if (i !== syntax.length && syntax[i] !== '.') continue
    parts.push(cleanName(token.slice(start, i)))
    start = i + 1
  }
  return parts
}

const pathKey = (parts: string[]) => JSON.stringify(parts.map(p => p.toLowerCase()))

/**
 * 标识符字符类：支持裸标识符 / `` `x` `` / "x" / [x]，并支持 CJK（PHP/MySQL 中文表名很常见）。
 * `\w` 不匹配中文，旧写法会把 `` CREATE TABLE `学生` `` 整条丢掉。
 */
const IDENT_BODY = '[^\\s`"\\[\\](),;.\']+'
const IDENT = '(?:\\[[^\\]]+\\]|"[^"]+"|`[^`]+`|' + IDENT_BODY + ')'
/** 限定名 schema.table（每一段都可带引号） */
const QUALIFIED_IDENT = IDENT + '(?:\\s*\\.\\s*' + IDENT + ')*'
/** 可选的 `CONSTRAINT <name> ` 前缀 */
const CONSTRAINT_PREFIX = '(?:CONSTRAINT\\s+' + IDENT + '\\s+)?'

// SQL Server 的 CLUSTERED / NONCLUSTERED、MySQL 的索引名均不属于键列。
const INDEX_OPTIONS = '(?:\\s+(?:CLUSTERED|NONCLUSTERED))?(?:\\s+USING\\s+' + IDENT + ')?\\s*\\('
const PK_RE = new RegExp('^' + CONSTRAINT_PREFIX + 'PRIMARY\\s+KEY' + INDEX_OPTIONS, 'i')
const UQ_RE = new RegExp('^' + CONSTRAINT_PREFIX +
  'UNIQUE(?:\\s+NULLS\\s+(?:NOT\\s+)?DISTINCT)?(?:\\s+(?:KEY|INDEX))?(?:\\s+' + IDENT + ')?' + INDEX_OPTIONS, 'i')
const FK_RE = new RegExp('^' + CONSTRAINT_PREFIX +
  'FOREIGN\\s+KEY(?:\\s+' + IDENT + ')?\\s*\\(([^()]*)\\)\\s*', 'id')
const REFERENCE = '\\bREFERENCES\\s+(' + QUALIFIED_IDENT + ')(?:\\s*\\(([^()]*)\\))?'
const COL_RE = new RegExp('^(' + IDENT + ')(?:\\s+([\\s\\S]+))?$', 'd')
const KEY_COLUMN_RE = new RegExp('^(' + IDENT + ')(?:\\s*\\(\\s*\\d+\\s*\\))?' +
  '(?:\\s+COLLATE\\s+' + QUALIFIED_IDENT + ')?(?:\\s+(?:ASC|DESC))?(?:\\s+NULLS\\s+(?:FIRST|LAST))?$', 'id')

/** 表达式索引不能当成底层普通列的唯一约束。整组识别成功后才使用。 */
function keyColumns(source: string): string[] | undefined {
  const view = scanSql(source, [])
  if (/(?:^|,)\s*(?:,|$)/.test(view.syntax)) return
  const columns: string[] = []
  for (const { text, syntax } of splitTopLevel(view)) {
    const part = KEY_COLUMN_RE.exec(syntax)
    if (!part) return
    columns.push(cleanName(capture(text, part, 1)))
  }
  return columns.length ? columns : undefined
}

/** 多词类型里允许的「续接词」：前一个词 → 可跟随的词 */
const TYPE_CONTINUATIONS: Record<string, string[]> = {
  DOUBLE: ['PRECISION'],
  NATIONAL: ['CHARACTER'],
  CHARACTER: ['VARYING', 'LARGE'],
  BIT: ['VARYING'],
  BINARY: ['VARYING', 'LARGE'],
  TIMESTAMP: ['WITH', 'WITHOUT'],
  TIME: ['WITH', 'WITHOUT', 'ZONE'],
  LOCAL: ['TIME'],
  LONG: ['VARCHAR', 'RAW'],
  INTERVAL: ['DAY', 'YEAR', 'MONTH', 'HOUR', 'MINUTE', 'SECOND'],
  DAY: ['TO'],
  YEAR: ['TO'],
  MONTH: ['TO'],
  HOUR: ['TO'],
  MINUTE: ['TO'],
  TO: ['SECOND', 'MINUTE', 'HOUR', 'DAY', 'MONTH', 'YEAR'],
}
/** MySQL 类型修饰词（可跟在任意类型后） */
const TYPE_MODIFIERS = new Set(['UNSIGNED', 'SIGNED', 'ZEROFILL', 'BINARY'])

function continuesType(lastWord: string, next: string): boolean {
  const n = next.toUpperCase()
  if (TYPE_MODIFIERS.has(n)) return true
  if (lastWord === 'WITH' || lastWord === 'WITHOUT') return n === 'TIME' || n === 'LOCAL'
  return (TYPE_CONTINUATIONS[lastWord] || []).includes(n)
}

const TYPE_NAME_RE = new RegExp('^' + QUALIFIED_IDENT)

/**
 * 解析列类型（保留多词类型整体）：
 *   DOUBLE PRECISION / TIMESTAMP WITH TIME ZONE / NATIONAL CHARACTER VARYING(30)
 *   BIT VARYING(8) / ENUM('x','y','z') / INT UNSIGNED / DECIMAL(10,2)
 * 旧实现只取第一个词，导致 `DOUBLE PRECISION` 退化成 `DOUBLE`。
 * 约束关键字（PRIMARY KEY / NOT NULL / DEFAULT / COMMENT…）不是续接词，因此不会被吞进类型。
 */
function readColumnType(rest: string, syntax: string): string {
  // SQLite 允许无类型列，约束不能被误识别成类型。
  if (!syntax || /^(?:CONSTRAINT|PRIMARY|NOT|UNIQUE|CHECK|DEFAULT|COLLATE|REFERENCES|GENERATED|AS)\b/i.test(syntax)) return ''
  const head = TYPE_NAME_RE.exec(syntax)
  if (!head) return 'TEXT'

  // PostgreSQL 自定义类型可以有 schema 和引号，原样保留其中的大小写。
  let out = rest.slice(0, head[0].length)
  if (/^[A-Za-z][A-Za-z0-9_]*$/.test(out)) out = out.toUpperCase()
  let lastWord = out
  let i = head[0].length

  for (;;) {
    let j = i
    while (j < rest.length && /\s/.test(rest[j])) j++

    if (rest[j] === '[') {
      const dimension = /^\[\s*\d*\s*\]/.exec(rest.slice(j))
      if (!dimension) break
      out += dimension[0]
      i = j + dimension[0].length
      continue
    }

    if (rest[j] === '(') {
      const close = matchParen(syntax, j)
      if (close < 0) break
      // 只大写类型名和修饰词，保留 ENUM 等参数中的原始字面量及转义。
      out += rest.slice(j, close + 1)
      i = close + 1
      continue
    }

    const word = /^[A-Za-z][A-Za-z0-9_]*/.exec(rest.slice(j))
    if (!word || !continuesType(lastWord, word[0])) break
    lastWord = word[0].toUpperCase()
    out += ' ' + lastWord
    i = j + word[0].length
  }

  return out
}

function unescapeComment(value: string): string {
  return value.replace(/''|\\'/g, "'")
}

function inlineComment({ text, syntax }: SqlView): string | undefined {
  const match = /\bCOMMENT\s*=?\s*'([^']*)'/id.exec(syntax)
  return match ? unescapeComment(capture(text, match, 1)) || undefined : undefined
}

// 同时跳过 GENERATED BY DEFAULT、ON DELETE SET DEFAULT 和表达式内部的约束词。
const COLUMN_CLAUSE = /[()]|\b(?:CASE|END|(?:BY|SET)\s+DEFAULT|DEFAULT|NOT\s+NULL|NULL|CHECK|REFERENCES|CONSTRAINT|UNIQUE|PRIMARY\s+KEY|GENERATED|COLLATE|COMMENT|AUTO_INCREMENT|ON\s+(?:UPDATE|DELETE|CONFLICT)|INVISIBLE|VISIBLE)\b/gi

function columnConstraints({ text, syntax }: SqlView) {
  let depth = 0, start = -1, end = syntax.length
  let isPrimaryKey = false, isUnique = false, isNotNull = false
  for (const token of syntax.matchAll(COLUMN_CLAUSE)) {
    const word = token[0].toUpperCase()
    if (word === '(' || word === 'CASE') { depth++; continue }
    if (word === ')' || word === 'END') { depth = Math.max(0, depth - 1); continue }
    if (depth) continue
    if (word.startsWith('PRIMARY')) isPrimaryKey = true
    if (word === 'UNIQUE') isUnique = true
    if (word.startsWith('NOT')) isNotNull = true
    if (start < 0 && word === 'DEFAULT') start = token.index + word.length
    else if (start >= 0 && end === syntax.length) {
      // DEFAULT NULL 的 NULL 是值，后续的 NULL 才是列约束。
      if (word !== 'NULL' || syntax.slice(start, token.index).trim()) end = token.index
    }
  }
  const defaultValue = start < 0 ? undefined : text.slice(start, end).trim() || undefined
  return { isPrimaryKey, isUnique, isNotNull, defaultValue }
}

/** 仅向上扫描紧邻 CREATE TABLE 的注释，不重复切分之前的全部 SQL。 */
function leadingComment(sql: string, end: number): string | undefined {
  const collected: string[] = []
  while (end > 0) {
    const start = sql.lastIndexOf('\n', end - 1) + 1
    const line = sql.slice(start, end).trim()
    end = start - 1
    if (!line && !collected.length) continue
    const comment = line.match(/^(?:--|\/\/)\s*(.+)$/)
    if (!comment) break
    collected.push(comment[1].trim())
  }
  return collected.length ? collected.reverse().join(' ') : undefined
}

// ====== 列与约束解析 ======

const TABLE_CONSTRAINT_SKIP = /^(?:FULLTEXT\s+|SPATIAL\s+)?(?:INDEX|KEY)(?:\s|\()/i
const CHECK_CONSTRAINT_RE = new RegExp('^' + CONSTRAINT_PREFIX + 'CHECK\\s*\\(', 'i')

const UNSUPPORTED_KEY = /^(?:CONSTRAINT|PRIMARY\s+KEY|UNIQUE|FOREIGN\s+KEY)\b/i

function collectKey(
  table: ParsedTable, { text, syntax }: SqlView, open: number, primary: boolean, warnings: string[],
) {
  const close = matchParen(syntax, open)
  const columns = close < 0 ? undefined : keyColumns(text.slice(open + 1, close))
  if (!columns) {
    warnings.push(`表 "${table.name}" 的键表达式未能转换为列名，已跳过该约束`)
  } else if (primary) {
    table.primaryKeys.push(...columns)
  } else {
    table.uniqueSets.push(columns)
  }
}

function collectReference(columns: string[], text: string, match: RegExpExecArray): ParsedForeignKey | undefined {
  // PostgreSQL / SQLite 中省略目标列意味着引用目标表的有序主键，留到所有 ALTER 处理完再补齐。
  if (match[2] === undefined && /^\s*\(/.test(text.slice(match.index + match[0].length))) return
  const refColumns = match[2] === undefined ? [] : keyColumns(capture(text, match, 2))
  if (!refColumns) return
  return { column: columns.join(','), columns, refTable: capture(text, match, 1), refColumn: refColumns.join(','), refColumns }
}

/** CREATE 列表与 ALTER ADD 共用约束解析，防止两条导入路径得出不同的基数。 */
function parseDefinition(table: ParsedTable, view: SqlView, errors: string[], warnings: string[]) {
  const { text, syntax } = view
  const pk = PK_RE.exec(syntax)
  const key = pk || UQ_RE.exec(syntax)
  if (key) {
    collectKey(table, view, key[0].length - 1, !!pk, warnings)
    return
  }
  const fk = FK_RE.exec(syntax)
  if (fk) {
    const columns = keyColumns(capture(text, fk, 1))
    const start = fk[0].length
    const ref = new RegExp('^' + REFERENCE, 'id').exec(syntax.slice(start))
    const link = columns && ref && collectReference(columns, text.slice(start), ref)
    if (link) table.foreignKeys.push(link)
    else warnings.push(`表 "${table.name}" 的外键定义无法解析：${text.slice(0, 100)}`)
    return
  }
  if (CHECK_CONSTRAINT_RE.test(syntax)) return
  if (UNSUPPORTED_KEY.test(syntax)) {
    warnings.push(`表 "${table.name}" 的约束未识别：${text.slice(0, 100)}`)
    return
  }
  if (TABLE_CONSTRAINT_SKIP.test(syntax)) return

  const col = COL_RE.exec(syntax)
  if (!col) {
    errors.push(`表 "${table.name}" 中的定义无法解析：${text.slice(0, 60)}`)
    return
  }
  const name = cleanName(capture(text, col, 1))
  const constraints = col[2] ?? ''
  const rest = constraints ? capture(text, col, 2) : ''
  const declaration = { text: rest, syntax: constraints }
  const column: SqlColumn = {
    name, type: readColumnType(rest, constraints),
    ...columnConstraints(declaration),
    comment: inlineComment(declaration),
  }
  if (column.isPrimaryKey) table.primaryKeys.push(name)
  if (column.isUnique) table.uniqueSets.push([name])
  table.columns.push(column)
  // 一列可能有多个 REFERENCES。SqlColumn.references 保留第一条以兼容旧调用方。
  let found = 0
  for (const match of constraints.matchAll(new RegExp(REFERENCE, 'gid'))) {
    const link = collectReference([name], rest, match)
    if (!link) continue
    found++
    table.foreignKeys.push(link)
    column.references ??= { table: link.refTable, column: link.refColumn }
  }
  if (found !== (constraints.match(/\bREFERENCES\b/gi)?.length ?? 0)) {
    warnings.push(`字段 "${table.name}.${name}" 存在无法解析的 REFERENCES 约束`)
  }
}

/** 将约束中的列名还原到声明大小写，区分大小写时优先精确命中。 */
function declaredColumn(table: SqlTable, name: string) {
  const exact = table.columns.find(c => c.name === name)
  if (exact) return exact
  const matches = table.columns.filter(c => c.name.toLowerCase() === name.toLowerCase())
  return matches.length === 1 ? matches[0] : undefined
}

function resolveKeys(table: ParsedTable, warnings: string[]) {
  function resolve(names: string[], kind: string): string[] {
    const columns: string[] = []
    for (const name of names) {
      const column = declaredColumn(table, name)
      if (!column || columns.includes(column.name)) {
        warnings.push(`表 "${table.name}" 的${kind}列 "${name}" 不存在或重复，已跳过该约束`)
        return []
      }
      columns.push(column.name)
    }
    return columns
  }
  table.primaryKeys = resolve(table.primaryKeys, '主键')
  table.uniqueSets = table.uniqueSets.map(group => resolve(group, '唯一键')).filter(group => group.length > 0)
  if (table.primaryKeys.length) table.uniqueSets.push([...table.primaryKeys])
  for (const column of table.columns) {
    column.isPrimaryKey = table.primaryKeys.includes(column.name)
    column.isUnique = table.uniqueSets.some(set => set.length === 1 && set[0] === column.name)
  }
}

function resolveForeignKeys(table: ParsedTable, lookup: (path: string[]) => SqlTable | undefined, warnings: string[]) {
  for (const fk of table.foreignKeys) {
    const original = { table: fk.refTable, column: fk.refColumn }
    const targetPath = nameParts(fk.refTable)
    const target = lookup(targetPath)
    fk.refTable = target?.name ?? targetPath.join('.')
    const local = fk.columns.map(name => declaredColumn(table, name))
    fk.columns = fk.columns.map((name, i) => local[i]?.name ?? name)
    fk.column = fk.columns.join(',')
    const names = fk.refColumns.length ? fk.refColumns : target?.primaryKeys ?? []
    const remote = names.map(name => target && declaredColumn(target, name))
    fk.refColumns = names.map((name, i) => remote[i]?.name ?? name)
    fk.refColumn = fk.refColumns.join(',')
    const column = local.length === 1 ? local[0] : undefined
    if (column?.comment) fk.comment = column.comment
    if (column?.references?.table === original.table && column.references.column === original.column) {
      column.references = { table: fk.refTable, column: fk.refColumn }
    }

    // 完整检查两端列及列数。保留原始字段和约束以便用户查错，禁止产生误导性连线。
    const missing = local.findIndex(c => !c)
    const missingTarget = remote.findIndex(c => !c)
    let problem = ''
    if (missing >= 0) problem = `找不到本表列 "${fk.columns[missing]}"`
    else if (!target) problem = `无法解析目标表 "${fk.refTable}"`
    else if (!names.length) problem = `省略了目标列且目标表 "${target.name}" 缺少主键`
    else if (missingTarget >= 0) problem = `找不到目标列 "${target.name}.${names[missingTarget]}"`
    else if (local.length !== remote.length) problem = `与目标 "${fk.refTable}.${fk.refColumn}" 的列数不同`
    if (problem) {
      fk.unresolved = true
      warnings.push(`外键 "${table.name}.${fk.column}" ${problem}，已保留字段并跳过该连线`)
    }
    // 唯一键是外键列的子集即能保证最多一行；反过来，唯一键多含其他列时仍可能一对多。
    const columns = new Set(fk.columns)
    fk.isUnique = table.uniqueSets.some(group => group.every(name => columns.has(name)))
  }
}

// ====== 主解析 ======

const CREATE_TABLE_RE = new RegExp(
  '\\bCREATE\\s+(?:(?:GLOBAL|LOCAL)\\s+)?(?:(?:TEMP|TEMPORARY|UNLOGGED)\\s+)?TABLE\\s+' +
    '(IF\\s+NOT\\s+EXISTS\\s+)?(' + QUALIFIED_IDENT + ')\\s*\\(',
  'gid',
)
const ALTER_TABLE_RE = new RegExp(
  '\\bALTER\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?(?:ONLY\\s+)?(' + QUALIFIED_IDENT + ')' +
    '\\s+(?:WITH\\s+(?:NO)?CHECK\\s+)?([^;]+)',
  'gid',
)
const ALTER_COLUMN_RE = new RegExp(
  '^ALTER\\s+(?:COLUMN\\s+)?(' + IDENT + ')\\s+(?:SET\\s+DEFAULT\\s+([\\s\\S]+)|DROP\\s+DEFAULT|(SET|DROP)\\s+NOT\\s+NULL)$',
  'id',
)
const CREATE_UNIQUE_INDEX_RE = new RegExp(
  '\\bCREATE\\s+UNIQUE\\s+(?:(?:NON)?CLUSTERED\\s+)?INDEX\\s+(?:CONCURRENTLY\\s+)?' +
    '(?:IF\\s+NOT\\s+EXISTS\\s+)?(?:' + QUALIFIED_IDENT + '\\s+)?ON\\s+(?:ONLY\\s+)?(' + QUALIFIED_IDENT + ')' +
    INDEX_OPTIONS,
  'gid',
)
const COMMENT_ON_TABLE_RE = new RegExp(
  '\\bCOMMENT\\s+ON\\s+TABLE\\s+(' + QUALIFIED_IDENT + ")\\s+IS\\s+'((?:[^']|'')*)'",
  'gid',
)
const COMMENT_ON_COLUMN_RE = new RegExp(
  '\\bCOMMENT\\s+ON\\s+COLUMN\\s+(' + QUALIFIED_IDENT + ")\\s+IS\\s+'((?:[^']|'')*)'",
  'gid',
)

interface CreateEntry {
  index: number
  path: string[]
  base: string
  openIdx: number
  closeIdx: number
}

export function parseSql(sql: string): SqlParseResult {
  const tables: ParsedTable[] = []
  const errors: string[] = []
  const warnings: string[] = []
  const normalized = sql.replace(/\r\n?/g, '\n')
  const { text, syntax } = scanSql(normalized, errors)

  const entries: CreateEntry[] = []
  const declared = new Set<string>()
  const baseCount = new Map<string, number>()
  CREATE_TABLE_RE.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = CREATE_TABLE_RE.exec(syntax)) !== null) {
    const path = nameParts(capture(text, m, 2))
    const base = path.at(-1)!
    const openIdx = m.index + m[0].length - 1
    const closeIdx = matchParen(syntax, openIdx)
    if (closeIdx < 0) {
      errors.push(`表 "${path.join('.')}" 的括号未闭合，已跳过`)
      continue
    }
    CREATE_TABLE_RE.lastIndex = closeIdx + 1
    const key = pathKey(path)
    if (declared.has(key) && m[1]) continue // IF NOT EXISTS
    declared.add(key)
    entries.push({ index: m.index, path, base, openIdx, closeIdx })
    const name = base.toLowerCase()
    baseCount.set(name, (baseCount.get(name) ?? 0) + 1)
  }

  // 跨 schema 同名表用 schema 前缀区分。显示别名不参与外键解析。
  const usedNames = new Set<string>()
  const byLookup = new Map<string, ParsedTable>()
  const parsed: { table: SqlTable; schema: string }[] = []
  const lookup = (path: string[]) => byLookup.get(pathKey(path))
  for (const { path, base, index, openIdx, closeIdx } of entries) {
    const schema = path.slice(0, -1).join('.')
    const unique = baseCount.get(base.toLowerCase()) === 1
    const alias = unique || !schema ? base : path.join('_')
    let name = alias
    let suffix = 2
    while (!name || usedNames.has(name.toLowerCase())) name = `${alias}_${suffix++}`
    usedNames.add(name.toLowerCase())
    const end = syntax.indexOf(';', closeIdx + 1)
    const stop = end < 0 ? undefined : end
    const table: ParsedTable = {
      name, label: name, columns: [], primaryKeys: [], foreignKeys: [], uniqueSets: [],
      // 名称内部含句点时仍需标出边界，避免把 "a.b" 与 schema a 下的表 b 混为一谈。
      qualifiedName: path.map(part => part.includes('.') ? '"' + part.replaceAll('"', '""') + '"' : part).join('.'),
      comment: inlineComment({ text: text.slice(closeIdx + 1, stop), syntax: syntax.slice(closeIdx + 1, stop) }),
      lineComment: leadingComment(normalized, index),
    }
    const body = { text: text.slice(openIdx + 1, closeIdx), syntax: syntax.slice(openIdx + 1, closeIdx) }
    for (const view of splitTopLevel(body)) parseDefinition(table, view, errors, warnings)
    tables.push(table)
    parsed.push({ table, schema })
    if (unique) byLookup.set(pathKey([base]), table)
    if (schema) byLookup.set(pathKey(path), table)
  }

  for (const alter of syntax.matchAll(ALTER_TABLE_RE)) {
    const origin = capture(text, alter, 1)
    const table = lookup(nameParts(origin))
    const body = { text: capture(text, alter, 2), syntax: alter[2] }
    for (const view of splitTopLevel(body)) {
      const add = /^ADD\s+(?:COLUMN\s+)?(IF\s+NOT\s+EXISTS\s+)?/i.exec(view.syntax)
      if (!add) {
        // pg_dump 经常在创建序列后才为主键列设置 nextval 默认值。
        const change = ALTER_COLUMN_RE.exec(view.syntax)
        if (change) {
          const name = cleanName(capture(view.text, change, 1))
          const column = table && declaredColumn(table, name)
          if (!column) warnings.push(`未找到 ALTER TABLE 的目标列 "${origin}.${name}"`)
          else if (change[3]) column.isNotNull = change[3].toUpperCase() === 'SET'
          else column.defaultValue = change[2] && capture(view.text, change, 2)
        } else if (/^(?:DROP|RENAME|CHANGE|MODIFY)\b/i.test(view.syntax)) {
          warnings.push(`未应用表 "${origin}" 的变更：${view.text.slice(0, 100)}`)
        }
        continue
      }
      if (!table) {
        warnings.push(`未找到 ALTER TABLE 的目标表 "${origin}"`)
        break
      }
      const start = add[0].length
      const definition = { text: view.text.slice(start), syntax: view.syntax.slice(start) }
      const column = add[1] && COL_RE.exec(definition.syntax)
      if (column && declaredColumn(table, cleanName(capture(definition.text, column, 1)))) continue
      parseDefinition(table, definition, errors, warnings)
    }
  }

  for (const index of syntax.matchAll(CREATE_UNIQUE_INDEX_RE)) {
    const open = index.index! + index[0].length - 1
    const close = matchParen(syntax, open)
    const end = syntax.indexOf(';', open)
    const tableName = capture(text, index, 1)
    if (close < 0 || (end >= 0 && end < close)) {
      warnings.push(`表 "${tableName}" 的唯一索引括号未闭合`)
      continue
    }
    // 部分索引只限制部分记录，不能推得整条关系都是 1:1。
    if (/\bWHERE\b/i.test(syntax.slice(close + 1, end < 0 ? undefined : end))) continue
    const table = lookup(nameParts(tableName))
    if (table) collectKey(table, { text, syntax }, open, false, warnings)
    else warnings.push(`未找到唯一索引的目标表 "${tableName}"`)
  }

  for (const comment of syntax.matchAll(COMMENT_ON_TABLE_RE)) {
    const table = lookup(nameParts(capture(text, comment, 1)))
    if (table) table.comment = unescapeComment(capture(text, comment, 2))
  }
  for (const comment of syntax.matchAll(COMMENT_ON_COLUMN_RE)) {
    const path = nameParts(capture(text, comment, 1))
    const name = path.pop()!
    const table = lookup(path)
    const column = table && declaredColumn(table, name)
    if (column) column.comment = unescapeComment(capture(text, comment, 2))
  }

  // 跨表链接必须等到所有父表的 CREATE、ALTER 和独立唯一索引都收集完成。
  for (const table of tables) resolveKeys(table, warnings)
  for (const table of tables) {
    resolveForeignKeys(table, lookup, warnings)
    // 这里只传入去掉 schema 的标识符，内含的标点来自引号内的真实名称。
    table.label = /[."`[\]]/.test(table.name) && !table.comment ? table.name : resolveTableLabel(table)
  }

  // 展示名同样不能重复（shop.users / public.users 都会译成「用户」）：重复时补 schema 限定
  const labelCount = new Map<string, number>()
  for (const table of tables) labelCount.set(table.label, (labelCount.get(table.label) ?? 0) + 1)
  const usedLabels = new Set<string>()
  for (const { table, schema } of parsed) {
    if ((labelCount.get(table.label) ?? 0) > 1) {
      table.label = `${table.label} (${schema || table.name})`
    }
    let label = table.label
    let i = 2
    while (usedLabels.has(label)) label = `${table.label} #${i++}`
    usedLabels.add(label)
    table.label = label
  }

  if (tables.length === 0 && sql.trim().length > 0) {
    errors.push('未找到有效的 CREATE TABLE 语句')
  }

  return { tables, errors, warnings }
}

// ====== 由外键推导联系 ======

export function deriveRelationships(tables: SqlTable[], namer = createRelationNamer(tables), trackOrigin = false): ERRelationship[] {
  const physical = new Map(tables.map(t => [t.name, t.qualifiedName ?? t.name]))
  const relationships: ERRelationship[] = []
  const tableNames = new Set(tables.map((t) => t.name))
  const used = new Set<string>()
  const ids = new Set<string>()

  for (const table of tables) {
    for (const fk of table.foreignKeys) {
      if (fk.unresolved || !tableNames.has(fk.refTable)) continue
      // 同表同列同目标视为重复；同一目标的不同列（如收件人 / 发件人）不再被折叠
      const key = JSON.stringify([table.name, fk.columns ?? fk.column, fk.refTable, fk.refColumns ?? fk.refColumn])
      if (used.has(key)) continue
      used.add(key)

      // 外键侧是"多"侧；被唯一约束覆盖时（PK 兼 FK、UNIQUE 外键）退化为 1:1
      const oneToOne = !!fk.isUnique
      const roles = table.name === fk.refTable ? resolveSelfReferenceRoles(fk.column) : undefined
      // 同一列允许指向多个表或同一表的不同唯一键。首条保留原 ID，后续依次消歧。
      const base = `rel_${table.name}_${fk.column}`
      let id = base, suffix = 2
      while (ids.has(id)) id = `${base}_${suffix++}`
      ids.add(id)
      const label = fk.acceptedLabel ?? namer.foreignKey(fk.column, fk.refTable, fk.comment, table.name)
      relationships.push({
        id, label,
        ...(trackOrigin && { sqlOrigin: { table: physical.get(table.name)!, original: label,
          parent: physical.get(fk.refTable), columns: fk.columns ?? [fk.column], referenced: fk.refColumns ?? [fk.refColumn],
          accepted: fk.acceptedLabel !== undefined || undefined } }),
        sourceRole: roles?.[0],
        targetRole: roles?.[1],
        sourceTable: fk.refTable,
        targetTable: table.name,
        sourceCardinality: '1',
        targetCardinality: oneToOne ? '1' : 'N',
      })
    }
  }

  return relationships
}

// ====== 概念层视图：纯连接表折叠为 M:N ======

/** 只有审计/备注类附加列时，仍视为"纯连接表" */
const AUDIT_COLUMN = /^(created?_?(at|time|by)|updated?_?(at|time|by)|deleted?_?(at|flag)|is_?deleted|create_?time|update_?time|create_?by|update_?by|remark|note|memo|sort|order_?num|seq|version|备注|创建时间|更新时间|创建人|修改时间|排序|序号)$/i

/**
 * 是否为"纯连接表"：恰好两个外键、主键正好是这两列、且没有业务附加列。
 * 这类表在 Chen 表示法里应折叠成一个 M:N 联系（菱形），而不是保留关联实体。
 */
export function isPureJunction(table: SqlTable): boolean {
  if (table.foreignKeys.length !== 2 || table.foreignKeys.some(fk => fk.isUnique)) return false
  const fkCols = table.foreignKeys.flatMap((f) => f.columns ?? f.column.split(',').map((c) => c.trim()))
  if (fkCols.length !== 2 || new Set(fkCols).size !== 2) return false
  if (table.primaryKeys.length !== 2) return false
  const pk = new Set(table.primaryKeys)
  if (!fkCols.every((c) => pk.has(c))) return false
  if (table.foreignKeys[0].refTable === table.foreignKeys[1].refTable) return false
  const keyCols = new Set(fkCols)
  const payload = table.columns.filter(
    (c) => !keyCols.has(c.name) && !c.isPrimaryKey && !AUDIT_COLUMN.test(c.name),
  )
  return payload.length === 0
}

export interface DeriveOptions {
  trackOrigin?: boolean
  /** 是否把纯连接表折叠成 M:N 联系（Chen 表示法）。默认 true */
  mergeManyToMany?: boolean
  predictRole?: RolePredictor
}

export interface ErModel {
  /** 参与绘图的实体（已剔除被折叠的连接表） */
  entities: SqlTable[]
  relationships: ERRelationship[]
}

export function findCollapsibleJunctions(tables: SqlTable[]): SqlTable[] {
  // 仅折叠双亲齐全且没有入向引用的连接表。否则会生成悬空关系或丢失指向本表的外键。
  const names = new Set(tables.map((table) => table.name))
  const referenced = new Set(tables.flatMap((table) => table.foreignKeys.filter((fk) => !fk.unresolved).map((fk) => fk.refTable)))
  return tables.filter((table) =>
    !referenced.has(table.name) && isPureJunction(table) && table.foreignKeys.every((fk) => !fk.unresolved && names.has(fk.refTable)),
  )
}

/** 概念层 ER 模型：实体 + 联系（可选折叠纯连接表为 M:N） */
export function buildErModel(tables: SqlTable[], opts: DeriveOptions = {}, namer = createRelationNamer(tables, opts.predictRole)): ErModel {
  if (opts.mergeManyToMany === false) {
    return { entities: tables, relationships: deriveRelationships(tables, namer, opts.trackOrigin) }
  }

  const junctions = findCollapsibleJunctions(tables)
  const collapsedNames = new Set(junctions.map((t) => t.name))
  const entities = tables.filter((t) => !collapsedNames.has(t.name))

  const relationships: ERRelationship[] = junctions.map((j) => {
    const [a, b] = j.foreignKeys
    return {
      id: `rel_mn_${j.name}`,
      ...namer.junction(j, a.refTable, b.refTable),
      sourceCardinality: 'M',
      targetCardinality: 'N',
    }
  })

  relationships.push(...deriveRelationships(entities, namer))
  return { entities, relationships }
}

// ====== Convert parse result to ER diagram node/edge config ======

export interface ERNodeConfig {
  sqlOrigin?: SqlOrigin
  junction?: boolean
  junctionRelation?: JunctionRelation
  fields?: ReturnType<typeof fieldsFromTable>
  id: string
  type: string  // 'erEntity' or 'erDiamond'
  label: string
}

export interface EREdgeConfig {
  id: string
  source: string
  target: string
  sourceRole?: string
  targetRole?: string
  sourceCard?: string
  targetCard?: string
}

export function sqlToERConfig(result: SqlParseResult, opts: DeriveOptions = {}): {
  nodes: ERNodeConfig[]
  edges: EREdgeConfig[]
  relationships: ERRelationship[]
} {
  const nodes: ERNodeConfig[] = []
  const edges: EREdgeConfig[] = []

  const namer = createRelationNamer(result.tables, opts.predictRole)
  const { entities, relationships } = buildErModel(result.tables, opts, namer)
  const junctions = new Set(opts.mergeManyToMany === false ? findCollapsibleJunctions(result.tables) : [])

  // id 兜底唯一化：名称归一后仍然保证节点 id 不撞车（撞车会让两个实体框完全重叠）
  const usedIds = new Set<string>()
  const claimId = (base: string): string => {
    const safe = base.replace(/[.\s]+/g, '_')
    let id = safe
    let i = 2
    while (!id || usedIds.has(id)) id = `${safe}_${i++}`
    usedIds.add(id)
    return id
  }
  // Claim every ID before resolving junction endpoints, including forward references.
  const entityId = new Map(entities.map(table => [table.name, claimId(`ent_${table.name}`)]))
  for (const table of entities) {
    const node: ERNodeConfig = {
      id: entityId.get(table.name)!, type: 'erEntity', label: table.label || table.name, fields: fieldsFromTable(table),
    }
    if (opts.trackOrigin) node.sqlOrigin = { table: table.qualifiedName ?? table.name, original: node.label }
    if (junctions.has(table)) {
      const [a, b] = table.foreignKeys
      const rel = namer.junction(table, a.refTable, b.refTable)
      node.junction = true
      node.junctionRelation = {
        label: rel.label, source: entityId.get(rel.sourceTable)!, target: entityId.get(rel.targetTable)!,
      }
    }
    nodes.push(node)
  }

  for (const rel of relationships) {
    // 用联系自身的 id 做菱形 id：同一对实体之间的多条联系（如收件人 / 发件人）不会撞名
    const diamondId = claimId(`dia_${rel.id}`)
    nodes.push({ id: diamondId, type: 'erDiamond', label: rel.label, ...(rel.sqlOrigin && { sqlOrigin: rel.sqlOrigin }) })

    const source = entityId.get(rel.sourceTable) ?? `ent_${rel.sourceTable}`
    const target = entityId.get(rel.targetTable) ?? `ent_${rel.targetTable}`
    edges.push({
      id: `e_${source}_${diamondId}`,
      source,
      target: diamondId,
      sourceRole: rel.sourceRole,
      sourceCard: rel.sourceCardinality,
      targetCard: '',
    })
    edges.push({
      id: `e_${diamondId}_${target}`,
      source: diamondId,
      target,
      sourceCard: '',
      targetRole: rel.targetRole,
      targetCard: rel.targetCardinality,
    })
  }

  return { nodes, edges, relationships }
}
