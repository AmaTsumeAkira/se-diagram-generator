import { erSystemJson } from '../src/data/mockData.ts'
import type { DiagramConfig } from '../src/types/diagram.ts'
import { parseDiagram } from '../src/utils/configSerialize.ts'

// Previously saved employee diagrams use absolute coordinates and omit the Token issuance relation.
export function legacyPreset(): DiagramConfig {
  const coordinates: Record<string, [number, number]> = {
    ent_notice: [80, 40], ent_admin: [80, 200], ent_meeting: [80, 360],
    ent_dept: [440, 40], ent_position: [780, 40], ent_employee: [530, 250],
    ent_salary: [1020, 40], ent_todo: [1020, 170], ent_message: [1020, 300], ent_favorite: [1020, 430],
    ent_sysconfig: [80, 560], ent_token: [440, 560],
  }
  const config = parseDiagram(erSystemJson)
  config.nodes = config.nodes.filter(n => n.id !== 'dia_issue')
  config.edges = config.edges.filter(e => e.source !== 'dia_issue' && e.target !== 'dia_issue')
  for (const node of config.nodes) {
    if (node.type !== 'erEntity') continue
    delete node.data.row
    delete node.data.col
    const [x, y] = coordinates[node.id]
    Object.assign(node.data, { x, y })
  }
  return config
}
