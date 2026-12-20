import { parseEditorDiagram } from './editorInput'
import { configToERState, labelKey, type LabelReview } from './erEditor'
import { deriveRelationships, sqlToERConfig, type SqlParseResult } from './sqlParser'
import type { RolePredictor } from './sqlRoleModel'

/**
 * Compare the same foreign keys with model inference disabled. Only show a
 * review action for a label the model actually changed. Review metadata stays
 * in this tab, never becomes a field in exported schemas or training data.
 */
export function sqlWithReview(input: SqlParseResult, predictRole?: RolePredictor) {
  let used = false
  const { nodes, edges, relationships } = sqlToERConfig(input, {
    mergeManyToMany: false, trackOrigin: true,
    predictRole: predictRole && ((name, note) => {
      const label = predictRole(name, note)
      if (label) used = true
      return label
    }),
  })
  const config = parseEditorDiagram('er', JSON.stringify({ nodes, edges }))
  const review: LabelReview = {}
  if (used) {
    const rules = new Map(deriveRelationships(input.tables).map(r => [r.id, r.label]))
    const diamonds = nodes.filter(n => n.type === 'erDiamond')
    const applied = new Map(configToERState(config).relationships.map(rel => [rel.diamondId, rel]))
    relationships.forEach((r, i) => {
      const alternative = rules.get(r.id)
      const actual = applied.get(diamonds[i]?.id)
      if (actual && alternative && alternative !== r.label) review[labelKey(actual)] = alternative
    })
  }
  return { config, review }
}
