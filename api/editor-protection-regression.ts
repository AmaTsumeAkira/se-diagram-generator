/// <reference types="vite/client" />
import assert from 'node:assert/strict'
import { initialConfigs } from '../src/data/initialConfigs.ts'
import type { DiagramConfig, DiagramType } from '../src/types/diagram.ts'
import { parseEditorDiagram } from '../src/utils/editorInput.ts'
import { configToEntityState, configToTreeState, entityToJson, removeTreeNode, treeToJson } from '../src/utils/hierarchyEditor.ts'
import {
  activityToJson, classToJson, deploymentToJson, flowchartToJson, sequenceToJson,
  configToActivityState, configToClassState, configToDeploymentState, configToFlowState, configToSequenceState,
} from '../src/utils/umlEditor.ts'
import { resolveAiUrl, validateAiEr } from '../src/utils/aiService.ts'
import { DEFAULT_API_URL } from '../src/utils/aiSettings.ts'
import { mergeChange } from '../src/workspace/storage.ts'
import { makeDrawing, type Drawing } from '../src/workspace/documents.ts'
import { TAB_KEYS, configsToJson, jsonToConfigs, parseConfigPatch, parseDiagram } from '../src/utils/configSerialize.ts'
import { chenProjection, configToERState, erToJson, finalizeErDraft, layoutErState, restoreERForm } from '../src/utils/erEditor.ts'
import { parseSql, sqlToERConfig } from '../src/utils/sqlParser.ts'
import { configToUseCaseState, serializeUseCase } from '../src/utils/useCaseEditor.ts'

assert.equal(resolveAiUrl(DEFAULT_API_URL, true), '/api/ai/zen/go/v1/chat/completions')
assert.equal(resolveAiUrl(DEFAULT_API_URL, false), DEFAULT_API_URL)
const custom = 'https://example.invalid/custom'
for (const dev of [true, false]) {
  assert.equal(resolveAiUrl(custom, dev), custom)
  assert.throws(() => resolveAiUrl('bad-url', dev))
  assert.throws(() => resolveAiUrl('file:///tmp/foo', dev))
}
const entity = { id: 'a', label: 'A' }
const graph = { entities: [entity], relationships: [] }
validateAiEr(graph)
assert.throws(() => validateAiEr(JSON.parse('{}')))
assert.throws(() => validateAiEr({ ...graph, entities: [] }))
assert.throws(() => validateAiEr({ ...graph, entities: [entity, entity] }))
assert.throws(() => validateAiEr({ ...graph, relationships: [
  { source: 'a', target: 'missing', sourceCard: '1', targetCard: 'N', label: 'has' },
] }))
console.log('PASS AI endpoint isolation and result validation')

// Exercise the same row/revision checks as both production storage adapters.
const createNode = (label: string, type: string) => parseDiagram(JSON.stringify({ nodes: [{ id: label, type }], edges: [] }))
const empty = { nodes: [], edges: [] }
const actors = makeDrawing('project', { name: 'A', type: 'usecase', config: empty })
const er = makeDrawing('project', { name: 'E', type: 'er', config: empty })
const remote = { ...actors, revision: 'remote', config: createNode('b', 'actor') }
const local = { ...er, revision: 'local', config: createNode('a', 'erEntity') }
const committed = new Map([[actors.id, remote], [er.id, er]])
const outcome = { conflicts: [] as Drawing[], stale: false }
if (mergeChange({ from: er.revision, item: local }, committed.get(er.id), outcome)) committed.set(er.id, local)
assert.deepEqual(committed.get(er.id), local)
assert.deepEqual(committed.get(actors.id), remote)
assert.equal(outcome.conflicts.length, 0)
assert.ok(mergeChange({ from: er.revision, item: local }, local, outcome)) // interrupted write replay
const conflicting = { ...actors, revision: 'stale', config: createNode('c', 'actor') }
assert.ok(!mergeChange({ from: actors.revision, item: conflicting }, committed.get(actors.id), outcome))
assert.deepEqual(outcome.conflicts, [conflicting])
const saved = { usecase: outcome.conflicts[0].config }
assert.deepEqual(parseConfigPatch(configsToJson(saved)), saved)
console.log('PASS independent edits merge and conflicting copies can be reimported')

