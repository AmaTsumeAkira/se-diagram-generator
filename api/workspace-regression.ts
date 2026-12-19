import assert from 'node:assert/strict'
import { initialConfigs } from '../src/data/initialConfigs.ts'
import { serializeDiagram, TAB_KEYS } from '../src/utils/configSerialize.ts'
import { HOME, makeDrawing, makeProject, migrateWorkspace, openDrawings, parseProjectFile, projectJson,
  renameItem, selectDrawing, toggleArchive, uniqueName, withContent, type Labels } from '../src/workspace/documents.ts'
import { changedRows, recoverProjects } from '../src/workspace/storage.ts'
import { recordHistory, stepHistory, type Histories } from '../src/workspace/history.ts'

const labels = Object.fromEntries(TAB_KEYS.map(type => [type, type])) as Labels
const migrated = migrateWorkspace(initialConfigs, '原有项目', labels, 'attribute')
const project = migrated.projects[0]
const original = openDrawings(migrated.drawings, [])
assert.equal(migrated.drawings.length, 9)
for (const type of TAB_KEYS) {
  assert.equal(original[type].id, HOME + '-' + type)
  assert.equal(original[type].config, initialConfigs[type])
}
assert.equal(original.er.notation, 'attribute')
assert.equal(toggleArchive(migrated, project, labels), migrated)
const extra = ['提交报修', '分配维修', '完成评价'].map(name =>
  makeDrawing(HOME, { type: 'sequence', name, config: initialConfigs.sequence }))
const library = { projects: [project], drawings: [...migrated.drawings, ...extra] }
assert.equal(changedRows(migrated, library).length, 3)
const selection = selectDrawing({ projectId: HOME, recent: [extra[0].id, extra[2].id] }, extra[2])
assert.deepEqual(selection.recent, [extra[2].id, extra[0].id])
const open = openDrawings(library.drawings, selection.recent)
assert.equal(open.sequence, extra[2])
assert.equal(uniqueName('分配维修', extra), '分配维修 (2)')
const renamed = renameItem(library, extra[1], ' 派单 ')
assert.equal(renamed.drawings.at(-2)?.contentId, extra[1].contentId)
assert.equal(changedRows(library, renamed)[0].from, extra[1].revision)
assert.equal(renamed.drawings.at(-2)?.name, '派单')
const trash = toggleArchive(library, original.er, labels)
const erased = trash.drawings.find(d => d.id === original.er.id)!
assert.ok(erased.archived && !original.er.archived)
const blank = trash.drawings.filter(d => d.type === 'er' && !d.archived)
assert.equal(blank.length, 1)
assert.notEqual(blank[0].id, erased.id)
assert.equal(blank[0].config.nodes.length, 0)
const restored = toggleArchive(trash, erased, labels)
assert.equal(restored.drawings.find(d => d.id === erased.id)?.name, 'er (2)')
assert.equal(erased.name, 'er')

const json = projectJson(project, [...library.drawings, ...makeProject('别的项目', labels).drawings], open)
const file = JSON.parse(json)
assert.equal(file.drawings.length, 12)
assert.ok(!json.includes('contentId') && !json.includes('revision') && !json.includes('projectId'))
assert.equal(JSON.parse(projectJson(project, trash.drawings, open)).drawings.length, 12)
const roundtrip = parseProjectFile(file)!
assert.equal(roundtrip.name, project.name)
assert.deepEqual(roundtrip.drawings.filter(d => d.type === 'sequence' && d.selected).map(d => d.name), ['完成评价'])
assert.equal(roundtrip.drawings.find(d => d.type === 'er')?.notation, 'attribute')
const copy = makeProject(roundtrip.name, labels, roundtrip.drawings)
assert.notEqual(copy.projects[0].id, project.id)
for (const [index, d] of copy.drawings.entries()) {
  assert.notEqual(d.id, library.drawings[index].id)
  assert.equal(d.projectId, copy.projects[0].id)
  assert.deepEqual(serializeDiagram(d.config), serializeDiagram(library.drawings[index].config))
}
for (const bad of [{ version: 2 }, { drawings: [] }, { drawings: [{ ...file.drawings[0], notation: 'table' }] },
  { drawings: [{...file.drawings[0], type: 'unsupported'}] }, { drawings: [file.drawings[0], file.drawings[0]] },
  { drawings: [file.drawings[0], { ...file.drawings[2], diagram: {nodes: 10, edges: []} }] }])
  assert.equal(parseProjectFile({ ...file, ...bad }), null)

const patch = new Map([extra[0], extra[1], original.er].map(d => [d.id, { nodes: [], edges: [] }]))
const histories = recordHistory(new Map(), library.drawings, patch)
const edited = withContent(library, patch)
const get = (id: string) => edited.drawings.find(d => d.id === id)!
assert.notEqual(get(extra[0].id).contentId, extra[0].contentId)
assert.equal(stepHistory(histories, extra[2], 'past'), undefined)
const undo = stepHistory(histories, get(extra[0].id), 'past')!
assert.equal(undo.changes.size, 1)
assert.equal(undo.changes.get(extra[0].id), extra[0].config)
assert.equal(stepHistory(undo.histories, extra[1], 'future'), undefined)
assert.equal(stepHistory(undo.histories, extra[0], 'future')!.changes.get(extra[0].id)?.nodes.length, 0)
let bounded: Histories = undo.histories
for (let i = 0; i < 130; i++) bounded = recordHistory(bounded, extra, patch)
assert.equal(bounded.get(extra[0].id)?.past.length, 100)
assert.equal(bounded.get(extra[0].id)?.future.length, 0)

assert.equal(recoverProjects(edited, edited).drawings.length, 0)
const recovered = recoverProjects(library, edited)
assert.equal(recovered.projects.length, 1)
assert.notEqual(recovered.projects[0].id, project.id)
assert.equal(recovered.projects[0].name, '原有项目 (2)')
assert.ok(recovered.drawings.every(d => !library.drawings.some(item => item.id === d.id)))
assert.equal(recovered.drawings.length, 12)
console.log('PASS nine-sheet migration, multi-sheet history, archive, project validation, fallback recovery')
