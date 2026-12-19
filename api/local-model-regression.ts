import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { inspectSql } from './engine.ts'
import { relationCases } from './sql-relation-cases.ts'
import { applyInferredRelationships, inferRelationships } from '../src/utils/sqlInference.ts'
import { parseSql, sqlToERConfig } from '../src/utils/sqlParser.ts'
import { rolePredictor, type RoleModel } from '../src/utils/sqlRoleModel.ts'

const model: RoleModel = JSON.parse(readFileSync(new URL('../src/models/roles.json', import.meta.url), 'utf8'))
const predict = rolePredictor(model)
const users = 'CREATE TABLE users(id INT PRIMARY KEY);'
const ddl = (term: string) => users + "CREATE TABLE f97(id INT PRIMARY KEY, ref_id INT COMMENT '" +
  term + "', FOREIGN KEY(ref_id) REFERENCES users(id));"
const predictLabel = (term: string) => sqlToERConfig(parseSql(ddl(term)), { predictRole: predict }).relationships[0].label
const evaluation: Record<string, string> = {
  创建: '档案新建人员 工程建档负责人 数据录入职工',
  修改: '最近修订人员 记录变更人 最近编辑用户', 提交: '项目报送人员 资料递交人',
  申请: '项目申领用户 资助申办职工', 审核: '财务复核人员 组内初审员 入库审核专员',
  审批: '最终批准人 请示签批人员', 处理: '业务经办人员 值班受理员 报案处理用户',
  发送: '站内寄信用户 快递寄件方 短信发送人员', 接收: '邮件收件用户 短信接收方 站内收信人员',
  支付: '实际付款账户 线下打款人 资金汇款方', 收取: '合同收款方 受款账户 实际收款客户',
  配送: '门店送货人 外卖配送人员', 开具: '处方开立医师 门诊开单医生',
  教授: '本学期授课老师 主讲教师工号', 指导: '论文指导老师 课题指导教师',
  借阅: '馆藏借书读者 校内借阅人员', 归还: '实际还书用户 图书归还人员',
  维修: '设备检修人员 机房维修员工', 邀请: '活动邀请用户 直接邀请会员',
  上传: '证件上传人员 资料上传用户', 解决: '故障修复人 问题解决人员',
}
let correct = 0, incorrect = 0, abstained = 0, improved = 0
for (const [expected, terms] of Object.entries(evaluation)) for (const term of terms.split(' ')) {
  const label = predictLabel(term)
  const base = sqlToERConfig(parseSql(ddl(term))).relationships[0].label
  if (label === expected) {
    correct++
    if (base === '关联') improved++
  } else {
    if (label === '关联') abstained++
    else incorrect++
    console.log(term, 'expected', expected, 'actual', label)
  }
}
console.log({ correct, incorrect, abstained, improved })
assert.equal(incorrect, 0)
assert.ok(improved >= 30)
for (const term of ['待审批状态', '上次处理时间', '最近提交日期', '打款金额', '收款方式', '发信人姓名', '外部寄件人',
  '原经办人（废弃）', '创建人或复核人员', '收款方/打款方', '原始业务编码', '归属机构', '终审意见',
  '逻辑删除标记', '快递寄件地址', '非本地操作员', '原始操作日志', '第三方付款人员', '本地流水号', '收货邮编']) {
  assert.equal(predictLabel(term), '关联', term)
}
for (const [term, label] of Object.entries({
  寄件方: '发送', 收信用户: '接收', 打款方: '支付', 收款方: '收取', 申办人员: '申请', 批准人员: '审批',
  经办人员: '处理', '关系：复查': '复查', '关系：关联': '关联',
})) assert.equal(predictLabel(term), label)
assert.equal(predict('backup_sender_id', '收信方用户'), undefined)
for (const { sql, domain } of relationCases) {
  const source = parseSql(sql)
  const opts = { mergeManyToMany: false }
  assert.deepEqual(sqlToERConfig(source, { ...opts, predictRole: predict }), sqlToERConfig(source, opts), domain)
}
assert.throws(() => rolePredictor({ ...model, version: 0 } as unknown as RoleModel))
assert.throws(() => rolePredictor({ ...model, weights: { x: [99, 1] } }))
assert.throws(() => rolePredictor({ ...model, weights: {} }))

const input = users + "CREATE TABLE f97 (id INT PRIMARY KEY, ref_id INT UNIQUE COMMENT '寄件方', secondary_reviewer_id INT, lastApproverId INT);"
const source = parseSql(input)
const original = structuredClone(source)
const links = inferRelationships(source, predict)
assert.deepEqual(links.map(x => [x.label, x.cardinality]), [['发送', '1:1'], ['审核', '1:N'], ['审批', '1:N']])
assert.deepEqual(inspectSql({ sql: input }).suggestions, links)
assert.equal(inspectSql({ sql: ddl('打款方') }).relationships[0].label, '支付')
assert.equal(inferRelationships(source).length, 0)
assert.equal(sqlToERConfig(source, { predictRole: predict }).relationships.length, 0)
const accepted = [links[0].id, links[0].id, 'unknown']
const applied = applyInferredRelationships(source, accepted, predict)
assert.deepEqual(applyInferredRelationships(source, accepted), source)
const rel = sqlToERConfig(applied, { predictRole: predict }).relationships
assert.equal(rel.length, 1)
assert.equal(rel[0].label, '发送')
assert.equal(rel[0].targetCardinality, '1')
assert.deepEqual(source, original)
const orderSql = 'CREATE TABLE orders(id INT PRIMARY KEY, secondary_reviewer_id INT, created_by INT, approved_by INT, assigned_to INT);'
const order = parseSql(users + orderSql)
const roles = inferRelationships(order, predict)
assert.deepEqual(roles.map(link => link.label), ['审核', '创建', '审批', '承办'])
assert.deepEqual(inferRelationships(order), [])
const confirmed = applyInferredRelationships(order, roles.map(x => x.id), predict)
assert.deepEqual(sqlToERConfig(confirmed).relationships.map(r => r.label), roles.map(x => x.label))
assert.deepEqual(inferRelationships(confirmed, predict), [])
assert.deepEqual(inferRelationships(parseSql(users + 'CREATE TABLE employees(id INT PRIMARY KEY);' + orderSql), predict), [])
for (const sql of [
  'CREATE TABLE employees(id INT PRIMARY KEY); CREATE TABLE f(backup_reviewer_id INT);',
  'CREATE TABLE f(secondary_reviewer_id INT REFERENCES missing(id));',
  'CREATE TABLE f(secondary_reviewer_id INT REFERENCES users(id));',
  'CREATE TABLE f(secondary_reviewer_id INT, secondary_reviewer_type TEXT);',
  'CREATE TABLE f(secondary_reviewer_id BIGINT, alt_sender_id INT UNSIGNED);',
  'CREATE TABLE f(secondary_reviewer_id INT PRIMARY KEY);',
  'CREATE TABLE f(secondary_reviewer_id INT, b INT, FOREIGN KEY (secondary_reviewer_id,b) REFERENCES missing(id,b));',
  'CREATE TABLE f(deprecated_approver_id INT, external_user_id INT, audit_log_id INT, sender_team_id INT);',
  "CREATE TABLE f(ref_id INT COMMENT '寄件方或收款方');",
]) assert.deepEqual(inferRelationships(parseSql(users + sql), predict), [], sql)
console.log('PASS local model labels, guarded inference, abstention, API, review and unchanged explicit relations')
