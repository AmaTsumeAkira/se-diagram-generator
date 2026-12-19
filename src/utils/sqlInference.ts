import type { SqlColumn, SqlForeignKey, SqlParseResult, SqlTable } from './sqlParser'
import { createRelationNamer, predictRoleSafely, singular, sqlNameParts, TABLE_WORDS, unsafeRoleHint } from './sqlNaming'
import type { RolePredictor } from './sqlRoleModel'

/** Suggestions are never part of parseSql. Only explicitly accepted IDs may change the model. */
export interface InferredRelationship {
  id: string
  childTable: string
  column: string
  parentTable: string
  refColumn: string
  confidence: 'high' | 'medium'
  reason: string
  reasonEn: string
  /** Diagram direction, from the referenced parent to the child. */
  cardinality: '1:1' | '1:N'
  label: string
}

type Evidence = 'name' | 'prefix' | 'qualified' | 'role' | 'hierarchy' | 'abbreviation' | 'model'
const reasons: Record<Evidence, [string, string]> = {
  name: ['字段名匹配表名，主键类型一致', 'Column name matches the table and key types agree'],
  prefix: ['去掉常用表前缀后名称匹配，主键类型一致', 'Names match without the table prefix and key types agree'],
  qualified: ['角色字段中包含表名，主键类型一致', 'Role-qualified field names the table and key types agree'],
  abbreviation: ['字段缩写匹配用户表，主键类型一致', 'Field abbreviation matches the user table and key types agree'],
  role: ['角色字段匹配唯一的人员表，主键类型一致', 'Role matches one person table and key types agree'],
  model: ['本地模型识别出人员角色，人员表唯一且主键类型一致，请核对', 'On-device role match with one person table and compatible keys. Check before adding.'],
  hierarchy: ['层级字段与本表主键类型一致', 'Hierarchy column matches the type of this table’s key'],
}

// Do not use loose SQL coercions as evidence. In particular, integer width and
// signedness must agree. Normalize dialect aliases and MySQL display widths.
const integerAliases = new Map([
  ['int2', 'smallint'], ['smallserial', 'smallint'], ['serial2', 'smallint'],
  ['int4', 'int'], ['integer', 'int'], ['serial', 'int'], ['serial4', 'int'],
  ['int8', 'bigint'], ['bigserial', 'bigint'], ['serial8', 'bigint'],
])
function keyType(raw: string): string | undefined {
  const type = raw.trim().toLowerCase().replace(/\s+/g, ' ').replace('character varying', 'varchar')
  if (/^(?:uuid|uniqueidentifier|text|(?:n?var)?char(?:\(\d+\))?|(?:var)?binary\(\d+\))$/.test(type)) return type
  const integer = /^(tinyint|smallint|mediumint|bigint|int[248]?|integer|(?:small|big)?serial[248]?)(?:\(\d+\))?(?: (signed|unsigned))?$/.exec(type)
  if (!integer || type.startsWith('tinyint(1)')) return
  return (integerAliases.get(integer[1]) ?? integer[1]) + (integer[2] === 'unsigned' ? ' unsigned' : '')
}

function tableStem(name: string): string {
  const words = sqlNameParts(name.replace(/(?:信息)?表$/, ''))
  const last = words.pop()
  return last ? [...words, singular(last)].join('_') : ''
}

// A plain lowercase suffix is ambiguous (valid, paid, ...). Only accept it after
// a known noun, e.g. userid, or as an explicit underscore/camel-case boundary.
function identifier(name: string) {
  const words = sqlNameParts(name.replace(/([\u4e00-\u9fa5])(?:编号|id)$/i, '$1_id'))
  const suffix = words.pop()
  if (!suffix) return
  if (suffix === 'uid' && !words.length) return { stem: 'user' }
  if (['id', 'uuid', '编号'].includes(suffix)) return { stem: tableStem(words.join('_')) }
  const noun = suffix.slice(0, -2)
  if (suffix.endsWith('id') && Object.hasOwn(TABLE_WORDS, noun)) return { stem: tableStem([...words, noun].join('_')) }
}

type Target = { table: SqlTable; evidence: Evidence; suggestedRole?: string }
const person = /^(?:user|employee|staff|member|用户|员工|会员)$/
const role = /^(?:sender|recipient|receiver|creator|reviewer|approver|assignee|发件人|收件人|创建人|审核人|审批人)$/
const hierarchy = /^(?:category|department|dept|organization|node|menu|group|分类|部门|组织|节点|菜单|分组)$/

