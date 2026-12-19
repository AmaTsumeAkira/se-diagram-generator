/**
 * Offline diagnostics. This module is deliberately outside the training import
 * graph. No model files or thresholds are written and no score gates publication.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import * as parser from '../../src/utils/sqlParser.ts'
import { inferRelationships } from '../../src/utils/sqlInference.ts'
import { rolePredictor, roleText, type RolePredictor } from '../../src/utils/sqlRoleModel.ts'
import { fitRoles, labels, roleDataset } from './roleTraining.ts'

const { seeds, samples } = roleDataset()
const counts = () => ({ correct: 0, wrong: 0, abstained: 0, rejected: 0, falsePositive: 0 })
function score(totals: ReturnType<typeof counts>, expected: string, actual?: string) {
  if (!expected) {
    if (actual) totals.falsePositive++
    else totals.rejected++
  } else if (!actual) totals.abstained++
  else if (actual === expected) totals.correct++
  else totals.wrong++
}

// Chinese action substrings and English token stems. Deliberately withhold
// morphological variants too, e.g. review, reviewer, reviewed_by. Do not credit
// the rule lexicon with a prediction in a held-out vocabulary experiment.
function family(zh: string, en: string) {
  const terms = zh.split(' '), stems = en.split(' ')
  return (text: string) => terms.some(term => text.includes(term)) ||
    text.split('_').some(word => stems.some(stem => word.startsWith(stem)))
}
const roots = [
  family('创建 复核 上传 发送 分派 检修 付款 借阅 收件 邀请 修改 审批', 'creat review invit assign submit sign'),
  family('审核 接收 维修 送货 支付 新建 指导 管理 评分 预订 收款 负责', 'approv receiv borrow autho order pay'),
  family('经办 处理 建档 送交 提交 接诊 解决 申请 推荐 报告 发起 发布', 'upload ship deliver writ resolv repair'),
  family('归还 寄件 派单 修订 批准 购买 收信 下单 开具 申办 授课 组织', 'return send edit request accept publish'),
]

function grouped(exclude: (text: string) => boolean, full?: ReturnType<typeof counts>) {
  const fold = roleDataset(exclude)
  for (const term of fold.samples.keys()) assert.ok(!exclude(term), term)
  const predict = rolePredictor(fitRoles(fold.samples))
  const totals = counts()
  let mixed = 0
  for (const [term, label] of seeds) {
    if (!exclude(term)) continue
    assert.ok(!fold.samples.has(term), term)
    // Count each raw seed once. Mixed-family compounds are not valid examples
    // of just one withheld root, so report their exclusion instead.
    if (full && roots.filter(root => root(term)).length !== 1) {
      mixed++
      continue
    }
    const result = /[\u4e00-\u9fff]/.test(term) ? predict('ref_id', term) : predict(term)
    score(totals, labels[label], result)
    if (full) score(full, labels[label], result)
  }
  assert.ok(totals.correct + totals.wrong + totals.abstained > 0)
  return { training: fold.samples.size, mixed, ...totals }
}

const total = counts()
const folds = roots.map(root => grouped(root, total))
const suffix = grouped(term => /(?:职员|专员|职工|操作人|_officer|_member|_worker|_employee)$/.test(term))
const mixedSeeds = [...seeds.keys()].filter(term => roots.filter(root => root(term)).length > 1).length
console.log('Held-out roots (raw seeds only)', { folds, mixedSeeds, total })
console.log('Held-out actor suffixes (may share verbs)', suffix)

// Hand-written domain contexts, kept out of roleSamples and ROLE_ALIASES.
// A new domain can still have familiar actions. Include uncommon paraphrases
// and ambiguous, retired, metadata or role-free fields in the final column.
const domains = [
  ['caving', '洞穴', 'employees',
    '创建=洞穴测绘建档职员 分配=洞穴路线指派人 上传=洞穴地形图上传用户 归还=洞穴器材归还员工 审批=expedition_approved_by 管理=tour_supervisor',
    '洞穴领队联系方式 洞穴穿越申请人或带队人 废弃的洞穴考察登记人'],
  ['relic', '文物', 'users',
    '审核=文物出境复核人员 申请=文物借展申请方 修改=文物档案校订职员 维修=文物修缮人员 拥有=collection_owner 配送=art_courier',
    '文物出库审核结果 文物移交双方 老系统文物修理人'],
  ['seismology', '地震', 'employees',
    '报告=地震灾情上报人员 发布=地震预警公布者 接收=地震速报接收用户 处理=地震险情处置专员 发送=warning_sender 解决=fault_resolver',
    '地震预警发送时间 地震上报人兼接收人 历史地震灾情处理人'],
  ['ornithology', '鸟类', 'users',
    '提交=鸟类观察记录递交人员 指导=鸟类调查指导老师 推荐=鸟类科普文章引荐人 下载=鸟类图鉴下载会员 撰写=journal_author 邀请=trip_inviter',
    '鸟类观察点位 保护区鸟类调查员及审核人 旧系统鸟类手册作者'],
  ['orchard', '果园', 'members',
    '支付=果园承包费缴款人 收取=果园租金收款账户 签订=果园承包合同签署者 下单=果园直采订货用户 发货=fruit_shipper 签收=shipment_consignee',
    '果园承包费付款方式 果园订货人或配送人 已停用果园合同签字人'],
  ['regatta', '帆船', 'users',
    '发起=帆船挑战发起会员 组织=帆船活动筹办人 评分=帆船裁判打分人员 预订=帆船泊位预定客户 邀请=race_invited_by 报告=incident_reporter',
    '帆船泊位预订日期 帆船赛主办方与承办方 第三方帆船赛组织者'],
  ['planetarium', '天象', 'users',
    '教授=天象课程主讲老师 发布=天象演示公告刊发者 操作=天象仪操作职员 借阅=天象科普书借书用户 指导=observatory_advisor 预订=seat_booked_by',
    '天象仪编号 天象讲座主持人和主讲人 已弃用天象仪操作人'],
  ['wetland', '湿地', 'employees',
    '审批=湿地巡护方案签批人 负责=湿地普查主责人 承办=湿地巡护任务执行人 处理=湿地保护案件经手人 分配=patrol_assigned_by 提交=survey_submitted_by',
    '湿地调查提交日志 湿地巡护人或负责人 原系统湿地巡查发起人'],
  ['lifeboat', '救生艇', 'staff',
    '维修=救生艇保养技师 解决=救生艇故障排障人员 发送=救生艇告警发信用户 接收=救生艇指令接收员工 操作=radio_operator 承办=rescue_assigned_to',
    '救生艇检修周期 救生艇发信人/收信人 不再使用的救生艇维修人员'],
  ['metrology', '计量', 'employees',
    '审核=计量报告稽核人 开具=计量检定费发票开票员 上传=计量证书上载者 修改=计量标准更正专员 删除=certificate_deleted_by 创建=sample_registered_by',
    '计量报告复核意见 计量申请人及受理人 外部计量报告编制人'],
  ['reef', '珊瑚', 'users',
    '发起=珊瑚修复计划启动者 组织=珊瑚普查召集人 撰写=珊瑚观察日记撰稿人 被提及=珊瑚观测记录被提到的用户 推荐=dive_recommender 上传=image_uploaded_by',
    '珊瑚品类 珊瑚观测人或作者 已删除的珊瑚调查参与者'],
  ['robotics', '机器人', 'employees',
    '审批=机器人试验核准人员 创建=机器人试验单制单人 管理=机器人仓库监管人员 维修=机器人维保职工 操作=trial_operated_by 修改=program_revised_by',
    '机器人维修费用 机器人试验负责人或执行人 机器人测试账号已失效'],
]

interface Implementation {
  parser: typeof parser
  suggest: typeof inferRelationships
  predict?: RolePredictor
}
const engines: Record<string, Implementation> = {
  rules: { parser, suggest: inferRelationships },
  current: { parser, suggest: inferRelationships, predict: rolePredictor(JSON.parse(readFileSync('src/models/roles.json', 'utf8'))) },
}
if (process.argv.length > 2) {
  assert.ok(process.argv.length === 4 && process.argv[2] === '--baseline', 'Expected --baseline <trusted source tree>')
  const root = resolve(process.argv[3], 'src')
  const source = (name: string) => pathToFileURL(resolve(root, 'utils', name + '.ts')).href
  const previous = await import(source('sqlRoleModel')) as typeof import('../../src/utils/sqlRoleModel.ts')
  const oldWeights = JSON.parse(readFileSync(resolve(root, 'models', 'roles.json'), 'utf8'))
  engines.previous = {
    parser: await import(source('sqlParser')) as typeof parser,
    suggest: (await import(source('sqlInference')) as typeof import('../../src/utils/sqlInference.ts')).inferRelationships,
    predict: previous.rolePredictor(oldWeights),
  }
  // Separate the effect of runtime checks from replacing the parameter file.
  engines.previousWeights = { parser, suggest: inferRelationships, predict: rolePredictor(oldWeights) }
}

const cases = new Set<string>()
const metrics = Object.entries(engines).map(([name, implementation]) => ({
  name, ...implementation, fk: counts(), suggestions: counts(), raw: counts(), byDomain: {} as Record<string, ReturnType<typeof counts>>,
}))
for (const [domain, zh, parent, positives, negatives] of domains) {
  for (const word of samples.keys()) assert.ok(!word.includes(domain) && !word.includes(zh), word)
  const fields = [...positives.split(' '), ...negatives.split(' ').map(text => '=' + text)]
  for (const [index, value] of fields.entries()) {
    const [label, role] = value.split('=')
    assert.ok(labels.includes(label), label)
    const note = role.includes(zh) ? role : ''
    const column = domain + '_' + (note ? 'ref_' + index : role) + (note || !/_(?:by|to)$/.test(role) ? '_id' : '')
    const term = roleText(note || column)
    assert.ok(!samples.has(term) && !cases.has(term), term)
    cases.add(term)
    const sql = 'CREATE TABLE ' + parent + '(id INT PRIMARY KEY); CREATE TABLE ' + domain +
      '_entries(id INT PRIMARY KEY, ' + column + " INT COMMENT '" + note + "'"
    for (const engine of metrics) {
      const parsed = engine.parser.parseSql(sql + ' REFERENCES ' + parent + '(id));')
      assert.deepEqual(parsed.errors, [])
      const links = engine.parser.sqlToERConfig(parsed, { predictRole: engine.predict, mergeManyToMany: false }).relationships
      assert.equal(links.length, 1)
      const action = links[0].label === '关联' ? undefined : links[0].label
      if (engine.name === 'current' && (action ?? '') !== label) {
        console.log('Domain mismatch', { term, expected: label || 'abstain', actual: action ?? 'abstain' })
      }
      score(engine.fk, label, action)
      score(engine.byDomain[domain] ??= counts(), label, action)
      const implicit = engine.parser.parseSql(sql + ');')
      assert.deepEqual(implicit.errors, [])
      const hints = engine.suggest(implicit, engine.predict)
      assert.ok(hints.length <= 1)
      score(engine.suggestions, label, hints[0]?.label)
      if (engine.predict) score(engine.raw, label, engine.predict(column, note))
    }
  }
}
console.log('Unseen business contexts (can share action roots)', { domains: domains.length, cases: cases.size })
for (const { name, predict, fk, suggestions, raw, byDomain } of metrics) {
  console.log(name, { fk, suggestions, modelOnly: predict ? raw : undefined })
  if (name === 'current') console.table(byDomain)
}
