import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { inspectSql } from './engine.ts'
import { applyInferredRelationships, inferRelationships } from '../src/utils/sqlInference.ts'
import { parseSql, sqlToERConfig } from '../src/utils/sqlParser.ts'
import { rolePredictor, type RoleModel, type RolePredictor } from '../src/utils/sqlRoleModel.ts'

const model: RoleModel = JSON.parse(readFileSync(new URL('../src/models/roles.json', import.meta.url), 'utf8'))
const predict = rolePredictor(model)
const users = 'CREATE TABLE users(id INT PRIMARY KEY); '
const people = (body: string) => users + 'CREATE TABLE orders(id INT PRIMARY KEY, ' + body + ');'

function labels(sql: string, predictRole?: RolePredictor) {
  const parsed = parseSql(sql)
  assert.deepEqual(parsed.errors, [])
  assert.deepEqual(parsed.warnings, [])
  return sqlToERConfig(parsed, { mergeManyToMany: false, predictRole }).relationships.map(r => r.label)
}

// Same action words, different domains. The relation must keep its FK direction.
for (const [parent, child, outgoing, incoming] of [
  ['users', 'messages', '发送', '接收'],
  ['accounts', 'payments', '支付', '收取'],
  ['wallets', 'transfers', '转出', '转入'],
]) {
  const link = ' INT REFERENCES ' + parent + '(id)'
  const sql = 'CREATE TABLE ' + parent + '(id INT PRIMARY KEY); CREATE TABLE ' +
    child + '(sender_id' + link + ', recipient_id' + link + ');'
  assert.deepEqual(labels(sql), [outgoing, incoming], child)
  assert.deepEqual(labels(sql, predict), [outgoing, incoming], child)
  assert.deepEqual(inspectSql({ sql }).relationships.map(r => [r.sourceTable, r.label, r.targetTable]),
    [[parent, outgoing, child], [parent, incoming, child]])
}

const repairs = `
  CREATE TABLE owners (owner_id INT PRIMARY KEY) COMMENT='业主';
  CREATE TABLE facilities (id INT PRIMARY KEY) COMMENT='设施';
  CREATE TABLE administrators (id INT PRIMARY KEY) COMMENT='管理员';
  CREATE TABLE technicians (id INT PRIMARY KEY) COMMENT='维修人员';
  CREATE TABLE repair_orders (id INT PRIMARY KEY,
    owner_id INT COMMENT '业主编号', facility_id INT,
    admin_id INT COMMENT '派单管理员', technician_id INT COMMENT '维修人员编号',
    FOREIGN KEY(owner_id) REFERENCES owners(owner_id),
    FOREIGN KEY(facility_id) REFERENCES facilities(id),
    FOREIGN KEY(admin_id) REFERENCES administrators(id),
    FOREIGN KEY(technician_id) REFERENCES technicians(id)) COMMENT='报修单';
  CREATE TABLE repair_reviews(id INT PRIMARY KEY, order_id INT UNIQUE REFERENCES repair_orders(id)) COMMENT='维修评价';`