const usecase = parseDiagram(JSON.stringify({
  nodes: [{ id: 'a', type: 'actor' }, { id: 'b', type: 'usecase' }, { id: 'c', type: 'usecase', rx: 70 }],
  edges: [{ id: '1', source: 'a', target: 'b' }, { id: '2', source: 'c', target: 'b', label: 'extends' }],
}))
const roundtrip = parseDiagram(serializeUseCase(configToUseCaseState(usecase)))
assert.deepEqual(roundtrip.edges, usecase.edges)
assert.deepEqual(roundtrip.nodes[2], usecase.nodes[2])
console.log('PASS unlinked use cases and secondary edges survive Apply')

const sql = 'CREATE TABLE a(id INT PRIMARY KEY); CREATE TABLE b(id INT PRIMARY KEY); ' +
  'CREATE TABLE ab(aid INT REFERENCES a(id), bid INT REFERENCES b(id), PRIMARY KEY(aid,bid));'
const physical = sqlToERConfig(parseSql(sql), { mergeManyToMany: false })
const state = configToERState(parseDiagram(JSON.stringify(physical)))
assert.equal(state.entities.length, 3)
assert.equal(state.relationships.length, 2)
const projected = chenProjection(state)
assert.equal(projected.entities.length, 2)
assert.deepEqual(projected.relationships.map(r => [r.sourceCard, r.targetCard]), [['M', 'N']])
const reloaded = configToERState(parseDiagram(erToJson(state)))
assert.equal(reloaded.entities.length, 3)
assert.equal(chenProjection(reloaded).entities.length, 2)
reloaded.relationships.push({ ...state.relationships[0], source: 'ent_ab', target: 'ent_a', id: 'extra' })
assert.equal(chenProjection(reloaded).entities.length, 3)
state.entities[0].fieldsText = 'user_id INT PK\nemail VARCHAR(64)'
const applied = parseDiagram(erToJson(layoutErState(state, 'auto')))
assert.equal(applied.nodes[0].data.fields?.[0].pk, true)
assert.equal(applied.nodes[0].data.fields?.[1].name, 'email')
assert.equal(applied.nodes[0].data.fieldsText, undefined)
console.log('PASS ER display projection, physical junction preservation and field drafts')

const apply: Record<DiagramType, (config: DiagramConfig) => string> = {
  usecase: cfg => serializeUseCase(configToUseCaseState(cfg)),
  structure: cfg => treeToJson(configToTreeState(cfg).roots),
  entity: cfg => entityToJson(configToEntityState(cfg)),
  er: cfg => erToJson(configToERState(cfg)),
  sequence: cfg => sequenceToJson(configToSequenceState(cfg)),
  class: cfg => classToJson(configToClassState(cfg)),
  activity: cfg => activityToJson(configToActivityState(cfg)),
  deployment: cfg => deploymentToJson(configToDeploymentState(cfg)),
  flowchart: cfg => flowchartToJson(configToFlowState(cfg)),
}
const topology = (diagram: DiagramConfig) => ({
  nodes: diagram.nodes.map(n => [n.id, n.type, n.data.label]).sort(),
  edges: diagram.edges.map(e => [e.source, e.target, e.data?.guard || e.data?.label || e.label || '']).sort(),
})
for (const type of TAB_KEYS) {
  const initial = initialConfigs[type]
  const applied = parseEditorDiagram(type, apply[type](initial))
  const restored = jsonToConfigs(configsToJson({ [type]: applied }))?.[type]
  assert.ok(restored, type)
  assert.deepEqual(topology(restored), topology(initial), type)
  assert.deepEqual(parseEditorDiagram(type, apply[type](restored)), applied, type)
}
assert.throws(() => parseEditorDiagram('usecase', JSON.stringify({ nodes: [{ id: 'bad', type: 'class' }], edges: [] })))
const classes = parseEditorDiagram('class', JSON.stringify({
  nodes: [{ id: 'a', type: 'interface' }, { id: 'b', type: 'class' }],
  edges: [{ source: 'a', target: 'b', data: { relationType: 'association', sourceMultiplicity: '1', targetMultiplicity: '0..*' } }],
}))
const relation = parseEditorDiagram('class', apply.class(classes)).edges[0].data
assert.equal(relation?.sourceMultiplicity, '1')
assert.equal(relation?.targetMultiplicity, '0..*')
for (const [type, nodes] of [['activity', ['fork', 'join']], ['deployment', ['browser', 'mobile']]] as const) {
  const cfg = parseEditorDiagram(type, JSON.stringify({ nodes: nodes.map(id => ({ id, type: id })), edges: [] }))
  assert.deepEqual(topology(parseEditorDiagram(type, apply[type](cfg))), topology(cfg))
}
console.log('PASS nine default diagrams and special UML nodes survive Apply, save, reload and reapply')

