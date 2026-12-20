import { useLayoutEffect, useMemo, useState, useSyncExternalStore, useRef } from 'react'
import type { ConfigMap, DiagramType, ERNotation } from '../types/diagram'
import { parseEditorDiagram } from '../utils/editorInput'
import { attributeStructure } from '../utils/erAttributeMove'
import { configToERState, erToJson, syncAttributeMoves, finalizeErDraft } from '../utils/erEditor'
import { restoreViews } from '../utils/canvasActions'
import { TAB_KEYS, serializeDiagram } from '../utils/configSerialize'
import { uid } from '../utils/uid'
import { DraftStore } from './drafts'
import {
  makeDrawing, makeProject, openDrawings, renameItem, selectDrawing, toggleArchive, uniqueName, withContent,
  type ContentPatch, type Drawing, type DrawingInput, type ImportedProject, type Labels, type Library, type Project,
} from './documents'
import { changedRows, readSelection, writeSelection, type Repository } from './storage'
import { recordHistory, stepHistory, type Histories, type Step } from './history'

function useSave(repository: Repository, library: Library) {
  const prior = useRef(repository.library)
  const [failed, setFailed] = useState(!!repository.recoveryFailed)
  const [conflictKey, setConflict] = useState(repository.conflictKey ?? '')
  useLayoutEffect(() => {
    if (prior.current === library) return
    const delta = changedRows(prior.current, library)
    prior.current = library
    if (!delta.length) return
    // Start the transaction immediately. A quick switch or reload must not cancel a pending save.
    repository.write(delta).then(result => {
      if (result.conflictKey) setConflict(result.conflictKey)
      setFailed(result.stale || !!repository.recoveryFailed)
    }).catch(() => setFailed(true))
  }, [repository, library])
  return { issue: failed ? 'saveFailed' : conflictKey ? 'saveConflict' : null, conflictKey }
}

