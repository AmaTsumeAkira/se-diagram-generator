import { isBareActor, sqlNameParts, unsafeRoleHint } from './sqlNaming'
import { ROLE_ALIASES } from './sqlRelationRules'

export type RolePredictor = (column: string, comment?: string) => string | undefined
export interface RoleModel {
  version: 1
  labels: string[]
  /** Per token: alternating class index and signed fixed-point logit. */
  weights: Record<string, number[]>
}

export function roleText(raw: string) {
  return sqlNameParts(raw.normalize('NFKC').trim()).join('_')
    .replace(/(?:_?(?:编号|标识|工号|编码)|_(?:uuid|id|uid))$/, '')
    .replace(/([\u4e00-\u9fff])(?:uuid|id)$/, '$1')
}

/** Share exactly the same features in offline training and browser inference. */
export function roleFeatures(text: string): string[] {
  const features = new Set<string>()
  for (const chunk of text.match(/[\u4e00-\u9fff]+/g) ?? []) {
    // In a phrase like 快递寄件用户, the action immediately before the
    // person suffix is more informative than a generic business-domain word.
    const verb = chunk.replace(/(?:负责人|人员|操作人|操作员|用户|员工|客户|会员|专员|职工|职员|工人|老师|教师|医师|医生|大夫|工程师|经理|管理员|师傅|主管|账户|商户|人|员|者|方|司机|读者)$/, '')
    if (verb !== chunk && verb.length >= 2) features.add('v:' + verb.slice(-2))
    for (let i = 0; i < chunk.length - 1; i++) {
      features.add(chunk.slice(i, i + 2))
      if (i + 3 <= chunk.length) features.add(chunk.slice(i, i + 3))
    }
  }
  const tokens = text.split('_')
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if (!/^[a-z]+$/.test(token)) continue
    if (token.length > 2) features.add('w:' + token)
    if (i) features.add('p:' + tokens[i - 1] + '_' + token)
  }
  return [...features]
}

const nonActor = /状态|时间|日期|金额|方式|姓名|电话|地址|(?:^|_)(?:remote|status|time|date|at|name|phone|email|address|amount|flag|type|code|count|group|company|org|team|log|department|dept)(?:_|$)/i
const actor = /(?:人|员|者|方|用户|员工|账户|客户|商户|会员|教师|老师|医生|医师|师傅|教授|工程师|司机|读者|顾客|买家|卖家|经理|主管|领导|专员|骑手|大夫|导师|主人|师|职工|工人)$/
const genericWords = new Set('primary secondary from into for the with user person officer employee member account customer staff worker'.split(' '))

export function rolePredictor(model: RoleModel): RolePredictor {
  if (model?.version !== 1 || !Array.isArray(model.labels) || model.labels[0] !== '' ||
    model.labels.length !== Object.keys(ROLE_ALIASES).length + 1 ||
    new Set(model.labels).size !== model.labels.length ||
    !model.labels.slice(1).every(key => typeof key === 'string' && Object.hasOwn(ROLE_ALIASES, key)) ||
    !model.weights || typeof model.weights !== 'object' || Array.isArray(model.weights)) throw new Error('Invalid role model')
  const { labels, weights } = model
  const rows = Object.values(weights)
  if (!rows.length || rows.some(row => !Array.isArray(row) || !row.length || row.length % 2 || row.length > labels.length * 2 ||
    Array.from(row).some((v, i) => !Number.isInteger(v) || (i % 2 ? Math.abs(v) > 32767 :
      v < 0 || v >= labels.length || (i > 0 && v <= row[i - 2]))))) {
    throw new Error('Invalid role weights')
  }
  function classify(text: string): string | undefined {
    if (!text || nonActor.test(text)) return
    // 负责人 can qualify an action (审批负责人) or be the only role
    // (项目负责人). Only prefer the action if it passes both score gates.
    if (text.endsWith('负责人') && text.length > 4) {
      const action = classify(text.slice(0, -3) + '人员')
      if (action) return action
    }
    if (/[\u4e00-\u9fff]/.test(text) && !actor.test(text)) return
    if (/^[a-z_]+$/.test(text)) {
      const words = text.split('_')
      const last = words.at(-1)
      if (last !== 'by' && last !== 'to' && !weights['w:' + last]) return
      // Never promote an unknown role just because its suffix was frequent.
      if (!words.some(w => !genericWords.has(w) && weights['w:' + w])) return
      // In a qualified passive (invoice_sent_by, task_assigned_to), the
      // object can carry a strong negative prior from invoice_id or task_id.
      // Require the whole terminal pair to be learned, and reject role clashes.
      if (words.length > 2 && (last === 'by' || last === 'to')) {
        const suffix = words.slice(-2).join('_')
        const action = weights['p:' + suffix] && classify(suffix)
        if (action) {
          const prefix = classify(words.slice(0, -2).join('_'))
          return prefix && prefix !== action ? undefined : action
        }
      }
    }
    const scores = new Int32Array(labels.length)
    let strongAction = 0
    for (const token of roleFeatures(text)) {
      const row = weights[token]
      if (!row) continue
      for (let i = 0; i < row.length; i += 2) {
        const label = row[i], value = row[i + 1]
        // A compound such as 建档负责人 has two competing actions. Long suffixes can
        // swamp the first action in the sum, even with a large final logit gap.
        if (token.length === 2 && label && value >= 370) {
          if (strongAction && label !== strongAction) return
          strongAction = label
        }
        scores[label] += value
      }
    }
    let top = 0, second = 0
    for (let i = 1; i < scores.length; i++) {
      if (scores[i] > scores[top]) {
        second = scores[top]
        top = i
      } else second = Math.max(second, scores[i])
    }
    // Raw logit thresholds, not probabilities. Abstain on weak or conflicting evidence.
    if (top && scores[top] >= 250 && scores[top] - Math.max(second, 0) >= 180) return labels[top]
  }
  return (column, comment) => {
    if (column.length > 80 || (comment?.length ?? 0) > 80 || column.includes(',')) return
    const name = roleText(column)
    const note = roleText(comment ?? '')
    if (unsafeRoleHint(name, note) || nonActor.test(name) || nonActor.test(note) || /[,，]|关系名?|联系名?/.test(note)) return
    // A table name alone is not an action (teacher_id might teach or advise).
    const byName = isBareActor(name) ? undefined : classify(name)
    const byComment = isBareActor(note) ? undefined : classify(note)
    if (byName && byComment && byName !== byComment) return
    return byName ?? byComment
  }
}