const forest = parseEditorDiagram('structure', JSON.stringify({
  nodes: ['x_y', 'x', 'z', 'y_z'].map(id => ({ id, type: 'rectangle' })),
  edges: [
    { id: 'a', source: 'x_y', target: 'z' },
    { id: 'b', source: 'x', target: 'y_z', label: 'contains' },
    { id: 'c', source: 'x', target: 'y_z', data: { label: 'also' } },
  ],
}))
assert.deepEqual(parseEditorDiagram('structure', apply.structure(forest)).edges, forest.edges)
const sharedTree = parseEditorDiagram('structure', JSON.stringify({
  nodes: ['root', 'a', 'b', 'shared', 'detail'].map(id => ({ id, type: 'rectangle' })),
  edges: [['root', 'a'], ['root', 'b'], ['a', 'shared'], ['b', 'shared'], ['shared', 'detail'], ['detail', 'shared']]
    .map(([source, target], i) => ({ id: 'link' + i, source, target })),
}))
const retained = parseEditorDiagram('structure', treeToJson(removeTreeNode(configToTreeState(sharedTree).roots, 'a')))
assert.deepEqual(retained.nodes.map(n => n.id), ['root', 'b', 'shared', 'detail'])
assert.deepEqual(retained.edges, sharedTree.edges.filter(e => e.source !== 'a' && e.target !== 'a'))
const attributes = parseEditorDiagram('entity', JSON.stringify({
  nodes: [
    { id: 'x', type: 'rectangle' }, { id: 'y', type: 'rectangle' },
    { id: 'f', type: 'ellipse', rx: 126, ry: 26 }, { id: 'detached', type: 'ellipse', rx: 90, ry: 17 },
  ],
  edges: [{ id: 'f1', source: 'x', target: 'f', label: 'pk' }, { id: 'other', source: 'x', target: 'y' }],
}))
const attributeForm = configToEntityState(attributes)
attributeForm.entities[0].label = 'renamed'
const edited = parseEditorDiagram('entity', entityToJson(attributeForm))
assert.deepEqual(edited.edges, attributes.edges)
assert.deepEqual(edited.nodes.filter(n => n.type === 'ellipse').map(n => [n.data.rx, n.data.ry]), [[126, 26], [90, 17]])
attributeForm.entities.pop()
assert.deepEqual(parseEditorDiagram('entity', entityToJson(attributeForm)).edges, [attributes.edges[0]])
console.log('PASS hierarchy edge IDs, parallel edges, detached attributes and custom ellipse geometry')

