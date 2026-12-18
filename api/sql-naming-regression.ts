import assert from 'node:assert/strict'
import { parseDiagram } from '../src/utils/configSerialize.ts'
import { chenProjection, configToERState, erToJson } from '../src/utils/erEditor.ts'
import { inferRelationships, applyInferredRelationships } from '../src/utils/sqlInference.ts'
import { buildErModel, deriveRelationships, parseSql, sqlToERConfig } from '../src/utils/sqlParser.ts'
import { resolveRelationLabel } from '../src/utils/sqlNaming.ts'
import { RELATIONS } from '../src/utils/sqlRelationRules.ts'
import { relationCases } from './sql-relation-cases.ts'

function parse(sql: string) {
  const result = parseSql(sql)
  assert.deepEqual(result.errors, [], sql)
  assert.deepEqual(result.warnings, [], sql)
  return result
}

// Compare the directed triple, not just whether the fallback word disappeared.
// In ambiguous cases the fixtures list acceptable alternatives separated by "/".
let count = 0
for (const { domain, sql, expected } of relationCases) {
  const { tables } = parse(sql)
  const before = structuredClone(tables)
  const links = deriveRelationships(tables)
  assert.equal(links.length, expected.length, domain)
  for (const [i, [parent, verbs, child]] of expected.entries()) {
    const actual = links[i]
    assert.deepEqual([actual.sourceTable, actual.targetTable], [parent, child], domain)
    assert.ok(verbs.split('/').includes(actual.label), `${domain}: ${actual.label} (expected ${verbs})`)
    count++
  }
  assert.deepEqual(tables, before)
  assert.deepEqual(deriveRelationships([...tables].reverse()).sort((a,b) => a.id.localeCompare(b.id)),
    links.sort((a,b) => a.id.localeCompare(b.id)), domain)
}
console.log(`PASS ${relationCases.length} SQL naming cases, ${count} directed relations, including negative controls`)

// Ensure every declared pair is reachable through the concept normalizer.
for (const [subject, row] of Object.entries(RELATIONS)) {
  for (const [object, verb] of Object.entries(row))
    assert.equal(resolveRelationLabel('ref_id', subject, undefined, object), verb, subject + ' / ' + object)
}

function roles(child: string, fields: string[], expected: string[], parent = 'users') {
  const sql = `CREATE TABLE ${parent}(id INT PRIMARY KEY);
    CREATE TABLE ${child}(id INT PRIMARY KEY, ${fields.map(field => field + ' INT REFERENCES ' + parent + '(id)').join(', ')});`
  assert.deepEqual(deriveRelationships(parse(sql).tables).map(r => r.label), expected, sql)
}
roles('orders', ['buyer_id', 'sellerId', 'created_by', 'updatedBy', 'reviewer_id', 'approved_by'],
  ['下单', '接单', '创建', '修改', '审核', '审批'])
roles('product_reviews', ['reviewer_id', 'buyer_id', 'seller_id'], ['发表', '发表', '获得'])
roles('comments', ['user_id', 'reply_to_user_id', 'mentioned_user_id'], ['发表', '收到', '被提及'])
roles('messages', ['send_user_id', 'receive_user_id', '发信用户编号', '收信用户编号'], ['发送', '接收', '发送', '接收'])
roles('leave_requests', ['employee_id', 'approval_user_id', 'audit_user_id'], ['申请', '审批', '审核'], 'employees')
roles('orders', ['shipping_address_id', 'billing_address_id'], ['用于收货', '用于开票'], 'addresses')
roles('flights', ['from_airport_id', 'to_airport_id'], ['始发', '到达'], 'airports')
roles('transfers', ['from_account_id', 'to_account_id'], ['转出', '转入'], 'accounts')
roles('stock_transfers', ['from_warehouse_id', 'to_warehouse_id'], ['调出', '调入'], 'warehouses')
roles('legacy_x', ['external_id', 'authorisation_id', 'created_at', 'audit_status', 'pid'], Array(5).fill('关联'))
roles('gongzixinxi', ['yuangong_id'], ['领取'], 'yuangong')
roles('tongzhigonggao', ['ref'], ['发布'], 'guanliyuan')
roles('orders', ['buyer_id'], ['下单'], 'sysUser')
const comments = parse(`
  CREATE TABLE users(id INT PRIMARY KEY);
  CREATE TABLE orders(a INT COMMENT '买家用户ID' REFERENCES users(id),
    b INT COMMENT '卖家用户编号' REFERENCES users(id));
  CREATE TABLE x(c INT COMMENT '业务编号' REFERENCES users(id),
    d INT COMMENT '关系：代签' REFERENCES users(id),
    e INT COMMENT '审核人（已废弃）' REFERENCES users(id));`)