export function useWorkspace(repository: Repository, active: DiagramType, labels: Labels) {
  const [library, setLibrary] = useState(repository.library)
  const [selection, setSelection] = useState(() => readSelection(library))
  const [drafts] = useState(() => new DraftStore())
  const [histories, setHistories] = useState<Histories>(() => new Map())
  const [epoch, remountEditor] = useState(0)
  const draftVersion = useSyncExternalStore(drafts.subscribe, drafts.snapshot)
  const save = useSave(repository, library)
  const project = library.projects.find(p => p.id === selection.projectId && !p.archived)
    ?? library.projects.find(p => !p.archived)!
  const items = useMemo(() => library.drawings.filter(d => d.projectId === project.id && !d.archived),
    [library, project])
  const open = useMemo(() => openDrawings(items, selection.recent), [items, selection.recent])
  const configs = useMemo(() => Object.fromEntries(TAB_KEYS.map(t => [t, open[t].config])) as ConfigMap, [open])
  const current = open[active]
  // Include rail clicks and browser back/forward in the per-tab recent list.
  if (selection.recent[0] !== current.id) setSelection(selectDrawing(selection, current))
  const timeline = histories.get(current.id)
  const dirty = items.filter(d => drafts.get(d.id))
  const scope = useMemo(() => ({ id: current.id, type: current.type, base: current.contentId, store: drafts }),
    [current, drafts])

  useLayoutEffect(() => { writeSelection(selection) }, [selection])

  function focus(drawing: Drawing) {
    setSelection(s => selectDrawing(s, drawing))
  }
  function selectProject(id: string) {
    setSelection(s => ({ ...s, projectId: id }))
  }
  function addProject(input: ImportedProject) {
    const name = uniqueName(input.name, library.projects.filter(p => !p.archived))
    const created = makeProject(name, labels, input.drawings)
    setLibrary({ projects: [...library.projects, ...created.projects], drawings: [...library.drawings, ...created.drawings] })
    const selected = created.drawings.filter((_, i) => input.drawings[i]?.selected)
    setSelection({ projectId: created.projects[0].id, recent: [...selected.map(d => d.id), ...selection.recent] })
    return created
  }
  function addDrawing(input: DrawingInput) {
    const name = uniqueName(input.name, items.filter(d => d.type === input.type))
    const drawing = makeDrawing(project.id, { name, type: input.type, config: input.config, notation: input.notation })
    setLibrary({ ...library, drawings: [...library.drawings, drawing] })
    focus(drawing)
    return drawing
  }
  function rename(item: Drawing | Project, name: string) {
    if (!name.trim() || name.trim() === item.name) return
    const siblings = 'projectId' in item ? items.filter(d => d.type === item.type) : library.projects
    setLibrary(renameItem(library, item, uniqueName(name, siblings.filter(s => !s.archived && s.id !== item.id))))
  }
  function archive(item: Drawing | Project) {
    const next = toggleArchive(library, item, labels)
    setLibrary(next)
    if (!item.archived && item.id === project.id) selectProject(next.projects.find(p => !p.archived)!.id)
  }
  function setNotation(notation: ERNotation) {
    setLibrary({ ...library, drawings: library.drawings.map(d => d.id === open.er.id ? { ...d, notation, revision: uid() } : d) })
  }

  /** Position edits and their undo are independent of unsubmitted ER fields. */
  function isPositionEdit(d: Drawing, changes: ContentPatch) {
    const value = changes.get(d.id)
    if (!value || d.type === 'flowchart') return false
    const structure = d.type === 'er' ? configToERState : serializeDiagram
    return attributeStructure(structure(d.config)) === attributeStructure(structure(value))
  }
  function commit(changes: ContentPatch, history?: Histories, preserveMoves = false) {
    if (!changes.size) return
    const next = withContent(library, changes)
    for (const drawing of next.drawings) {
      if (!changes.has(drawing.id)) continue
      const entry = drafts.get(drawing.id)
      if (entry && preserveMoves && drawing.type !== 'flowchart') {
        // Moving an applied diagram must never silently rebase another tab's older draft.
        if (entry.base !== library.drawings.find(d => d.id === drawing.id)?.contentId) continue
        let json: string
        try {
          const form = parseEditorDiagram(drawing.type, entry.json)
          if (drawing.type === 'er') json = erToJson(syncAttributeMoves(configToERState(form), configToERState(drawing.config)))
          else {
            const poses = new Map(drawing.config.nodes.map(n=>[n.id,n.data.views]))
            json = JSON.stringify(serializeDiagram({...form,nodes:form.nodes.map(n=>({...n,data:{...n.data,views:poses.get(n.id)}}))}))
          }
        } catch {
          // Keep invalid or incomplete draft text for correction. Do not rebase it.
          continue
        }
        drafts.save(drawing.id, { ...entry, json, base: drawing.contentId })
      } else drafts.save(drawing.id)
    }
    setHistories(history ?? recordHistory(histories, library.drawings, changes))
    setLibrary(next)
  }
  function applyPatch(patch: Partial<ConfigMap>) {
    const changes: ContentPatch = new Map()
    for (const type of TAB_KEYS) if (patch[type]) changes.set(open[type].id, patch[type])
    commit(changes)
  }
  function applyDrafts(drawings: Drawing[]) {
    const changes: ContentPatch = new Map()
    for (const drawing of drawings) {
      const draft = drafts.get(drawing.id)
      if (!draft) continue
      const json = drawing.type === 'er' ? finalizeErDraft(draft.json, drafts.input(drawing.id, 'er.center')) : draft.json
      changes.set(drawing.id, restoreViews(drawing.type,drawing.config,parseEditorDiagram(drawing.type, json)))
    }
    commit(changes)
  }
  function discard(drawing: Drawing) {
    drafts.save(drawing.id)
    if (drawing.type === 'er') drafts.setInput(drawing.id, 'er.center', undefined)
    if (drawing.id === current.id) remountEditor(n => n + 1)
  }
  function step(direction: Step, confirmLoss: () => boolean) {
    const update = stepHistory(histories, current, direction)
    if (!update) return
    const positions = isPositionEdit(current, update.changes)
    if (!positions && drafts.get(current.id) && !confirmLoss()) return
    commit(update.changes, update.histories, positions)
  }

  return {
    library, selection, project, items, open, configs, current, scope, epoch, drafts, draftVersion, dirty,
    save, focus, selectProject, addProject, addDrawing, rename, archive, setNotation,
    applyPatch, commit, applyDrafts, discard, step,
    canUndo: !!timeline?.past.length, canRedo: !!timeline?.future.length,
  }
}
export type Workspace = ReturnType<typeof useWorkspace>
