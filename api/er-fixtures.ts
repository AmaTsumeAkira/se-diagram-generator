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

// Captured from diagram-er (2).svg. Rectangles use top-left coordinates and diamonds use centers.
export function staleEmployeeLayout(): DiagramConfig {
  const config = legacyPreset()
  const coordinates: Record<string, [number, number]> = {
    ent_notice: [398, 508], ent_admin: [620, 508], ent_meeting: [884, 508],
    ent_dept: [956, 108], ent_position: [707, 284], ent_employee: [932, 284],
    ent_salary: [1221, 210], ent_todo: [1221, 284], ent_message: [1221, 358], ent_favorite: [707, 210],
    ent_sysconfig: [1809, 284], ent_token: [350, 60],
    dia_publish_notice: [569, 530], dia_organize: [833, 530], dia_belong: [1100, 195], dia_hold: [879.5, 306],
    dia_grant: [1187, 232], dia_assign: [1170, 322], dia_publish_message: [1123.25, 380], dia_favorite: [926.25, 232],
  }
  for (const node of config.nodes) {
    const [x, y] = coordinates[node.id]
    Object.assign(node.data, { x, y })
  }
  return config
}
