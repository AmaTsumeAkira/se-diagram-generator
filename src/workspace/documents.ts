import type { ConfigMap, DiagramConfig, DiagramType, ERNotation } from '../types/diagram'
import { parseConfigPatch, serializeDiagram, TAB_KEYS } from '../utils/configSerialize'
import { uid } from '../utils/uid'

export const HOME = 'default'
export interface Project {
  id: string
  name: string
  revision: string
  archived?: boolean
}

export interface Drawing extends Project {
  projectId: string
  type: DiagramType
  config: DiagramConfig
  /** Metadata edits should neither discard a form nor invalidate its draft. */
  contentId: string
  notation?: ERNotation
}

export interface Library { projects: Project[]; drawings: Drawing[] }
export interface Selection { projectId: string; recent: string[] }
export type Labels = Record<DiagramType, string>
export type ContentPatch = Map<string, DiagramConfig>
export type DrawingInput = Pick<Drawing, 'type' | 'name' | 'config' | 'notation'>

export function makeDrawing(projectId: string, input: DrawingInput, id = uid()): Drawing {
  const revision = uid()
  return { id, projectId, revision, contentId: revision, ...input }
}

export function makeProject(name: string, labels: Labels, initial: DrawingInput[] = [], id = uid()): Library {
  const project = { id, name, revision: uid() }
  const drawings = initial.map(({type, name, config, notation}) => makeDrawing(id, { type, name, config, notation }))
  for (const type of TAB_KEYS) {
    if (!drawings.some(item => item.type === type))
      drawings.push(makeDrawing(id, { type, name: labels[type], config: { nodes: [], edges: [] } }))
  }
  return { projects: [project], drawings }
}

/** Stable identities also let tabs opened before IndexedDB initialization agree. */
export function migrateWorkspace(configs: ConfigMap, name: string, labels: Labels, legacyNotation?: string | null): Library {
  const notation: ERNotation = legacyNotation === 'entity' || legacyNotation === 'attribute' || legacyNotation === 'table'
    ? legacyNotation : 'chen'
  return {
    projects: [{ id: HOME, name, revision: 'initial' }],
    drawings: TAB_KEYS.map(type => ({
      id: HOME + '-' + type, projectId: HOME, type, name: labels[type], revision: 'initial', contentId: 'initial',
      config: configs[type], notation: type === 'er' ? notation : undefined,
    })),
  }
}

export function openDrawings(items: Drawing[], recent: string[]) {
  const open = {} as Record<DiagramType, Drawing>
  const byId = new Map(items.map(item => [item.id, item]))
  for (const id of recent) {
    const item = byId.get(id)
    if (item) open[item.type] ??= item
  }
  for (const item of items) open[item.type] ??= item
  return open
}

export function selectDrawing(selection: Selection, drawing: Drawing): Selection {
  return { projectId: drawing.projectId, recent: [drawing.id, ...selection.recent.filter(id => id !== drawing.id)] }
}

export function uniqueName(wanted: string, existing: { name: string }[]) {
  const taken = new Set(existing.map(item => item.name))
  const name = wanted.trim()
  if (!taken.has(name)) return name
  let i = 2
  while (taken.has(name + ' (' + i + ')')) i++
  return name + ' (' + i + ')'
}

export function renameItem(library: Library, item: Project, name: string): Library {
  const next = { name: name.trim(), revision: uid() }
  const projects = library.projects.map(p => p.id === item.id ? { ...p, ...next } : p)
  const drawings = library.drawings.map(d => d.id === item.id ? { ...d, ...next } : d)
  return { projects, drawings }
}

/** Removing the last sheet of a type leaves an editable blank sheet. Never overwrite an archived sheet. */
export function toggleArchive(library: Library, item: Drawing | Project, labels: Labels): Library {
  const change = { archived: !item.archived, revision: uid() }
  if ('projectId' in item) {
    const drawings = library.drawings.map(d => d.id === item.id ? { ...d, ...change } : d)
    const group = drawings.filter(d => d.projectId === item.projectId && d.type === item.type && !d.archived)
    if (!group.length) drawings.push(makeDrawing(item.projectId, {
      type: item.type, name: labels[item.type], config: { nodes: [], edges: [] },
    }))
    if (item.archived) {
      const restored = drawings.find(d => d.id === item.id)!
      restored.name = uniqueName(restored.name, group.filter(d => d.id !== item.id))
    }
    return { ...library, drawings }
  }
  if (!item.archived && !library.projects.some(p => p.id !== item.id && !p.archived)) return library
  const name = uniqueName(item.name, library.projects.filter(p => p.id !== item.id && !p.archived))
  return { ...library, projects: library.projects.map(p => p.id === item.id ? { ...p, ...change, name } : p) }
}

export function withContent(library: Library, changes: ContentPatch): Library {
  const drawings = library.drawings.map(d => {
    const config = changes.get(d.id)
    if (!config) return d
    const revision = uid()
    return { ...d, config, revision, contentId: revision }
  })
  return { ...library, drawings }
}

export const PROJECT_FORMAT = 'se-diagram-project'
const NOTATIONS: ERNotation[] = ['chen', 'entity', 'attribute', 'table']

/** Export only project content. IDs, session inputs, editor settings, trash and credentials stay local. */
export function projectJson(project: Project, drawings: Drawing[], open: Record<DiagramType, Drawing>) {
  return JSON.stringify({
    format: PROJECT_FORMAT, version: 1, name: project.name,
    drawings: drawings.filter(d => d.projectId === project.id && !d.archived).map(d => ({
      name: d.name, type: d.type, diagram: serializeDiagram(d.config), notation: d.notation,
      selected: open[d.type]?.id === d.id || undefined,
    })),
  }, null, 2)
}

export interface ImportedProject { name: string; drawings: (DrawingInput & {selected?: boolean})[] }

export function parseProjectFile(value: unknown): ImportedProject | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const file = value as Record<string, unknown>
  if (file.format !== PROJECT_FORMAT || file.version !== 1 || typeof file.name !== 'string' ||
      !file.name.trim() || !Array.isArray(file.drawings) || !file.drawings.length) return null
  const drawings: ImportedProject['drawings'] = []
  const selected = new Set<DiagramType>()
  for (const item of file.drawings) {
    if (!item || !TAB_KEYS.includes(item.type) || typeof item.name !== 'string' || !item.name.trim() ||
        (item.notation !== undefined && (item.type !== 'er' || !NOTATIONS.includes(item.notation))) ||
        (item.selected !== undefined && typeof item.selected !== 'boolean')) return null
    const type = item.type as DiagramType
    if (item.selected && selected.has(type)) return null
    if (item.selected) selected.add(type)
    const config = parseConfigPatch(JSON.stringify({ [type]: item.diagram }))?.[type]
    if (!config) return null
    drawings.push({ type, name: item.name, config, notation: item.notation, selected: item.selected === true })
  }
  return { name: file.name, drawings }
}