state.entities[0].attributeOffset = { x: 27, y: 31 }
state.relationships[0].attributeOffset = { x: 5, y: 9 }
const pendingEr = erToJson(state)
assert.equal(finalizeErDraft(pendingEr, 'auto'), pendingEr)
assert.equal(finalizeErDraft(pendingEr, 'missing'), pendingEr)
assert.throws(() => finalizeErDraft('{"nodes":[]}', 'ent_a'))
const finalized = parseEditorDiagram('er', finalizeErDraft(pendingEr, 'ent_a'))
assert.deepEqual(finalized, parseEditorDiagram('er', erToJson(layoutErState(state, 'ent_a'))))
assert.deepEqual(finalized.nodes[0].data.attributeOffset, state.entities[0].attributeOffset)
assert.deepEqual(finalized.nodes.find(n => n.type === 'erDiamond')?.data.attributeOffset, state.relationships[0].attributeOffset)
const collision = erToJson({
  entities: ['x_y', 'x'].map(id => ({ id, label: id })),
  relationships: [
    { id: 'z', diamondId: 'z', label: 'a', source: 'x_y', target: 'x', sourceCard: '1', targetCard: 'N' },
    { id: 'y_z', diamondId: 'y_z', label: 'b', source: 'x', target: 'x_y', sourceCard: '1', targetCard: 'N' },
    { id: 'x_y_z', label: 'c', source: 'x', target: 'x_y', sourceCard: '1', targetCard: 'N', line: [[1, 0], [2, 0]] },
  ],
})
const nested = configToERState(parseEditorDiagram('er', collision))
assert.deepEqual(nested.relationships.map(r => [r.label, r.source, r.target]), [['a', 'x_y', 'x'], ['b', 'x', 'x_y'], ['c', 'x', 'x_y']])
assert.deepEqual(nested.relationships[2].line, [[1, 0], [2, 0]])
console.log('PASS manual ER center finalization, attribute moves and colliding half-edge IDs')

const prior = parseEditorDiagram('er', JSON.stringify({
  nodes: [{ id: 'table', type: 'erEntity', fields: [
    { name: 'id', type: 'INT', pk: true, attributeOffset: { x: 19, y: -36 } },
    { name: 'email', type: 'TEXT' },
  ] }], edges: [],
}))
const rawFields = { table: 'email TEXT  ' }
const editedForm = configToERState(prior)
editedForm.entities[0].fieldsText = rawFields.table
const snapshot = parseEditorDiagram('er', erToJson(editedForm))
const restoredForm = restoreERForm(snapshot, rawFields, prior)
assert.equal(restoredForm.entities[0].fieldsText, rawFields.table)
assert.deepEqual(parseEditorDiagram('er', erToJson(restoredForm)), snapshot)
restoredForm.entities[0].fieldsText = undefined
assert.deepEqual(parseEditorDiagram('er', erToJson(restoredForm)), prior)
const stale = restoreERForm(snapshot, rawFields)
assert.deepEqual(stale.entities[0].fields, snapshot.nodes[0].data.fields)
console.log('PASS raw ER fields preserve positions on revert without mixing unrelated revisions')

for (const [type, parent, child] of [['usecase', 'actor', 'usecase'], ['entity', 'rectangle', 'ellipse']] as const) {
  const shared = parseEditorDiagram(type, JSON.stringify({
    nodes: [
      { id: 'a', type: parent }, { id: 'b', type: parent }, { id: 'f', type: child, label: 'Shared' },
      { id: 'f__b', type: child, label: 'Detached' }, { id: 'f__b_2', type: child, label: 'Detached 2' },
    ],
    edges: [
      { id: 'first', source: 'a', target: 'f' }, { id: 'second', source: 'b', target: 'f' },
      { id: 'extra', source: 'f__b', target: 'f__b_2' },
    ],
  }))
  assert.equal(shared.nodes.length, 6)
  assert.equal(shared.nodes.find(n => n.id === 'f__b')?.data.label, 'Detached')
  assert.equal(shared.nodes.find(n => n.id === 'f__b_2')?.data.label, 'Detached 2')
  assert.equal(shared.edges[1].target, 'f__b_3')
  assert.deepEqual(topology(parseEditorDiagram(type, apply[type](shared))), topology(shared))
}
console.log('PASS cloned child IDs do not overwrite detached nodes or redirect their edges')
