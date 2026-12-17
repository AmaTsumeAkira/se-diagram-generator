import type { DiagramConfig } from '../types/diagram'

// 员工管理预设的两版布局。旧版存左上角坐标，新版存行列，字段和标签可以独立修改。
const entities: [id: string, x: number, y: number, row: number, col: number][] = [
  ['ent_notice',     80,  40, 0, 0],
  ['ent_admin',      80, 200, 0, 1],
  ['ent_meeting',    80, 360, 0, 2],
  ['ent_dept',      440,  40, 2, 1],
  ['ent_position',  780,  40, 1, 2],
  ['ent_employee',  530, 250, 2, 2],
  ['ent_salary',   1020,  40, 1, 3],
  ['ent_todo',     1020, 170, 2, 3],
  ['ent_message',  1020, 300, 3, 3],
  ['ent_favorite', 1020, 430, 3, 2],
  ['ent_sysconfig',  80, 560, 1, 0],
  ['ent_token',     440, 560, 1, 1],
]

type Relation = [source: string, diamond: string, target: string]
const legacy: Relation[] = [
  ['ent_admin',    'dia_publish_notice',  'ent_notice'],
  ['ent_admin',    'dia_organize',        'ent_meeting'],
  ['ent_dept',     'dia_belong',          'ent_employee'],
  ['ent_position', 'dia_hold',            'ent_employee'],
  ['ent_employee', 'dia_grant',           'ent_salary'],
  ['ent_employee', 'dia_assign',          'ent_todo'],
  ['ent_employee', 'dia_publish_message', 'ent_message'],
  ['ent_employee', 'dia_favorite',        'ent_favorite'],
]
const current: Relation[] = [...legacy, ['ent_admin', 'dia_issue', 'ent_token']]

/** Only the original geometry and connections may be reflowed. Never migrate stored diagrams. */
export function isPresetPlacement({ nodes, edges }: DiagramConfig): boolean {
  const grid = nodes.length === entities.length + current.length
  const links = grid ? current : legacy
  if (nodes.length !== entities.length + links.length || edges.length !== links.length * 2) return false
  const byId = new Map(nodes.map(n => [n.id, n]))
  const group = byId.get('ent_token')?.data.group
  if (!group) return false
  for (const [id, x, y, row, col] of entities) {
    const node = byId.get(id)
    if (node?.type !== 'erEntity') return false
    const d = node.data
    if (d.group !== (id === 'ent_token' || id === 'ent_sysconfig' ? group : undefined)) return false
    if (d.x !== (grid ? undefined : x) || d.y !== (grid ? undefined : y) ||
        d.row !== (grid ? row : undefined) || d.col !== (grid ? col : undefined)) return false
  }
  if (edges.some(e => e.data?.line !== undefined || e.data?.sourceCardAt !== undefined || e.data?.targetCardAt !== undefined)) return false
  return links.every(([source, id, target]) => {
    const node = byId.get(id)
    if (node?.type !== 'erDiamond') return false
    const { x, y, row, col } = node.data
    return x === undefined && y === undefined && row === undefined && col === undefined &&
      edges.some(e => e.source === source && e.target === id) &&
      edges.some(e => e.source === id && e.target === target)
  })
}
