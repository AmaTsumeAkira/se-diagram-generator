import { sqlNameParts } from './sqlNaming'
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

const nonActor = /废弃|停用|弃用|已删除|外部|外系统|第三方|状态|时间|日期|金额|方式|姓名|电话|地址|非|不是|以及|或者|(?:^|_)(?:deprecated|inactive|disabled|external|remote|legacy|status|time|date|at|name|phone|email|address|amount|flag|type|code|count|group|company|org|team|log|department|dept|history|or|and|not)(?:_|$)/i
const actor = /(?:人|员|者|方|用户|员工|账户|客户|商户|会员|教师|老师|医生|医师|师傅|教授|工程师|司机|读者|顾客|买家|卖家|经理|主管|领导|专员|骑手|大夫|导师|主人|师|职工|工人)$/

export function rolePredictor(model: RoleModel): RolePredictor {
  if (model?.version !== 1 || !Array.isArray(model.labels) || model.labels[0] !== '' ||
    model.labels.length !== Object.keys(ROLE_ALIASES).length + 1 ||
    new Set(model.labels).size !== model.labels.length ||
    !model.labels.slice(1).every(key => typeof key === 'string' && Object.hasOwn(ROLE_ALIASES, key)) ||
    !model.weights || typeof model.weights !== 'object' || Array.isArray(model.weights)) throw new Error('Invalid role model')
  const { labels, weights } = model
  const rows = Object.values(weights)
  if (!rows.length || rows.some(row => !Array.isArray(row) || !row.length || row.length % 2 ||
    row.some((v, i) => !Number.isInteger(v) || (i % 2 ? Math.abs(v) > 32767 : v < 0 || v >= labels.length)))) {
    throw new Error('Invalid role weights')
  }
  function classify(text: string) {
    if (!text || nonActor.test(text)) return
    if (/[\u4e00-\u9fff]/.test(text) && !actor.test(text)) return
    if (/^[a-z_]+$/.test(text)) {
      const last = text.split('_').at(-1)
      if (last !== 'by' && last !== 'to' && !weights['w:' + last]) return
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
    if (nonActor.test(name) || nonActor.test(note) || /[或及与和/、,，;；]|关系名?|联系名?/.test(note)) return
    const byName = classify(name)
    const byComment = classify(note)
    if (byName && byComment && byName !== byComment) return
    return byName ?? byComment
  }
}
