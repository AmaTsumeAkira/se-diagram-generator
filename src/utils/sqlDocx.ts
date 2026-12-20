import { parseSql, type SqlTable } from './sqlParser'
import { resolveTableLabel } from './sqlNaming'
import { threeLineDocx, type WordColumn } from './wordThreeLine'

export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
export class SqlDocxInputError extends Error {}

const labels = {
  zh: {
    headers: ['字段名', '数据类型', '键', '可空', '默认值', '说明'],
    table: '表', pk: '主键', fk: '外键', unique: '唯一', yes: '是', no: '否', reference: '引用',
    invalid: '请提供包含字段定义的 CREATE TABLE 建表语句。', limit: '一次可导出最多 500 张表、合计 10000 个字段，请分批导出。',
    filename: '数据库表结构（三线表）.docx',
  },
  en: {
    headers: ['Field', 'Data type', 'Key', 'Nullable', 'Default', 'Description'],
    table: 'Table', pk: 'PK', fk: 'FK', unique: 'UQ', yes: 'Yes', no: 'No', reference: 'References',
    invalid: 'Provide a valid CREATE TABLE statement with columns.', limit: 'Export at most 500 tables and 10,000 columns at a time.',
    filename: 'Database tables.docx',
  },
}

function tableTitle(table: SqlTable, language: keyof typeof labels) {
  const name = table.qualifiedName ?? table.name
  const title = table.comment?.trim() || (language === 'zh' ? resolveTableLabel({ name }) : '')
  if (!title || title === name || name.endsWith('.' + title)) return name
  return language === 'zh' ? `${title}（${name}）` : `${title} (${name})`
}

// Read physical tables directly. ER layout, suggested links and M:N merging must not change the dictionary.
function tableRows(table: SqlTable, names: Map<string, string>, t: typeof labels.zh) {
  const references = new Map<string, string[]>()
  for (const key of table.foreignKeys) {
    const columns = key.columns ?? [key.column]
    const targets = key.refColumns ?? [key.refColumn]
    columns.forEach((column, i) => {
      const refs = references.get(column) ?? []
      if (!key.unresolved) refs.push(`${t.reference} ${names.get(key.refTable) ?? key.refTable}.${targets[i]}`)
      references.set(column, refs)
    })
  }
  return table.columns.map(column => {
    const refs = references.get(column.name)
    const keys = [
      column.isPrimaryKey && t.pk,
      refs && t.fk,
      !column.isPrimaryKey && column.isUnique && t.unique,
    ].filter(Boolean)
    const description = [column.comment, ...(refs ?? [])].filter(Boolean).join('\n')
    return [
      column.name, column.type || '—', keys.join('\n') || '—',
      column.isPrimaryKey || column.isNotNull ? t.no : t.yes,
      column.defaultValue ?? '—', description || '—',
    ]
  })
}

// Keep the same grid across tables. Reserve space for long expressions such as
// CURRENT_TIMESTAMP, but give it back to names and descriptions for short defaults.
function wordColumns(tables: SqlTable[], language: keyof typeof labels): WordColumn[] {
  let defaults = 1150
  for (const table of tables) {
    for (const { defaultValue } of table.columns) {
      if (!defaultValue) continue
      let width = 160 // left and right cell margins, in twips
      for (const ch of defaultValue) {
        width += /[A-Z_]/.test(ch) ? 145 : ch.charCodeAt(0) < 128 ? 105 : 210
        if (width >= 2640) break
      }
      defaults = Math.max(defaults, Math.min(width, 2640))
    }
  }
  const nullable = language === 'en' ? 980 : 700
  const key = 700
  const available = 9360 - defaults - nullable - key
  const name = Math.round(available * 0.30)
  const type = Math.round(available * 0.35)
  const widths = [name, type, key, nullable, defaults, available - name - type]
  return labels[language].headers.map((title, i) => ({
    title, width: widths[i], centered: i >= 2 && i <= 4,
  }))
}

export function sqlDictionary(sql:string,language:keyof typeof labels='zh') {
  const t = labels[language]
  const input = parseSql(sql)
  const { tables, errors, warnings } = input
  if (errors.length || !tables.length || tables.some(table => !table.columns.length))
    throw new SqlDocxInputError(language === 'zh' && errors.length ? errors.join('\n') : t.invalid)
  const columnCount = tables.reduce((count, table) => count + table.columns.length, 0)
  if (tables.length > 500 || columnCount > 10000) throw new SqlDocxInputError(t.limit)

  const names = new Map(tables.map(table => [table.name, table.qualifiedName ?? table.name]))
  const data = tables.map(table => ({
    title: tableTitle(table, language),
    rows: tableRows(table, names, t),
  }))
  return {input,columns:wordColumns(tables,language),data,prefix:t.table,filename:t.filename,warnings,tableCount:tables.length,columnCount}
}

export async function buildSqlDocx(sql: string, language: keyof typeof labels = 'zh') {
  const {columns,data,prefix,filename,warnings,tableCount,columnCount}=sqlDictionary(sql,language)
  const bytes = await threeLineDocx(columns,data,prefix)
  return { bytes, filename, warnings, tableCount, columnCount }
}
