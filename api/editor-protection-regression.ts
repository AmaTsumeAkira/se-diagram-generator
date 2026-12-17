/// <reference types="vite/client" />
import assert from 'node:assert/strict'
import { initialConfigs } from '../src/data/initialConfigs.ts'
import type { DiagramConfig, DiagramType } from '../src/types/diagram.ts'
import { parseEditorDiagram } from '../src/utils/editorInput.ts'
import { configToEntityState, configToTreeState, entityToJson, treeToJson } from '../src/utils/hierarchyEditor.ts'
import {
  activityToJson, classToJson, deploymentToJson, flowchartToJson, sequenceToJson,
  configToActivityState, configToClassState, configToDeploymentState, configToFlowState, configToSequenceState,
} from '../src/utils/umlEditor.ts'
import { resolveAiUrl, validateAiEr } from '../src/utils/aiService.ts'
import { DEFAULT_API_URL } from '../src/utils/aiSettings.ts'
import { mergeDiagramChanges } from '../src/hooks/useDiagramPersistence.ts'
import { TAB_KEYS, configsToJson, jsonToConfigs, parseConfigPatch, parseDiagram } from '../src/utils/configSerialize.ts'
import { chenProjection, configToERState, erToJson, layoutErState } from '../src/utils/erEditor.ts'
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

const base = jsonToConfigs(JSON.stringify({ er: { nodes: [], edges: [] } }))
assert.ok(base)
const createNode = (label: string, type: string) => parseDiagram(JSON.stringify({ nodes: [{ id: label, type }], edges: [] }))
const local = { ...base, er: createNode('a', 'erEntity') }
const remote = { ...base, usecase: createNode('b', 'actor') }
const first = mergeDiagramChanges(base, local, remote)
assert.deepEqual(first.merged, { ...remote, er: local.er })
assert.deepEqual(first.conflicts, {})
assert.deepEqual(first.committed, local)
const conflicting = { ...local, usecase: createNode('c', 'actor') }
const second = mergeDiagramChanges(first.committed, conflicting, first.merged)
assert.deepEqual(second.merged, first.merged)
assert.equal(second.dirty, false)
assert.deepEqual(second.conflicts, { usecase: conflicting.usecase })
assert.deepEqual(parseConfigPatch(configsToJson(second.conflicts)), second.conflicts)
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