assert.deepEqual(deriveRelationships(comments.tables).map(r => r.label), ['下单', '接单', '关联', '代签', '关联'])
console.log('PASS role context, CJK and Pinyin names, annotated verbs and ambiguous fields')

const legacy = parse(`
  CREATE TABLE a1(id INT PRIMARY KEY, student_no TEXT, student_name TEXT);
  CREATE TABLE a2(id INT PRIMARY KEY, course_id INT, student_id INT REFERENCES a1(id), score REAL);
  CREATE TABLE a3(id INT PRIMARY KEY, score REAL, ref INT REFERENCES a1(id));
  CREATE TABLE a4(id INT PRIMARY KEY, score REAL, student_id INT REFERENCES a1(id), course_id INT, order_no TEXT, order_amount REAL);
  -- 医生信息表
  CREATE TABLE x30(id INT PRIMARY KEY);
  -- 处方表
  CREATE TABLE x40(id INT PRIMARY KEY, ref INT REFERENCES x30(id));`)
assert.deepEqual(deriveRelationships(legacy.tables).map(r => r.label), ['取得', '关联', '关联', '开具'])
const implicit = parse(`
  CREATE TABLE m01(id BIGINT PRIMARY KEY) COMMENT='医生信息表';
  CREATE TABLE d92(id BIGINT PRIMARY KEY, m01_id BIGINT) COMMENT='处方表';`)
const offers = inferRelationships(implicit)
assert.deepEqual(offers.map(o => o.label), ['开具'])
assert.deepEqual(deriveRelationships(implicit.tables), [])
assert.deepEqual(deriveRelationships(applyInferredRelationships(implicit, [offers[0].id]).tables).map(r => r.label), ['开具'])
assert.deepEqual(inferRelationships(parse('CREATE TABLE wallets(id INT PRIMARY KEY); CREATE TABLE t(walletid INT);')), [])
console.log('PASS conjunctive field clues, conflicting evidence and consistent opt-in suggestions')

for (const [subject, verb, object, bridge] of [
  ['students', '选修', 'courses', 'student_courses'],
  ['users', '拥有', 'roles', 'user_roles'],
  ['roles', '拥有', 'permissions', 'role_permission'],
  ['authors', '撰写', 'books', 'book_author'],
  ['users', '收藏', 'posts', 'post_favorites'],
  ['users', '点赞', 'posts', 'post_likes'],
]) {
  for (const reversed of [true, false]) {
    const [a, b] = reversed ? [object, subject] : [subject, object]
    const source = parse(`CREATE TABLE ${bridge} (a INT REFERENCES ${a}(id), b INT REFERENCES ${b}(id), PRIMARY KEY(a,b));
      CREATE TABLE ${a} (id INT PRIMARY KEY); CREATE TABLE ${b} (id INT PRIMARY KEY);`)
    const conceptual = buildErModel(source.tables).relationships
    assert.deepEqual(conceptual.map(r => [r.sourceTable, r.label, r.targetTable]), [[subject, verb, object]], bridge)
    const raw = sqlToERConfig(source, { mergeManyToMany: false })
    if (bridge === 'student_courses')
      assert.deepEqual(raw.relationships.map(r => r.label).sort(), ['提交', '对应'].sort())
    const state = configToERState(parseDiagram(JSON.stringify(raw)))
    const stored = erToJson(state)
    const reloaded = configToERState(parseDiagram(stored))
    const view = chenProjection(reloaded)
    assert.equal(view.entities.length, 2)
    assert.deepEqual(view.relationships.map(r => [r.source, r.label, r.target, r.sourceCard, r.targetCard]),
      [['ent_' + subject, verb, 'ent_' + object, 'M', 'N']], bridge)
    assert.equal(erToJson(reloaded), stored, 'projection must preserve physical tables and labels')
    reloaded.relationships[0].source = 'newParent'
    assert.equal(chenProjection(reloaded).relationships[0].label, reloaded.entities[0].label, 'discard stale semantic hints')
  }
}
console.log('PASS direct and saved Chen M:N projections, reversed foreign keys and independent bridge actions')
