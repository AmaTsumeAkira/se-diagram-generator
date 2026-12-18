/**
 * 本地（不依赖 AI）的 ER 中文命名与关系动词推断
 *
 * 策略，逐级回退：
 *   表名：SQL 注释（COMMENT / COMMENT ON TABLE / 建表语句上方的 `-- 注释`）
 *        → 内置业务词表（按 `_` 切词逐段翻译）
 *        → 保留原始表名
 *   联系名：外键角色 → 关联双方的业务名词 → 简短的列注释 → 兜底「关联」
 *
 * 词表是"够用就好"的显式数据，可直接增删；未命中的词不会被猜，一律保留原文。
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

/** 仅凭字段就可以辨识的角色。普通表名（如 customer）不决定动词。 */
export const FK_VERBS: Record<string, string> = {
  manager: '管理', supervisor: '管理', leader: '管理', parent: '包含', pid: '包含',
  owner: '拥有', creator: '创建', author: '创建', publisher: '发布', founder: '创建',
  operator: '操作', handler: '处理', approver: '审批', auditor: '审核',
  sender: '发送', from: '发送', receiver: '接收', recipient: '接收', to: '接收',
  reviewer: '审核', assignee: '承办', payer: '支付', payee: '收取',
  发件人: '发送', 收件人: '接收', 发送人: '发送', 接收人: '接收',
  创建人: '创建', 审批人: '审批', 审核人: '审核', 负责人: '负责', 上级: '管理', 父级: '包含',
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

/** 按外键方向读作「被引用表 → 动词 → 外键所在表」。没有上下文的名词不单独猜动词。 */
const RELATIONS: Record<string, Record<string, string>> = {
  客户: { 地址: '拥有', 订单: '提交', 预约: '发起', 档案: '拥有' },
  用户: { 地址: '拥有', 订单: '拥有', 档案: '拥有', 角色: '拥有', 收藏: '创建', 会员: '对应' },
  部门: { 员工: '拥有', 职位: '设置' },
  职位: { 员工: '对应' },
  员工: { 工资: '领取', 薪资: '领取', 任务: '承办', 考勤: '记录' },
  角色: { 权限: '拥有', 菜单: '访问' },
  项目: { 任务: '包含', 成员: '包含' },
  分类: { 商品: '包含', 文章: '包含', 图书: '包含' },
  供应商: { 商品: '供应', 采购: '供应' },
  仓库: { 库存: '存放', 发货单: '发出', 配送单: '发出' },
  商品: { 库存: '对应', 订单明细: '列入', 标签: '标记' },
  订单: { 订单明细: '包含', 付款: '对应', 支付: '对应', 发货单: '对应', 配送单: '对应', 发票: '对应' },
  地址: { 订单: '用于', 发货单: '用于', 配送单: '用于' },
  发货单: { 退货单: '对应' },
  付款: { 退货单: '对应', 退款: '对应' },
  教师: { 课程: '教授' },
  学生: { 课程: '选修', 成绩: '取得' },
  读者: { 借阅: '办理', 预约: '发起' },
}

/** Ignore technical prefixes, but prefer specific nouns such as order_item to item. */
function concept(table: string): string {
  const base = baseOf(table).replace(/(?:信息)?表$/, '')
  const parts = sqlNameParts(base)
  const last = parts.at(-1) ?? ''
  return lookupWord(parts.slice(-2).join('_')) ?? lookupWord(last) ?? last
}

function fieldRoles(column: string) {
  const words = sqlNameParts(column.replace(/[`"[\]]/g, '').replace(/([\u4e00-\u9fa5])(?:编号|编码|id)$/i, '$1'))
  return words.filter(p => !/^(?:id|uuid|no|num|code|编号)$/.test(p))
}

export function resolveRelationLabel(column: string, refTable?: string, columnComment?: string, childTable?: string): string {
  const parent = concept(refTable ?? ''), child = concept(childTable ?? '')
  if (!column.includes(',')) {
    const roles = fieldRoles(column)
    for (const role of roles) {
      // "from" and "to" alone do not imply messaging (e.g. from_currency_id).
      if ((role === 'from' || role === 'to') && !['留言', '消息', '转账'].includes(child)) continue
      if (Object.hasOwn(FK_VERBS, role)) return FK_VERBS[role]
    }
  }
  if (Object.hasOwn(RELATIONS, parent) && Object.hasOwn(RELATIONS[parent], child)) return RELATIONS[parent][child]
  return isUsableComment(columnComment) ? columnComment.trim() : '关联'
}

/** Roles are vocabulary, independent of layout; unknown self references retain their field name. */
export function resolveSelfReferenceRoles(column: string): [string, string] {
  const [role] = fieldRoles(column)
  if (['manager', 'supervisor', 'leader', '上级'].includes(role)) return ['上级', '下属']
  if (['parent', 'pid', '父级'].includes(role)) return ['父级', '子级']
  return [column, '引用方']
}