const actions = ['提交', '涉及', '分派', '处理', '收到']
assert.deepEqual(labels(repairs), actions)
assert.deepEqual(labels(repairs, predict), actions)
assert.deepEqual(labels(repairs.replace(/ COMMENT\s*=?'[^']*'/g, ''), predict), actions)
assert.equal(inspectSql({ sql: repairs }).relationships[4].targetCardinality, '1')
assert.deepEqual(labels(repairs.replaceAll('repair_orders', 'x31')
  .replace("COMMENT='报修单'", '').replace('facility_id INT', 'facility_id INT, fault_description TEXT'), predict), actions)

const fields = ['secondary_reviewer_id', 'order_paid_by', 'final_approver_id']
const withFk = people(fields.map(c => c + ' INT REFERENCES users(id)').join(', '))
const implicit = people(fields.map(c => c + ' INT').join(', '))
const parsed = parseSql(implicit)
const suggested = inferRelationships(parsed, predict)
assert.deepEqual(labels(withFk, predict), ['审核', '支付', '审批'])
assert.deepEqual(labels(withFk, predict), suggested.map(x => x.label))
assert.deepEqual(inspectSql({ sql: implicit }).suggestions, suggested)
assert.deepEqual(inferRelationships(parsed), [])
assert.deepEqual(labels(implicit, predict), [])
const accepted = applyInferredRelationships(parsed, suggested.map(r => r.id), predict)
assert.deepEqual(sqlToERConfig(accepted).relationships.map(r => r.label), suggested.map(r => r.label))
assert.deepEqual(labels(people("ref_id INT COMMENT '关系：垫付' REFERENCES users(id)"), predict), ['垫付'])
assert.deepEqual(labels(people("user_id INT COMMENT '关系：关联' REFERENCES users(id)"), predict), ['关联'])
assert.deepEqual(labels(people('user_id INT REFERENCES users(id)'), predict), ['下单'])
console.log('PASS role context, alternate schemas, review consistency, overrides and FK direction')

// No guessed table pair can resurrect a retired or conflicting actor role.
for (const [field, note] of [
  ['approved_by', '已废弃'], ['last_sender_id', '旧系统发件人'], ['sender_id', '收件人'],
  ['reviewer_id', '不再使用的审核人'], ['ref_id', '计划付款人或收款人'], ['ref_id', '历史付款方'],
  ['ref_id', '打款人/收款人'], ['reviewer_id', '非审核人'], ['creator_id', '复核人'],
  ['external_user_id', '外部提交人'], ['reviewer_id', '审核状态'], ['ref_id', '审批人和经办人'],
]) {
  const def = field + " INT COMMENT '" + note + "'"
  assert.deepEqual(labels(people(def + ' REFERENCES users(id)'), predict), ['关联'], note)
  assert.deepEqual(inferRelationships(parseSql(people(def)), predict), [], note)
}
for (const field of ['审批人及经办人', '发件人或收件人', '发件人，收件人', '付款人(收款人)', '员工姓名', 'archived_sender']) {
  const name = field + '_id'
  assert.equal(predict(name), undefined)
  assert.deepEqual(labels(people('[' + name + '] INT REFERENCES users(id)'), predict), ['关联'])
  assert.deepEqual(inferRelationships(parseSql(people('[' + name + '] INT')), predict), [])
}
for (const table of ['admins', 'employees', 'teachers', 'customers']) {
  const many = people('sender_id INT, primary_reviewer_id INT') + 'CREATE TABLE ' + table + '(id INT PRIMARY KEY);'
  assert.deepEqual(inferRelationships(parseSql(many), predict), [], table)
}
for (const unusable of [() => { throw new Error('model unavailable') }, () => 'not a verb']) {
  assert.deepEqual(labels(withFk, unusable), labels(withFk))
  assert.deepEqual(inferRelationships(parsed, unusable), [])
}
for (const row of [[1, 1, 1, 1], [3, 1, 2, 1], [1, Infinity], new Array<number>(6)]) {
  assert.throws(() => rolePredictor({ ...model, weights: { x: row } }))
}
console.log('PASS stale and conflicting hints, ambiguous actors, corrupt models and inference failure')

// Development examples share role roots with the lexicon. They check that
// actor-specific evidence can refine a generic table pair, not generalization.
const contextExamples: [string, string, string, string][] = [
  ['users', 'orders', '审核', '区域复核职员 大额交易初审人员 线下核查人员'],
  ['users', 'orders', '支付', '货款代付职工 供应链汇款人 商城打款用户'],
  ['users', 'orders', '收取', '项目收款商户 首期受款人 结算收款人员'],
  ['employees', 'leave_requests', '审批', '人事签批人员 上级核准人员 事假批准职员'],
  ['employees', 'expense_reports', '处理', '票据经办人员 理赔受理人员 差旅报账办理专员'],
  ['users', 'posts', '创建', '社区初始新建人 原始信息录入员 档案建档职工'],
  ['users', 'posts', '修改', '文章修订职员 维护变更人员 最后编辑人员'],
  ['users', 'documents', '上传', '合同扫描件上传人员 原件上传职员 服务凭证上传用户'],
  ['users', 'messages', '发送', '出站消息发送用户 邮政寄件职员 公函发信职工'],
  ['users', 'messages', '接收', '通知收信人员 内部邮件收件职员 公函接收职工'],
  ['teachers', 'students', '指导', '课外实践指导教师 实训指导老师 竞赛指导人员'],
  ['doctors', 'visits', '开具', '住院医嘱开立医生 处方开方医师 急诊开药医生'],
  ['employees', 'tickets', '分配', '总部派单人员 服务分派人员 案件指派职工'],
  ['employees', 'tickets', '维修', '工厂检修师傅 售后维修人员 设备修理职员'],
  ['users', 'events', '邀请', '校友邀请人员 赛事邀请会员 讲座邀请用户'],
  ['users', 'issues', '解决', '线上问题修复用户 项目缺陷解决人员 远程故障解决工程师'],
]
let total = 0, rules = 0, matches = 0, abstained = 0
for (const [parent, child, expected, examples] of contextExamples) {
  for (const term of examples.split(' ')) {
    const sql = `CREATE TABLE ${parent}(id INT PRIMARY KEY);
      CREATE TABLE ${child}(id INT PRIMARY KEY, ref_id INT COMMENT '${term}' REFERENCES ${parent}(id));`
    const [base] = labels(sql), [assisted] = labels(sql, predict)
    const direct = predict('ref_id', term)
    if (direct) assert.equal(direct, expected, term)
    else abstained++
    if (base === expected) rules++
    if (assisted === expected) matches++
    else assert.equal(assisted, base, term)
    total++
  }
}
console.log('Development role hints', { total, rules, matches, abstained })
assert.ok(matches >= 40 && matches - rules >= 25)