/** Index names before checking types. A second matching table always makes a bare name ambiguous. */
function targetLookup(tables: SqlTable[], isActor: (name: string) => boolean, predict?: RolePredictor) {
  const targets = new Map<string, Target | null>()
  const people: SqlTable[] = []
  const prefix = /^(?:(?:t|tb|tbl|sys|biz|app)_)+/
  for (const table of tables) {
    const stem = tableStem(table.name)
    const bare = stem.replace(prefix, '')
    if (person.test(bare)) people.push(table)
    for (const key of new Set([stem, bare])) {
      if (key) targets.set(key, targets.has(key) ? null : { table, evidence: key === stem ? 'name' : 'prefix' })
    }
  }
  const soleActor = people.length === 1 && isActor(people[0].name) &&
    !tables.some(t => t !== people[0] && isActor(t.name))
  return (stem: string, child: SqlTable, column: SqlColumn, roleOnly: boolean): Target | undefined => {
    if (targets.has(stem)) {
      if (roleOnly) return
      const direct = targets.get(stem)
      if (direct && child !== direct.table) return direct
      return
    }
    // Only strip known role prefixes. Never match arbitrary suffixes such as
    // external_user_id to an unrelated local users table.
    const [qualifier, ...noun] = stem.split('_')
    if (!roleOnly && noun.length && (role.test(qualifier) || /^(?:shipping|billing|delivery)$/.test(qualifier))) {
      const target = targets.get(noun.join('_'))
      if (target && target.table !== child) return { table: target.table, evidence: 'qualified' }
    }
    const self = tableStem(child.name).replace(prefix, '')
    if ((hierarchy.test(self) && /^(?:parent|父级|上级)$/.test(stem)) ||
        (person.test(self) && /^(?:manager|supervisor|上级)$/.test(stem))) return { table: child, evidence: 'hierarchy' }
    if (!soleActor || child === people[0]) return
    if (role.test(stem)) return { table: people[0], evidence: 'role' }
    // Never use the model to break ties, invent a key type or bypass an explicit FK.
    if (predict && !column.isPrimaryKey) {
      const suggestedRole = predictRoleSafely(predict, column.name, column.comment)
      if (suggestedRole) return { table: people[0], evidence: 'model', suggestedRole }
    }
  }
}

function singleUnique(table: SqlTable, column: SqlColumn) {
  return column.isUnique || (column.isPrimaryKey && table.primaryKeys.length === 1) ||
    table.uniqueSets?.some(key => key.length === 1 && key[0].toLowerCase() === column.name.toLowerCase())
}

export function inferRelationships(parsed: SqlParseResult, predict?: RolePredictor): InferredRelationship[] {
  if (parsed.errors.length) return []
  const namer = createRelationNamer(parsed.tables, predict)
  const lookup = targetLookup(parsed.tables, namer.isActor, predict)
  const result: InferredRelationship[] = []
  for (const child of parsed.tables) {
    // Even an unresolved FK or a member of a composite FK has an explicit intent.
    const reserved = new Set(child.foreignKeys.flatMap(fk => fk.columns ?? fk.column.split(',')).map(s => s.trim().toLowerCase()))
    const fields = new Set(child.columns.map(c => sqlNameParts(c.name).join('_')))
    for (const column of child.columns) {
      if (column.references || reserved.has(column.name.toLowerCase())) continue
      const key = identifier(column.name)
      const name = sqlNameParts(column.name).join('_')
      const stem = key?.stem ?? (predict && /(?:_by|assigned_to)$/.test(name) ? name : '')
      if (!stem || fields.has(stem + '_type')) continue
      const target = lookup(stem, child, column, !key)
      if (!target || target.table.primaryKeys.length !== 1) continue
      const parent = target.table
      if (namer.isActor(parent.name) && unsafeRoleHint(column.name, column.comment)) continue
      const pk = parent.columns.find(c => c.isPrimaryKey)
      const type = keyType(column.type)
      if (!pk || pk === column || !identifier(pk.name) || !type || type !== keyType(pk.type)) continue
      const evidence = column.name.toLowerCase() === 'uid' ? 'abbreviation' : target.evidence
      const [reason, reasonEn] = reasons[evidence]
      const label = namer.foreignKey(column.name, parent.name, column.comment, child.name, target.suggestedRole)
      if (label === '关联' && (evidence === 'role' || evidence === 'model')) continue
      result.push({
        id: JSON.stringify([child.name, column.name, parent.name, pk.name]),
        childTable: child.name, column: column.name, parentTable: parent.name, refColumn: pk.name,
        confidence: evidence === 'name' ? 'high' : 'medium', reason, reasonEn,
        cardinality: singleUnique(child, column) ? '1:1' : '1:N',
        label,
      })
    }
  }
  return result
}

/** Recompute eligibility when applying so stale, duplicate or unknown IDs cannot add arbitrary links. */
export function applyInferredRelationships(parsed: SqlParseResult, selectedIds: string[], predict?: RolePredictor): SqlParseResult {
  if (!selectedIds.length) return parsed
  const selected = new Set(selectedIds)
  const additions = new Map<string, InferredRelationship[]>()
  for (const link of inferRelationships(parsed, predict)) {
    if (!selected.has(link.id)) continue
    const list = additions.get(link.childTable) ?? []
    list.push(link)
    additions.set(link.childTable, list)
  }
  if (!additions.size) return parsed
  const tables = parsed.tables.map(table => {
    const links = additions.get(table.name)
    if (!links) return table
    const inferred: SqlForeignKey[] = links.map(({ column, parentTable, refColumn, cardinality, label }) => ({
      column, columns: [column], refTable: parentTable, refColumn, refColumns: [refColumn],
      acceptedLabel: label, isUnique: cardinality === '1:1', comment: table.columns.find(c => c.name === column)?.comment,
    }))
    return { ...table, foreignKeys: [...table.foreignKeys, ...inferred] }
  })
  return { ...parsed, tables }
}
