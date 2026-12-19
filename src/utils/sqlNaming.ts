import { BRIDGE_ALIASES, CONCEPT_ALIASES, RELATIONS, ROLE_ALIASES, ROLE_CONTEXT } from './sqlRelationRules'
import type { RolePredictor } from './sqlRoleModel'

/**
 * 本地（不依赖 AI）的 ER 中文命名与关系动词推断
 *
 * 策略，逐级回退：
 *   表名：SQL 注释（COMMENT / COMMENT ON TABLE / 建表语句上方的 `-- 注释`）
 *        → 内置业务词表（按 `_` 切词逐段翻译）
 *        → 保留原始表名
 *   联系名：字段角色和注释 → 有方向的业务语义 → 兜底「关联」
 *
 * 表名翻译、外键候选和已存在关系的语义识别分别处理。
 */

/** 表名业务词表（键为小写单词或常见复数形式） */
export const TABLE_WORDS: Record<string, string> = {
  // 组织与人员
  user: '用户', account: '账户', member: '会员', customer: '客户', client: '客户',
  employee: '员工', staff: '员工', worker: '工人', person: '人员', people: '人员',
  admin: '管理员', manager: '主管', leader: '负责人', owner: '所有者',
  role: '角色', permission: '权限', auth: '鉴权', menu: '菜单', resource: '资源',
  dept: '部门', department: '部门', org: '组织', organization: '组织', company: '公司',
  branch: '分部', team: '团队', group: '分组', position: '职位', job: '职位', title: '职称',
  profile: '档案', info: '信息', detail: '明细',
  // 业务单据
  order: '订单', order_item: '订单明细', item: '条目', product: '商品', goods: '商品',
  category: '分类', type: '类型', brand: '品牌', spec: '规格', stock: '库存',
  warehouse: '仓库', supplier: '供应商', vendor: '供应商', purchase: '采购',
  shipment: '发货单', delivery: '配送单', return: '退货单', inventory: '库存', transfer: '转账',
  sale: '销售', contract: '合同', invoice: '发票', payment: '付款', pay: '支付',
  refund: '退款', balance: '余额', salary: '薪资', wage: '工资', bonus: '奖金',
  project: '项目', plan: '计划', task: '任务', todo: '待办', schedule: '日程',
  // 办公协同
  notice: '通知', announcement: '公告', news: '新闻', article: '文章', post: '帖子',
  message: '留言', msg: '消息', board: '留言板', comment: '评论', reply: '回复',
  meeting: '会议', room: '会议室', calendar: '日历', attendance: '考勤', leave: '请假',
  favorite: '收藏', collect: '收藏', tag: '标签', label: '标签', file: '文件',
  attachment: '附件', document: '文档', doc: '文档', image: '图片', photo: '照片',
  // 系统
  token: '令牌', session: '会话', config: '配置', setting: '设置', settings: '设置',
  system: '系统', log: '日志', operation: '操作', audit: '审计', record: '记录',
  history: '历史', flow: '流程', process: '流程', approval: '审批', status: '状态',
  address: '地址', region: '地区', area: '区域', city: '城市', province: '省份',
  // 教育 / 医疗等常见毕设域
  student: '学生', teacher: '教师', course: '课程', grade: '成绩', score: '成绩',
  exam: '考试', question: '题目', answer: '答案', class: '班级', school: '学校',
  book: '图书', borrow: '借阅', reader: '读者', patient: '病人', doctor: '医生',
  medicine: '药品', prescription: '处方', appointment: '预约', bed: '床位',
  car: '车辆', vehicle: '车辆', driver: '司机', route: '路线', ticket: '票',
  seat: '座位', hotel: '酒店', travel: '行程', tour: '旅游',
}

/** SQL 字段、表和外键候选使用同一个分词规则。 */
export function sqlNameParts(name: string): string[] {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1_$2')
    .toLowerCase().split(/[_\s-]+/).filter(Boolean)
}

const irregular = new Map([
  ['people', 'person'], ['children', 'child'], ['indices', 'index'], ['statuses', 'status'],
])

export function singular(w: string): string {
  const base = irregular.get(w)
  if (base) return base
  if (/^(?:goods|news|series|species)$|(?:us|is)$/.test(w)) return w
  if (w.endsWith('ies') && w.length > 3) return `${w.slice(0, -3)}y`
  if (/(ch|sh|ss|x|z)es$/.test(w)) return w.slice(0, -2)
  if (w.endsWith('s') && !w.endsWith('ss') && w.length > 2) return w.slice(0, -1)
  return w
}

function lookupWord(w: string): string | undefined {
  const k = w.toLowerCase()
  const key = Object.hasOwn(TABLE_WORDS, k) ? k : singular(k)
  return Object.hasOwn(TABLE_WORDS, key) ? TABLE_WORDS[key] : undefined
}

/** 表名 → 中文名（按 `_` / 驼峰切词逐段翻译，未命中段保留原文） */
export function translateTableName(name: string): string {
  const cleaned = name.replace(/[`"[\]]/g, '').trim()
  if (!cleaned) return name
  // 去掉 schema 前缀
  const base = cleaned.includes('.') ? cleaned.split('.').pop()! : cleaned
  if (/[\u4e00-\u9fa5]/.test(base)) return base
  const normalized = base.replace(/([a-z0-9])([A-Z])/g, '$1_$2')
  const parts = normalized.split(/[_\-\s]+/).filter(Boolean)
  if (!parts.length) return base
  const mapped = parts.map((p) => lookupWord(p))
  // 整段命中才拼接中文（user_role → 用户角色）
  if (mapped.every((v) => v !== undefined)) return mapped.join('')
  // 有未命中的词：保留原分隔符，只翻译命中的段（tb_emp → tb_emp、sys_dept → sys_部门）
  return normalized
    .split(/([_\-\s]+)/)
    .map((seg) => (/^[_\-\s]*$/.test(seg) ? seg : lookupWord(seg) ?? seg))
    .join('')
}

/** 多词表名优先整体命中（如 order_item → 订单明细） */
function translateWhole(name: string): string | undefined {
  const base = (name.includes('.') ? name.split('.').pop()! : name).toLowerCase().replace(/[`"[\]]/g, '')
  return lookupWord(base)
}

export interface NameSource {
  name: string
  /** DDL 里的显式表注释（COMMENT '...' / COMMENT ON TABLE） */
  comment?: string
  /** 建表语句上方紧邻的 -- 行注释 */
  lineComment?: string
}

/** 上方行注释常被工具/分节用作占位说明，这类不能当表名 */
function isUsableComment(c: string | undefined): c is string {
  if (!c) return false
  const s = c.trim()
  if (!s || s.length > 16) return false
  if (/[:：,，、;；()（）[\]{}|/\\]/.test(s)) return false
  if (/[-=*]{3,}/.test(s)) return false
  if (/^(table structure|dumping|create table|insert into|索引|约束|外键|说明)/i.test(s)) return false
  return true
}

/** 表名 → 展示用中文名
 *
 * 顺序：DDL 显式注释 → 内置词表 → 上方行注释 → 原表名。
 * 词表排在行注释之前是刻意的：`-- 多对多连接表` 这类分节注释很常见，
 * 让它盖掉 user_role → 用户角色 这种确定的翻译并不划算；
 * 而词表未命中的"不透明表名"（如 t_usr）仍会回退到行注释。
 */
export function resolveTableLabel(t: NameSource): string {
  if (isUsableComment(t.comment)) return t.comment.trim()
  const whole = translateWhole(t.name)
  if (whole) return whole
  const translated = translateTableName(t.name)
  if (translated !== baseOf(t.name)) return translated
  if (isUsableComment(t.lineComment)) return t.lineComment.trim()
  return translated
}

function baseOf(name: string): string {
  const cleaned = name.replace(/[`"[\]]/g, '').trim()
  return cleaned.includes('.') ? cleaned.split('.').pop()!.trim() : cleaned
}

/** 多个别名可共享同一业务含义。按完整词匹配，避免 author 命中 authorization。 */
function aliasIndex(groups: Record<string, string>) {
  const index = new Map<string, string>()
  for (const [canonical, aliases] of Object.entries(groups)) {
    index.set(canonical, canonical)
    for (const alias of aliases.split(' ')) index.set(alias, canonical)
  }
  return index
}

const concepts = aliasIndex(CONCEPT_ALIASES)
// Compound names take precedence over a generic tail such as "record" or "info".
for (const [word, concept] of Object.entries(TABLE_WORDS)) {
  if (!concepts.has(word) && !['信息', '记录', '明细', '数据'].includes(concept)) concepts.set(word, concept)
}
const roles = aliasIndex(ROLE_ALIASES)
const bridgeVerbs = aliasIndex(BRIDGE_ALIASES)
const verbs = new Set([...roles.values(), ...bridgeVerbs.values(), ...Object.values(RELATIONS).flatMap(row => Object.values(row))])
const people = new Set('用户 会员 管理员 客户 员工 主管 人员 账户 学生 教师 医生 患者 读者 作者 商家 司机 快递员 住客 乘客 导师 应聘者 客服 业主 所有者 租户 维修人员'.split(' '))

function nounParts(name: string) {
  const cleaned = baseOf(name).replace(/(?:基本信息|基础信息|详细信息|信息|数据|主)?表$/, '')
  return sqlNameParts(cleaned)
}

// Match the longest compound first. An order_item is not an item, nor a purchase_order an ordinary order.
function lookupNoun(parts: string[], index: Map<string, string>) {
  const last = parts.at(-1)
  if (!last) return
  const forms = [last, singular(last)]
  for (let n = Math.min(3, parts.length); n > 0; n--) {
    const prefix = parts.slice(-n, -1)
    for (const form of forms) {
      const word = [...prefix, form].join('_')
      const found = index.get(word)
      if (found) return found
    }
  }
}

function noun(name?: string, index = concepts): string | undefined {
  if (!name) return
  const parts = nounParts(name)
  const exact = lookupNoun(parts, index)
  if (exact) return exact
  const last = parts.at(-1) ?? ''
  if (/^(?:records?|info|list|data|master|rel|map|mapping|信息|记录)$/.test(last))
    return lookupNoun(parts.slice(0, -1), index)
  const stripped = last.replace(/(?:基本信息|基础信息|信息|记录|数据|列表|xinxi|jilu)$/, '')
  if (stripped !== last) return index.get(stripped)
}

interface SemanticTable extends NameSource {
  qualifiedName?: string
  columns?: { name: string }[]
}

// Opaque table names occur in legacy exports. Require two independent field clues
// and abstain when two different business entities fit the same column set.
const fieldClues = [
  ['订单', 'order_no order_number 订单号', 'total_amount order_amount order_status 订单金额 订单状态'],
  ['订单明细', 'order_id 订单编号', 'product_id sku_id 商品编号', 'quantity qty 数量'],
  ['商品', 'product_name sku 商品名称', 'price unit_price sale_price 单价 售价'],
  ['学生', 'student_no student_number 学号', 'student_name class_id major_id 学生姓名'],
  ['教师', 'teacher_no 教师工号', 'teacher_name 教师姓名'],
  ['课程', 'course_name 课程名称', 'credit credits course_code 学分'],
  ['成绩', 'course_id exam_id 课程编号', 'score grade 分数 成绩', 'student_id 学号'],
  ['医生', 'doctor_name 医生姓名', 'doctor_no specialty 科室编号'],
  ['患者', 'patient_no patient_number 病历号', 'patient_name 患者姓名'],
  ['处方', 'prescription_no 处方号', 'doctor_id 医生编号'],
  ['图书', 'isbn', 'title book_name 书名'],
  ['借阅', 'book_id copy_id 图书编号', 'borrowed_at borrow_date due_date 借阅日期'],
  ['员工', 'employee_no emp_no 工号', 'employee_name dept_id department_id 员工姓名'],
  ['消息', 'sender_id 发件人', 'recipient_id receiver_id 收件人', 'content body 消息内容'],
  ['报修单', 'facility_id equipment_id 设施编号', 'technician_id repairman_id 维修人员编号', 'fault_description repair_no repair_status 故障描述 报修单号'],
].map(([concept, ...groups]) => ({ concept, groups: groups.map(group => group.split(' ')) }))

function fieldConcept(table: SemanticTable) {
  if (!table.columns?.length) return
  const names = new Set(table.columns.map(c => sqlNameParts(c.name).join('_')))
  const matches = fieldClues.filter(rule => rule.groups.every(group => group.some(name => names.has(name))))
  return matches.length === 1 ? matches[0].concept : undefined
}

function tableConcept(table: SemanticTable) {
  const title = table.comment?.split(/[（(,，;；]/, 1)[0]
  return (isUsableComment(title) ? noun(title) : undefined) ?? noun(table.qualifiedName ?? table.name) ??
    (isUsableComment(table.lineComment) ? noun(table.lineComment) : undefined) ?? fieldConcept(table)
}

function fieldStem(name: string) {
  const plain = name.replace(/[`"[\]]/g, '').trim()
    .replace(/([\u4e00-\u9fa5])(?:编号|编码|工号|账号|标识|id|uuid)$/i, '$1')
  const words = sqlNameParts(plain)
  if (/^(?:id|uuid|uid|no|num|code|编号|编码)$/.test(words.at(-1) ?? '')) words.pop()
  const stem = words.join('_').replace(/^(?:最后|最近|last_)/, '')
  if (stem.endsWith('id') && roles.has(stem.slice(0, -2))) return stem.slice(0, -2)
  return stem
}

function explicitVerb(comment?: string): string | undefined {
  if (!comment) return
  const text = comment.trim()
  const named = /^(?:关系|联系|关系名|联系名)\s*[:：=]\s*([\u4e00-\u9fa5]{1,6})$/.exec(text)
  return named?.[1] ?? (verbs.has(text) ? text : undefined)
}

// A retired or multi-purpose role is not evidence for any single action. Check
// the whole annotation before shortening it to the text preceding parentheses.
export function unsafeRoleHint(column: string, comment?: string) {
  return [column, comment].some(value => {
    if (!value) return false
    const text = sqlNameParts(value.normalize('NFKC')).join('_')
    return /废弃|停用|弃用|已删除|外部|外系统|第三方|旧系统|老系统|原系统|历史|已失效|不再使用|非|[或与和/、;|&]|(?:^|[^提])及/.test(text) ||
      /(?:^|[^a-z])(?:deprecated|disabled|obsolete|inactive|external|legacy|archived|old|historical|history|or|and|not)(?:$|[^a-z])/.test(text) ||
      /(?:状态|时间|日期|金额|方式|姓名|电话|邮箱|地址|类型|意见|结果|标记)(?:_?id|编号)?$/.test(text) ||
      /(?:^|_)(?:status|time|timestamp|date|at|name|phone|email|amount|flag|type|count)(?:_id)?$/.test(text) ||
      /[人者方员户师][,(].+[人者方员户师]/.test(text)
  })
}

// A bare actor name (teacher_id, 医生编号, etc.) carries no specific action.
export function isBareActor(value: string) {
  const stem = fieldStem(value)
  const concept = concepts.get(stem) ?? concepts.get(singular(stem))
  return !!concept && people.has(concept) && !roles.has(stem)
}

/** Model inference is optional, even when a deferred predictor throws. */
export function predictRoleSafely(predict: RolePredictor, column: string, comment?: string) {
  try {
    const action = predict(column, comment)
    if (action && Object.hasOwn(ROLE_ALIASES, action)) return action
  } catch { /* Use only the deterministic evidence. */ }
}

function roleVerb(stem: string, parent: string | undefined, child: string | undefined, self: boolean) {
  if (!stem) return
  if (/^(?:parent|pid|parent_.+|父级.*|上级.*)$/.test(stem) && self) {
    if (parent === '员工') return '管理'
    if (parent === '部门' || parent === '组织') return '下设'
    return '包含'
  }
  if (parent === '地址') {
    if (/^(?:billing|invoice|开票|账单)/.test(stem)) return '用于开票'
    if (/^(?:shipping|delivery|收货|配送)/.test(stem)) return '用于收货'
  }
  const direction = /^(from|to|source|target|destination|departure|arrival|转出|转入|调出|调入|出发|到达)(?:_|$|[\u4e00-\u9fa5])/.exec(stem)?.[1]
  if (direction) {
    const outgoing = ['from', 'source', 'departure', '转出', '调出', '出发'].includes(direction)
    if ((child === '转账' || child === '交易') && (parent === '账户' || parent === '银行卡')) return outgoing ? '转出' : '转入'
    if ((child === '消息' || child === '留言') && (!parent || people.has(parent))) return outgoing ? '发送' : '接收'
    if (parent === '仓库' && (child === '调拨' || child === '转账')) return outgoing ? '调出' : '调入'
    if (parent === '机场' && child === '航班') return outgoing ? '始发' : '到达'
  }
  // publisher_id referencing a publishing house is not a person posting a message.
  if (parent && !people.has(parent)) return
  if (parent && isBareActor(stem) && noun(stem) === parent) return
  const role = stem.replace(/(?:_(?:user|employee|staff|admin|account|member|person|customer)|_?(?:用户|员工|人员|管理员|专员|员))$/, '')
  const context = child && ROLE_CONTEXT[child]
  if (context && Object.hasOwn(context, stem)) return context[stem]
  if (context && Object.hasOwn(context, role)) return context[role]
  return roles.get(stem) ?? roles.get(role)
}

function pairVerb(parent?: string, child?: string): string | undefined {
  if (!parent || !child || parent === child) return
  const direct = RELATIONS[parent]?.[child]
  if (direct) return direct
  if (people.has(parent)) {
    if (child === '档案' || child === '地址') return '拥有'
    if (child === '评论' || child === '回复') return '发表'
    if (child === '收藏') return '创建'
    if (child === '报名') return '提交'
  }
  if (child === '附件' && !people.has(parent)) return '包含'
}

/** SQL direction is always referenced table → referencing table. Never derive an edge from a verb. */
function nameForeignKey(column: string, parent: string | undefined, comment: string | undefined, child: string | undefined,
  self: boolean, predict?: RolePredictor, suggestedRole?: string) {
  const explicit = explicitVerb(comment)
  if (explicit) return explicit
  const actor = !!parent && people.has(parent)
  if ((!parent || actor) && unsafeRoleHint(column, comment)) return '关联'
  const stem = column.includes(',') ? '' : fieldStem(column)
  const hint = comment && !/废弃|停用|弃用|已删除|deprecated/i.test(comment)
    ? fieldStem(comment.split(/[（(,，;；]/, 1)[0]) : ''
  const byName = roleVerb(stem, parent, child, self)
  const byNote = roleVerb(hint, parent, child, self)
  if (byName && byNote && byName !== byNote) return '关联'
  if (byName) return byName
  if (byNote) return byNote
  // A role such as secondary_reviewer_id is more specific than the generic
  // pair users → orders. Apply the same order for declared and suggested FKs.
  if (!self && actor && predict) {
    const action = suggestedRole ?? predictRoleSafely(predict, column, comment)
    if (action) return action
  }
  return pairVerb(parent ?? noun(stem) ?? noun(hint), child) ?? '关联'
}

export function resolveRelationLabel(column: string, refTable?: string, columnComment?: string, childTable?: string): string {
  return nameForeignKey(column, noun(refTable), columnComment, noun(childTable), !!refTable && refTable === childTable)
}

// Build the context once per parsed schema, not once per incoming foreign key.
export function createRelationNamer(tables: SemanticTable[], predict?: RolePredictor) {
  const named = new Map(tables.map(table => [table.name, tableConcept(table)]))
  return {
    isActor(table: string) {
      return people.has(named.get(table) ?? '')
    },
    foreignKey(column: string, parent: string, comment: string | undefined, child: string, suggestedRole?: string) {
      return nameForeignKey(column, named.get(parent), comment, named.get(child), parent === child, predict, suggestedRole)
    },
    junction(table: SemanticTable, left: string, right: string) {
      const a = named.get(left), b = named.get(right)
      const action = explicitVerb(table.comment) ?? noun(table.comment, bridgeVerbs) ?? noun(table.name, bridgeVerbs)
      const forward = pairVerb(a, b), reverse = pairVerb(b, a)
      // In Chen notation give the actor the first position even when its FK was declared last.
      const swap = (a === '课程' && b === '学生') || (!forward && !!reverse) ||
        (!!action && !!b && people.has(b) && !!a && !people.has(a))
      return {
        label: action ?? (swap ? reverse : forward) ?? '关联',
        sourceTable: swap ? right : left,
        targetTable: swap ? left : right,
      }
    },
  }
}

/** Roles are vocabulary, independent of layout; unknown self references retain their field name. */
export function resolveSelfReferenceRoles(column: string): [string, string] {
  const stem = fieldStem(column)
  if (/^(?:manager|supervisor|leader|上级员工|上级主管|上级)$/.test(stem)) return ['上级', '下属']
  if (/^(?:parent|pid|parent_.+|父级.*|上级.*)$/.test(stem)) return ['父级', '子级']
  return [column, '引用方']
}
